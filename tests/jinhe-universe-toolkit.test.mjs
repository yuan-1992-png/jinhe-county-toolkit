import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { installApiProxy } from '../integrations/jinhe-universe-toolkit/api_proxy.js';
import { sha256Hex } from '../integrations/jinhe-universe-toolkit/statusbar.js';
import { installSceneClock } from '../integrations/jinhe-universe-toolkit/scene_clock.js';
import { storyTime, gameMinute, compactDone, contacts, planSync } from '../integrations/jinhe-universe-toolkit/sync_core.js';
import { createSync } from '../integrations/jinhe-universe-toolkit/sync.js';
import { createLogStore } from '../integrations/jinhe-universe-toolkit/storage.js';
import { installShortcuts } from '../integrations/jinhe-universe-toolkit/shortcut_ui.js';
import { start } from '../integrations/jinhe-universe-toolkit/index.js';
import { createStaminaLock } from '../integrations/jinhe-universe-toolkit/stamina_lock.js';
import { officialUrl } from '../integrations/jinhe-universe-toolkit/official.js';

const read = path => readFileSync(new URL('../integrations/' + path, import.meta.url), 'utf8');
const copy = structuredClone;
const person = { id: 'girl_a', name: '阿青', known: true, friend: true };
const filter = { hit: text => text.includes('隐藏') };
const line = i => ({ id: 'msg_' + i, text: '本机' + i, at: 1230, sender: 'me' });
const incoming = i => ({ id: 'm' + i, type: 'text', content: '外部' + i, from: '阿青', ts: 1700000000000 + i });
const blankPhone = () => ({ seq: 4, clock: 0, threads: { girl_a: [] }, tasks: [{sent: 'old'}], notes: [{id: 'old'}] });
const rules = {
    blankPhone, phoneClock: () => 900,
    sources: rows => rows.map((_, i) => JSON.stringify(rows.slice(0, i + 1).map(row => [row.mes, row.swipe_id ?? 0]))),
};

test('独立 manifest 与宿主路径', () => {
    const manifest = JSON.parse(read('jinhe-universe-toolkit/manifest.json'));
    assert.equal(manifest.loading_order, 25);
    assert.equal(manifest.js, 'index.js');
    assert.equal(manifest.display_name,'金河宇宙 · 零侵入增强套件');
    assert.match(manifest.description,/米米.*调卡变量.*无限腰力/);
    for (const name of ['index','official','sync','sync_core','storage','shortcut_ui','stamina_lock','write_guard',
        'api_proxy','statusbar','scene_clock']) {
        assert.doesNotMatch(read('jinhe-universe-toolkit/' + name + '.js'), /\.tmp_jinhe_ref|\.tmp_ref_ro/);
    }
});

test('游戏分钟往返、零值和无效时刻均不混入 Unix 毫秒', () => {
    assert.equal(storyTime(1230), '第1天 20:30');
    assert.equal(storyTime(1440), '第2天 00:00');
    for (const n of [0, 1, 99, 1439, 1440, 1453, 999999]) assert.equal(gameMinute(storyTime(n)), n);
    assert.equal(gameMinute(' 第 2 天 1：05 '), 1505);
    for (const bad of ['12:00', '第0天 20:00', '第1天 24:01', '第1天 02:60', '第9999999999天 20:10', 1700000000000]) {
        assert.equal(gameMinute(bad, 0, 99), 0);
        assert.equal(gameMinute(bad, null, 99), 99);
        assert.equal(gameMinute(bad, 1700000000000, null), 0);
    }
});

test('名单过滤隐藏、删除、拉黑、未认识、申请中、历史删友和规范化重名', () => {
    const make = id => ({...person, id: 'girl_' + id, name: id});
    const cast = { hidden: ['girl_h'], people: [{id:'girl_d',deleted:true},{id:'girl_x',hidden:true}] };
    const raw = {collection:{removed_presets:['girl_r']},player:{phone_book:{contacts:{girl_p:{blocked:true},girl_z:{}}}}};
    const people = [person, ...['h','d','x','p','r'].map(make), {...make('b'),blocked:true},
        {...make('a1'),name:'隐藏'}, {...make('a2'),name:'ＡＢ'}, {...make('a3'),name:'a b'},
        {...make('q'),friend:false,requested:0}, {...make('f'),friend:false,known:false},
        {...make('z'),friend:false}, {...make('group'),id:'group_a'}];
    assert.deepEqual(contacts({people},cast,raw,filter),[person]);
});

test('日志限容后保留好友和最新记录，游标覆盖已淘汰的旧消息', () => {
    const done = compactDone(['contact:girl_a', ...Array.from({length:30001}, (_,i) => String(i))]);
    assert.equal(done.length,30000);
    assert.deepEqual(done.slice(0,2), ['contact:girl_a','2']);
    const state = blankPhone();
    state.threads.girl_a = [line(1),line(2),line(3)];
    const history = {friends:['阿青'],conversations:[{name:'阿青',messages:[incoming(1),incoming(2),incoming(3)]}]};
    const log = {done:[],cursors:{'nine:girl_a':'msg_2','sese:girl_a':'m2'}};
    const plan = planSync({people:[person], state, history, filter, log, source:'hash'});
    assert.deepEqual(plan.imports[0].incoming.map(row=>row.id), ['jinhe_sese_m3']);
    assert.deepEqual(plan.pages[0].update.messages.map(row=>row.id), ['jinhe_nine_msg_3']);
});

// 只模拟本扩展日志库所用的请求和事务时序。
function memoryDB() {
    const data = new Map();
    return { data, open() {
        const req = {result:{transaction() {
            const tx = {objectStore: () => ({
                get(key) {
                    const op = {result:copy(data.get(JSON.stringify(key)))};
                    queueMicrotask(() => op.onsuccess?.());
                    return op;
                },
                put(value,key) { data.set(JSON.stringify(key),copy(value)); },
            })};
            queueMicrotask(() => queueMicrotask(() => tx.oncomplete()));
            return tx;
        }}};
        queueMicrotask(() => req.onsuccess());
        return req;
    }};
}

