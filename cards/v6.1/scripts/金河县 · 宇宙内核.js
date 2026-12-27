// 仅 6.1 构建引用。在实际事件发生时取当局名单，不能缓存上局的过滤器。
function countyV61Filter() {
  try {
    const host = globalThis.parent?.JinheUniverse || globalThis.JinheUniverse;
    const f = host?.countyControl?.getPresetFilter?.();
    if (f && typeof f.view === 'function') return f;
  } catch { /* 无插件时保留原卡运行 */ }
  return { active: false, hidden: [], hit: () => false, blocked: () => false, mask: x => x, view: x => x };
}

// 金河县 · 宇宙内核（scripts[4] 原地升级版 · v4.0）
// 职责：
//   1. 100% 向下兼容 __jinheEcosystem 与 __jinheEcosystemEngine（供状态栏与九号随身机调用）；
//   2. 写实县城江湖 GTA 底层推演：世界时钟/发薪日经济潮汐、连续气象、多片区盘口、载具与产业派驻、
//      6 类生态位、9+ 小妹及 Mod 角色离线推演、因果涟漪与信息差过滤、人情债账本；
//   3. 双轨动态世界书：轨道 1（本地 BM25 + Mod 扩展设定检索）+ 轨道 2（按需物化至聊天专属世界书）；
//   4. 全插槽 .jinhe-mod.json v1 热插拔（含 getModRoutes 路网）、自定义方言包与世界观、
//      九号机自建内容打包工坊、可选副 API 金河早报（全兼容端点规范化 + 超时保护）与耗时遥测。
// 性能红线：0 DOM、0 常驻轮询定时器、0 Token 默认运行、单次合成 < 15ms，不改 stat_data。

(() => {
  const ENTRY_COMMENT = '[mvu_plot]金河县本轮资料';
  const GLOBAL_ECO_ENGINE = '__jinheEcosystemEngine';
  const GLOBAL_ECO_CACHE = '__jinheEcosystem';
  const GLOBAL_UNIVERSE = '__jinheUniverseEngine';
  const CLEANUP_KEY = '__jinheUniverseCleanup';
  const CHAT_CACHE_PREFIX = 'jinhe-universe-chat-v1:';
  const MOD_CACHE_KEY = 'jinhe-universe-mods-v1';
  const DIALECT_CACHE_KEY = 'jinhe-universe-dialects-v1';
  const WORLDVIEW_CACHE_KEY = 'jinhe-universe-worldviews-v1';
  const GLOBAL_API_STORAGE_KEY = 'jinhe-memory-global-api-v1';
  const IDB_NAME = 'jinhe-universe-core-v1';
  const IDB_STORE = 'worlds';
  const MOD_IDB_NAME = 'jinhe-universe-mods-v1';
  const MOD_IDB_STORE = 'mods';
  const PACK_IDB_NAME = 'jinhe-universe-packs-v1';
  const PACK_DIALECT_STORE = 'dialects';
  const PACK_WORLDVIEW_STORE = 'worldviews';
  const PHONE_STORAGE_DB = 'jinhe-phone-storage-v1';
  const PHONE_STORAGE_STORE = 'records';
  const PHONE_MARKET_DB = 'jinhe-phone-app-market-v2-db';
  const PHONE_MARKET_APPS_STORE = 'apps';
  const CUSTOM_PLACES_KEY = 'jinhe-phone-custom-places-v1';
  const CHAR_LIBRARY_KEY = 'jinhe-character-library-v1';

  const hostPage = (() => {
    try {
      return window.parent && window.parent.document ? window.parent : window;
    } catch {
      return window;
    }
  })();

  try {
    if (typeof hostPage[CLEANUP_KEY] === 'function') hostPage[CLEANUP_KEY]();
  } catch {}

  const subscriptions = [];
  const listeners = new Set();
  const worldStores = new Map();
  let worldStoreSnapshot, phoneWorldSnapshot, snapshotSocialLinks;
  const hydratedWorldScopes = new Set();
  const pendingWorldHydrations = new Map();
  const pendingWorldWrites = new Map();
  const retainedFloorSignatures = 120;
  const modRegistry = new Map(); // 全局已安装 .jinhe-mod.json 仓库（冷存储加载）
  const dialectRegistry = new Map(); // 全局自定义方言包仓库
  const worldviewRegistry = new Map(); // 全局自定义世界观仓库
  let idbPromise = null;
  let modIdbPromise = null;
  let packIdbPromise = null;
  let activeScope = '';
  let activeCountyCard = false;
  let syncTimer = null;
  let disposed = false;
  let lastInjectMs = 0;
  let lastInjectChars = 0;
  let lastInjectPreview = '';
  let recentSynthMs = [];
  let maxSynthMs = 0;
  let synthCount = 0;
  const generatingGazetteScopes = new Set();
  let chatEpoch = 0;

  // ----------------------------- 基础静态表（与原卡严格对齐） -----------------------------
  const WEATHERS = [
    { id: 'clear_breeze', name: '微风晴夜', icon: '🌙', vibe: '晚风带着河水凉意，街头霓虹倒影清晰', indoorBias: 0 },
    { id: 'humid_heat', name: '闷热夏夜', icon: '🌡️', vibe: '柏油路还留着白天的余温，冰饮摊前挤满人', indoorBias: 0.2 },
    { id: 'drizzle', name: '细雨微潮', icon: '🌧️', vibe: '雨丝斜打在棚顶上，骑电驴的都缩着脖子找地方躲雨', indoorBias: 0.7 },
    { id: 'thunder_rain', name: '骤雨倾盆', icon: '⛈️', vibe: '雷声闷响，街面行人稀少，室内包厢和廊檐下挤满了避雨的人', indoorBias: 0.9 },
    { id: 'river_mist', name: '金水薄雾', icon: '🌫️', vibe: '滨河一带起了一层湿润白雾，路灯晕开一圈毛茸茸的光', indoorBias: 0.3 },
    { id: 'cool_clear', name: '爽朗晴空', icon: '☀️', vibe: '光线透亮，沿街店铺门面敞开，车流和人声都很热闹', indoorBias: 0 },
  ];

  // 连续气象马尔可夫转移表
  const WEATHER_TRANSITIONS = {
    clear_breeze: ['clear_breeze', 'humid_heat', 'river_mist', 'cool_clear'],
    humid_heat: ['humid_heat', 'drizzle', 'thunder_rain', 'clear_breeze'],
    drizzle: ['drizzle', 'thunder_rain', 'river_mist', 'clear_breeze'],
    thunder_rain: ['drizzle', 'river_mist', 'cool_clear', 'thunder_rain'],
    river_mist: ['clear_breeze', 'cool_clear', 'drizzle', 'river_mist'],
    cool_clear: ['cool_clear', 'clear_breeze', 'humid_heat', 'drizzle'],
  };

  const RUMORS = [
    "听说城南电子厂昨晚刚发月薪，今晚金街奶茶店和美甲店单子爆满。",
    "解放路夜市东头今晚有城管巡街，几家烧烤和炒粉摊都往背光暗巷挪了挪。",
    "皇冠台球厅最近新换了两张台呢，二楼靠窗包厢点钟的熟客特别多。",
    "桥北老小区三号楼昨晚又跳闸修电路，楼道灯一闪一闪的。",
    "夜色清吧今晚有驻唱加场，滨河路一带停了不少外地牌照的车。",
    "龙腾足疗这周搞老客回馈，夜里十一点后的加钟单比平时多一倍。",
    "金水湾半山温泉新修了竹林私汤区，县城里几家美容院都在推团购。",
    "东郊物流集包场今晚加了大促夜班，日结工价多加三十块，好几个姑娘都赶去扫单。",
    "北岸职校这周六晚有校外汇演，傍晚散场后文教区门口挤满了改装电驴。",
    "锦西公寓物业刚换了新门禁，这几天夜里没卡得让楼上熟人下楼接。",
    "县医院后街药房新进了进口冰饮和便携测孕盒，夜班护士常顺路去买。",
    "客运站出站口前晚查了次非法载客，这两天夜里黑车都往东边公交枢纽外侧停。",
    "西河镇明天逢二老集，河堤那边早早就支起卖鲜果和小吃的篷子。",
    "南岗岭脚果园这批桃子熟透了，周末好几拨城里小妹喊人开车送她们进园采摘。"
  ];

  const MICRO_EVENTS = {
    "old": [
      "街角烧烤摊升起一阵孜然油烟",
      "两个染发小伙蹲在改装电驴旁抽烟刷短视频",
      "老式卷闸门拉起一半，里头透出麻将洗牌声"
    ],
    "gold": [
      "店门口音响正放着千禧年老歌混音",
      "几个穿短裙的姑娘拎着奶茶袋在橱窗前拍照",
      "霓虹灯箱微微闪了两下，把地面照得发紫"
    ],
    "river": [
      "江风吹过防洪堤，带来淡淡的酒气和香水味",
      "泊车位旁有人靠着车门低声打电话",
      "夜场霓虹在水面拉出长长的粉紫色倒影",
      "画舫售票窗刚换了班次牌，码头摄影师在栏杆旁收雨棚"
    ],
    "north": [
      "楼道口外卖小哥刚按完门铃匆匆下楼",
      "阳台上晾着几件刚洗好的贴身衣物随风晃动",
      "街边小卖部冰柜嗡嗡作响，老板娘正低头记账"
    ],
    "education": [
      "职校后门小卖部围着几个刚下晚自习的学生妹买冰红茶",
      "夜校操场边路灯照着跑道，几个穿运动短裤的女生边走边压腿",
      "书店和打印店卷闸门刚拉下，街口停着几辆亮着日行灯的九号电驴",
      "大学城后街的成年兼职生交班，校外文印铺还亮着灯"
    ],
    "civic": [
      "县医院后街24小时药房亮着绿十字灯箱，有人低着帽檐拎纸袋出来",
      "体育馆外篮球场刚熄灯，空气里还飘着风油精和汗味",
      "政务大厅前广场喷泉关了，只剩环卫洒水车慢悠悠路过",
      "银行街的现金窗口准备交班，扣车场的值班员在核对预约号"
    ],
    "transit": [
      "客运站出站口雨棚滴着水，拉杆箱轮子在水泥地上咯噔咯噔响",
      "公交枢纽末班车刚熄火进场，网约车司机摇下车窗问去哪儿",
      "便利店玻璃门贴着特价冰饮海报，门口亮着两辆电驴双闪",
      "金河东站把晚点那班车的接客队移到雨棚内侧"
    ],
    "south_ind": [
      "宏达电子厂换班铃刚响，成群穿静电服的姑娘从厂门口快步涌向快餐街",
      "制衣车间门口三轮小货车卸完布卷，铁皮棚下炒粉锅铲叮当响",
      "员工宿舍楼下晾衣杆挂满工服与短裙，有小妹换完妆正往公交站跑"
    ],
    "west_new": [
      "锦西单身公寓楼下24小时便利店暖光透到人行道，刚洗完澡的住户裹着薄外套拿快递",
      "西环宽阔的沥青路旁停着几辆公路车与白色小轿车，路灯把新楼盘外墙照得发亮",
      "电梯厅屏幕循环播放本地美容院与健身房广告，空气里有股淡淡的白茶香薰味",
      "万象广场最后一场电影散了，摄影棚的助理还在给次日订单清点道具"
    ],
    "east_logistics": [
      "快递集包场传送带嗡嗡低响，扫码枪嘀嘀声隔着铁皮墙传出来",
      "货运停车场大货车亮着示宽灯缓缓倒车，调度员挥着荧光棒吆喝",
      "批发市场卷闸门前堆满塑料筐，早摊主和日结工正蹲在路边吃热拌粉"
    ],
    "west_town": [
      "西河老集收摊后的青石板街空空荡荡，只剩修车铺还亮着白炽灯",
      "渡口边柳树被河风吹得沙沙响，对岸县城的霓虹映在水面上碎成一片",
      "跨过小桥的乡道上偶尔有电驴远光灯一晃而过，四周安静得能听见虫鸣",
      "青石码头换上末班船牌，老街妆造店把备用纸伞搬进雨廊"
    ],
    "south_town": [
      "南岗村口路灯暗黄，几条野狗趴在电线杆底下打盹",
      "岭脚果园铁丝网外飘来淡淡的果香和泥土湿气，夜风一吹格外私密清静",
      "通往村口的小路刚过完最后一班城乡面包车，只剩树影随风晃动",
      "龙潭瀑布茶棚刚挂出末班接驳时间，山道口提醒游客带上雨具"
    ],
    "resort_bay": [
      "私汤池飘起一层温热白雾，隐约听见水声",
      "地下车库电梯口亮着柔和的暖黄感应灯",
      "落地窗外能望见半个金河县的霓虹灯海",
      "半山民宿门前的接驳车开了双闪，峡谷领队正准备清点救生衣"
    ],
    "default": [
      "路边树影被车灯拉长又扫过",
      "远处传来几声电驴喇叭响",
      "空气里混着晚风和街边小吃的香气"
    ]
  };

  const ZONE_DEFAULTS = {
    "old": {
      "id": "old",
      "name": "老城区 / 解放路夜市",
      "heat": 28,
      "prosperity": 55,
      "nightlife": 74,
      "reputation": 0,
      "alert": ""
    },
    "gold": {
      "id": "gold",
      "name": "金街商圈",
      "heat": 18,
      "prosperity": 70,
      "nightlife": 58,
      "reputation": 0,
      "alert": ""
    },
    "river": {
      "id": "river",
      "name": "滨河夜场带",
      "heat": 34,
      "prosperity": 65,
      "nightlife": 86,
      "reputation": 0,
      "alert": ""
    },
    "north": {
      "id": "north",
      "name": "桥北生活区",
      "heat": 12,
      "prosperity": 46,
      "nightlife": 30,
      "reputation": 0,
      "alert": ""
    },
    "education": {
      "id": "education",
      "name": "北岸文教区",
      "heat": 10,
      "prosperity": 50,
      "nightlife": 34,
      "reputation": 0,
      "alert": ""
    },
    "civic": {
      "id": "civic",
      "name": "城东公共服务区",
      "heat": 16,
      "prosperity": 54,
      "nightlife": 28,
      "reputation": 0,
      "alert": ""
    },
    "transit": {
      "id": "transit",
      "name": "城东交通片区",
      "heat": 24,
      "prosperity": 52,
      "nightlife": 50,
      "reputation": 0,
      "alert": ""
    },
    "south_ind": {
      "id": "south_ind",
      "name": "城南产业园",
      "heat": 20,
      "prosperity": 58,
      "nightlife": 46,
      "reputation": 0,
      "alert": ""
    },
    "west_new": {
      "id": "west_new",
      "name": "城西新区",
      "heat": 14,
      "prosperity": 68,
      "nightlife": 54,
      "reputation": 0,
      "alert": ""
    },
    "east_logistics": {
      "id": "east_logistics",
      "name": "东郊物流区",
      "heat": 22,
      "prosperity": 56,
      "nightlife": 32,
      "reputation": 0,
      "alert": ""
    },
    "west_town": {
      "id": "west_town",
      "name": "西河镇",
      "heat": 8,
      "prosperity": 38,
      "nightlife": 22,
      "reputation": 0,
      "alert": ""
    },
    "south_town": {
      "id": "south_town",
      "name": "南岗镇村",
      "heat": 8,
      "prosperity": 36,
      "nightlife": 20,
      "reputation": 0,
      "alert": ""
    },
    "resort_bay": {
      "id": "resort_bay",
      "name": "金水湾半山度假区",
      "heat": 10,
      "prosperity": 80,
      "nightlife": 62,
      "reputation": 0,
      "alert": ""
    }
  };

  const BASE_VEHICLES = [
    // 步行
    { id: 'walk', brand: '双腿', name: '徒步出行', category: 'walk', type: 'walk', price: 0, defaultOwned: true, speed: 1.0, seats: 1, rainCover: false, checkRisk: 0, prestige: 0, privacy: 0, cargo: 0, note: '不被查车，钻小巷最灵活，但跨片区耗时长' },
    // 电驴 / 鬼火
    { id: 'ebike_stock', brand: '雅迪', name: '雅迪 · 冠能买菜电驴', category: 'ebike', type: 'two_wheel', price: 2200, defaultOwned: true, speed: 1.8, seats: 2, rainCover: false, checkRisk: 0, prestige: 1, privacy: 1, cargo: 1, note: '平价省心合规牌照，交警查车基本不拦' },
    { id: 'ebike_mod', brand: '九号', name: '九号 · MzMIX 改装鬼火', category: 'ebike', type: 'two_wheel', price: 6800, defaultOwned: true, speed: 2.6, seats: 2, rainCover: false, checkRisk: 3, prestige: 2, privacy: 1, cargo: 1, note: '县城精神小妹最认的标配座驾，提速拉风但高风声片区易被查改装' },
    { id: 'ebike_niu_sqi', brand: '小牛', name: '小牛 · SQi 跨骑电摩', category: 'ebike', type: 'two_wheel', price: 8999, speed: 2.7, seats: 2, rainCover: false, checkRisk: 2, prestige: 2, privacy: 1, cargo: 0, note: '科幻机甲风跨骑电摩，金街夜市停路边很出片' },
    { id: 'ebike_surron', brand: '虬龙', name: '虬龙 · 轻蜂越野电摩', category: 'ebike', type: 'two_wheel', price: 21800, speed: 3.1, seats: 2, rainCover: false, checkRisk: 3, prestige: 3, privacy: 1, cargo: 1, note: '轻量化林道越野电摩，无声提速猛，钻暗巷甩临检一绝' },
    { id: 'ebike_ninebot_e300p', brand: '九号', name: '九号 · E300P 旗舰电摩', category: 'ebike', type: 'two_wheel', price: 24999, speed: 3.4, seats: 2, rainCover: false, checkRisk: 3, prestige: 3, privacy: 1, cargo: 1, note: '三电满配县城电驴天花板，0-50仅2.5秒，后座小妹只能死死抱紧你腰' },
    // 摩托 / 机车
    { id: 'moto_cfmoto_250sr', brand: '春风', name: '春风 · 250SR 赛道版', category: 'moto', type: 'two_wheel', price: 19980, speed: 3.3, seats: 2, rainCover: false, checkRisk: 2, prestige: 3, privacy: 1, cargo: 0, note: '县城仿赛入门神车，颜值高，夜市门口约兜风成功率极高' },
    { id: 'moto_cfmoto_450sr', brand: '春风', name: '春风 · 450SR-S 单摇臂', category: 'moto', type: 'two_wheel', price: 32580, speed: 3.8, seats: 2, rainCover: false, checkRisk: 2, prestige: 4, privacy: 1, cargo: 0, note: '双缸绵密声浪配单摇臂，环南快线夜跑极拉风' },
    { id: 'moto_vespa', brand: '韦士柏', name: '韦士柏 · Sprint 150 复古踏板', category: 'moto', type: 'two_wheel', price: 34000, speed: 2.9, seats: 2, rainCover: false, checkRisk: 1, prestige: 3, privacy: 1, cargo: 1, note: '意式复古金属车身，金街奶茶店和河畔散步最受甜妹欢迎' },
    { id: 'moto_kawasaki_ninja400', brand: '川崎', name: '川崎 · Ninja 400 绿魔', category: 'moto', type: 'two_wheel', price: 49800, speed: 4.0, seats: 2, rainCover: false, checkRisk: 2, prestige: 4, privacy: 1, cargo: 0, note: '川崎绿经典进口仿赛，县城机车圈硬通货' },
    { id: 'moto_harley_883', brand: '哈雷', name: '哈雷 · Sportster 硬汉883', category: 'moto', type: 'two_wheel', price: 118000, speed: 3.7, seats: 2, rainCover: false, checkRisk: 2, prestige: 4, privacy: 1, cargo: 1, note: '美式重机低沉马蹄音，熟女和御姐最吃这套痞帅气场' },
    { id: 'moto_ducati_v4', brand: '杜卡迪', name: '杜卡迪 · Panigale V4', category: 'moto', type: 'two_wheel', price: 248000, speed: 4.8, seats: 2, rainCover: false, checkRisk: 3, prestige: 5, privacy: 1, cargo: 0, note: '意式红魔公升级超跑，停在夜巴黎门口直接成为全场焦点' },
    // 实用 / 街车 / 越野
    { id: 'used_car', brand: '五菱', name: '五菱 · 宏光 S 经典神车', category: 'economy', type: 'car', price: 26000, speed: 2.9, seats: 7, rainCover: true, checkRisk: 1, prestige: 1, privacy: 2, cargo: 3, note: '遮风挡雨7座大空间，拉货带姐妹团两不误，后排放倒能当临时小床' },
    { id: 'car_mini_ev', brand: '五菱', name: '五菱 · 宏光 MINIEV 马卡龙', category: 'economy', type: 'car', price: 32800, speed: 2.6, seats: 4, rainCover: true, checkRisk: 0, prestige: 2, privacy: 2, cargo: 1, note: '小巧呆萌巷子随便停，下雨天接小妹下班贴心又省事' },
    { id: 'car_fit', brand: '本田', name: '本田 · 飞度 GK5 平民超跑', category: 'economy', type: 'car', price: 58000, speed: 3.3, seats: 5, rainCover: true, checkRisk: 1, prestige: 2, privacy: 2, cargo: 2, note: '轻快灵活改装底子极好，县城玩车老哥最爱折腾的街车' },
    { id: 'car_civic', brand: '本田', name: '本田 · 思域 燃动版', category: 'economy', type: 'car', price: 118000, speed: 3.7, seats: 5, rainCover: true, checkRisk: 2, prestige: 3, privacy: 2, cargo: 2, note: '鬼火少年毕业座驾，改个排气低趴全县都认得' },
    { id: 'car_tank300', brand: '坦克', name: '坦克 · 300 越野版', category: 'economy', type: 'car', price: 199800, speed: 3.5, seats: 5, rainCover: true, checkRisk: 1, prestige: 4, privacy: 3, cargo: 3, note: '硬派方盒子越野，进西河古镇、竹溪露营或河滩夜泊稳如老狗' },
    // 商务 / 中级 / 新能源
    { id: 'car_passat', brand: '大众', name: '大众 · 帕萨特 380TSI 黑武士', category: 'sedan', type: 'car', price: 168000, speed: 3.8, seats: 5, rainCover: true, checkRisk: 0, prestige: 3, privacy: 3, cargo: 2, note: '县城体制与商务体面标配，低调有派头，交警基本不拦' },
    { id: 'car_accord', brand: '本田', name: '本田 · 雅阁 幻夜尊贵版', category: 'sedan', type: 'car', price: 175000, speed: 3.8, seats: 5, rainCover: true, checkRisk: 0, prestige: 3, privacy: 3, cargo: 2, note: '宽敞顺滑不张扬，接送姐姐和人妻最有安全感' },
    { id: 'car_bmw_325', brand: '宝马', name: '宝马 · 325Li 曜夜版', category: 'sedan', type: 'car', price: 288000, speed: 4.1, seats: 5, rainCover: true, checkRisk: 1, prestige: 4, privacy: 3, cargo: 2, note: '蓝天白云标配曜夜外观，夜巴黎与金街约会的绝对硬通货' },
    { id: 'car_su7', brand: '小米', name: '小米 · SU7 Max 霞光紫', category: 'sedan', type: 'car', price: 299900, speed: 4.6, seats: 5, rainCover: true, checkRisk: 1, prestige: 4, privacy: 3, cargo: 2, note: '零百2.78秒网红神车，无框车门+大屏K歌，带小妹兜风自带顶流话题' },
    { id: 'car_li_l9', brand: '理想', name: '理想 · L9 Max 移动套房', category: 'sedan', type: 'car', price: 409800, speed: 4.0, seats: 6, rainCover: true, checkRisk: 0, prestige: 4, privacy: 4, cargo: 3, note: '冰箱彩电大沙发+二排零重力与电动遮阳帘，堪称金河县最强移动套房' },
    { id: 'car_benz_e300', brand: '奔驰', name: '奔驰 · E300L 豪华立标', category: 'sedan', type: 'car', price: 468000, speed: 4.1, seats: 5, rainCover: true, checkRisk: 0, prestige: 5, privacy: 3, cargo: 2, note: '三叉星立标配64色氛围灯，县城商务与排面双重天花板' },
    // 性能 / 豪车 / 超跑（二手/平行进口价，适配钱包单笔上限）
    { id: 'car_audi_a7', brand: '奥迪', name: '奥迪 · A7 Sportback 无框轿跑', category: 'luxury', type: 'car', price: 568000, speed: 4.4, seats: 4, rainCover: true, checkRisk: 1, prestige: 5, privacy: 3, cargo: 2, note: '最美大溜背配无框车门，晚风里拉风又不显暴发户' },
    { id: 'car_porsche_718', brand: '保时捷', name: '保时捷 · 718 Boxster 敞篷', category: 'luxury', type: 'car', price: 628000, speed: 4.7, seats: 2, rainCover: true, checkRisk: 1, prestige: 5, privacy: 2, cargo: 1, note: '中置后驱软顶敞篷，金水河畔吹风约会杀伤力满格' },
    { id: 'car_porsche_911', brand: '保时捷', name: '保时捷 · 911 Carrera S（精品二手）', category: 'luxury', type: 'car', price: 798000, speed: 5.0, seats: 2, rainCover: true, checkRisk: 2, prestige: 5, privacy: 2, cargo: 1, note: '经典蛙眼跑车，盘山公路飙车与顶流排面兼得' },
    { id: 'car_benz_g500', brand: '奔驰', name: '奔驰 · G500 大G（准新二手）', category: 'luxury', type: 'car', price: 888000, speed: 4.3, seats: 5, rainCover: true, checkRisk: 1, prestige: 5, privacy: 4, cargo: 3, note: '经典方盒子配V8低吼，停在金河县任何角落都是绝对焦点' },
    { id: 'car_ferrari_f8', brand: '法拉利', name: '法拉利 · 488/F8 典藏超跑', category: 'luxury', type: 'car', price: 968000, speed: 5.4, seats: 2, rainCover: true, checkRisk: 2, prestige: 5, privacy: 2, cargo: 0, note: '跃马超跑，全金河县独一份的传说级座驾，所到之处全街回头' },
  ];

  const VEHICLE_MODS = [
    // 两轮专属改装件
    { id: 'mod_ecu_2w', name: '暴力控制器 + 满血锂电', target: 'two_wheel', slot: '动力', price: 1200, tag: '极速电控', effects: { speed: 0.6, checkRisk: 1 }, desc: '解除限速暴力拉极速，但容易引起交警注意' },
    { id: 'mod_neon_2w', name: '紫光底盘灯带 + 蓝牙低音炮', target: 'two_wheel', slot: '外观', price: 680, tag: '鬼火紫光', effects: { prestige: 1, checkRisk: 1 }, desc: '夜市炸街必备，小妹一眼就能认出你的车' },
    { id: 'mod_seat_2w', name: '加厚防滑双人阶梯坐垫', target: 'two_wheel', slot: '座舱', price: 420, tag: '贴身双座', effects: { privacy: 1 }, desc: '刹车顺势贴背，后座小妹坐着更稳更贴身' },
    { id: 'mod_exhaust_2w', name: '炸街天蝎尾段 / 声浪模拟', target: 'two_wheel', slot: '声浪', price: 1580, tag: '炸街声浪', effects: { speed: 0.3, prestige: 1, checkRisk: 2 }, desc: '一拧油门整条解放路听得见，风声紧时需小心' },
    { id: 'mod_stash_2w', name: '脚踏板液压隐藏暗格', target: 'two_wheel', slot: '暗格', price: 1800, tag: '隐藏暗格', effects: { cargo: 2 }, desc: '夹层暗格藏违禁品或秘密礼物，临检极难发现' },
    { id: 'mod_stealth_2w', name: '原厂买菜壳伪装套件', target: 'two_wheel', slot: '伪装', price: 960, tag: '低调伪装', effects: { checkRisk: -2 }, desc: '外观扮猪吃老虎，大幅降低高风声片区被拦概率' },
    // 四轮汽车专属改装件
    { id: 'mod_tint_4w', name: '全车高隐私黑膜 + 磁吸遮光帘', target: 'car', slot: '私密', price: 1600, tag: '隐私黑膜', effects: { privacy: 1 }, desc: '车外完全看不清车内，停车独处彻底防偷窥' },
    { id: 'mod_bed_4w', name: '后排一键放平充气大床垫', target: 'car', slot: '座舱', price: 880, tag: '后排大床', effects: { privacy: 1 }, desc: '河畔露营或深夜独处秒变移动大床房' },
    { id: 'mod_ambient_4w', name: '64色星空顶 + 车载调香氛围组', target: 'car', slot: '氛围', price: 2600, tag: '星空氛围', effects: { prestige: 1 }, desc: '夜晚点亮车顶星光与淡香，约会好感氛围拉满' },
    { id: 'mod_audio_4w', name: '柏林/哈曼级定制低音音响', target: 'car', slot: '音响', price: 4800, tag: '殿堂音响', effects: { prestige: 1 }, desc: '河畔兜风放慢摇或情歌，沉浸感直接拉满' },
    { id: 'mod_stage_4w', name: 'ECU 一阶特调 + 阀门排气', target: 'car', slot: '动力', price: 6800, tag: '特调排气', effects: { speed: 0.7, prestige: 1, checkRisk: 1 }, desc: '推背感暴涨，声浪随心情一键切换' },
    { id: 'mod_wrap_4w', name: '液态金属 / 黑武士改色膜', target: 'car', slot: '外观', price: 3800, tag: '改色贴膜', effects: { prestige: 1 }, desc: '整车气场脱胎换骨，停哪儿都抢眼' },
    { id: 'mod_stash_4w', name: '后备箱双层暗格 + 信号屏蔽盒', target: 'car', slot: '暗格', price: 3500, tag: '双层暗格', effects: { cargo: 2 }, desc: '黑市运货、藏匿高危物件与避查神器' },
    { id: 'mod_stealth_4w', name: '电子静音阀门 + 合规外观还原', target: 'car', slot: '伪装', price: 2200, tag: '静音避检', effects: { checkRisk: -2 }, desc: '进风声高片区一键静音低调过卡口' },
  ];

  const VEHICLE_COLORS = ['原厂色', '黑武士哑光', '珍珠白', '液态金属银', '魅影紫', '赛道红', '川崎绿', '樱花粉'];

  const NPC_SCHEDULES = [
    {
      "id": "girl_dongbei_ren_xiaoman",
      "name": "任小满",
      "homeZone": "north",
      "workZone": "transit",
      "slots": {
        "morning": "在桥北合租房补觉，电驴插在楼道充电",
        "afternoon": "去修理巷找阿强调试九号控制器，顺道在老城逛街",
        "evening": "在客运站便利店替晚班，门口停着粉色九号电驴",
        "late": "骑电驴沿着解放路夜市兜风，找姐妹吃铁板宵夜"
      }
    },
    {
      "id": "girl_zhongyuan_xu_nan",
      "name": "许楠",
      "homeZone": "north",
      "workZone": "old",
      "slots": {
        "morning": "在桥北合租屋收拾房间，给邓阿桃顺手熬粥",
        "afternoon": "去夜市菜场买菜，下午五点前赶去皇冠台球厅换装",
        "evening": "在皇冠台球厅晚班前台值守，二楼靠窗包厢教人架杆",
        "late": "下班后和阿桃在解放路夜市吃烤冷面、走回桥北"
      }
    },
    {
      "id": "girl_sichuan_deng_tao",
      "name": "邓阿桃",
      "homeZone": "north",
      "workZone": "gold",
      "slots": {
        "morning": "在桥北出租屋赖床刷抖音，把许楠做好的早饭吃了",
        "afternoon": "在金街奶茶店摇果茶接外卖单，偷空跟唐诗涵串门",
        "evening": "换好超短百褶裙和灰丝袜去皇冠球厅楼下找许楠晃悠",
        "late": "在夜市或球厅蹭空调刷手机，盘算着周末买新裙子"
      }
    },
    {
      "id": "girl_beijing_zhao_xiaoxian",
      "name": "赵小弦",
      "homeZone": "north",
      "workZone": "gold",
      "slots": {
        "morning": "在桥北老小区三楼单间刚洗完澡，只套大T恤修图",
        "afternoon": "拎着相机去金街青禾照相馆坐班修图、接私房约拍",
        "evening": "在金街小馆子随便吃一口，顺路跟陈梦瑶聊两句服装穿搭",
        "late": "回桥北老小区单间敷面膜、跟聊得来的帅哥发语音逗闷子"
      }
    },
    {
      "id": "girl_sichuan_lin_yaqi",
      "name": "林雅琪",
      "homeZone": "north",
      "workZone": "old",
      "slots": {
        "morning": "在桥北合租屋补觉",
        "afternoon": "在皇冠台球厅擦球桌、摆球兼看前台",
        "evening": "守着台球厅包房拉熟客开台，抽空和许楠对台费账本",
        "late": "和夜市摊主混在一起吃夜宵，逛平价美甲摊"
      }
    },
    {
      "id": "girl_sichuan_zhou_yurou",
      "name": "周雨柔",
      "homeZone": "old",
      "workZone": "old",
      "slots": {
        "morning": "在足疗店三楼宿舍洗工服、算给老家寄多少生活费",
        "afternoon": "去夜市旁小药房和超市买东西、给房东转账",
        "evening": "在龙腾足疗 208 房待钟按脚，听梅姐派单",
        "late": "深夜加钟结束后回员工宿舍休息"
      }
    },
    {
      "id": "girl_sichuan_chen_mengyao",
      "name": "陈梦瑶",
      "homeZone": "north",
      "workZone": "gold",
      "slots": {
        "morning": "在老棉纺厂公寓煮姜汤、整理二手进货单",
        "afternoon": "去金街服装档口理货、顺便找老马打听尾货消息",
        "evening": "在老城夜市口摆饰品小摊盯流水",
        "late": "骑电驴穿主桥回桥北宿舍算今日流水"
      }
    },
    {
      "id": "girl_sichuan_tang_shihan",
      "name": "唐诗涵",
      "homeZone": "gold",
      "workZone": "gold",
      "slots": {
        "morning": "在步行街出租屋拍快手变装草稿",
        "afternoon": "在金街奶茶店接单摇饮品，和邓阿桃顺手拍几条短视频",
        "evening": "在金街广场打卡拍夜景美照，找附近奶茶店蹭座位",
        "late": "去解放路夜市找姐妹聚餐，刷榜一大哥私信"
      }
    },
    {
      "id": "girl_sichuan_su_zixuan",
      "name": "苏梓萱",
      "homeZone": "north",
      "workZone": "river",
      "slots": {
        "morning": "在化肥厂偏房收拾书桌、复习技能夜校笔记",
        "afternoon": "在电玩城或公园树荫下安静看手机听歌",
        "evening": "去滨河夜巴黎酒吧替班看酒水台，小心应付熟客",
        "late": "下夜班快步回桥北躲开醉汉"
      }
    },
    {
      "id": "girl_sichuan_song_siyuan",
      "name": "宋思媛",
      "homeZone": "river",
      "workZone": "river",
      "slots": {
        "morning": "在江景公寓听黑胶唱片醒神",
        "afternoon": "在金水湾普拉提会馆约课顺道照面或逛奢侈品集合店",
        "evening": "在滨河夜色爵士清吧压场、跟酒水老板对数",
        "late": "坐专车回江景公寓或约知己在露台小酌"
      }
    },
    {
      "id": "girl_zhongyuan_han_yutang",
      "name": "韩予棠",
      "homeZone": "resort_bay",
      "workZone": "gold",
      "slots": {
        "morning": "赖在沙发上刷手机等奶茶外卖",
        "afternoon": "在金街漫无目的逛店抓娃娃",
        "evening": "回云顶江景壹号一边盯妈妈脸色一边发微信撒娇",
        "late": "躲在房间打游戏到半夜才睡"
      }
    },
    {
      "id": "girl_zhongyuan_shen_xiulian",
      "name": "沈秀莲",
      "homeZone": "resort_bay",
      "workZone": "old",
      "slots": {
        "morning": "去早市挑新鲜蔬菜和碱水面",
        "afternoon": "在老城亲戚家小饭馆后厨帮忙备菜切配",
        "evening": "提着打包热菜回云顶江景壹号看着女儿吃饭",
        "late": "收拾完厨房独自在阳台吹风算家用账"
      }
    },
    {
      "id": "girl_suzhou_lu_man",
      "name": "陆曼",
      "homeZone": "west_new",
      "workZone": "gold",
      "slots": {
        "morning": "戴着锁鞋环湖公路车骑行或练古筝指法",
        "afternoon": "在金街雅韵琴行上古筝私教课、拍演奏短片",
        "evening": "在西环单身公寓健身洗浴、回琴行家长和学员消息",
        "late": "深夜独自在锦西公寓看微信对线、难耐空虚"
      }
    }
  ];

  // 小妹社交圈图谱（用于离线合流与信息差传话判断）
  const SOCIAL_LINKS = {
    "girl_dongbei_ren_xiaoman": [
      "girl_zhongyuan_xu_nan",
      "girl_sichuan_lin_yaqi",
      "girl_sichuan_zhou_yurou"
    ],
    "girl_zhongyuan_xu_nan": [
      "girl_sichuan_deng_tao",
      "girl_sichuan_lin_yaqi",
      "girl_dongbei_ren_xiaoman"
    ],
    "girl_sichuan_deng_tao": [
      "girl_zhongyuan_xu_nan",
      "girl_sichuan_tang_shihan"
    ],
    "girl_beijing_zhao_xiaoxian": [
      "girl_sichuan_chen_mengyao",
      "girl_suzhou_lu_man"
    ],
    "girl_sichuan_lin_yaqi": [
      "girl_zhongyuan_xu_nan",
      "girl_sichuan_tang_shihan",
      "girl_sichuan_zhou_yurou",
      "girl_dongbei_ren_xiaoman"
    ],
    "girl_sichuan_zhou_yurou": [
      "girl_sichuan_lin_yaqi",
      "girl_dongbei_ren_xiaoman"
    ],
    "girl_sichuan_chen_mengyao": [
      "girl_sichuan_tang_shihan",
      "girl_sichuan_su_zixuan",
      "girl_beijing_zhao_xiaoxian"
    ],
    "girl_sichuan_tang_shihan": [
      "girl_sichuan_lin_yaqi",
      "girl_sichuan_chen_mengyao",
      "girl_sichuan_deng_tao",
      "girl_zhongyuan_han_yutang"
    ],
    "girl_sichuan_su_zixuan": [
      "girl_sichuan_chen_mengyao",
      "girl_sichuan_song_siyuan"
    ],
    "girl_sichuan_song_siyuan": [
      "girl_sichuan_su_zixuan",
      "girl_suzhou_lu_man"
    ],
    "girl_zhongyuan_han_yutang": [
      "girl_zhongyuan_shen_xiulian",
      "girl_sichuan_tang_shihan"
    ],
    "girl_zhongyuan_shen_xiulian": [
      "girl_zhongyuan_han_yutang"
    ],
    "girl_suzhou_lu_man": [
      "girl_beijing_zhao_xiaoxian",
      "girl_sichuan_song_siyuan"
    ]
  };

  const SOCIAL_LINK_RELATIONS = {
    "girl_dongbei_ren_xiaoman|girl_zhongyuan_xu_nan": "客运站与皇冠球厅夜班熟面孔（顺路捎带）",
    "girl_dongbei_ren_xiaoman|girl_sichuan_lin_yaqi": "台球厅兼职搭子",
    "girl_dongbei_ren_xiaoman|girl_sichuan_zhou_yurou": "老城夜宵拼桌姐妹",
    "girl_sichuan_deng_tao|girl_zhongyuan_xu_nan": "桥北合租闺蜜（同屋不同脾气）",
    "girl_sichuan_lin_yaqi|girl_zhongyuan_xu_nan": "皇冠台球厅前后班同事",
    "girl_sichuan_deng_tao|girl_sichuan_tang_shihan": "金街奶茶街川渝同行姐妹",
    "girl_beijing_zhao_xiaoxian|girl_sichuan_chen_mengyao": "金街约拍挑衣服的老熟人",
    "girl_beijing_zhao_xiaoxian|girl_suzhou_lu_man": "青禾照相馆曾给古筝课拍过宣传照的私交",
    "girl_sichuan_lin_yaqi|girl_sichuan_tang_shihan": "老城—金街夜宵牌搭子",
    "girl_sichuan_lin_yaqi|girl_sichuan_zhou_yurou": "解放路同租老姐妹",
    "girl_sichuan_chen_mengyao|girl_sichuan_tang_shihan": "金街摆摊配奶茶的姐妹淘",
    "girl_sichuan_chen_mengyao|girl_sichuan_su_zixuan": "桥北拼住互相照应的川渝姐妹",
    "girl_sichuan_song_siyuan|girl_sichuan_su_zixuan": "滨河夜场上下层熟脸（大姐头照顾替班小妹）",
    "girl_sichuan_song_siyuan|girl_suzhou_lu_man": "普拉提与清吧偶尔碰面的熟客",
    "girl_sichuan_tang_shihan|girl_zhongyuan_han_yutang": "奶茶店和抓娃娃机前混熟的同龄人",
    "girl_zhongyuan_han_yutang|girl_zhongyuan_shen_xiulian": "母女同住牵绊（最怕彼此察觉另一面）"
  };

  const ZONE_TIME_BEATS = {
    "old": {
      "morning": "老城早市刚散，夜市收摊留下的铁板油渍还在地面，店门大多拉一半",
      "afternoon": "台球厅和电玩城陆续开门，背巷里有人搬货修电驴",
      "evening": "解放路霓虹和烧烤炉火全亮起来，夜市与球厅进入一天最热闹时段",
      "late": "凌晨正经铺面多半打烊，只有通宵网咖、烧烤尾摊和足疗夜班还亮灯"
    },
    "gold": {
      "morning": "金街上午冷清，只有保洁洒水和奶茶店早班拆箱备料",
      "afternoon": "奶茶、美甲与服装门面人流渐旺，橱窗前开始出现逛街拍照的小妹",
      "evening": "下班后网红和店员扎堆，灯光音乐全开，最适合搭讪和约逛",
      "late": "十一点后服装奶茶陆续打烊，只剩通宵网咖与几家夜宵小馆子亮灯"
    },
    "river": {
      "morning": "滨河路清晨安静空旷，防洪堤上只有晨跑老人和刚下早班的代驾",
      "afternoon": "酒吧与足浴会所准备晚间开门，泊车位刚空出来",
      "evening": "沿江酒吧、丝足会馆与清吧霓虹倒映水面，高跟鞋和香水味渐渐浓起来",
      "late": "夜场散场前后车流与酒意最重，泊车位和临江旅馆最易撞见熟面孔"
    },
    "north": {
      "morning": "桥北老楼梯房早起买菜声混着电动车主桥通勤声，走廊光线偏暗",
      "afternoon": "夜班合租姑娘大多刚醒或穿着居家睡衣取快递，楼道清静私密",
      "evening": "下班回屋做饭、外卖摩托进出频繁，晒衣阳台亮起暖黄灯",
      "late": "主桥北端夜里安静，只有便利店和几户亮着小灯，进出楼道最怕被房东或邻居瞧见"
    },
    "education": {
      "morning": "文教区早读与送学人流密集，门口豆浆摊排队",
      "afternoon": "操场与舞房传来口令与音乐，放学时校门外短裙与校服交织",
      "evening": "夜校与大专部晚班散场，不少学员换回便装跨上电驴往金街赶",
      "late": "十点半后教学区熄灯锁门，仅留校外小卖部和夜路路灯"
    },
    "civic": {
      "morning": "政务大厅与县医院门诊高峰，路口交通规整",
      "afternoon": "体育馆与图书馆安静敞开，健身与办证的人流分散",
      "evening": "医院后街药房与小旅馆亮灯，体育馆灯光球场人气很旺",
      "late": "除医院急诊和24小时药房外全面静下来，后街小旅馆门禁宽松"
    },
    "transit": {
      "morning": "早班城乡客车进出频繁，站前早点摊热气腾腾",
      "afternoon": "班车进站间隙站前广场空旷，黑车司机倚着车门揽客",
      "evening": "末班车前后返乡旅客与接人的电驴汇集在站前雨棚",
      "late": "末班停运后出站口冷清下来，方便店暖光灯下最容易遇上没赶上车的人"
    },
    "south_ind": {
      "morning": "电子厂早班进厂打卡铃响成一片，厂门口早餐车密密麻麻",
      "afternoon": "车间机器连轴转，宿舍楼下安静，只有少数倒班工人在洗衣服",
      "evening": "两班倒换班潮把快餐街挤爆，换掉厂服的小妹成群搭车往城里去",
      "late": "夜班灯火通明但街面空旷，加班散场后常有人蹲路边等接送"
    },
    "west_new": {
      "morning": "西环大道车流规整，早起健身的住户牵狗或骑公路车出门",
      "afternoon": "网红单身公寓大多刚起或在家直播剪片，外卖柜塞得满满当当",
      "evening": "电梯间与楼下便利店进出频繁，穿紧身瑜伽裤或吊带的人不少",
      "late": "后半夜全区静谧，门禁森严的公寓单间和地下车库私密性极强"
    },
    "east_logistics": {
      "morning": "果蔬批发市场天亮前就忙完一大半，货车鱼贯而出",
      "afternoon": "货运场整车装卸，阳光下水泥坪晒得发白，人流偏硬朗",
      "evening": "快递集包场晚间分拣高峰开始，日结兼职按点进棚扫单",
      "late": "凌晨分拣线依旧轰鸣，路边大排档专门伺候下夜班的装卸和扫描工"
    },
    "west_town": {
      "morning": "逢二、七老集早晨最吵闹，平时则只有乡道慢悠悠的三轮车",
      "afternoon": "镇上老茶馆与渡口太阳暖洋洋的，时间走得比县城慢半拍",
      "evening": "夕阳照着西河水波，镇上人家早早关门做饭，街面很快冷下来",
      "late": "夜里河堤渡口与柳树下几乎无人打扰，风声水声一清二楚"
    },
    "south_town": {
      "morning": "村里鸡鸣狗叫，岭脚果园露水未干，乡道通往园区早班车",
      "afternoon": "果农忙着修枝装箱，村口小卖部阴凉处坐着乘凉的乡亲",
      "evening": "没赶上末班回村车的姑娘常站在城南路口望风，盼着顺风捎一程",
      "late": "入夜后村道与果园棚屋黑灯瞎火，除了虫鸣几乎听不到人声"
    },
    "resort_bay": {
      "morning": "半山树林露水清凉，大平层落地窗外金水河一片薄雾",
      "afternoon": "普拉提会馆与游艇码头迎来富太和贵客，安保礼貌却不放松",
      "evening": "半山温泉私汤水汽缭绕，高端会所与江景洋房灯火温柔",
      "late": "深夜社区极度安静，地下车库直达电梯私密程度全县最高"
    }
  };

  const ZONE_ADJACENCY = {
    "old": [
      "gold",
      "river",
      "north",
      "civic"
    ],
    "gold": [
      "old",
      "river",
      "civic",
      "south_ind"
    ],
    "river": [
      "old",
      "gold",
      "resort_bay",
      "west_new"
    ],
    "north": [
      "old",
      "education",
      "west_new",
      "west_town"
    ],
    "education": [
      "north",
      "civic",
      "transit"
    ],
    "civic": [
      "old",
      "gold",
      "education",
      "transit"
    ],
    "transit": [
      "civic",
      "education",
      "east_logistics",
      "south_ind"
    ],
    "south_ind": [
      "gold",
      "transit",
      "south_town",
      "east_logistics"
    ],
    "west_new": [
      "north",
      "river",
      "resort_bay",
      "west_town"
    ],
    "east_logistics": [
      "transit",
      "south_ind",
      "civic"
    ],
    "west_town": [
      "north",
      "west_new"
    ],
    "south_town": [
      "south_ind"
    ],
    "resort_bay": [
      "river",
      "west_new"
    ]
  };

  // 6 类写实县城生态位节点（轻量常驻背景网）
  const ECOLOGY_NODES = [
    {
      "role": "场子老板",
      "zoneId": "old",
      "name": "台球厅陈老板",
      "beat": "最近新换了台呢，熟客带妹子来给免两小时台费"
    },
    {
      "role": "场子领班",
      "zoneId": "old",
      "name": "龙腾梅姐",
      "beat": "盯着晚班点钟单，缺人手时会私下给靠谱熟人介绍顶班"
    },
    {
      "role": "街头技术流",
      "zoneId": "old",
      "name": "改装铺阿强",
      "beat": "专改九号电驴控制器，谁车在路上趴窝或被查风声紧都找他"
    },
    {
      "role": "秩序监管",
      "zoneId": "old",
      "name": "老城交警与城管点",
      "beat": "风声上 3 星后会在解放路口查改装电驴、摊位外摆"
    },
    {
      "role": "县城情报网",
      "zoneId": "old",
      "name": "夜市烧烤老张",
      "beat": "半个县城谁欠谁钱、哪家门面要转租，烤一轮串就能听个七七八八"
    },
    {
      "role": "中间人",
      "zoneId": "gold",
      "name": "二手贩老马",
      "beat": "在金街巷口收放手机与名表，手里总有一手急转好货的消息"
    },
    {
      "role": "商圈门面",
      "zoneId": "gold",
      "name": "金街美甲店林姐",
      "beat": "半条街的奶茶妹和主播都来做指甲，顺嘴能聊出谁最近手头紧或新搬了家"
    },
    {
      "role": "地头蛇摩擦源",
      "zoneId": "river",
      "name": "滨河阔少与黄毛圈",
      "beat": "夜场散场爱在泊车位起哄飙车，容易把片区风声拉高"
    },
    {
      "role": "夜场调度",
      "zoneId": "river",
      "name": "夜巴黎经理阿彪",
      "beat": "管着滨河几家酒吧和丝足会馆的替班排表，熟人打招呼能直接调开厢房"
    },
    {
      "role": "县城情报网",
      "zoneId": "north",
      "name": "桥北房东大姐",
      "beat": "盯着各出租屋水电与合租欠租情况，谁手头紧一目了然"
    },
    {
      "role": "门卫宿管",
      "zoneId": "education",
      "name": "职校门卫老周",
      "beat": "守着文教区东门和夜校停车棚，晚上放行混熟了睁一只眼闭一只眼"
    },
    {
      "role": "体校教头",
      "zoneId": "education",
      "name": "体育馆带队郑教练",
      "beat": "傍晚总带着田径和体操生在操场加练，对队里姑娘去向心里有数"
    },
    {
      "role": "夜间窗口",
      "zoneId": "civic",
      "name": "后街药房值班李姐",
      "beat": "守着县医院后街24小时药房窗口，夜里谁来拿退烧药或事后药她最清楚"
    },
    {
      "role": "场馆管理",
      "zoneId": "civic",
      "name": "体育馆器材老杨",
      "beat": "手里捏着夜间羽毛球/舞房侧门的钥匙，给熟客留场从不多问"
    },
    {
      "role": "站前百事通",
      "zoneId": "transit",
      "name": "客运站小卖部王婶",
      "beat": "从早班车坐到末班收站，谁刚返县、谁半夜骑车等人全逃不过她眼睛"
    },
    {
      "role": "黑车揽客",
      "zoneId": "transit",
      "name": "出站口拼车大刘",
      "beat": "熟悉县城每条小路和哪个路口夜里查车，雨天专拉赶末班车失落的妹子"
    },
    {
      "role": "车间线长",
      "zoneId": "south_ind",
      "name": "宏达二车间娟姐",
      "beat": "手里捏着电子厂排班与请假条，手下几个想兼职挣快钱的小妹常找她换夜班"
    },
    {
      "role": "夜市档主",
      "zoneId": "south_ind",
      "name": "厂门铁板炒饭老赵",
      "beat": "两班倒换班时厂门外排长队，哪栋宿舍搬了新人、谁发了薪请客他全晓得"
    },
    {
      "role": "公寓管家",
      "zoneId": "west_new",
      "name": "锦西公寓物业前台小敏",
      "beat": "管着西环网红公寓门禁卡和快递架，跟住这儿的主播和女老师熟得像姐妹"
    },
    {
      "role": "便利店夜班",
      "zoneId": "west_new",
      "name": "西环24小时店小陈",
      "beat": "后半夜收银盯着门口停的公路车和住户买酒单子，见过不少夜半出门幽会的身影"
    },
    {
      "role": "日结包工",
      "zoneId": "east_logistics",
      "name": "集包场扫码头儿老吴",
      "beat": "夜里派发东郊快递日结单，急着用钱的小妹和临时帮手都归他记工钱"
    },
    {
      "role": "批发行口",
      "zoneId": "east_logistics",
      "name": "水果批发强哥",
      "beat": "凌晨三点起就守着冷库出货，半个县城奶茶店和夜市水果摊都找他拿货"
    },
    {
      "role": "老集修车",
      "zoneId": "west_town",
      "name": "西河修车铺驼背孙叔",
      "beat": "老集口唯一开到半夜的修车铺，过河电驴爆胎或私密约会停偏车都绕不开他"
    },
    {
      "role": "果园看护",
      "zoneId": "south_town",
      "name": "南岗岭脚果园老沈",
      "beat": "平时看护岭脚果园与山路棚屋，周末采摘和夜里想图清静的人常来这片"
    },
    {
      "role": "高端会所",
      "zoneId": "resort_bay",
      "name": "金水湾温泉管家韩总",
      "beat": "打理半山私汤预约和江景大平层物业通道，看重隐私和熟客体面"
    },
    { role:'妆造店主', zoneId:'west_town', placeId:'xihe_ancient_wharf', name:'古镇赵姐', beat:'雨天把户外跟拍换到茶楼骑廊，周末留半小时补妆位' },
    { role:'民宿管家', zoneId:'resort_bay', placeId:'cloud_peak_homestay', name:'民宿陈青', beat:'在村口接驳点核对晚到客人的房号与停车位' },
    { role:'漂流领队', zoneId:'resort_bay', placeId:'jinshui_canyon_rafting', name:'峡谷刘队', beat:'先看水位再放行，停漂时在售票窗贴复开消息' },
    { role:'码头摄影师', zoneId:'river', placeId:'jinshui_cruise_pier', name:'跟拍小夏', beat:'赶末班画舫前在栏杆边和客人核对交片时间' },
    { role:'典当掌柜', zoneId:'old', placeId:'pawn_shop', name:'信诚陆掌柜', beat:'柜台验货按凭证走，月底会提醒老客赎回时间' },
    { role:'银行大堂经理', zoneId:'civic', placeId:'bank_street', name:'银行何姐', beat:'发薪日把取现和办卡分成两队，停机时指路到另一处网点' },
    { role:'驾校教练', zoneId:'east_logistics', placeId:'driving_school_field', name:'驾校吴教练', beat:'早班排科二，雨天延课先通知等候棚里的学员' },
    { role:'铺面中介', zoneId:'old', placeId:'old_realty_agency', name:'老城许姐', beat:'傍晚约店主看毛坯铺，交定金前先核对房东凭证' },
    { role:'南岭接驳调度', zoneId:'south_town', placeId:'bamboo_waterfall_valley', name:'溪谷周师傅', beat:'起雾时把末班接驳改到山脚茶棚旁' },
  ];

  // ----------------------------- 工具函数 -----------------------------
  function hashStr(s) {
    let h = 2166136261;
    const str = String(s || '');
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function clamp(num, min, max) {
    const n = Number(num);
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
  }

  function safeJsonParse(text, fallback = null) {
    try { return JSON.parse(text); } catch { return fallback; }
  }

  function makeId(prefix = 'w') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function trimText(value, limit = 180) {
    if (typeof value !== 'string') return '';
    return value.replace(/\s+/g, ' ').trim().slice(0, limit);
  }

  function nowMs() {
    try { return (hostPage.performance || performance).now(); } catch { return Date.now(); }
  }

  function getHostContext() {
    try {
      if (typeof SillyTavern !== 'undefined' && typeof SillyTavern.getContext === 'function') {
        return SillyTavern.getContext();
      }
      if (typeof hostPage.SillyTavern?.getContext === 'function') {
        return hostPage.SillyTavern.getContext();
      }
    } catch {}
    return null;
  }

  function getLastIdSafe() {
    try {
      if (typeof getLastMessageId === 'function') return Number(getLastMessageId());
      if (typeof hostPage.TavernHelper?.getLastMessageId === 'function') {
        return Number(hostPage.TavernHelper.getLastMessageId());
      }
    } catch {}
    return -1;
  }

  function getChatMessagesSafe(range) {
    try {
      if (typeof getChatMessages === 'function') return getChatMessages(range) || [];
      if (typeof hostPage.TavernHelper?.getChatMessages === 'function') {
        return hostPage.TavernHelper.getChatMessages(range) || [];
      }
    } catch {}
    return [];
  }

  function getChatScope() {
    const ctx = getHostContext();
    const chatId = ctx?.getCurrentChatId?.() || ctx?.chatId || ctx?.chat_metadata?.chat_id || '';
    if (typeof chatId === 'string' && chatId.trim()) return chatId.trim();
    const charId = ctx?.characterId ?? '';
    const name2 = ctx?.name2 || '';
    if (charId !== '' || name2) return `char:${charId}:${name2}`;
    return '';
  }

  function readLatestCountyStat(lastId = getLastIdSafe()) {
    if (lastId < 0) return null;
    const start = Math.max(0, lastId - 6);
    const msgs = getChatMessagesSafe(`${start}-${lastId}`);
    for (let i = msgs.length - 1; i >= 0; i--) {
      const stat = msgs[i]?.data?.stat_data;
      if (stat?.scene?.county_name === '金河县') return countyV61Filter().view(stat);
    }
    return null;
  }

  function safeLsGet(key) {
    try { return hostPage.localStorage?.getItem(key) ?? null; } catch { return null; }
  }

  function safeLsSet(key, val) {
    try { hostPage.localStorage?.setItem(key, val); return true; } catch { return false; }
  }

  function cleanText(raw) {
    return String(raw || '')
      .replace(/<\s*think\b[^>]*>[\s\S]*?<\/\s*think\s*>/gi, ' ')
      .replace(/<\s*(?:UpdateVariable|Analysis|initvar|JSONPatch)\b[^>]*>[\s\S]*?<\/\s*(?:UpdateVariable|Analysis|initvar|JSONPatch)\s*>/gi, ' ')
      .replace(/<\s*StatusPlaceHolderImpl\b[^>]*\/?>/gi, ' ')
      .replace(/(?:<!--|&lt;!--|《《-)[ \t]*jinhe-floor[\s\S]*?(?:-->|&gt;|-》》)/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // ----------------------------- 存储层（IDB + localStorage 同步镜像） -----------------------------
  function defaultSettings() {
    return {
      simEnabled: true,
      dynamicLoreEnabled: true,
      maxInjectChars: 1100,
      gazetteAutoEnabled: false,
    };
  }

  function cloneZoneDefaults() {
    const out = {};
    for (const [k, v] of Object.entries(ZONE_DEFAULTS)) out[k] = { ...v };
    return out;
  }

  function createEmptyWorldStore(scopeKey) {
    return {
      version: 1,
      rev: 0,
      scopeKey,
      settings: defaultSettings(),
      lastSyncedFloor: -1,
      lastFloor: -1,
      lastTickKey: '',
      lastGazetteDay: 0,
      weatherState: { id: 'clear_breeze', rainStreak: 0 },
      activeVehicleId: 'ebike_mod',
      ownedVehicleIds: ['walk', 'ebike_stock', 'ebike_mod'],
      vehicleMods: {},
      vehicleMeta: {},
      customVehicles: [],
      staffAssignments: {},
      propertyResidents: {},
      enabledModIds: [],
      enabledDialectIds: [],
      personDialectBindings: {},
      enabledWorldviewIds: [],
      zones: cloneZoneDefaults(),
      npcStates: {},
      offscreenEvents: [],
      ripples: [],
      debts: [],
      dynamicLore: [],
      gazettes: [],
      activeHook: null,
      lastHookFloor: -10,
      processedFloors: {},
      lifeMilestones: [],
    };
  }

  function normalizeWorldStore(raw, scopeKey) {
    const base = createEmptyWorldStore(scopeKey);
    if (!raw || typeof raw !== 'object') return base;
    base.rev = Number.isInteger(raw.rev) && raw.rev >= 0 ? raw.rev : 0;
    const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    base.settings = {
      simEnabled: s.simEnabled !== false,
      dynamicLoreEnabled: s.dynamicLoreEnabled !== false,
      maxInjectChars: Math.round(clamp(s.maxInjectChars ?? 1100, 450, 3200)),
      gazetteAutoEnabled: s.gazetteAutoEnabled === true,
    };
    base.lastSyncedFloor = Number.isInteger(raw.lastSyncedFloor) ? raw.lastSyncedFloor : -1;
    base.lastFloor = Number.isInteger(raw.lastFloor) ? raw.lastFloor : -1;
    base.lastTickKey = typeof raw.lastTickKey === 'string' ? raw.lastTickKey : '';
    base.lastGazetteDay = Number.isInteger(raw.lastGazetteDay) ? raw.lastGazetteDay : 0;
    base.activeVehicleId = typeof raw.activeVehicleId === 'string' && raw.activeVehicleId ? raw.activeVehicleId : 'ebike_mod';
    if (Array.isArray(raw.ownedVehicleIds)) {
      const owned = new Set(['walk', 'ebike_stock', 'ebike_mod']);
      for (const id of raw.ownedVehicleIds) {
        if (typeof id === 'string' && id.trim()) owned.add(id.trim());
      }
      base.ownedVehicleIds = [...owned];
    }
    if (BASE_VEHICLES.some(v => v.id === base.activeVehicleId) && !base.ownedVehicleIds.includes(base.activeVehicleId)) {
      base.ownedVehicleIds.push(base.activeVehicleId);
    }
    if (raw.vehicleMods && typeof raw.vehicleMods === 'object' && !Array.isArray(raw.vehicleMods)) {
      const validModIds = new Set(VEHICLE_MODS.map(m => m.id));
      for (const [vid, list] of Object.entries(raw.vehicleMods)) {
        if (typeof vid !== 'string' || !Array.isArray(list)) continue;
        const clean = [...new Set(list.filter(mid => validModIds.has(mid)))];
        if (clean.length) base.vehicleMods[vid] = clean;
      }
    }
    if (raw.vehicleMeta && typeof raw.vehicleMeta === 'object' && !Array.isArray(raw.vehicleMeta)) {
      for (const [vid, meta] of Object.entries(raw.vehicleMeta)) {
        if (typeof vid !== 'string' || !meta || typeof meta !== 'object') continue;
        base.vehicleMeta[vid] = {
          nickname: trimText(meta.nickname, 20),
          plate: trimText(meta.plate, 14),
          color: VEHICLE_COLORS.includes(meta.color) ? meta.color : '原厂色',
        };
      }
    }
    if (Array.isArray(raw.customVehicles)) {
      const ids = new Set();
      for (const entry of raw.customVehicles.slice(0, 30)) {
        if (!/^custom_vehicle_[a-z0-9_]{1,40}$/.test(entry?.id || '') || ids.has(entry.id)) continue;
        const vehicle = customVehicle(entry.id, entry);
        if (!vehicle.name) continue;
        base.customVehicles.push(vehicle);
        ids.add(entry.id);
      }
    }
    if (base.activeVehicleId.startsWith('custom_vehicle_') && !base.customVehicles.some(v => v.id === base.activeVehicleId)) {
      base.activeVehicleId = 'ebike_mod';
    }
    base.staffAssignments = raw.staffAssignments && typeof raw.staffAssignments === 'object' ? raw.staffAssignments : {};
    base.propertyResidents = {};
    if (raw.propertyResidents && typeof raw.propertyResidents === 'object' && !Array.isArray(raw.propertyResidents)) {
      for (const [pid, rec] of Object.entries(raw.propertyResidents)) {
        if (typeof pid !== 'string' || !pid.trim() || !rec || typeof rec !== 'object') continue;
        const list = Array.isArray(rec.residents) ? rec.residents
          .filter(r => r && typeof r === 'object' && typeof r.girlId === 'string' && r.girlId.trim())
          .map(r => ({
            girlId: trimText(r.girlId, 64),
            girlName: trimText(r.girlName || r.girlId, 24),
            status: ['同居', '免费借住', '金屋藏娇', '姐妹合住'].includes(r.status) ? r.status : '同居',
            movedInAt: Number(r.movedInAt) || Date.now(),
          })) : [];
        if (list.length) {
          base.propertyResidents[pid.trim()] = {
            propertyId: pid.trim(),
            propertyName: trimText(rec.propertyName || pid, 40),
            residents: list,
          };
        }
      }
    }
    base.enabledModIds = Array.isArray(raw.enabledModIds)
      ? [...new Set(raw.enabledModIds.filter(id => typeof id === 'string' && id.trim()))]
      : [];
    base.enabledDialectIds = Array.isArray(raw.enabledDialectIds)
      ? [...new Set(raw.enabledDialectIds.filter(id => typeof id === 'string' && id.trim()))]
      : [];
    base.personDialectBindings = raw.personDialectBindings && typeof raw.personDialectBindings === 'object' && !Array.isArray(raw.personDialectBindings)
      ? Object.fromEntries(
        Object.entries(raw.personDialectBindings)
          .filter(([k, v]) => typeof k === 'string' && k.trim() && typeof v === 'string' && v.trim())
          .map(([k, v]) => [k.trim(), v.trim()]),
      )
      : {};
    base.enabledWorldviewIds = Array.isArray(raw.enabledWorldviewIds)
      ? [...new Set(raw.enabledWorldviewIds.filter(id => typeof id === 'string' && id.trim()))]
      : [];
    if (raw.weatherState && WEATHERS.some(w => w.id === raw.weatherState.id)) {
      base.weatherState = {
        id: raw.weatherState.id,
        rainStreak: Math.max(0, Number(raw.weatherState.rainStreak) || 0),
      };
    }
    if (raw.zones && typeof raw.zones === 'object') {
      for (const [zid, def] of Object.entries(ZONE_DEFAULTS)) {
        const z = raw.zones[zid];
        if (z && typeof z === 'object') {
          base.zones[zid] = {
            id: zid,
            name: def.name,
            heat: Math.round(clamp(z.heat ?? def.heat, 0, 100)),
            prosperity: Math.round(clamp(z.prosperity ?? def.prosperity, 0, 100)),
            nightlife: Math.round(clamp(z.nightlife ?? def.nightlife, 0, 100)),
            reputation: Math.round(clamp(z.reputation ?? def.reputation, -100, 100)),
            alert: trimText(z.alert || '', 60),
          };
        }
      }
      for (const [zid, z] of Object.entries(raw.zones)) {
        if (!ZONE_DEFAULTS[zid] && z && typeof z === 'object' && z.modId) {
          base.zones[zid] = {
            id: zid,
            name: trimText(z.name || zid, 30),
            heat: Math.round(clamp(z.heat ?? 20, 0, 100)),
            prosperity: Math.round(clamp(z.prosperity ?? 55, 0, 100)),
            nightlife: Math.round(clamp(z.nightlife ?? 55, 0, 100)),
            reputation: Math.round(clamp(z.reputation ?? 0, -100, 100)),
            alert: trimText(z.alert || '', 60),
            modId: String(z.modId),
          };
        }
      }
    }
    base.npcStates = raw.npcStates && typeof raw.npcStates === 'object' ? raw.npcStates : {};
    base.offscreenEvents = Array.isArray(raw.offscreenEvents) ? raw.offscreenEvents.slice(-24) : [];
    base.ripples = Array.isArray(raw.ripples) ? raw.ripples.slice(-30) : [];
    base.debts = Array.isArray(raw.debts) ? raw.debts.slice(-30) : [];
    base.dynamicLore = Array.isArray(raw.dynamicLore)
      ? raw.dynamicLore.filter(e => e && typeof e.title === 'string' && typeof e.content === 'string')
      : [];
    base.gazettes = Array.isArray(raw.gazettes)
      ? raw.gazettes.filter(g => g && typeof g.headline === 'string' && Array.isArray(g.items)).slice(-6)
      : [];
    base.activeHook = raw.activeHook && typeof raw.activeHook === 'object' ? raw.activeHook : null;
    base.lastHookFloor = Number.isInteger(raw.lastHookFloor) ? raw.lastHookFloor : -10;
    base.processedFloors = raw.processedFloors && typeof raw.processedFloors === 'object' ? raw.processedFloors : {};
    base.lifeMilestones = Array.isArray(raw.lifeMilestones)
      ? raw.lifeMilestones.filter(m => m && typeof m.gid === 'string' && typeof m.text === 'string').slice(-60)
      : [];
    for (const [zid, def] of Object.entries(ZONE_DEFAULTS)) {
      if (!base.zones[zid]) base.zones[zid] = { ...def };
    }
    return base;
  }

  function openIdb() {
    if (idbPromise) return idbPromise;
    let blocked = false;
    idbPromise = new Promise(resolve => {
      try {
        const factory = hostPage.indexedDB || globalThis.indexedDB;
        if (!factory) return resolve(null);
        const req = factory.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
        };
        req.onblocked = () => { blocked = true; resolve(null); };
        req.onsuccess = () => {
          const db = req.result;
          if (blocked || disposed) { db.close(); resolve(null); return; }
          db.onversionchange = db.onclose = () => { db.close(); idbPromise = null; };
          resolve(db);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    }).then(db => {
      if (!db) idbPromise = null;
      return db;
    });
    return idbPromise;
  }

  async function idbGet(key) {
    const db = await openIdb();
    if (!db) return undefined;
    return new Promise(resolve => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = tx.onabort = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  }

  async function idbPut(key, val) {
    const db = await openIdb();
    if (!db) return false;
    return new Promise(resolve => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        const entries = tx.objectStore(IDB_STORE);
        const prior = entries.get(key);
        prior.onsuccess = () => {
          if (!(prior.result?.rev > val.rev)) entries.put(val, key);
        };
        tx.oncomplete = () => resolve(true);
        tx.onerror = tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  function getOrInitWorldSync(scopeKey) {
    if (!scopeKey) return null;
    if (worldStores.has(scopeKey)) return worldStores.get(scopeKey);
    const cached = safeJsonParse(safeLsGet(CHAT_CACHE_PREFIX + scopeKey), null);
    const store = normalizeWorldStore(cached, scopeKey);
    worldStores.set(scopeKey, store);
    return store;
  }

  async function hydrateWorld(scopeKey) {
    if (!scopeKey) return null;
    if (hydratedWorldScopes.has(scopeKey)) return getOrInitWorldSync(scopeKey);
    if (pendingWorldHydrations.has(scopeKey)) return pendingWorldHydrations.get(scopeKey);
    const pending = idbGet(scopeKey).then(fromDb => {
      const local = getOrInitWorldSync(scopeKey);
      if (disposed || hydratedWorldScopes.has(scopeKey) || fromDb === undefined) return local;
      hydratedWorldScopes.add(scopeKey);
      if (!fromDb || typeof fromDb !== 'object') return local;
      const dbStore = normalizeWorldStore(fromDb, scopeKey);
      const weight = store => store.dynamicLore.length * 5 + store.ripples.length * 3 + store.lastFloor;
      if (dbStore.rev > local.rev || (dbStore.rev === local.rev && weight(dbStore) > weight(local))) {
        worldStores.set(scopeKey, dbStore);
        return dbStore;
      }
      return local;
    }).finally(() => pendingWorldHydrations.delete(scopeKey));
    pendingWorldHydrations.set(scopeKey, pending);
    return pending;
  }

  function persistWorld(store) {
    if (!store || !store.scopeKey) return;
    hydratedWorldScopes.add(store.scopeKey);
    store.rev = (Number.isInteger(store.rev) ? store.rev : 0) + 1;
    // 严格控制单存档世界数据体量
    if (store.offscreenEvents.length > 24) store.offscreenEvents = store.offscreenEvents.slice(-24);
    if (store.ripples.length > 30) store.ripples = store.ripples.slice(-30);
    if (store.debts.length > 30) store.debts = store.debts.slice(-30);
    if (Array.isArray(store.lifeMilestones) && store.lifeMilestones.length > 60) store.lifeMilestones = store.lifeMilestones.slice(-60);
    if (Array.isArray(store.gazettes) && store.gazettes.length > 6) store.gazettes = store.gazettes.slice(-6);
    const { scopeKey } = store;
    safeLsSet(CHAT_CACHE_PREFIX + scopeKey, JSON.stringify(store));
    const snapshot = structuredClone(store);
    const pending = (pendingWorldWrites.get(scopeKey) || Promise.resolve())
      .then(() => idbPut(scopeKey, snapshot))
      .then(ok => {
        if (!ok && scopeKey === getChatScope()) hostPage.__jinheRecordDiag?.('universe', '世界记录写入 IndexedDB 失败');
      }).finally(() => {
        if (pendingWorldWrites.get(scopeKey) === pending) pendingWorldWrites.delete(scopeKey);
      });
    pendingWorldWrites.set(scopeKey, pending);
  }

  // ----------------------------- Mod / DLC 热插拔仓库与校验 -----------------------------
  function openModIdb() {
    if (modIdbPromise) return modIdbPromise;
    modIdbPromise = new Promise(resolve => {
      try {
        const factory = hostPage.indexedDB || globalThis.indexedDB;
        if (!factory) return resolve(null);
        const req = factory.open(MOD_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(MOD_IDB_STORE)) db.createObjectStore(MOD_IDB_STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return modIdbPromise;
  }

  function validateModPackage(rawPkg) {
    const pkg = typeof rawPkg === 'string' ? safeJsonParse(rawPkg, null) : rawPkg;
    if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
      throw new Error('Mod 文件必须是合法的 JSON 对象');
    }
    if (pkg.schemaVersion !== 1) {
      throw new Error('仅支持 schemaVersion === 1 的 .jinhe-mod.json');
    }
    const m = pkg.manifest;
    if (!m || typeof m !== 'object') throw new Error('Mod 缺少 manifest 清单');
    const id = String(m.id || '').trim();
    if (!/^[a-z0-9][a-z0-9_-]{2,48}$/.test(id)) {
      throw new Error('manifest.id 格式无效（需 3~49 位小写字母/数字/_/-）');
    }
    const name = trimText(m.name || '', 40);
    const version = trimText(m.version || '', 24);
    if (!name || !version) throw new Error('manifest.name 和 manifest.version 不能为空');

    const arr = v => (Array.isArray(v) ? v : []);
    const phoneApps = arr(pkg.phoneApps).map(app => {
      if (!app || typeof app !== 'object' || !app.id || !app.name || typeof app.html !== 'string') {
        throw new Error('phoneApps 条目缺少 id / name / html');
      }
      if (/<script\b[^>]*\bsrc\s*=/i.test(app.html)) {
        throw new Error(`安全拦截：应用「${app.name}」包含外部远程脚本标签`);
      }
      return {
        id: String(app.id).trim(),
        name: trimText(app.name, 20),
        summary: trimText(app.summary || '', 120),
        icon: trimText(app.icon || 'store-sparkles', 24),
        color: ['jade', 'amber', 'blue', 'plum', 'rose', 'mint'].includes(app.color) ? app.color : 'amber',
        category: `DLC · ${name}`,
        engine: 'sandbox',
        permissions: {
          world: app.permissions?.world !== false,
          ai: Boolean(app.permissions?.ai),
          story: app.permissions?.story !== false,
          social: Boolean(app.permissions?.social),
          wallet: Boolean(app.permissions?.wallet),
          tts: Boolean(app.permissions?.tts),
          image: Boolean(app.permissions?.image),
        },
        storageScope: app.storageScope === 'global' ? 'global' : 'chat',
        storySync: Boolean(app.storySync),
        html: app.html,
      };
    });

    return {
      schemaVersion: 1,
      manifest: {
        id,
        name,
        version,
        author: trimText(m.author || '匿名作者', 32),
        minCoreVersion: trimText(m.minCoreVersion || '3.7.0', 20),
        description: trimText(m.description || '', 180),
        conflicts: arr(m.conflicts).map(x => String(x || '').trim()).filter(Boolean),
      },
      zones: arr(pkg.zones).filter(z => z && z.id && z.name).map(z => ({
        id: String(z.id).trim(),
        name: trimText(z.name, 30),
        heat: Math.round(clamp(z.heat ?? 24, 0, 100)),
        prosperity: Math.round(clamp(z.prosperity ?? 55, 0, 100)),
        nightlife: Math.round(clamp(z.nightlife ?? 65, 0, 100)),
        reputation: Math.round(clamp(z.reputation ?? 0, -100, 100)),
      })),
      places: arr(pkg.places).filter(p => p && p.id && p.name && p.zone).map(p => ({
        id: String(p.id).trim(),
        name: trimText(p.name, 28),
        zone: String(p.zone).trim(),
        area: trimText(p.area || '', 28),
        x: Number.isFinite(Number(p.x)) ? clamp(p.x, 8, 92) : null,
        y: Number.isFinite(Number(p.y)) ? clamp(p.y, 10, 90) : null,
        openHours: trimText(p.openHours || '', 30),
        note: trimText(p.note || '', 60),
        aliases: arr(p.aliases).map(a => trimText(a, 24)).filter(Boolean),
      })),
      routes: arr(pkg.routes).filter(r => r && r.from && r.to).map(r => ({
        id: trimText(r.id || `${r.from}_${r.to}`, 40),
        from: String(r.from).trim(),
        to: String(r.to).trim(),
        minutes: Math.round(clamp(r.minutes ?? 10, 1, 180)),
        condition: trimText(r.condition || '', 60),
      })),
      vehicles: arr(pkg.vehicles).filter(v => v && v.id && v.name).map(v => ({
        id: String(v.id).trim(),
        name: trimText(v.name, 24),
        speed: clamp(v.speed ?? 2.0, 0.5, 5.0),
        seats: Math.round(clamp(v.seats ?? 2, 1, 6)),
        rainCover: Boolean(v.rainCover),
        checkRisk: Math.round(clamp(v.checkRisk ?? 2, 0, 5)),
        note: trimText(v.note || '', 80),
      })),
      characters: arr(pkg.characters).filter(c => c && c.id && c.name).map(c => ({
        id: String(c.id).trim(),
        name: trimText(c.name, 24),
        dialect_label: trimText(c.dialect_label || '普通话', 24),
        homeZone: String(c.homeZone || 'old').trim(),
        workZone: String(c.workZone || c.homeZone || 'old').trim(),
        profile: trimText(c.profile || '', 200),
        slots: c.slots && typeof c.slots === 'object' ? c.slots : {},
      })),
      events: arr(pkg.events).filter(e => e && e.text).map(e => ({
        id: trimText(e.id || makeId('mev'), 40),
        zoneId: String(e.zoneId || '').trim(),
        minHeat: Number.isFinite(Number(e.minHeat)) ? Number(e.minHeat) : 0,
        period: trimText(e.period || '', 16),
        text: trimText(e.text, 160),
      })),
      rumors: arr(pkg.rumors).map(r => trimText(r, 120)).filter(Boolean),
      jobs: arr(pkg.jobs).filter(j => j && j.title).map(j => ({
        id: trimText(j.id || makeId('mjb'), 40),
        title: trimText(j.title, 40),
        zoneId: String(j.zoneId || '').trim(),
        pay: Math.round(clamp(j.pay ?? 150, 10, 50000)),
        detail: trimText(j.detail || '', 120),
      })),
      loreSnippets: arr(pkg.loreSnippets).filter(l => l && l.title && l.content).map(l => ({
        id: trimText(l.id || makeId('mlr'), 48),
        title: trimText(l.title, 40),
        content: trimText(l.content, 280),
        keywords: arr(l.keywords).map(k => trimText(k, 24)).filter(Boolean),
        zoneIds: arr(l.zoneIds).map(z => String(z).trim()).filter(Boolean),
        personIds: arr(l.personIds).map(p => String(p).trim()).filter(Boolean),
        visibility: ['public', 'zone', 'private'].includes(l.visibility) ? l.visibility : 'public',
        stage: trimText(l.stage || `DLC:${name}`, 24),
        weight: Math.round(clamp(l.weight ?? 4, 1, 5)),
      })),
      dialects: arr(pkg.dialects).map(d => validateDialectPack(d)),
      worldviews: arr(pkg.worldviews).map(w => validateWorldviewPack(w)),
      phoneApps,
    };
  }

  // ----------------------------- 自定义方言包 & 新增世界观仓库与校验 -----------------------------
  function assertNoScriptHtml(value, label) {
    const text = typeof value === 'string' ? value : JSON.stringify(value || '');
    if (/<\s*script\b/i.test(text)) {
      throw new Error(`安全拦截：${label} 包含不被允许的 script 标签`);
    }
  }

  function openPackIdb() {
    if (packIdbPromise) return packIdbPromise;
    packIdbPromise = new Promise(resolve => {
      try {
        const factory = hostPage.indexedDB || globalThis.indexedDB;
        if (!factory) return resolve(null);
        const req = factory.open(PACK_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(PACK_DIALECT_STORE)) db.createObjectStore(PACK_DIALECT_STORE);
          if (!db.objectStoreNames.contains(PACK_WORLDVIEW_STORE)) db.createObjectStore(PACK_WORLDVIEW_STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return packIdbPromise;
  }

  function validateDialectPack(raw) {
    const obj = typeof raw === 'string' ? safeJsonParse(raw, null) : raw;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new Error('方言包必须是合法 JSON 对象');
    }
    if (obj.schemaVersion !== undefined && obj.schemaVersion !== 1) {
      throw new Error('仅支持 schemaVersion === 1 的方言包');
    }
    assertNoScriptHtml(obj, '方言包');
    const id = String(obj.id || '').trim();
    if (!/^[a-z0-9][a-z0-9_-]{1,48}$/.test(id)) {
      throw new Error('方言包 id 格式无效（需 2~49 位小写字母/数字/_/-）');
    }
    const name = trimText(obj.name || '', 36);
    if (!name) throw new Error('方言包名称（name）不能为空');
    const arr = v => (Array.isArray(v) ? v : []);
    const coreTraits = trimText(obj.coreTraits || '', 320);
    const sfwSamples = arr(obj.sfwSamples).map(s => trimText(String(s || ''), 140)).filter(Boolean).slice(0, 12);
    if (!coreTraits && !sfwSamples.length) {
      throw new Error(`方言包「${name}」至少需要填写核心口音特征（coreTraits）或一条日常示例台词（sfwSamples）`);
    }
    return {
      schemaVersion: 1,
      kind: 'dialect',
      id,
      name,
      author: trimText(obj.author || '玩家自制', 32) || '玩家自制',
      version: trimText(obj.version || '1.0.0', 24) || '1.0.0',
      description: trimText(obj.description || '', 160),
      aliases: [...new Set([name, ...arr(obj.aliases).map(a => trimText(String(a || ''), 24)).filter(Boolean)])].slice(0, 16),
      coreTraits,
      vocabMap: arr(obj.vocabMap).map(s => trimText(String(s || ''), 80)).filter(Boolean).slice(0, 16),
      avoid: arr(obj.avoid).map(s => trimText(String(s || ''), 80)).filter(Boolean).slice(0, 8),
      sfwSamples,
      nsfwSamples: arr(obj.nsfwSamples).map(s => trimText(String(s || ''), 180)).filter(Boolean).slice(0, 8),
      scope: obj.scope === 'global' ? 'global' : 'auto',
    };
  }

  function validateWorldviewPack(raw) {
    const obj = typeof raw === 'string' ? safeJsonParse(raw, null) : raw;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new Error('世界观扩展包必须是合法 JSON 对象');
    }
    if (obj.schemaVersion !== undefined && obj.schemaVersion !== 1) {
      throw new Error('仅支持 schemaVersion === 1 的世界观扩展包');
    }
    assertNoScriptHtml(obj, '世界观扩展包');
    const id = String(obj.id || '').trim();
    if (!/^[a-z0-9][a-z0-9_-]{1,48}$/.test(id)) {
      throw new Error('世界观包 id 格式无效（需 2~49 位小写字母/数字/_/-）');
    }
    const name = trimText(obj.name || '', 44);
    if (!name) throw new Error('世界观名称（name）不能为空');
    const arr = v => (Array.isArray(v) ? v : []);
    const summary = trimText(obj.summary || '', 320);
    const rules = arr(obj.rules).map(r => trimText(String(r || ''), 120)).filter(Boolean).slice(0, 12);
    const promptText = trimText(obj.promptText || '', 900);
    if (!summary && !rules.length && !promptText) {
      throw new Error(`世界观「${name}」至少需要填写核心背景梗概、世界规则或补充设定正文`);
    }
    return {
      schemaVersion: 1,
      kind: 'worldview',
      id,
      name,
      author: trimText(obj.author || '玩家自制', 32) || '玩家自制',
      version: trimText(obj.version || '1.0.0', 24) || '1.0.0',
      mode: obj.mode === 'override' ? 'override' : 'append',
      priority: Math.round(clamp(obj.priority ?? 10, 0, 100)),
      eraTone: trimText(obj.eraTone || '', 60),
      summary,
      geography: trimText(obj.geography || '', 240),
      factions: arr(obj.factions).map(f => trimText(String(f || ''), 48)).filter(Boolean).slice(0, 12),
      rules,
      promptText,
      keywords: arr(obj.keywords).map(k => trimText(String(k || ''), 24)).filter(Boolean).slice(0, 20),
      alwaysInject: obj.alwaysInject !== false,
    };
  }

  function loadPacksFromLocalSync() {
    if (dialectRegistry.size === 0) {
      const dArr = safeJsonParse(safeLsGet(DIALECT_CACHE_KEY), []);
      if (Array.isArray(dArr)) {
        for (const item of dArr) {
          try { const d = validateDialectPack(item); dialectRegistry.set(d.id, d); } catch {}
        }
      }
    }
    if (worldviewRegistry.size === 0) {
      const wArr = safeJsonParse(safeLsGet(WORLDVIEW_CACHE_KEY), []);
      if (Array.isArray(wArr)) {
        for (const item of wArr) {
          try { const w = validateWorldviewPack(item); worldviewRegistry.set(w.id, w); } catch {}
        }
      }
    }
  }

  async function hydratePackRegistries() {
    loadPacksFromLocalSync();
    const db = await openPackIdb();
    if (!db) return;
    const readAll = storeName => new Promise(resolve => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    const [dList, wList] = await Promise.all([readAll(PACK_DIALECT_STORE), readAll(PACK_WORLDVIEW_STORE)]);
    for (const item of dList) {
      try { const d = validateDialectPack(item); dialectRegistry.set(d.id, d); } catch {}
    }
    for (const item of wList) {
      try { const w = validateWorldviewPack(item); worldviewRegistry.set(w.id, w); } catch {}
    }
  }

  function persistDialectRegistry() {
    const list = [...dialectRegistry.values()];
    safeLsSet(DIALECT_CACHE_KEY, JSON.stringify(list));
    void openPackIdb().then(db => {
      if (!db) return;
      try {
        const tx = db.transaction(PACK_DIALECT_STORE, 'readwrite');
        const st = tx.objectStore(PACK_DIALECT_STORE);
        st.clear();
        for (const d of list) st.put(d, d.id);
      } catch {}
    });
  }

  function persistWorldviewRegistry() {
    const list = [...worldviewRegistry.values()];
    safeLsSet(WORLDVIEW_CACHE_KEY, JSON.stringify(list));
    void openPackIdb().then(db => {
      if (!db) return;
      try {
        const tx = db.transaction(PACK_WORLDVIEW_STORE, 'readwrite');
        const st = tx.objectStore(PACK_WORLDVIEW_STORE);
        st.clear();
        for (const w of list) st.put(w, w.id);
      } catch {}
    });
  }

  function getEnabledDialects(store) {
    loadPacksFromLocalSync();
    const map = new Map();
    if (store && Array.isArray(store.enabledDialectIds)) {
      for (const id of store.enabledDialectIds) {
        const d = dialectRegistry.get(id);
        if (d) map.set(d.id, d);
      }
    }
    for (const mod of getEnabledMods(store)) {
      for (const d of (mod.dialects || [])) map.set(d.id, { ...d, fromMod: mod.manifest.name });
    }
    return [...map.values()];
  }

  function getEnabledWorldviews(store) {
    loadPacksFromLocalSync();
    const map = new Map();
    if (store && Array.isArray(store.enabledWorldviewIds)) {
      for (const id of store.enabledWorldviewIds) {
        const w = worldviewRegistry.get(id);
        if (w) map.set(w.id, w);
      }
    }
    for (const mod of getEnabledMods(store)) {
      for (const w of (mod.worldviews || [])) map.set(w.id, { ...w, fromMod: mod.manifest.name });
    }
    return [...map.values()].sort((a, b) => (b.priority || 0) - (a.priority || 0));
  }

  function loadModsFromLocalSync() {
    if (modRegistry.size > 0) return;
    const arr = safeJsonParse(safeLsGet(MOD_CACHE_KEY), []);
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      try {
        const clean = validateModPackage(item);
        modRegistry.set(clean.manifest.id, clean);
      } catch {}
    }
  }

  async function hydrateModRegistry() {
    loadModsFromLocalSync();
    const db = await openModIdb();
    if (!db) return;
    const all = await new Promise(resolve => {
      try {
        const tx = db.transaction(MOD_IDB_STORE, 'readonly');
        const req = tx.objectStore(MOD_IDB_STORE).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    for (const item of all) {
      try {
        const clean = validateModPackage(item);
        modRegistry.set(clean.manifest.id, clean);
      } catch {}
    }
  }

  function persistModsRegistry() {
    const list = [...modRegistry.values()];
    safeLsSet(MOD_CACHE_KEY, JSON.stringify(list));
    void openModIdb().then(db => {
      if (!db) return;
      try {
        const tx = db.transaction(MOD_IDB_STORE, 'readwrite');
        const st = tx.objectStore(MOD_IDB_STORE);
        st.clear();
        for (const mod of list) st.put(mod, mod.manifest.id);
      } catch {}
    });
  }

  function getEnabledMods(store) {
    loadModsFromLocalSync();
    if (!store || !Array.isArray(store.enabledModIds)) return [];
    const out = [];
    for (const id of store.enabledModIds) {
      const mod = modRegistry.get(id);
      if (mod) out.push(mod);
    }
    return out;
  }

  function checkModConflicts(targetId, enabledIds) {
    const target = modRegistry.get(targetId);
    if (!target) throw new Error('未找到指定的 Mod');
    const others = (enabledIds || []).filter(id => id !== targetId).map(id => modRegistry.get(id)).filter(Boolean);
    for (const other of others) {
      if (target.manifest.conflicts.includes(other.manifest.id) || other.manifest.conflicts.includes(targetId)) {
        return `与已启用的「${other.manifest.name}」存在互斥冲突`;
      }
      const otherZones = new Set(other.zones.map(z => z.id));
      for (const z of target.zones) {
        if (otherZones.has(z.id)) return `片区 ID「${z.id}」与「${other.manifest.name}」冲突`;
      }
      const otherPlaces = new Set(other.places.map(p => p.id));
      for (const p of target.places) {
        if (otherPlaces.has(p.id)) return `地点 ID「${p.id}」与「${other.manifest.name}」冲突`;
      }
      const otherChars = new Set(other.characters.map(c => c.id));
      for (const c of target.characters) {
        if (otherChars.has(c.id)) return `人物 ID「${c.id}」与「${other.manifest.name}」冲突`;
      }
    }
    return '';
  }

  function syncEnabledModZones(store) {
    if (!store) return;
    const enabled = getEnabledMods(store);
    const activeModZones = new Map();
    for (const mod of enabled) {
      for (const z of mod.zones) {
        activeModZones.set(z.id, { ...z, modId: mod.manifest.id });
      }
    }
    for (const zid of Object.keys(store.zones)) {
      if (!ZONE_DEFAULTS[zid] && !activeModZones.has(zid)) {
        delete store.zones[zid];
        phoneWorldSnapshot = undefined;
      }
    }
    for (const [zid, def] of activeModZones.entries()) {
      if (!store.zones[zid]) {
        phoneWorldSnapshot = undefined;
        store.zones[zid] = { id: zid, name: def.name, heat: def.heat, prosperity: def.prosperity, nightlife: def.nightlife, reputation: def.reputation, alert: '', modId: def.modId };
      } else {
        if (store.zones[zid].name !== def.name) phoneWorldSnapshot = undefined;
        store.zones[zid].name = def.name;
        store.zones[zid].modId = def.modId;
      }
    }
  }

  function customVehicle(id, input) {
    const rainCover = input?.rainCover === true;
    const seats = Math.round(clamp(input?.seats ?? 2, 1, 9));
    return {
      id,
      brand: trimText(input?.brand, 12) || '自建',
      name: trimText(input?.name, 24),
      category: rainCover ? 'economy' : 'ebike',
      type: rainCover || seats >= 3 ? 'car' : 'two_wheel',
      price: Math.max(0, Math.round(Number(input?.price) || 0)),
      defaultOwned: true,
      speed: clamp(input?.speed ?? 2.5, 0.5, 6),
      seats,
      rainCover,
      checkRisk: Math.round(clamp(input?.checkRisk ?? 1, 0, 4)),
      prestige: Math.round(clamp(input?.prestige ?? 2, 0, 5)),
      privacy: Math.round(clamp(input?.privacy ?? (rainCover ? 2 : 1), 0, 4)),
      cargo: Math.round(clamp(input?.cargo ?? (rainCover ? 2 : 1), 0, 4)),
      note: trimText(input?.note, 80),
    };
  }

  function enrichVehicle(v, store) {
    const ownedSet = new Set(Array.isArray(store?.ownedVehicleIds) ? store.ownedVehicleIds : ['walk', 'ebike_stock', 'ebike_mod']);
    const owned = v.source === 'custom' || v.source !== 'core' || v.defaultOwned === true || ownedSet.has(v.id);
    const installedIds = Array.isArray(store?.vehicleMods?.[v.id]) ? store.vehicleMods[v.id] : [];
    const installedMods = installedIds.map(mid => VEHICLE_MODS.find(m => m.id === mid)).filter(Boolean);
    let speed = Number(v.speed) || 1.8;
    let prestige = Number(v.prestige) || 0;
    let privacy = Number(v.privacy) || 0;
    let cargo = Number(v.cargo) || 0;
    let checkRisk = Number(v.checkRisk) || 0;
    let modCost = 0;
    for (const m of installedMods) {
      modCost += Number(m.price) || 0;
      speed += Number(m.effects?.speed) || 0;
      prestige += Number(m.effects?.prestige) || 0;
      privacy += Number(m.effects?.privacy) || 0;
      cargo += Number(m.effects?.cargo) || 0;
      checkRisk += Number(m.effects?.checkRisk) || 0;
    }
    const meta = store?.vehicleMeta?.[v.id] || {};
    const nickname = meta.nickname || '';
    const plate = meta.plate || '';
    const color = meta.color || '原厂色';
    const basePrice = Math.max(0, Math.round(Number(v.price) || 0));
    return {
      ...v,
      type: v.type || (v.id === 'walk' ? 'walk' : (v.rainCover ? 'car' : 'two_wheel')),
      category: v.category || (v.id === 'walk' ? 'walk' : (v.rainCover ? 'economy' : 'ebike')),
      brand: v.brand || '金河',
      price: basePrice,
      owned,
      speed: Number(clamp(speed, 0.5, 6.5).toFixed(1)),
      prestige: Math.round(clamp(prestige, 0, 5)),
      privacy: Math.round(clamp(privacy, 0, 4)),
      cargo: Math.round(clamp(cargo, 0, 4)),
      checkRisk: Math.round(clamp(checkRisk, 0, 4)),
      installedModIds: installedMods.map(m => m.id),
      modTags: installedMods.map(m => m.tag),
      modCost,
      resellPrice: owned && !v.defaultOwned && v.source === 'core' ? Math.max(500, Math.round((basePrice + modCost) * 0.7)) : 0,
      nickname,
      plate,
      color,
      displayName: nickname ? `${nickname}（${v.name}）` : v.name,
    };
  }

  function getAvailableVehicles(store) {
    const map = new Map(BASE_VEHICLES.map(v => [v.id, { ...v, source: 'core' }]));
    for (const mod of getEnabledMods(store)) {
      for (const v of mod.vehicles) {
        map.set(v.id, { ...v, source: mod.manifest.id, modName: mod.manifest.name });
      }
    }
    for (const v of store.customVehicles) map.set(v.id, { ...v, source: 'custom' });
    return [...map.values()].map(v => enrichVehicle(v, store));
  }

  const PRESET_PERSON_IDS = new Set(NPC_SCHEDULES.map(n => n.id));

  // ----------------------------- 性能遥测与存储体积统计 -----------------------------
  function recordSynthTiming(ms) {
    const val = Number(Math.max(0, Number(ms) || 0).toFixed(2));
    lastInjectMs = val;
    synthCount += 1;
    if (val > maxSynthMs) maxSynthMs = val;
    recentSynthMs.push(val);
    if (recentSynthMs.length > 20) recentSynthMs = recentSynthMs.slice(-20);
  }

  function utf8ByteLength(text) {
    const s = String(text || '');
    try {
      if (typeof TextEncoder === 'function') return new TextEncoder().encode(s).length;
    } catch {}
    return s.length * 2;
  }

  function computeStorageMetrics(store) {
    let worldStoreBytes = 0;
    let modStoreBytes = 0;
    try {
      if (store) worldStoreBytes = utf8ByteLength(JSON.stringify(store));
    } catch {}
    try {
      loadModsFromLocalSync();
      loadPacksFromLocalSync();
      modStoreBytes = utf8ByteLength(JSON.stringify([...modRegistry.values()]))
        + utf8ByteLength(JSON.stringify([...dialectRegistry.values()]))
        + utf8ByteLength(JSON.stringify([...worldviewRegistry.values()]));
    } catch {}
    return { worldStoreBytes, modStoreBytes };
  }

  // ----------------------------- 轨道 2：按需物化至聊天专属世界书 -----------------------------
  function getWbApi() {
    const th = hostPage.TavernHelper || {};
    return {
      getChatWorldbookName: typeof getChatWorldbookName === 'function'
        ? getChatWorldbookName
        : (typeof th.getChatWorldbookName === 'function' ? th.getChatWorldbookName.bind(th) : null),
      getOrCreateChatWorldbook: typeof getOrCreateChatWorldbook === 'function'
        ? getOrCreateChatWorldbook
        : (typeof th.getOrCreateChatWorldbook === 'function' ? th.getOrCreateChatWorldbook.bind(th) : null),
      getCharWorldbookNames: typeof getCharWorldbookNames === 'function'
        ? getCharWorldbookNames
        : (typeof th.getCharWorldbookNames === 'function' ? th.getCharWorldbookNames.bind(th) : null),
      getWorldbook: typeof getWorldbook === 'function'
        ? getWorldbook
        : (typeof th.getWorldbook === 'function' ? th.getWorldbook.bind(th) : null),
      updateWorldbookWith: typeof updateWorldbookWith === 'function'
        ? updateWorldbookWith
        : (typeof th.updateWorldbookWith === 'function' ? th.updateWorldbookWith.bind(th) : null),
      createWorldbookEntries: typeof createWorldbookEntries === 'function'
        ? createWorldbookEntries
        : (typeof th.createWorldbookEntries === 'function' ? th.createWorldbookEntries.bind(th) : null),
      replaceWorldbook: typeof replaceWorldbook === 'function'
        ? replaceWorldbook
        : (typeof th.replaceWorldbook === 'function' ? th.replaceWorldbook.bind(th) : null),
    };
  }

  function probeChatWorldbookCapability() {
    const api = getWbApi();
    const canResolveBook = Boolean(api.getOrCreateChatWorldbook || api.getChatWorldbookName);
    const canWriteBook = Boolean(api.updateWorldbookWith || (api.getWorldbook && (api.createWorldbookEntries || api.replaceWorldbook)));
    let chatBookName = '';
    let primaryCharBookName = '';
    try {
      if (api.getChatWorldbookName) {
        const res = api.getChatWorldbookName('current');
        if (typeof res === 'string') chatBookName = res;
      }
    } catch {}
    try {
      if (api.getCharWorldbookNames) {
        const res = api.getCharWorldbookNames('current');
        if (res && typeof res === 'object' && typeof res.primary === 'string') primaryCharBookName = res.primary;
      }
    } catch {}
    if (!canResolveBook || !canWriteBook) {
      return {
        supported: false,
        reason: '当前酒馆助手环境未提供完整的聊天世界书读写 API，继续仅运行轨道 1 虚拟动态书',
        chatBookName,
        primaryCharBookName,
      };
    }
    return {
      supported: true,
      reason: '支持按需物化至当前聊天专属世界书（绝不写入角色主世界书）',
      chatBookName,
      primaryCharBookName,
    };
  }

  async function materializeDynamicEntryToChatWorldbook(entryId) {
    const store = requireActiveWorld();
    const entry = store.dynamicLore.find(e => e.id === entryId);
    if (!entry) throw new Error('未找到对应动态世界书条目');

    const cap = probeChatWorldbookCapability();
    if (!cap.supported) {
      return { ok: false, error: cap.reason };
    }
    const api = getWbApi();

    let primaryCharBook = '';
    if (api.getCharWorldbookNames) {
      try {
        const names = await Promise.resolve(api.getCharWorldbookNames('current'));
        primaryCharBook = typeof names?.primary === 'string' ? names.primary.trim() : '';
      } catch {}
    }

    let chatBookName = '';
    if (api.getOrCreateChatWorldbook) {
      chatBookName = String((await Promise.resolve(api.getOrCreateChatWorldbook('current'))) || '').trim();
    } else if (api.getChatWorldbookName) {
      chatBookName = String((await Promise.resolve(api.getChatWorldbookName('current'))) || '').trim();
    }

    if (!chatBookName) {
      throw new Error('未能取得当前聊天专属世界书名称');
    }
    if (primaryCharBook && chatBookName === primaryCharBook) {
      throw new Error('安全拦截：禁止写入角色主世界书，仅允许写入当前聊天专属世界书');
    }

    const marker = `[jinhe-dyn:${entry.id}]`;
    const wbName = `[金河动态] ${entry.title}`;
    const keys = (Array.isArray(entry.keywords) && entry.keywords.length ? entry.keywords : [entry.title]).filter(Boolean);
    const bodyContent = `${entry.content}\n<!-- ${marker} -->`;
    const entryShape = {
      name: wbName,
      enabled: entry.enabled !== false,
      strategy: {
        type: 'selective',
        keys,
        keys_secondary: { logic: 'and_any', keys: [] },
        scan_depth: 'same_as_global',
      },
      position: {
        type: 'before_character_definition',
        role: 'system',
        depth: 4,
        order: 120,
      },
      content: bodyContent,
      probability: 100,
      recursion: {
        prevent_incoming: false,
        prevent_outgoing: false,
        delay_until: null,
      },
    };

    let updated = false;
    if (api.updateWorldbookWith) {
      await Promise.resolve(api.updateWorldbookWith(chatBookName, entries => {
        const list = Array.isArray(entries) ? [...entries] : [];
        const idx = list.findIndex(item => item?.name === wbName || String(item?.content || '').includes(marker));
        if (idx >= 0) {
          updated = true;
          list[idx] = {
            ...list[idx],
            ...entryShape,
            uid: list[idx].uid,
            strategy: { ...(list[idx].strategy || {}), ...entryShape.strategy },
            position: { ...(list[idx].position || {}), ...entryShape.position },
          };
        } else {
          const maxUid = list.reduce((mx, it) => Math.max(mx, Number.isFinite(Number(it?.uid)) ? Number(it.uid) : -1), -1);
          list.push({ uid: maxUid + 1, ...entryShape });
        }
        return list;
      }));
    } else {
      const existing = await Promise.resolve(api.getWorldbook(chatBookName));
      const list = Array.isArray(existing) ? [...existing] : [];
      const idx = list.findIndex(item => item?.name === wbName || String(item?.content || '').includes(marker));
      if (idx >= 0) {
        updated = true;
        list[idx] = { ...list[idx], ...entryShape, uid: list[idx].uid };
        if (!api.replaceWorldbook) throw new Error('当前环境缺少 replaceWorldbook，无法覆盖更新已有聊天条目');
        await Promise.resolve(api.replaceWorldbook(chatBookName, list));
      } else if (api.createWorldbookEntries) {
        await Promise.resolve(api.createWorldbookEntries(chatBookName, [entryShape]));
      } else if (api.replaceWorldbook) {
        const maxUid = list.reduce((mx, it) => Math.max(mx, Number.isFinite(Number(it?.uid)) ? Number(it.uid) : -1), -1);
        list.push({ uid: maxUid + 1, ...entryShape });
        await Promise.resolve(api.replaceWorldbook(chatBookName, list));
      }
    }

    entry.materializedAt = Date.now();
    entry.materializedBook = chatBookName;
    persistWorld(store);
    notifyListeners();
    return { ok: true, bookName: chatBookName, entryName: wbName, updated };
  }

  async function materializeAllPinnedToChatWorldbook() {
    const store = requireActiveWorld();
    const targets = store.dynamicLore.filter(e => e.pinned && e.enabled !== false).slice(0, 20);
    if (!targets.length) return { ok: true, count: 0, bookName: '', errors: [] };
    let count = 0;
    let bookName = '';
    const errors = [];
    for (const entry of targets) {
      try {
        const res = await materializeDynamicEntryToChatWorldbook(entry.id);
        if (res.ok) {
          count += 1;
          bookName = res.bookName || bookName;
        } else {
          errors.push(res.error || '未知错误');
          break;
        }
      } catch (err) {
        errors.push(err?.message || String(err));
      }
    }
    return { ok: errors.length === 0 || count > 0, count, bookName, errors };
  }

  // ----------------------------- 自建内容 Mod 打包工坊（只读九号机 IDB） -----------------------------
  function readIdbRecordReadonly(dbName, storeName, key) {
    return new Promise(resolve => {
      try {
        const factory = hostPage.indexedDB || globalThis.indexedDB;
        if (!factory) return resolve(null);
        const req = factory.open(dbName);
        let aborted = false;
        req.onupgradeneeded = ev => {
          aborted = true;
          try { ev?.target?.transaction?.abort(); } catch {}
          try { req.result?.close?.(); } catch {}
          resolve(null);
        };
        req.onsuccess = () => {
          if (aborted) return;
          const db = req.result;
          const closeDb = () => { try { db?.close?.(); } catch {} };
          let settled = false;
          const finish = val => {
            if (settled) return;
            settled = true;
            closeDb();
            resolve(val);
          };
          try {
            if (!db?.objectStoreNames?.contains?.(storeName)) return finish(null);
            const tx = db.transaction(storeName, 'readonly');
            const getReq = tx.objectStore(storeName).get(key);
            let result = null;
            getReq.onsuccess = () => { result = getReq.result ?? null; };
            getReq.onerror = () => finish(null);
            tx.oncomplete = () => finish(result);
            tx.onerror = () => finish(null);
            tx.onabort = () => finish(null);
          } catch {
            finish(null);
          }
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  function readIdbAllReadonly(dbName, storeName) {
    return new Promise(resolve => {
      try {
        const factory = hostPage.indexedDB || globalThis.indexedDB;
        if (!factory) return resolve([]);
        const req = factory.open(dbName);
        let aborted = false;
        req.onupgradeneeded = ev => {
          aborted = true;
          try { ev?.target?.transaction?.abort(); } catch {}
          try { req.result?.close?.(); } catch {}
          resolve([]);
        };
        req.onsuccess = () => {
          if (aborted) return;
          const db = req.result;
          const closeDb = () => { try { db?.close?.(); } catch {} };
          let settled = false;
          const finish = val => {
            if (settled) return;
            settled = true;
            closeDb();
            resolve(val);
          };
          try {
            if (!db?.objectStoreNames?.contains?.(storeName)) return finish([]);
            const tx = db.transaction(storeName, 'readonly');
            const getAllReq = tx.objectStore(storeName).getAll();
            let result = [];
            getAllReq.onsuccess = () => { result = Array.isArray(getAllReq.result) ? getAllReq.result : []; };
            getAllReq.onerror = () => finish([]);
            tx.oncomplete = () => finish(result);
            tx.onerror = () => finish([]);
            tx.onabort = () => finish([]);
          } catch {
            finish([]);
          }
        };
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  }

  function convertPhoneArchiveToModChar(item) {
    if (!item || typeof item !== 'object') return null;
    const prof = item.profile && typeof item.profile === 'object' ? item.profile : item;
    const id = trimText(String(item.id || prof.id || ''), 64);
    const name = trimText(String(prof.name || ''), 24);
    if (!id || !name) return null;
    const descParts = [prof.hometown, prof.archetype, prof.personality_contrast, prof.interaction_style].filter(Boolean);
    return {
      id,
      name,
      dialect_label: trimText(prof.dialect_label || prof.dialect || '普通话', 24),
      homeZone: 'old',
      workZone: 'gold',
      profile: trimText(descParts.join(' · ') || `${name}（九号机自建人物）`, 200),
      slots: {
        morning: '在常驻片区休整刷手机',
        afternoon: '在金街或老城活动',
        evening: '在常去店里或街区转悠',
        late: '准备收尾回住处',
      },
    };
  }

  async function inspectPackableAssets() {
    const scope = activeScope || getChatScope();
    const store = scope ? getOrInitWorldSync(scope) : null;
    const lastId = getLastIdSafe();
    const stat = lastId >= 0 ? readLatestCountyStat(lastId) : null;

    const rawPlaces = await readIdbRecordReadonly(PHONE_STORAGE_DB, PHONE_STORAGE_STORE, CUSTOM_PLACES_KEY);
    const parsedPlaces = typeof rawPlaces === 'string' ? safeJsonParse(rawPlaces, []) : (Array.isArray(rawPlaces) ? rawPlaces : []);
    const customPlaces = (Array.isArray(parsedPlaces) ? parsedPlaces : [])
      .filter(p => p && typeof p.id === 'string' && typeof p.name === 'string' && p.zone)
      .map(p => ({
        id: trimText(p.id, 48),
        name: trimText(p.name, 28),
        zone: String(p.zone).trim(),
        area: trimText(p.area || '', 28),
        x: Number.isFinite(Number(p.x)) ? Number(p.x) : null,
        y: Number.isFinite(Number(p.y)) ? Number(p.y) : null,
        aliases: Array.isArray(p.aliases) ? p.aliases.slice(0, 8).map(a => trimText(String(a), 24)).filter(Boolean) : [],
        note: '玩家在九号地图自建的地点',
      }));

    const rawChars = await readIdbRecordReadonly(PHONE_STORAGE_DB, PHONE_STORAGE_STORE, CHAR_LIBRARY_KEY);
    const parsedChars = typeof rawChars === 'string' ? safeJsonParse(rawChars, []) : (Array.isArray(rawChars) ? rawChars : []);
    const charMap = new Map();
    for (const item of (Array.isArray(parsedChars) ? parsedChars : [])) {
      const converted = convertPhoneArchiveToModChar(item);
      if (converted) charMap.set(converted.id, converted);
    }

    const enabledModCharIds = new Set(getEnabledMods(store).flatMap(m => m.characters.map(c => c.id)));
    for (const [gid, g] of Object.entries(stat?.active_girls || {})) {
      if (!g?.name || PRESET_PERSON_IDS.has(gid) || enabledModCharIds.has(gid) || charMap.has(gid)) continue;
      charMap.set(gid, {
        id: gid,
        name: trimText(g.name, 24),
        dialect_label: trimText(g.dialect_label || '普通话', 24),
        homeZone: String(stat?.scene?.zone_id || 'old'),
        workZone: String(stat?.scene?.zone_id || 'gold'),
        profile: trimText(`${g.name}（存档内自建角色 · ${g.relation_stage || '相识'}）`, 200),
        slots: {
          morning: '在常驻片区休整',
          afternoon: '在常用街区活动',
          evening: '在夜市或商圈一带逛街',
          late: '准备回住处歇息',
        },
      });
    }
    const customCharacters = [...charMap.values()];

    const rawApps = await readIdbAllReadonly(PHONE_MARKET_DB, PHONE_MARKET_APPS_STORE);
    const customApps = [];
    let skippedUnsafeApps = 0;
    for (const app of (Array.isArray(rawApps) ? rawApps : [])) {
      if (!app || typeof app !== 'object' || !app.id || !app.name) continue;
      const aid = String(app.id);
      if (aid.startsWith('tpl_') || aid.startsWith('mod_')) continue;
      if (typeof app.html !== 'string' || !app.html.trim()) continue;
      if (/<script\b[^>]*\bsrc\s*=/i.test(app.html)) {
        skippedUnsafeApps += 1;
        continue;
      }
      customApps.push({
        id: aid.replace(/[^a-z0-9_-]/gi, '_').slice(0, 40) || makeId('app'),
        name: trimText(app.name, 20),
        summary: trimText(app.summary || app.desc || '玩家自制随身机微应用', 120),
        icon: trimText(app.icon || 'store-sparkles', 24),
        color: ['jade', 'amber', 'blue', 'plum', 'rose', 'mint'].includes(app.color) ? app.color : 'amber',
        permissions: app.permissions && typeof app.permissions === 'object' ? app.permissions : { world: true, story: true },
        storageScope: app.storageScope === 'global' ? 'global' : 'chat',
        storySync: Boolean(app.storySync),
        html: app.html,
      });
    }

    const dynamicLore = (store?.dynamicLore || [])
      .filter(e => e && e.enabled !== false && e.title && e.content)
      .map(e => ({
        id: e.id,
        title: e.title,
        content: e.content,
        keywords: e.keywords || [],
        zoneIds: e.zoneIds || [],
        personIds: e.personIds || [],
        visibility: e.visibility || 'public',
        stage: e.stage || '自建扩展',
        weight: e.weight || 4,
        pinned: Boolean(e.pinned),
        source: e.source || 'manual',
      }));

    loadPacksFromLocalSync();
    const customDialects = [...dialectRegistry.values()].map(d => structuredClone(d));
    const customWorldviews = [...worldviewRegistry.values()].map(w => structuredClone(w));

    return {
      customPlaces,
      customCharacters,
      customApps,
      skippedUnsafeApps,
      dynamicLore,
      customDialects,
      customWorldviews,
    };
  }

  function sanitizeModId(rawId) {
    let cleaned = String(rawId || '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^[^a-z0-9]+/, '')
      .slice(0, 48);
    if (cleaned.length < 3) cleaned = `jinhe_pack_${cleaned || '01'}`;
    if (!/^[a-z0-9][a-z0-9_-]{2,48}$/.test(cleaned)) cleaned = `jinhe_pack_${Date.now().toString(36)}`;
    return cleaned;
  }

  async function buildModFromWorkspace(options = {}) {
    const assets = await inspectPackableAssets();
    const includePlaces = options.includePlaces !== false;
    const includeCharacters = options.includeCharacters !== false;
    const includeApps = options.includeApps !== false;
    const includeLore = options.includeLore !== false;
    const includeDialects = options.includeDialects !== false;
    const includeWorldviews = options.includeWorldviews !== false;
    const onlyPinnedLore = Boolean(options.onlyPinnedLore);

    const places = includePlaces ? assets.customPlaces : [];
    const characters = includeCharacters ? assets.customCharacters : [];
    const phoneApps = includeApps ? assets.customApps : [];
    const lorePool = includeLore
      ? assets.dynamicLore.filter(e => (!onlyPinnedLore || e.pinned) && (options.includePrivateLore || e.visibility !== 'private'))
      : [];
    const dialects = includeDialects ? assets.customDialects : [];
    const worldviews = includeWorldviews ? assets.customWorldviews : [];

    if (!places.length && !characters.length && !phoneApps.length && !lorePool.length && !dialects.length && !worldviews.length) {
      throw new Error('没有可打包的公开内容（请先添加自建地点/人物/App/动态条目或导入方言/世界观）');
    }

    const rawPkg = {
      schemaVersion: 1,
      manifest: {
        id: sanitizeModId(options.id || `jinhe_custom_${Date.now().toString(36)}`),
        name: trimText(options.name || '金河县自建扩展包', 40) || '金河县自建扩展包',
        version: trimText(options.version || '1.0.0', 24) || '1.0.0',
        author: trimText(options.author || '金河玩家', 32) || '金河玩家',
        minCoreVersion: '3.9.0',
        description: trimText(options.description || '由金河宇宙控制台打包工坊导出的自建内容包', 180),
        conflicts: [],
      },
      zones: [],
      places,
      routes: [],
      vehicles: [],
      characters,
      events: [],
      rumors: [],
      jobs: [],
      loreSnippets: lorePool.map(e => ({
        id: e.id,
        title: e.title,
        content: e.content,
        keywords: e.keywords,
        zoneIds: e.zoneIds,
        personIds: e.personIds,
        visibility: e.visibility,
        stage: e.stage,
        weight: e.weight,
      })),
      dialects,
      worldviews,
      phoneApps,
    };

    const validated = validateModPackage(rawPkg);
    return {
      ok: true,
      mod: validated,
      jsonText: JSON.stringify(validated, null, 2),
      skippedUnsafeApps: assets.skippedUnsafeApps,
      counts: {
        places: validated.places.length,
        characters: validated.characters.length,
        phoneApps: validated.phoneApps.length,
        loreSnippets: validated.loreSnippets.length,
        dialects: validated.dialects.length,
        worldviews: validated.worldviews.length,
      },
    };
  }

  // ----------------------------- 可选副 API：异步金河早报 / 贴吧热帖 -----------------------------
  function readGlobalApiConfig() {
    const raw = safeJsonParse(safeLsGet(GLOBAL_API_STORAGE_KEY), {});
    return {
      baseUrl: typeof raw?.baseUrl === 'string' ? raw.baseUrl.trim().replace(/\/+$/, '') : '',
      apiKey: typeof raw?.apiKey === 'string' ? raw.apiKey.trim() : '',
      model: typeof raw?.model === 'string' ? raw.model.trim() : '',
      usePhoneApi: raw?.usePhoneApi === true,
      forward: raw?.forward === 'relay' ? 'relay' : 'self',
    };
  }

  function normalizeOpenAiEndpoint(rawBase, forward = 'self') {
    let url;
    try {
      url = new URL(String(rawBase || '').trim());
    } catch {
      throw new Error('副 API 地址必须是完整的 http:// 或 https:// 地址');
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw Error('请填写 HTTP(S) 地址，并把密钥填在 API Key 栏。');
    }
    if (forward === 'relay' && (url.search || url.hash)) throw Error('酒馆代发地址不能带查询参数或 # 片段。');
    url.hash = '';
    const cleanPath = url.pathname.replace(/\/+$/, '');
    if (/\/chat\/completions$/i.test(cleanPath)) {
      url.pathname = cleanPath.replace(/\/chat\/completions$/i, '/chat/completions');
    } else if (/\/v\d+(?:beta\d*)?$/i.test(cleanPath) || /\/openai$/i.test(cleanPath)) {
      url.pathname = `${cleanPath}/chat/completions`;
    } else {
      url.pathname = `${cleanPath}/v1/chat/completions`;
    }
    return url.toString();
  }

  function hasValidGlobalApiConfig() {
    const cfg = readGlobalApiConfig();
    return cfg.usePhoneApi ? Boolean(hostPage.__jinhePhoneAuxApi?.available())
      : Boolean(cfg.baseUrl && cfg.model && (cfg.forward !== 'relay' || hostPage.__jinhePhoneAuxApi?.requestIndependent));
  }

  function buildGazettePromptFacts(store, stat) {
    const { slot, period } = parseTimeSlot(stat || {});
    const cal = computeCalendarAndEconomy(stat?.scene?.day || 1, slot, period);
    const wx = WEATHERS.find(w => w.id === store?.weatherState?.id) || WEATHERS[0];
    const topZones = Object.values(store?.zones || {})
      .sort((a, b) => (b.heat || 0) - (a.heat || 0))
      .slice(0, 3)
      .map(z => `${z.name}（风声${heatStars(z.heat)}，景气${z.prosperity}${z.alert ? '，' + z.alert : ''}）`);
    // 严格遵守信息差：private 条目与私密涟漪绝不进入公开县城早报
    const publicRipples = (store?.ripples || [])
      .filter(r => r && r.visibility !== 'private' && !r.settled)
      .slice(-4)
      .map(r => r.text);
    const publicOffscreen = (store?.offscreenEvents || [])
      .filter(ev => ev && ev.visibility !== 'private')
      .slice(-3)
      .map(ev => ev.text);
    const publicLore = (store?.dynamicLore || [])
      .filter(e => e && e.enabled !== false && e.visibility !== 'private')
      .slice(-4)
      .map(e => `${e.title}：${e.content}`);

    return {
      cal,
      wx,
      userContent: [
        `时间：第 ${cal.day} 天（${cal.weekday} · ${cal.economyLabel}），天气：${wx.name}`,
        `片区风向：${topZones.join('；') || '全县平稳'}`,
        publicRipples.length ? `近期街面动静：${publicRipples.join('；')}` : '',
        publicOffscreen.length ? `街坊传闻：${publicOffscreen.join('；')}` : '',
        publicLore.length ? `县城动态事件：${publicLore.join('；')}` : '',
      ].filter(Boolean).join('\n'),
    };
  }

  function parseGazetteReply(rawText, cal) {
    const stripped = String(rawText || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
    const parsed = safeJsonParse(stripped, null);
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.items)) {
      const items = parsed.items.map(x => trimText(String(x || ''), 120)).filter(Boolean).slice(0, 5);
      if (items.length) {
        return {
          headline: trimText(parsed.headline || `金河早报 · 第 ${cal.day} 天`, 48),
          items,
        };
      }
    }
    const lines = stripped.split(/\r?\n+/).map(l => trimText(l.replace(/^[-*•\d.)\s]+/, ''), 120)).filter(Boolean);
    return {
      headline: `金河早报 · 第 ${cal.day} 天（${cal.weekday}）`,
      items: lines.slice(0, 4),
    };
  }

  async function generateCountyGazette({ trigger = 'manual' } = {}) {
    const scope = getChatScope();
    const epoch = chatEpoch;
    if (disposed || !scope || scope !== activeScope) return { ok: false, error: '聊天已切换，请重试' };
    let store = requireActiveWorld();
    if (generatingGazetteScopes.has(scope)) {
      return { ok: false, error: '早报正在后台生成中，请稍候片刻' };
    }
    const cfg = readGlobalApiConfig();
    const phone = hostPage.__jinhePhoneAuxApi;
    if (cfg.usePhoneApi ? !phone?.available() : !cfg.baseUrl || !cfg.model) {
      return {ok:false, error:cfg.usePhoneApi
        ? '请先在金河宇宙插件「工具与设置 → 副模型路由」中配置聊天接口。'
        : '请先在设置与诊断里填写副 API 地址和模型名。'};
    }
    if (!cfg.usePhoneApi && cfg.forward === 'relay' && !phone?.requestIndependent) {
      return { ok: false, error: '酒馆代发未就绪，可以切换到浏览器直连。' };
    }
    const cacheKey = CHAT_CACHE_PREFIX + scope;
    const startCache = safeLsGet(cacheKey);
    const cached = safeJsonParse(startCache, null);
    if (cached?.rev > store.rev) {
      store = normalizeWorldStore(cached, scope);
      worldStores.set(scope, store);
    }
    const startRev = store.rev;
    const lastId = getLastIdSafe();
    const stat = readLatestCountyStat(lastId) || {};
    const { cal, userContent } = buildGazettePromptFacts(store, stat);
    const system = '你是《金河县》写实市井小报编辑兼贴吧吧主。请根据提供的公开街面信息，写一期贴近北方/川渝混合小县城烟火气的每日简报与贴吧热帖。只输出合法 JSON：{"headline":"一句话头版标题","items":["【县城早报】...","【金河贴吧热帖】...","【夜市风声】..."]}。绝对不要编造枪战黑帮等脱离现实的内容。';
    generatingGazetteScopes.add(scope);
    const controller = new AbortController();
    const timer = hostPage.setTimeout(() => controller.abort(), 45000);
    try {
      let content;
      if (cfg.usePhoneApi) {
        content = await phone.request(system, userContent, {tokens:450, temperature:0.7, signal:controller.signal});
      } else if (cfg.forward === 'relay') {
        const endpoint = normalizeOpenAiEndpoint(cfg.baseUrl, cfg.forward);
        content = await phone.requestIndependent(endpoint, {
          key: cfg.apiKey, model: cfg.model, tokens: 450, temperature: 0.7,
        }, system, userContent, controller.signal);
      } else {
        const endpoint = normalizeOpenAiEndpoint(cfg.baseUrl);
        const headers = {'Content-Type':'application/json'};
        if (cfg.apiKey) headers.Authorization = 'Bearer ' + cfg.apiKey;
        const response = await hostPage.fetch(endpoint, {
          method: 'POST',
          headers,
          signal: controller.signal,
          body:JSON.stringify({model:cfg.model, temperature:0.7, max_tokens:450,
            messages:[{role:'system', content:system}, {role:'user', content:userContent}]}),
        });
        if (!response.ok) {
          hostPage.__jinheRecordDiag?.('universe', '早报接口请求失败', 'HTTP ' + response.status);
          return {ok:false, error:`副 API 请求失败（HTTP ${response.status}）`};
        }
        const data = await response.json();
        content = data?.choices?.[0]?.message?.content || '';
      }
      const durable = await idbGet(scope);
      if (controller.signal.aborted) return { ok: false, error: '早报请求超时，请重试' };
      const currentLastId = getLastIdSafe();
      const currentStat = readLatestCountyStat(currentLastId);
      if (disposed || epoch !== chatEpoch || scope !== activeScope || scope !== getChatScope() ||
          worldStores.get(scope) !== store || currentLastId < lastId ||
          !currentStat || Math.floor(clamp(currentStat.scene?.day, 1, 999999)) !== cal.day) {
        return { ok: false, error: '聊天或剧情日期已变化，请按当前记录重试' };
      }
      if (store.rev !== startRev || durable?.rev > startRev || safeLsGet(cacheKey) !== startCache) {
        const newest = safeJsonParse(safeLsGet(cacheKey), null);
        const saved = (newest?.rev ?? -1) >= (durable?.rev ?? -1) ? newest : durable;
        if (saved?.rev > store.rev) {
          worldStores.set(scope, normalizeWorldStore(saved, scope));
          notifyListeners();
        }
        return { ok: false, error: '世界记录在生成期间已更新，请重新生成早报' };
      }
      const parsed = parseGazetteReply(content, cal);
      if (!parsed.items.length) {
        hostPage.__jinheRecordDiag?.('universe', '早报响应没有可用条目');
        return { ok: false, error: '副 API 返回内容为空，未生成早报' };
      }
      const issue = {
        id: makeId('gz'),
        floor: lastId,
        day: cal.day,
        weekday: cal.weekday,
        period: cal.period,
        headline: parsed.headline,
        items: parsed.items,
        trigger,
        createdAt: Date.now(),
      };
      store.gazettes.push(issue);
      store.lastGazetteDay = cal.day;
      persistWorld(store);
      notifyListeners();
      return { ok: true, issue };
    } catch (error) {
      if (scope === getChatScope()) hostPage.__jinheRecordDiag?.('universe', '早报请求或解析异常', error);
      return { ok: false, error: '副 API 网络请求异常，请检查跨域设置或接口连通性' };
    } finally {
      hostPage.clearTimeout(timer);
      generatingGazetteScopes.delete(scope);
    }
  }

  // ----------------------------- 世界时钟、经济潮汐、连续气象 -----------------------------
  function parseTimeSlot(stat) {
    const slot = String(stat?.scene?.time_slot || '');
    const m = /(?<!\d)(\d{1,2})[:：](\d{2})(?!\d)/.exec(slot);
    const hour = m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) : 21;
    let period = 'evening';
    if (hour >= 6 && hour < 12) period = 'morning';
    else if (hour >= 12 && hour < 18) period = 'afternoon';
    else if (hour >= 18 && hour < 23) period = 'evening';
    else period = 'late';
    return { slot, hour, period };
  }

  function computeCalendarAndEconomy(day, timeSlot, period) {
    const d = Math.max(1, Math.floor(clamp(day, 1, 999999)));
    const weekNames = ['周五', '周六', '周日', '周一', '周二', '周三', '周四'];
    const weekdayMatch = /(周[一二三四五六日天])/.exec(String(timeSlot || ''));
    const weekday = weekdayMatch ? weekdayMatch[1].replace('周天', '周日') : weekNames[(d - 1) % 7];
    const isWeekend = weekday === '周六' || weekday === '周日' || (weekday === '周五' && (period === 'evening' || period === 'late'));
    // 以第 1 天为某月 8 号，第 3 天起即为 10 号电子厂发薪窗
    const monthDay = ((d + 7 - 1) % 30) + 1;
    let economyId = 'normal';
    let economyLabel = '平常周转期';
    let economyHint = '街头消费平稳，场子按常规客流营业';
    if ([10, 11, 12, 25, 26, 27].includes(monthDay)) {
      economyId = 'payday';
      economyLabel = '大厂发薪潮';
      economyHint = '电子厂与棉纺厂刚发薪，夜市/金街/夜场消费明显变旺，小妹心情与手头更松快';
    } else if ([20, 21, 22, 23, 24].includes(monthDay)) {
      economyId = 'tight';
      economyLabel = '月底手头紧';
      economyHint = '临近发薪前现金紧，熟人更倾向拼单、接加班顶班、出二手或开口周转';
    } else if (monthDay % 5 === 3) {
      economyId = 'market_day';
      economyLabel = '老城赶集日';
      economyHint = '乡镇客流进城采买，老城区与客运站周边白昼客流偏多';
    }
    return { day: d, monthDay, weekday, isWeekend, economyId, economyLabel, economyHint };
  }

  function stepWeather(store, day, period) {
    const prevId = store?.weatherState?.id || 'clear_breeze';
    const pool = WEATHER_TRANSITIONS[prevId] || WEATHER_TRANSITIONS.clear_breeze;
    const idx = hashStr(`wx|${store?.scopeKey || ''}|${day}|${period}|${prevId}`) % pool.length;
    const nextId = pool[idx];
    const isRain = nextId === 'drizzle' || nextId === 'thunder_rain';
    const rainStreak = isRain ? (store?.weatherState?.rainStreak || 0) + 1 : 0;
    return { id: nextId, rainStreak };
  }

  // ----------------------------- 兼容原有 computeEcosystem 接口 -----------------------------
  function computeEcosystem(stat) {
    const day = Number(stat?.scene?.day) || 1;
    const { hour, period } = parseTimeSlot(stat);
    const zoneId = String(stat?.scene?.zone_id || 'old');
    const locId = String(stat?.scene?.location_id || '');
    const locName = String(stat?.scene?.location_name || '');

    // 若当前已有活态世界状态且绑定当前聊天，使用连续气象与活态动态；否则稳定哈希兜底
    const scope = getChatScope();
    const store = scope && worldStores.has(scope) ? worldStores.get(scope) : null;
    const wId = store?.weatherState?.id || WEATHERS[hashStr(`w|${day}|${period}`) % WEATHERS.length].id;
    const weather = WEATHERS.find(w => w.id === wId) || WEATHERS[0];

    const isNightVenue = /夜市|台球|KTV|酒吧|清吧|足疗|会所|洗浴|网咖|电玩/.test(locName);
    let crowd = '客流平稳';
    if (isNightVenue) {
      crowd = (period === 'evening' || period === 'late')
        ? (weather.indoorBias >= 0.7 ? '避雨客流扎堆 · 相当热闹' : '灯火正旺 · 人声鼎沸')
        : (period === 'morning' ? '刚打烊清扫 · 门半掩' : '下午刚开门 · 清静好说话');
    } else {
      crowd = period === 'morning' ? '早市人来人往' : period === 'afternoon' ? '午后松散闲逛' : period === 'evening' ? '晚风散步人多' : '夜深人静';
    }

    const modRumors = store ? getEnabledMods(store).flatMap(m => m.rumors) : [];
    const rumorPool = modRumors.length ? [...RUMORS, ...modRumors] : RUMORS;
    const r1 = rumorPool[hashStr('r1|' + day) % rumorPool.length];
    const r2 = rumorPool[(hashStr('r2|' + day) + 3) % rumorPool.length];
    const microPool = MICRO_EVENTS[zoneId] || MICRO_EVENTS.default;
    const micro = microPool[hashStr('m|' + day + '|' + locId + '|' + hour) % microPool.length];

    const activeIds = new Set(Object.keys(stat?.active_girls || {}).filter(id => stat.active_girls[id]?.present === true));
    const modChars = store ? getEnabledMods(store).flatMap(m => m.characters) : [];
    const schedulePool = countyV61Filter().view([...NPC_SCHEDULES, ...modChars]);
    const nearbyHints = [];
    const worldBeats = [];
    for (const npc of schedulePool) {
      if (activeIds.has(npc.id)) continue;
      const liveNpc = store?.npcStates?.[npc.id];
      const activity = liveNpc?.activity || npc.slots?.[period] || '在片区里活动';
      if ((locName && activity.includes(locName.slice(0, 3))) || (locId === 'billiard_hall' && activity.includes('台球')) ||
          (locId === 'longteng_spa' && activity.includes('龙腾')) || (locId === 'mixue_gate' && activity.includes('奶茶')) ||
          (locId === 'jazz_bar' && activity.includes('清吧')) || (locId === 'night_market' && activity.includes('夜市'))) {
        nearbyHints.push(`${npc.name}此刻也在附近：${activity}`);
      } else if (worldBeats.length < 2 && (hashStr(npc.id + '|' + day + '|' + period) % 3 === 0)) {
        worldBeats.push(`${npc.name}：${activity}`);
      }
    }

    return {
      day, hour, period, weather, crowd, micro,
      rumors: r1 === r2 ? [r1] : [r1, r2],
      nearbyHints, worldBeats,
    };
  }

  function formatEcoBlock(eco) {
    const lines = [
      '<county_ecosystem>',
      `天气与环境：${eco.weather.icon} ${eco.weather.name}（${eco.weather.vibe}）`,
      `当前街区氛围：${eco.crowd}；细节：${eco.micro}`,
      `今日县城传闻：${eco.rumors.join(' / ')}`,
    ];
    if (eco.nearbyHints.length) lines.push(`同地潜在动向（未强制登场，可自然偶遇）：${eco.nearbyHints.join('；')}`);
    if (eco.worldBeats.length) lines.push(`县城其他人物动态（可作背景闲聊）：${eco.worldBeats.join('；')}`);
    lines.push('</county_ecosystem>');
    return lines.join('\n');
  }

  // ----------------------------- 世界推算引擎核心 -----------------------------
  function heatStars(heat) {
    const h = Number(heat) || 0;
    if (h >= 80) return '★★★★★';
    if (h >= 60) return '★★★★☆';
    if (h >= 40) return '★★★☆☆';
    if (h >= 20) return '★★☆☆☆';
    return '★☆☆☆☆';
  }

  function upsertDynamicEntry(store, entryData) {
    const cleanTitle = trimText(entryData.title, 40);
    const cleanContent = trimText(entryData.content, 280);
    if (!cleanTitle || !cleanContent) return null;

    const exist = entryData.id
      ? store.dynamicLore.find(e => e.id === entryData.id)
      : store.dynamicLore.find(e => e.source === (entryData.source || 'auto') && e.title === cleanTitle);

    const payload = {
      id: exist?.id || entryData.id || makeId('dl'),
      title: cleanTitle,
      content: cleanContent,
      keywords: Array.isArray(entryData.keywords)
        ? [...new Set(entryData.keywords.map(k => trimText(k, 24)).filter(Boolean))].slice(0, 10)
        : [],
      zoneIds: Array.isArray(entryData.zoneIds) ? entryData.zoneIds.filter(Boolean) : [],
      personIds: Array.isArray(entryData.personIds) ? entryData.personIds.filter(Boolean) : [],
      visibility: ['public', 'zone', 'private'].includes(entryData.visibility) ? entryData.visibility : 'public',
      stage: trimText(entryData.stage || '活跃', 20),
      weight: Math.round(clamp(entryData.weight ?? 3, 1, 5)),
      floor: Number.isInteger(entryData.floor) ? entryData.floor : Math.max(0, store.lastFloor),
      lastHitFloor: exist?.lastHitFloor ?? -1,
      source: entryData.source || 'auto',
      enabled: entryData.enabled !== false,
      pinned: Boolean(entryData.pinned ?? exist?.pinned),
      updatedAt: Date.now(),
    };

    if (exist) {
      Object.assign(exist, payload);
      return exist;
    }
    store.dynamicLore.push(payload);
    // 自动条目封顶 60 条，按权重与新旧淘汰最低分，防止长期膨胀
    const autos = store.dynamicLore.filter(e => e.source === 'auto' && !e.pinned);
    if (autos.length > 60) {
      autos.sort((a, b) => (a.weight * 10 + a.floor) - (b.weight * 10 + b.floor));
      const dropIds = new Set(autos.slice(0, autos.length - 60).map(x => x.id));
      store.dynamicLore = store.dynamicLore.filter(e => !dropIds.has(e.id));
    }
    return payload;
  }

  function runOfflineSimulation(store, stat, floor) {
    syncEnabledModZones(store);
    const { slot, period } = parseTimeSlot(stat);
    const cal = computeCalendarAndEconomy(stat?.scene?.day || 1, slot, period);
    const tickKey = `${cal.day}:${period}`;
    const tickChanged = store.lastTickKey !== tickKey;
    if (!tickChanged && Object.keys(store.npcStates).length > 0) return false;

    store.lastTickKey = tickKey;
    store.weatherState = stepWeather(store, cal.day, period);
    const wx = WEATHERS.find(w => w.id === store.weatherState.id) || WEATHERS[0];

    const enabledMods = getEnabledMods(store);
    const modZoneDefs = new Map();
    for (const mod of enabledMods) for (const z of mod.zones) modZoneDefs.set(z.id, z);

    // 1. 演化全县及 Mod 片区盘口（景气、热度自然回落/周末抬升、临时异动）
    for (const [zid, z] of Object.entries(store.zones)) {
      const base = ZONE_DEFAULTS[zid] || modZoneDefs.get(zid) || { heat: 24, prosperity: 55 };
      // 治安热度自然慢慢衰减，夜场/老城在周末晚略升
      let heatDelta = z.heat > base.heat ? -4 : (z.heat < base.heat ? 2 : 0);
      if (cal.isWeekend && (zid === 'old' || zid === 'river' || Boolean(modZoneDefs.get(zid))) && (period === 'evening' || period === 'late')) {
        heatDelta += 4;
      }
      z.heat = Math.round(clamp(z.heat + heatDelta, 5, 95));

      let prosp = base.prosperity;
      if (cal.economyId === 'payday') prosp += 15;
      else if (cal.economyId === 'tight') prosp -= 12;
      if (cal.isWeekend) prosp += 8;
      if (wx.indoorBias >= 0.7 && zid === 'old') prosp -= 8; // 暴雨露天夜市受影响
      if (wx.indoorBias >= 0.7 && (zid === 'river' || zid === 'gold')) prosp += 6;
      z.prosperity = Math.round(clamp(prosp, 20, 98));

      z.alert = '';
      if (z.heat >= 60) z.alert = `${z.name}今晚风声很紧，路口有查车与巡查`;
      else if (store.weatherState.rainStreak >= 2 && zid === 'old') z.alert = '连场下雨，解放路露天摊位收得早，人往室内馆子挤';
      else if (cal.economyId === 'payday' && zid === 'gold') z.alert = '发薪夜金街人气爆棚，奶茶美甲店排队';
    }

    // 2. 更新 9 预设 + 存档自建 + 已启用 Mod 角色离线动态（含产业派驻优先覆盖）
    const activeGirls = stat?.active_girls || {};
    const knownPeople = new Map();
    for (const npc of NPC_SCHEDULES) knownPeople.set(npc.id, npc);
    for (const mod of enabledMods) {
      for (const mc of mod.characters) {
        knownPeople.set(mc.id, {
          id: mc.id,
          name: mc.name,
          homeZone: mc.homeZone || 'old',
          workZone: mc.workZone || mc.homeZone || 'old',
          slots: {
            morning: mc.slots?.morning || '在常驻片区休整',
            afternoon: mc.slots?.afternoon || '在片区活动',
            evening: mc.slots?.evening || '在夜场/街区转悠',
            late: mc.slots?.late || '夜深准备散场',
          },
          isMod: true,
          modId: mod.manifest.id,
        });
      }
    }
    for (const [gid, g] of Object.entries(activeGirls)) {
      if (!g?.name) continue;
      if (!knownPeople.has(gid)) {
        knownPeople.set(gid, {
          id: gid,
          name: g.name,
          homeZone: stat?.scene?.zone_id || 'old',
          workZone: stat?.scene?.zone_id || 'gold',
          slots: {
            morning: '在家休息刷手机',
            afternoon: '在常去的街区逛街办事',
            evening: '在夜市或商圈和熟人约饭',
            late: '准备回住处休息',
          },
        });
      }
    }

    const staffByGirl = new Map();
    for (const st of Object.values(store.staffAssignments || {})) {
      if (st?.girlId) staffByGirl.set(st.girlId, st);
    }
    const homeByGirl = new Map();
    for (const home of Object.values(store.propertyResidents || {})) {
      for (const res of (home?.residents || [])) {
        if (res?.girlId) homeByGirl.set(res.girlId, { propertyName: home.propertyName, status: res.status || '同居' });
      }
    }
    // 同步店铺经营突发动态
    for (const st of Object.values(store.staffAssignments || {})) {
      if (!st?.propertyId) continue;
      const issuePool = [
        `客流平稳，${st.girlName}按部就班守店收银`,
        `今晚熟客翻台多，${st.girlName}忙得脚不沾地，流水见涨`,
        `店里冰柜/灯箱有点小跳闸，${st.girlName}找人顺手修好了`,
        `有醉客想赊账，被${st.girlName}机灵打发走了`,
      ];
      st.lastIssue = issuePool[hashStr(`st|${st.propertyId}|${tickKey}`) % issuePool.length];
    }

    const offscreenNotes = [];
    const visibility = countyV61Filter();
    for (const [gid, tpl] of knownPeople.entries()) {
      if (visibility.hit(gid) || visibility.blocked(tpl)) continue;
      const gStat = activeGirls[gid];
      const present = gStat?.present === true;
      const aff = Number.isFinite(Number(gStat?.affinity)) ? Number(gStat.affinity) : (store.npcStates[gid]?.affinity ?? 10);
      const stage = gStat?.relation_stage || gStat?.relationship || store.npcStates[gid]?.relationStage || '初识';
      let activity = tpl.slots[period] || '在县城里忙自己的事';
      let zoneId = (period === 'morning' ? tpl.homeZone : tpl.workZone) || 'old';
      let moneyState = cal.economyId === 'payday' ? '手头宽裕' : (cal.economyId === 'tight' ? '手头偏紧' : '收支平稳');
      let mood = '平常';

      if (present) {
        zoneId = String(stat?.scene?.zone_id || zoneId);
        activity = `正与你在${stat?.scene?.location_name || '现场'}同行`;
        mood = aff >= 40 ? '粘人上心' : '自在';
      } else if (staffByGirl.has(gid) && period !== 'morning') {
        const st = staffByGirl.get(gid);
        activity = `正在帮你照看「${st.propertyName}」（${st.role}）`;
        mood = '认真盯店';
      } else if (homeByGirl.has(gid) && (period === 'morning' || period === 'late')) {
        const hm = homeByGirl.get(gid);
        activity = `正待在你名下的「${hm.propertyName}」休息（${hm.status}）`;
        mood = '安稳自在';
      } else {
        // 离线推演受天气与经济潮汐影响
        if (wx.indoorBias >= 0.7 && activity.includes('夜市')) {
          activity = '因下雨避开露天摊，转去室内避雨或提前回屋';
        } else if (cal.economyId === 'tight' && (hashStr(`${gid}|${cal.day}`) % 3 === 0)) {
          activity += '（月底手紧，正盘算多接点活）';
          mood = '缺钱略躁';
        } else if (cal.economyId === 'payday' && period === 'evening' && (hashStr(`${gid}|p|${cal.day}`) % 2 === 0)) {
          mood = '心情不错';
        }

        // 检查是否有闺蜜凑局（小妹社交圈）
        const friends = countyV61Filter().view(SOCIAL_LINKS[gid] || []);
        const friendId = friends.find(fid => !activeGirls[fid]?.present && (hashStr(`${gid}+${fid}|${tickKey}`) % 7 === 0));
        if (friendId && knownPeople.has(friendId) && offscreenNotes.length < 2) {
          const fname = knownPeople.get(friendId).name;
          const note = `${tpl.name}和${fname}约在${store.zones[zoneId]?.name || '街上'}凑局闲聊`;
          offscreenNotes.push({
            id: makeId('ev'),
            day: cal.day,
            period,
            floor,
            text: note,
            visibility: 'zone',
            zoneId,
            personIds: [gid, friendId],
          });
          activity = note;
        }
      }

      store.npcStates[gid] = {
        id: gid,
        name: tpl.name,
        zoneId,
        location: store.zones[zoneId]?.name || '金河县',
        activity,
        mood,
        moneyState,
        affinity: aff,
        relationStage: stage,
        present,
        lastUpdatedFloor: floor,
      };
    }

    if (offscreenNotes.length) {
      store.offscreenEvents.push(...offscreenNotes);
    }

    // 清理停用 Mod 留下的 npcStates 影子
    for (const gid of Object.keys(store.npcStates)) {
      if (!knownPeople.has(gid) && !visibility.hit(gid)) delete store.npcStates[gid];
    }

    // 3. 自然过期结算到期的涟漪
    for (const r of store.ripples) {
      if (!r.settled && Number.isInteger(r.expireDay) && cal.day > r.expireDay) {
        r.settled = true;
        r.text += '（已随时间自然平息）';
      }
    }

    // 4. 街头随机机遇调度器（3 回合冷却，融汇 Mod 事件与委托）
    const curZone = String(stat?.scene?.zone_id || 'old');
    if (floor - store.lastHookFloor >= 3) {
      const z = store.zones[curZone] || store.zones.old;
      const modHooks = enabledMods.flatMap(m => [
        ...m.events.filter(ev => (!ev.zoneId || ev.zoneId === curZone) && (z.heat >= ev.minHeat) && (!ev.period || ev.period === period)).map(ev => ev.text),
        ...m.jobs.filter(jb => !jb.zoneId || jb.zoneId === curZone).map(jb => `新活路「${jb.title}」（报酬约 ¥${jb.pay}）：${jb.detail}`),
      ]);
      let hookText = '';
      if (modHooks.length && (hashStr(`mhk|${floor}|${curZone}`) % 2 === 0)) {
        hookText = modHooks[hashStr(`mhk|${tickKey}|${curZone}`) % modHooks.length];
      } else if (z.heat >= 55) {
        hookText = '路边有人压低声音提醒前头路口在查改装电驴，可选择绕小巷避开或硬骑过去碰运气';
      } else if (cal.economyId === 'tight' && (hashStr(`hk|${floor}`) % 2 === 0)) {
        hookText = '巷口二手贩老马招手说刚收了台九成新电驴/手机急出，可过去砍价倒腾一手或直接走开';
      } else if (wx.indoorBias >= 0.7) {
        hookText = '雨势渐密，街边棚下有熟人正发愁打不到车，可顺路捎一程或自顾赶路';
      } else {
        const pool = [
          '路口有人发新店开业优惠券，凑热闹能顺手打听附近小妹动向',
          '烧烤摊老张正和熟客扯闲篇，坐下喝杯冰啤能套出片区新传闻',
          '有人临时缺人凑桌台球/夜宵局，去不去全看你心情',
        ];
        hookText = pool[hashStr(`hk|${tickKey}|${curZone}`) % pool.length];
      }
      store.activeHook = { id: makeId('hk'), floor, zoneId: curZone, text: hookText };
      store.lastHookFloor = floor;
    }

    // 5. 可选副 API 跨天早报：排队与完成都核对聊天和剧情位置。
    if (store.settings?.gazetteAutoEnabled === true && cal.day > store.lastGazetteDay &&
        !generatingGazetteScopes.has(store.scopeKey) && hasValidGlobalApiConfig()) {
      const scope = store.scopeKey;
      const epoch = chatEpoch;
      hostPage.setTimeout(() => {
        if (!disposed && epoch === chatEpoch && scope === activeScope && scope === getChatScope() &&
            worldStores.get(scope) === store && store.lastTickKey === tickKey && getLastIdSafe() >= floor &&
            store.settings.gazetteAutoEnabled && cal.day > store.lastGazetteDay) {
          void generateCountyGazette({ trigger: 'auto' }).catch(() => {});
        }
      }, 60);
    }

    return true;
  }

  function ingestFloorChanges(store, messages, lastId, latestStat) {
    let changed = false;

    // 删楼/回滚防剧透：裁切未来楼层的演化记录与自动动态条目
    if (store.lastFloor > lastId) {
      store.offscreenEvents = store.offscreenEvents.filter(e => !Number.isInteger(e.floor) || e.floor <= lastId);
      store.ripples = store.ripples.filter(r => r.source === 'manual' || !Number.isInteger(r.floor) || r.floor <= lastId);
      store.dynamicLore = store.dynamicLore.filter(e => e.source === 'manual' || !Number.isInteger(e.floor) || e.floor <= lastId);
      store.debts = store.debts.filter(d => !Number.isInteger(d.floor) || d.floor <= lastId);
      store.lifeMilestones = (store.lifeMilestones || []).filter(m => !Number.isInteger(m.floor) || m.floor <= lastId);
      if (store.activeHook && store.activeHook.floor > lastId) store.activeHook = null;
      if (store.lastHookFloor > lastId) store.lastHookFloor = store.activeHook?.floor ?? lastId - 3;
      const day = Math.floor(Number(latestStat?.scene?.day) || 0);
      store.gazettes = store.gazettes.filter(g => Number.isInteger(g.floor)
        ? g.floor <= lastId && g.day <= day
        : g.day < day);
      store.lastGazetteDay = Math.max(0, ...store.gazettes.map(g => Number(g.day) || 0));
      // A floor can be removed without rewinding the simulated time period.
      const period = parseTimeSlot(latestStat || {}).period;
      if (store.lastTickKey !== day + ':' + period) {
        store.weatherState = { id: 'clear_breeze', rainStreak: 0 };
        store.lastTickKey = '';
      }
      for (const k of Object.keys(store.processedFloors)) {
        if (Number(k) > lastId) delete store.processedFloors[k];
      }
      store.lastFloor = lastId;
      changed = true;
    }

    const firstTrackedFloor = Math.max(0, lastId - retainedFloorSignatures + 1);
    let prevStat = null;
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      const floor = Number.isInteger(m?.message_id) ? m.message_id : i;
      if (floor < 0 || floor > lastId) continue;
      const stat = m?.data?.stat_data?.scene?.county_name === '金河县' ? m.data.stat_data : null;
      const priorSig = store.processedFloors[floor];
      if (floor < firstTrackedFloor && floor <= store.lastFloor) {
        if (stat) prevStat = stat;
        continue;
      }

      const text = cleanText(m?.message || '');
      const girls = Object.entries(stat?.active_girls || {});
      const legacySig = `${m?.swipe_id ?? 0}:${text.length}:${stat ? `${stat.scene?.day}|${stat.scene?.time_slot}|${stat.scene?.location_id}|${stat.player?.cash}|${girls.length}` : 'n'}`;
      const girlState = girls.map(([id, g]) => [id, g?.name, g?.present, g?.affinity,
        g?.relation_stage, g?.dialect_label, g?.daily_life?.work, g?.daily_life?.routine,
        g?.body_profile?.debt_status, g?.womb?.pregnancy_state, stat.collection?.roster?.[id]?.wechat_unlocked]);
      const sig = `v2:${hashStr(JSON.stringify([legacySig, text, girlState, stat?.scene?.zone_id,
        stat?.scene?.location_name, stat?.player?.properties]))}`;
      if (floor >= firstTrackedFloor && priorSig !== sig) {
        store.processedFloors[floor] = sig;
        changed = true;
      }
      if (priorSig === sig || priorSig === legacySig || (!priorSig && floor <= store.lastFloor)) {
        if (stat) prevStat = stat;
        continue;
      }

      if (stat && prevStat) {
        const zoneId = String(stat.scene?.zone_id || 'old');
        const zone = store.zones[zoneId] || store.zones.old;
        const cash = Number(stat.player?.cash);
        const prevCash = Number(prevStat.player?.cash);

        // 1. 大额资金变化 -> 推高消费区声望或景气
        if (Number.isFinite(cash) && Number.isFinite(prevCash)) {
          const delta = cash - prevCash;
          const priorExpense = store.ripples.find(r => r?.source === 'auto' && r.floor === floor &&
            typeof r.text === 'string' && r.text.startsWith('你在') && r.text.includes('大方消费'));
          if (delta <= -300) {
            if (!priorExpense) zone.reputation = Math.round(clamp(zone.reputation + 4, -100, 100));
            const expense = {
              id: priorExpense?.id || makeId('rp'),
              floor,
              day: stat.scene?.day || 1,
              text: `你在${zone.name}大方消费 ${Math.abs(delta)} 元，片区熟面孔对你印象更敞亮`,
              visibility: 'zone',
              zoneId,
              personIds: [],
              importance: 3,
              source: 'auto',
              expireDay: (stat.scene?.day || 1) + 4,
              settled: priorExpense?.settled ?? false,
            };
            if (priorExpense) Object.assign(priorExpense, expense);
            else store.ripples.push(expense);
          } else if (priorExpense) {
            store.ripples = store.ripples.filter(r => r !== priorExpense);
          }
        }

        // 2. 新买物业 -> 长期公共动态世界书条目
        const props = stat.player?.properties || {};
        const prevProps = prevStat.player?.properties || {};
        for (const [pid, prop] of Object.entries(props)) {
          if (!prevProps[pid] && prop?.property) {
            const existingProperty = store.dynamicLore.some(e => e.id === `prop_${pid}` && e.floor === floor);
            upsertDynamicEntry(store, {
              id: `prop_${pid}`,
              title: `名下产业：${prop.property}`,
              content: `玩家已在第 ${stat.scene?.day || 1} 天盘下「${prop.property}」(${prop.business || '营业中'})，在${zone.name}算是有实体产业的老板了。`,
              keywords: [prop.property, '产业', '老板', '店铺'],
              zoneIds: [zoneId],
              personIds: [],
              visibility: 'public',
              stage: '名下资产',
              weight: 5,
              floor,
              source: 'auto',
            });
            if (!existingProperty) zone.reputation = Math.round(clamp(zone.reputation + 10, -100, 100));
          }
        }

        // 3. 冲突/查车等高风声信号 -> 抬高片区热度并生成动态因果条目
        if (/(吵架|动手|砸|闹事|报警|交警|查车|城管|翻脸|追债)/.test(text)) {
          const title = `${zone.name}近期风波`;
          if (!store.dynamicLore.some(e => e.source === 'auto' && e.floor === floor && e.title === title)) {
            zone.heat = Math.round(clamp(zone.heat + 14, 0, 100));
          }
          upsertDynamicEntry(store, {
            title,
            content: `第 ${stat.scene?.day || 1} 天在${stat.scene?.location_name || zone.name}附近出过一次冲突/临检风波，目前片区风声 ${heatStars(zone.heat)}。`,
            keywords: [stat.scene?.location_name || zone.name, '风声', '查车', '冲突'],
            zoneIds: [zoneId],
            personIds: [],
            visibility: 'zone',
            stage: '发酵中',
            weight: 4,
            floor,
            source: 'auto',
          });
        }

        // 4. 人物高好感跃升 / 亲密事件 -> 私密条目 + 克制的信息差传话检查
        const girls = stat.active_girls || {};
        const prevGirls = prevStat.active_girls || {};
        for (const [gid, g] of Object.entries(girls)) {
          if (!g?.name) continue;
          const pg = prevGirls[gid];
          const aff = Number(g.affinity);
          const pAff = Number(pg?.affinity);
          if (!pg && g.present) {
            upsertDynamicEntry(store, {
              id: `meet_${gid}`,
              title: `结识：${g.name}`,
              content: `第 ${stat.scene?.day || 1} 天在${stat.scene?.location_name || zone.name}结识了${g.name}（${g.dialect_label || '本地'}）。`,
              keywords: [g.name, stat.scene?.location_name || ''],
              zoneIds: [zoneId],
              personIds: [gid],
              visibility: 'zone',
              stage: g.relation_stage || '初识',
              weight: 3,
              floor,
              source: 'auto',
            });
          } else if (Number.isFinite(aff) && Number.isFinite(pAff) && aff - pAff >= 8) {
            upsertDynamicEntry(store, {
              id: `bond_${gid}`,
              title: `${g.name}的关系进展`,
              content: `近期和${g.name}在${stat.scene?.location_name || zone.name}关系明显升温（当前好感 ${aff}，${g.relation_stage || '亲近'}），仅限双方当事人知晓。`,
              keywords: [g.name, g.relation_stage || '暧昧'],
              zoneIds: [zoneId],
              personIds: [gid],
              visibility: 'private',
              stage: g.relation_stage || '升温',
              weight: 4,
              floor,
              source: 'auto',
            });
          }

          // 5. 长期生活阶段里程碑（换工/搬迁/债务/孕期/好感档跃迁/加微信）
          if (!Array.isArray(store.lifeMilestones)) store.lifeMilestones = [];
          const pushMilestone = (kind, text) => {
            const clean = trimText(text, 80);
            if (!clean) return;
            const msId = `ms_${gid}_${kind}_${clean}`;
            if (store.lifeMilestones.some(item => item.id === msId)) return;
            store.lifeMilestones.push({
              id: msId,
              gid,
              name: g.name,
              kind,
              text: clean,
              floor,
              day: stat.scene?.day || 1,
            });
            changed = true;
          };
          const workNow = trimText(g.daily_life?.work || '', 48);
          const workPrev = trimText(pg?.daily_life?.work || '', 48);
          if (workNow && workPrev && workNow !== workPrev) pushMilestone('work', `活计变动：${workNow}`);
          const routineNow = trimText(g.daily_life?.routine || '', 48);
          const routinePrev = trimText(pg?.daily_life?.routine || '', 48);
          if (routineNow && routinePrev && routineNow !== routinePrev) pushMilestone('routine', `日常/住处变化：${routineNow}`);
          const debtNow = trimText(g.body_profile?.debt_status || '', 40);
          const debtPrev = trimText(pg?.body_profile?.debt_status || '', 40);
          if (debtNow && debtNow !== debtPrev) pushMilestone('debt', `债务动态：${debtNow}`);
          const pregNow = trimText(g.womb?.pregnancy_state || '', 32);
          const pregPrev = trimText(pg?.womb?.pregnancy_state || '', 32);
          if (pregNow && pregPrev && pregNow !== pregPrev && pregNow !== '未受孕') {
            pushMilestone('pregnancy', `孕期阶段：${pregNow}`);
          }
          if (Number.isFinite(aff) && Number.isFinite(pAff)) {
            for (const gate of [40, 70, 90]) {
              if (pAff < gate && aff >= gate) pushMilestone(`aff_${gate}`, `关系跨过 ${gate} 好感门槛`);
            }
          }
          const wxNow = Boolean(stat.collection?.roster?.[gid]?.wechat_unlocked);
          const wxPrev = Boolean(prevStat.collection?.roster?.[gid]?.wechat_unlocked);
          if (wxNow && !wxPrev) pushMilestone('wechat', '互加微信保持联系');
        }
      }

      if (stat) prevStat = stat;
    }

    for (const key of Object.keys(store.processedFloors)) {
      if (Number(key) < firstTrackedFloor) {
        delete store.processedFloors[key];
        changed = true;
      }
    }
    store.lastFloor = lastId;
    store.lastSyncedFloor = lastId;
    return changed;
  }

  // ----------------------------- 本地 BM25 动态世界书检索 -----------------------------
  function tokenizeZh(text) {
    const clean = String(text || '').toLowerCase().replace(/[^\u4e00-\u9fa5a-z0-9]+/g, ' ').trim();
    if (!clean) return [];
    const tokens = [];
    for (const part of clean.split(/\s+/)) {
      if (!part) continue;
      if (/^[a-z0-9]+$/.test(part)) {
        tokens.push(part);
      } else {
        tokens.push(part);
        for (let i = 0; i < part.length - 1; i++) {
          tokens.push(part.slice(i, i + 2));
        }
      }
    }
    return tokens;
  }

  function searchDynamicLore(store, queryText, stat, lastId, maxItems = 4) {
    if (!store) return [];
    const modSnippets = getEnabledMods(store).flatMap(mod => mod.loreSnippets.map(s => ({
      ...s,
      id: `${mod.manifest.id}:${s.id}`,
      floor: 0,
      source: 'mod',
      enabled: true,
      pinned: false,
    })));
    const pool = [...(store.dynamicLore || []), ...modSnippets];
    if (pool.length === 0) return [];
    const curZone = String(stat?.scene?.zone_id || '');
    const presentIds = new Set(Object.keys(stat?.active_girls || {}).filter(id => stat.active_girls[id]?.present === true));
    const presentNames = new Set(
      Object.values(stat?.active_girls || {}).filter(g => g?.present === true && g?.name).map(g => g.name),
    );
    const modCharNames = new Map(getEnabledMods(store).flatMap(m => m.characters.map(c => [c.id, c.name])));

    const fullQuery = [
      queryText || '',
      stat?.scene?.location_name || '',
      stat?.scene?.spot || '',
      ...[...presentNames],
    ].join(' ');
    const qTokens = tokenizeZh(fullQuery);

    const eligible = pool.filter(entry => {
      if (!entry || entry.enabled === false) return false;
      if (entry.source !== 'manual' && entry.source !== 'mod' && Number.isInteger(entry.floor) && entry.floor > lastId) return false;
      // 信息差守卫：private 条目绑定了人物时，只有当事人在场或被直接点名才允许召回，绝不因普通关键词撞词泄密
      if (entry.visibility === 'private') {
        const pids = entry.personIds || [];
        if (pids.length > 0) {
          const personHit = pids.some(pid => presentIds.has(pid));
          const mentionedHit = pids.some(pid => {
            const pname = store.npcStates?.[pid]?.name || modCharNames.get(pid) || NPC_SCHEDULES.find(n => n.id === pid)?.name || '';
            return pname && fullQuery.includes(pname);
          });
          if (!personHit && !mentionedHit) return false;
        } else {
          const kwHit = (entry.keywords || []).some(kw => kw && fullQuery.includes(kw));
          if (!kwHit) return false;
        }
      }
      return true;
    });

    if (!eligible.length) return [];

    // 计算文档统计用于 BM25
    const docs = eligible.map(e => {
      const docTokens = tokenizeZh(`${e.title} ${(e.keywords || []).join(' ')} ${e.content}`);
      const tf = new Map();
      for (const t of docTokens) tf.set(t, (tf.get(t) || 0) + 1);
      return { entry: e, len: Math.max(1, docTokens.length), tf };
    });
    const avgLen = docs.reduce((s, d) => s + d.len, 0) / docs.length;
    const N = docs.length;
    const df = new Map();
    for (const qt of new Set(qTokens)) {
      let c = 0;
      for (const d of docs) if (d.tf.has(qt)) c++;
      df.set(qt, c);
    }

    const k1 = 1.2;
    const b = 0.75;
    const scored = docs.map(d => {
      const e = d.entry;
      let bm25 = 0;
      for (const qt of qTokens) {
        const f = d.tf.get(qt) || 0;
        if (!f) continue;
        const nq = df.get(qt) || 0;
        const idf = Math.log(1 + (N - nq + 0.5) / (nq + 0.5));
        bm25 += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / avgLen)));
      }
      const zoneBonus = curZone && (e.zoneIds || []).includes(curZone) ? 1.8 : 0;
      const personBonus = (e.personIds || []).some(pid => presentIds.has(pid)) ? 2.8 : 0;
      const pinBonus = e.pinned ? 4.0 : 0;
      const decay = 1 / (1 + 0.025 * Math.max(0, lastId - (e.floor ?? lastId)));
      const score = (bm25 + zoneBonus + personBonus) * (0.65 + 0.12 * (e.weight || 3)) * decay + pinBonus;
      return { entry: e, score: Number(score.toFixed(3)) };
    });

    return scored
      .filter(x => x.score > 0.45)
      .sort((a, b) => b.score - a.score)
      .slice(0, maxItems);
  }

  // ----------------------------- 上下文拼装与共享预算 -----------------------------
  function buildModContextBlock(store, stat, userText, curZoneId, presentIds) {
    const enabledMods = getEnabledMods(store);
    if (!enabledMods.length) return '';
    const curLocId = String(stat?.scene?.location_id || '');
    const wx = WEATHERS.find(w => w.id === store.weatherState?.id) || WEATHERS[0];
    const lines = [];

    for (const mod of enabledMods) {
      const inModZone = mod.zones.some(z => z.id === curZoneId);
      const curModPlace = mod.places.find(p => p.id === curLocId);
      const hitChars = mod.characters.filter(c =>
        presentIds.has(c.id) || (c.name && String(userText || '').includes(c.name)) || inModZone || Boolean(curModPlace),
      );
      const hitRoutes = mod.routes.filter(r => r.from === curZoneId || r.to === curZoneId || r.from === curLocId || r.to === curLocId);
      if (!inModZone && !curModPlace && !hitChars.length && !hitRoutes.length) continue;

      lines.push(`【DLC：${mod.manifest.name}】`);
      if (curModPlace) {
        lines.push(`- 当前扩展地点：${curModPlace.name}${curModPlace.openHours ? `（营业:${curModPlace.openHours}）` : ''}${curModPlace.note ? ` · ${curModPlace.note}` : ''}`);
      } else if (inModZone) {
        const zNames = mod.places.filter(p => p.zone === curZoneId).map(p => p.name);
        if (zNames.length) lines.push(`- 片区可去地点：${zNames.join('、')}`);
      }
      if (hitRoutes.length) {
        lines.push(`- 扩展路线：${hitRoutes.slice(0, 2).map(r => `${r.from}→${r.to}（约${r.minutes}分${r.condition ? '，' + r.condition : ''}）`).join('；')}`);
      }
      for (const mc of hitChars.slice(0, 2)) {
        lines.push(`- 人物 ${mc.name}（${mc.dialect_label}）：${mc.profile}`);
      }
      if (wx.indoorBias >= 0.7 && inModZone) {
        lines.push('- 气象提示：当前雨势影响城郊路面抓地力，飙车或急弯需留意打滑与积水。');
      }
    }
    if (!lines.length) return '';
    return `<county_mod_context>\n${lines.join('\n')}\n</county_mod_context>`;
  }

  function buildCustomDialectBlock(store, stat, userText, maxChars = 480) {
    const pool = getEnabledDialects(store);
    if (!pool.length) return '';
    const input = String(userText || '');
    const activeGirls = stat?.active_girls || {};
    const bindings = store.personDialectBindings || {};
    const encounterAsk = /(偶遇|认识|新小妹|新妹子|搭讪|找个|叫个)/.test(input);
    const activeEntries = [];

    for (const d of pool) {
      const matchedChars = [];
      for (const [gid, g] of Object.entries(activeGirls)) {
        if (!g || g.present !== true) continue;
        const boundId = bindings[gid] || (g.name ? bindings[g.name] : '') || '';
        if (boundId) {
          if (boundId === d.id) matchedChars.push(g.name || gid);
          continue;
        }
        const label = `${g.dialect_label || ''} ${g.dialect || ''}`;
        if (d.aliases.some(a => a && label.includes(a)) || label.includes(d.id)) {
          matchedChars.push(g.name || gid);
        }
      }
      const mentioned = Boolean(
        (d.name && input.includes(d.name)) ||
        d.aliases.some(a => a && input.includes(a)),
      );
      const globalHit = d.scope === 'global' && encounterAsk;
      if (matchedChars.length || mentioned || globalHit) {
        activeEntries.push({ dialect: d, matchedChars });
      }
    }

    if (!activeEntries.length) return '';
    const isIntimate = /(亲密|接吻|亲吻|脱衣|上床|贴近|抚摸|摸|揉|喘|高潮|想要|撩|抱紧|进房|开房)/.test(input)
      || Object.values(activeGirls).some(g => g?.present === true && Number(g.arousal) >= 45);

    const lines = [
      '<county_custom_dialects>',
      '自定义方言覆写指示：以下方言包优先于默认口音；对应人物开口、心声与微信必须保持该口音与句式，旁白保持普通话。',
    ];
    for (const { dialect: d, matchedChars } of activeEntries.slice(0, 3)) {
      lines.push(`【方言包：${d.name}${matchedChars.length ? `｜当前人物：${matchedChars.join('、')}` : '｜按话题/新角色触发'}】`);
      if (d.coreTraits) lines.push(`- 核心特征：${d.coreTraits}`);
      if (d.vocabMap.length) lines.push(`- 常用词替：${d.vocabMap.slice(0, 6).join('；')}`);
      if (d.avoid.length) lines.push(`- 避坑提示：${d.avoid.slice(0, 3).join('；')}`);
      if (d.sfwSamples.length) lines.push(`- 日常语料：${d.sfwSamples.slice(0, 3).map(s => `“${s}”`).join(' ')}`);
      if (isIntimate && d.nsfwSamples.length) {
        lines.push(`- 亲密反差语料：${d.nsfwSamples.slice(0, 2).map(s => `“${s}”`).join(' ')}`);
      }
    }
    let block = lines.join('\n') + '\n</county_custom_dialects>';
    const closing = '\n</county_custom_dialects>';
    if (block.length > maxChars) {
      if (maxChars <= closing.length + 24) return '';
      block = block.slice(0, maxChars - closing.length) + closing;
    }
    return block;
  }

  function buildCustomWorldviewBlock(store, stat, userText, maxChars = 650) {
    const pool = getEnabledWorldviews(store);
    if (!pool.length) return '';
    const haystack = `${userText || ''} ${stat?.scene?.location_name || ''} ${stat?.scene?.zone_id || ''}`;
    const active = pool.filter(w => w.alwaysInject || w.keywords.some(k => k && haystack.includes(k)));
    if (!active.length) return '';

    const hasOverride = active.some(w => w.mode === 'override');
    const lines = [
      '<county_custom_worldview>',
      hasOverride
        ? '【平行宇宙世界观覆写生效】以下自定义世界观设定优先于默认《金河县》基础设定，冲突之处一律以本扩展为准。'
        : '【扩展世界观叠加生效】以下自定义世界观已并入当前金河县背景，可与既有片区和人物自然联动。',
    ];
    for (const w of active.slice(0, 4)) {
      lines.push(`■ ${w.name}${w.eraTone ? `（${w.eraTone}）` : ''} [${w.mode === 'override' ? '覆写主设定' : '叠加扩展'}]`);
      if (w.summary) lines.push(`- 核心梗概：${w.summary}`);
      if (w.geography) lines.push(`- 地理版图：${w.geography}`);
      if (w.factions.length) lines.push(`- 关键势力：${w.factions.slice(0, 6).join('、')}`);
      if (w.rules.length) lines.push(`- 运行规则：${w.rules.slice(0, 6).join('；')}`);
      if (w.promptText) lines.push(`- 补充设定：${w.promptText}`);
    }
    let block = lines.join('\n') + '\n</county_custom_worldview>';
    const closing = '\n</county_custom_worldview>';
    if (block.length > maxChars) {
      if (maxChars <= closing.length + 24) return '';
      block = block.slice(0, maxChars - closing.length) + closing;
    }
    return block;
  }

  function renderTourismWeather(zoneId, weekend, weatherId, rainStreak) {
    if (!['river', 'resort_bay', 'west_town', 'south_town'].includes(zoneId)) return '';
    if (weatherId === 'thunder_rain' || rainStreak >= 2) return '文旅风向：连雨或雷雨易停漂封溪，游客多改去古镇茶馆与半山民宿。';
    if (weatherId === 'drizzle') return '文旅风向：细雨时画舫接驳与溪谷开放看公告，古镇骑廊更热闹。';
    if (weekend && ['clear_breeze', 'cool_clear'].includes(weatherId)) return '文旅风向：周末晴好，漂流和西河古镇客流增多，民宿与跟拍临时单更密。';
    return '';
  }

  function buildUniversePromptBlocks(store, stat, userText, lastId) {
    const visibility = countyV61Filter();
    store = visibility.view(store);
    userText = visibility.mask(userText);
    if (!store) {
      return { worldBlock: '', worldviewBlock: '', dialectBlock: '', loreBlock: '', modBlock: '', totalChars: 0 };
    }
    syncEnabledModZones(store);
    const budget = Math.round(clamp(store.settings.maxInjectChars ?? 1100, 450, 3200));
    const presentIds = new Set(Object.keys(stat?.active_girls || {}).filter(id => stat.active_girls[id]?.present === true));
    const hasCustomPacks = getEnabledWorldviews(store).length > 0 || getEnabledDialects(store).length > 0;
    const worldBudget = Math.min(1100, hasCustomPacks ? Math.max(240, Math.floor(budget * 0.52)) : budget);

    let worldBlock = '';
    if (store.settings.simEnabled !== false) {
      const { slot, hour, period } = parseTimeSlot(stat);
      const cal = computeCalendarAndEconomy(stat?.scene?.day || 1, slot, period);
      const curZoneId = String(stat?.scene?.zone_id || 'old');
      const zone = store.zones[curZoneId] || store.zones.old;
      const wx = WEATHERS.find(w => w.id === store.weatherState?.id) || WEATHERS[0];
      const vehicles = getAvailableVehicles(store);
      const activeVeh = vehicles.find(v => v.id === store.activeVehicleId) || vehicles[1] || vehicles[0];

      const isLateNight = hour >= 2 && hour < 6;
      const accessParts = [
        isLateNight
          ? '深夜正经门面多已打烊，仅烧烤摊、足疗夜班、网咖、便利店与私密住处开门'
          : '各片区常规营业中',
      ];
      if (activeVeh) {
        const privacyLabels = ['无遮挡', '后座贴身', '遮光车厢', '宽敞私密', '移动套房'];
        const tags = [];
        if (activeVeh.color && activeVeh.color !== '原厂色') tags.push(activeVeh.color);
        if (activeVeh.plate) tags.push(`牌照${activeVeh.plate}`);
        if (activeVeh.modTags?.length) tags.push(`已改:${activeVeh.modTags.slice(0, 3).join('/')}`);
        if (activeVeh.prestige >= 4) tags.push(`排面${activeVeh.prestige}星`);
        if (activeVeh.privacy >= 2) tags.push(privacyLabels[activeVeh.privacy] || '私密车厢');
        const playerHeat = Number(stat?.player?.heat_level) || 0;
        const hasHeist = Boolean(stat?.player?.active_heist && stat.player.active_heist.stage && stat.player.active_heist.stage !== 'done');
        const hasContraband = Array.isArray(stat?.player?.contraband) && stat.player.contraband.length > 0;
        if ((hasHeist || hasContraband) && activeVeh.cargo >= 2) tags.push('带暗格利黑市避检');
        if (hasHeist && activeVeh.speed >= 4.0) tags.push('高速利撤离');
        const riskWarn = activeVeh.checkRisk >= 3 && (zone.heat >= 45 || playerHeat >= 2) ? '（风声紧，此车易遇交警查改装）' : '';
        const rainWarn = !activeVeh.rainCover && wx.indoorBias >= 0.7 ? '（当前下雨，骑行注意淋雨）' : '';
        const tagStr = tags.length ? `[${tags.join(' · ')}]` : '';
        accessParts.push(`当前座驾「${activeVeh.displayName || activeVeh.name}」${tagStr}${riskWarn}${rainWarn}`);
      }

      const localPlaces = ECOLOGY_NODES.filter(n => n.zoneId === curZoneId);
      const presentNode = localPlaces.find(n => n.placeId === stat?.scene?.location_id);
      const ecoHits = (presentNode ? [presentNode, ...localPlaces.filter(n => n !== presentNode)] : localPlaces).slice(0, 2)
        .map(n => `${n.name}（${n.role}）：${n.beat}`);
      const zoneBeat = ZONE_TIME_BEATS[curZoneId]?.[period] || '';
      const adjHotNames = (ZONE_ADJACENCY[curZoneId] || [])
        .map(aid => store.zones[aid])
        .filter(az => az && az.heat >= 55)
        .slice(0, 2)
        .map(az => `${az.name}(${heatStars(az.heat)})`);

      const relevantRipples = store.ripples
        .filter(r => !r.settled && (!Number.isInteger(r.floor) || r.floor <= lastId))
        .filter(r => r.visibility === 'public' || (r.visibility === 'zone' && r.zoneId === curZoneId) || (r.personIds || []).some(pid => presentIds.has(pid)))
        .slice(-3)
        .map(r => r.text);

      const staffLines = Object.values(store.staffAssignments || {}).slice(0, 2)
        .map(st => `「${st.propertyName}」由${st.girlName}(${st.role})照看：${st.lastIssue || '经营平稳'}`);
      const residentLines = Object.values(store.propertyResidents || {}).slice(0, 3)
        .filter(h => Array.isArray(h?.residents) && h.residents.length)
        .map(h => `「${h.propertyName}」住着${h.residents.map(r => `${r.girlName}(${r.status})`).join('、')}`);
      const openDebts = store.debts.filter(d => d.status === 'open').slice(-3)
        .map(d => `${d.direction === 'i_owe' ? '我欠' : '对方欠'}${d.personName} ${d.amount}元（${d.reason}）`);

      const worldLines = [
        '<county_world_sim>',
        `世界时钟：第 ${cal.day} 天 · ${cal.weekday} · 经济潮汐「${cal.economyLabel}」（${cal.economyHint}）`,
        `当前片区盘口（${zone.name}）：治安风声 ${heatStars(zone.heat)} · 景气 ${zone.prosperity}/100 · 我的街面名声 ${zone.reputation >= 0 ? '+' : ''}${zone.reputation}${zone.alert ? ' · 异动：' + zone.alert : ''}`,
        `出行与营业窗：${accessParts.join('；')}`,
      ];
      const tourism = renderTourismWeather(curZoneId, cal.isWeekend, wx.id, store.weatherState?.rainStreak);
      if (tourism) worldLines.push(tourism);
      if (zoneBeat) worldLines.push(`片区时段风貌：${zoneBeat}`);
      if (adjHotNames.length) worldLines.push(`邻近片区风声外溢：${adjHotNames.join('、')}盘查较严`);
      if (ecoHits.length) worldLines.push(`附近熟面孔生态位：${ecoHits.join('；')}`);
      if (staffLines.length) worldLines.push(`名下产业经营：${staffLines.join('；')}`);
      if (residentLines.length) worldLines.push(`名下私宅入住：${residentLines.join('；')}`);
      if (relevantRipples.length) worldLines.push(`近期因果回响：${relevantRipples.join('；')}`);
      if (openDebts.length) worldLines.push(`待了人情账：${openDebts.join('；')}`);
      if (store.activeHook && store.activeHook.zoneId === curZoneId && lastId - store.activeHook.floor <= 2) {
        worldLines.push(`路边可选机遇（不强制，可自然忽略）：${store.activeHook.text}`);
      }
      worldLines.push('</county_world_sim>');
      worldBlock = worldLines.join('\n');
      if (worldBlock.length > worldBudget) {
        worldBlock = worldBlock.slice(0, Math.max(0, worldBudget - 22)) + '\n</county_world_sim>';
      }
    }

    let remainingBudget = Math.max(0, budget - worldBlock.length);
    const hasEnabledDialects = getEnabledDialects(store).length > 0;
    const wvBudget = hasEnabledDialects
      ? Math.min(remainingBudget, Math.max(120, Math.floor(remainingBudget * 0.58)))
      : remainingBudget;
    const worldviewBlock = remainingBudget >= 100
      ? buildCustomWorldviewBlock(store, stat, userText, wvBudget)
      : '';
    if (worldviewBlock) remainingBudget = Math.max(0, remainingBudget - worldviewBlock.length);

    const dialectBlock = remainingBudget >= 100
      ? buildCustomDialectBlock(store, stat, userText, remainingBudget)
      : '';
    if (dialectBlock) remainingBudget = Math.max(0, remainingBudget - dialectBlock.length);

    const curZoneId = String(stat?.scene?.zone_id || 'old');
    let modBlock = store.settings.simEnabled !== false ? buildModContextBlock(store, stat, userText, curZoneId, presentIds) : '';
    if (modBlock) {
      if (modBlock.length <= remainingBudget) {
        remainingBudget = Math.max(0, remainingBudget - modBlock.length);
      } else if (remainingBudget >= 140) {
        const closing = '\n</county_mod_context>';
        modBlock = modBlock.slice(0, remainingBudget - closing.length) + closing;
        remainingBudget = Math.max(0, remainingBudget - modBlock.length);
      } else {
        modBlock = '';
      }
    }

    let loreBlock = '';
    if (store.settings.dynamicLoreEnabled !== false && remainingBudget > 100) {
      const hits = searchDynamicLore(store, userText, stat, lastId, 4);
      if (hits.length) {
        const loreLines = ['<county_dynamic_lore>'];
        let used = 46;
        for (const { entry } of hits) {
          const line = `- 【${entry.title}｜${entry.stage}】${entry.content}`;
          if (used + line.length + 1 > remainingBudget) break;
          loreLines.push(line);
          used += line.length + 1;
          entry.lastHitFloor = lastId;
        }
        if (loreLines.length > 1) {
          loreLines.push('</county_dynamic_lore>');
          loreBlock = loreLines.join('\n');
        }
      }
    }

    let socialBlock = '';
    if (store.settings.simEnabled !== false && remainingBudget >= 110 && presentIds.size > 0) {
      const socialLines = [];
      const activeMap = stat?.active_girls || {};
      const rosterMap = stat?.collection?.roster || {};
      const milestones = Array.isArray(store.lifeMilestones) ? store.lifeMilestones : [];
      const seenPairs = new Set();

      for (const pid of presentIds) {
        const pGirl = activeMap[pid] || rosterMap[pid];
        if (!pGirl?.name) continue;
        const pMs = milestones.filter(m => m.gid === pid).slice(-2).map(m => m.text);
        if (pMs.length) {
          socialLines.push(`- ${pGirl.name}近期生活线：${pMs.join('；')}`);
        }
        const friends = countyV61Filter().view(SOCIAL_LINKS[pid] || []);
        for (const fid of friends) {
          const pairKey = [pid, fid].sort().join('|');
          if (seenPairs.has(pairKey)) continue;
          const fGirl = activeMap[fid] || rosterMap[fid];
          const fAff = Number(fGirl?.affinity ?? rosterMap[fid]?.affinity ?? 0);
          const fPresent = presentIds.has(fid);
          if (!fGirl?.name || (!fPresent && fAff < 25)) continue;
          seenPairs.add(pairKey);
          const relLabel = SOCIAL_LINK_RELATIONS[pairKey] || '县城熟人';
          if (fPresent) {
            socialLines.push(`- 同场牵扯：${pGirl.name}与${fGirl.name}是「${relLabel}」，都在现场，说话与眼神会顾忌对方反应（仅当双方共同知情或现场露馅时才点破）。`);
          } else {
            const hasPublicClue = (store.ripples || []).some(
              r => !r.settled && r.visibility !== 'private' && (r.personIds || []).includes(fid)
            );
            const clueHint = hasPublicClue
              ? '街头风声里有同城传闻，可借闲聊试探或借朋友圈顺嘴带出'
              : '私密关系未外泄，对方并不知你和她的私下进展，只按正常熟人关系试探或带出近况';
            socialLines.push(`- 熟人暗线：${pGirl.name}和${fGirl.name}（当前好感 ${fAff}）是「${relLabel}」；${clueHint}。`);
          }
          if (socialLines.length >= 4) break;
        }
        if (socialLines.length >= 4) break;
      }
      if (socialLines.length) {
        socialBlock = `<county_social_dynamics>\n${socialLines.join('\n')}\n</county_social_dynamics>`;
        const maxSocial = Math.min(remainingBudget, 460);
        if (socialBlock.length > maxSocial) {
          socialBlock = socialBlock.slice(0, Math.max(0, maxSocial - 28)).trimEnd() + '\n</county_social_dynamics>';
        }
        remainingBudget = Math.max(0, remainingBudget - socialBlock.length);
      }
    }

    let ancientBlock = '';
    if (remainingBudget >= 90 && crossEraCache.injectEnabled && (crossEraCache.xiheBridgeNote || crossEraCache.eraSummary)) {
      const lines = ['<county_ancient_chronicle>'];
      const title = crossEraCache.stoneTitle || crossEraCache.familyName || '金河古志';
      lines.push(`【跨世旧志只读 · ${title}】`);
      if (crossEraCache.xiheBridgeNote) lines.push(`- 西河桥志：${crossEraCache.xiheBridgeNote}`);
      if (crossEraCache.eraSummary) lines.push(`- 县志旧闻：${crossEraCache.eraSummary}`);
      lines.push('（仅作老一辈口耳相传的地方旧闻背景，勿直接向角色剧透古代设定）');
      lines.push('</county_ancient_chronicle>');
      ancientBlock = lines.join('\n');
      const maxAncient = Math.min(remainingBudget, 280);
      if (ancientBlock.length > maxAncient) {
        ancientBlock = ancientBlock.slice(0, Math.max(0, maxAncient - 30)).trimEnd() + '\n</county_ancient_chronicle>';
      }
      remainingBudget = Math.max(0, remainingBudget - ancientBlock.length);
    }

    return {
      worldBlock,
      socialBlock,
      worldviewBlock,
      dialectBlock,
      modBlock,
      loreBlock,
      ancientBlock,
      totalChars: worldBlock.length + socialBlock.length + worldviewBlock.length + dialectBlock.length + modBlock.length + loreBlock.length + ancientBlock.length,
    };
  }

  function mergeJinheStorySlot(existing, slotName, newBody, maxTotalChars = 14000) {
    const SLOTS = ['turn', 'universe', 'memory'];
    const src = String(existing || '');
    const parts = { turn: '', universe: '', memory: '' };
  
    function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
    function readTagBlocks(text, tags) {
      const out = [];
      for (const tag of tags) {
        const re = new RegExp(`<${tag}(?:\\s[^>]*)?>[\\s\\S]*?<\\/${tag}>`, 'gi');
        let m;
        while ((m = re.exec(text)) !== null) out.push(m[0].trim());
      }
      return out.join('\n\n');
    }
    function stripTagBlocks(text, tags) {
      let out = text;
      for (const tag of tags) {
        out = out.replace(new RegExp(`<${tag}(?:\\s[^>]*)?>[\\s\\S]*?<\\/${tag}>\\s*`, 'gi'), '');
      }
      return out.trim();
    }
  
    let remainder = src;
    for (const name of SLOTS) {
      const startMark = `<!--jinhe:slot:${name}:start-->`;
      const endMark = `<!--jinhe:slot:${name}:end-->`;
      const re = new RegExp(`${escapeRe(startMark)}([\\s\\S]*?)${escapeRe(endMark)}`, 'g');
      const matches = [];
      remainder = remainder.replace(re, (_, inner) => {
        const cleaned = String(inner || '').trim();
        if (cleaned) matches.push(cleaned);
        return '';
      });
      if (matches.length) parts[name] = matches.join('\n\n');
    }
  
    const UNI_TAGS = [
      'county_ecosystem',
      'county_world_sim',
      'county_social_dynamics',
      'county_custom_worldview',
      'county_custom_dialects',
      'county_mod_context',
      'county_dynamic_lore',
      'county_ancient_chronicle',
    ];
    const MEM_TAGS = ['county_memory'];
  
    const legacyUni = readTagBlocks(remainder, UNI_TAGS);
    remainder = stripTagBlocks(remainder, UNI_TAGS);
    const legacyMem = readTagBlocks(remainder, MEM_TAGS);
    remainder = stripTagBlocks(remainder, MEM_TAGS);
  
    if (legacyUni && !parts.universe) parts.universe = legacyUni;
    if (legacyMem && !parts.memory) parts.memory = legacyMem;
    if (remainder.trim() && !parts.turn && slotName !== 'turn') {
      parts.turn = remainder.trim();
    }
  
    if (Object.hasOwn(parts, slotName)) {
      parts[slotName] = String(newBody || '').trim();
    }
  
    const wrap = (name, body) => (body ? `<!--jinhe:slot:${name}:start-->\n${body}\n<!--jinhe:slot:${name}:end-->` : '');
    function trimXmlSafe(body, cap) {
      if (!body || body.length <= cap) return body;
      const blocks = [];
      const re = /(<([a-zA-Z0-9_]+)(?:\s[^>]*)?>[\s\S]*?<\/\2>)/g;
      let last = 0;
      let m;
      while ((m = re.exec(body)) !== null) {
        if (m.index > last && body.slice(last, m.index).trim()) blocks.push(body.slice(last, m.index).trim());
        blocks.push(m[1]);
        last = m.index + m[0].length;
      }
      if (last < body.length && body.slice(last).trim()) blocks.push(body.slice(last).trim());
      if (blocks.length <= 1) {
        const tagMatch = body.match(/^<([a-zA-Z0-9_]+)(?:\s[^>]*)?>[\s\S]*<\/\1>$/);
        if (tagMatch && cap > 48) {
          const tag = tagMatch[1];
          const closeTag = `\n</${tag}>`;
          return body.slice(0, Math.max(0, cap - closeTag.length - 4)).trimEnd() + '\n…' + closeTag;
        }
        return body.slice(0, cap);
      }
      const kept = [];
      let used = 0;
      for (const blk of blocks) {
        const add = (kept.length ? 2 : 0) + blk.length;
        if (used + add <= cap) {
          kept.push(blk);
          used += add;
        } else if (!kept.length && cap > 60) {
          kept.push(trimXmlSafe(blk, cap));
          break;
        } else {
          break;
        }
      }
      return kept.join('\n\n');
    }
  
    const overhead = 180;
    const totalCap = Math.max(1200, Number(maxTotalChars) || 14000);
    const sumLen = () => parts.turn.length + parts.universe.length + parts.memory.length;
    if (sumLen() > totalCap - overhead) {
      const excess1 = sumLen() - (totalCap - overhead);
      if (parts.universe) {
        const targetUni = Math.max(240, parts.universe.length - excess1);
        parts.universe = trimXmlSafe(parts.universe, targetUni);
      }
    }
    if (sumLen() > totalCap - overhead) {
      const excess2 = sumLen() - (totalCap - overhead);
      if (parts.memory) {
        const targetMem = Math.max(240, parts.memory.length - excess2);
        parts.memory = trimXmlSafe(parts.memory, targetMem);
      }
    }
    if (sumLen() > totalCap - overhead && parts.turn) {
      const targetTurn = Math.max(600, totalCap - overhead - parts.universe.length - parts.memory.length);
      parts.turn = trimXmlSafe(parts.turn, targetTurn);
    }
  
    return [wrap('turn', parts.turn), wrap('universe', parts.universe), wrap('memory', parts.memory)]
      .filter(Boolean)
      .join('\n\n') || '承接本轮输入和金河县已有设定。';
  }

  async function injectUniverseContext({ globalLore, characterLore, chatLore, personaLore }) {
    const t0 = nowMs();
    const lastId = getLastIdSafe();
    const stat = readLatestCountyStat(lastId);
    if (!stat) return;

    const scope = getChatScope();
    const store = scope ? getOrInitWorldSync(scope) : null;
    if (scope && !hydratedWorldScopes.has(scope)) void refreshNow();
    if (store && hydratedWorldScopes.has(scope) && lastId >= 0) {
      const msgs = getChatMessagesSafe(`0-${lastId}`);
      const c1 = ingestFloorChanges(store, msgs, lastId, stat);
      const c2 = runOfflineSimulation(store, stat, lastId);
      if (c1 || c2) persistWorld(store);
    }

    const eco = computeEcosystem(stat);
    try { hostPage[GLOBAL_ECO_CACHE] = eco; } catch {}

    const all = [...(characterLore || []), ...(chatLore || []), ...(globalLore || []), ...(personaLore || [])];
    const story = all.find(e => e && e.comment === ENTRY_COMMENT && !e.disable);
    if (!story) return;

    const additions = [formatEcoBlock(eco)];
    const device=hostPage.JinheUniverse?.phone;
    const ref=device?.countyScope?.();
    if (ref?.stage===2 && device?.getTurnDigest) {
      const present=Object.keys(stat?.active_girls||{}).filter(id=>stat.active_girls[id].present!==false);
      if (present.length) {
        const line=await Promise.race([device.getTurnDigest(ref,present,240).catch(()=>''),new Promise(done=>hostPage.setTimeout(()=>done(''),180))]);
        if (device.countyScope()?.stamp!==ref.stamp) return;
        if(line) additions.push('【本局九号机，仅限本人知情】'+line);
      }
    }
    if (store) {
      const latestUser = getChatMessagesSafe(`${Math.max(0, lastId - 3)}-${lastId}`)
        .reverse()
        .find(m => (m?.role === 'user' || m?.is_user) && !m?.is_hidden);
      const built = buildUniversePromptBlocks(store, stat, latestUser?.message || '', lastId);
      const parts = [built.worldBlock, built.socialBlock, built.worldviewBlock, built.dialectBlock, built.modBlock, built.loreBlock, built.ancientBlock].filter(Boolean);
      additions.push(...parts);
      lastInjectChars = built.totalChars;
      lastInjectPreview = parts.join('\n\n');
    }

    story.content = mergeJinheStorySlot(story.content, 'universe', additions.filter(Boolean).join('\n\n'), 14000);
    story.content = countyV61Filter().mask(story.content);
    recordSynthTiming(nowMs() - t0);
  }

  // ----------------------------- 同步刷新与外部 API -----------------------------
  function notifyListeners() {
    if (!listeners.size) return;
    const snap = getSnapshot();
    for (const fn of listeners) {
      try { fn(snap); } catch {}
    }
  }

  async function refreshNow() {
    if (disposed) return;
    const scope = getChatScope();
    const epoch = chatEpoch;
    activeScope = scope;
    const initialStat = readLatestCountyStat();
    activeCountyCard = Boolean(scope && initialStat);
    const loadingWorld = activeCountyCard || worldStores.has(scope) ? hydrateWorld(scope) : null;
    await Promise.all([hydrateModRegistry(), hydratePackRegistries(), loadingWorld]);
    if (disposed || epoch !== chatEpoch || scope !== activeScope || scope !== getChatScope()) return;

    const lastId = getLastIdSafe();
    const stat = readLatestCountyStat(lastId);
    activeCountyCard = Boolean(scope && lastId >= 0 && stat);
    const store = worldStores.get(scope);
    if (!activeCountyCard || !store) {
      if (store && store.lastFloor > lastId && ingestFloorChanges(store, [], lastId, stat)) persistWorld(store);
      delete hostPage[GLOBAL_ECO_CACHE];
      notifyListeners();
      if (activeCountyCard) scheduleSync(0);
      return;
    }
    const msgs = getChatMessagesSafe(`0-${lastId}`);
    const c1 = ingestFloorChanges(store, msgs, lastId, stat);
    const c2 = runOfflineSimulation(store, stat, lastId);
    if (c1 || c2) persistWorld(store);

    try { hostPage[GLOBAL_ECO_CACHE] = computeEcosystem(stat); } catch {}

    const latestUser = msgs.slice(-4).reverse().find(m => (m?.role === 'user' || m?.is_user) && !m?.is_hidden);
    const built = buildUniversePromptBlocks(store, stat, latestUser?.message || '', lastId);
    lastInjectChars = built.totalChars;
    lastInjectPreview = [built.worldBlock, built.worldviewBlock, built.dialectBlock, built.modBlock, built.loreBlock].filter(Boolean).join('\n\n');
    notifyListeners();
  }

  function scheduleSync(delay = 180) {
    if (disposed) return;
    if (syncTimer) hostPage.clearTimeout(syncTimer);
    syncTimer = hostPage.setTimeout(() => {
      syncTimer = null;
      const scope = getChatScope();
      void refreshNow().catch(error => {
        if (scope === getChatScope()) hostPage.__jinheRecordDiag?.('universe', '世界推演刷新异常', error);
      });
    }, delay);
  }

  function requireActiveWorld() {
    const scope = activeScope || getChatScope();
    if (!scope || !activeCountyCard) throw new Error('请先进入《金河县》角色聊天存档');
    return getOrInitWorldSync(scope);
  }

  function mutateWorld(fn) {
    const store = requireActiveWorld();
    fn(store);
    persistWorld(store);
    const lastId = getLastIdSafe();
    const stat = readLatestCountyStat(lastId);
    if (stat) {
      const built = buildUniversePromptBlocks(store, stat, '', lastId);
      lastInjectChars = built.totalChars;
      lastInjectPreview = [built.worldBlock, built.worldviewBlock, built.dialectBlock, built.modBlock, built.loreBlock].filter(Boolean).join('\n\n');
    }
    notifyListeners();
    return getSnapshot();
  }

  function listDialectsSummary(store) {
    loadPacksFromLocalSync();
    const enabledSet = new Set(store?.enabledDialectIds || []);
    return [...dialectRegistry.values()].map(d => ({
      ...structuredClone(d),
      enabled: enabledSet.has(d.id),
    }));
  }

  function listWorldviewsSummary(store) {
    loadPacksFromLocalSync();
    const enabledSet = new Set(store?.enabledWorldviewIds || []);
    return [...worldviewRegistry.values()].map(w => ({
      ...structuredClone(w),
      enabled: enabledSet.has(w.id),
    }));
  }

  function listModsSummary(store) {
    loadModsFromLocalSync();
    const enabledSet = new Set(store?.enabledModIds || []);
    return [...modRegistry.values()].map(mod => ({
      id: mod.manifest.id,
      name: mod.manifest.name,
      version: mod.manifest.version,
      author: mod.manifest.author,
      description: mod.manifest.description,
      enabled: enabledSet.has(mod.manifest.id),
      counts: {
        zones: mod.zones.length,
        places: mod.places.length,
        characters: mod.characters.length,
        vehicles: mod.vehicles.length,
        loreSnippets: mod.loreSnippets.length,
        dialects: (mod.dialects || []).length,
        worldviews: (mod.worldviews || []).length,
        phoneApps: mod.phoneApps.length,
        events: mod.events.length + mod.jobs.length,
      },
    }));
  }

  function freezeSnapshot(value) {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
    Object.freeze(value);
    for (const child of Object.values(value)) freezeSnapshot(child);
    return value;
  }

  function getWorldStoreSnapshot(store) {
    if (worldStoreSnapshot && worldStoreSnapshot.store === store && worldStoreSnapshot.rev === store?.rev) return worldStoreSnapshot.value;
    const value = freezeSnapshot(structuredClone({
      staffAssignments: store?.staffAssignments || {},
      propertyResidents: store?.propertyResidents || {},
      personDialectBindings: store?.personDialectBindings || {},
      settings: store?.settings || defaultSettings(),
      npcStates: store?.npcStates || {},
      offscreenEvents: store?.offscreenEvents || [],
      ripples: store?.ripples || [],
      debts: store?.debts || [],
      dynamicLore: store?.dynamicLore || [],
      gazettes: store?.gazettes || [],
      lifeMilestones: store?.lifeMilestones || [],
      activeHook: store?.activeHook || null,
    }));
    worldStoreSnapshot = { store, rev: store?.rev, value };
    return value;
  }

  function getSnapshot() { return countyV61Filter().view(getUnfilteredSnapshot()); }
  function getUnfilteredSnapshot() {
    const scope = activeScope || getChatScope();
    const lastId = getLastIdSafe();
    const stat = activeCountyCard ? readLatestCountyStat(lastId) : null;
    const store = scope ? getOrInitWorldSync(scope) : null;
    if (store) syncEnabledModZones(store);
    const { slot, period } = parseTimeSlot(stat || {});
    const calendar = computeCalendarAndEconomy(stat?.scene?.day || 1, slot, period);
    const wxId = store?.weatherState?.id || 'clear_breeze';
    const weather = WEATHERS.find(w => w.id === wxId) || WEATHERS[0];

    return {
      version: 1,
      activeCountyCard,
      scopeKey: scope,
      lastFloor: lastId,
      calendar,
      weather: { ...weather, rainStreak: store?.weatherState?.rainStreak || 0 },
      activeVehicleId: store?.activeVehicleId || 'ebike_mod',
      vehicles: getAvailableVehicles(store),
      vehicleMods: VEHICLE_MODS.map(m => ({ ...m, effects: { ...(m.effects || {}) } })),
      vehicleColors: [...VEHICLE_COLORS],
      ...getWorldStoreSnapshot(store),
      playerProperties: stat?.player?.properties ? structuredClone(stat.player.properties) : {},
      customPropertyOffers: stat?.player?.custom_property_offers ? structuredClone(stat.player.custom_property_offers) : {},
      enabledModIds: store ? [...store.enabledModIds] : [],
      mods: listModsSummary(store),
      enabledDialectIds: store ? [...store.enabledDialectIds] : [],
      dialects: listDialectsSummary(store),
      enabledWorldviewIds: store ? [...store.enabledWorldviewIds] : [],
      worldviews: listWorldviewsSummary(store),
      zones: store ? structuredClone(store.zones) : cloneZoneDefaults(),
      ecologyNodes: ECOLOGY_NODES.map(n => ({ ...n })),
      socialLinks: snapshotSocialLinks ??= freezeSnapshot(structuredClone(SOCIAL_LINKS)),
      expectedZonesCount: Object.keys(ZONE_DEFAULTS).length,
      presetNpcCount: NPC_SCHEDULES.length,
      wbCapability: probeChatWorldbookCapability(),
      hasGlobalApi: hasValidGlobalApiConfig(),
      metrics: (() => {
        const storage = computeStorageMetrics(store);
        const avgSynthMs = recentSynthMs.length
          ? Number((recentSynthMs.reduce((a, b) => a + b, 0) / recentSynthMs.length).toFixed(3))
          : 0;
        return {
          lastInjectMs,
          avgSynthMs,
          maxSynthMs,
          synthCount,
          recentSynthMs: [...recentSynthMs],
          lastInjectChars,
          preview: lastInjectPreview,
          registeredMods: modRegistry.size,
          worldStoreBytes: storage.worldStoreBytes,
          modStoreBytes: storage.modStoreBytes,
        };
      })(),
    };
  }

  function getPhoneWorldSnapshot(scope, lastFloor) {
    return countyV61Filter().view(getRawPhoneWorldSnapshot(scope, lastFloor));
  }
  function getRawPhoneWorldSnapshot(scope, lastFloor) {
    if (disposed || scope !== activeScope || scope !== getChatScope()) return null;
    const store = worldStores.get(scope);
    if (!store) return null;
    if (phoneWorldSnapshot?.store === store && phoneWorldSnapshot.rev === store.rev && phoneWorldSnapshot.floor === lastFloor) {
      return phoneWorldSnapshot.value;
    }
    const validFloor = entry => entry && (!Number.isInteger(entry.floor) || entry.floor <= lastFloor);
    const value = freezeSnapshot(structuredClone({
      weather: WEATHERS.find(w => w.id === store.weatherState?.id)?.name || '',
      ripples: store.ripples.filter(r => validFloor(r) && r.visibility !== 'private').slice(-10).map(r => ({
        id: r.id, text: r.text, floor: r.floor, day: r.day, settled: r.settled === true,
        zoneName: store.zones[r.zoneId]?.name || r.zoneId || '',
        keywords: store.dynamicLore.find(entry => entry?.source === 'manual' && entry.visibility !== 'private' &&
          entry.floor === r.floor && entry.content === r.text)?.keywords?.slice(0, 5) || [],
      })),
      milestones: store.lifeMilestones.filter(validFloor),
      gazettes: store.gazettes.filter(validFloor).slice(-6),
    }));
    phoneWorldSnapshot = { store, rev: store.rev, floor: lastFloor, value };
    return value;
  }

  const ecoEngine = Object.freeze({ version: 1, compute: computeEcosystem });

  function doctorWorldPlan(store, floor, day) {
    const before = { lastHookFloor: store.lastHookFloor, lastGazetteDay: store.lastGazetteDay,
      weatherState: store.weatherState, activeHook: store.activeHook };
    const after = { ...before };
    if (after.activeHook && (!Number.isInteger(after.activeHook.floor) || after.activeHook.floor > floor)) after.activeHook = null;
    if (!Number.isInteger(after.lastHookFloor) || after.lastHookFloor > floor) {
      after.lastHookFloor = after.activeHook?.floor ?? floor - 3;
    }
    const gazetteDay = Math.max(0, ...store.gazettes.filter(item =>
      Number.isInteger(item?.day) && item.day <= day && (!Number.isInteger(item.floor) || item.floor <= floor)).map(item => item.day));
    after.lastGazetteDay = gazetteDay;
    if (!WEATHERS.some(item => item.id === after.weatherState?.id)) after.weatherState = { id: WEATHERS[0].id, rainStreak: 0 };
    else if (!Number.isInteger(after.weatherState.rainStreak) || after.weatherState.rainStreak < 0) {
      after.weatherState = { ...after.weatherState, rainStreak: 0 };
    }
    return { before, after };
  }

  function doctorWorld(operation, expectedScope, value) {
    if (disposed || !expectedScope || expectedScope !== getChatScope()) return null;
    const floor = getLastIdSafe();
    const stat = readLatestCountyStat(floor);
    if (!stat) return null;
    if (operation === 'prepare') return hydrateWorld(expectedScope);
    const store = getOrInitWorldSync(expectedScope);
    const day = Math.floor(clamp(stat.scene?.day, 1, 999999)) || 1;
    if (operation === 'inspect') return { rev: store.rev, lastFloor: store.lastFloor,
      lastHookFloor: store.lastHookFloor, lastGazetteDay: store.lastGazetteDay, weather: store.weatherState?.id };
    if (operation === 'capture') return structuredClone(store);
    const plan = structuredClone(doctorWorldPlan(store, floor, day));
    if (operation === 'plan') return plan;
    if (operation !== 'apply' || JSON.stringify(plan.before) !== JSON.stringify(value?.expected) ||
        (value.verifyPlan && JSON.stringify(plan.after) !== JSON.stringify(value.next))) return null;
    for (const key of Object.keys(plan.before)) store[key] = structuredClone(value.next[key]);
    persistWorld(store);
    try { notifyListeners(); }
    catch (error) { hostPage.__jinheRecordDiag?.('universe', '修复后的界面刷新异常', error); }
    return true;
  }

  const universeEngine = Object.freeze({
    doctor: doctorWorld,
    version: 1,
    getSnapshot,
    getPhoneWorldSnapshot,
    syncNow: async () => {
      await refreshNow();
      return getSnapshot();
    },
    runMigrationBackfill: () => {
      const scope = activeScope || getChatScope();
      const lastId = getLastIdSafe();
      const stat = readLatestCountyStat(lastId);
      const store = scope ? getOrInitWorldSync(scope) : null;
      if (!store || !stat) throw new Error('请先进入《金河县》角色聊天存档');
      activeScope = scope;
      activeCountyCard = true;
      for (const [zid, def] of Object.entries(ZONE_DEFAULTS)) {
        if (!store.zones[zid]) store.zones[zid] = { ...def };
      }
      store.lastTickKey = '';
      runOfflineSimulation(store, stat, lastId);
      persistWorld(store);
      notifyListeners();
      return getSnapshot();
    },
    advanceTick: () => mutateWorld(store => {
      const lastId = getLastIdSafe();
      const stat = readLatestCountyStat(lastId);
      if (!stat) return;
      store.lastTickKey = ''; // 强制重演一轮离线生态
      runOfflineSimulation(store, stat, lastId);
    }),
    updateSettings: patch => mutateWorld(store => {
      store.settings = normalizeWorldStore({ ...store, settings: { ...store.settings, ...(patch || {}) } }, store.scopeKey).settings;
    }),
    setVehicle: vehicleId => mutateWorld(store => {
      const avail = getAvailableVehicles(store);
      const target = avail.find(v => v.id === vehicleId);
      if (!target) throw new Error('未找到指定的载具');
      if (!target.owned) throw new Error('还没买下这辆车，先去「我的车库 · 金河车行」提车吧');
      store.activeVehicleId = vehicleId;
    }),
    buyVehicle: vehicleId => mutateWorld(store => {
      const avail = getAvailableVehicles(store);
      const target = avail.find(v => v.id === vehicleId);
      if (!target) throw new Error('车行里没有这辆车');
      if (!Array.isArray(store.ownedVehicleIds)) store.ownedVehicleIds = ['walk', 'ebike_stock', 'ebike_mod'];
      if (!store.ownedVehicleIds.includes(vehicleId)) store.ownedVehicleIds.push(vehicleId);
      store.activeVehicleId = vehicleId;
    }),
    sellVehicle: vehicleId => mutateWorld(store => {
      const avail = getAvailableVehicles(store);
      const target = avail.find(v => v.id === vehicleId);
      if (!target || !target.owned || target.defaultOwned || target.source !== 'core') {
        throw new Error('这辆车不支持二手回收');
      }
      store.ownedVehicleIds = (store.ownedVehicleIds || []).filter(id => id !== vehicleId);
      if (store.vehicleMods) delete store.vehicleMods[vehicleId];
      if (store.vehicleMeta) delete store.vehicleMeta[vehicleId];
      if (store.activeVehicleId === vehicleId) store.activeVehicleId = 'ebike_mod';
    }),
    toggleVehicleMod: (vehicleId, modId, install = true) => mutateWorld(store => {
      const avail = getAvailableVehicles(store);
      const target = avail.find(v => v.id === vehicleId);
      const mod = VEHICLE_MODS.find(m => m.id === modId);
      if (!target || !target.owned) throw new Error('请先拥有这辆车再进行改装');
      if (!mod || target.type !== mod.target) throw new Error('该改装件不适配此车型');
      if (!store.vehicleMods || typeof store.vehicleMods !== 'object') store.vehicleMods = {};
      const cur = new Set(Array.isArray(store.vehicleMods[vehicleId]) ? store.vehicleMods[vehicleId] : []);
      if (install) cur.add(modId); else cur.delete(modId);
      store.vehicleMods[vehicleId] = [...cur];
    }),
    updateVehicleMeta: (vehicleId, meta = {}) => mutateWorld(store => {
      const avail = getAvailableVehicles(store);
      const target = avail.find(v => v.id === vehicleId);
      if (!target || !target.owned) throw new Error('请先拥有这辆车再定制外观');
      if (!store.vehicleMeta || typeof store.vehicleMeta !== 'object') store.vehicleMeta = {};
      const prev = store.vehicleMeta[vehicleId] || {};
      store.vehicleMeta[vehicleId] = {
        nickname: meta.nickname !== undefined ? trimText(meta.nickname, 20) : (prev.nickname || ''),
        plate: meta.plate !== undefined ? trimText(meta.plate, 14) : (prev.plate || ''),
        color: VEHICLE_COLORS.includes(meta.color) ? meta.color : (prev.color || '原厂色'),
      };
    }),
    addCustomVehicle: input => mutateWorld(store => {
      const vehicle = customVehicle(makeId('custom_vehicle'), input);
      if (!vehicle.name) throw Error('请填写载具名称。');
      if (store.customVehicles.length >= 30) throw Error('每个存档最多保存 30 辆自建载具。');
      if (getAvailableVehicles(store).some(v => v.name === vehicle.name)) throw Error('已有同名载具。');
      store.customVehicles.push(vehicle);
      store.activeVehicleId = vehicle.id;
    }),
    removeCustomVehicle: id => mutateWorld(store => {
      if (!store.customVehicles.some(v => v.id === id)) throw Error('未找到这辆自建载具。');
      store.customVehicles = store.customVehicles.filter(v => v.id !== id);
      if (store.vehicleMods) delete store.vehicleMods[id];
      if (store.vehicleMeta) delete store.vehicleMeta[id];
      if (store.activeVehicleId === id) store.activeVehicleId = 'ebike_mod';
    }),
    assignStaff: ({ propertyId, propertyName, girlId, girlName, role = '店长' }) => mutateWorld(store => {
      const pid = trimText(propertyId, 48);
      const pname = trimText(propertyName || pid, 40);
      const gid = trimText(girlId, 64);
      const gname = trimText(girlName || gid, 24);
      if (!pid || !gid) throw new Error('请选择店铺与派驻人选');
      store.staffAssignments[pid] = {
        propertyId: pid,
        propertyName: pname,
        girlId: gid,
        girlName: gname,
        role: ['店长', '收银', '驻场'].includes(role) ? role : '店长',
        lastIssue: `刚安排${gname}接手${pname}`,
        updatedAt: Date.now(),
      };
      const lastId = getLastIdSafe();
      const stat = readLatestCountyStat(lastId);
      if (stat) {
        store.lastTickKey = '';
        runOfflineSimulation(store, stat, lastId);
      }
    }),
    removeStaff: propertyId => mutateWorld(store => {
      delete store.staffAssignments[propertyId];
      const lastId = getLastIdSafe();
      const stat = readLatestCountyStat(lastId);
      if (stat) {
        store.lastTickKey = '';
        runOfflineSimulation(store, stat, lastId);
      }
    }),
    assignResident: ({ propertyId, propertyName, girlId, girlName, status = '同居' }) => mutateWorld(store => {
      const pid = trimText(propertyId, 48);
      const pname = trimText(propertyName || pid, 40);
      const gid = trimText(girlId, 64);
      const gname = trimText(girlName || gid, 24);
      if (!pid || !gid) throw new Error('请选择住宅与入住人选');
      if (!store.propertyResidents || typeof store.propertyResidents !== 'object') store.propertyResidents = {};
      const cur = store.propertyResidents[pid] || { propertyId: pid, propertyName: pname, residents: [] };
      const list = Array.isArray(cur.residents) ? cur.residents.filter(r => r.girlId !== gid) : [];
      const cleanStatus = ['同居', '免费借住', '金屋藏娇', '姐妹合住'].includes(status) ? status : '同居';
      list.push({ girlId: gid, girlName: gname, status: cleanStatus, movedInAt: Date.now() });
      store.propertyResidents[pid] = { propertyId: pid, propertyName: pname, residents: list };
      const lastId = getLastIdSafe();
      const stat = readLatestCountyStat(lastId);
      if (stat) {
        store.lastTickKey = '';
        runOfflineSimulation(store, stat, lastId);
      }
    }),
    removeResident: (propertyId, girlId) => mutateWorld(store => {
      const rec = store.propertyResidents?.[propertyId];
      if (!rec) return;
      const next = (rec.residents || []).filter(r => r.girlId !== girlId);
      if (next.length) rec.residents = next;
      else delete store.propertyResidents[propertyId];
      const lastId = getLastIdSafe();
      const stat = readLatestCountyStat(lastId);
      if (stat) {
        store.lastTickKey = '';
        runOfflineSimulation(store, stat, lastId);
      }
    }),
    listMods: () => listModsSummary(activeScope ? getOrInitWorldSync(activeScope) : null),
    installMod: jsonOrObj => {
      const pkg = validateModPackage(jsonOrObj);
      loadModsFromLocalSync();
      modRegistry.set(pkg.manifest.id, pkg);
      persistModsRegistry();
      if (activeScope && activeCountyCard) {
        const store = requireActiveWorld();
        if (store.enabledModIds.includes(pkg.manifest.id)) {
          syncEnabledModZones(store);
          store.lastTickKey = '';
          const stat = readLatestCountyStat(getLastIdSafe());
          if (stat) runOfflineSimulation(store, stat, getLastIdSafe());
          persistWorld(store);
        }
      }
      notifyListeners();
      return { id: pkg.manifest.id, name: pkg.manifest.name, version: pkg.manifest.version };
    },
    setModEnabled: (modId, enabled) => mutateWorld(store => {
      loadModsFromLocalSync();
      if (!modRegistry.has(modId)) throw new Error('未安装该 Mod');
      if (enabled) {
        const conflict = checkModConflicts(modId, store.enabledModIds);
        if (conflict) throw new Error(conflict);
        if (!store.enabledModIds.includes(modId)) store.enabledModIds.push(modId);
      } else {
        store.enabledModIds = store.enabledModIds.filter(id => id !== modId);
        // 若当前载具属于刚停用的 Mod，回退默认鬼火
        const avail = getAvailableVehicles(store);
        if (!avail.some(v => v.id === store.activeVehicleId)) store.activeVehicleId = 'ebike_mod';
      }
      syncEnabledModZones(store);
      store.lastTickKey = '';
      const lastId = getLastIdSafe();
      const stat = readLatestCountyStat(lastId);
      if (stat) runOfflineSimulation(store, stat, lastId);
    }),
    uninstallMod: modId => {
      loadModsFromLocalSync();
      if (!modRegistry.has(modId)) return false;
      modRegistry.delete(modId);
      persistModsRegistry();
      for (const store of worldStores.values()) {
        if (store.enabledModIds.includes(modId)) {
          store.enabledModIds = store.enabledModIds.filter(id => id !== modId);
          syncEnabledModZones(store);
          const avail = getAvailableVehicles(store);
          if (!avail.some(v => v.id === store.activeVehicleId)) store.activeVehicleId = 'ebike_mod';
          store.lastTickKey = '';
          if (store.scopeKey === activeScope && activeScope === getChatScope()) {
            const lastId = getLastIdSafe();
            const stat = readLatestCountyStat(lastId);
            if (stat) runOfflineSimulation(store, stat, lastId);
          }
          persistWorld(store);
        }
      }
      notifyListeners();
      return true;
    },
    exportMod: modId => {
      loadModsFromLocalSync();
      const mod = modRegistry.get(modId);
      if (!mod) throw new Error('未找到该 Mod');
      return JSON.stringify(mod, null, 2);
    },
    installDialectPack: jsonOrObj => {
      const raw = typeof jsonOrObj === 'string' ? safeJsonParse(jsonOrObj, null) : jsonOrObj;
      if (!raw || typeof raw !== 'object') throw new Error('无效的方言包 JSON');
      const items = Array.isArray(raw) ? raw : (Array.isArray(raw.dialects) ? raw.dialects : [raw]);
      if (!items.length) throw new Error('方言包内容为空');
      loadPacksFromLocalSync();
      const installed = [];
      for (const item of items) {
        const clean = validateDialectPack(item);
        dialectRegistry.set(clean.id, clean);
        installed.push({ id: clean.id, name: clean.name, version: clean.version });
      }
      persistDialectRegistry();
      notifyListeners();
      return installed.length === 1 ? installed[0] : { count: installed.length, items: installed };
    },
    setDialectEnabled: (dialectId, enabled) => mutateWorld(store => {
      loadPacksFromLocalSync();
      if (!dialectRegistry.has(dialectId)) throw new Error('未安装该方言包');
      if (enabled) {
        if (!store.enabledDialectIds.includes(dialectId)) store.enabledDialectIds.push(dialectId);
      } else {
        store.enabledDialectIds = store.enabledDialectIds.filter(id => id !== dialectId);
      }
    }),
    uninstallDialectPack: dialectId => {
      loadPacksFromLocalSync();
      if (!dialectRegistry.has(dialectId)) return false;
      dialectRegistry.delete(dialectId);
      persistDialectRegistry();
      for (const store of worldStores.values()) {
        let touched = false;
        if (store.enabledDialectIds.includes(dialectId)) {
          store.enabledDialectIds = store.enabledDialectIds.filter(id => id !== dialectId);
          touched = true;
        }
        for (const [k, v] of Object.entries(store.personDialectBindings || {})) {
          if (v === dialectId) {
            delete store.personDialectBindings[k];
            touched = true;
          }
        }
        if (touched) persistWorld(store);
      }
      notifyListeners();
      return true;
    },
    exportDialectPack: dialectId => {
      loadPacksFromLocalSync();
      const d = dialectRegistry.get(dialectId);
      if (!d) throw new Error('未找到该方言包');
      return JSON.stringify(d, null, 2);
    },
    bindPersonDialect: (personKey, dialectId) => mutateWorld(store => {
      const pk = trimText(personKey || '', 64);
      if (!pk) throw new Error('请选择要绑定口音的人物');
      const did = trimText(dialectId || '', 64);
      if (!did) {
        delete store.personDialectBindings[pk];
      } else {
        loadPacksFromLocalSync();
        const modHas = getEnabledMods(store).some(m => (m.dialects || []).some(d => d.id === did));
        if (!dialectRegistry.has(did) && !modHas) throw new Error('未找到指定的方言包');
        store.personDialectBindings[pk] = did;
      }
    }),
    installWorldviewPack: jsonOrObj => {
      const raw = typeof jsonOrObj === 'string' ? safeJsonParse(jsonOrObj, null) : jsonOrObj;
      if (!raw || typeof raw !== 'object') throw new Error('无效的世界观扩展包 JSON');
      const items = Array.isArray(raw) ? raw : (Array.isArray(raw.worldviews) ? raw.worldviews : [raw]);
      if (!items.length) throw new Error('世界观扩展包内容为空');
      loadPacksFromLocalSync();
      const installed = [];
      for (const item of items) {
        const clean = validateWorldviewPack(item);
        worldviewRegistry.set(clean.id, clean);
        installed.push({ id: clean.id, name: clean.name, version: clean.version, mode: clean.mode });
      }
      persistWorldviewRegistry();
      notifyListeners();
      return installed.length === 1 ? installed[0] : { count: installed.length, items: installed };
    },
    setWorldviewEnabled: (wvId, enabled) => mutateWorld(store => {
      loadPacksFromLocalSync();
      if (!worldviewRegistry.has(wvId)) throw new Error('未找到该世界观扩展包');
      if (enabled) {
        if (!store.enabledWorldviewIds.includes(wvId)) store.enabledWorldviewIds.push(wvId);
      } else {
        store.enabledWorldviewIds = store.enabledWorldviewIds.filter(id => id !== wvId);
      }
    }),
    uninstallWorldviewPack: wvId => {
      loadPacksFromLocalSync();
      if (!worldviewRegistry.has(wvId)) return false;
      worldviewRegistry.delete(wvId);
      persistWorldviewRegistry();
      for (const store of worldStores.values()) {
        if (store.enabledWorldviewIds.includes(wvId)) {
          store.enabledWorldviewIds = store.enabledWorldviewIds.filter(id => id !== wvId);
          persistWorld(store);
        }
      }
      notifyListeners();
      return true;
    },
    exportWorldviewPack: wvId => {
      loadPacksFromLocalSync();
      const w = worldviewRegistry.get(wvId);
      if (!w) throw new Error('未找到该世界观扩展包');
      return JSON.stringify(w, null, 2);
    },
    getModZones: () => {
      const scope = activeScope || getChatScope();
      const store = scope ? getOrInitWorldSync(scope) : null;
      if (!store || !activeCountyCard) return [];
      return getEnabledMods(store).flatMap(m => m.zones.map(z => ({ id: z.id, name: z.name, modId: m.manifest.id })));
    },
    getModPlaces: () => {
      const scope = activeScope || getChatScope();
      const store = scope ? getOrInitWorldSync(scope) : null;
      if (!store || !activeCountyCard) return [];
      return getEnabledMods(store).flatMap(m => {
        const zoneNameMap = new Map([
          ...Object.entries(ZONE_DEFAULTS).map(([id, z]) => [id, z.name]),
          ...m.zones.map(z => [z.id, z.name]),
        ]);
        return m.places.map(p => ({
          id: p.id,
          name: p.name,
          zone: p.zone,
          area: p.area || zoneNameMap.get(p.zone) || m.manifest.name,
          x: p.x,
          y: p.y,
          note: p.note,
          aliases: p.aliases || [],
          modId: m.manifest.id,
        }));
      });
    },
    getModRoutes: () => {
      const scope = activeScope || getChatScope();
      const store = scope ? getOrInitWorldSync(scope) : null;
      if (!store || !activeCountyCard) return [];
      return getEnabledMods(store).flatMap(m => (m.routes || []).map(r => ({
        id: r.id,
        from: r.from,
        to: r.to,
        minutes: r.minutes,
        condition: r.condition || '',
        modId: m.manifest.id,
        modName: m.manifest.name,
      })));
    },
    getModPhoneApps: () => {
      const scope = activeScope || getChatScope();
      const store = scope ? getOrInitWorldSync(scope) : null;
      if (!store || !activeCountyCard) return [];
      return getEnabledMods(store).flatMap(m => m.phoneApps.map(app => ({
        ...structuredClone(app),
        id: `mod_${m.manifest.id}_${app.id}`,
        modId: m.manifest.id,
      })));
    },
    addDynamicEntry: data => mutateWorld(store => {
      if (!upsertDynamicEntry(store, { ...data, source: 'manual' })) throw new Error('条目名称与内容不能为空');
    }),
    updateDynamicEntry: (id, patch) => mutateWorld(store => {
      const target = store.dynamicLore.find(e => e.id === id);
      if (!target) throw new Error('未找到对应动态世界书条目');
      if (typeof patch?.title === 'string' && patch.title.trim()) target.title = trimText(patch.title, 40);
      if (typeof patch?.content === 'string' && patch.content.trim()) target.content = trimText(patch.content, 280);
      if (Array.isArray(patch?.keywords)) target.keywords = patch.keywords.map(k => trimText(k, 24)).filter(Boolean).slice(0, 10);
      if (['public', 'zone', 'private'].includes(patch?.visibility)) target.visibility = patch.visibility;
      if (typeof patch?.enabled === 'boolean') target.enabled = patch.enabled;
      if (typeof patch?.pinned === 'boolean') target.pinned = patch.pinned;
      target.updatedAt = Date.now();
    }),
    toggleDynamicEntry: (id, field = 'enabled') => mutateWorld(store => {
      const target = store.dynamicLore.find(e => e.id === id);
      if (!target) return;
      if (field === 'pinned') target.pinned = !target.pinned;
      else target.enabled = !target.enabled;
      target.updatedAt = Date.now();
    }),
    deleteDynamicEntry: id => mutateWorld(store => {
      store.dynamicLore = store.dynamicLore.filter(e => e.id !== id);
    }),
    probeChatWorldbookCapability,
    materializeDynamicEntryToChatWorldbook,
    materializeAllPinnedToChatWorldbook,
    inspectPackableAssets,
    buildModFromWorkspace,
    generateCountyGazette,
    deleteGazette: id => mutateWorld(store => {
      store.gazettes = (store.gazettes || []).filter(g => g.id !== id);
    }),
    testDynamicSearch: queryText => {
      const store = requireActiveWorld();
      const lastId = getLastIdSafe();
      const stat = readLatestCountyStat(lastId);
      return searchDynamicLore(store, queryText, stat, lastId, 6).map(x => ({
        id: x.entry.id,
        title: x.entry.title,
        visibility: x.entry.visibility,
        score: x.score,
      }));
    },
    addManualEvent: ({ text, zoneId = 'old', visibility = 'zone', heatDelta = 0, repDelta = 0 }) => mutateWorld(store => {
      const clean = trimText(text, 160);
      if (!clean) throw new Error('事件描述不能为空');
      const lastId = Math.max(0, getLastIdSafe());
      const stat = readLatestCountyStat(lastId);
      const z = store.zones[zoneId] || store.zones.old;
      z.heat = Math.round(clamp(z.heat + (Number(heatDelta) || 0), 0, 100));
      z.reputation = Math.round(clamp(z.reputation + (Number(repDelta) || 0), -100, 100));
      store.ripples.push({
        id: makeId('rp'),
        floor: lastId,
        day: stat?.scene?.day || 1,
        text: clean,
        visibility: ['public', 'zone', 'private'].includes(visibility) ? visibility : 'zone',
        zoneId: z.id,
        personIds: [],
        importance: 4,
        source: 'manual',
        expireDay: (stat?.scene?.day || 1) + 5,
        settled: false,
      });
      upsertDynamicEntry(store, {
        title: `手工事件：${clean.slice(0, 14)}`,
        content: clean,
        keywords: [z.name, ...clean.split(/[，。！？\s]+/).filter(Boolean).slice(0, 4)],
        zoneIds: [z.id],
        visibility,
        stage: '手工投放',
        weight: 4,
        floor: lastId,
        source: 'manual',
      });
    }),
    setCountyConditions: ({scopeKey, weatherId, heat = {}}) => {
      if (!activeCountyCard || !activeScope || scopeKey !== activeScope || activeScope !== getChatScope())
        throw Error('聊天已变化');
      if (weatherId && !WEATHERS.some(w => w.id === weatherId)) throw Error('未知天气');
      const world = requireActiveWorld();
      const entries = Object.entries(heat);
      const previous = world.weatherState;
      const oldHeat = entries.map(([id, value]) => {
        if (!Object.hasOwn(world.zones, id) || !Number.isInteger(value) || value < 0 || value > 100)
          throw Error('片区数据有误');
        return [id, world.zones[id].heat];
      });
      const restore = () => {
        if (weatherId && world.weatherState.id !== weatherId ||
            entries.some(([id, value]) => world.zones[id].heat !== value)) return false;
        if (weatherId) world.weatherState = previous;
        for (const [id, value] of oldHeat) world.zones[id].heat = value;
        if (activeScope === scopeKey && scopeKey === getChatScope()) mutateWorld(() => {});
        else persistWorld(world);
        return true;
      };
      try {
        mutateWorld(store => {
          if (weatherId) store.weatherState = {id:weatherId, rainStreak:0};
          for (const [id, value] of entries) store.zones[id].heat = value;
        });
      } catch (error) { restore(); throw error; }
      return restore;
    },

    adjustZone: (zoneId, { heatDelta = 0, repDelta = 0 }) => mutateWorld(store => {
      const z = store.zones[zoneId];
      if (!z) throw new Error('未知片区');
      z.heat = Math.round(clamp(z.heat + Number(heatDelta || 0), 0, 100));
      z.reputation = Math.round(clamp(z.reputation + Number(repDelta || 0), -100, 100));
    }),
    addDebt: ({ personName, amount, reason, direction = 'owed_to_me' }) => mutateWorld(store => {
      const name = trimText(personName, 24);
      const amt = Math.round(Number(amount));
      if (!name || !Number.isFinite(amt) || amt <= 0) throw new Error('请填写对象名称与有效金额');
      store.debts.push({
        id: makeId('db'),
        personName: name,
        personId: '',
        amount: amt,
        reason: trimText(reason || '日常周转', 60),
        direction: direction === 'i_owe' ? 'i_owe' : 'owed_to_me',
        floor: Math.max(0, getLastIdSafe()),
        status: 'open',
        createdAt: Date.now(),
      });
    }),
    settleDebt: id => mutateWorld(store => {
      const d = store.debts.find(x => x.id === id);
      if (d) d.status = d.status === 'open' ? 'settled' : 'open';
    }),
    deleteDebt: id => mutateWorld(store => {
      store.debts = store.debts.filter(x => x.id !== id);
    }),
    exportJson: () => JSON.stringify(requireActiveWorld(), null, 2),
    importJson: jsonText => {
      const parsed = safeJsonParse(jsonText, null);
      if (!parsed || typeof parsed !== 'object') throw new Error('无效的 JSON 数据');
      const store = requireActiveWorld();
      const restored = normalizeWorldStore(parsed, store.scopeKey);
      worldStores.set(store.scopeKey, restored);
      persistWorld(restored);
      notifyListeners();
      return getSnapshot();
    },
    clearCurrentChat: () => {
      const store = requireActiveWorld();
      const fresh = createEmptyWorldStore(store.scopeKey);
      fresh.settings = store.settings;
      worldStores.set(store.scopeKey, fresh);
      persistWorld(fresh);
      void refreshNow();
      return getSnapshot();
    },
    getCrossEraHeritage: () => ({ ...crossEraCache }),
    refreshCrossEraHeritage,
    previewModernHeritage,
    publishModernHeritage,
    subscribe: fn => {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  });

  // ----------------------------- 生命周期清理 -----------------------------
  function destroy() {
    if (disposed) return;
    disposed = true;
    if (syncTimer) hostPage.clearTimeout(syncTimer);
    for (const sub of subscriptions) {
      try { sub?.stop?.(); } catch {}
    }
    subscriptions.length = 0;
    listeners.clear();
    try {
      if (hostPage[GLOBAL_ECO_ENGINE] === ecoEngine) {
        delete hostPage[GLOBAL_ECO_ENGINE];
        delete hostPage[GLOBAL_ECO_CACHE];
      }
      if (hostPage[GLOBAL_UNIVERSE] === universeEngine) delete hostPage[GLOBAL_UNIVERSE];
      if (hostPage[CLEANUP_KEY] === destroy) delete hostPage[CLEANUP_KEY];
    } catch {}
  }

  try {
    hostPage[GLOBAL_ECO_ENGINE] = ecoEngine;
    hostPage[GLOBAL_UNIVERSE] = universeEngine;
    hostPage[CLEANUP_KEY] = destroy;
  } catch {}

  const crossEraCache = {
    available: false,
    injectEnabled: false,
    stoneTitle: '',
    familyName: '',
    xiheBridgeNote: '',
    eraSummary: '',
    sha256: '',
    ancientCount: 0,
    updatedAt: 0,
  };
  let crossEraSyncSeq = 0;

  function clearCrossEraCache() {
    crossEraSyncSeq += 1;
    crossEraCache.injectEnabled = false;
    crossEraCache.sha256 = '';
    crossEraCache.stoneTitle = '';
    crossEraCache.familyName = '';
    crossEraCache.xiheBridgeNote = '';
    crossEraCache.eraSummary = '';
    crossEraCache.ancientCount = 0;
    crossEraCache.updatedAt = Date.now();
  }

  function getJinheOSApi() {
    try {
      const api = hostPage?.JinheUniverse || window?.JinheUniverse;
      return api && api.isJinheOS === true ? api : null;
    } catch {
      return null;
    }
  }

  async function refreshCrossEraHeritage() {
    const mySeq = ++crossEraSyncSeq;
    const startEpoch = chatEpoch;
    const api = getJinheOSApi();
    if (!api) {
      clearCrossEraCache();
      crossEraCache.available = false;
      return { ...crossEraCache };
    }
    crossEraCache.available = true;
    try {
      let stone = null;
      let injectEnabled = false;
      const histRes = await api.history?.read?.({ cardId: 'jinhe.modern.county' }).catch(() => null);
      if (mySeq !== crossEraSyncSeq || startEpoch !== chatEpoch) {
        return { ...crossEraCache };
      }
      if (histRes?.ok && histRes.data?.stone && !histRes.data?.pendingRebind) {
        stone = { stone: histRes.data.stone, sha256: histRes.data.sha256 || '' };
        const globalAllow = histRes.data?.effective?.allowCrossEraHistory !== false;
        injectEnabled = Boolean(histRes.data?.binding?.injectEnabled) && globalAllow;
      }
      crossEraCache.ancientCount = stone?.stone ? 1 : 0;
      crossEraCache.injectEnabled = injectEnabled;
      if (stone?.stone && injectEnabled) {
        const st = stone.stone;
        const sites = Array.isArray(st.sites) ? st.sites : [];
        const xihe = sites.find(l => l?.kind === 'bridge' || /西河桥|西河|青石|老桥/.test(String(l?.name || l?.id || '')));
        const siteNames = sites.map(s => s?.name).filter(Boolean).slice(0, 3).join('、');
        crossEraCache.sha256 = String(stone.sha256 || '');
        crossEraCache.stoneTitle = String(st.clan ? `${st.clan} · ${st.peakRank || '古碑'}` : (st.title || '祖宗在上古碑')).slice(0, 36);
        crossEraCache.familyName = String(st.clan || '').slice(0, 24);
        crossEraCache.xiheBridgeNote = String(
          xihe ? `${xihe.name}（${xihe.state === 'built' ? '尚存旧迹' : xihe.state === 'ruined' ? '残垣犹在' : '仅存旧名'}）`
            : (siteNames ? `旧志载${crossEraCache.familyName || '先民'}曾建${siteNames}` : '')
        ).slice(0, 90);
        crossEraCache.eraSummary = String(
          [st.law?.text ? `旧训：${st.law.text}` : '', st.relic?.name ? `旧物：${st.relic.name}` : '', st.summary || '']
            .filter(Boolean).join('；')
        ).replace(/\s+/g, ' ').slice(0, 110);
      } else if (stone?.stone) {
        // 关闭史料注入开关或全局静音时仅保留界面状态标题，清空自动注入文案保证 0 字注入
        const st = stone.stone;
        crossEraCache.sha256 = String(stone.sha256 || '');
        crossEraCache.stoneTitle = String(st.clan ? `${st.clan} · ${st.peakRank || '古碑'}` : (st.title || '祖宗在上古碑')).slice(0, 36);
        crossEraCache.familyName = '';
        crossEraCache.xiheBridgeNote = '';
        crossEraCache.eraSummary = '';
      } else {
        crossEraCache.sha256 = '';
        crossEraCache.stoneTitle = '';
        crossEraCache.familyName = '';
        crossEraCache.xiheBridgeNote = '';
        crossEraCache.eraSummary = '';
      }
      crossEraCache.updatedAt = Date.now();
    } catch {}
    return { ...crossEraCache };
  }

  function safeStoneText(raw, maxLen, fallback) {
    const cleaned = String(raw ?? '')
      .replace(/[\x00-\x1f\x7f<>{}`]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen);
    return cleaned || fallback;
  }

  function buildModernHeritageDraft({
    timelineId = 'jinhe.county.main',
    branchId = 'main',
    revision = 1,
    parent = null,
    custom = null,
  } = {}) {
    const stat = readLatestCountyStat() || {};
    const scene = stat.scene || {};
    const player = stat.player || {};
    const girls = Object.values(stat.active_girls || {}).filter(g => g?.name);
    const topGirls = girls
      .slice()
      .sort((a, b) => Number(b.affinity || 0) - Number(a.affinity || 0))
      .slice(0, 20);
    const day = Math.max(1, Number.parseInt(scene.day, 10) || 1);
    const loc = safeStoneText(scene.location_name || '解放路夜市', 24, '解放路夜市');
    const cash = Math.max(0, Math.round(Number(player.cash || 0)));
    const store = activeScope ? worldStores.get(activeScope) : null;
    const milestones = (store?.lifeMilestones || []).slice(-12);

    // 自由组合最多 100 处地标（支持玩家自定义逗号/顿号分隔，否则自动采集当前地点+已有片区/房产/自定义地点）
    const siteList = [];
    const seenSiteIds = new Set();
    const pushSite = (rawName, kind = 'other') => {
      if (siteList.length >= 100) return;
      const name = safeStoneText(rawName, 28, '');
      if (!name) return;
      const sid = `site.s${siteList.length + 1}`;
      if (seenSiteIds.has(name)) return;
      seenSiteIds.add(name);
      const inferredKind = /桥/.test(name) ? 'bridge'
        : /学校|职校|中学|大学|书院/.test(name) ? 'school'
        : /码头|渡口|河堤/.test(name) ? 'wharf'
        : /祠|堂|会所|馆|厅/.test(name) ? 'hall' : kind;
      siteList.push({ id: sid, kind: inferredKind, name, state: 'built' });
    };
    const customSitesRaw = String(custom?.sitesText || '').trim();
    if (customSitesRaw) {
      for (const piece of customSitesRaw.split(/[,，、\n]+/)) pushSite(piece);
    } else {
      pushSite(loc);
      pushSite('解放路夜市');
      pushSite('西河老桥', 'bridge');
      for (const z of Object.values(store?.zones || {})) {
        if (z?.name && siteList.length < 16) pushSite(z.name);
      }
    }
    if (!siteList.length) pushSite(loc);

    const girlText = topGirls.length
      ? `旧人${topGirls.slice(0, 4).map(g => safeStoneText(g.name, 8, '故人')).join('、')}`
      : '夜市街坊旧人';
    const lawText = safeStoneText(
      custom?.lawText || `现代第${day}日留迹${loc}，资产约${cash}元，${girlText}`,
      78,
      `现代第${day}日留迹金河县`
    );
    const ownerName = safeStoneText(player.name || '金河故主', 20, '金河故主');
    const relicName = safeStoneText(custom?.relicName || '九号随身机', 28, '九号随身机');
    const trail = [safeStoneText(`金河县现代第${day}日留存于${loc}`, 46, '金河县现代留存')];
    if (topGirls[0]?.name) {
      trail.push(safeStoneText(`曾与${safeStoneText(topGirls[0].name, 10, '故人')}共历夜市灯火`, 46, '共历夜市灯火'));
    }

    const figures = topGirls.map(g => ({
      name: safeStoneText(g.name, 24, '故人'),
      role: safeStoneText(g.role || g.identity || '金河故人', 28, '金河故人'),
      relation: safeStoneText(`好感${Number(g.affinity || 0)}`, 28, '相熟'),
      note: safeStoneText(g.location_name ? `常现身于${g.location_name}` : '金河县故交', 80, '金河县故交'),
    }));

    const events = milestones.map(m => ({
      title: safeStoneText(m.title || '县城旧事', 32, '县城旧事'),
      text: safeStoneText(m.text || '', 120, '金河县日常留痕'),
      time: safeStoneText(m.day ? `第${m.day}日` : `第${day}日`, 24, `第${day}日`),
    })).filter(e => e.text);

    const assetsText = safeStoneText(
      custom?.assetsText || `现代现金约 ${cash} 元，足迹遍及 ${siteList.length} 处县城地点`,
      480,
      `现金约 ${cash} 元`
    );
    const summaryText = safeStoneText(
      custom?.summaryText || `金河县现代第${day}日纪事：活动于${loc}，与${girlText}相识相伴，留存${relicName}与${siteList.length}处地标印记。`,
      960,
      `金河县现代第${day}日纪事`
    );

    return {
      v: 1,
      timelineId,
      branchId,
      revision,
      parent,
      source: {
        cardId: 'jinhe.modern.county',
        era: 'modern',
        eventId: `county.day${day}.rev${revision}`,
      },
      clan: safeStoneText(custom?.clan || (player.surname ? `${player.surname}氏` : '金河夜市'), 12, '金河夜市'),
      peakRank: safeStoneText(custom?.peakRank || (cash >= 100000 ? '县城大亨' : cash >= 20000 ? '夜市熟面孔' : `金河行客第${day}日`), 20, '金河行客'),
      sites: siteList,
      law: { id: `law.county_d${day}`, text: lawText },
      relic: { id: 'relic.primary', name: relicName, owner: ownerName, state: 'kept', trail },
      figures,
      relics: [{ id: 'relic.primary', name: relicName, owner: ownerName, state: 'kept', note: trail.join('；') }],
      events,
      assets: assetsText,
      summary: summaryText,
    };
  }

  function deriveScopedCountyTimelineId(custom = null) {
    if (custom?.timelineId && /^[a-z0-9._-]{3,40}$/i.test(String(custom.timelineId).trim())) {
      return String(custom.timelineId).trim();
    }
    const rawScope = String(activeScope || '').trim() || 'default';
    let hash = 2166136261;
    for (let i = 0; i < rawScope.length; i += 1) {
      hash ^= rawScope.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const hex = (hash >>> 0).toString(16).padStart(8, '0');
    return `jinhe.county.${hex}`;
  }

  async function resolveNextModernStoneDraft(api, custom = null) {
    const timelineId = deriveScopedCountyTimelineId(custom);
    const branchId = safeStoneText(custom?.branchId || 'main', 24, 'main').replace(/[^a-zA-Z0-9._-]/g, '') || 'main';
    let revision = 1;
    let parent = null;
    try {
      const headRes = await api.heritage?.getBranchHead?.({ timelineId, branchId }).catch(() => null);
      const head = headRes?.ok ? headRes.data?.head : null;
      if (head && typeof head.headSha256 === 'string') {
        revision = Math.max(1, Number(head.revision || 1)) + 1;
        parent = head.headSha256;
      }
    } catch {}
    return buildModernHeritageDraft({ timelineId, branchId, revision, parent, custom });
  }

  async function previewModernHeritage(custom = null) {
    const api = getJinheOSApi();
    if (!api?.heritage?.preview) return { ok: false, error: { message: '未检测到金河宇宙通用插件（万世留痕）' } };
    const draft = await resolveNextModernStoneDraft(api, custom);
    return api.heritage.preview(draft);
  }

  async function publishModernHeritage(custom = null) {
    const api = getJinheOSApi();
    if (!api?.heritage?.publish) return { ok: false, error: { message: '未检测到金河宇宙通用插件（万世留痕）' } };
    const draft = await resolveNextModernStoneDraft(api, custom);
    const prev = await api.heritage.preview(draft);
    if (!prev?.ok) return prev;
    return api.heritage.publish(prev.data?.stone || draft, { expectedParent: draft.parent });
  }

  void refreshNow();

  const JINHE_OS_DECLARATION = {"universe": "jinhe", "protocolVersion": 1, "schemaVersion": "6.1", "cardId": "jinhe.modern.county", "era": "modern", "capabilities": ["sandbox", "relationship", "bubbles", "chronicle.auto", "heritage.preview", "heritage.publish", "heritage.export", "heritage.read", "landmarks.resolve", "relics.query", "history.append", "history.read"], "runtimeV4": {"version": 1, "level": "L3", "authority": {"clock": "card", "economy": "card", "relationships": "card", "physiology": "card", "memory": "plugin", "phone": "plugin", "gallery": "plugin"}, "shell": {"globalHud": true, "suppressFloorHud": true, "preferredTheme": "county_rain", "backdropAsset": "assets/scroll/rain.webp"}, "currency": {"id": "modern_fen", "cardUnit": "yuan"}, "fields": {"clock": ["scene.time_slot"], "placeName": ["scene.location_name"], "placeId": ["scene.location_id"], "cash": ["player.cash"], "stamina": ["player.stamina"], "heat": ["player.heat_level"]}, "actorFields": {"poolPath": "active_girls", "rosterPath": "collection.roster", "rosterSnapshotKey": "snapshot", "fields": {"name": ["name"], "identity": ["archetype", "daily_life.work"], "innerThought": ["inner_voice"], "currentStatus": ["body_status.current_react", "interaction_style"], "outerWear": ["outfit.outer_wear"], "innerWear": ["outfit.inner_secret"], "outfitState": ["outfit.strip_stage"], "bodyState": ["womb.womb_react"]}}}, "optional": true, "os7": {"version": 1, "cardRelease": "6.1", "device": {"provider": "plugin", "theme": "county_rain", "legacyPhoneRemoved": true}, "socialRenderer": {"enabled": true, "mode": "auto"}, "ejsVariableRules": true, "presetVisibility": 1, "countyPhone": {"version": 1, "stage": 2, "freshStart": true, "features": ["inbox", "pay", "social"]}, "appEcosystem": {"version": 1, "enabled": true, "features": ["library", "studio", "world", "friends", "food", "pool", "publish", "story", "map", "residents", "scenes", "economy"]}}, "mediaPacks": ["https://pub-c5b60a181e7842aab0936ffe5839182c.r2.dev/nightmarket/manifest.json"]};

  function registerWithJinheOS() {
    try {
      const api = getJinheOSApi();
      if (api && typeof api.registerCard === 'function') {
        api.registerCard(JINHE_OS_DECLARATION);
      }
      void refreshCrossEraHeritage();
    } catch {}
  }

  registerWithJinheOS();

  if (typeof eventOn === 'function' && typeof tavern_events !== 'undefined') {
    const watch = (evt, fn) => {
      if (!evt) return;
      const sub = eventOn(evt, fn);
      if (sub) subscriptions.push(sub);
    };
    watch(tavern_events.CHAT_CHANGED, () => {
      chatEpoch += 1;
      clearCrossEraCache();
      activeScope = getChatScope();
      activeCountyCard = false;
      delete hostPage[GLOBAL_ECO_CACHE];
      registerWithJinheOS();
      void refreshNow();
    });
    for (const key of ['MESSAGE_RECEIVED', 'MESSAGE_UPDATED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED']) {
      watch(tavern_events[key], () => scheduleSync(160));
    }
    if (typeof eventMakeLast === 'function' && tavern_events.WORLDINFO_ENTRIES_LOADED) {
      const sub = eventMakeLast(tavern_events.WORLDINFO_ENTRIES_LOADED, injectUniverseContext);
      if (sub) subscriptions.push(sub);
    }
  }

  window.addEventListener('pagehide', destroy, { once: true });
})();