function fixture() {
    const db = memoryDB();
    const raw = { player:{cash:12}, collection:{ roster:{girl_a:{wechat_unlocked:true},girl_hidden:{wechat_unlocked:true}} } };
    const ctx = { characters:[{avatar:'金河县的精神小妹们v6.1 · 统一经济.png'}], characterId:0, chatId:'chat',
        chatMetadata:{unifiedStatusbar:{storageId:'store'}},
        chat:[{mes:'祖先'}, {mes:'正文',swipe_id:0,variables:[{stat_data:raw}]}],
        async saveChat() { f.saves++; f.disk = copy(ctx.chat); return true; },
    };
    const scope = {key:'scope',stamp:'first',stage:2};
    const f = { ctx, scope, raw, disk:copy(ctx.chat), saves:0, state:blankPhone(), events:[], pages:[], reads:[],
        data:{friends:['阿青'],conversations:[{kind:'private',title:'阿青',messages:[]}]},
        log: () => db.data.get(JSON.stringify(scope.key + '::' + ctx.chatMetadata.unifiedStatusbar.storageId)),
        cast:{hidden:[],people:[]}, generation:false, analysis:false, revision:0 };
    const cc = {
        getPresetFilter: () => filter, getPresetVisibility: () => f.cast,
        getMvuSnapshot() {
            return {ok:true,data:{available:true, floorIndex:1, swipeId:0, rawStatData:copy(ctx.chat[1].variables[0].stat_data),writeRevision:f.revision}};
        },
        freshPhone:{snapshot:async () => ({ok:true,data:{social:true}})},
        async patchMvuVariables({replaceStatData,playerPatch}, opts) {
            assert.equal(opts.writeRevision,f.revision);
            assert.equal(f.locked,true);
            if (playerPatch) {
                assert.deepEqual(playerPatch,{stamina:100});
                assert.equal(replaceStatData,undefined);
                ctx.chat[1].variables[0].stat_data.player.stamina = playerPatch.stamina;
            } else ctx.chat[1].variables[0].stat_data = replaceStatData;
            f.revision++;
            return {ok:await ctx.saveChat()};
        },
    };
    let queue = Promise.resolve();
    const host = {
        document:{hidden:false}, SillyTavern:{getContext:() => ctx},
        Mvu:{isDuringExtraAnalysis:()=>f.analysis},
        JinheUniverse:{phone:{countyScope:()=>({...scope})},countyControl:cc},
        __jinhePhoneKernel142:{phoneStage:2,
            projectPhone: data => ({people:[{...person,friend:data.collection.roster.girl_a.wechat_unlocked}]}),
            apply(data, action) {
                assert.equal(action.type,'edit');
                assert.deepEqual(action.patch.friends,['girl_hidden','girl_a']);
                data.player.cash = 999; // 无关变动必须被丢弃
                data.collection.roster.girl_a.wechat_unlocked = true;
                return data;
            },
        },
        navigator:{locks:{request(name, task) {
            assert.equal(name,'jinhe-phone:' + scope.key);
            queue = queue.then(async () => {
                assert.ok(!f.locked);
                f.locked = true;
                try { f.waiting?.(); return await task(); } finally { f.locked = false; }
            });
            return queue;
        }}},
    };
    // 实际运行仓库中的 V1.308 适配器，包含头像、250 行、好友、排序与 2000 行截断规则。
    const find = (data,name) => data.conversations.find(chat => chat.title === name);
    const social = {R:find,lu:find,P1:(data,name)=>data.friends.includes(name),
        H$:(data,name)=>data.friends.push(name),GU(){}};
    let version = 0;
    vm.runInNewContext(read('sese-phone-1308.js'), {
        v:{NP:()=>host}, n:()=>social, k:{state:'ready',storageId:'store'}, T:()=>f.data,
        z:()=>version, L:fn=>{fn(f.data);version++;}, D:null, B:async()=>true,
    });
    const real = host.__jinheSeseAdapter164;
    host.__jinheSeseAdapter164 = {
        ...real, readPage(...args) {
            f.reads.push(args.slice(2));
            return real.readPage(...args);
        },
        async append(scope, updates) {
            assert.equal(f.locked,true);
            f.pages.push(copy(updates[0]));
            f.events.push('append');
            if (f.refuse === f.pages.length) return false;
            return real.append(scope,updates);
        },
    };
    const journal = {
        async load(key,chain) {
            assert.ok(f.locked);
            assert.equal(key,scope.key);
            assert.deepEqual(chain,rules.sources(ctx.chat));
            f.onLoad?.();
            return {pending:f.pending,state:copy(f.state)};
        },
        async save(key,source,state) {
            assert.ok(f.locked);
            assert.equal(key,scope.key);
            assert.equal(source,rules.sources(ctx.chat).at(-1));
            f.events.push('save');
            f.state = copy(state);
        },
    };
    const load = async path => {
        assert.equal(path,'adapters/services/county_write_guard');
        return {saveAndCheck:async (_ctx,noop,verify) => {
            assert.equal(await noop(), true);
            f.onDisk?.();
            return verify({},f.disk);
        }};
    };
    f.sync = createSync(host,{logs:createLogStore(db),loadData:async()=>({rules,journal}),load,busy:()=>f.generation});
    return Object.assign(f,{host,cc,chat:f.data.conversations[0],load,loadData:async()=>({rules,journal})});
}

test('双向私聊、时间戳、原生字段与 Web Lock 串行，重复运行和单侧删除不回流', async () => {
    const f = fixture();
    f.state.threads.girl_a = [line(1),{...line(2),sender:'girl_a',at:80},
        {...line(3),recalled:true},{...line(4),text:'  '},{...line(5),sender:'girl_b'},
        {...line(6),text:'隐藏'},{...line(7),id:'jinhe_sese_old'}];
    f.state.threads.group_a = [line(8)];
    f.chat.messages = [incoming(1), {...incoming(2),type:'voice',storyTime:'第2天 00:30',from:'me'},
        {...incoming(3),content:' '},{...incoming(4),from:'别人'},{...incoming(5),content:'隐藏'},
        {...incoming(6),id:'jinhe_nine_old'}];
    f.data.conversations.push({kind:'group', title:'阿青',messages:[incoming(9)]});
    const start = Date.now();
    assert.deepEqual(await Promise.all([f.sync(),f.sync()]),[true,false]);
    assert.deepEqual(f.events,['save','append']);
    const [first,second] = f.pages[0].messages;
    assert.equal(first.id,'jinhe_nine_msg_1');
    assert.equal(first.storyTime,'第1天 20:30');
    assert.equal(first.from,'me');
    assert.equal(second.from,'阿青');
    assert.ok(first.ts >= start && first.ts < second.ts && Number.isFinite(second.ts));
    const imported = f.state.threads.girl_a.filter(m => m.id.startsWith('jinhe_sese_m'));
    assert.deepEqual(imported,[
        {id:'jinhe_sese_m1',text:'外部1',sender:'girl_a',at:0,read:true,source:rules.sources(f.ctx.chat).at(-1)},
        {id:'jinhe_sese_m2',text:'外部2',sender:'me',at:1470,read:true,source:rules.sources(f.ctx.chat).at(-1)},
    ]);
    assert.deepEqual(f.state.tasks,blankPhone().tasks);
    assert.deepEqual(f.state.notes,blankPhone().notes);
    f.chat.messages = f.chat.messages.filter(m=>!m.id.startsWith('jinhe_nine_'));
    f.state.threads.girl_a = f.state.threads.girl_a.filter(m=>!m.id.startsWith('jinhe_sese_'));
    assert.equal(await f.sync(),false);
    assert.deepEqual(f.events,['save','append']);
    f.data.friends = [];
    assert.equal(await f.sync(),false);
    assert.deepEqual(f.data.friends,[]);
});

test('先读完含空页的源历史再写入，250 条分批，失败页同一 ts 重试', async () => {
    const f = fixture();
    f.state.threads.girl_a = Array.from({length:501},(_,i)=>line(i));
    f.chat.messages = Array.from({length:2000},(_,i)=>i<250 ? {type:'image'} : incoming(i));
    f.refuse = 2;
    await f.sync();
    assert.deepEqual(f.reads,Array.from({length:8},(_,i)=>[i*250,250]));
    assert.deepEqual(f.events,['save','append','append']);
    assert.equal(f.state.threads.girl_a.length,501+1750);
    assert.equal(f.log().cursors['nine:girl_a'],undefined);
    assert.equal(f.log().times.length,501);
    const ts = f.pages[1].messages[0].ts;
    assert.ok(await f.sync());
    assert.deepEqual(f.pages.map(page=>page.messages.length),[250,250,250,1]);
    assert.equal(f.pages[2].messages[0].ts,ts);
    assert.equal(f.log().cursors['nine:girl_a'],'msg_500');
    assert.equal(f.chat.messages.length,2000);
    assert.equal(f.state.threads.girl_a.length,2251);
    assert.equal(await f.sync(),false);
});

test('小手机删友不再添加，九号机删友不解锁，已知人物只解锁微信且须先保存再导入', async () => {
    const a = fixture();
    a.data.friends = [];
    await a.sync();
    assert.equal(a.pages[0].addFriend,true);
    assert.deepEqual(a.pages[0].messages,[]);
    assert.deepEqual(a.data.friends,['阿青']);
    a.data.friends = [];
    await a.sync();
    assert.equal(a.pages.length,1);
    const f = fixture();
    f.raw.collection.roster.girl_a.wechat_unlocked = false;
    f.disk = copy(f.ctx.chat);
    f.chat.messages = [incoming(1)];
    assert.ok(await f.sync());
    assert.equal(f.saves,1);
    const saved = f.disk[1].variables[0].stat_data;
    assert.equal(saved.player.cash,12);
    assert.equal(saved.collection.roster.girl_hidden.wechat_unlocked,true);
    assert.equal(saved.collection.roster.girl_a.wechat_unlocked,true);
    await f.sync();
    assert.equal(f.state.threads.girl_a.length,1);
    f.ctx.chat[1].variables[0].stat_data.collection.roster.girl_a.wechat_unlocked = false;
    f.disk = copy(f.ctx.chat);
    await f.sync();
    assert.equal(f.saves,1);
});

for (const [name, mutate] of Object.entries({
    '缺少官方': f=>delete f.host.JinheUniverse,
    '没有适配器': f=>delete f.host.__jinheSeseAdapter164,
    '非县城': f=>f.host.JinheUniverse.phone.countyScope=()=>null,
    '旧卡': f=>f.scope.stage=1,
    '无锁': f=>delete f.host.navigator.locks,
    '错误头像': f=>f.ctx.characters[0].avatar='其他卡.png',
    '群聊': f=>f.ctx.groupId='group',
    '隐藏': f=>f.cast.hidden.push('girl_a'),
    '付款未决': f=>f.pending={id:'pay'},
    '排锁时换档': f=>f.waiting=()=>f.scope.stamp='second',
    '祖先编辑': f=>f.onLoad=()=>f.ctx.chat[0].mes+='!',
    '切换回答': f=>f.onLoad=()=>f.ctx.chat[1].swipe_id=1,
    '新增有效楼层': f=>f.onLoad=()=>f.ctx.chat.push(copy(f.ctx.chat[1])),
    '生成中': f=>f.onLoad=()=>f.generation=true,
    '页面隐藏': f=>f.onLoad=()=>f.host.document.hidden=true,
    '分析中': f=>f.onLoad=()=>f.analysis=true,
    '米米换存档': f=>f.onLoad=()=>f.ctx.chatMetadata.unifiedStatusbar.storageId='alt',
    '变量漂移': f=>f.onLoad=()=>f.raw.player.cash++,
})) test(name + ' 时停止写入', async () => {
    const f = fixture();
    f.chat.messages = [incoming(1)];
    f.state.threads.girl_a.push(line(1));
    mutate(f);
    assert.equal(await f.sync(),false);
    assert.deepEqual(f.events,[]);
    assert.equal(f.log(),undefined);
});

for (const [name, mutate] of Object.entries({
    '缺少 saveChat': f=>delete f.ctx.saveChat,
    '缺少分析状态': f=>delete f.host.Mvu,
    '已删友': f=>f.raw.player.phone_book={contacts:{girl_a:{}}},
    '保存前开始分析': f=>f.onDisk=()=>f.analysis=true,
    '保存前换档': f=>f.onDisk=()=>f.scope.stamp='other',
    '保存前切回答': f=>f.onDisk=()=>f.ctx.chat[1].swipe_id=1,
    '服务器仍是旧版': f=>f.disk[1].mes='old',
    '保存失败': f=>f.ctx.saveChat=async()=>false,
    '无落盘': f=>f.ctx.saveChat=async()=>true,
    '保存时生成': f=>f.ctx.saveChat=async()=>{f.generation=true;return true;},
    '保存时切楼': f=>f.ctx.saveChat=async()=>{f.ctx.chat.pop();return true;},
    '保存时换档': f=>f.ctx.saveChat=async()=>{f.scope.stamp='other';return true;},
    '保存时开始分析': f=>f.ctx.saveChat=async()=>{f.analysis=true;return true;},
})) test('反向解锁防护 / ' + name,async () => {
    const f = fixture();
    f.raw.collection.roster.girl_a.wechat_unlocked = false;
    f.disk = copy(f.ctx.chat);
    f.chat.messages = [incoming(1)];
    mutate(f);
    assert.equal(await f.sync(),false);
    assert.equal(f.saves,0);
    assert.equal(f.log(),undefined);
    assert.deepEqual(f.events,[]);
});

test('内存已解锁但服务器没有落盘时，下一轮仍不导入，重新确认后才继续', async () => {
    const f = fixture();
    f.raw.collection.roster.girl_a.wechat_unlocked = false;
    f.disk = copy(f.ctx.chat);
    f.chat.messages = [incoming(1)];
    f.ctx.saveChat = async () => false;
    assert.equal(await f.sync(),false);
    assert.equal(await f.sync(),false);
    assert.equal(f.log(),undefined);
    assert.deepEqual(f.events,[]);
    f.disk = copy(f.ctx.chat);
    assert.ok(await f.sync());
    assert.deepEqual(f.events,['save']);
});

test('读盘期间米米取消好友、身份重名或发送人不可见均不解锁', async () => {
    const f = fixture();
    f.raw.collection.roster.girl_a.wechat_unlocked = false;
    f.disk = copy(f.ctx.chat);
    f.onDisk = () => { f.host.__jinheSeseAdapter164.revision = () => 1; f.data.friends = []; };
    assert.equal(await f.sync(),false);
    assert.equal(f.saves,0);
    const a = fixture();
    a.chat.messages = [incoming(1)];
    a.data.conversations.push({...a.chat});
    assert.equal(await a.sync(),false);
    assert.deepEqual(a.events,[]);
});

test('双存档、同卡分支分别保存游标、时间映射和日志，重复 storageId 拒绝跨分支读取', async () => {
    const db = memoryDB();
    const logs = createLogStore(db);
    const keys = [['main','one'],['main','two'],['branch','three']];
    for (const [scope,id] of keys) {
        assert.deepEqual(await logs.load(scope,id,()=>true),{});
        await logs.save(scope,id,{done:[scope],cursors:{a:id},times:[[scope,id]]});
        assert.ok(db.data.has(JSON.stringify(scope+'::'+id)));
    }
    for (const [scope,id] of keys) {
        assert.deepEqual(await logs.load(scope,id,()=>true),{done:[scope],cursors:{a:id},times:[[scope,id]]});
    }
    assert.equal(await logs.load('branch','one',()=>true),null);
});

function browser(setup = () => {}) {
    const nodes = [], listeners = {}, observers = [], notices = [], opened = [], drawers = [], styles = [];
    const classes = new Set();
    function element(tag = 'div') {
        const node = {
            tag, children: [], hidden:false,
            appendChild(item) { this.children.push(item); nodes.push(item); },
            querySelector(sel) { return this.children.find(child => '#' + child.id === sel || child.tag === sel); },
            addEventListener(key,fn) { this[key] = fn; },
        };
        return node;
    }
    const doc = {
        body:Object.assign(element(),{classList:{contains:k=>classes.has(k), add:k=>classes.add(k), remove:k=>classes.delete(k)}}),
        createElement:element,getElementById:id=>nodes.find(n=>n.id===id),
        querySelector:sel=>sel==='#jinhe-companion-panel .jh-comp-actions' ? b.actions : null,
        querySelectorAll:sel=>nodes.filter(n=>'#'+n.id===sel),
        addEventListener:(key,fn)=>listeners[key]=fn,
    };
    const menu = Object.assign(element(),{id:'extensionsMenu'});
    doc.body.appendChild(menu);
    const b = {doc,nodes,classes,menu,notices,opened,drawers,styles,listeners,instances:0,refreshes:0,
        scope:{stamp:'s',key:'k',stage:2}, notify:()=>observers.forEach(cb=>cb([{type:'childList',addedNodes:[{nodeType:1,matches:()=>true}]}]))};
    const host = {
        document:doc, toastr:{info:text=>notices.push(text)},
        JinheUniverse:{phone:{countyScope:()=>b.scope},openDrawer:tab=>drawers.push(tab)},
        MutationObserver:class { constructor(fn){observers.push(fn);} observe(){} },
    };
    function overlay() {
        const root = Object.assign(element(),{id:'jinhe-phone-shell'});
        root.appendChild(Object.assign(element(),{id:'jinhe-phone-frame'}));
        doc.body.appendChild(root);
        return root;
    }
    async function load(path) {
        if (b.fail) throw Error('旧路径');
        if (path==='core/style_loader') return {ensureStyleSheets:keys=>styles.push(keys)};
        assert.equal(path,'ui/phone_shell');
        return {createPhoneShell(options) {
            b.instances++;
            b.options = options;
            let root;
            return {
                async show(opts) {
                    if (b.wait) await b.wait;
                    root ||= overlay();
                    root.hidden = false;
                    b.maxNative = doc.querySelectorAll('#jinhe-phone-shell').length;
                    opened.push(opts);
                    options.onLayerOpen();
                    return {opened:'jinhe_os'};
                },
                isOpen:()=>!!root && !root.hidden, hide:()=>{root.hidden=true;},
                refresh:()=>b.refreshes++,
            };
        }};
    }
    const saved = new Map();
    host.localStorage = {getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)};
    setup(host, saved);
    const stamina = createStaminaLock(host);
    const ui = installShortcuts(host,load,stamina);
    return Object.assign(b,{host,ui,overlay,element,stamina,saved});
}

test('伴侣栏迟到与魔法棒重复挂载、单实例直达调卡和地图回退',async () => {
    const b = browser();
    b.actions = b.element();
    b.notify();
    b.notify();
    assert.deepEqual(b.actions.children.map(n=>n.textContent),['📱 随身机','🎛️ 调卡变量','♾️ 腰力:开','🔌 状态栏API:开']);
    assert.deepEqual(b.menu.children.map(n=>n.querySelector('span').textContent),['金河随身机（直达）','金河调卡变量（修改器）','金河无限腰力：开','🔌 状态栏API:开']);
    await Promise.all([b.actions.children[1].click(), b.menu.children[0].click()]);
    assert.deepEqual(b.opened,[{appId:'app_var_console',forceJinheOs:true}]);
    assert.deepEqual(b.styles[0],['immersive','phone','drawer_domains','overlays']);
    await b.menu.children[0].click();
    assert.equal(b.instances,1);
    assert.equal(b.doc.getElementById('jinhe-phone-shell'),undefined);
    await b.ui.refresh();
    assert.equal(b.refreshes,1);
    b.options.onOpenSidePane('atlas');
    assert.deepEqual(b.drawers,['atlas']);
    assert.ok(b.doc.getElementById('jinhe-toolkit-standalone').hidden);
    await b.ui.refresh();
    assert.equal(b.refreshes,1);
});

test('沉浸舞台留下的隐藏 DOM 不重名，进入沉浸和 Esc 均立即关闭独立机',async () => {
    const b = browser();
    const native = b.overlay();
    await b.ui.open();
    assert.equal(b.instances,0);
    native.hidden = true;
    await b.ui.open();
    assert.equal(b.maxNative,1);
    assert.equal(b.doc.getElementById('jinhe-phone-shell'),native);
    assert.equal(b.doc.querySelectorAll('#jinhe-phone-frame').length,1);
    const own = b.doc.getElementById('jinhe-toolkit-standalone');
    assert.ok(!own.hidden);
    b.classes.add('jh-immersive-active');
    b.notify();
    assert.ok(own.hidden);
    await b.ui.open();
    assert.equal(b.opened.length,1);
    b.classes.clear();
    await b.ui.open();
    b.listeners.keydown({key:'Escape',preventDefault(){},stopPropagation(){}});
    assert.ok(own.hidden && native.hidden);
});

test('加载途中切聊或进入沉浸时，迟到的 show 无法留在前台',async () => {
    for (const immersive of [true,false]) {
        const b = browser();
        let release;
        b.wait = new Promise(resolve=>release=resolve);
        const task = b.ui.open();
        await new Promise(resolve=>setImmediate(resolve));
        if (immersive) { b.classes.add('jh-immersive-active'); b.notify(); }
        else { b.scope.key='next'; b.ui.close(); }
        release();
        await task;
        assert.ok(b.doc.getElementById('jinhe-toolkit-standalone').hidden);
    }
});

test('非县城提示，模块加载失败可重试',async () => {
    const b = browser();
    b.scope = null;
    await b.menu.children[1].click();
    assert.match(b.notices[0],/金河县/);
    b.scope = {key:'k2',stamp:'s2',stage:2};
    b.fail = true;
    await b.ui.open();
    assert.match(b.notices[1],/加载失败/);
    assert.equal(b.instances,0);
    b.fail = false;
    await b.ui.open();
    assert.equal(b.instances,1);
});

test('酒馆事件在生成中暂停、恢复可见时补发，切聊关闭、发消息和同步成功后刷新',async () => {
    const b = browser();
    const keys = ['CHAT_CHANGED','GENERATION_STARTED','GENERATION_ENDED','GENERATION_STOPPED','MESSAGE_SENT'];
    b.host.SillyTavern = {getContext:()=>({
        event_types:Object.fromEntries(keys.map(key=>[key,key])),
        eventSource:{on:(key,fn)=>b.listeners[key]=fn},
    })};
    b.host.setInterval = fn=>b.tick=fn;
    let runs = 0;
    const flush = () => new Promise(resolve=>setImmediate(resolve));
    start(b.host,(_,opts)=>async()=>{assert.ok(!opts.busy());runs++;return true;},()=>b.ui);
    await flush();
    await b.ui.open();
    b.listeners.GENERATION_STARTED();
    b.tick();
    assert.equal(runs,1);
    b.listeners.GENERATION_STOPPED();
    await flush();
    assert.equal(runs,2);
    b.listeners.GENERATION_STARTED();
    b.doc.hidden = true;
    b.listeners.GENERATION_ENDED();
    b.tick();
    assert.equal(runs,2);
    b.doc.hidden = false;
    b.listeners.visibilitychange();
    await flush();
    assert.equal(runs,3);
    const before = b.refreshes;
    b.listeners.MESSAGE_SENT();
    await flush();
    assert.equal(b.refreshes,before+2);
    b.listeners.CHAT_CHANGED();
    assert.ok(b.doc.getElementById('jinhe-toolkit-standalone').hidden);
});

test('官方模块按兄弟目录解析，保留反向代理前缀', () => {
    for (const prefix of ['', '/proxy/tavern']) {
        const root = 'https://example.test' + prefix + '/scripts/extensions/third-party/';
        const url = officialUrl('core/style_loader',root+'jinhe-universe-toolkit/official.js?v=1');
        assert.equal(url,root+'jinhe-universe/core/style_loader.js');
    }
});

test('魔法棒原生 div 样式，Enter / 空格 / 点击联动开关、提示词与持久化状态', () => {
    const b = browser();
    b.actions = b.element();
    b.notify();
    const prompts = [];
    b.host.SillyTavern = {getContext:()=>({setExtensionPrompt:(...args)=>prompts.push(args)})};
    for (const item of b.menu.children) {
        assert.equal(item.tag,'div');
        assert.equal(item.className,'list-group-item flex-container flexGap5 interactable');
        assert.equal(item.tabIndex,0);
        assert.deepEqual(item.children.map(n=>n.tag),['i','span']);
        assert.match(item.children[0].className,/^fa-solid fa-/);
        assert.match(item.id,/^jinhe-toolkit-/);
    }
    const button = b.actions.children[2], menu = b.menu.children[2];
    assert.equal(button.tag,'button');
    assert.equal(button.className,'jh-btn jh-btn-xs');
    const check = enabled => {
        const text = enabled ? '开' : '关';
        assert.equal(menu.querySelector('span').textContent,'金河无限腰力：'+text);
        assert.equal(button.textContent,'♾️ 腰力:'+text);
        assert.equal(b.saved.get('jinhe_toolkit_infinite_stamina_v1'), enabled?'1':'0');
        assert.equal(createStaminaLock(b.host).enabled,enabled);
        assert.equal(!!prompts.at(-1)[1],enabled);
    };
    assert.equal(b.stamina.enabled,true);
    let prevented = 0;
    for (const key of ['Enter','Escape',' ']) {
        menu.keydown({key,preventDefault(){prevented++;},stopPropagation(){}});
        check(key===' ');
    }
    assert.equal(prevented,2);
    menu.click();
    check(false);
    button.click();
    check(true);
    assert.equal(b.notices.length,4);
});

test('地图缺少 openDrawer 时触发大中枢按钮，无入口再提示', async () => {
    for (const id of ['jinhe-os-menu-item','jinhe-universe-os-menu-btn',null]) {
        const b = browser();
        delete b.host.JinheUniverse.openDrawer;
        let clicks = 0;
        if (id) b.doc.body.appendChild({id,click:()=>clicks++});
        await b.ui.open();
        b.options.onOpenSidePane('atlas');
        assert.equal(clicks,id ? 1 : 0);
        assert.equal(b.notices.length,id ? 0 : 1);
    }
});

function staminaFixture(value = 42) {
    const f = fixture();
    f.raw.player.stamina = value;
    f.disk = copy(f.ctx.chat);
    f.time = 0;
    f.options = {busy:()=>f.generation,loadData:f.loadData,load:f.load,now:()=>f.time};
    f.stamina = createStaminaLock(f.host,f.options);
    return f;
}

test('腰力独立于米米，当前楼层带版本补满合法整数 100，保存前后均复核',async () => {
    const f = staminaFixture('3');
    delete f.host.__jinheSeseAdapter164;
    delete f.ctx.chatMetadata;
    let checks = 0;
    f.onDisk = () => { assert.ok(f.locked); checks++; };
    f.cc.freshPhone.snapshot = async () => {
        assert.ok(!f.locked);
        return {ok:true,data:{social:false}};
    };
    assert.equal(await f.stamina.refill(),true);
    assert.equal(checks,2);
    assert.deepEqual(f.disk[1].variables[0].stat_data.player,{cash:12,stamina:100});
    assert.equal(await f.stamina.refill(),false);
    assert.equal(f.saves,1);
});

for (const [name, mutate] of Object.entries({
    '关': f=>f.stamina.toggle(),
    '非县城': f=>f.host.JinheUniverse.phone.countyScope=()=>null,
    '无效 key': f=>f.scope.key=' ',
    '群聊': f=>f.ctx.groupId='group',
    '已满': f=>f.raw.player.stamina=100,
    '超限': f=>f.raw.player.stamina=101,
    '非有限值': f=>f.raw.player.stamina=-Infinity,
    '缺失': f=>delete f.raw.player.stamina,
    '无 Web Lock': f=>delete f.host.navigator.locks,
    '无写入接口': f=>delete f.cc.patchMvuVariables,
    '用户楼层': f=>f.ctx.chat[1].is_user=true,
    '最新楼层尚无变量': f=>f.ctx.chat.push({mes:'new'}),
    '快照 pending': f=>f.cc.freshPhone.snapshot=async()=>({ok:true,data:{pending:'pay'}}),
    '等锁时出现 pending': f=>f.waiting=()=>f.pending={id:'pay'},
    '生成中': f=>f.generation=true,
    '分析中': f=>f.analysis=true,
    '锁内开始分析': f=>f.onLoad=()=>f.analysis=true,
    '锁内改祖先': f=>f.onLoad=()=>f.ctx.chat[0].mes='edited',
    '保存前切分支': f=>f.onDisk=()=>f.scope.stamp='other',
    '保存前换回答': f=>f.onDisk=()=>f.ctx.chat[1].swipe_id=1,
    '保存前切群聊': f=>f.onDisk=()=>f.ctx.groupId='g',
    '保存前切换开关': f=>f.onDisk=()=>f.stamina.toggle(),
    '保存前开始生成': f=>f.onDisk=()=>f.generation=true,
    '保存前版本漂移': f=>f.onDisk=()=>f.revision++,
    '保存前隐藏': f=>f.onDisk=()=>f.host.document.hidden=true,
    '盘上版本落后': f=>f.disk[1].variables[0].stat_data.player.stamina=15,
})) test('腰力锁停止写入 / '+name,async () => {
    const f = staminaFixture();
    mutate(f);
    assert.equal(await f.stamina.refill(),false);
    assert.equal(f.saves,0);
});

test('腰力保存失败后不重复刷盘，退避过期或 revision 变化允许重试',async () => {
    const f = staminaFixture();
    let attempts = 0;
    const patch = f.cc.patchMvuVariables;
    f.cc.patchMvuVariables = async () => { attempts++; return {ok:false}; };
    for (f.time=0; f.time<60000; f.time+=3000) assert.equal(await f.stamina.refill(),false);
    assert.equal(attempts,1);
    assert.equal(await f.stamina.refill(),false);
    assert.equal(attempts,2);
    f.cc.patchMvuVariables = patch;
    f.revision++;
    assert.equal(await f.stamina.refill(),true);
    assert.equal(f.saves,1);
});

test('读盘时被生成打断，恢复后可马上重新核验补满',async () => {
    const f = staminaFixture();
    f.onDisk = () => { f.generation = true; };
    assert.equal(await f.stamina.refill(),false);
    f.generation = false;
    delete f.onDisk;
    assert.equal(await f.stamina.refill(),true);
    assert.equal(f.saves,1);
});

test('写盘未确认时不报告补满成功',async () => {
    const f = staminaFixture();
    f.ctx.saveChat = async () => true;
    assert.equal(await f.stamina.refill(),false);
    assert.equal(f.disk[1].variables[0].stat_data.player.stamina,42);
});

test('宿主事件立即清空跨卡和群聊提示词，串行补满、刷新和手机同步，点击即生效',async () => {
    const f = staminaFixture();
    const events = {}, prompts = [], steps = [];
    const flush = () => new Promise(resolve=>setImmediate(resolve));
    f.ctx.extension_prompt_types = {IN_PROMPT:0};
    f.ctx.setExtensionPrompt = (...args)=>prompts.push(args);
    f.ctx.eventSource = {on:(name,fn)=>events[name]=fn};
    f.ctx.event_types = {GENERATION_STARTED:'start',GENERATION_ENDED:'end',CHAT_CHANGED:'chat'};
    f.host.document.addEventListener = () => {};
    f.host.setInterval = fn=>f.tick=fn;
    let stamina;
    start(f.host,()=>async()=>{steps.push('sync');assert.ok(!f.locked);},()=>({
        mount(){},close(){},refresh(){steps.push('refresh');},
    }),(host,options)=>stamina=createStaminaLock(host,{...f.options,...options}));
    await flush();
    assert.deepEqual(steps,['refresh','sync']);
    assert.equal(f.saves,1);
    assert.equal(prompts[0][0],'jinhe_toolkit_infinite_stamina');
    assert.match(prompts[0][1],/100.*player\.stamina.*永不疲惫/);
    assert.deepEqual(prompts[0].slice(2),[0,0,false]);
    const scope = f.host.JinheUniverse.phone.countyScope;
    f.host.JinheUniverse.phone.countyScope = ()=>null;
    events.chat();
    assert.equal(prompts.at(-1)[1],'');
    f.host.JinheUniverse.phone.countyScope = scope;
    events.chat();
    assert.ok(prompts.at(-1)[1]);
    f.ctx.groupId = 'group';
    events.chat();
    assert.equal(prompts.at(-1)[1],'');
    delete f.ctx.groupId;
    await flush();
    stamina.toggle();
    f.raw.player.stamina = 0;
    f.disk = copy(f.ctx.chat);
    await flush();
    assert.equal(f.saves,1);
    stamina.toggle();
    await flush();
    assert.equal(f.saves,2);
    assert.equal(f.raw.player.stamina,100);
});

test('路由合并后的空槽借用，手填副手、检索、重排不变，关闭还原入口和缓存上下文行为',async()=>{
    const f = proxyFixture();
    const config = Object.freeze({slots:{diaryClerk:{enabled:false,baseUrl:'',model:''}}});
    for (const slot of ['diaryClerk','chiefEditor']) {
        const result = await f.complete(slot,config);
        assert.equal(result.ok,true);
        assert.equal(result.text,'回复');
        assert.equal(result.modelId,'nano-model');
        assert.deepEqual(f.helper.at(-1).ordered_prompts,rows);
    }
    for (const slot of ['inkSearch','reranker']) assert.equal(f.complete(slot,config),'scribe');
    for (const manual of [{model:'route'},{baseUrl:'https://custom.test'},{useHostMainApi:true},
        {enabled:true,model:'user',baseUrl:'https://manual.test'}]) {
        const cfg = {slots:{diaryClerk:manual}};
        assert.equal(f.complete('diaryClerk',cfg),'scribe');
        assert.equal(f.originalScribe.at(-1)[0],f.assistants);
        assert.equal(f.originalScribe.at(-1)[3],cfg);
    }
    assert.equal((await f.complete('diaryClerk',config,{signal:AbortSignal.abort()})).reason,'ABORTED');
    assert.equal(f.helper.length,2);
    assert.equal(f.saved.size,0);
    const old = f.context();
    f.proxy.toggle();
    assert.equal(f.host.SillyTavern.getContext,f.originalContext);
    assert.equal(f.assistants.runCompletion,f.originalCompletion);
    assert.equal(jinhe(old,'generateRaw',rawPrompt),'native');
    assert.equal(f.raw(),'native');
    assert.equal(f.complete(),'scribe');
    f.proxy.toggle();
    assert.equal((await f.complete()).text,'回复');
});

test('伴侣和魔法棒开关联动、键盘触发、持久化，冻结的宿主入口及迟到的副手',async()=>{
    const f = proxyFixture((g,host)=>{
        Object.freeze(host.SillyTavern);
        delete host.JinheUniverse.assistants;
    });
    f.host.JinheUniverse.assistants = f.assistants;
    f.proxy.bind();
    assert.equal(await f.raw(),'回复');
    assert.equal((await f.complete()).text,'回复');
    const button = f.actions.children[3], menu = f.menu.children[3];
    assert.match(menu.title,/NANO 4\.1F1017/);
    assert.equal(button.title,menu.title);
    let count = 0;
    const check = state=>{
        assert.equal(button.textContent,'🔌 状态栏API:'+state);
        assert.equal(menu.querySelector('span').textContent,button.textContent);
        assert.equal(f.saved.get('jinhe_toolkit_api_proxy_v1'),state==='开'?'1':'0');
    };
    const press = (key,repeat=false)=>menu.keydown({key,repeat,preventDefault(){count++;},stopPropagation(){}});
    press('Enter');
    check('关');
    press(' ',true);
    check('关');
    assert.equal(f.raw(),'native');
    press(' ');
    check('开');
    assert.equal(await f.raw(),'回复');
    button.click();
    check('关');
    assert.equal(count,3);
    assert.equal(f.notices.length,3);
    const disabled = proxyFixture((g,host,saved)=>saved.set('jinhe_toolkit_api_proxy_v1','0'));
    assert.equal(disabled.raw(),'native');
    assert.equal(disabled.complete(),'scribe');
});

test('冻结只读时钟以县城聊天、最新非用户楼层和当前回答为准，不回溯旧变量',async()=>{
    const f = fixture();
    const key = JSON.stringify(['user','jinhe.modern.county','session','main']);
    f.scope.key = key;
    f.raw.scene = {day:6,time_slot:'周五 21:40',date:'2026-12-25'};
    f.ctx.chat.push({is_user:true,mes:'继续'});
    installSceneClock(f.host,async()=>rules);
    const api = f.host.__jinheToolkitApi;
    assert.ok(Object.isFrozen(api));
    assert.throws(()=>{api.getConfirmedSceneClock=()=>null;},TypeError);
    assert.equal(api.getConfirmedSceneClock(),null);
    await Promise.resolve();
    const clock = api.getConfirmedSceneClock();
    assert.ok(Object.isFrozen(clock));
    assert.deepEqual(clock,{cardId:'jinhe.modern.county',chatKey:'session',floorIndex:1,swipeId:0,
        source:rules.sources(f.ctx.chat.slice(0,2)).at(-1),day:6,timeSlot:'周五 21:40',date:'2026-12-25'});
    f.analysis = true;
    assert.equal(api.getConfirmedSceneClock(),null);
    f.analysis = false;
    f.ctx.groupId = 'group';
    assert.equal(api.getConfirmedSceneClock(),null);
    delete f.ctx.groupId;
    f.scope.key = JSON.stringify(['user','other','session','main']);
    assert.equal(api.getConfirmedSceneClock(),null);
    f.scope.key = key;
    f.ctx.chat.push({mes:'新回复',swipe_id:1,variables:[{stat_data:f.raw}]});
    assert.equal(api.getConfirmedSceneClock(),null);
    const scene = {day:7,time:'清晨'};
    f.ctx.chat.at(-1).variables.push({stat_data:{scene}});
    assert.equal(api.getConfirmedSceneClock().swipeId,1);
    assert.equal(api.getConfirmedSceneClock().timeSlot,'清晨');
    scene.day = -1;
    assert.equal(api.getConfirmedSceneClock(),null);
    scene.day = 7;
    scene.date = '2026-02-30';
    assert.equal(api.getConfirmedSceneClock(),null);
    f.host.Mvu.isDuringExtraAnalysis = ()=>{throw Error();};
    assert.equal(api.getConfirmedSceneClock(),null);
    assert.equal(f.saves,0);
});

// 用独立脚本文件名产生真实调用栈，门控测试不替换 Error.stack。
const scriptCall = path => vm.runInThisContext('((obj, method, ...args) => obj[method](...args))',
    {filename:'https://st.test/scripts/extensions/third-party/' + path});
const jinhe = scriptCall('jinhe-universe/adapters/jinhe_bridge.js?v=7');
const rawPrompt = {systemPrompt:'系统', prompt:'用户', responseLength:380, quietToLoud:false, trimNames:false};
const rows = [{role:'system',content:'系统'}, {role:'user',content:'用户'}];
const secret = 'fake-key-never-display';
const hash = text => createHash('sha256').update(text).digest('hex');
function envelope(value) {
    const payload = {schema:3, kind:'global-preferences', scopeId:'global:preferences', revision:7, updatedAt:1234, value};
    const sort = obj => Array.isArray(obj) ? obj.map(sort) : obj && typeof obj === 'object'
        ? Object.fromEntries(Object.keys(obj).sort().map(k=>[k,sort(obj[k])])) : obj;
    return {...payload, checksum:hash(JSON.stringify(sort(payload)))};
}

function proxyFixture(setup = () => {}) {
    const f = {
        cfg:{apiMode:'custom',activeApiPresetId:'nano',customApiPresets:[
            {id:'second',name:'备用',url:'https://other.test/v1',model:'backup',temperature:0,topP:0.8,
                topK:20,maxTokens:2000,presencePenalty:'same_as_preset',frequencyPenalty:-0.3},
            {id:'nano',name:'NANO 4.1F1017',url:'https://nano.test/v1/chat/completions/',model:'nano-model',
                key:'ignored',topP:0,temperature:null},
        ]},
        secrets:{customApiPresetKeys:{nano:secret,second:secret+'-2'}},
        reads:[], posts:[], native:[], helper:[], warnings:[], originalScribe:[], events:new EventTarget(),
        change(){ f.events.dispatchEvent(new Event('ub-statusbar-config-changed')); },
    };
    const proto = {someMethod(){return this.marker;}};
    const settings = {__userscripts:{unified_statusbar__settings_v1:{secrets:f.secrets}}};
    function generateRaw(...args) { f.native.push([this,...args]); return 'native'; }
    const assistants = {
        runCompletion(...args) { f.originalScribe.push([this,...args]); return 'scribe'; },
    };
    const st = {getContext(marker){
        const ctx = Object.assign(Object.create(proto), {marker, extensionSettings:settings, generateRaw, generateQuietPrompt:generateRaw});
        return f.frozen ? Object.freeze(ctx) : ctx;
    }};
    const originalContext = st.getContext, originalCompletion = assistants.runCompletion;
    const b = browser((host,saved)=>{
        host.SillyTavern = st;
        host.JinheUniverse.assistants = assistants;
        host.toastr.warning = msg=>f.warnings.push(msg);
        host.parent = host.top = f.events;
        host.fetch = async (url,options)=>{
            if (options.method === 'GET') {
                f.reads.push([url,options]);
                return f.read ? f.read() : {ok:true,json:async()=>envelope(f.cfg)};
            }
            f.posts.push([url,options]);
            return f.post ? f.post(options) : {ok:true,json:async()=>({choices:[{message:{content:'<think>分析</think> 正文'}}]})};
        };
        host.TavernHelper = {generateRaw(req){
            f.helper.push(req);
            return f.answer ? f.answer(req) : '<think>不展示</think> 回复';
        }};
        setup(f,host,saved);
    });
    const proxy = installApiProxy(b.host);
    b.actions = b.element();
    b.notify();
    const context = (...args)=>b.host.SillyTavern.getContext(...args);
    return Object.assign(f,b,{proxy,context,originalContext,originalCompletion,assistants,
        raw:(params=rawPrompt)=>jinhe(context(),'generateRaw',params),
        complete:(slot='diaryClerk',config={},opts={})=>jinhe(assistants,'runCompletion',slot,rows,config,opts)});
}

test('状态栏只读文件与密钥影子、当前预设、六项 unset、真实栈和新上下文幂等',async()=>{
    const f = proxyFixture();
    const saved = JSON.stringify([f.cfg,f.secrets]);
    const st = f.host.SillyTavern, wrapper = st.getContext;
    const ctx = f.context(17);
    assert.equal(ctx.someMethod(),17);
    assert.equal(installApiProxy(f.host),f.proxy);
    f.proxy.bind();
    assert.equal(st.getContext,wrapper);
    assert.notEqual(f.context(),ctx);
    assert.equal(f.context().generateRaw,ctx.generateRaw);
    f.frozen = true;
    assert.equal(f.context(33).someMethod(),33);
    assert.equal(await f.raw(),'回复');
    assert.equal(f.reads.length,1);
    const [url,options] = f.reads[0];
    assert.equal(url.split('?')[0],'/user/files/usb_global_preferences_'+hash('global:preferences').slice(0,24)+'.json');
    assert.equal(options.method,'GET');
    assert.equal(options.cache,'no-store');
    assert.equal(f.helper.length,1);
    const request = f.helper[0];
    assert.deepEqual(request.ordered_prompts,rows);
    assert.deepEqual([request.should_stream,request.should_silence,request.max_chat_history],[false,true,0]);
    assert.deepEqual(request.custom_api,{apiurl:'https://nano.test/v1/chat/completions/',model:'nano-model',key:secret,
        temperature:'unset',max_tokens:'unset',top_k:'unset',top_p:'unset',frequency_penalty:'unset',presence_penalty:'unset'});
    assert.equal(JSON.stringify([f.cfg,f.secrets]),saved);
    assert.equal(f.saved.size+f.posts.length+f.native.length,0);
    f.secrets.customApiPresetKeys.nano = 'rotated';
    assert.equal(await jinhe(ctx,'generateRaw',rawPrompt),'回复');
    assert.equal(f.helper.at(-1).custom_api.key,'rotated');
});

test('状态栏配置事件重读，tavern 和 per-feature 不覆盖，固定预设跨刷新生效、数值合法性',async()=>{
    const f = proxyFixture();
    assert.equal(await f.raw(),'回复');
    f.cfg.apiMode = 'tavern';
    f.change();
    assert.equal(await f.raw(),'native');
    assert.equal(await f.complete(),'scribe');
    f.cfg.apiMode = 'per-feature';
    f.change();
    assert.equal(await f.raw(),'native');
    assert.equal(f.reads.length,3);
    f.host.prompt = ()=>'1';
    f.actions.children[3].click({shiftKey:true});
    assert.equal(f.saved.get('jinhe_toolkit_api_preset_v1'),'second');
    assert.equal(await f.raw(),'回复');
    assert.deepEqual(f.helper.at(-1).custom_api,{apiurl:'https://other.test/v1',model:'backup',key:secret+'-2',
        temperature:0,max_tokens:2000,top_k:20,top_p:0.8,frequency_penalty:-0.3,presence_penalty:'same_as_preset'});
    const reloaded = proxyFixture((_,host,saved)=>f.saved.forEach((v,k)=>saved.set(k,v)));
    assert.equal(await reloaded.raw(),'回复');
    assert.equal(reloaded.helper[0].custom_api.model,'backup');
    f.cfg.activeApiPresetId = 'second';
    f.cfg.apiMode = 'custom';
    f.change();
    await f.raw();
    f.host.prompt = ()=>'0';
    f.menu.children[3].click({shiftKey:true});
    assert.match(f.menu.children[3].title,/跟随.*备用/);
    f.cfg.activeApiPresetId = 'nano';
    f.change();
    await f.raw();
    assert.match(f.actions.children[3].title,/NANO 4.1F1017/);
});

test('主聊天、其他插件、工具包、路径伪命中与画图请求同步直通，保留 receiver、参数和原返回值',async()=>{
    const f = proxyFixture();
    const ctx = f.context();
    for (const path of ['script.js','jinhe-universe-toolkit/index.js','redbird/main.js','mimi/ledger.js',
        'SillyTavern-Helper/index.js','my-jinhe-universe/index.js','elsewhere/index.js?via=/jinhe-universe/fake.js',
        'jinhe-universe/core/comfyui.js']) {
        const call = scriptCall(path);
        assert.equal(call(ctx,'generateRaw',rawPrompt,42),'native');
        assert.deepEqual(f.native.at(-1),[ctx,rawPrompt,42]);
        assert.equal(call(f.assistants,'runCompletion','diaryClerk',rows,{}),'scribe');
    }
    const thirdParty = scriptCall('phone/other.js');
    assert.equal(jinhe({nested:thirdParty},'nested',ctx,'generateRaw',rawPrompt),'native');
    for (const options of [{prompt:'/sd city'},{prompt:'ComfyUI workflow'},{prompt:'画图：风景'},
        {prompt:'xx',type:'image'},{prompt:'xx',workflow:{}},{prompt:'xx',provider:'stable-diffusion'},
        {prompt:'xx',image:'data:image/png'}, {prompt:'xx',modalities:['image']}, {prompt:'xx',command:'/sd'},
        {messages:[{role:'user',content:[{type:'image_url'}]}]},{}]) assert.equal(f.raw(options),'native');
    assert.equal(f.complete('diaryClerk',{}, {feature:'portraitDiff'}),'scribe');
    assert.equal(ctx.generateRaw(rawPrompt),'native');
    assert.equal(f.helper.length+f.posts.length,0);
});

test('并发请求不会旁路，助手同步或异步调用宿主不递归，正文保留 JSON',async()=>{
    const f = proxyFixture();
    const gate = Promise.withResolvers();
    f.answer = async()=>{
        f.context().generateRaw('inner');
        await gate.promise;
        f.context().generateRaw('async inner');
        return '<THINK>推理<think>嵌套</think>结束</THINK> {"x":1}<think>截断';
    };
    const both = Promise.all([f.raw(),f.raw()]);
    gate.resolve();
    assert.deepEqual(await both,['{"x":1}','{"x":1}']);
    assert.equal(f.helper.length,2);
    assert.deepEqual(f.native.map(a=>a[1]).sort(),['async inner','async inner','inner','inner']);
});

test('助手异常、空正文和 quiet 兜底均不走主模型，限频且不泄露密钥',async t=>{
    const logs = [];
    for (const key of ['log','error','warn','info','debug']) t.mock.method(console,key,(...args)=>logs.push(args));
    const f = proxyFixture();
    f.answer = ()=>{throw Error(secret);};
    await assert.rejects(f.raw(),/状态栏 API 请求失败/);
    await assert.rejects(f.complete(),/状态栏 API 请求失败/);
    await assert.rejects(jinhe(f.context(),'generateQuietPrompt','系统\n用户',false,true),/状态栏 API/);
    f.answer = ()=>'<think>只有推理</think>';
    await assert.rejects(f.raw());
    f.answer = ()=>secret;
    await assert.rejects(f.raw());
    assert.equal(f.warnings.length,1);
    assert.equal(f.native.length+f.originalScribe.length+f.posts.length,0);
    f.cfg.customApiPresets[1].name = secret;
    f.change();
    await assert.rejects(f.raw());
    assert.doesNotMatch(JSON.stringify([logs,f.warnings,f.notices,[...f.saved],f.nodes.map(n=>[n.title,n.textContent])]),new RegExp(secret));
});

test('无助手时才用 fetch，过滤采样占位符、剥离思考块，HTTP 和超时错误不回主模型',async()=>{
    const f = proxyFixture();
    delete f.host.TavernHelper;
    assert.equal(await f.raw(),'正文');
    const [url,init] = f.posts[0];
    assert.equal(url,'https://nano.test/v1/chat/completions');
    assert.equal(init.headers.Authorization,'Bearer '+secret);
    assert.equal(init.credentials,'omit');
    assert.deepEqual(JSON.parse(init.body),{model:'nano-model',messages:rows,stream:false});
    for (const status of [400,429,500]) {
        f.post = ()=>({ok:false,status});
        await assert.rejects(f.raw(),/状态栏 API/);
    }
    f.post = ()=>({ok:true,json:()=>new Promise(()=>{})});
    await assert.rejects(f.raw({...rawPrompt,timeoutMs:8}),/状态栏 API/);
    assert.equal(f.posts.at(-1)[1].signal.aborted,true);
    assert.equal(f.native.length,0);
});

test('缺密钥、损坏的配置、预设被删均阻断，旧单密钥只服务当前预设，404 放行',async()=>{
    const f = proxyFixture();
    delete f.secrets.customApiPresetKeys.nano;
    await assert.rejects(f.raw());
    assert.equal(f.helper.length+f.native.length,0);
    f.secrets.customApiKey = secret;
    await f.raw();
    assert.equal(f.helper[0].custom_api.key,secret);
    delete f.secrets.customApiPresetKeys.second;
    f.host.prompt = ()=>'1';
    f.proxy.choose();
    await assert.rejects(f.raw());
    f.cfg.customApiPresets.shift();
    f.change();
    await assert.rejects(f.raw());
    assert.equal(f.native.length,0);
    const broken = proxyFixture(g=>{g.read=()=>({ok:true,json:()=>({...envelope(g.cfg),revision:10})});});
    await assert.rejects(broken.raw());
    assert.equal(broken.helper.length+broken.native.length,0);
    const absent = proxyFixture(g=>{g.read=()=>({ok:false,status:404});});
    assert.equal(await absent.raw(),'native');
});

test('纯 JS SHA-256 与 Node crypto 一致，HTTP 非安全上下文无 subtle/CryptoJS 仍可读取状态栏预设', async t => {
    for (const sample of ['', 'global:preferences', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), '金河宇宙·状态栏API测试']) {
        assert.equal(sha256Hex(sample), hash(sample));
    }
    const origCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    const origCryptoJS = Object.getOwnPropertyDescriptor(globalThis, 'CryptoJS');
    t.after(() => {
        if (origCrypto) Object.defineProperty(globalThis, 'crypto', origCrypto);
        else delete globalThis.crypto;
        if (origCryptoJS) Object.defineProperty(globalThis, 'CryptoJS', origCryptoJS);
        else delete globalThis.CryptoJS;
    });
    Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true, writable: true });
    delete globalThis.CryptoJS;
    const f = proxyFixture((g, host) => {
        const origGet = host.SillyTavern.getContext;
        host.SillyTavern.getContext = (...args) => Object.assign(origGet(...args), {
            getRequestHeaders: () => ({ 'X-CSRF-Token': 'csrf-ok' }),
        });
    });
    assert.equal(await f.raw(), '回复');
    assert.deepEqual(f.reads[0][1].headers, { 'X-CSRF-Token': 'csrf-ok' });
});

test('启动瞬间拉取偏好失败后可自动重拉自愈，兼容字符串化密钥影子与清晰脱敏原因提示', async t => {
    const logs = [];
    t.mock.method(console, 'warn', (...args) => logs.push(args));
    let attempts = 0;
    const f = proxyFixture(g => {
        g.read = () => {
            attempts++;
            if (attempts === 1) throw Error('network-blip');
            return { ok: true, json: async () => envelope(g.cfg) };
        };
    });
    // 等待启动期首次失败落地后再触发请求，应自动重拉一次并成功
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(attempts, 1);
    assert.equal(await f.raw(), '回复');
    assert.equal(attempts, 2);

    // 兼容 extensionSettings.__userscripts.unified_statusbar__settings_v1 为 JSON 字符串
    const strHost = proxyFixture((g, host) => {
        const origGet = host.SillyTavern.getContext;
        host.SillyTavern.getContext = (...args) => {
            const ctx = origGet(...args);
            ctx.extensionSettings.__userscripts.unified_statusbar__settings_v1 = JSON.stringify({ secrets: g.secrets });
            return ctx;
        };
    });
    assert.equal(await strHost.raw(), '回复');

    // 缺少密钥时输出脱敏枚举码和可读提示，且不泄露密钥
    const noKey = proxyFixture(g => { delete g.secrets.customApiPresetKeys.nano; });
    await assert.rejects(noKey.raw(), /状态栏 API 请求失败/);
    assert.match(noKey.warnings[0], /缺少该预设的 API 密钥/);
    assert.ok(logs.some(row => row[0] === '[jinhe-universe-toolkit:api-proxy]' && row[1] === 'API_KEY_MISSING'));
});

test('宿主开启函数调用时按精确指纹剥离金河请求 tools 与尾部指令，不碰宿主与其他请求', async () => {
    const handlers = new Set();
    const emit = data => { for (const fn of [...handlers]) fn(data); };
    const f = proxyFixture((g, host) => {
        const origGet = host.SillyTavern.getContext;
        host.SillyTavern.getContext = (...args) => Object.assign(origGet(...args), {
            event_types: { CHAT_COMPLETION_SETTINGS_READY: 'chat_completion_settings_ready' },
            eventSource: {
                on(name, fn) { if (name === 'chat_completion_settings_ready') handlers.add(fn); },
                removeListener(name, fn) { if (name === 'chat_completion_settings_ready') handlers.delete(fn); },
            },
        });
        g.answer = req => {
            const foreign = {
                reverse_proxy: 'https://main-host.test/v1',
                model: 'main-model',
                tools: [{ type: 'function', function: { name: 'keep_me' } }],
                tool_choice: 'auto',
                custom_prompt_post_processing: 'merge',
                messages: [{ role: 'user', content: '主聊天\n\nCall the `emit_complete_response_abc123` function exactly once.' }],
            };
            const ours = {
                reverse_proxy: 'https://nano.test/v1/chat/completions',
                model: 'nano-model',
                tools: [{ type: 'function', function: { name: 'strip_me' } }],
                tool_choice: 'auto',
                custom_prompt_post_processing: 'merge_tools',
                messages: [
                    { role: 'system', content: '系统' },
                    { role: 'user', content: '用户\n\nCall the `emit_complete_response_abc123` function exactly once with result.' },
                ],
            };
            emit(foreign);
            emit(ours);
            assert.equal(foreign.tools.length, 1);
            assert.equal(foreign.tool_choice, 'auto');
            assert.equal(foreign.custom_prompt_post_processing, 'merge');
            assert.match(foreign.messages[0].content, /emit_complete_response_abc123/);
            assert.equal(ours.tools, undefined);
            assert.equal(ours.tool_choice, undefined);
            assert.equal(ours.custom_prompt_post_processing, '');
            assert.equal(ours.messages[1].content, '用户');
            return '干净回复';
        };
    });
    assert.equal(await f.raw(), '干净回复');
    assert.equal(handlers.size, 0);
});
