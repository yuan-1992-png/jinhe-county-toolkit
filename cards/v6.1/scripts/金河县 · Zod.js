// 仅 6.1 构建引用。在实际事件发生时取当局名单，不能缓存上局的过滤器。
function countyV61Filter() {
  try {
    const host = globalThis.parent?.JinheUniverse || globalThis.JinheUniverse;
    const f = host?.countyControl?.getPresetFilter?.();
    if (f && typeof f.view === 'function') return f;
  } catch { /* 无插件时保留原卡运行 */ }
  return { active: false, hidden: [], hit: () => false, blocked: () => false, mask: x => x, view: x => x };
}

// 屏蔽命令和结算触达，不调用会销毁人物档案的 deletePersonProfile。
function countyV61Commands(variables, commands, message) {
  if (Array.isArray(commands)) {
    for (let i=commands.length-1;i>=0;--i) {
      if (JSON.stringify(commands[i]).includes('phone_book')) commands.splice(i,1);
    }
  }
  const filter = countyV61Filter();
  if (filter.active && Array.isArray(commands)) {
    const state = variables?.stat_data;
    const kept = commands.filter(cmd => {
      if (filter.hit(JSON.stringify(cmd))) return false;
      const path = countyCommandPath(cmd);
      return !filter.blocked(state?.active_girls?.[path?.[1]]) &&
        !filter.blocked(state?.collection?.roster?.[path?.[2]]);
    });
    commands.splice(0, commands.length, ...kept);
  }
  return filterCountyCommands(variables, commands, message);
}

function countyV61KeepProfiles(state, before, filter) {
  if (!state || !before || !filter.active) return;
  for (const [owner, original, key] of [
    [state, before, 'active_girls'],
    [state.collection, before.collection, 'roster'],
    [state.collection, before.collection, 'profile_locks'],
  ]) {
    if (!owner) continue;
    for (const id of new Set([...Object.keys(owner[key] || {}), ...Object.keys(original?.[key] || {})])) {
      if (!filter.hit(id) && !filter.blocked(original?.[key]?.[id]) && !filter.blocked(owner[key]?.[id])) continue;
      if (Object.hasOwn(original?.[key] || {}, id)) {
        owner[key] ??= {};
        owner[key][id] = structuredClone(original[key][id]);
      } else if (owner[key]) delete owner[key][id];
    }
  }
}

// 仅本地调用持有此标识，普通文本指令不能自行指定折扣。
const countyDeedKey = Symbol('county.deed');
function purchaseWithDeed(before, type) {
  const next = structuredClone(before);
  countyEconomy(next, before, {property:{action:'buy', type}, [countyDeedKey]:type},
    before.world_ledger?.turn ?? 0, null);
  return next;
}

const countyMeetingWords = /认识|结识|找|偶遇|遇见|遇到|碰见|碰到|搭讪|约见|约个|见个|想见|来个|来一位|要个|要一个|指定/;
const countyPersonWords = /姑娘|女孩|女生|小姐姐|小妹|妹子|妹(?:$|[，的])|朋友|人(?:$|[的说聊])|口音|方言|会说|讲.{0,6}(?:话|腔)/;
const countyNegatedMeeting = /(?:不是|不想|不要|不打算|不必|不愿|别|不用|并非|先不|没想)[^，。！？；]{0,9}(?:认识|结识|找|偶遇|遇见|遇到|搭讪|约|见|来个|要个|要找)/;

function countyDialectRequestClauses(text) {
  return text.split(/[\r\n，,。！？；;]+/u).map(clause => clause.trim()).filter(clause =>
    countyMeetingWords.test(clause) && !countyNegatedMeeting.test(clause) &&
    (countyPersonWords.test(clause) ||
      /(?:认识|找|来|遇见|遇到|约|见)(?:一?[个位]|几[个位]).{1,16}的(?:吧|呗|呢|吗)?$/u.test(clause)));
}

// 玩家点名要见某个名字时，直接从句子结构里把名字抽出来，不再随机塞候选名。
const countyNameStopWords = /^(?:精神小妹|小妹|少妇|人妻|姑娘|美女|辣妹|姐姐|妹妹|阿姨|大妈|太妹|厂妹|主播|技师|店员|学生|老师)$/;
// 名字后面常跟“的/了/吧/呢”这类语气尾字，切掉再判长度。
const countyNameTrim = /(?:的|了|吧|呢|呀|啊|嘛|呗|哈|哦|噢|诶|欸|额)+$/u;
const countyRequestedNamePatterns = [
  /(?:遇到|遇见|偶遇|认识|结识|搭讪|来个|要个|找个|碰到|碰见|邂逅)[^，。！？；]{0,12}?(?:叫|名叫|名字是|名为|姓)([「“"'《]?[\u4e00-\u9fa5]{2,4}[」”"'》]?)/g,
  /(?:指定|选定|安排)(?:姓名|名字|角色|人物)[：:为是]?\s*([「“"'《]?[\u4e00-\u9fa5]{2,4}[」”"'》]?)/g,
];
const countyRequestedSurnamePatterns = [
  /(?:遇到|遇见|偶遇|认识|结识|搭讪|来个|要个|找个|碰到|碰见|邂逅)[^，。！？；]{0,12}?(?:一个?)?姓([\u4e00-\u9fa5])的/g,
  /(?:指定|选定|安排)(?:一个?)?姓([\u4e00-\u9fa5])的(?:姑娘|女孩|女生|小妹|妹子|人)?/g,
];

function extractRequestedNames(text, openingNames = '', allowSurnameOnly = false) {
  if (openingNames) {
    const names = openingNames.split(/[、，,]/u)
      .map(name => name.trim().replace(/^[「“"'《]|[」”"'》]$/gu, ''))
      .filter(name => /^[\u4e00-\u9fa5]{2,4}$/u.test(name) && !countyNameStopWords.test(name));
    return { names: [...new Set(names)].slice(0, 3), surnames: [] };
  }
  const input = String(text || '');
  const names = [];
  const surnames = [];
  for (const pattern of countyRequestedNamePatterns) {
    for (const match of input.matchAll(pattern)) {
      let clean = match[1].replace(/[「」“”"'《》\s]/g, '');
      // 名字后面黏了语气词时先切干净，避免把“柳如烟的”当成名字。
      if (allowSurnameOnly && match[0].slice(0, -match[1].length).endsWith('姓') && /^\p{Script=Han}的/u.test(clean)) continue;
      const trimmed = clean.replace(countyNameTrim, '');
      if (trimmed.length >= 2) clean = trimmed;
      if (clean.length >= 2 && clean.length <= 4 && !countyNameStopWords.test(clean)) names.push(clean);
    }
  }
  for (const pattern of countyRequestedSurnamePatterns) {
    for (const match of input.matchAll(pattern)) {
      if (/^[百家姓\u4e00-\u9fa5]$/.test(match[1])) surnames.push(match[1]);
    }
  }
  return { names: [...new Set(names)], surnames: [...new Set(surnames)] };
}

function prepareCountyTurn({ text, messageId: lastUserMessageId, userName, stat }) {
  const input = String(text || '').trim();
  const ids = ['dongbei', 'zhongyuan', 'beijing', 'sichuan', 'cantonese', 'guangxi'];
  const regions = {
    dongbei: { label: '东北', match: /东北|辽宁|吉林|黑龙江|沈阳|哈尔滨|长春/ },
    zhongyuan: { label: '河南', match: /河南|中原|郑州|洛阳|开封/ },
    beijing: {
      label: '北京/廊坊/承德',
      subLabels: ['京·南城', '京·通州', '冀·廊坊', '冀·承德', '冀·燕郊'],
      match: /北京|京腔|京片子|京话|京味|廊坊|承德|燕郊|三河|固安|滦平|冀北/,
    },
    sichuan: { label: '川渝', match: /四川|川渝|川话|成都|重庆/ },
    cantonese: { label: '粤语·广州', match: /广东|广州|粤语|粵語|广府|廣府|广东话|廣東話|cantonese/i },
    mandarin: { label: '普通话', match: /普通话|mandarin/i },
    guangxi: {
      label: '广西',
      subLabels: ['桂·南宁', '桂·柳州', '桂·桂林', '桂·玉林', '桂·北海'],
      match: /广西|南普|桂柳|南宁|柳州|桂林|玉林|钦州|北海|防城港|^桂$/,
    },
  };
  const styles = [
    '赶晚班，先问对方顺不顺路',
    '店里忙完才接话，把下一次邀约记在交班单背面',
    '愿意拼桌，遇到算错账会当场核对',
    '替同事顶班，交接完才去找朋友',
    '说话熟络，晚点有别的安排会当面讲清',
    '沿小路送货，熟了会分享一个省脚程的路线',
    '遇到争执先把订单翻出来，再决定帮哪边',
    '进店先找熟人，老朋友失约会问清原因',
  ];
  const scene = stat.scene || {};
  const legacyGirl = stat.active_girl;
  const collection = stat.collection || {};
  const people = countyContactDirectory(collection.roster, stat.active_girls ??
    (legacyGirl?.present === true && legacyGirl.id ? { [legacyGirl.id]: legacyGirl } : {}));
  const cast = Object.entries(people.active).filter(([, person]) => person?.present === true);
  const roster = Object.entries(people.roster).filter(([, entry]) => entry && typeof entry === 'object');
  const openingPending = scene.setup_pending === true;
  const openingChoice = openingPending ? readCountyOpening(input) : null;
  const useCommonNames = (openingChoice?.nameMode ?? scene.encounter_name_mode) === 'common';
  const hasCast = cast.length > 0;
  const leave = /^(?:我)?(?:先)?(?:告别|离开|结束偶遇|换(?:个)?场子|换(?:个)?街区)(?:[。！!，、]|$)/.test(input);
  const currentId = scene.location_id || 'night_market';
  const currentPlace = countyRegisteredPlace(currentId);
  const currentZone = currentPlace?.zone ||
    (Object.hasOwn(countyRoutes.zones, scene.zone_id) ? scene.zone_id : 'old');
  const { namedIds, wantsMove, target, namedPlace, askingPlace, placeLookup } =
    countyPlaceIntent(input, openingChoice?.location, currentZone);
  const move = wantsMove && target && (openingPending || target.id !== currentId);
  // Moving within the current venue does not change the county location.
  const localPrivateMove = /(?:进(?:去|入)?|去|到|上|往)[^，。！？；,]{0,6}(?:包[间厢房]|休息室|单间|后门|后巷|侧廊|里屋|试衣间)/.test(input);
  const changesVenue = wantsMove && (Boolean(move) || namedIds.length > 1 || (!target && !localPrivateMove));
  const district = target && (move || placeLookup || askingPlace) ? target.id : currentId;
  const approach = /搭话|搭讪|打招呼|找人|遇(?:见|到)|碰(?:见|到)|偶遇|闲逛|逛(?:街|一逛|逛|$)|转(?:转|一圈|悠|一下|$)|(?:城|街|附近).{0,8}转(?!账)|四处(?:看看|走走)|到处走走|随便走走|进店看看/.test(input) &&
    !/(?:不想|打消|不要|怎么|别)(?:.{0,5})(?:搭话|搭讪|找人|偶遇)/.test(input);
  const openingDialect = { 东北: 'dongbei', 豫: 'zhongyuan', 京: 'beijing', 川渝: 'sichuan', 粤语: 'cantonese', 广东话: 'cantonese', 广州话: 'cantonese', 广西: 'guangxi', 南普: 'guangxi', 桂柳: 'guangxi', 普通话: 'mandarin' };
  const exactDialect = openingChoice?.dialect && Object.hasOwn(openingDialect, openingChoice.dialect) ?
    openingDialect[openingChoice.dialect] : null;
  const dialectRequests = openingChoice ? [] : countyDialectRequestClauses(input);
  const explicit = openingChoice ? (exactDialect ? [exactDialect] : []) :
    [...ids, 'mandarin'].filter(id => dialectRequests.some(clause =>
      regions[id].match.test(clause) && (id === 'mandarin' || !regions.mandarin.match.test(clause))));
  const asksForRegion = explicit.length > 0;
  const invites = /^(?:我)?(?:想|要|发微信)?(?:微信约|约见|约出|约|找|重逢|给.{1,18}发微信)/.test(input);
  const remoteContact = !openingChoice && /微信|朋友圈|私信|好友|发语音|发定位|打电话|线上|远程|回消息|发消息|群聊/.test(input);
  const namedRecords = findCountyContacts(roster, input, people.aliases);
  const seeksContact = !leave && /找|约|去见|想见|见到|碰到|重逢/.test(input) &&
    !/(?:不想|不去|不再|不用|不要|先别|别).{0,6}(?:找|约|见|碰到|重逢)/.test(input);
  const wantsSpeech = !leave && /说一句|说句话|开口|回了.{0,6}一句|回一句|回句话|回话|回我|接话|聊聊|私聊|喊一声/.test(input);
  const recall = invites || remoteContact || seeksContact || wantsSpeech ? namedRecords : [];
  const namedIdsInText = countyMentionedContactIds(input, people.aliases);
  const ambiguousRecall = recall.some(([id, person]) => !namedIdsInText.has(id) &&
    recall.some(([otherId, other]) => otherId !== id && other.name === person.name));
  const participants = new Set(cast.map(([id]) => id));
  const invited = ambiguousRecall ? [] : recall.filter(([id]) => !participants.has(id));
  const presets = Object.entries(presetPeople);
  const presetId = (id, person) => Object.hasOwn(presetPeople, id) ? id :
    presets.find(([, preset]) => preset.name === person.name)?.[0];
  const presentPresets = new Set(cast.map(([id, person]) => presetId(id, person)).filter(Boolean));
  const namedPresets = openingChoice?.people === 0 ? [] : presets.filter(([id, person]) =>
    input.includes(id) || input.includes(person.name));
  const selectedPresets = new Set([...presentPresets, ...namedPresets.map(([id]) => id),
    ...invited.map(([id, person]) => presetId(id, person)).filter(Boolean)]);
  const looksOnline = remoteContact && !move && !/当面|见面|碰面|已经到了|我到/.test(input);
  const wantsPresetMeeting = namedPresets.length && !looksOnline && !leave &&
    (openingPending || /找|见|遇|认识|叫|喊|约/.test(input)) && !/(?:不想见|不去找|别叫|别找)/.test(input);
  const needMoney = /结算|结账|买单|我请|请客|付款|账本|开销|付钱|付了|AA|分摊|给.{0,12}[0-9]+\s*元|转账|红包|报销|扫码|垫付|我来付|消费|租房|房租|续租|续费|合租|盘店|租约|摊位|签约|收摊|工资|工钱|发薪|兼职|收款/.test(input);
  const needBody = /纹身|旧疤|穿搭|换衣|外套|小腹|经期|身体近况|肚子疼|怀孕|避孕|安全期|危险期|内射|戴套|无套|中奖|验孕|事后药|过敏|不舒服|发根|黑丝|丝袜|短裙|鲨鱼裤|吊带|内衣|内裤|真空|胸|腿|腰|臀|亲|吻|抱|搂|摸|揉|蹭|贴|牵手|怀里|大腿|耳边|喘|软|羞|烫|澡|洗浴|按摩|足疗|包[间厢房]|单间|休息室|日租|开房|住处|出租屋|留宿|过夜|床上|沙发|反锁|关门|拉上帘|名器|紧|湿|高潮|射|插|操|干|弄|舔|含|口|坐上来/.test(input);
  const districtPlace = countyRegisteredPlace(district);
  const districtZone = districtPlace?.zone || currentZone;
  const offstageContacts = roster.filter(([id, entry]) => entry.wechat_unlocked === true && !participants.has(id) &&
    !invited.some(([invId]) => invId === id));
  const turnCount = Number(stat.world_ledger?.turn) || 0;
  const pingContact = !openingPending && !looksOnline && !recall.length && offstageContacts.length > 0 &&
    (turnCount % 3 === 1 || move) ? offstageContacts[turnCount % offstageContacts.length] : null;
  const eventId = !looksOnline && !wantsMove && !leave && !placeLookup ? String(stat.event_queue?.next || '') : '';
  const thread = eventId.startsWith('t_') ? stat.world_ledger?.threads?.find(item => item.id === eventId) : null;
  const seedThread = needMoney && /垫|借|欠|摊|房东|签约/.test(input);

  const groupRequest = /两位|两个人|两名|两个|两人|三位|三个|三人|四位|四个|几位|几个|一群|一起|朋友|同事|室友|介绍|另一个|再认识|又.{0,5}(?:遇到|遇见|碰见)/.test(input);
  const openingMeet = openingPending && openingChoice?.people !== 0;
  const encounterPlace = true;
  const asksToMeet = encounterPlace && !looksOnline &&
    openingChoice?.people !== 0 &&
    (openingMeet || !hasCast || approach || (explicit.length > 0 && asksForRegion) || move);
  const persona = typeof userName === 'string' && userName.trim() ? userName : ['{{', 'user', '}}'].join('');
  // 点名优先。只指定姓氏时，按当前姓名来源补齐名字。
  const requested = extractRequestedNames(input, openingChoice?.targetNames, useCommonNames);
  let instruction;
  let offers = [];
  if (ambiguousRecall) {
    instruction = '邀约中有同名熟人无法区分，问清是哪一位；其他在场人物继续按剧情互动。';
  } else if (wantsMove && namedIds.length > 1) {
    instruction = persona + '提到多个目的地，问清先到哪一个，本轮保持地点和在场人物。';
  } else if (recall.length > 0) {
    instruction = (looksOnline ? '线上联系人：' : persona + '邀请：') +
      recall.map(([id, entry]) => entry.name + ' (' + id + ')').join('、') +
      '。沿用原档案和班表；远程讯息与承诺不计到场，实际见面才按原 ID 恢复。';
  } else if (namedRecords.length && !hasCast && !move) {
    instruction = '本轮提到已结识的人。沿用通讯录身份和已知近况，实际见面前保持离场。';
  } else if (hasCast && leave && !move) {
    instruction = '写清' + persona + '实际和谁告别、谁确实离开。其余人物继续在场。';
  } else if (wantsPresetMeeting || (wantsSpeech && namedPresets.length)) {
    instruction = '按场景和班表处理这次见面：' + namedPresets.map(([id, person]) =>
      `${person.name}（${id}，常去${person.place}）`).join('；') + '。实际见面再登记；没有到场就按剧情交代。';
  } else if (placeLookup) {
    instruction = '按登记资料直接回应' + persona + '提到的地点。仅提及或打听时，沿用当前地点和在场人物。';
  } else if (asksToMeet && (!hasCast || move || groupRequest || (explicit.length > 0 && asksForRegion))) {
    const seedText = [lastUserMessageId, collection.total_encountered, input].join('|');
    let seed = 2166136261;
    for (const character of seedText) seed = Math.imul(seed ^ character.codePointAt(0), 16777619);
    const roll = (size) => {
      seed = Math.imul(seed, 1664525) + 1013904223;
      return Math.floor((seed >>> 0) / 4294967296 * size);
    };
    const desired = Math.max(openingChoice?.people || 1, requested.names.length || 0);
    const pool = [...ids];
    const offeredDialects = explicit.length && asksForRegion
      ? Array.from({ length: Math.max(desired, explicit.length) }, (_, index) => explicit[index % explicit.length])
      : Array.from({ length: desired }, () => pool.splice(roll(pool.length), 1)[0]);
    const occupied = new Set([...participants, ...roster.map(([id]) => id)]);
    const recent = Array.isArray(collection.recent_styles) ? collection.recent_styles : [];
    let stylePool = styles.filter(style => !recent.includes(style));
    let index = Math.max(1, (Number(collection.total_encountered) || 0) + 1);
    const takenNames = new Set(people.names.keys());
    offers = offeredDialects.map((dialect, order) => {
      while (occupied.has('girl_' + dialect + '_' + index)) index += 1;
      const id = 'girl_' + dialect + '_' + index++;
      // 场地名也当线索：体育馆、球场多体育生，舞房、文化馆多舞蹈女。只在正文没点名流派时生效。
      const sceneText = [districtPlace?.name, currentPlace?.name].filter(Boolean).join(' ');
      // 开场表单里点名的「初遇流派」优先于一切随机与猜测。
      const archetype = countyArchetypeOfName(openingChoice?.scene?.archetype || '') ||
        countySuggestedArchetype(id, input, sceneText);
      const assigned = requested.names[order];
      const surname = requested.surnames[order] ?? requested.surnames[0];
      let name = assigned && !takenNames.has(assigned) ? assigned : '';
      if (!name && !useCommonNames) {
        name = countySuggestedName(id, takenNames, archetype);
        const keepSurname = surname && countyNameKey(name).length >= 2 ? surname + name.slice(1) : '';
        if (keepSurname && !takenNames.has(keepSurname)) name = keepSurname;
      }
      if (name) takenNames.add(name);
      if (!stylePool.length) stylePool = [...styles];
      const [style] = stylePool.splice(roll(stylePool.length), 1);
      // 京腔圈点名到廊坊/承德/燕郊这一类时，籍贯标签跟着落到具体子标签；广西同理落到桂·城市。
      const dialect_label = dialect === 'beijing'
        ? (countyBeijingLabel(input) || regions.beijing.subLabels[countySeed(id + '|label') % 3])
        : dialect === 'guangxi'
          ? (countyGuangxiLabel(input) || regions.guangxi.subLabels[countySeed(id + '|label') % regions.guangxi.subLabels.length])
          : dialect === 'mandarin' ? '普通话' : undefined;
      const hometown = openingChoice?.scene?.hometown;
      // 六个阶段之外，再随机给一份具体营生：同样的处境不只一种活法，不只照着阶段套模板。
      const [occupation, occupation_income] = countySuggestedOccupation(id);
      return {
        id, name, dialect, dialect_label, hometown, style, archetype, occupation, occupation_income,
        ...(!name && useCommonNames ? { nameByModel: true, surname } : {}),
      };
    });
    const labels = offers.map(({ id, name, nameByModel, surname, dialect, dialect_label, hometown, style, archetype, occupation }) =>
      regions[dialect].label + ' ' + (nameByModel ? (surname ? '姓名自拟，姓' + surname : '姓名自拟') : name) + '（' + id + '，' +
      countyArchetypeLabel(archetype) + '／' + occupation + '，' +
      (dialect_label || dialect) + '，' + (hometown ? '籍贯 ' + hometown + '，' : '') + style + '）');
    instruction = '本轮偶遇候选：' + labels.join('；') +
      (useCommonNames
        ? '。姓名自拟的候选请按当地日常取一个自然常见的中文全名，保留指定的姓，避开熟人、固定角色和本轮其他候选的姓名。已有姓名的候选沿用给出的姓名。实际见面时介绍姓名，并用同一个姓名在该候选 ID 下建档。'
        : '。本轮实际与' + persona + '搭话的人用候选给出的姓名，在对白中自我介绍，或由认识她的人介绍。') +
      '营生与气质是候选的底子，正文可按现场细节微调，但不要整套推翻；她要是个和模板不一样的境遇，就照正文里已经写出来的处境走。' +
      (!useCommonNames && (requested.names.length || requested.surnames.length)
        ? '候选姓名是' + persona + '点名要的，必须原样使用，不得换成别的名字。' : '') +
      '候选用完可安排不同姓名的新人，熟人沿用已知身份。';
  } else if (move) {
    instruction = '按实际路程写出发。同行的人仍在场，留在原处的人才设为离场。';
  } else if (hasCast) {
    instruction = '继续本场对话，可以分别回应一人或多人。已有在场人物沿用身份和方言档案，若有新人露面，在剧情里写清她是谁。';
  } else {
    instruction = '当前没有在场记录。写清本轮谁实际露面或搭话；若续接最近已经出现的人，沿用正文里已有姓名和设定。';
  }
  const requestedDialect = offers.length && asksForRegion && explicit.length === 1 ? explicit[0] : null;
  const speakingPresets = wantsPresetMeeting || wantsSpeech ? namedPresets : [];
  const speakers = [...new Map([
    ...speakingPresets, ...namedRecords, ...invited, ...cast, ...(pingContact ? [pingContact] : []),
    ...offers.map(offer => [offer.id, offer]),
  ]).values()].filter(person => (person.name || person.nameByModel) && Object.hasOwn(regions, person.dialect));
  const turnDialects = speakers.map(person => person.dialect);
  return {
    input, scene, collection, cast, roster, openingPending, openingChoice,
    target, namedPlace, currentId, currentPlace, currentZone, move, district, ambiguousRecall,
    namedRecords, invited, pingContact, instruction, speakers, turnDialects, needMoney, needBody,
    districtPlace, districtZone, presetId, selectedPresets, presentPresets,
    eventId, thread, seedThread, persona, recall, offers, requestedDialect, turnCount,
    requestedNames: requested.names, requestedSurnames: requested.surnames,
    useCommonNames,
  };
}

// 子结构兜底解析：结构能修就修，修不动就原样返回。
// 这样模型写残的半个对象、老档缺字段都不会变成抛给界面的 ZodError。
const countySafeParse = (schema, value) => {
  try {
    return schema.parse(value);
  } catch {
    return value;
  }
};

// 变量结构注册与金河回合事件。构建时装入 schema.ts 和结算脚本。

let registerMvuSchema;
try {
  ({ registerMvuSchema } = await import(
    'https://cdn.jsdelivr.net/gh/StageDog/tavern_resource@0.3.464/dist/util/mvu_zod.js'
  ));
} catch (error) {
  ({ registerMvuSchema } = await import(
    'https://testingcf.jsdelivr.net/gh/StageDog/tavern_resource@0.3.464/dist/util/mvu_zod.js'
  ));
}

// 纯变量结构。注册、酒馆事件和结算在脚本目录。
export function createCountySchema(z, presetPeople, countyOpeningProfile, countyNameKey, assetTypes, maxMonthlyRent) {
  const CustomPropertyId = z.string().regex(/^custom_[a-z0-9-]{1,64}$/);
  const PropertyType = z.union([z.enum(Object.keys(assetTypes)), CustomPropertyId]);
  const LeaseType = z.enum(Object.keys(assetTypes).filter(type => assetTypes[type].max !== undefined));
  const ObjectInput = (value) =>
    value && typeof value === 'object' && !Array.isArray(value) ? value : {};

  const ObjectSchema = (shape) => z.preprocess(ObjectInput, z.object(shape));
  const PersonRecordInput = value => Object.fromEntries(Object.entries(ObjectInput(value))
    .filter(([id]) => !['__proto__', 'constructor', 'prototype'].includes(id)));

  const LooseString = (fallback = '') =>
    z.preprocess(
      (value) => (typeof value === 'string' && value.trim() ? value : fallback),
      z.string()
    );

  const BriefNote = (max) => LooseString('').transform(value => value.slice(0, max)).optional();

  const ClampedNumber = (min, max, fallback) =>
    z.preprocess((value) => {
      const numericInput = typeof value === 'number' || (typeof value === 'string' && value.trim());
      const number = numericInput ? Number(value) : NaN;
      return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
    }, z.number());

  const LooseBoolean = z.preprocess((value) => {
    return value === true || value === 1 || ['true', '1'].includes(String(value).trim().toLowerCase());
  }, z.boolean());

  const StringList = (fallback = []) =>
    z.preprocess((value) => {
      const list = typeof value === 'string' ? value.split(/[、,，|/]+/) : value;
      return Array.isArray(list)
        ? list.filter((item) => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
        : fallback;
    }, z.array(z.string()));

  const DialectEnum = z
    .preprocess((v) => {
      const s = String(v || 'none').trim().toLowerCase();
      if (['mandarin', '普通话', '标准普通话'].includes(s)) return 'mandarin';
      if (['dongbei', '东北', '东北话', '东北官话'].includes(s)) return 'dongbei';
      if (['zhongyuan', '豫', '河南', '河南话', '中原', '中原官话'].includes(s)) return 'zhongyuan';
      if (['beijing', '京', '北京', '北京话', '京片子', '北京官话', '廊坊', '廊坊话', '承德', '承德话', '燕郊', '三河', '固安', '滦平', '冀北'].includes(s)) return 'beijing';
      if (['sichuan', '四川', '四川话', '川渝', '西南官话'].includes(s)) return 'sichuan';
      if (['cantonese', 'yue', '粤语', '粵語', '广东话', '廣東話', '广州话', '廣州話', '广府话'].includes(s)) return 'cantonese';
      if (['guangxi', '广西', '广西话', '南普', '桂柳', '南宁', '柳州', '桂林', '玉林', '钦州', '北海', '防城港', '桂'].includes(s)) return 'guangxi';
      return 'none';
    }, z.enum(['none', 'dongbei', 'zhongyuan', 'beijing', 'sichuan', 'cantonese', 'guangxi', 'mandarin']))
    .prefault('none');

  // 绝世名器子结构（Meiki Schema）。1.6.0 起分三段解剖：外鲍 / 内壁 / 深处宫口，
  // 并新增可随开发度解锁的被动词条。旧档只写了 outer_shape、inner_texture 也能照常解析。
  const MeikiSchema = ObjectSchema({
    name: LooseString('未勘探（待上手开发）').describe('名器称号，如：九曲吸魂螺、白虎夹汁一线天、蜜壶玉蚌、电动小马达缠肉壶'),
    grade: LooseString('未鉴定').describe('名器品阶：凡品 / 良器 / 名器 / 极品名器 / 传说绝器'),
    outer_shape: LooseString('隔着紧身裤隐约可见饱满轮廓').describe('外鲍与唇瓣形态，含毛发特征与阴蒂敏感度'),
    inner_texture: LooseString('尚未探入内部').describe('前段入口与中段肉壁的门锁环、褶皱、颗粒与温度'),
    cervix_trait: LooseString('深处宫口尚未被顶到').describe('深处穷穹与宫口特性，如浅宫易顶型 / 软唇吸附宫口 / 倒钩锁精型 / 深渊吞吐型'),
    perk_tags: StringList([]).describe('名器被动特性词条 2-3 个，如 秒潮喷泉 / 冠沟死锁 / 拔出挽留 / 温度滚烫 / 夹腿催精 / 宫口吮吸'),
    climax_reflex: LooseString('待触发高潮后观测').describe('高潮或受激时的特殊痉挛、绞紧、喷水或吸附机制'),
    tightness: ClampedNumber(0, 100, 88).describe('名器紧致度 0-100'),
    suction: ClampedNumber(0, 100, 75).describe('名器吸力/缠绕度 0-100'),
    wetness: ClampedNumber(0, 100, 15).describe('当前爱液泛滥度/湿润度 0-100'),
    dev_degree: ClampedNumber(0, 100, 0).describe('玩家对该名器的开发度/形状驯化度 0-100（0-29 生涩期 / 30-69 熟稔期 / 70-100 专属性器期）'),
    orgasm_count: ClampedNumber(0, 9999, 0).describe('累计被玩家弄高潮次数'),
    creampie_count: ClampedNumber(0, 9999, 0).describe('累计被玩家无套内射/中出次数'),
    today_orgasm_count: ClampedNumber(0, 999, 0).optional().describe('本次/今日高潮次数（跨天自动清零）'),
    today_creampie_count: ClampedNumber(0, 999, 0).optional().describe('本次/今日无套内射次数（跨天自动清零）'),
    today_stats_day: ClampedNumber(0, 999999, 0).optional(),
    max_insert_size: BriefNote(120).describe('最大插入尺寸记录'),
  });

  // 周期和风险留到人物解析时再补，缺失值必须能与实际记录的零区分。
  const WombSchema = ObjectSchema({
    cycle_stage: LooseString('').describe('生理周期阶段：安全期 / 排卵易孕期 / 排卵日高危 / 经期 / 孕早期 / 孕中期'),
    womb_temp: LooseString('37.2℃ 温热紧闭').describe('宫腔温度与宫颈口开合状态，如 宫口微张渴望浇灌 / 痉挛收缩吸精 / 满溢封存中'),
    semen_volume: ClampedNumber(0, 500, 0).describe('当前子宫内留存精液量（ml），单次内射 +15~45ml，随时间缓慢回落'),
    fill_rate: ClampedNumber(0, 100, 0).describe('宫腔灌满度百分比 0-100%'),
    conception_chance: z.preprocess(value => {
      const number = typeof value === 'number' || typeof value === 'string' && value.trim() ? Number(value) : NaN;
      return Number.isFinite(number) ? Math.min(100, Math.max(0, Math.round(number))) : null;
    }, z.number().nullable()).describe('当前受孕概率 0–100%，尚无记录为 null'),
    pregnancy_state: LooseString('未受孕').describe('当前受孕状态：未受孕 / 精卵结合观察中 / 疑似着床 / 已确认怀孕（附孕周）'),
    womb_react: LooseString('宫腔安稳，尚未被深入顶撞').describe('子宫与小腹的实时描写，如 被顶撞宫口酸胀发麻 / 内射后滚烫精液烫得小腹抽搐'),
  });

  const HistoryNote = LooseString('').transform(value => value.slice(0, 400));
  const SexualHistorySchema = ObjectSchema({
    basic: HistoryNote, advanced: HistoryNote, extreme: HistoryNote, special: HistoryNote,
  });

  // 肉体硬指标、纹身穿环与性经验档案子结构
  const BodyProfileSchema = ObjectSchema({
    figure_summary: LooseString('待观察').describe('身高体重罩杯简表，如 165cm · 46kg · D杯蜂腰蜜桃臀'),
    figure: LooseString('待观察').describe('胸型乳晕、腰臀比、腿长与肉感手感的详细色气描写'),
    tattoo_piercing: LooseString('待观察').describe('身上的纹身/遮疤纹身、魅魔淫纹贴、舌钉、肚脐环或乳环细节'),
    sex_exp: LooseString('未聊到').describe('处女/非处状态、过往情史次数、敏感体质与高潮潮吹潜力'),
    experience_summary: BriefNote(400).describe('只记过往经验概况，不混入体质'),
    sensitivity_profile: BriefNote(400).describe('只记人物稳定体质，不混入过往经历'),
    fertility_state: LooseString('未告知').describe('当前生理周期（安全期/排卵危险期/经期）与避孕、内射灌精状态'),
    dating_count: ClampedNumber(0, 999, 0).optional(),
    partner_count: ClampedNumber(0, 999, 0).optional(),
    pregnancy_history: BriefNote(180),
    debt_status: BriefNote(180),
    first_partner_size: BriefNote(120).describe('第一次性爱对象/尺寸'),
    recent_partner_size: BriefNote(120).describe('近期性爱对象/尺寸'),
    spouse_or_partner: BriefNote(100).describe('配偶/男女朋友'),
    sexual_history: SexualHistorySchema,
  });

  // 双层擦边穿搭与剥离状态子结构
  const OutfitStateSchema = ObjectSchema({
    style_name: LooseString('街头闲逛装').describe('穿搭流派名称'),
    outer_wear: LooseString('暂无在场小妹').describe('外层街头擦边穿搭（如紧身鲨鱼裤、超短百褶裙、露脐拉链衫）'),
    inner_secret: LooseString('未知').describe('内层私密心机（如真空无内裤、蕾丝细绳丁字裤、乳贴、破洞黑丝）'),
    strip_stage: LooseString('衣着完整').describe('当前剥离/凌乱状态（如：衣着完整 / 半褪拉链露沟 / 裙摆推至腰间 / 内裤拨开浸湿 / 全裸缠绵）'),
  });

  // 实时生理与发情监控子结构
  const BodyStatusSchema = ObjectSchema({
    arousal: ClampedNumber(0, 100, 0).describe('当前发情/情欲值 0-100'),
    shame: ClampedNumber(0, 100, 0).describe('当前羞耻/刺激值 0-100'),
    sensitivity_tags: StringList(['待试探']).describe('已发现的敏感带与肉体反应点'),
    fetish_xp: LooseString('❓待试探解锁').describe('专属色气癖好/XP（如半公开包厢偷情、黑丝足交、被按住嘴硬调教）'),
    current_react: LooseString('尚未发生肢体擦枪走火').describe('当前乳尖、大腿根、呼吸、眼神拉丝与水渍的实时生理描写'),
    posture: LooseString('街头驻足张望').describe('当前体位或肢体互动姿势'),
  });

  const encounterDialects = { dongbei: '东北', zhongyuan: '豫', beijing: '京', sichuan: '川渝', cantonese: '粤语·广州', guangxi: '广西', mandarin: '普通话' };
  const dialects = new Set(Object.keys(encounterDialects));

  // 1.3.7：从 dialect / dialect_label 的写法里认方言。模型常写“北京口音”“川妹子”“河南话”等，
  // 以前认不出就按 ID 哈希随机分一个，同一 ID + 姓名每次都分到同一个错的方言。
  const inferDialect = inferCountyDialect;

  function withPresetIdentity(id, girl) {
    if (!Object.hasOwn(presetPeople, id)) return { ...girl, id };
    const { name, dialect, dialect_label, hometown } = presetPeople[id];
    const chosen = dialects.has(girl.dialect_override) && girl.dialect_override;
    return { ...girl, ...(hometown && girl.hometown === undefined && { hometown }),
      id, name, dialect: chosen || dialect,
      dialect_label: chosen && chosen !== dialect ? encounterDialects[chosen] : dialect_label };
  }

  function hasEncounterIdentity(girl) {
    return typeof girl?.id === 'string' && /^girl_[a-z0-9_]+$/i.test(girl.id) && Boolean(countyNameKey(girl.name));
  }

  // Fill a missing dialect once. History wins, and repeating an update yields the same dialect.
  function assignEncounterDialect(girl, saved) {
    const override = [girl.dialect_override, saved?.dialect_override].find(value => dialects.has(value));
    if (override) return { ...girl, dialect_override: override, dialect: override,
      dialect_label: inferDialect(girl.dialect_label) === override ? girl.dialect_label : encounterDialects[override] };
    if (dialects.has(saved?.dialect)) {
      const label = saved.dialect === 'mandarin' ? encounterDialects.mandarin : saved.dialect_label;
      const labelDialect = inferDialect(label);
      return { ...girl, dialect: saved.dialect, dialect_label:
        label && !['待偶遇触发', '未知方言'].includes(label) && (!labelDialect || labelDialect === saved.dialect)
          ? label : encounterDialects[saved.dialect] };
    }
    const suggested = girl.id.toLowerCase().match(/^girl_(dongbei|zhongyuan|beijing|sichuan|cantonese|guangxi|mandarin)(?:_|$)/)?.[1];
    let seed = 2166136261;
    for (const character of girl.id + '|' + girl.name) {
      seed = Math.imul(seed ^ character.codePointAt(0), 16777619);
    }
    const dialect = inferDialect(girl.dialect, girl.dialect_label) ||
      suggested || Object.keys(encounterDialects)[(seed >>> 30)];
    const hasLabel = girl.dialect_label && !['待偶遇触发', '未知方言'].includes(girl.dialect_label) &&
      (inferDialect(girl.dialect_label) === dialect || (girl.dialect === dialect && !inferDialect(girl.dialect_label)));
    return { ...girl, dialect,
      dialect_label: hasLabel && dialect !== 'mandarin' ? girl.dialect_label : encounterDialects[dialect] };
  }

  const DailyLifeSchema = ObjectSchema({
    work: LooseString('未聊到').describe('实际工作及通常排班，或者当前无固定工作'),
    income: LooseString('未聊到').describe('大致到手收入及结算周期，如 3100元/月，每月10日结算'),
    routine: LooseString('未聊到').describe('住处、常走路线、一个常来往的人或一笔近期固定开支'),
    availability: LooseString('未约定').describe('当前带日期的安排或已约定的下次见面时间'),
  });

  // 1.6.0 五阶 18 款名器池。每条含三段解剖（外鲍 / 内壁 / 宫口）、两个被动词条和适用范围：
  // fit 表示更适合哪些流派，exp 表示更贴合哪种经历（virgin 生涩 / some 有过几任 / any 不限）。
  // 建档时按流派与经历加权挑，避免纯洁处女被塞一款熟透的描述，或熟妇被写得生涩。
  const meikiPool = [
    {
      name: '平月', grade: '凡品', exp: 'any', fit: [],
      outer: '饱满圆润的白嫩馒头鲍，两片软糯肥唇自然合拢，只露出一道浅粉细缝，稀疏细绒平整服帖，阴蒂小巧藏在包皮里，一碰才露头',
      inner: '入口是一圈温软的环状门锁，前两寸箍得温和，中段铺满温热柔滑的浅横软褶，越往里温度越高',
      cervix: '软唇吸附宫口，宫口位置偏浅，顶到会主动贴上来含住',
      perks: ['温度滚烫', '拔出挽留'],
      reflex: '受激时小穴里面的软肉本能地一缩一放温热箍紧，蜜汁顺着会阴往外淌', tightness: 78, suction: 70,
    },
    {
      name: '浅湾', grade: '凡品', exp: 'virgin', fit: ['active_spirit_girl'],
      outer: '粉嫩微翘的小巧唇瓣，天生薄而紧贴，几乎看不出外翻，毛发修得干净只剩一层细绒，阴蒂粉得发亮、敏感到隔着布都能摸出来',
      inner: '入口处生着一圈敏感细腻的软肉褶，前两寸箍得极紧，中段骤然放软像陷进温热的浅湾',
      cervix: '浅宫易顶型，稍不留神就顶到底，顶一次酸一次',
      perks: ['冠沟死锁', '温度滚烫'],
      reflex: '高潮时入口肉环高频颤抖夹吸，腿根控制不住地发软打颤', tightness: 80, suction: 72,
    },
    {
      name: '暖窠', grade: '凡品', exp: 'some', fit: ['factory_shift_girl', 'reformed_young_wife'],
      outer: '肉感偏厚的饱满鼓包，两片软唇厚而粉白，平时自然合拢，动情后才会慢慢张开露出内里，毛发浓密柔软、带着身体本来的气味',
      inner: '中段布满柔软低伏的肉丘，藕断丝连地一层层推过去，温度恒定，像一只被人睡暖了的窝',
      cervix: '软唇吸附宫口，宫口软而圆钝，顶上去像顶在一团棉花上',
      perks: ['温度滚烫', '夹腿催精'],
      reflex: '受激时小穴会狠狠的夹着，热流一波一波漫上来，高潮后久久不肯松', tightness: 74, suction: 76,
    },
    {
      name: '细澜', grade: '凡品', exp: 'virgin', fit: ['dance_girl'],
      outer: '薄而精巧的一线唇，色浅近粉白，站直时几乎看不见缝，毛发天然稀疏；阴蒂细小敏感，被捏住会整条腿抖',
      inner: '入口窄得像指环，前段紧窄，中段开始出现极细密的同心波纹，每一次推进都像破开一层薄薄的水面',
      cervix: '深渊吞吐型，宫口深而小，被顶到才慢慢张开',
      perks: ['冠沟死锁', '宫口吮吸'],
      reflex: '高潮时小穴里面会连续翻涌，脚尖会控制不住地打颤', tightness: 82, suction: 68,
    },
    {
      name: '春汛', grade: '良器', exp: 'any', fit: [],
      outer: '饱满多汁的粉润肉鲍，外唇厚实微翻，阴蒂饱满挺立，还没剥开内裤就已经湿得一塌糊涂，毛发修剪成整齐的一小片',
      inner: '内壁布满细密竖向肉褶与温软颗粒，汁水极多，中段滑得几乎留不住，每一次抽插都带出噗嗤噗嗤的水声',
      cervix: '软唇吸附宫口，宫口常年湿润，被顶到会含住不放',
      perks: ['温度滚烫', '秒潮喷泉'],
      reflex: '越插越滚烫湿滑，高潮时股股热流顺着交合处狂涌而出', tightness: 82, suction: 80,
    },
    {
      name: '双弧', grade: '良器', exp: 'some', fit: ['sports_girl'],
      outer: '紧闭的一线窄缝，外唇饱满弹手，颜色是健康的淡粉，毛发细而短，动情后会充血鼓成两片软月',
      inner: '小穴内分浅深两道紧窄肉环，顶过第一层软肉后突然陷入温热泥沼，再往深处挺入又被第二道肉环箍住冠沟',
      cervix: '倒钩锁精型，宫口内壁有一圈向内倒卷的软棱，进得去退不出',
      perks: ['拔出挽留', '夹腿催精'],
      reflex: '抽送时形成两段式吞吐吮吸，每次拔出都像被里面的软肉挽留', tightness: 86, suction: 76,
    },
    {
      name: '玉扣', grade: '良器', exp: 'virgin', fit: ['dance_girl', 'active_spirit_girl'],
      outer: '窄小粉润的紧致蜜穴，入口天生极小，两片薄唇合得严丝合缝，毛发修得极干净，阴蒂缩在薄皮里、探出来就泛红',
      inner: '内壁遍布细密肉环，四壁软肉紧密贴合挤压，中段没有任何多余的空隙，每一寸都被撑得满满当当',
      cervix: '浅宫易顶型，宫口又小又软，被撞开时整条背脊都会弹一下',
      perks: ['冠沟死锁', '宫口吮吸'],
      reflex: '高潮时穴口锁死般剧烈收缩，几乎夹得人拔不出来', tightness: 88, suction: 78,
    },
    {
      name: '缠枝', grade: '良器', exp: 'some', fit: ['yoga_pants_milf', 'reformed_young_wife'],
      outer: '肥厚饱满的熟软玉鲍，外唇厚而温热、颜色偏深一点，动情后整片鼓起来泛着水光，毛发浓密微卷',
      inner: '中段生出一圈圈向内斜卷的软棱，像藤枝一样顺着抽插方向缠上来，越动缠得越紧',
      cervix: '软唇吸附宫口，宫口被磨开了就再也合不拢',
      perks: ['宫口吮吸', '温度滚烫'],
      reflex: '被顶到中段时肉棱会顺着柱身一圈圈绞上去，高潮后还在余韵里一下一下地缠', tightness: 80, suction: 88,
    },
    {
      name: '温栏', grade: '良器', exp: 'any', fit: ['factory_shift_girl', 'relapsed_mature_mom'],
      outer: '轮廓匀称的饱满外唇，色淡，天生白虎或只留极短的一层，阴蒂偏大，被隔着衣物蹭两下就胀得明显',
      inner: '入口有一道不算高的软栏，跨过去之后是中段温暖宽阔的绒面，洞口的收缩和深处的宽软形成明显反差',
      cervix: '深渊吞吐型，宫口位置偏深，要顶到底才能碰到',
      perks: ['温度滚烫', '夹腿催精'],
      reflex: '受激时入口那道软栏会一阵阵收紧，像在门口反复挽留', tightness: 76, suction: 82,
    },
    {
      name: '九曲回旋', grade: '名器', exp: 'some', fit: ['dance_girl', 'yoga_pants_milf'],
      outer: '天生光滑无毛的白虎肥美鼓包，肉感极佳，外唇饱满合拢成一线，阴蒂藏在软肉里、要拨开才摸得到',
      inner: '内部小穴呈偏侧弯曲的层叠螺旋肉纹，进入时必须顶开层层叠叠的温软肉褶，中段每一寸推进都有软肉从四面八方旋转包裹',
      cervix: '倒钩锁精型，宫口藏在弯道尽头，非要顺着螺旋顶进去才碰得到',
      perks: ['冠沟死锁', '一字马深喉腔'],
      reflex: '动情后内壁由浅向深层层浪涌吸附，如同无数张小嘴同时吸吮', tightness: 89, suction: 88,
    },
    {
      name: '回潮蚌', grade: '名器', exp: 'any', fit: [],
      outer: '粉艳外翻的蝴蝶形小阴唇，敏感度极高，轻轻摩挲就会充血泛红，毛发修剪得极短，阴蒂饱满到几乎探出唇外',
      inner: '内部是扇贝状密集软肉群，吸力惊人，一旦顶入深处便会自动贴合形成真空，中段的软肉会一层层错开又合上',
      cervix: '软唇吸附宫口，宫口常年湿热，高潮前就开始一吸一放',
      perks: ['秒潮喷泉', '宫口吮吸'],
      reflex: '高潮时内壁软肉连续数次痉挛收缩，伴随失控的潮吹把床单彻底浇透', tightness: 84, suction: 91,
    },
    {
      name: '绫纹', grade: '名器', exp: 'virgin', fit: ['sports_girl'],
      outer: '紧致到极点的窄缝，轮廓纤巧匀称，外唇薄而贴合，毛发干净，阴蒂小而敏感、颜色浅',
      inner: '内壁长着斜织网状的细密软刺颗粒与凸起肉棱，中段颗粒最密，每一次进出都全方位刮擦摩挲冠沟',
      cervix: '浅宫易顶型，宫口被颗粒磨得发烫，顶一次就缩一次',
      perks: ['冠沟死锁', '核心肌群绞杀'],
      reflex: '受激时内壁高频微颤痉挛，催精效果极强，稍微动两下就让人头皮发麻', tightness: 90, suction: 84,
    },
    {
      name: '锁珠', grade: '名器', exp: 'some', fit: ['gangster_sister', 'relapsed_mature_mom'],
      outer: '熟透的饱满玉鲍，外唇厚软微翻，色深带一层湿润的艳，毛发浓密柔软，阴蒂大而敏感、被含着就会发颤',
      inner: '中段每隔一小段就有一颗柔软的小肉珠，串成一列堵在肉道里，每顶过一次都要把珠子一颗颗推过去',
      cervix: '倒钩锁精型，宫口外缘厚实，被顶开后会咬住冠沟不放',
      perks: ['夹腿催精', '拔出挽留'],
      reflex: '抽送时那一列肉珠依次被顶开又弹回，高潮时整列同时收紧', tightness: 87, suction: 89,
    },
    {
      name: '一线月', grade: '极品名器', exp: 'virgin', fit: ['dance_girl', 'active_spirit_girl'],
      outer: '百里挑一的粉白一线天，软肉紧闭无缝，外唇薄得透光，毛发天生稀疏近乎白虎，阴蒂小巧粉嫩、敏感到一碰就整条腿发软',
      inner: '内部是滚烫丝滑的极窄肉道，紧致度近乎极限，初次纳入要顶着巨大的包裹阻力寸寸破开，中段没有缝隙可躲',
      cervix: '浅宫易顶型，宫口浅并且娇嫩，第一次被顶到会疼得掉眼泪',
      perks: ['冠沟死锁', '一字马深喉腔'],
      reflex: '全程高强度箍紧柱身不留缝隙，高潮时整条骚逼剧烈绞紧，连根部都被箍得死紧', tightness: 95, suction: 86,
    },
    {
      name: '同心环', grade: '极品名器', exp: 'any', fit: ['reformed_young_wife', 'relapsed_mature_mom'],
      outer: '肥厚饱满的极品玉鲍，触感温热软弹，外唇丰润合拢，毛发修剪得体、只留浅浅一层，阴蒂被软肉包裹着',
      inner: '内部天生多重同心圆肉环逐层递进，每往里挺入一寸就突破一层紧窄肉环的锁扣，中段的环与环之间蓄满温热黏液',
      cervix: '软唇吸附宫口，直到底部软嫩宫口主动贴上来吸住',
      perks: ['宫口吮吸', '温度滚烫'],
      reflex: '抽送时层层肉环交替收缩吮吸，高潮时所有肉环同时锁死，吸力恐怖', tightness: 92, suction: 92,
    },
    {
      name: '鸣潮', grade: '极品名器', exp: 'some', fit: ['sports_girl', 'yoga_pants_milf'],
      outer: '外软内窄的蜜壶形态，入口绵软温润，外唇肉感厚实、颜色是水润的粉，毛发细密柔软，阴蒂饱满到发亮',
      inner: '入口绵软，中段骤然收窄并布满密集波浪肉褶，动情时爱液泛滥成灾，稍微抽插便汁水四溅',
      cervix: '深渊吞吐型，宫口深而软，高潮时会自己一下一下地吞吐',
      perks: ['秒潮喷泉', '核心肌群绞杀'],
      reflex: '高潮时内部掀起连续数波强烈的波浪式痉挛绞紧，伴随着大股淫水失控喷涌', tightness: 88, suction: 95,
    },
    {
      name: '沉星涡', grade: '传说绝器', exp: 'any', fit: ['gangster_sister'],
      outer: '完美无瑕的粉白极品玉鲍，饱满软弹、温度滚烫，外唇厚润合拢成一道极浅的弧，毛发天生白虎、一根不生，阴蒂小巧精致',
      inner: '小穴中段之后环绕着一圈罕见的螺旋吸魂软肉涡，一旦重重顶入，内壁软肉便会自动呈螺旋状回旋缠绕、真空死锁',
      cervix: '倒钩锁精型，宫口藏在涡心最深处，每一次撞击都伴随深处的强烈吞吐吸吮',
      perks: ['秒潮喷泉', '冠沟死锁', '宫口吮吸'],
      reflex: '高潮时深处螺旋死锁并伴随强烈吞吐吸吮，堪称让人瞬间缴械', tightness: 97, suction: 97,
    },
    {
      name: '无涯涡', grade: '传说绝器', exp: 'some', fit: ['yoga_pants_milf', 'dance_girl'],
      outer: '熟到极致的丰润玉鲍，外唇厚软温润、色如浅霞，动情后整片泛起水光，毛发柔软浓密，阴蒂被含在厚唇里、蹭到就颤',
      inner: '入口松软得像没有门槛，中段却一层套一层地收窄，越深越窄，最后一段几乎要把人吸进去，软肉永远在往里卷',
      cervix: '深渊吞吐型，宫口深不见底，被顶到时整条小逼会跟着一起往下吸',
      perks: ['温度滚烫', '宫口吮吸', '拔出挽留'],
      reflex: '高潮时从最深处开始一圈圈向外收紧，像被整条肉道含着往上吞', tightness: 94, suction: 98,
    },
  ];
  const figurePool = [
    ['163cm · 45kg · C杯细腰蜜桃臀', '紧身短搭下胸型饱满挺翘，腰肢纤细一掐就软，臀腿曲线紧实弹手', '锁骨下方贴着精致小蝴蝶纹身贴，右耳骨带着细闪银钉', '只和前任有过一两次生涩经历，身体敏感度极高，稍微挑逗就耳根通红、呼吸急促', '安全期 ｜ 嘴上害羞推拒，动情后双臂主动搂紧脖子迎合'],
    ['160cm · 43kg · B杯娇小玲珑白幼瘦', '骨架纤细娇小，皮肤白得晃眼，聚拢内衣托得圆润饱满，双腿笔直纤长', '左脚踝系着红绳铃铛，后腰有一小枚半遮半掩的月牙纹身贴', '感情经历简单，极怕痒又极易动情，被摸到腰窝就会浑身发软颤抖', '安全期 ｜ 容易上头依赖人，情动时温顺听话任由摆布'],
    ['166cm · 49kg · D杯丰满长腿御姐', '身材高挑火辣，D杯胸乳丰盈沉甸甸，蜂腰长腿比例惊人，走起路来一颤一颤', '左大腿外侧有一朵暗色玫瑰纹身，肚脐戴着亮晶晶的锆石脐环', '懂点风情却没遇到过真正能喂饱她的人，一旦被彻底压住就痴迷得收不住', '安全期 ｜ 表面装得洒脱老练，到了紧要关头反而夹紧双腿求你别停'],
    ['158cm · 42kg · C杯微肉纯欲甜妹', '个头娇小却相当有料，奶白胸脯软糯饱满，小腹平坦温热，大腿肉感恰到好处', '手腕套着彩色小皮筋，耳垂戴着一对爱心银耳环，身上带着甜腻果茶香', '半生不熟的纯欲体质，稍微受激就汁水泛滥，高潮时眼角泛红挂着泪珠', '安全期 ｜ 嘴甜粘人，被哄开心了什么姿势都肯羞答答配合'],
    ['165cm · 47kg · C杯紧致健美辣妹', '常在街面跑动，腰腹紧致没有赘肉，翘臀浑圆挺拔，一双长腿在紧身裤下格外勾人', '右肩上纹着一行细小的英文花体字，左耳戴着金属圆环', '外强中干的敏感体质，平时大大咧咧，真被按进怀里亲吻时浑身紧绷随后迅速化成一滩水', '安全期 ｜ 吃软不吃硬，被强势拿捏后会主动贴上来索取'],
    ['162cm · 44kg · C杯雪肤细腰小妖精', '腰身软得像没骨头，雪白胸脯手感绵密，屁股圆润饱满，穿紧身裙时轮廓毕露', '小腹侧面贴着一枚小巧的爱心纹身贴，颈间系着黑色细绒颈链', '天生敏感多汁体质，耳边吹口气都会腿软，到了深处更是控制不住地夹紧痉挛', '安全期 ｜ 喜欢半推半就的拉扯感，动情后嗓音又甜又腻'],
  ];
  const outfitPool = [
    ['街头辣妹风', '短款露脐针织衫配高腰紧身鲨鱼裤', '黑色蕾丝聚拢半杯内衣与细带丁字裤', '衣着完整'],
    ['甜酷纯欲风', '修身短款机车皮衣配超短百褶裙与过膝黑丝', '暗红缎面软钢圈内衣配蝴蝶结低腰内裤', '衣着完整'],
    ['夜市烟火风', '紧身U领打底衫配洗水牛仔热裤与薄款肉丝', '肤色无痕美背内衣与纯棉蕾丝边三角裤', '衣着完整'],
    ['千禧Y2K风', '挂脖露背吊带背心配低腰微喇紧身裤', '白色纯欲前扣式内衣与透明网纱内裤', '衣着完整'],
    ['甜妹学院风', '收腰短款白衬衫配格纹百褶短裙与白丝长袜', '浅粉少女系软绵内衣与草莓印花内裤', '衣着完整'],
    ['慵懒御姐风', '单肩滑落紧身毛衣配开叉包臀短裙与黑丝连裤袜', '法式薄杯黑色半透蕾丝内衣套装', '衣着完整'],
  ];
  const statusPool = [
    [['耳垂', '后颈', '腰窝'], '喜欢被按在怀里一边捏着下巴亲吻一边耳语哄逗'],
    [['锁骨', '小腹', '大腿内侧'], '对半封闭空间的偷感刺激与强势壁咚毫无抵抗力'],
    [['耳廓', '乳尖', '臀峰'], '嘴上越逞强越喜欢被大手按住腰肢往深处要'],
    [['脖颈', '侧腰', '脚踝'], '喜欢带着体温的抚摸与事后被抱在腿上温存喂水'],
    [['肩头', '肚脐周围', '腿根'], '偏爱隔着丝袜或紧身衣物的磨蹭挑逗与眼神拉扯'],
    [['下颌', '后背', '敏感花心'], '被喊专属昵称夸奖时会害羞到极点并主动挺腰迎合'],
  ];
  const contrastPool = [
    '平时在街面上嘴快护短爱逞强，私下独处被搂进怀里时立刻脸红耳热、软着嗓子任你拿捏',
    '看着像个不食人间烟火的冷淡辣妹，熟了以后粘人又爱吃醋，半夜会发语音撒娇求陪',
    '人前大大咧咧跟谁都能接两句茬，真到了亲密关头却害羞得把脸埋进你颈窝里不敢抬头',
    '表面精明算账一分不让，认定你之后反而处处替你省钱、连私房小金库都肯掏出来给你花',
    '嘴上总拿玩笑试探推拉，一旦被你强势护在身后撑腰，眼神当场就化成了绕指柔',
    '在外头看着乖巧老实逆来顺受，关起门来动了情却比谁都主动大胆、缠着人不肯撒手',
  ];
  const lifePool = [
    ['解放路与金街一带兼职看店，晚班 17:00–23:30', '约3200元/月，每月10日发薪，偶尔接日结补贴', '住桥北合租小单间，下班常骑电驴绕夜市带份宵夜', '今晚下班后有空，可随时约她出来宵夜或转转'],
    ['场子里帮忙照看前台与收银，通常 15:00–23:00', '约3400元/月，底薪加小费提成，月底结算', '和闺蜜在老城租了两居室，平时上下班顺路拼车', '这会儿刚忙完手头活计，正有空搭话闲聊'],
    ['饮品甜点店轮班店员，早晚班交替', '约3000元/月，按月结薪，平时开销精打细算', '住南关老小区，晚上常去解放路或滨河散步透风', '再过半小时交班，约她去附近坐坐正好赶得上'],
    ['服装美甲小店学徒兼导购，13:00–22:00', '约3100元/月，每月15日发工资', '日常喜欢拍点穿搭短视频，常在金街和夜市出没', '店里这会儿清闲，只要叫她就能溜出来玩'],
  ];
  const stylePool = [
    '初见爱拿玩笑接话／熟了护短又粘人／有委屈被哄两句就好',
    '先打量来意再搭腔／混熟后主动留门留座／不喜欢别人爽约',
    '说话爽快不绕弯／熟了愿意聊家里和手头难处／被撑腰会记在心里',
    '表面慢热矜持／一旦聊投机就话多爱笑／私下极吃温柔体贴这一套',
  ];
  const bodyTagPool = [
    ['挑染碎发', '紧身短搭细腰', '白腻长腿'],
    ['高马尾甜妹', '锁骨蝴蝶贴', '饱满C杯'],
    ['微卷长发', '修身鲨鱼裤翘臀', '勾人桃花眼'],
    ['冷白皮', '露脐小吊带', '纤细脚踝'],
  ];

  // 1.5.0：职业流派与人生阶段专属池。流派认准之后，同一个从良少妇和同一个瑜伽裤人妻
  // 不该长着同一副身子、穿着同一套衣服、干着同一份活。按 archetype 优先挑，缺省再回落到通用池。
  const archetypePools = {
    active_spirit_girl: {
      figure: [
        ['161cm · 44kg · C杯紧致少女胴体', '刚从学校出来，腰细腿直，胸脯还在二次发育般挺翘，屁股小而圆', '锁骨下方贴着一枚蝴蝶纹身贴，耳骨上打了三颗钉', '只跟同龄的黄毛谈过两场，被摸到腰就腿软，嘴上还要硬撑', '安全期 ｜ 嘴上嚷着不许射里面，被干到发软又主动夹腰'],
        ['163cm · 46kg · C杯长腿太妹', '走路带风，鲨鱼裤下的臀线绷得笔直，小腹平坦，膝盖上还留着骑车擦伤', '脚踝一圈红绳铃铛，后腰一小片没洗干净的旧纹身', '很会撩但没真做过几次，第一次被撑开时哭得满脸都是泪', '安全期 ｜ 被按住亲吻时秒变呜咽发软，黏得甩不开'],
      ],
      outfit: [
        ['街头鬼火风', '露脐短T配紧身鲨鱼裤，跨坐在改装九号上', '聚拢少女内衣配低腰三角裤，或干脆真空', '衣着完整'],
        ['甜酷百褶风', '超短百褶裙配白丝长袜与厚底马丁靴', '浅粉前扣式内衣与草莓印花内裤', '衣着完整'],
      ],
      life: [
        ['台球厅摆球助教兼奶茶店顶班，16:00–02:00', '底薪加提成约2800元/月，常被黄毛借钱', '住桥北合租六楼步梯房，三个人分摊六百房租', '今晚刚下早班，正跨在电驴上刷抖音等人'],
        ['职校在读，周末在金街看店', '兼职日结一晚一百二到一百五', '宿舍熄灯前要回去，平时混夜市和台球厅', '这会儿偷溜出来，还有两个小时得回学校'],
      ],
      contrast: [
        '街头叼着电子烟炸街的叛逆小太妹，被按住亲吻时秒变呜咽发软，黏得甩不开',
        '在姐妹面前嘴最毒最横，单独被搂进怀里却连眼睛都不敢抬',
      ],
      status: [
        [['耳垂', '后颈', '腰窝'], '喜欢被按在电驴后座或包间里半公开地撩，越怕被熟人看见越湿'],
        [['锁骨', '膝盖擦伤', '大腿内侧'], '吃强硬的壁咚和命令式口吻，被叫着名字使唤时最听话'],
      ],
    },
    factory_shift_girl: {
      figure: [
        ['164cm · 48kg · C杯结实匀称', '长期站产线练出来的紧实小腿与挺翘屁股，防尘服一脱里头是紧身吊带', '手腕内侧一道烫伤旧疤，耳垂戴一颗廉价水钻', '谈过厂里两个男工，都只会草草了事，没被真正喂饱过', '安全期 ｜ 嘴上说攒钱要紧，被撩拨狠了会主动坐上来'],
        ['158cm · 45kg · B杯软糯小个子', '个子不高但肉长在该长的地方，腰软屁股圆，穿工装裤也压不住曲线', '没有纹身，只有指甲缝里洗不掉的机油印', '懂的不多，被夸两句就脸红，动情后却格外贪', '危险期 ｜ 求着必须戴套，最后关头又忍不住要'],
      ],
      outfit: [
        ['厂妹下班风', '白天蓝色防尘服，下班秒换亮片包臀短裙与破洞黑丝', '无痕肤色内衣配丁字裤，怕工装透印', '衣着完整'],
        ['夜场兼职风', '制服短裙配肉色丝袜，胸前别着工号牌', '聚拢半杯内衣与薄纱内裤', '衣着完整'],
      ],
      life: [
        ['宏达电子厂两班倒，白班 08:00–20:00', '到手约4200元/月，加班费另算，每月15日发', '住南园宿舍八人间，室友都上夜班时最清静', '今天轮到休息，正打算去金街逛逛'],
        ['白天厂里打螺丝，晚上KTV兼职', '厂里三千八，夜场一晚再加一百五到三百', '在南园和夜市之间来回跑，电驴是二手的', '晚上八点要去接班，现在有空吃口饭'],
      ],
      contrast: [
        '流水线上老实攒钱的打工人，关上门就渴着人疼，也极吃经济上的帮扶',
        '白天戴工牌一声不吭，夜里换上亮片裙就敢坐到大腿上调酒',
      ],
      status: [
        [['肩颈', '小腿肚', '手心'], '上了一整天产线，最喜欢被人从背后捏肩揉到腿，力气越大越舒服'],
        [['耳朵', '腰侧', '大腿根'], '吃小恩小惠和实质帮扶，被请一顿饭就肯把下班时间全留给你'],
      ],
    },
    reformed_young_wife: {
      figure: [
        ['163cm · 50kg · C杯产后丰熟', '生过孩子后胸脯更软更坠，小腹留下一道淡淡妊娠纹，腰却依然细，屁股圆得恰到好处', '脚踝旧刺青洗得发淡，锁骨下方贴着遮瑕膏盖住的半截玫瑰', '嫁人三年只有丈夫一个人，常年不在家，身子早就荒了', '安全期 ｜ 嘴上说不能对不起老公，身子比谁都诚实'],
        ['166cm · 52kg · D杯温婉少妇', '婚后丰腴了一圈，D杯乳肉软得托不住，腰窝深，走起路来臀波轻晃', '后腰旧纹身洗到只剩轮廓，戴着结婚戒指和一条细金链', '只经历过丈夫一个人，被换着花样弄就手足无措', '排卵危险期 ｜ 明知危险还是忍不住要，事后自己偷偷去买药'],
      ],
      outfit: [
        ['从良持家风', '温婉针织开衫配修身牛仔裤，锁骨处遮瑕膏没盖匀', '闷骚开档蕾丝内裤配无钢圈内衣', '衣着完整'],
        ['碎花长裙风', '碎花长裙配平底单鞋，肩上挎着买菜的布袋', '肤色无痕内衣与丁字裤', '衣着完整'],
      ],
      life: [
        ['在家带娃，顺带看一间小卖部', '店里月入三千上下，丈夫每月打回四千', '住在西环的商品房，白天公婆不在，孩子上幼儿园', '下午三点到五点家里没人，随时能来'],
        ['丈夫常年在外跑车，自己守着小店', '收入不稳定，靠丈夫按月打钱', '一个人带娃，晚上孩子睡了才有自己的时间', '今晚孩子早睡，能出来一会儿'],
      ],
      contrast: [
        '街坊眼里安分守己的从良媳妇，丈夫常年不在家，被撩拨两句就应下来、疯狂偷情索取',
        '家长群里最端庄的那个妈妈，婚房里被摸到腰就软得站不住',
      ],
      status: [
        [['腰窝', '锁骨遮瑕处', '大腿内侧'], '最怕被看见旧纹身，也最享受有人把它揭开亲吻'],
        [['后颈', '乳尖', '小腹妊娠纹'], '吃偷情感，越是孩子就在隔壁越是湿得厉害'],
      ],
    },
    yoga_pants_milf: {
      figure: [
        ['168cm · 54kg · D杯蜜桃臀熟妇', '常年普拉提练出的饱满臀线与紧致腰腹，瑜伽裤勒出清晰骆驼趾，胸型依旧挺翘', '耳后一颗小痣，后背没有纹身，只在腰侧有一处祛疤印', '婚后性生活规律却毫无滋味，身体敏感度被养得极高', '安全期 ｜ 车里、器材室、更衣间都能立刻湿透'],
        ['165cm · 51kg · C杯紧致轻熟', '生完孩子靠健身练回来的身材，腰细臀翘，穿高弹裤时臀沟分明', '手腕戴着运动手表，锁骨下方一片干净的皮肤', '见识过丈夫的全部套路，反而更渴望被人换个方式对待', '危险期 ｜ 嘴上算着日子，动情后什么都不管'],
      ],
      outfit: [
        ['瑜伽裤贵妇风', '高腰蜜桃臀紧身瑜伽裤配高弹运动背心与防晒衣', '无痕丁字裤配运动内衣', '衣着完整'],
        ['轻熟出街风', '修身针织连衣裙配长款风衣与细跟短靴', '法式薄杯蕾丝套装', '衣着完整'],
      ],
      life: [
        ['全职太太，每天上午普拉提、下午接娃', '家用靠丈夫生意，自己每月零花五六千', '住西环或金水湾的商品房，丈夫常年出差', '上午十点的课刚结束，还有两个小时空档'],
        ['开一间小美容工作室，兼做私教', '月入八九千，客源都是县城太太圈', '工作室里间有床，平时关起门没人打扰', '这会儿工作室没人，正闲着'],
      ],
      contrast: [
        '朋友圈晒健身带娃的端庄县城贵妇，实则空虚到极点，在车里或器材室被摸臀就腿软流水',
        '一身lululemon穿得体面讲究，被扯下裤腰时连挣扎都做得优雅',
      ],
      status: [
        [['臀峰', '骆驼趾', '后颈'], '穿紧身裤时被盯着看就能湿，最喜欢有人隔着裤子揉'],
        [['耳后', '腰侧', '大腿根'], '吃高级感和私密空间，车里、电梯、器材室最容易失守'],
      ],
    },
    gangster_sister: {
      figure: [
        ['170cm · 55kg · D杯凌厉熟艳', '个子高挑气场压人，胸腰臀比例凌厉，站姿带着常年镇场的松弛', '右肩到后背一整片过肩龙，左臂半甲寒梅，锁骨下一枚旧伤疤', '年轻时谁都不服，被真正压服过一次之后就再没遇到对手', '安全期 ｜ 只肯在彻底被制服时才软下来求人'],
        ['167cm · 53kg · C杯冷艳御姐', '瘦而有肉，穿真丝衬衫时胸线冷硬，腿长腰直，脚下永远是红底高跟', '左大腿根一朵黑玫瑰，耳骨两枚银环', '场子里男人都怕她，没人敢真把她按在床上', '安全期 ｜ 越是被强硬对待越是兴奋得发抖'],
      ],
      outfit: [
        ['江湖大姐风', '黑色修身真丝衬衫配高开叉包臀裙与红底高跟', '真空或黑色吊带袜', '衣着完整'],
        ['皮衣镇场风', '皮风衣配紧身内搭与长靴，手上戴着素圈戒指', '黑色蕾丝连体内衣', '衣着完整'],
      ],
      life: [
        ['盘下皇冠台球厅与一间棋牌暗场', '场上流水平账，月入两三万但风险大', '住在翡翠湾独栋，出门有人跟，家里常年空荡', '今晚场子里谈完事，正一个人待着'],
        ['替进去的前夫看管放贷档口', '收账抽成，手头现金多但不敢存银行', '住滨河的老房子，半夜常被电话叫走', '这会儿账房刚关门，有人敢来就敢见'],
      ],
      contrast: [
        '场子里说一不二、连混混都怕的江湖大姐，唯独在你面前卸下防备、跪伏承欢求狠狠要她',
        '张口就是“这事儿我说了算”，被按住手腕时连声音都软了三分',
      ],
      status: [
        [['后颈', '肩背龙纹', '腰'], '吃绝对强势，只有被彻底压住才肯放开自己'],
        [['耳骨', '大腿根黑玫瑰', '手腕'], '越是被当成普通女人对待，越容易失守'],
      ],
    },
    relapsed_mature_mom: {
      figure: [
        ['166cm · 56kg · E杯熟透丰腴', '熟到极致的肉感身段，E杯乳肉沉甸甸坠着，腰腹柔软，屁股丰腴饱满', '左腹一片暗红牡丹遮住剖腹产疤与旧情伤，眼角一颗风韵泪痣', '十几年只伺候过一个男人，荒了太久，一碰就泛滥成灾', '危险期 ｜ 明知不该还是求着别戴，说反正早过了生育年纪'],
        ['162cm · 54kg · D杯落魄美妇', '保养得宜却掩不住熟透的松软，胸脯饱满下垂，大腿丰腴温热', '手腕内侧一道浅浅旧疤，脚踝纹着一朵褪色的小花', '丈夫烂账跑路后彻底断了，身体空了两年', '安全期 ｜ 表面端庄懂礼，上床后比年轻小妹更懂伺候人'],
      ],
      outfit: [
        ['重操旧业风', '深V高开叉黑丝旗袍或紧身包臀制服裙', '黑色蕾丝吊带袜与无痕丁字裤', '衣着完整'],
        ['落魄持家风', '起球的针织衫配旧牛仔裤，围裙还没解', '洗到褪色的棉内衣与三角裤', '衣着完整'],
      ],
      life: [
        ['御指轩或皇家会所重操旧业接钟', '一钟两百到四百，好的时候月入上万', '和女儿租在桥北，白天在家做饭，晚上出门', '今晚刚换上衣服准备出门，还没走'],
        ['白天在夜市摆摊，夜里接私房', '摊子一天挣一百多，私房另算', '丈夫欠的债还剩十几万，债主隔三差五上门', '这会儿债主刚走，人还在发抖'],
      ],
      contrast: [
        '为还家里烂账被迫重操旧业的落魄美妇，表面端庄懂礼，上床后比年轻小妹更懂伺候人、汁水泛滥',
        '在女儿面前是撑着家的妈，关上门只想被人当女人疼一次',
      ],
      status: [
        [['眼角泪痣', '左腹牡丹纹', '乳根'], '最怕被问起这十几年怎么过的，被温柔对待反而先哭出来'],
        [['后颈', '腰腹松软处', '大腿内侧'], '吃被当成女人而不是母亲对待的感觉，越被夸越放得开'],
      ],
    },
    // 1.6.0：舞蹈女与体育生女。身段、穿搭、作息和敏感带都跟其余六个模板不同，
    // 练功房与田径场是她们的主场，所以反差面写成“镜前/场上”和“私下”的对照。
    dance_girl: {
      figure: [
        ['168cm · 47kg · C杯纤长韧带型', '常年练功拉出来的天鹅颈与薄背细腰，小腹平坦，腿长而直，膝盖内侧留着常年跪地压腿的红印', '脚踝系着一条褪了色的红绳，后腰有一小片跳舞时贴的碎钻贴纸', '只跟艺考班的同学处过一段，被按在把杆前展开时羞得全程闭着眼', '安全期 ｜ 对着镜子能放得很开，真到紧要关头反而一声不吭只会发抖'],
        ['166cm · 45kg · B杯清瘦薄肌', '身材薄得像纸片，锁骨深陷，腰一掐就到底，臀小而紧实，脚背拱起好看的弧线', '耳骨一枚银色小钉，锁骨下方贴着一枚蝴蝶纹身贴，脚趾涂着掉色的指甲油', '几乎没谈过恋爱，被夸一句身形好就能红到脖子根', '安全期 ｜ 嘴硬说练舞的人不怕疼，被撑到底还是会带着哭腔喊停'],
      ],
      outfit: [
        ['练功房私教风', '紧身吊带练功服配透肉白色练功袜与绑带软底舞鞋，外头套一件松垮卫衣', '无痕肉色安全裤配运动软杯，练功服里只有一层薄衬', '衣着完整'],
        ['课后街面风', '露脐短卫衣配灰色绑腿瑜伽袜与运动短裤，肩上挎着舞鞋袋', '前扣式运动内衣与蕾丝边三角裤', '衣着完整'],
      ],
      life: [
        ['县文化馆少儿舞蹈班带课，晚间在金街舞房兼职爵士', '按课时结算，一个月三千出头，寒暑假最忙', '住舞房附近的合租房，白天睡觉，晚上排到十点多', '这会儿刚下课，腿上还带着压完腿的酸'],
        ['艺考复读，白天在练功房泡一整天', '家里给生活费，自己接点商演补贴', '和两个同样复读的姑娘合租，镜子和把杆是自己装的', '练完这一段能歇两个小时'],
      ],
      contrast: [
        '镜子前把腰背绷得像只清冷白天鹅，被按在把杆上掰开腿时羞耻到极点，却又软得一点都不反抗',
        '台上跳得又飒又野，下了台话都说不利索，被夸两句就往人身后躲',
      ],
      status: [
        [['足弓', '脚踝', '蝴蝶骨'], '常年练功练出来的脚背和肩胛最经不起碰，被捏住脚心会整条腿发软'],
        [['大腿内侧筋膜', '后腰', '膝盖内侧'], '吃被按在镜子前、把杆边的半公开刺激，越怕被人看见越站不住'],
      ],
    },
    sports_girl: {
      figure: [
        ['170cm · 53kg · C杯运动蜜桃臀', '常年跑跳练出的清晰马甲线，肩背线条利落，屁股紧实上翘，小腿是爆发力型的修长线条', '锁骨下方晒出浅浅的运动背心印，手肘有旧擦伤，膝盖贴着运动胶布', '谈过一个同队的男生，嫌他不行，之后再没让人碰过', '危险期 ｜ 嘴上说训练期不能乱来，被撩狠了反而主动压上来'],
        ['168cm · 51kg · D杯健康小麦色', '胸型饱满挺拔，腰臀转折干脆，大腿肌肉紧实有弹性，跑完步整片皮肤泛着薄汗的光', '右肩胛纹了一行小字，脚踝戴着一只磨旧的护踝', '感情史简单，身体却敏感到被揉一揉大腿根就绷紧', '安全期 ｜ 好胜心强，被说不行就一定不服输地缠上来'],
      ],
      outfit: [
        ['田径场训练风', '高弹紧身运动抹胸配开叉田径短裤与白色中筒运动袜，脚上是跑旧的钉鞋', '高强度运动内衣配速干三角裤，跑完一身汗也不换', '衣着完整'],
        ['健身房助教风', '短款紧身背心配高腰鲨鱼骑行裤，脖子上挂着口哨', '无痕运动内衣与丁字裤', '衣着完整'],
      ],
      life: [
        ['县体校在读，周末在西环健身房当助教', '助教一节课八十，家里给生活费', '住体校宿舍，早晚绕体育场跑两圈，熄灯前得回去', '刚跑完晚课，还能在外面待一个小时'],
        ['一中体育特长生，兼带体能训练班', '带班一个月一千五，比赛拿了名次有奖金', '住家里，早上五点起来晨跑，晚上在滨河路夜跑', '这会儿刚跑完，正压腿'],
      ],
      contrast: [
        '场上跟一帮男生称兄道弟、说话比谁都糙，被按在器材室垫子上时却哭得连话都说不完整',
        '一身运动服晒得健康利落，谁都当她是哥们，只有关起门来才知道她有多会缠人',
      ],
      status: [
        [['马甲线小腹', '膝窝', '跟腱'], '跑完步浑身是汗的时候最敏感，被从背后抱住揉小腹会当场软下去'],
        [['紧绷臀峰', '运动袜里的脚心', '肩背肌肉'], '吃力气和胜负欲，越是被压在器械上比谁先撑不住越来劲'],
      ],
    },
  };
  const archetypeAliases = {
    现役精神小妹: 'active_spirit_girl', 转职厂妹: 'factory_shift_girl', 厂妹: 'factory_shift_girl',
    夜场妹: 'factory_shift_girl', 从良少妇: 'reformed_young_wife', 从良小妹: 'reformed_young_wife',
    寂寞少妇: 'reformed_young_wife', 瑜伽裤人妻: 'yoga_pants_milf', 县城人妻: 'yoga_pants_milf',
    黑帮大姐: 'gangster_sister', 江湖大姐: 'gangster_sister', 重操旧业熟妇: 'relapsed_mature_mom',
    美熟妇: 'relapsed_mature_mom', 单亲辣妈: 'relapsed_mature_mom',
    舞蹈女: 'dance_girl', 舞房舞蹈女: 'dance_girl', 艺考舞蹈女: 'dance_girl', 舞蹈生: 'dance_girl',
    练功房姑娘: 'dance_girl', 爵士舞女: 'dance_girl',
    体育生女: 'sports_girl', 体育生: 'sports_girl', 田径女: 'sports_girl', 体校生: 'sports_girl',
    健身助教: 'sports_girl', 运动系女生: 'sports_girl',
  };
  // 八个阶段之外的营生（快递驿站、汽修学徒、驾校助理……）用通用池，不硬塞进八个模板里。
  const genericPool = {
    figure: [
      ['162cm · 48kg · C杯匀称日常身材', '常年干活练出的结实腰腿，胸脯不算夸张但手感很软，屁股圆而有力', '身上没有纹身，掌心与指根有常年用力留下的薄茧', '谈过一两段普通恋爱，被认真对待时会格外投入', '安全期 ｜ 白天累了一整天，夜里反而格外黏人'],
      ['158cm · 45kg · B杯清瘦利落', '瘦但不柴，锁骨明显，腰细，腿型直，穿工作服也压不住身段', '手腕一道旧勒痕，耳垂没有耳洞', '经历不多，学得快，被夸会脸红', '非经期 ｜ 嘴上说忙，约她出来又总有空'],
    ],
    outfit: [
      ['打工日常风', '洗到褪色的工装外套配直筒牛仔裤，脚下一双耐走的鞋', '纯棉三角裤与无钢圈内衣，图省事', '衣着完整'],
      ['下班换装风', '下班后换成短款针织衫配包臀裙，头发重新扎过', '浅色蕾丝套装，只在有空的日子穿', '衣着完整'],
    ],
    life: [
      ['按班表轮班，早晚班交替', '月入两千八到四千，看当月提成与加班', '住在县城边上的合租房，通勤骑电驴十几分钟', '刚交完班，还有一两个小时自己的时间'],
      ['自己支了个小摊或小门面', '一天流水两三百，扣掉成本剩不了多少', '住处离摊子很近，收摊回去倒头就睡', '这会儿摊上没什么人，可以坐下说会儿话'],
    ],
    contrast: [
      '白天一身工装谁也不多看一眼，下了班捯饬起来完全是另一个人',
      '干活时话少手快，熟了以后话密得收不住，还爱管人',
    ],
    status: [
      [['肩颈', '手心', '小腿'], '累了一天最吃被人按肩揉腿，力气越大越舒服'],
      [['耳后', '腰侧', '脚踝'], '吃实打实的关心，一顿热饭比十句情话管用'],
    ],
  };

  const isPlaceholderText = (val, placeholders) =>
    typeof val !== 'string' || !val.trim() || placeholders.includes(val.trim());

  // 从她的经历描述里判断生涩还是有过几任。只认明确写出来的字眼，认不出就按“有过”处理，
  // 因为按标签乱猜更容易把纯洁人设写成熟透的。
  function meikiExperienceOf(text) {
    const value = typeof text === 'string' ? text : '';
    if (/处女|处子|未开苞|第一次|没做过|没谈过|生涩|一次都没有|还没被|未经人事/.test(value)) return 'virgin';
    return 'some';
  }

  // 名器选取：先按经历筛，再按流派筛，都不命中就退回全池。
  // 由调用方传入池子的哈希挑选函数，同一个人每次都挑到同一款，不会读一次换一款。
  function pickMeikiFor(archetype, experience, pick) {
    const tried = pool => (pool.length ? pool : meikiPool);
    const byExp = meikiPool.filter(piece => piece.exp === 'any' || piece.exp === experience);
    const byStage = byExp.filter(piece => piece.fit.length === 0 || piece.fit.includes(archetype));
    return pick(tried(byStage));
  }

  function countyArchetypeOf(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text) return '';
    if (Object.hasOwn(archetypePools, text)) return text;
    return archetypeAliases[text] ?? '';
  }

  // 周期文案 → 子宫栏的阶段值。旧档只写了 fertility_state 的自由文本，这里统一折算。
  function cycleStageOf(fertilityText) {
    const value = typeof fertilityText === 'string' ? fertilityText : '';
    if (/孕中/.test(value)) return '孕中期';
    if (/孕早期|^怀孕$|^有喜$|已(?:经)?(?:确认)?(?:怀孕|有喜|受孕)/.test(value.trim())) return '孕早期';
    if (/排卵日|高危日/.test(value)) return '排卵日高危';
    if (/排卵|危险期|易孕|易受孕/.test(value)) return '排卵易孕期';
    if (/经期|月经|来事|大姨妈/.test(value)) return '经期';
    return /安全期/.test(value) ? '安全期' : '未记录';
  }

  function conceptionChanceOf(stage) {
    return { 安全期: 6, 经期: 3, 排卵易孕期: 46, 排卵日高危: 76, 孕早期: 0, 孕中期: 0 }[stage] ?? null;
  }

  function fillCountyGirlProfile(girl) {
    const seedSource = (girl.id || 'girl') + '|' + (girl.name || '');
    let h = 2166136261;
    for (const ch of seedSource) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
    const pick = (pool, salt = 0) => pool[(Math.imul(h ^ (salt * 2654435761), 1664525) >>> 0) % pool.length];

    // 阶段是六个模板之一就用它的池；模型自己写了个别的营生，就保留原文并走通用池，不硬塞回模板。
    const declared = typeof girl.archetype === 'string' ? girl.archetype.trim() : '';
    const knownStage = countyArchetypeOf(declared);
    const archetype = knownStage || (declared && !isPlaceholderText(declared, ['未记录', '未知', '待观察'])
      ? declared.slice(0, 20) : countySuggestedArchetype(String(girl.id || 'girl'), ''));
    const pool = archetypePools[knownStage] || (knownStage ? genericPool : archetypePools[archetype] || genericPool);
    // 自定义营生直接当她的活计底子，不再拿通用文案盖过去。
    const customJob = !knownStage && archetype && !Object.hasOwn(archetypePools, archetype) ? archetype : '';

    const interaction_style = isPlaceholderText(girl.interaction_style, ['未记录', '未知', '待观察'])
      ? pick(stylePool, 1) : girl.interaction_style;
    const personality_contrast = isPlaceholderText(girl.personality_contrast, ['待解锁反差面', '待解锁', '未解锁', '未记录', '未知'])
      ? pick(pool.contrast, 12) : girl.personality_contrast;
    const body_tags = !Array.isArray(girl.body_tags) || !girl.body_tags.length ||
      (girl.body_tags.length === 1 && ['待偶遇扫描', '待观察', '未知'].includes(girl.body_tags[0]))
      ? pick(bodyTagPool, 3) : girl.body_tags;

    const [defWork, defIncome, defRoutine, defAvail] = pick(pool.life, 4);
    const dl = girl.daily_life || {};
    const daily_life = {
      work: isPlaceholderText(dl.work, ['未聊到', '未记录', '未知']) ? (customJob || defWork) : dl.work,
      income: isPlaceholderText(dl.income, ['未聊到', '未记录', '未知']) ? defIncome : dl.income,
      routine: isPlaceholderText(dl.routine, ['未聊到', '未记录', '未知']) ? defRoutine : dl.routine,
      availability: isPlaceholderText(dl.availability, ['未约定', '未聊到', '未记录', '未知']) ? defAvail : dl.availability,
    };

    const [defStyleName, defOuter, defInner, defStrip] = pick(pool.outfit, 5);
    const of = girl.outfit || {};
    const outfit = {
      style_name: isPlaceholderText(of.style_name, ['待偶遇扫描', '未知', '未记录']) ? defStyleName : of.style_name,
      outer_wear: isPlaceholderText(of.outer_wear, ['暂无在场小妹', '待偶遇扫描', '未知', '未记录']) ? defOuter : of.outer_wear,
      inner_secret: isPlaceholderText(of.inner_secret, ['未知', '待观察', '未记录']) ? defInner : of.inner_secret,
      strip_stage: isPlaceholderText(of.strip_stage, ['未知', '未记录']) ? defStrip : of.strip_stage,
    };

    const [defFigSum, defFig, defTattoo, defSexExp, defFert] = pick(pool.figure, 6);
    const bp = girl.body_profile || {};
    const body_profile = {
      ...bp,
      figure_summary: isPlaceholderText(bp.figure_summary, ['待观察', '未知', '未记录']) ? defFigSum : bp.figure_summary,
      figure: isPlaceholderText(bp.figure, ['待观察', '未知', '未记录']) ? defFig : bp.figure,
      tattoo_piercing: isPlaceholderText(bp.tattoo_piercing, ['待观察', '未知', '未记录']) ? defTattoo : bp.tattoo_piercing,
      sex_exp: isPlaceholderText(bp.sex_exp, ['未聊到', '待观察', '未知', '未记录']) ? defSexExp : bp.sex_exp,
      fertility_state: isPlaceholderText(bp.fertility_state, ['未告知', '待观察', '未知', '未记录']) ? defFert : bp.fertility_state,
    };

    const [defSensTags, defFetish] = pick(pool.status ?? statusPool, 7);
    const bs = girl.body_status || {};
    const body_status = {
      ...bs,
      sensitivity_tags: !Array.isArray(bs.sensitivity_tags) || !bs.sensitivity_tags.length ||
        (bs.sensitivity_tags.length === 1 && ['待试探', '未知', '待观察'].includes(bs.sensitivity_tags[0]))
        ? defSensTags : bs.sensitivity_tags,
      fetish_xp: isPlaceholderText(bs.fetish_xp, ['❓待试探解锁', '待试探解锁', '待试探', '未知', '未记录'])
        ? defFetish : bs.fetish_xp,
    };

    const mk = girl.meiki || {};
    const meikiUnset = isPlaceholderText(mk.name, ['未勘探（待上手开发）', '未勘探', '未鉴定', '未知']);
    // 已写过名器名就沿用那一款的三段解剖，只补她缺的字段；否则按流派与经历加权挑一款。
    const matchedMeiki = meikiPool.find(piece => mk.name && mk.name.includes(piece.name));
    const defMeiki = matchedMeiki || pickMeikiFor(knownStage || archetype, meikiExperienceOf(body_profile.experience_summary || body_profile.sex_exp), pool => pick(pool, 8));
    const meiki = {
      ...mk,
      name: meikiUnset ? defMeiki.name : mk.name,
      grade: isPlaceholderText(mk.grade, ['未鉴定', '未勘探', '未知']) ? defMeiki.grade : mk.grade,
      outer_shape: isPlaceholderText(mk.outer_shape, ['隔着紧身裤隐约可见饱满轮廓', '未勘探', '未知', '待观察']) ? defMeiki.outer : mk.outer_shape,
      inner_texture: isPlaceholderText(mk.inner_texture, ['尚未探入内部', '未勘探', '未知', '待观察']) ? defMeiki.inner : mk.inner_texture,
      cervix_trait: isPlaceholderText(mk.cervix_trait, ['深处宫口尚未被顶到', '未勘探', '未知', '待观察']) ? defMeiki.cervix : mk.cervix_trait,
      perk_tags: !Array.isArray(mk.perk_tags) || !mk.perk_tags.length ? defMeiki.perks : mk.perk_tags,
      climax_reflex: isPlaceholderText(mk.climax_reflex, ['待触发高潮后观测', '未勘探', '未知', '待观察']) ? defMeiki.reflex : mk.climax_reflex,
      tightness: meikiUnset && mk.tightness === 88 ? defMeiki.tightness : mk.tightness,
      suction: meikiUnset && mk.suction === 75 ? defMeiki.suction : mk.suction,
    };
    // 已保存的周期和风险优先。只有缺少新字段时才读取旧档里的周期描述。
    const wb = girl.womb || {};
    const cycle = wb.cycle_stage || cycleStageOf(girl.body_profile?.fertility_state);
    // 宫腔字段一律补全：模型只补半个对象、老档没有这一块，都按结构落回默认值，
    // 免得残缺血量/宫腔状态一路带进存档，之后每次写入都跟着报错。
    const womb = countySafeParse(WombSchema, {
      ...wb,
      cycle_stage: cycle,
      conception_chance: wb.conception_chance ?? conceptionChanceOf(cycle),
    });

    return {
      ...girl,
      archetype,
      interaction_style,
      personality_contrast,
      body_tags,
      daily_life,
      outfit,
      body_profile,
      body_status,
      meiki,
      womb,
      present: girl.present ?? Boolean(hasEncounterIdentity(girl)),
    };
  }

  const ActiveGirlSchema = ObjectSchema({
    social_state: z.unknown().optional().describe('旧档兼容字段'),
    physiology: ObjectSchema({
      cycle_phase: z.enum(['未告知', '经期', '非经期', '已确认怀孕']).catch('未告知').optional(),
      contraception: BriefNote(80),
      pregnancy_note: BriefNote(100),
    }).optional(),
    body_marks: StringList([]).transform(marks => marks.slice(0, 2).map(mark => mark.slice(0, 120))).optional(),
    present: LooseBoolean.optional().describe('当前是否有精神小妹在场'),
    id: LooseString('none').describe('当前小妹稳定ID，如 girl_dongbei_01'),
    name: LooseString('街头寻觅中…').describe('当前小妹姓名与外号'),
    dialect: DialectEnum.describe('当前小妹方言枚举：dongbei / zhongyuan / beijing / sichuan / cantonese / guangxi / mandarin / none（按每个人独立读取）'),
    dialect_label: LooseString('待偶遇触发').describe('人物口音显示标签，如普通话、京腔或河南话'),
    hometown: BriefNote(40).describe('人物籍贯，和说话口音独立保存'),
    dialect_override: DialectEnum.optional(),
    archetype: LooseString('').describe('职业流派与人生阶段。可用 active_spirit_girl 现役精神小妹 / factory_shift_girl 厂妹夜场妹 / reformed_young_wife 从良少妇 / yoga_pants_milf 瑜伽裤人妻 / gangster_sister 黑帮大姐头 / relapsed_mature_mom 重操旧业美熟妇 / dance_girl 舞房舞蹈女 / sports_girl 体校体育生女，也可直接写她实际的营生（如 快递驿站 / 汽修学徒 / 驾校助理）'),
    interaction_style: LooseString('未记录').describe('一行相处习惯：初见接话／熟了怎么相处／遇到分歧怎么处理'),
    daily_life: DailyLifeSchema,
    personality_contrast: LooseString('待解锁反差面').describe('表面社会人与床笫反差锚点'),
    body_tags: StringList(['待偶遇扫描']).describe('肉体记忆点词条列表'),
    affinity: ClampedNumber(0, 100, 0).describe('混熟度/好感度 0-100'),
    body_profile: BodyProfileSchema,
    outfit: OutfitStateSchema,
    meiki: MeikiSchema,
    womb: WombSchema,
    body_status: BodyStatusSchema,
    inner_voice: LooseString('（街角霓虹闪烁，走过去搭个讪或者换个场子转转，看看今晚能撞见哪路神仙小妹……）').describe('用她本地方言写出的实时淫乱/真实心声弹幕'),
  }).transform(fillCountyGirlProfile);

  // 已收集熟人图鉴条目子结构
  const RosterEntrySchema = ObjectSchema({
    snapshot: ActiveGirlSchema.optional().describe('最近一次在场的完整角色快照，重逢沿用'),
    name: LooseString('未知小妹'),
    daily_life: DailyLifeSchema.optional(),
    dialect: DialectEnum,
    dialect_label: LooseString('未知方言'),
    hometown: BriefNote(40),
    dialect_override: DialectEnum.optional(),
    archetype: LooseString('').describe('职业流派与人生阶段，与在场档案保持一致'),
    interaction_style: LooseString('未记录'),
    body_summary: LooseString(''),
    meiki_name: LooseString('未鉴定'),
    meiki_grade: LooseString('未鉴定'),
    affinity: ClampedNumber(0, 100, 20),
    dev_degree: ClampedNumber(0, 100, 0),
    orgasm_count: ClampedNumber(0, 9999, 0),
    creampie_count: ClampedNumber(0, 9999, 0),
    wechat_unlocked: LooseBoolean,
    last_location: LooseString('解放路鬼火夜市'),
    secret_note: LooseString('刚认识不久'),
  });

  // 朋友圈与私房福利动态子结构
  const MomentEntrySchema = ObjectSchema({
    id: LooseString('m_1'),
    girl_id: LooseString('none'),
    name: LooseString('小妹'),
    dialect: DialectEnum,
    time: LooseString('刚刚'),
    visibility_verified: z.boolean().optional(),
    private_only: LooseBoolean.describe('是否为仅哥哥可见的私密大尺度动态'),
    text: LooseString('').describe('朋友圈或私密动态配文（带角色方言口吻）'),
    photo: LooseString('').describe('配图/私房照的高色气画面细节描写'),
    comments: LooseString('').describe('闺蜜吃醋起哄或舔狗黄毛评论与她的回复'),
    thread: z.array(z.object({
      from: z.string().regex(/^girl_[a-z0-9_]+$/),
      to: z.string().regex(/^girl_[a-z0-9_]+$/).optional(),
      text: z.string().min(1).max(120),
    })).max(3).optional(),
    liked_by: z.array(z.string().regex(/^girl_[a-z0-9_]+$/)).max(3).optional(),
  });

  const turnMoney = z.number().int().positive().max(999999999999);
  const AccountLine = ObjectSchema({
    kind: z.enum(['gift','shared','support','expense','property','lease','income']).catch('expense'),
    amount: ClampedNumber(1,999999999999,1),
    person_name: BriefNote(80),
    time: BriefNote(40),
  });
  const TurnRequest = z.object({
    minutes: z.number().int().min(0).max(10080).optional(),
    space: z.enum(['L1', 'L2', 'L3']).optional(),
    zone_id: z.string().max(32).optional(),
    content_mode: z.enum(['SFW', 'NSFW']).optional(),
    mode_participants: z.array(z.string().regex(/^girl_[a-z0-9_]+$/)).max(20).optional(),
    present_ids: z.array(z.string().regex(/^girl_[a-z0-9_]+$/)).max(50).optional(),
    charges: z.array(z.object({
      id: z.string().regex(/^[a-z0-9_-]{1,32}$/).optional(),
      kind: z.enum(['gift', 'shared', 'support', 'expense']),
      amount: turnMoney,
      person: z.string().regex(/^girl_[a-z0-9_]+$/).optional(),
      note: z.string().max(80).optional(),
    })).max(24).optional(),
    earning: z.object({ kind: z.enum(['shift', 'sale', 'underworld']), amount: turnMoney, note: z.string().max(80).optional() }).optional(),
    job_complete: z.string().regex(/^[a-z0-9_]{1,32}$/).optional(),
    property: z.discriminatedUnion('action', [
      z.object({ action: z.literal('buy'), type: PropertyType }),
      z.object({ action: z.literal('sign'), type: LeaseType, amount: turnMoney }),
      z.object({ action: z.literal('share'), type: PropertyType.optional(), person: z.string().regex(/^girl_[a-z0-9_]+$/) }),
      z.object({ action: z.literal('renew') }),
      z.object({ action: z.literal('end') }),
    ]).optional(),
    contacts: z.array(z.string().regex(/^girl_[a-z0-9_]+$/)).max(10).optional(),
    event_seen: z.string().max(100).optional(),
    thread: z.object({
      origin: z.enum(['player', 'world']),
      summary: z.string().max(100),
      next_beat: z.string().max(100),
      countdown: z.number().int().min(1).max(6).optional(),
    }).optional(),
    moment: z.object({
      girl_id: z.string().regex(/^girl_[a-z0-9_]+$/),
      private_only: z.boolean().optional(),
      text: z.string().max(100).optional(),
      photo: z.string().max(100).optional(),
      comments: z.string().max(100).optional(),
    }).optional(),
  });

  const CountySchema = ObjectSchema({
    turn_request: TurnRequest.optional(),
    county_repair: z.object({ anchor: z.string(), commands: z.array(z.string()) }).optional(),
    event_queue: ObjectSchema({
      next: LooseString('').optional(),
      sequence: ClampedNumber(0, 999999, 0).optional(),
    }).optional(),
    world_ledger: ObjectSchema({
      turn: ClampedNumber(0, 999999, 0),
      threads: z.array(ObjectSchema({
        id: LooseString(), origin: z.enum(['player', 'world']).catch('world'),
        summary: LooseString(), next_beat: LooseString(), countdown: ClampedNumber(0, 9, 0),
      })).catch([]),
    }).optional(),
    scene: ObjectSchema({
      space_level: z.enum(['L1', 'L2', 'L3']).catch('L1').optional(),
      setup_pending: LooseBoolean.optional(),
      encounter_name_mode: z.literal('common').optional().catch(undefined),
      zone_id: LooseString('old').optional(),
      content_mode: z.enum(['SFW', 'NSFW']).catch('SFW').optional(),
      mode_participants: StringList([]).optional(),
      day: ClampedNumber(1, 999999, 1).optional(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
      county_name: LooseString('金河县').describe('所在县城名称'),
      location_id: LooseString('night_market').describe('当前地点稳定 ID，按目标地点提示更新'),
      location_name: LooseString('解放路·鬼火霓虹夜市'),
      spot: BriefNote(80),
      time_slot: LooseString('周五 21:40').describe('当前时间段'),
      vibe_note: LooseString(''),
      encounter_lock: LooseBoolean.describe('是否仍有互动人物在场，由脚本同步'),
      secondary_dialect: DialectEnum.optional(), // 旧档
    }),

    player: ObjectSchema({
      return_profile: z.lazy(() => ObjectSchema(Object.fromEntries(
        countyOpeningProfile.map(([key, , limit]) => [key, BriefNote(limit)]),
      ))).optional(),
      heat_level: ClampedNumber(0, 5, 0).describe('风声与通缉星级 0-5，抢劫走私销赃后随剧情推高'),
      black_market_rep: ClampedNumber(0, 100, 0).describe('地下黑市信誉，决定能不能赊货、能不能约到硬货'),
      contraband: z.array(z.object({
        id: z.string().regex(/^[a-z0-9_-]{1,32}$/).optional(),
        name: LooseString(''),
        qty: ClampedNumber(1, 9999, 1),
        risk: ClampedNumber(0, 5, 1).optional(),
        value: ClampedNumber(0, 999999999, 0).optional(),
      })).max(40).optional().describe('手里的违禁品、器械与待销赃物'),
      active_heist: z.union([z.null(), z.object({
        id: z.string().regex(/^[a-z0-9_-]{1,32}$/).optional(),
        kind: LooseString('').optional(),
        stage: z.enum(['scout', 'prepare', 'hit', 'escape', 'done']).optional(),
        target: LooseString('').optional(),
        note: LooseString('').optional(),
        started_turn: ClampedNumber(0, 999999, 0).optional(),
      })]).optional().describe('正在踩点或执行的高危行动进度'),
      assets: ObjectSchema({
        type: LeaseType.optional(),
        property: LooseString('').optional(),
        monthly_cost: ClampedNumber(0, maxMonthlyRent, 0),
        due_day: ClampedNumber(1, 999999, 1).optional(),
        occupants: StringList([]),
      }).optional(),
      custom_property_offers: z.record(CustomPropertyId, z.object({
        property: z.string().min(1).max(16), price: z.number().int().positive().max(999999999999), business: z.boolean(),
      })).optional(),
      properties: z.partialRecord(PropertyType, z.object({
        property: LooseString(),
        purchase_price: z.number().int().positive().max(999999999999),
        reconciled_from: z.object({label:z.string().max(80),time:z.string().max(40)}).optional(),
        occupants: StringList([]),
      })).optional(),
      group_payments: z.array(z.object({
        id: z.string().regex(/^[a-z0-9_-]{1,28}$/),
        groupId: z.string().regex(/^group_[a-z0-9_-]{1,64}$/i),
        amount: z.number().int().min(2).max(999999999999),
        at: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      })).optional().describe('插件随身机随扣款保存的群红包凭证'),
      phone_book: z.object({
        companies:z.record(z.string(),z.unknown()).optional(),economy:z.unknown().optional(),
        receipts:z.record(z.string(),z.unknown()).default({}),
        contacts:z.record(z.string(),z.unknown()).default({}),
        groups:z.record(z.string(),z.unknown()).default({}),
      }).optional(),
      phone_gifts: z.array(z.object({
        id: z.string().regex(/^[a-z0-9_-]{1,32}$/),
        personId: z.string().regex(/^girl_[a-z0-9_]+$/),
        amount: turnMoney,
        kind: z.enum(['gift','transfer']),
        status: z.enum(['pending','accepted','returned']),
        at: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      })).optional(),
      life_jobs: z.record(z.string().regex(/^[a-z0-9_]{1,32}$/),z.object({
        acceptedTurn: z.number().int().nonnegative(),
        acceptedFloor: z.number().int().nonnegative().optional(),
        completedTurn: z.number().int().nonnegative().optional(),
      })).optional(),
      account_history: z.preprocess(
        raw => Array.isArray(raw) ? raw.filter(item => item && typeof item === 'object' && !Array.isArray(item)).slice(-200) : raw,
        z.array(AccountLine).max(200),
      ).optional(),
      market_transactions: z.array(z.object({
        id: z.string().regex(/^[a-z0-9_-]{1,32}$/),
        mode: z.enum(['pay','earn']),
        amount: z.number().int().min(1).max(1000000),
        label: z.string().min(1).max(40),
        turn: z.number().int().nonnegative().max(999999).optional(),
      })).optional(),
      receipt: ObjectSchema({
        shown: z.boolean().optional(),
        turn: ClampedNumber(0, 999999, 0),
        spent: ClampedNumber(0, 999999999999, 0),
        earned: ClampedNumber(0, 999999999999, 0),
        reason: LooseString('').optional(),
        lines: z.preprocess(raw => Array.isArray(raw) ? raw.filter(line =>
          ['gift','shared','support','expense','property','lease'].includes(line?.kind)) : [], z.array(AccountLine)).optional(),
      }).optional(),
      cash: ClampedNumber(0, 999999999999, 1280).describe('兜里零花钱（元），可请喝奶茶、开台球VIP包厢、打赏主播、买车买房包养小妹'),
      stamina: ClampedNumber(0, 100, 100).describe('精力/腰力值 0-100'),
      items: StringList(['华子半包', '九号改装电驴钥匙', '草莓味超薄001一盒']).describe('随身撩妹道具'),
    }),

    active_girls: z.preprocess(raw => Object.fromEntries(
      Object.entries(ObjectInput(raw))
        .filter(([id, person]) => /^girl_[a-z0-9_]+$/i.test(id) && person && typeof person === 'object' && !Array.isArray(person))
        .map(([id, person]) => [id, withPresetIdentity(id, person)])
    ), z.record(z.string(), ActiveGirlSchema))
      .describe('本轮互动人物，键为各人的稳定 ID，可同时保存多人'),

    collection: ObjectSchema({
      unlocked_dialects: ObjectSchema({
        dongbei: LooseBoolean.describe('是否已收集东北官话精神小妹'),
        zhongyuan: LooseBoolean.describe('是否已收集河南中原官话精神小妹'),
        beijing: LooseBoolean.describe('是否已收集北京官话精神小妹'),
        sichuan: LooseBoolean.describe('是否已收集四川川渝精神小妹'),
        cantonese: LooseBoolean.describe('是否已收集广州粤语精神小妹'),
        guangxi: LooseBoolean.describe('是否已收集广西南普桂柳精神小妹'),
        mandarin: LooseBoolean.describe('是否已结识原本说普通话的人物'),
      }),
      total_encountered: ClampedNumber(0, 999, 0).describe('累计偶遇精神小妹人数'),
      recent_archetypes: StringList([]).optional().describe('旧版流派记录'),
      recent_styles: StringList([]).describe('最近四次的相处习惯，用来避开重复'),
      roster: z.preprocess(PersonRecordInput, z.record(z.string(), RosterEntrySchema)).describe('已结识的精神小妹通讯录与名器图鉴'),
      removed_presets: StringList([]).optional().describe('当前存档已删除屏蔽的预设人物 ID 列表'),
      profile_locks: z.preprocess(PersonRecordInput, z.record(z.string(), StringList([]))).optional().describe('档案锁：人物 ID → 已上锁的档案分组 identity/look/meiki/life/temper/outfit'),
      moments: z.preprocess(val => Array.isArray(val) ? val.slice(-6) : [], z.array(MomentEntrySchema)).optional().describe('朋友圈与私房福利动态列表，最多保留最新6条'),
    }),
  });

  function migrateCast(raw) {
    const state = ObjectInput(raw);
    if (!Object.hasOwn(state, 'active_girls') && Object.hasOwn(state, 'active_girl')) {
      const girl = countySafeParse(ActiveGirlSchema, state.active_girl);
      return { ...state, active_girls: girl?.present && hasEncounterIdentity(girl) ? { [girl.id]: girl } : {} };
    }
    return state;
  }

  const Schema = z.preprocess(raw => {
    const state = migrateCast(raw);
    const roster = state.collection?.roster;
    if (!roster || !state.active_girls) return state;
    const current = Object.fromEntries(Object.entries(ObjectInput(state.active_girls)).map(([id, girl]) => {
      const prior = Object.hasOwn(roster, id) ? roster[id]?.snapshot : null;
      if (!prior || !girl || typeof girl !== 'object') return [id, girl];
      const combined = { ...prior, ...girl };
      for (const key of ['daily_life', 'body_profile', 'outfit', 'meiki', 'womb', 'body_status', 'social_state', 'physiology']) {
        if (prior[key] && girl[key]) combined[key] = { ...prior[key], ...girl[key] };
      }
      if (prior.body_profile?.sexual_history && girl.body_profile?.sexual_history) {
        combined.body_profile.sexual_history = { ...prior.body_profile.sexual_history, ...girl.body_profile.sexual_history };
      }
      return [id, combined];
    }));
    return { ...state, active_girls: current };
  }, CountySchema);
  const isAutoContrast = value =>
    isPlaceholderText(value, ['待解锁反差面', '待解锁', '未解锁', '未记录', '未知']) ||
    contrastPool.includes(String(value || '').trim()) ||
    // 按职业阶段自动挑的反差面也算自动生成，第一次真正解锁时可以被正文改写。
    Object.values(archetypePools).some(pool => pool.contrast.includes(String(value || '').trim()));

  return { Schema, ObjectInput, hasEncounterIdentity, withPresetIdentity, assignEncounterDialect, migrateCast, ActiveGirlSchema, DailyLifeSchema, OutfitStateSchema, BodyProfileSchema, BodyStatusSchema, MeikiSchema, WombSchema, SexualHistorySchema, isAutoContrast, TurnRequest, dialects, inferDialect };
}
const presetPeople = {"girl_sichuan_lin_yaqi":{"name":"林雅琪","dialect":"sichuan","dialect_label":"川渝·自贡","place":"皇冠台球厅","figure_summary":"158cm · 42kg · B杯娇小纤细洛丽塔","figure":"偏瘦娇小，靠加厚海绵内衣挤出深邃B罩杯白腻乳沟，细白腰肢，双腿套着破洞白色渔网袜"},"girl_sichuan_zhou_yurou":{"name":"周雨柔","dialect":"sichuan","dialect_label":"川渝·泸州","place":"龙腾足疗","figure_summary":"160cm · 40kg · A杯骨感柔弱","figure":"瘦得见骨，单薄娇小的A罩杯嫩乳（空荡未穿内衣），手腕锁骨骨节凸出，双腿套着超薄连裤黑丝"},"girl_sichuan_chen_mengyao":{"name":"陈梦瑶","dialect":"sichuan","dialect_label":"川渝·宜宾","place":"老棉纺厂家属区","figure_summary":"165cm · 49kg · C杯挺拔修长御姐","figure":"港风御姐骨相，一米六五黄金比例，紧身工装背心下勒出挺拔坚挺的C罩杯曲线，腰肢柔韧修长，双腿紧致笔直"},"girl_sichuan_tang_shihan":{"name":"唐诗涵","dialect":"sichuan","dialect_label":"川渝·成都","place":"金街奶茶店","figure_summary":"160cm · 47kg · C杯纯欲微肉极品甜妹","figure":"纯欲微肉极品身段，腰细胯宽，一对饱满挺拔的大C罩杯雪乳随着走动剧烈晃荡，大腿软白滑嫩，小腿裹着白色过膝袜"},"girl_sichuan_su_zixuan":{"name":"苏梓萱","dialect":"sichuan","dialect_label":"川渝·自贡","place":"夜巴黎酒吧","figure_summary":"157cm · 43kg · B杯纯净如白山茶","figure":"娇嫩无瑕的少女身材，未受半点风尘玷污的冷白凝脂，紧绷白衬衫下包裹着纯天然紧实娇小的B罩杯白兔（粉嫩如樱花细小乳晕），双腿光洁柔嫩无暇"},"girl_sichuan_song_siyuan":{"name":"宋思媛","dialect":"sichuan","dialect_label":"川渝·成都","place":"夜色爵士清吧","figure_summary":"167cm · 50kg · D杯冷艳长腿旗袍狐","figure":"冷白皮绝美黄金身段，黑色露背旗袍下一路深V开到腰窝以下，大片雪白滑腻蝴蝶骨，饱满挺翘的纯天然D罩杯酥胸（真空无内衣），高开叉露出笔直圆润的雪白长腿"},"girl_zhongyuan_han_yutang":{"name":"韩予棠","dialect":"zhongyuan","dialect_label":"河南·开封","place":"云顶江景壹号","figure_summary":"161cm · 44kg · C杯白嫩紧致少女胴体","figure":"白嫩紧致，C杯不算大但形状极好，腰细得一掐就软，屁股小而翘，腿直。"},"girl_zhongyuan_shen_xiulian":{"name":"沈秀莲","dialect":"zhongyuan","dialect_label":"河南·开封","place":"云顶江景壹号","figure_summary":"166cm · 54kg · E杯丰乳肥臀沙漏型","figure":"E杯丰乳肥臀的沙漏型身材，腰不算细但收得利落，屁股丰腴，腿型修长，皮肤是灶台边熏出来的暖白。"},"girl_suzhou_lu_man":{"name":"陆曼","dialect":"mandarin","dialect_label":"江苏·苏州（普通话）","hometown":"江苏·苏州","place":"锦西公寓","figure_summary":"165cm · 51kg · C杯饱满蜜桃臀","figure":"极品腰臀比62cm/94cm，单日环太湖268公里虐出的高弹紧实翘臀与饱满修长玉腿，水滴C杯天然胸，腹部平坦且核心力量惊人"}};
// 开场白里写好的完整档案：预设人物第一次登场时按这份表建档，不让模型即兴改写。
const presetProfiles = {"girl_dongbei_ren_xiaoman":{"name":"任小满","dialect":"dongbei","dialect_label":"东北·鞍山","interaction_style":"嘴硬心软自来熟／爱骑电驴带着哥哥兜风／被夸身材或撑腰就秒变黏人精","personality_contrast":"街头叼电子烟炸街的飒爽机车小太妹，进了包厢被按住亲时浑身发软、带着哭腔求轻点","body_tags":["挑染冰蓝短发","紧绷白腻大腿根","腰窝小巧蝴蝶纹身"],"body_profile":{"figure_summary":"168cm · 48kg · C+杯紧实长腿腰精","figure":"高挑紧致的机车辣妹身材，饱满挺拔的C+杯浑圆奶子（浅粉乳晕），没有赘肉的紧绷腰窝配圆润翘臀，一双大长腿又直又白","tattoo_piercing":"后腰窝纹着一只展翅蓝蝴蝶、右侧锁骨下方一行小英文；左耳三颗银色耳骨钉","sex_exp":"只跟前任边缘蹭过两次的半生手，表面嘴硬懂得多，实则里头紧得要命、一被插深就哭腔求饶的秒潮体质","fertility_state":"⚠️ 排卵危险期 ｜ 嘴上嚷嚷必须戴套，被干爽了会夹着腰求你内射灌满"},"daily_life":{"work":"客运站便利店替班 & 球厅兼职","income":"约3400元/月，常缺钱改车买衣服","routine":"住桥北合租房，夜里爱骑电驴去解放路夜市晃悠","availability":"周五21:18刚下班，正要骑车回老城"},"outfit":{"style_name":"机车辣妹风","outer_wear":"敞怀黑色短款机车皮衣，紧身白色低胸小吊带配超短牛仔热裤、过膝长靴","inner_secret":"黑色细绳蕾丝丁字裤与聚拢前扣胸贴","strip_stage":"皮衣敞开，低胸吊带勒出深邃乳沟"},"body_status":{"arousal":22,"shame":10,"sensitivity_tags":["后腰蝴蝶纹身","耳垂","大腿内侧"],"fetish_xp":"电驴后座贴背摸腰、半公开场合按在车座后入","current_react":"长腿跨在车座上紧绷，盯着你看的眼神发亮","posture":"跨坐改装电驴拍后座邀你"},"inner_voice":"（哎呀妈呀，这帅哥长得也太板正了！穿得干净又有派头，比街上那帮虎了吧唧的黄毛强一万倍，待会儿让他坐后座抱紧我腰，美死我算了！）","meiki":{"name":"玉扣","grade":"良器","outer_shape":"窄小粉润的紧致蜜穴，热裤下轮廓饱满弹手","inner_texture":"遍布细密肉环，抽出时嫩肉主动外翻咬住柱身","climax_reflex":"高潮时穴口锁死般剧烈收缩，双腿夹紧腰腹","tightness":90,"suction":84,"wetness":20,"dev_degree":0,"orgasm_count":0,"creampie_count":0,"cervix_trait":"浅宫易顶型，宫口又小又浅，被顶到就整条背脊一弹、腿根跟着发抖","perk_tags":["冠沟死锁","秒潮喷泉"]},"archetype":"active_spirit_girl","womb":{"cycle_stage":"排卵易孕期","womb_temp":"37.4℃ 宫口微张发烫","semen_volume":0,"fill_rate":0,"conception_chance":48,"pregnancy_state":"未受孕","womb_react":"小腹里隐隐发胀发热，骑电驴颠一下都能感觉到深处在跳"},"id":"girl_dongbei_ren_xiaoman","affinity":0},"girl_zhongyuan_xu_nan":{"name":"许楠","dialect":"zhongyuan","dialect_label":"豫·洛阳","interaction_style":"表面温柔会照顾人／打台球时爱贴身手把手教／私底下对哥哥言听计从","personality_contrast":"台球厅里端庄能干的晚班御姐，关上包厢门被揉捏时耳根通红、软着身子任你摆布","body_tags":["大圈银耳环","饱满D杯雪白乳沟","圆润紧翘蜜桃臀"],"body_profile":{"figure_summary":"166cm · 49kg · D杯丰乳肥臀肉感尤物","figure":"极品肉感沙漏身材，一对呼之欲出的D杯雪白水滴巨乳（软糯弹手、粉嫩乳尖微翘），细腰下是浑圆肥美的蜜桃臀，黑丝包裹的大腿肉感十足","tattoo_piercing":"左侧大腿根内侧贴着一小枚红色爱心纹身贴（掀开短裙才看得见）；双耳戴大圈银耳环","sex_exp":"谈过一次短暂恋爱，已经有半年空窗期，身体早就渴着男人摸，一碰胸口和腿心就会泛滥湿透的易孕体质","fertility_state":"⚠️ 易孕危险期 ｜ 害羞不敢提戴套，被按在台球桌上顶入宫口时会主动迎合求中出"},"daily_life":{"work":"皇冠台球厅晚班前台兼助教","income":"底薪加提成约4200元/月","routine":"与邓阿桃在桥北合租，下班常吃夜市烤冷面","availability":"周五22:08正要上二楼球厅靠窗包厢"},"outfit":{"style_name":"球厅擦边助教风","outer_wear":"深V领紧身黑针织衫配包臀皮短裙、黑丝高跟","inner_secret":"酒红色半杯蕾丝内衣配同色开档珍珠内裤","strip_stage":"俯身时深V领口大敞，雪白软肉晃眼"},"body_status":{"arousal":25,"shame":18,"sensitivity_tags":["锁骨","D杯胸口软肉","黑丝大腿根"],"fetish_xp":"台球桌前从身后贴身架杆揉胸、包厢呢绒球桌后入","current_react":"帮你提箱子时胸口剧烈起伏，耳根泛红不敢直视","posture":"站在桌边微俯身冲你浅笑"},"inner_voice":"（这哥刚盯俺胸口瞅那两眼，看得俺腿根都有些发软了……二楼包厢刚空出来，要是能哄他上楼单独打两杆，中不中让他手把手从后头抱着俺教？）","meiki":{"name":"同心环","grade":"极品名器","outer_shape":"肥厚饱满的极品玉鲍，黑丝与珍珠内裤下温热多汁","inner_texture":"天生多重同心圆肉环逐层递进，深处软嫩宫口主动贴合","climax_reflex":"抽插时层层肉环交替收缩吮吸，高潮时所有肉环同时锁死","tightness":90,"suction":92,"wetness":28,"dev_degree":0,"orgasm_count":0,"creampie_count":0,"cervix_trait":"软唇吸附宫口，位置偏浅，被顶开会主动含住不放","perk_tags":["宫口吮吸","温度滚烫"]},"archetype":"factory_shift_girl","womb":{"cycle_stage":"排卵易孕期","womb_temp":"37.3℃ 温热软唇微开","semen_volume":0,"fill_rate":0,"conception_chance":48,"pregnancy_state":"未受孕","womb_react":"空窗半年多，小腹一被按住就自发地一下一下收紧"},"id":"girl_zhongyuan_xu_nan","affinity":0},"girl_sichuan_deng_tao":{"name":"邓阿桃","dialect":"sichuan","dialect_label":"川渝·成都","interaction_style":"自来熟小辣椒／爱跟姐妹抢哥哥注意力／撒起娇来尾音软糯要命","personality_contrast":"街面上嘴凶爱起哄的奶茶店甜妹，被按在怀里亲嘴时腿根发软、主动盘腰索取","body_tags":["盈盈一握白腻细腰","粉色舌钉微闪","灰丝包裹的匀称小腿"],"body_profile":{"figure_summary":"159cm · 41kg · C杯娇小纤瘦漫画腿","figure":"娇小玲珑的纤瘦身材，皮肤白得像牛奶，一手刚好握满的C杯坚挺嫩乳，盈盈一握的蚂蚁腰配紧致小巧的蜜桃臀，灰丝小腿匀称笔直","tattoo_piercing":"粉嫩舌尖打着一颗银色小舌钉（接吻口交时专磨冠沟）、小腹下方贴着粉色魅魔淫纹贴","sex_exp":"纯正处女（平时爱跟姐妹聊骚吹牛装老手，实则连真家伙都没吃过，穴口紧窄如一线天，极易被调教成喷水小母狗）","fertility_state":"安全期 ｜ 仗着安全期胆子贼大，被破处开发后会主动缠着你无套内射"},"daily_life":{"work":"中专毕业后在金街奶茶店上班","income":"约2800元/月，总不够买新裙子","routine":"下班就去球厅找许楠混着玩，爱刷抖音帅哥","availability":"周五22:08已下班，准备跟许楠上球厅玩"},"outfit":{"style_name":"甜辣露脐辣妹风","outer_wear":"紫色露脐短卫衣配超短百褶裙、字母灰丝袜","inner_secret":"粉色草莓印低腰纯棉小内裤（已微湿）","strip_stage":"短卫衣上缩露出一截白嫩小蛮腰与肚脐"},"body_status":{"arousal":20,"shame":12,"sensitivity_tags":["小蛮腰","带舌钉的舌尖","灰丝脚踝"],"fetish_xp":"当着闺蜜面在桌下用丝袜脚蹭你大腿根、舌钉深度口交","current_react":"咬着吸管露出舌钉冲你放电，灰丝小腿轻轻晃荡","posture":"靠着栏杆挺起胸口冲你眨眼"},"inner_voice":"（哦豁，这帅哥巴适得板！许楠那家伙眼睛都看直了，不行，我娃得搞快点儿先把他微信加上，待会儿上楼坐他怀里头！）","meiki":{"name":"浅湾","grade":"凡品","outer_shape":"粉嫩微翘的小巧唇瓣，未经历事的一线窄缝","inner_texture":"入口生着一圈敏感细腻的软肉褶，刚顶入那两寸箍得极紧","climax_reflex":"高潮时入口肉环高频颤抖夹吸，灰丝小腿控制不住打颤","tightness":94,"suction":78,"wetness":18,"dev_degree":0,"orgasm_count":0,"creampie_count":0,"cervix_trait":"浅宫易顶型，宫口娇嫩未开，第一次被顶到会疼得整个人弹起来","perk_tags":["冠沟死锁","拔出挽留"]},"archetype":"active_spirit_girl","womb":{"cycle_stage":"安全期","womb_temp":"37.1℃ 紧凑未开","semen_volume":0,"fill_rate":0,"conception_chance":3,"pregnancy_state":"未受孕","womb_react":"宫腔紧得几乎没有空隙，什么都还没被放进去过"},"id":"girl_sichuan_deng_tao","affinity":0},"girl_beijing_zhao_xiaoxian":{"name":"赵小弦","dialect":"beijing","dialect_label":"京·南城","interaction_style":"一口一个您拿腔拿调逗人／颜控得厉害，还护短／进屋关上门就主动往怀里钻","personality_contrast":"嘴上贫嘴傲娇的京腔小妖精，单间门一锁就勾着脖子浪叫、骨头都酥在床上","body_tags":["锁骨红玫瑰纹身","真空T恤下的浑圆凸起","笔直晃眼的大白腿"],"body_profile":{"figure_summary":"167cm · 46kg · D杯真空长腿私房模","figure":"私房擦边模特级的惹火身材，没穿内衣的D杯浑圆软乳随着走动剧烈晃荡，腰肢柔韧、臀型挺翘饱满，一双光溜溜的大白腿又长又滑腻","tattoo_piercing":"左锁骨下方纹着一朵妖艳红玫瑰、右侧臀峰上方有一小枚蝴蝶遮疤纹身；肚脐戴着水钻脐环","sex_exp":"只被前任草草弄过两次从未体会过真高潮，嘴上很贫，什么话都说的出来，但身体其实敏感怕痒、一被顶到底就会失控潮吹的极品尤物","fertility_state":"⚠️ 排卵危险期 ｜ 刚洗完澡屋里没备套，被按在单人床上磨蹭两下就会半推半就让你无套顶进去"},"daily_life":{"work":"青禾照相馆修图兼私房擦边模特","income":"底薪加约拍约4500元/月","routine":"独居桥北三楼单间，下午才去金街上班","availability":"周六上午刚洗完澡在家，下午才去店里"},"outfit":{"style_name":"居家真空男友衬衫风","outer_wear":"洗得发软的宽大黑色男友风T恤，堪堪遮到大腿根","inner_secret":"完全真空未着寸缕，刚涂完蜜桃身体乳","strip_stage":"真空凸点若隐若现，下摆随时会走光"},"body_status":{"arousal":28,"shame":20,"sensitivity_tags":["锁骨玫瑰纹身","胸前嫣红乳尖","光滑大腿根"],"fetish_xp":"真空穿大T恤引诱、在出租屋全身镜前被从身后抱起来猛干","current_react":"呼吸带蜜桃甜香，T恤下两点随呼吸轻轻挺立","posture":"斜倚半开的门框握着螺丝刀睨着你"},"inner_voice":"（哎哟喂，对门新搬来这么个大帅哥？瞧他盯着我腿看的眼神儿……得嘞，今儿这门锁坏得可太是时候了，先把人哄进屋里再说！）","meiki":{"name":"鸣潮","grade":"极品名器","outer_shape":"外软内窄的吸魂蜜壶，真空T恤下泛着蜜桃甜香","inner_texture":"入口绵软多汁，深处骤然收窄并布满密集波浪肉褶","climax_reflex":"高潮时内部掀起连续波浪式痉挛绞紧，伴随失控潮吹喷涌","tightness":86,"suction":96,"wetness":30,"dev_degree":0,"orgasm_count":0,"creampie_count":0,"cervix_trait":"深渊吞吐型，宫口藏在波浪肉褶最深处，要顶到底才碰得到","perk_tags":["秒潮喷泉","温度滚烫"]},"archetype":"active_spirit_girl","womb":{"cycle_stage":"排卵易孕期","womb_temp":"37.5℃ 宫口湿润发紧","semen_volume":0,"fill_rate":0,"conception_chance":50,"pregnancy_state":"未受孕","womb_react":"刚洗完澡，小腹里热得发懒，碰一下就一阵阵往里缩"},"id":"girl_beijing_zhao_xiaoxian","affinity":0},"girl_sichuan_lin_yaqi":{"name":"林雅琪","dialect":"sichuan","dialect_label":"川渝·自贡","interaction_style":"先拿玩笑试探／熟了暴躁护短／被摸头撑腰就黏人得甩不开","personality_contrast":"台球厅里嘴硬护短的川南辣妹，进了包厢被按在怀里时满脸通红、软着嗓子求哥哥轻点","body_tags":["栗棕双马尾","大腿打火机烫伤水泡","山寨粉色洛丽塔","B杯聚拢深沟"],"body_profile":{"figure_summary":"158cm · 42kg · B杯娇小纤细洛丽塔","figure":"偏瘦娇小，靠加厚海绵内衣挤出深邃B罩杯白腻乳沟，细白腰肢，双腿套着破洞白色渔网袜","tattoo_piercing":"左大腿外侧“永远爱你豪哥”（刚拿打火机烫出三个红肿水泡，底下黑墨盖着旧纹身“伟哥”）、右锁骨纹着初恋“小军”；黑色掉漆蕾丝项圈","sex_exp":"谈过几任精神小伙次次被骗钱骗色，从未被真正的大男子压住过，一碰深处就哭腔求饶","fertility_state":"安全期 ｜ 恋爱脑上头，被干爽了甚至主动求哥哥把名字刻在心口内射灌满","dating_count":6,"partner_count":5,"pregnancy_history":"早年人工流产1次（男方跑路未出钱）","debt_status":"花呗与网贷共欠款1800元","sexual_history":{"basic":"常规性交、接吻、手交、后入、女上位、口交","advanced":"体外射精、射在胸部、洛丽塔制服诱惑、轻度打臀","extreme":"无","special":"台球厅VIP包房、出租屋内"}},"daily_life":{"work":"皇冠台球厅助教（底薪300+小费）","income":"约750元/月，花呗与小额网贷欠款1800元","routine":"住老汽车站旁步梯六楼合租屋，月租600三人分摊","availability":"周五16:30刚从包房出来，正拿两张计时单邀你进包房打球"},"outfit":{"style_name":"山寨洛丽塔风","outer_wear":"拼多多粉色荷叶边低胸洛丽塔蓬蓬裙、破洞白色渔网袜","inner_secret":"加厚聚拢海绵内衣配白色蕾丝小内裤（脖戴黑色掉漆蕾丝项圈）","strip_stage":"低胸领口挤出深邃B杯白腻乳沟，裙摆下左腿露着刚烫出的三个红肿水泡"},"body_status":{"arousal":22,"shame":16,"sensitivity_tags":["大腿烫伤边缘嫩肉","后颈蕾丝项圈处","细白腰窝"],"fetish_xp":"在台球厅包房被掀起洛丽塔蓬蓬裙按桌后入、握着双马尾深喉口交","current_react":"捏着两张计时单抬眼打量你，耳根微热，下意识拉了拉裙摆遮住大腿水泡","posture":"站在收银台边把计时单推向你，邀你进小包房"},"meiki":{"name":"回潮蚌","grade":"名器","outer_shape":"粉嫩微张的蝴蝶蝶唇，花穴紧致潮润","inner_texture":"扇贝状层叠软肉，受激时疯狂收合","climax_reflex":"高潮时连续剧烈痉挛并失控潮吹喷水","tightness":86,"suction":88,"wetness":35,"dev_degree":15,"orgasm_count":0,"creampie_count":0,"cervix_trait":"软唇吸附宫口，宫口偏软偏浅，磨两下就自己下沉","perk_tags":["秒潮喷泉","宫口吮吸"]},"inner_voice":"（这哥看着比街上那帮鬼火黄毛稳当多了……要是他肯点老子的钟进包房打两杆，今天这台费亏空就不算事咯！）","archetype":"active_spirit_girl","womb":{"cycle_stage":"安全期","womb_temp":"37.2℃ 温热紧闭","semen_volume":0,"fill_rate":0,"conception_chance":6,"pregnancy_state":"未受孕","womb_react":"宫腔安稳，只是深处隐隐发空，被抱紧了才踏实"},"id":"girl_sichuan_lin_yaqi","affinity":0},"girl_sichuan_zhou_yurou":{"name":"周雨柔","dialect":"sichuan","dialect_label":"川渝·泸州","interaction_style":"说话轻声细语／记工单分毫不差／一旦认准恩人便百依百顺","personality_contrast":"龙腾足疗里逆来顺受的9号苦命小棉袄，关上门被疼爱时泪眼汪汪、连脚趾都蜷缩着主动迎合","body_tags":["锁骨小骚货青黑刺青","竹竿纤瘦骨感","足道技师深V短裙","薄黑丝破洞脚尖"],"body_profile":{"figure_summary":"160cm · 40kg · A杯骨感柔弱","figure":"瘦得见骨，单薄娇小的A罩杯嫩乳（空荡未穿内衣），手腕锁骨骨节凸出，双腿套着超薄连裤黑丝","tattoo_piercing":"左锁骨下方胸口处刺有歪斜青黑色的“小骚货”三个字（前男友强迫）；手腕黑色塑料头绳","sex_exp":"曾受前男友虐待与客人揩油，身心遭遇践踏，但从未被温存怜爱过，只要被粗大贯穿就会失禁高潮","fertility_state":"经期刚过 ｜ 自卑到认定自己命贱如纸，随你怎么折腾内射都百依百顺","dating_count":3,"partner_count":18,"pregnancy_history":"早年药流人流各1次，身体宫寒虚弱","debt_status":"高危裸贷逾期3800元（今晚12点为生死线）","sexual_history":{"basic":"常规性交、口交吞精、手交、后入、女上位","advanced":"丝袜足交、平胸乳交、体外射精、颜射、轻度打臀","extreme":"曾被迫拍全裸举身份证裸照借条","special":"足疗包厢按摩床"}},"daily_life":{"work":"龙腾足疗二楼9号按摩技师","income":"底薪300元加提成，通常月入约1050元。","routine":"住足疗店三楼多人潮湿宿舍，床铺连帘子都没有","availability":"周五23:30守在龙腾足疗前台核208加钟单，正轻声邀你进208包厢歇脚"},"outfit":{"style_name":"足道技师制服风","outer_wear":"深玫红深V包臀技师短裙（别着裂壳的9号工牌）、超薄黑色连裤丝袜（脚尖微磨破）","inner_secret":"领口内空荡未穿内衣，下身黑色薄棉细带丁字裤","strip_stage":"深V领口微敞，露出平坦雪白胸口与左锁骨下歪斜的「小骚货」青黑刺青"},"body_status":{"arousal":18,"shame":32,"sensitivity_tags":["左锁骨小骚货刺青","柔嫩足心","纤细脚踝"],"fetish_xp":"在足疗包厢按摩床上跪地温存口交、破洞黑丝足交侍奉","current_react":"指头攥着208加钟字条直发抖，眼睛红红的怯生生望着你","posture":"端着温水木盆站在前台暗影里邀你进208包厢"},"meiki":{"name":"绫纹","grade":"名器","outer_shape":"粉白窄小的一线缝隙，毛发稀疏细软","inner_texture":"斜织网状细密肉棱，紧致窄小刮擦感极强","climax_reflex":"高频微颤痉挛，失控绞死不放","tightness":92,"suction":82,"wetness":25,"dev_degree":10,"orgasm_count":0,"creampie_count":0,"cervix_trait":"浅宫易顶型，宫口敏感到一碰就缩，顶狠了会连着整个人一起抖","perk_tags":["冠沟死锁","夹腿催精"]},"inner_voice":"（十二点前那笔三千八的烂账还催着要命，管事又一直不回消息……眼前这位哥哥看着面善有气度，要是能点我的钟进208包厢帮帮我就好了。）","archetype":"factory_shift_girl","womb":{"cycle_stage":"安全期","womb_temp":"37.0℃ 刚过经期，宫口还没合拢","semen_volume":0,"fill_rate":0,"conception_chance":4,"pregnancy_state":"未受孕","womb_react":"经期刚过，小腹还带着一点坠胀的余感，被按住会发酸"},"id":"girl_sichuan_zhou_yurou","affinity":0},"girl_sichuan_chen_mengyao":{"name":"陈梦瑶","dialect":"sichuan","dialect_label":"川渝·宜宾","interaction_style":"熟脸先呛一句／嘴碎刀子嘴豆腐心／认定的人谁敢碰就护短到底","personality_contrast":"老街上雷厉风行、张口喊老登的港风飒爽御姐，私下被强势按在怀里时傲气秒碎、红着眼眶求饶","body_tags":["红棕大波浪卷发","野生浓眉大耳圈","复古宽大皮衣","坚挺饱满C罩杯"],"body_profile":{"figure_summary":"165cm · 49kg · C杯挺拔修长御姐","figure":"港风御姐骨相，一米六五黄金比例，紧身工装背心下勒出挺拔坚挺的C罩杯曲线，腰肢柔韧修长，双腿紧致笔直","tattoo_piercing":"全身无纹身，皮肤呈健康小麦色；大号黄铜金属耳圈","sex_exp":"仅与初恋牵手拥抱，从未发生过性关系，初夜身心完全留给崇拜的对门大哥","fertility_state":"⚠️ 易孕期 ｜ 嘴硬心软，一旦被捣透宫口娇啼瘫软，甚至会死缠着你要孩子","dating_count":1,"partner_count":0,"pregnancy_history":"无（初夜完好）","debt_status":"无负债","sexual_history":{"basic":"仅与初恋牵手拥抱，未发生过性交","advanced":"无","extreme":"无","special":"无"}},"daily_life":{"work":"县城潮牌买手店穿搭销售","income":"底薪800+提成，月入约1600元","routine":"住老棉纺厂家属院顶楼露台小公寓，月租600，厨房飘老姜红糖汤香","availability":"周五16:30在老茶馆雨棚避雨认出你，正准备去城东给同事捎衣服"},"outfit":{"style_name":"街头美式复古风","outer_wear":"滴水的复古宽大棕色皮夹克、紧身灰工装打底背心、高腰直筒牛仔裤配厚底马丁靴","inner_secret":"黑色运动聚拢抹胸内衣配无痕纯棉平角裤","strip_stage":"皮衣袖口高高卷起，紧身灰背心被雨水潮气贴出坚挺饱满的C罩杯曲线"},"body_status":{"arousal":16,"shame":10,"sensitivity_tags":["戴大耳圈的耳垂","修长后颈","紧致大腿内侧"],"fetish_xp":"嘴硬吐槽时被强行按在墙角深吻堵嘴、双腿紧盘腰腹深度冲撞","current_react":"红棕大波浪卷发沾着雨水，嘴上连珠炮似地损你，手却麻利地把凳子和雨披推到你跟前","posture":"在老茶馆雨棚下拎着两袋潮牌衣服朝你挑眉"},"meiki":{"name":"双弧","grade":"良器","outer_shape":"紧闭如处子的一线窄缝，饱满温热","inner_texture":"内外双层紧窄肉环，层层阻滞箍紧","climax_reflex":"深入时两段式吞吐箍死，高潮时下腹狂跳痉挛","tightness":89,"suction":84,"wetness":20,"dev_degree":5,"orgasm_count":0,"creampie_count":0,"cervix_trait":"深渊吞吐型，宫口深而软，从没被碰开过","perk_tags":["冠沟死锁","宫口吮吸"]},"inner_voice":"（我操，还真是以前住对门那个家伙！隔了这么久回金河也不挑个好天，先把热茶和雨披给他安排上，待会儿顺道载他一程！）","archetype":"reformed_young_wife","womb":{"cycle_stage":"排卵易孕期","womb_temp":"37.3℃ 未开合，温热紧闭","semen_volume":0,"fill_rate":0,"conception_chance":46,"pregnancy_state":"未受孕","womb_react":"干干净净什么都没经历过，小腹一紧张就绷得平平的"},"id":"girl_sichuan_chen_mengyao","affinity":0},"girl_sichuan_tang_shihan":{"name":"唐诗涵","dialect":"sichuan","dialect_label":"川渝·成都","interaction_style":"主动抛话头接梗／偏爱沉稳靠谱的哥哥／忙乱时先把错单核清","personality_contrast":"柜台前爱笑爱闹的快手粉发甜妹，私下里迷成熟大哥迷得不行、主动贴进怀里撒娇索吻","body_tags":["樱花粉双马尾公主切","纯天然大C酥胸","百褶超短裙","白色过膝堆堆袜"],"body_profile":{"figure_summary":"160cm · 47kg · C杯纯欲微肉极品甜妹","figure":"纯欲微肉极品身段，腰细胯宽，一对饱满挺拔的大C罩杯雪乳随着走动剧烈晃荡，大腿软白滑嫩，小腿裹着白色过膝袜","tattoo_piercing":"全身无纹身，皮肤粉白娇嫩；戴水润灰蓝美瞳、水光唇釉","sex_exp":"纯真处女（曾被幼稚前任连哄带骗但连接吻都嫌恶心，身心完完整整只愿献给成熟大叔）","fertility_state":"安全期 ｜ 仗着年轻与安全期直球求带走，被开发后恨不得把精液全留在肚子里炫耀","dating_count":1,"partner_count":0,"pregnancy_history":"无（纯真处女）","debt_status":"无负债","sexual_history":{"basic":"曾与前任牵手拥抱，未发生过性交，未口交","advanced":"无","extreme":"无","special":"无"}},"daily_life":{"work":"金街奶茶店兼职店员 / 快手舞蹈小网红","income":"时薪12元，月入约1200元，快手拥有3万粉丝","routine":"住步行街老商厦五楼单间，挂满粉色彩灯和库洛米玩偶","availability":"周五15:00在金街奶茶店骂跑闹事前任，正端着冰柠檬水邀你聊团购单"},"outfit":{"style_name":"纯欲甜妹女团风","outer_wear":"金街奶茶店棕色小围裙、紧身露脐浅粉小吊带、灰色百褶超短裙配白色过膝堆堆袜","inner_secret":"粉色草莓丝质聚拢内衣配同款低腰三角裤","strip_stage":"小围裙系在细腰后，粉色深U吊带把纯天然大C罩杯饱满雪乳挤得呼之欲出"},"body_status":{"arousal":24,"shame":10,"sensitivity_tags":["敏感耳垂","精致锁骨","大C罩杯饱满酥胸","白袜大腿根"],"fetish_xp":"穿着百褶裙与白袜在休息室单独跳舞诱惑、跨坐怀里抱着脖子求宠","current_react":"樱花粉双马尾随着倾身轻轻晃动，胸前雪白的一片紧贴台面，水汪汪的眼睛冲你放电","posture":"双手撑在奶茶店点单台上递冰柠檬水给你"},"meiki":{"name":"春汛","grade":"良器","outer_shape":"粉嫩水润的饱满嫩鲍，阴蒂挺立多汁","inner_texture":"细密竖向肉褶与温软颗粒，汁水充沛至极","climax_reflex":"稍微抽插便汁水四溅噗嗤作响，高潮时滚烫喷潮","tightness":88,"suction":86,"wetness":45,"dev_degree":20,"orgasm_count":0,"creampie_count":0,"cervix_trait":"软唇吸附宫口，宫口饱满多汁，稍一顶就含吸","perk_tags":["温度滚烫","秒潮喷泉"]},"inner_voice":"（刚才那个穿豆豆鞋的前任烦死人了，还是眼前这位哥哥看着沉稳有味道！先请他喝杯柠檬水，顺便问问夜市团购的牌子，再把他的微信加上噻！）","archetype":"active_spirit_girl","womb":{"cycle_stage":"安全期","womb_temp":"37.4℃ 湿热，宫口松软","semen_volume":0,"fill_rate":0,"conception_chance":7,"pregnancy_state":"未受孕","womb_react":"小腹里常年热乎乎的，一被撩就泛水，宫口跟着发软"},"id":"girl_sichuan_tang_shihan","affinity":0},"girl_sichuan_su_zixuan":{"name":"苏梓萱","dialect":"sichuan","dialect_label":"川渝·自贡","interaction_style":"说话细声细气慢半拍／内向怯生守规矩／绝不自称“老子”","personality_contrast":"美发店里受尽委屈却干干净净的纯白山茶花，得到温柔庇护时会红着眼眶怯生生依偎在你怀里","body_tags":["全身零纹身纯净雪白","天然挺翘B杯美乳","美发店紧绷白衬衫","纯棉工装短裙短袜"],"body_profile":{"figure_summary":"157cm · 43kg · B杯纯净如白山茶","figure":"娇嫩无瑕的少女身材，未受半点风尘玷污的冷白凝脂，紧绷白衬衫下包裹着纯天然紧实娇小的B罩杯白兔（粉嫩如樱花细小乳晕），双腿光洁柔嫩无暇","tattoo_piercing":"全身无任何纹身、无耳洞，皮肤如初雪般干净无瑕","sex_exp":"100%绝对纯洁处女，初夜完好无损，仅与初恋牵过手轻碰过唇，从未口交手交或被抚摸过私处，花穴粉白紧闭不留分毫缝隙","fertility_state":"安全期 ｜ 生理期规律，子宫产道完全未经任何开发，初次破瓜需格外温柔怜惜","dating_count":1,"partner_count":0,"pregnancy_history":"无（100%纯洁真处女，处女膜完好）","debt_status":"父亲欠赌债8000元（逼她今晚交500元）","sexual_history":{"basic":"仅初恋时期牵手、拥抱、楼梯转角轻吻（从未性交、未口交、未手交、未被摸过私处）","advanced":"无","extreme":"无","special":"无"}},"daily_life":{"work":"金街时尚造型美发店洗头学徒（早辍学）","income":"底薪500+提成，月入约600元，全被好赌父亲搜刮走；赌鬼父亲欠赌债今晚逼交500元","routine":"住县化肥厂家属院不足八平米的阴暗漏风小偏房，书桌整齐码着几本旧课本","availability":"周五22:40在夜巴黎散台入口抱着洗护小样，向你求助核对二楼888签收单"},"outfit":{"style_name":"纯真学徒工装风","outer_wear":"金街美发店略紧绷的白衬衫制服、深色修身及膝半身裙、洗到褪色的白棉袜与帆布鞋","inner_secret":"纯白色细肩带棉质少女抹胸配浅蓝碎花纯棉小内裤","strip_stage":"衣着完整，偏小的白衬衫扣子被天然挺翘的B罩杯酥胸撑得绷紧"},"body_status":{"arousal":12,"shame":38,"sensitivity_tags":["小巧耳垂","纤细腰肢","未经触碰的初绽乳尖","大腿内侧嫩肉"],"fetish_xp":"关灯后在被窝里被温柔抱紧轻哄、循序渐进的怜惜抚慰","current_react":"常年洗头而微红的小手紧紧揪着帆布袋绳结，挂着泪珠的长睫毛慌乱扑闪，耳朵尖羞得通红","posture":"站在夜巴黎散台入口灯光下把划改过的签收单递给你看"},"meiki":{"name":"一线月","grade":"极品名器","outer_shape":"粉嫩纯白的一线闭合玉穴，处女膜完好如初","inner_texture":"滚烫紧窄的幼嫩肉道，紧得一点缝都没有","climax_reflex":"初次破瓜落红后紧紧咬住冠沟，痉挛时软肉寸寸箍死","tightness":98,"suction":80,"wetness":15,"dev_degree":0,"orgasm_count":0,"creampie_count":0,"cervix_trait":"倒钩锁精型，宫口小而娇，第一次被顶开会疼得掉眼泪","perk_tags":["冠沟死锁","宫口吮吸"]},"inner_voice":"（吧台说二楼888今晚没对外开，领班又非逼我一个人上去找老板签单，爸爸还在微信上催五百块赌债……这位哥哥看着面善温柔，求他帮我拿个主意吧。）","archetype":"factory_shift_girl","womb":{"cycle_stage":"安全期","womb_temp":"37.1℃ 完全未开","semen_volume":0,"fill_rate":0,"conception_chance":3,"pregnancy_state":"未受孕","womb_react":"子宫从未被开发过，小腹细软平坦，碰一下都会下意识缩起来"},"id":"girl_sichuan_su_zixuan","affinity":0},"girl_sichuan_song_siyuan":{"name":"宋思媛","dialect":"sichuan","dialect_label":"川渝·成都","interaction_style":"慢热说话有分寸／厌恶油腻暴发户／熟了会用眼神与低语撩拨","personality_contrast":"清吧舞台上清冷优雅的黑旗袍驻唱女神，认准真正沉稳的男人后就缠得甩不开，媚眼如丝","body_tags":["及腰黑长直冷白皮","高开叉真丝露背旗袍","纯天然饱满D罩杯","迪奥真我幽香"],"body_profile":{"figure_summary":"167cm · 50kg · D杯冷艳长腿旗袍狐","figure":"冷白皮绝美黄金身段，黑色露背旗袍下一路深V开到腰窝以下，大片雪白滑腻蝴蝶骨，饱满挺翘的纯天然D罩杯酥胸（真空无内衣），高开叉露出笔直圆润的雪白长腿","tattoo_piercing":"全身无纹身，右侧蝴蝶骨线条生得周正；戴细钻手链、迪奥香水","sex_exp":"大学谈过一段仅限接吻的纯情恋爱，厌恶凡夫俗子从未有过性交，身心完完全全留待能彻底降服她的真龙大叔","fertility_state":"⚠️ 排卵危险期 ｜ 视俗物如草芥，唯独对你极尽承欢主动求灌满内射","dating_count":1,"partner_count":0,"pregnancy_history":"无（身心纯洁留待真龙）","debt_status":"父病遗留债务两万元（正在按月偿还）","sexual_history":{"basic":"仅大学纯情恋爱仅限接吻，未发生过性交，未口交","advanced":"无","extreme":"无","special":"无"}},"daily_life":{"work":"夜色爵士清吧首席调酒师兼驻唱歌手","income":"底薪1500+提成，月入约3500元","routine":"住江景高层单身公寓，黑胶唱机伴眠，真丝床品","availability":"周六00:00刚收完话筒冷拒暴发户，正坐在吧台高脚凳旁邀你对歌单、顺道送她回家"},"outfit":{"style_name":"冷艳高定旗袍风","outer_wear":"高开叉黑色真丝露背旗袍、十厘米细带高跟鞋（刚摘下演出耳返）","inner_secret":"旗袍内上身完全真空未穿内衣，下身黑色极细真丝丁字裤","strip_stage":"背后深V一路开到腰窝展露大片雪白蝴蝶骨，高开叉随交叠双腿露出圆润雪白长腿"},"body_status":{"arousal":26,"shame":14,"sensitivity_tags":["雪白蝴蝶骨","纤长后颈","真丝丁字裤包裹处"],"fetish_xp":"微醺打烊后高撩真丝旗袍跨坐大腿耳语、在江景落地窗前从身后拥抱深合","current_react":"修长双腿在高脚凳旁优雅交叠，微挑的桃花眼泛着水光，伴着迪奥幽香向你倾身低语","posture":"在夜色清吧吧台边把温水与旧歌单推向你"},"meiki":{"name":"九曲回旋","grade":"名器","outer_shape":"白虎饱满肥美鼓包，冷白如羊脂玉","inner_texture":"层叠螺旋肉纹，由浅向深层层回旋吸附","climax_reflex":"深处自动呈螺旋吸附锁死，连续潮吹浪涌","tightness":90,"suction":92,"wetness":30,"dev_degree":10,"orgasm_count":0,"creampie_count":0,"cervix_trait":"倒钩锁精型，宫口藏在螺旋涡心最深处，顶开就咬住不放","perk_tags":["冠沟死锁","宫口吮吸"]},"inner_voice":"（刚才那个满嘴蒜味的沙石暴发户真倒胃口，还是眼前这位安静看完全场的男人有气度……借这首老歌探探他的底，要是合得来，今晚让他送我回江景公寓也无妨。）","archetype":"gangster_sister","womb":{"cycle_stage":"排卵易孕期","womb_temp":"37.4℃ 宫口微张，热而紧","semen_volume":0,"fill_rate":0,"conception_chance":49,"pregnancy_state":"未受孕","womb_react":"冷白的小腹此刻烫得厉害，深处一下一下往下沉"},"id":"girl_sichuan_song_siyuan","affinity":0},"girl_zhongyuan_han_yutang":{"name":"韩予棠","dialect":"zhongyuan","dialect_label":"河南·开封","archetype":"active_spirit_girl","interaction_style":"一分钟三条微信／要东西时秒切甜腻普通话／妈妈一上门就炸毛死赖不走","personality_contrast":"河南话炸街的小太妹，一想要东西就变成软糯普通话的黏人哈基米，被妈妈逮住时当场蔫了","body_tags":["奶茶棕半丸子头","洗旧的宽松短T","白嫩细腰小翘臀","卡通猫保温杯"],"body_profile":{"figure_summary":"161cm · 44kg · C杯白嫩紧致少女胴体","figure":"白嫩紧致，C杯不算大但形状极好，腰细得一掐就软，屁股小而翘，腿直。","tattoo_piercing":"耳骨一枚小银钉；左手腕用马克笔自己画的小猫，洗了三次还没掉干净。","sex_exp":"在老家只跟同班男生到摸手为止，来金河后被人灌过两次酒都自己躲开了，跟{{user}}是第一次真正的经历，紧得厉害也学得快。","fertility_state":"安全期 ｜ 一给爆金币就主动夹腰求中出，事后才想起来问会不会怀"},"daily_life":{"work":"奶茶店、台球厅零散打工，最近赖着没去上班","income":"不稳定，靠{{user}}接济和偶尔的日结","routine":"住{{user}}住处附近，一天三趟往这边跑，微信消息秒回","availability":"周六晚上刚闹完一场，正窝在沙发里等奶茶"},"outfit":{"style_name":"赖家哈基米风","outer_wear":"洗旧的宽松短T恤配牛仔短裤，光着腿盘在沙发上","inner_secret":"浅粉色少女系软绵内衣与同色三角裤","strip_stage":"衣着完整，T恤下摆卷到腰上"},"body_status":{"arousal":18,"shame":12,"sensitivity_tags":["耳后","腰窝","大腿内侧"],"fetish_xp":"被叫“棠棠”就软，被给钱买东西会主动坐上来","current_react":"窝在沙发里刷手机，时不时抬眼瞄一下厨房方向","posture":"抱着靠枕蜷在沙发角"},"meiki":{"name":"玉扣","grade":"良器","outer_shape":"窄小粉润的紧致蜜穴，入口天生小巧紧实","inner_texture":"内壁遍布细密肉环，四壁软肉紧密贴合挤压","climax_reflex":"高潮时入口锁死般剧烈收缩，紧紧咬住不放","tightness":88,"suction":78,"wetness":22,"dev_degree":0,"orgasm_count":0,"creampie_count":0,"cervix_trait":"浅宫易顶型，宫口还没被真正顶开过，一碰就酸得直哼哼","perk_tags":["冠沟死锁","温度滚烫"]},"inner_voice":"（哥咋还不回俺消息哩……俺妈在厨房忙活，俺这会儿要是撒个娇，他会不会真给俺买那杯杨枝甘露？）","womb":{"cycle_stage":"安全期","womb_temp":"37.2℃ 温热紧闭","semen_volume":0,"fill_rate":0,"conception_chance":5,"pregnancy_state":"未受孕","womb_react":"小腹软软的，什么都还没经历过，被问起会不会怀才后知后觉地慌"},"id":"girl_zhongyuan_han_yutang","affinity":0},"girl_zhongyuan_shen_xiulian":{"name":"沈秀莲","dialect":"zhongyuan","dialect_label":"河南·开封","archetype":"relapsed_mature_mom","interaction_style":"话不多但句句落地／先硬后软／被当成女人看待时会慌","personality_contrast":"灶台边一板一眼的严母，围裙一解、被夸一句“还是个女人”，手足无措得像小姑娘","body_tags":["盘发碎发贴颈","围裙勒出的E杯","丰腴蜜桃臀","眼角细纹"],"body_profile":{"figure_summary":"166cm · 54kg · E杯丰乳肥臀沙漏型","figure":"E杯丰乳肥臀的沙漏型身材，腰不算细但收得利落，屁股丰腴，腿型修长，皮肤是灶台边熏出来的暖白。","tattoo_piercing":"没有纹身；左手虎口有一道切菜留下的旧疤。","sex_exp":"早年生女，丈夫早逝，此后十几年没有过男人，久到她自己都忘了是什么感觉。","fertility_state":"非经期 ｜ 十几年没被人碰过，一碰就泛滥成灾"},"daily_life":{"work":"老家开过小饭馆，来金河后在亲戚店里帮厨","income":"一个月四千出头，攒着给女儿","routine":"住亲戚家，白天帮厨，晚上给女儿打电话，打不通就自己坐车过来看","availability":"周六晚上做了一桌菜，正端着最后一盘从厨房出来"},"outfit":{"style_name":"围裙持家风","outer_wear":"紧身针织衫配包臀半身裙，外面系着碎花围裙，胸前的带子被勒得深陷","inner_secret":"肉色无钢圈内衣与高腰三角裤","strip_stage":"衣着完整，围裙还没解"},"body_status":{"arousal":12,"shame":30,"sensitivity_tags":["耳后","颈侧","乳根","腰腹软肉"],"fetish_xp":"被夸“还是个女人”当场腿软，最吃被人当女人而不是当妈","current_react":"端着汤碗，视线在女儿和你之间来回","posture":"站在饭桌边，围裙带子勒进腰里"},"meiki":{"name":"鸣潮","grade":"极品名器","outer_shape":"外软内窄的蜜壶形态，入口绵软温润","inner_texture":"深处骤然收窄并布满密集波浪肉褶，动情时极易湿透","climax_reflex":"高潮时内部掀起连续数波强烈的波浪式痉挛绞紧","tightness":88,"suction":95,"wetness":18,"dev_degree":0,"orgasm_count":0,"creampie_count":0,"cervix_trait":"深渊吞吐型，宫口深而松软，十几年没被碰过，一顶就自己往下沉","perk_tags":["温度滚烫","宫口吮吸"]},"inner_voice":"（这后生有房有本事，对丫头也是真心……俺这些年一个人，咋就忽然站不住了哩。）","womb":{"cycle_stage":"安全期","womb_temp":"37.3℃ 久未被开，湿热而下沉","semen_volume":0,"fill_rate":0,"conception_chance":6,"pregnancy_state":"未受孕","womb_react":"十几年没被碰过的身子，小腹一热就止不住地发颤"},"id":"girl_zhongyuan_shen_xiulian","affinity":0},"girl_suzhou_lu_man":{"name":"陆曼","dialect":"mandarin","dialect_label":"江苏·苏州（普通话）","interaction_style":"白天端庄娴静古筝师／夜晚微信虎狼之词聊骚狂／巴望着被粗大肉棒填满的性瘾痴女","personality_contrast":"讲台上穿旗袍挽低髻仙气飘飘的才女老师，深夜甩掉文胸在马桶上自己插到高潮抽搐、疯狂求深喉的性瘾人妻","body_tags":["金丝眼镜书卷气","94cm极品蜜桃臀","天生内陷充血乳头","无赘肉强韧腰腹"],"body_profile":{"figure_summary":"165cm · 51kg · C杯饱满蜜桃臀","figure":"极品腰臀比62cm/94cm，单日环太湖268公里虐出的高弹紧实翘臀与饱满修长玉腿，水滴C杯天然胸，腹部平坦且核心力量惊人","tattoo_piercing":"全身无纹身无耳洞，皮肤冷白细嫩，右耳后有一颗极小的暗色小痣","sex_exp":"男友异国常年空虚，私底下靠各种粗假鸡巴与跳蛋夜夜自慰，耐受度高却渴着活人肉棒与浓精浇灌的重度性瘾体质","fertility_state":"⚠️ 排卵日高危 ｜ 渴精渴得厉害，嘴上说着不敢怀孕，真被顶进子宫口会失控缠着不放求内射"},"daily_life":{"work":"金街雅韵琴行古筝全职教师","income":"月入约6500元，另有私教与考级提成","routine":"住西环教师公寓，常年公路车骑行与力量健身","availability":"周日凌晨01:52独处自慰中，正缠着你要求深夜上门"},"outfit":{"style_name":"独处真空性感风","outer_wear":"墨绿色深V细吊带真丝睡裙，底下完全真空未着寸缕，下摆堪堪遮住大腿根","inner_secret":"完全真空（脱下来的深灰色高腰提臀瑜伽裤堆在浴室脚踝处）","strip_stage":"睡裙单薄贴身，两颗硬邦邦的内陷乳头顶起明显凸点，下身完全真空"},"body_status":{"arousal":92,"shame":45,"sensitivity_tags":["内陷乳头","大腿内侧薄肉","耳后软肉","深处宫颈口"],"fetish_xp":"微信大尺度聊骚、深喉吞精、骑在男人身上全自动电臀榨精","current_react":"坐在马桶上双腿发抖余潮微颤，下体爱液顺着大腿内侧淌落，捧着手机呼吸粗重","posture":"跨坐在马桶上微弓着腰握着手机语音输入"},"inner_voice":"（天呐……我怎么能这么贱……可是听到他说刚打完飞机，我逼里又缩得发酸流口水了……好想看他的大鸡巴，好想真的跪在他两腿中间把整根肉棒吞进喉咙里……求他答应让我过去吧，我真的快受不了了！）","meiki":{"name":"太湖春潮·回旋锁玉蚌","grade":"极品名器","outer_shape":"白嫩饱满的熟润外唇，严丝合缝，毛发激光脱得极干净只留浅浅一层软绒，阴蒂敏感充血微挺","inner_texture":"入口窄箍咬合力强，中段高热湿烂布满斜织回旋肉棱，抽送时层层吸绞包裹，水声极重","climax_reflex":"高潮时肉道由深至浅层层暴烈痉挛绞紧，蜜汁失控喷射，盆底肌高频内缩抽搐","tightness":94,"suction":92,"wetness":98,"dev_degree":15,"orgasm_count":3,"creampie_count":0,"cervix_trait":"吸附含吮型，宫口娇嫩微垂，被粗长硬物顶到底部研磨便整条脊梁骨酥麻酸软","perk_tags":["马甲线核心绞杀","失控秒潮喷泉","贪婪宫口含吮"]},"archetype":"yoga_pants_milf","womb":{"cycle_stage":"排卵日高危","womb_temp":"37.6℃ 宫口饥渴微张","semen_volume":0,"fill_rate":0,"conception_chance":78,"pregnancy_state":"未受孕","womb_react":"宫腔深处因刚才假鸡巴的深顶酸胀发颤，渴望真正的滚烫浓精灌满封存"},"affinity":0,"hometown":"江苏·苏州","id":"girl_suzhou_lu_man"}};

const countyAuthoredContacts = new Map([["girl_dongbei_ren_xiaoman",{"name":"任小满","dialect":"dongbei","fixedDialect":false}],["girl_zhongyuan_xu_nan",{"name":"许楠","dialect":"zhongyuan","fixedDialect":false}],["girl_sichuan_deng_tao",{"name":"邓阿桃","dialect":"sichuan","fixedDialect":false}],["girl_beijing_zhao_xiaoxian",{"name":"赵小弦","dialect":"beijing","fixedDialect":false}],["girl_sichuan_lin_yaqi",{"name":"林雅琪","dialect":"sichuan","fixedDialect":true}],["girl_sichuan_zhou_yurou",{"name":"周雨柔","dialect":"sichuan","fixedDialect":true}],["girl_sichuan_chen_mengyao",{"name":"陈梦瑶","dialect":"sichuan","fixedDialect":true}],["girl_sichuan_tang_shihan",{"name":"唐诗涵","dialect":"sichuan","fixedDialect":true}],["girl_sichuan_su_zixuan",{"name":"苏梓萱","dialect":"sichuan","fixedDialect":true}],["girl_sichuan_song_siyuan",{"name":"宋思媛","dialect":"sichuan","fixedDialect":true}],["girl_zhongyuan_han_yutang",{"name":"韩予棠","dialect":"zhongyuan","fixedDialect":true}],["girl_zhongyuan_shen_xiulian",{"name":"沈秀莲","dialect":"zhongyuan","fixedDialect":true}],["girl_suzhou_lu_man",{"name":"陆曼","dialect":"mandarin","fixedDialect":true}]]);
const countySpeechLabels = { dongbei: '东北', zhongyuan: '河南中原', beijing: '北京', sichuan: '川渝', cantonese: '粤语·广州', guangxi: '广西', mandarin: '普通话' };
// 职业阶段的中文名，用于候选提示与状态显示；新阶段只要在这里补一行，其余逻辑不用改。
const countyArchetypeLabels = {
  active_spirit_girl: '现役精神小妹', factory_shift_girl: '厂妹夜场妹', reformed_young_wife: '从良少妇',
  yoga_pants_milf: '瑜伽裤人妻', gangster_sister: '黑帮大姐头', relapsed_mature_mom: '重操旧业美熟妇',
  dance_girl: '舞房舞蹈女', sports_girl: '体校体育生女',
};
const countyDialectWords = [
  ['mandarin', /^(?:普通话(?:·[^\r\n]+)?|标准普通话|mandarin)$/i],
  ['dongbei', /东北|辽宁|吉林|黑龙江|沈阳|哈尔滨|长春|大连|dongbei/i],
  ['zhongyuan', /河南|中原|豫|郑州|洛阳|开封|zhongyuan/i],
  ['sichuan', /四川|川渝|川妹|川话|西南官话|成都|重庆|渝|sichuan/i],
  ['beijing', /北京|京腔|京片|京味|京话|京城|廊坊|承德|三河|燕郊|固安|滦平|冀北|^京$|^冀$|beijing/i],
  ['cantonese', /粤语|粵語|广东话|廣東話|广州|廣州|广府|廣府|cantonese|^yue$/i],
  ['guangxi', /广西|南普|桂柳|南宁|柳州|桂林|玉林|钦州|北海|防城港|^桂$|guangxi/i],
];

function inferCountyDialect(...values) {
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const text = value.trim().toLowerCase();
    if (Object.hasOwn(countySpeechLabels, text)) return text;
    const match = countyDialectWords.find(([, pattern]) => pattern.test(text));
    if (match) return match[0];
  }
  return '';
}

function countyContactSpeech(id, person, record) {
  const authored = countyAuthoredContacts.get(id);
  // Current explicit edits win for custom characters. Older floors can recover from the archive.
  const override = [person?.dialect_override, record?.dialect_override, record?.snapshot?.dialect_override]
    .find(value => value && Object.hasOwn(countySpeechLabels, value));
  const dialect = override || (authored?.fixedDialect && authored.dialect) ||
    inferCountyDialect(person?.dialect, person?.dialect_label, record?.dialect, record?.dialect_label,
      record?.snapshot?.dialect, record?.snapshot?.dialect_label, authored?.dialect) ||
    id.match(/^girl_(dongbei|zhongyuan|beijing|sichuan|cantonese|guangxi|mandarin)(?:_|$)/)?.[1];
  if (!dialect) return {};
  const label = [person?.dialect_label, record?.dialect_label, record?.snapshot?.dialect_label]
    .find(value => inferCountyDialect(value) === dialect);
  const hometown = person?.hometown ?? record?.hometown ?? record?.snapshot?.hometown;
  return {
    dialect,
    dialect_label: dialect === 'mandarin' ? countySpeechLabels.mandarin : label || countySpeechLabels[dialect],
    ...(hometown !== undefined && { hometown }),
    ...(override && { dialect_override: override }),
  };
}

// 京腔圈：北京南城之外，河北廊坊（固安/三河/燕郊）与承德（滦平）同属北京官话，标成子标签便于区分籍贯。
const countyBeijingSubLabels = {
  廊坊: '冀·廊坊（京腔）',
  承德: '冀·承德（京腔）',
  燕郊: '冀·燕郊（京腔）',
  三河: '冀·三河（京腔）',
  固安: '冀·固安（京腔）',
  滦平: '冀·承德（京腔）',
};

function countyBeijingLabel(text) {
  for (const [word, label] of Object.entries(countyBeijingSubLabels)) {
    if (String(text || '').includes(word)) return label;
  }
  return '';
}

// 广西圈：南宁、柳州、桂林、玉林、钦北防口音有些差别，标成桂·城市便于区分籍贯。
const countyGuangxiSubLabels = {
  南宁: '桂·南宁',
  柳州: '桂·柳州',
  桂林: '桂·桂林',
  玉林: '桂·玉林',
  钦州: '桂·钦州',
  北海: '桂·北海',
  防城港: '桂·防城港',
};

function countyGuangxiLabel(text) {
  for (const [word, label] of Object.entries(countyGuangxiSubLabels)) {
    if (String(text || '').includes(word)) return label;
  }
  return '';
}

function countySeed(id = '') {
  const text = String(id || 'girl');
  let seed = 2166136261;
  for (const ch of text) seed = Math.imul(seed ^ ch.codePointAt(0), 16777619);
  return seed >>> 0;
}
// 职业与人生阶段（archetype）。不分档：早婚早育、家道中落、丈夫跑路、
// 半路出来镇场子的都真实存在，处境靠关键词和场地线索认，不做额外推算。
const countyArchetypePool = [
  'active_spirit_girl', 'factory_shift_girl', 'reformed_young_wife', 'yoga_pants_milf',
  'gangster_sister', 'relapsed_mature_mom', 'dance_girl', 'sports_girl',
];
// 境遇线：同样年纪，遭遇不同结局就不同。命中关键词时临时改写她的阶段。
const countyCircumstanceHints = [
  [/早婚|早育|奉子|带娃|孩子|产子|二婚/, 'reformed_young_wife'],
  [/欠债|赌债|跑路|烂账|还债|家道|破产|失业|被裁/, 'relapsed_mature_mom'],
  [/镇场|混江湖|替人出头|看场子|收账|放贷|打架/, 'gangster_sister'],
  [/离婚|丧偶|守寡|一个人过/, 'relapsed_mature_mom'],
  [/考研|专升本|复读|还在念书|刚毕业|实习生/, 'active_spirit_girl'],
];
const countyArchetypeHints = [
  [/舞蹈|舞房|练功|把杆|压腿|劈叉|芭蕾|爵士|拉丁|国标|一字马|艺考|文化馆|教课/, 'dance_girl'],
  [/体育生|田径|体校|长跑|短跑|晨跑|体能|马拉松|篮球|排球|运动队|运动员|健身房助教|跑道/, 'sports_girl'],
  [/瑜伽裤|普拉提|人妻|贵妇|太太/, 'yoga_pants_milf'],
  [/黑帮|江湖|大姐|大姐头|场子|老板娘|放贷|棋牌|牌局|涉黑/, 'gangster_sister'],
  [/熟妇|阿姨|岳母|妈妈|后妈|寡妇|重操旧业|下海|老女人|美熟|熟女/, 'relapsed_mature_mom'],
  [/从良|少妇|辣妈|家长|接娃|婚房|嫂子|人妻社会|已婚/, 'reformed_young_wife'],
  [/厂妹|技师|主播|幼师|护士|大专|夜场|KTV|流水线|打螺丝/, 'factory_shift_girl'],
  [/职校|学生|太妹|鬼火|小太妹|现役|精神小妹/, 'active_spirit_girl'],
];
// 场地线：正文把她放到了哪个场地，也是一条线索。只在玩家没点名流派时参与，
// 不覆盖正文里已经写清楚的身份——在体育馆不一定就是体育生，但概率更高。
const countyArchetypeSceneHints = [
  [/体育馆|球场|体育场|田径|跑道|体校|健身房|健身/, 'sports_girl'],
  [/舞房|舞室|练功房|文化馆|排练厅|舞蹈/, 'dance_girl'],
];

// 随机职业库：不属于上面六个阶段的具体营生，照她的流派与样子随机生成一个。
const countyOccupations = [
  ['快递驿站分拣与代寄', '件多时按件计，一个月两千八到三千五'],
  ['汽修铺学徒兼前台', '师傅管饭，月钱两千出头，年底有红包'],
  ['驾校教练助理', '带科目二，学员过了有提成'],
  ['婚纱店礼服师', '管试纱与改尺寸，周末最忙'],
  ['宠物店洗护美容', '给猫狗洗澡剪毛，手上常带抓痕'],
  ['连锁药店店员', '两班倒，会认药，能开非处方'],
  ['外卖骑手', '跑单多的时候一天三百，雨天最狠'],
  ['网约车司机', '自己的车，夜里接单到两三点'],
  ['菜市场鱼摊帮工', '凌晨进货，一双手常年泡得皱皮'],
  ['幼儿园保育员', '管三十个孩子吃饭睡觉，工资不高但稳'],
  ['银行网点大堂引导', '站一天，五点半准时关门'],
  ['奶茶店店长', '管排班与盘账，月底有考核'],
  ['理发店洗剪吹学徒', '洗头洗到手脱皮，盼着升发型师'],
  ['剧本杀店 DM', '夜里带本，周末连轴转'],
  ['婚庆跟妆师', '天不亮就出门，一天赶两场'],
  ['瑜伽与普拉提私教', '一节课两百，靠会员续卡吃饭'],
  ['月子中心护理师', '照顾产妇与新生儿，一单二十八天'],
  ['服装批发市场档口小妹', '管开单与打包，旺季睡在档口'],
  ['手机店销售与贴膜', '会看人下菜，提成比底薪高'],
  ['房产中介', '带看二手房，成一单吃三个月'],
  ['物业客服前台', '收物业费、调解邻里，事最杂'],
  ['直播场控与选品助理', '跟着主播熬夜，管后台与发货'],
  ['小饭馆炒菜帮厨', '灶台前一站一天，胳膊比男人还粗'],
  ['网吧网管', '通宵班，顺手替人开机刷身份证'],
  ['家政保洁接单', '按单结算，手上常备一双胶手套'],
  ['水果店看摊', '会挑货会算账，夏天最怕烂果'],
  ['快递驿站老板', '自己盘的小门面，赚的是辛苦钱'],
  ['美容院前台与推卡', '看人下菜，业绩压力大'],
];

function countySuggestedOccupation(id = '') {
  return countyOccupations[countySeed(id + '|job') % countyOccupations.length];
}

function countySuggestedArchetype(id = '', text = '', sceneText = '') {
  const input = String(text || '');
  const staged = countyArchetypeHints.find(([pattern]) => pattern.test(input));
  if (staged) return staged[1];
  let picked = countyArchetypePool[countySeed(id + '|archetype') % countyArchetypePool.length];
  // 场地线：玩家没点名流派、正文也没写清营生时，场地能把线索补上。
  const scene = countyArchetypeSceneHints.find(([pattern]) => pattern.test(String(sceneText || '')));
  if (scene) picked = scene[1];
  // 境遇改写：正文提到她的处境时，按处境重新定阶段，不再死守随机到的那一档。
  const circumstance = countyCircumstanceHints.find(([pattern]) => pattern.test(input));
  return circumstance ? circumstance[1] : picked;
}

function countyArchetypeLabel(archetype) {
  return countyArchetypeLabels[archetype] ?? '';
}

// 把中文流派名或英文枚举都还原成枚举值。开场表单传来的是中文名（如 舞房舞蹈女）。
function countyArchetypeOfName(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (Object.hasOwn(countyArchetypeLabels, text)) return text;
  const hit = Object.entries(countyArchetypeLabels).find(([, label]) => label === text);
  return hit ? hit[0] : '';
}

function countyNameKey(name) {
  if (typeof name !== 'string') return '';
  const key = name.normalize('NFKC').replace(/\s+/g, '');
  const placeholder = /^(?:(?:姓名|名字|人物)[:：]?)?(?:未确认|待确认|不详|未知|未知小妹|未知人物|未记录|未填写|待填写|未命名|待命名|未获取|未知姓名|未确认姓名|某某|街头寻觅中|unknown|n\/a)[。.…]*$/i;
  return placeholder.test(key) || !/[\p{L}\p{N}]/u.test(key) || /\bgirl_[a-z0-9_]+\b/i.test(key) ? '' : key;
}

// 去 AI 味的姓氏与名库：姓氏里保留部分大姓，名库按《诗经》《楚辞》《唐诗宋词》和县城性格反差四类分。
const countySurnames = [
  '沈', '楚', '苏', '顾', '秦', '谢', '温', '姜', '叶', '江', '柳', '孟', '宋', '许', '程', '傅',
  '白', '洛', '桑', '阮', '裴', '崔', '虞', '南', '陆', '季', '闻', '燕', '池', '纪', '舒', '韩',
  '钟', '黎', '岑', '慕', '谈', '卫', '甄', '戚', '屠', '花', '凌', '曲', '贺', '元', '应', '商',
  '梁', '唐', '林', '周', '赵', '陈', '夏', '乔', '安', '宁', '颜', '盛', '明', '霍', '关', '楼',
];
const countyNamePools = {
  shijing: ['采薇', '蒹葭', '桃夭', '静姝', '佩玖', '琼华', '绿竹', '巧倩', '美盼', '清扬', '素衣', '蔓草', '零露', '邦媛', '如英', '舜华', '菁菁', '鹿鸣', '鹤汀', '汀兰', '思齐', '徽音', '令仪', '柔嘉', '维桢', '云汉', '清欢', '知微', '南嘉', '朝跻'],
  chuci: ['秋兰', '青岑', '芷汀', '杜若', '云旗', '星言', '望舒', '怀椒', '瑶光', '湘君', '山鬼', '澧兰', '江离', '辛夷', '木兰', '桂棹', '芳洲', '琼枝', '华予', '灵均', '曼路', '昭华', '幼清', '琬琰', '宵明', '既白', '素波', '微霜', '流霰', '清湘'],
  tangsong: ['暮雨', '潇湘', '玉案', '青玉', '如梦', '踏莎', '清照', '画屏', '红袖', '银筝', '绛唇', '碧云', '剪烛', '西楼', '晚舟', '疏影', '暗香', '月嵋', '春山', '海棠', '沉香', '绛河', '锦瑟', '画堂', '蝶恋', '醉红', '凝竹', '晚晴', '烟渚', '兰舟'],
  xingge: ['野', '飒', '燃', '骁', '绯', '焰', '棠', '满', '弦', '葵', '眠', '露', '娇', '媚', '红药', '青瓷', '燕脂', '火舞', '千寻', '九歌', '半夏', '忍冬', '白苏', '辛久', '知返', '映雪', '挽风', '弄影', '惊鸿', '怜星'],
};
// 每个流派优先挑哪一类名库；认不出流派时用通用顺序。
const countyNamePoolByArchetype = {
  active_spirit_girl: ['xingge', 'shijing'],
  factory_shift_girl: ['shijing', 'xingge'],
  reformed_young_wife: ['shijing', 'tangsong'],
  yoga_pants_milf: ['chuci', 'tangsong'],
  gangster_sister: ['tangsong', 'xingge'],
  relapsed_mature_mom: ['tangsong', 'chuci'],
  dance_girl: ['chuci', 'shijing'],
  sports_girl: ['xingge', 'chuci'],
};
function countyNamePoolOrder(archetype) {
  return countyNamePoolByArchetype[archetype] ?? ['shijing', 'tangsong'];
}

function countySuggestedName(id, takenNames, archetype = '') {
  const pools = countyNamePoolOrder(archetype);
  const given = pools.flatMap(key => countyNamePools[key]);
  const authoredNames = new Set(Array.from(countyAuthoredContacts.values(), p => countyNameKey(p.name)));
  const seed = countySeed(id);
  const size = countySurnames.length * given.length;
  for (let step = 0; step < size; step++) {
    const index = (seed + step) % size;
    const name = countySurnames[index % countySurnames.length] + given[Math.floor(index / countySurnames.length) % given.length];
    if (!takenNames.has(name) && !authoredNames.has(name)) return name;
  }
  return '';
}

function countyContactName(id, ...values) {
  return [...values, countyAuthoredContacts.get(id)?.name].find(countyNameKey)?.trim() ?? '';
}

function countyContactDirectory(roster = {}, cast = {}) {
  const knownRoster = Object.create(null);
  for (const [id, record] of Object.entries(roster)) {
    const name = countyContactName(id, record?.name, record?.snapshot?.name, cast[id]?.name);
    if (name) knownRoster[id] = { ...record, name, ...countyContactSpeech(id, record, record) };
  }
  const knownCast = Object.create(null);
  for (const [id, person] of Object.entries(cast)) {
    const name = countyContactName(id, person?.name, knownRoster[id]?.name);
    if (name) knownCast[id] = { ...person, name, ...countyContactSpeech(id, person, knownRoster[id]) };
  }

  const names = new Map();
  const ambiguousNames = new Set();
  const people = new Map([...Object.entries(knownRoster), ...Object.entries(knownCast)]);
  for (const [id, person] of people) {
    const key = countyNameKey(person.name);
    if (!key) continue;
    const original = names.get(key);
    if (original && original !== id) ambiguousNames.add(key);
    if (!original || (countyAuthoredContacts.has(id) && !countyAuthoredContacts.has(original))) names.set(key, id);
  }

  // IDs already present in a save remain independent, even if their display names coincide.
  return { names, ambiguousNames, aliases: new Map(), active: knownCast, roster: knownRoster };
}

function countyMentionedContactIds(text, aliases = new Map()) {
  return new Set((text.match(/girl_[a-z0-9_]+/g) ?? []).map(id => aliases.get(id) ?? id));
}

function findCountyContacts(roster, text, aliases) {
  const mentionedIds = countyMentionedContactIds(text, aliases);
  const contacts = roster.filter(([, person]) => typeof person?.name === 'string' && person.name.trim());
  const explicitNames = new Set(contacts.filter(([id]) => mentionedIds.has(id)).map(([, person]) => person.name));
  return contacts.filter(([id, person]) => mentionedIds.has(id) ||
    (!explicitNames.has(person.name) && text.includes(person.name)));
}

const countyLifeJobs=[{"id":"billiards_shift","placeId":"billiard_hall","title":"台球厅顶班两小时","pay":200,"personId":"girl_sichuan_lin_yaqi","publisher":"皇冠台球厅前台","affinity":3,"detail":"有人临时请假，前台需要帮忙登记台位、核对计时单。"},{"id":"sample_delivery","placeId":"old_cotton_mill","endId":"county_hospital","title":"给医院送一袋样衣","pay":150,"stamina":20,"publisher":"老棉纺厂门房","shift":"day","detail":"到家属区门房核对包裹，再送到医院交给对接的人。"},{"id":"bar_shift","placeId":"paris_bar","title":"夜巴黎临时吧台帮工","pay":300,"publisher":"夜巴黎值班经理","shift":"night","detail":"找值班经理对好班次，帮忙备饮料、收杯和打烊整理。"},{"id":"market_loading","placeId":"north_market","title":"菜场收摊搬货","pay":170,"stamina":12,"publisher":"桥北菜场摊主","shift":"day","detail":"帮摊主把没卖完的纸箱和周转筐搬到仓门，点清数量后当面结账。"},{"id":"parcel_sorting","placeId":"east_parcels","title":"集包场临时分件","pay":240,"stamina":18,"publisher":"东郊集包场调度","shift":"night","detail":"跟值班员按线路分好包裹，把交接表上的件数对齐。"},{"id":"library_boxes","placeId":"county_library","title":"图书馆整理捐书","pay":160,"stamina":8,"publisher":"图书馆服务台","shift":"day","detail":"把捐来的书按清单分箱，交给服务台复核后领今天的工钱。"}];
function readCountyLifeJob(text) {
  const ids=new Set([...String(text||'').matchAll(/^\[金河委托接单 ([a-z0-9_]{1,32})\][ \t]*\r?$/gmu)].map(match=>match[1]));
  return ids.size===1?countyLifeJobs.find(job=>ids.has(job.id) && !countyV61Filter().blocked(job)):undefined;
}
function countyJobStatus(player,jobId) {
  return player?.life_jobs?.[jobId];
}

const quietCountyTurn = text =>
  /(?:(?:退出|关闭|结束)私密模式|退出亲密|结束亲密|离开|改天|先停|停下|到此为止|切回日常|切换日常|只聊日常|转线上|改发微信|看朋友圈|切换到?SFW)/i.test(text) ||
  /^(?:我)?(?:给.{1,35}发微信|回消息|微信约|发私信)/.test(text);

function countyPrivateParticipants(place, scene, cast, player, ids = scene.mode_participants) {
  const privateSpace = scene.space_level === 'L2' || scene.space_level === 'L3';
  if (!privateSpace || (place && Number(scene.space_level[1]) > place.spaces.length)) return [];
  if (!Array.isArray(ids)) return [];
  const adults = new Set(cast.map(([id]) => id));
  return [...new Set(ids)].filter(id => adults.has(id)).sort();
}

function requestsCountyPrivateMode(text) {
  return /(?:开启|进入|切换到?)私密模式/.test(text) &&
    !/(?:别|不要|不想|不必|无需|不用|不|先不)\s*(?:开启|进入|切换到?)私密模式/.test(text);
}
const countyOpeningProfile = [
  ['identity', '身份或称呼', 60],
  ['gender', '性别或称谓', 30],
  ['work', '职业或谋生方式', 80],
  ['appearance', '外形特征', 100],
  ['outfit', '穿着', 90],
  ['personality', '性格与习惯', 90],
  ['speech', '说话方式', 60],
  ['reason', '回乡缘由', 100],
  ['away', '离县经历', 100],
  ['housing', '住处', 80],
  ['vehicle', '交通工具', 60],
  ['ties', '在金河的熟人', 120],
  ['details', '其他背景', 100],
  ['limits', '希望避开的情节', 100],
];
const countyOpeningScene = [
  ['relation', '初遇关系', 60],
  ['archetype', '初遇流派', 20],
  ['hometown', '初遇人物籍贯', 40],
  ['counterpart', '对方设定', 120],
  ['hook', '第一幕怎么开始', 180],
  ['tone', '开场风格', 24],
];

function readCountyOpening(text) {
  if (!text.startsWith('【金河回乡开场】')) return null;
  const fields = Object.fromEntries(text.split(/\r?\n/).slice(1).flatMap(line => {
    const match = line.match(/^([^：:]+)[：:]\s*(.*?)\s*$/);
    return match ? [[match[1], match[2]]] : [];
  }));
  const clock = (fields['到达时间'] || '').match(/^(?:周([一二三四五六日])\s+)?((?:[01][0-9]|2[0-3]):[0-5][0-9])$/);
  const cash = fields['起始现金'];
  const items = fields['随身物品']?.split(/[、，,；;]+/).map(item => item.trim().slice(0, 50)).filter(Boolean);
  const extract = specs => Object.fromEntries(specs.map(([key, label, limit]) => [key, fields[label]?.slice(0, limit)]).filter(([, value]) => value));
  const profile = extract(countyOpeningProfile);
  return {
    location: (fields['落脚地点'] || '').slice(0, 50),
    time: clock ? '周' + (clock[1] || '五') + ' ' + clock[2] : '',
    people: ['0', '1', '2', '3'].includes(fields['初遇人数']) ? Number(fields['初遇人数']) : null,
    dialect: (fields['初遇方言'] || '').slice(0, 12),
    targetNames: (fields['指定姓名'] || '').slice(0, 20),
    nameMode: fields['姓名来源'] === '常见姓名（AI 自拟）' ? 'common' : undefined,
    cash: /^\d{1,12}$/.test(cash || '') ? Number(cash) : undefined,
    items: items?.length ? items.slice(0, 12) : undefined,
    profile,
    scene: extract(countyOpeningScene),
  };
}
const countyRoutes = {"travel":{"old":{"old":0,"gold":8,"river":15,"north":15,"education":27,"civic":21,"transit":22,"south_ind":20,"west_new":12,"east_logistics":33,"west_town":35,"south_town":41,"resort_bay":22},"gold":{"old":8,"gold":0,"river":7,"north":23,"education":28,"civic":13,"transit":14,"south_ind":28,"west_new":20,"east_logistics":25,"west_town":43,"south_town":49,"resort_bay":19},"river":{"old":15,"gold":7,"river":0,"north":17,"education":25,"civic":10,"transit":17,"south_ind":33,"west_new":22,"east_logistics":28,"west_town":45,"south_town":52,"resort_bay":12},"north":{"old":15,"gold":23,"river":17,"north":0,"education":12,"civic":27,"transit":34,"south_ind":35,"west_new":27,"east_logistics":45,"west_town":50,"south_town":56,"resort_bay":29},"education":{"old":27,"gold":28,"river":25,"north":12,"education":0,"civic":15,"transit":22,"south_ind":38,"west_new":39,"east_logistics":33,"west_town":62,"south_town":57,"resort_bay":37},"civic":{"old":21,"gold":13,"river":10,"north":27,"education":15,"civic":0,"transit":7,"south_ind":23,"west_new":32,"east_logistics":18,"west_town":55,"south_town":42,"resort_bay":22},"transit":{"old":22,"gold":14,"river":17,"north":34,"education":22,"civic":7,"transit":0,"south_ind":16,"west_new":34,"east_logistics":11,"west_town":57,"south_town":35,"resort_bay":29},"south_ind":{"old":20,"gold":28,"river":33,"north":35,"education":38,"civic":23,"transit":16,"south_ind":0,"west_new":32,"east_logistics":27,"west_town":55,"south_town":21,"resort_bay":42},"west_new":{"old":12,"gold":20,"river":22,"north":27,"education":39,"civic":32,"transit":34,"south_ind":32,"west_new":0,"east_logistics":45,"west_town":23,"south_town":53,"resort_bay":10},"east_logistics":{"old":33,"gold":25,"river":28,"north":45,"education":33,"civic":18,"transit":11,"south_ind":27,"west_new":45,"east_logistics":0,"west_town":68,"south_town":24,"resort_bay":40},"west_town":{"old":35,"gold":43,"river":45,"north":50,"education":62,"civic":55,"transit":57,"south_ind":55,"west_new":23,"east_logistics":68,"west_town":0,"south_town":76,"resort_bay":33},"south_town":{"old":41,"gold":49,"river":52,"north":56,"education":57,"civic":42,"transit":35,"south_ind":21,"west_new":53,"east_logistics":24,"west_town":76,"south_town":0,"resort_bay":63},"resort_bay":{"old":22,"gold":19,"river":12,"north":29,"education":37,"civic":22,"transit":29,"south_ind":42,"west_new":10,"east_logistics":40,"west_town":33,"south_town":63,"resort_bay":0}},"zones":{"old":{"name":"老城","entry":"night_market","eventGroup":"trade"},"gold":{"name":"金街","entry":"arcade","eventGroup":"nightlife"},"river":{"name":"滨河商业区","entry":"shanghai_club","eventGroup":"nightlife"},"north":{"name":"桥北","entry":"bridge_north","eventGroup":"home"},"education":{"name":"北岸文教区","entry":"county_school","eventGroup":"education"},"civic":{"name":"城东公共服务区","entry":"county_hospital","eventGroup":"services"},"transit":{"name":"城东交通片区","entry":"bus_station","eventGroup":"transport"},"south_ind":{"name":"城南产业园","entry":"industrial_park","eventGroup":"factory"},"west_new":{"name":"城西新区","entry":"west_square","eventGroup":"leisure"},"east_logistics":{"name":"东郊物流区","entry":"east_parcels","eventGroup":"logistics"},"west_town":{"name":"西河镇","entry":"xihe_fair","eventGroup":"town"},"south_town":{"name":"南岗镇村","entry":"nangang_center","eventGroup":"town"},"resort_bay":{"name":"金水湾度假新区","entry":"jinshui_resort","eventGroup":"resort"}}};
// BEGIN_JINHE_COUNTY_ROUTES
const countyRoutePlaces = [{"id":"night_market","name":"解放路夜市","aliases":["解放路","夜市"],"spaces":["摊位主街与霓虹电驴区","摊位后头堆满空箱的背光暗巷与电驴后座","顺势带回的夜市楼上日租钟点单间"],"zone":"old","eventGroup":"trade","social":true,"adultPrivate":true},{"id":"billiard_hall","name":"皇冠台球厅","aliases":["皇冠球厅","球厅","台球厅"],"spaces":["收银台与散客球桌（俯身架杆露沟）","拉上百叶窗的靠窗包厢（贴身教球摸腰）","反锁的楼上店主休息室（呢绒球桌与皮沙发）"],"zone":"old","eventGroup":"nightlife","social":true,"adultPrivate":true},{"id":"arcade","name":"大玩家电玩城","aliases":["电玩城"],"spaces":["街机大厅与跳舞机（短裙扭腰炫技）","大头贴布帘机舱与换奖台死角（隔帘偷摸）","打烊反锁的值班内室"],"zone":"gold","eventGroup":"nightlife","social":true,"adultPrivate":true},{"id":"mixue_gate","name":"金街奶茶店","aliases":["蜜雪冰城","奶茶店"],"spaces":["点单吧台与街面电驴停靠区","打烊刷桶后的幽暗后门台阶","反锁的店后原料休息小隔间"],"zone":"gold","eventGroup":"trade","social":true,"adultPrivate":true},{"id":"net_cafe","name":"零点网咖","aliases":["零点电竞网咖","电竞网咖","网咖"],"spaces":["前台与散客大厅（网管弯腰开机）","磨砂推拉门双人沙发包间（毯下黑丝蹭腿）","反锁的包夜独立暗房（电竞椅骑乘）"],"zone":"old","eventGroup":"nightlife","social":true,"adultPrivate":true},{"id":"bridge_north","name":"桥北老小区","aliases":["桥北旧小区","桥北住区","桥北"],"spaces":["小区门口与楼下夜市摊","昏暗楼梯转角（真空大T恤拿外卖）","反锁的合租女生单间（凌乱单人床）"],"zone":"north","eventGroup":"home","adultPrivate":true},{"id":"county_school","name":"金河实验小学与一中天桥","aliases":["县一中","一中","实验小学","学校门口","接娃点","校门口"],"spaces":["校门外林荫道与改装电驴接送排（年轻辣妈扎堆刷抖音）","校门斜对面奶茶店二楼半封闭卡座与SUV后排车窗内","趁孩子上晚托班反锁的附近少妇独居婚房（墙上还挂着结婚照）"],"zone":"education","eventGroup":"education","social":true,"adultPrivate":true},{"id":"vocational_school","name":"金河县职业技术学校","aliases":["职校","职业技术学校"],"spaces":["职校门口小吃摊与电驴停靠排","实训楼楼梯转角与自行车棚深处","反锁的幼师舞蹈练功房与空宿舍"],"zone":"education","eventGroup":"education","adultPrivate":true},{"id":"county_hospital","name":"金河县人民医院","aliases":["县医院","人民医院"],"zone":"civic","eventGroup":"services"},{"id":"bus_station","name":"金河县汽车客运站","aliases":["客运站","汽车站"],"zone":"transit","eventGroup":"transport"},{"id":"industrial_park","name":"城南园区","aliases":["城南工业园","工业园","园区"],"zone":"south_ind","eventGroup":"factory"},{"id":"golden_years","name":"金色年华KTV","aliases":["金色年华"],"spaces":["霓虹前厅与走廊（亮片短裙迎客）","调暗顶灯的KTV包厢（骰子喂酒摸腿）","反锁的包房独立卫生间与深处皮沙发"],"zone":"old","eventGroup":"nightlife","adultPrivate":true},{"id":"joy_ktv","name":"欢乐迪量贩KTV","aliases":["欢乐迪"],"spaces":["量贩接待大厅","关掉主灯的欢唱包房（贴身摇骰子）","反锁的尽头VIP小包厢"],"zone":"old","eventGroup":"nightlife","adultPrivate":true},{"id":"shanghai_club","name":"夜上海娱乐城","aliases":["夜上海"],"spaces":["霓虹门厅与落客区","卡座与半拉帘包间（贴耳敬酒）","反锁的后场VIP休息暗房"],"zone":"river","eventGroup":"nightlife","adultPrivate":true},{"id":"moulin_rouge","name":"红磨坊KTV","aliases":["红磨坊"],"spaces":["支路小大厅","幽暗双人小包房（隔衣揉捏）","反锁的里间软塌包厢"],"zone":"old","eventGroup":"nightlife","adultPrivate":true},{"id":"feiyu_cafe","name":"飞宇网咖","aliases":["飞宇"],"spaces":["烟雾缭绕的散客区","拉帘小包间（耳机静音桌下偷欢）","反锁的包夜双人榻榻米包房"],"zone":"gold","eventGroup":"nightlife","adultPrivate":true},{"id":"star_net","name":"星际网络会所","aliases":["星际网咖"],"spaces":["电竞大厅","半封闭情侣卡座（并排贴腿开黑）","反锁的豪华双人电竞私密间"],"zone":"gold","eventGroup":"nightlife","adultPrivate":true},{"id":"longteng_spa","name":"龙腾足疗","aliases":[],"spaces":["前台迎宾区","拉上厚绒帘的足疗包间（小腿涂精油）","反锁的二楼泰式暗房"],"zone":"river","eventGroup":"nightlife","adultPrivate":true},{"id":"jinzu_spa","name":"金足阁养生馆","aliases":["金足阁"],"spaces":["接待前厅","薰衣草香薰半私密包间（贴身按肩）","反锁的里层独立水疗房"],"zone":"river","eventGroup":"nightlife","adultPrivate":true},{"id":"kangle_spa","name":"康乐足道","aliases":["康乐足疗"],"spaces":["街坊门厅","拉帘按摩床位（隔帘摸手）","反锁的后院员工休息单间"],"zone":"river","eventGroup":"nightlife","adultPrivate":true},{"id":"royal_club","name":"皇家商务会所","aliases":["皇家会所"],"spaces":["泊车前厅","奢华包厢沙发区（选台敬酒）","反锁的包厢内附设休息暗间"],"zone":"river","eventGroup":"nightlife","adultPrivate":true},{"id":"east_club","name":"东方休闲会所","aliases":["东方会所"],"spaces":["休闲大堂","半掩门的茶艺棋牌包间","反锁的套间内室"],"zone":"river","eventGroup":"nightlife","adultPrivate":true},{"id":"paris_bar","name":"夜巴黎酒吧","aliases":["夜巴黎"],"spaces":["重低音吧台与散台","昏暗死角卡座与店员侧廊（借酒壁咚）","反锁的吧台后方储酒休息室"],"zone":"river","eventGroup":"nightlife","adultPrivate":true},{"id":"yuzhi_spa","name":"御指轩按摩店","aliases":["御指轩"],"spaces":["沿街前台","挂着粉灯的推拿小包间","反锁的二楼单人私密房"],"zone":"river","eventGroup":"nightlife","adultPrivate":true},{"id":"silk_club","name":"丝足会馆","aliases":[],"spaces":["支路门厅","调暗灯光的丝足包间（黑丝足尖蹭腿）","反锁的深度定制VIP暗房"],"zone":"river","eventGroup":"nightlife","adultPrivate":true},{"id":"tian_bath","name":"天上人间洗浴中心","aliases":["天上人间","洗浴中心"],"spaces":["洗浴大堂与休息大厅","拉帘贵宾休息榻（浴袍半敞）","反锁的楼上单人搓澡/按摩包房"],"zone":"river","eventGroup":"nightlife","adultPrivate":true},{"id":"starlight_stream","name":"星光直播工作室","aliases":["星光工作室","直播工作室"],"spaces":["公共化妆间与选品区","亮着环形补光灯的独立直播格（镜头外偷摸）","下播后反锁的带床休息间"],"zone":"old","eventGroup":"trade","adultPrivate":true},{"id":"fashion_hair","name":"时尚造型美发店","aliases":["时尚造型","美发店"],"spaces":["剪发等位区","拉上珠帘的昏暗洗头间（仰躺贴胸）","关门后反锁的里侧染烫小间"],"zone":"gold","eventGroup":"trade","adultPrivate":true},{"id":"fingertip_nails","name":"指尖艺术美甲店","aliases":["指尖艺术","美甲店"],"spaces":["美甲选色前台","拉上纱帘的VIP美甲美睫软榻","打烊后反锁的店里阁楼小间"],"zone":"gold","eventGroup":"trade","adultPrivate":true},{"id":"fashion_clothes","name":"潮流前线服装店","aliases":["潮流前线","服装店"],"spaces":["挂满辣妹装的店面","拉上布帘的狭窄试衣间（贴身帮拉拉链）","反锁的店后小仓库"],"zone":"gold","eventGroup":"trade","adultPrivate":true},{"id":"hongda_factory","name":"宏达电子厂","aliases":["宏达","电子厂"],"zone":"south_ind","eventGroup":"factory"},{"id":"old_wet_market","name":"解放路早市","aliases":["老城菜场"],"zone":"old","eventGroup":"trade"},{"id":"repair_alley","name":"同兴修车巷","aliases":["修车巷"],"spaces":["修车铺巷口","堆满轮胎与粉壳配件的铺面里间","拉下卷闸门后的二楼小阁楼"],"zone":"old","eventGroup":"trade","adultPrivate":true},{"id":"night_bridge","name":"解放桥南桥头","aliases":["南桥头"],"spaces":["主桥步道与吹风栏杆","桥墩下背光的河堤暗角（电驴后座拥吻）","桥下防汛旧值班室背风处"],"zone":"old","eventGroup":"leisure","adultPrivate":true},{"id":"jinjie_square","name":"金街商贸广场","aliases":["金街"],"zone":"gold","eventGroup":"trade","social":true},{"id":"photo_studio","name":"青禾照相馆","aliases":["青禾照相馆"],"spaces":["选片前台","拉上黑绒幕布的独立影棚（摆私房姿势）","反锁的暗房与修图内室"],"zone":"gold","eventGroup":"trade","adultPrivate":true},{"id":"flower_shop","name":"沿街栀子花店","aliases":["栀子花店"],"zone":"gold","eventGroup":"trade"},{"id":"river_walk","name":"金水河南岸步道","aliases":["河南岸步道"],"zone":"river","eventGroup":"leisure"},{"id":"river_inn","name":"临江旅舍","aliases":["临江旅舍"],"spaces":["小旅舍前台等候区","灯光昏黄的二楼走廊","反锁的临江大床钟点房/过夜房"],"zone":"river","eventGroup":"home","adultPrivate":true},{"id":"north_market","name":"桥北农贸市场","aliases":["桥北菜场"],"zone":"north","eventGroup":"trade"},{"id":"north_service","name":"桥北社区服务站","aliases":["桥北服务站"],"zone":"north","eventGroup":"services"},{"id":"bridge_north_gate","name":"解放桥北桥头","aliases":["北桥头"],"zone":"north","eventGroup":"transport"},{"id":"county_library","name":"金河县图书馆","aliases":["县图书馆"],"zone":"education","eventGroup":"education"},{"id":"adult_school","name":"北岸技能夜校","aliases":["技能夜校","夜校"],"spaces":["夜校走廊与报名台","拉上窗帘的美甲化妆实操间","下课后反锁的里侧休息室"],"zone":"education","eventGroup":"education","adultPrivate":true},{"id":"government_hall","name":"金河县政务服务中心","aliases":["政务大厅"],"zone":"civic","eventGroup":"services"},{"id":"county_gym","name":"金河县体育馆","aliases":["县体育馆"],"zone":"civic","eventGroup":"leisure"},{"id":"hospital_street","name":"医院后街便民巷","aliases":["医院后街"],"zone":"civic","eventGroup":"services"},{"id":"bus_hub","name":"东站公交枢纽","aliases":["公交枢纽"],"zone":"transit","eventGroup":"transport"},{"id":"ride_pickup","name":"东站接客广场","aliases":["接客广场"],"zone":"transit","eventGroup":"transport"},{"id":"county_link_stop","name":"东城城乡客运泊位","aliases":["城乡客运泊位"],"zone":"transit","eventGroup":"transport"},{"id":"industrial_food","name":"南园工人饭街","aliases":["工人饭街"],"zone":"south_ind","eventGroup":"trade","social":true},{"id":"textile_shop","name":"兴南制衣车间","aliases":["兴南制衣"],"zone":"south_ind","eventGroup":"factory"},{"id":"workers_dorm","name":"南园员工宿舍","aliases":["南园宿舍"],"spaces":["宿舍楼下门卫与外卖架","挂满内衣丝袜的走廊阳台","趁室友上夜班反锁的女生宿舍单间"],"zone":"south_ind","eventGroup":"home","adultPrivate":true},{"id":"west_square","name":"西环邻里广场","aliases":["西环广场"],"zone":"west_new","eventGroup":"leisure","social":true},{"id":"west_apartment","name":"锦西公寓","aliases":["锦西公寓"],"spaces":["公寓楼下门禁与电梯间","铺着地毯的安静走廊","反锁的网红风独居单身公寓"],"zone":"west_new","eventGroup":"home","adultPrivate":true},{"id":"west_sports","name":"西城青年球场","aliases":["西城球场"],"zone":"west_new","eventGroup":"leisure","social":true},{"id":"west_convenience","name":"西环24小时便利店","aliases":["西环便利店"],"zone":"west_new","eventGroup":"trade"},{"id":"east_parcels","name":"东郊快递集包场","aliases":["东郊集包场"],"zone":"east_logistics","eventGroup":"logistics"},{"id":"truck_yard","name":"东郊货运停车场","aliases":["货车停车场"],"zone":"east_logistics","eventGroup":"logistics"},{"id":"wholesale_market","name":"东郊蔬果批发市场","aliases":["蔬果批发市场"],"zone":"east_logistics","eventGroup":"logistics"},{"id":"xihe_fair","name":"西河老集","aliases":["西河集市"],"zone":"west_town","eventGroup":"town","social":true},{"id":"xihe_dyke","name":"西河堤渡口","aliases":["西河渡口"],"spaces":["渡口桥头吹风处","芦苇遮挡的河堤柳树下（车座亲热）","废弃渡口值班小木屋"],"zone":"west_town","eventGroup":"leisure","adultPrivate":true},{"id":"xihe_repair","name":"西河综合修理铺","aliases":["西河修理铺"],"zone":"west_town","eventGroup":"town"},{"id":"nangang_center","name":"南岗中心村","aliases":["南岗镇上"],"zone":"south_town","eventGroup":"town"},{"id":"nangang_orchard","name":"岭脚果园","aliases":["南岗果园"],"spaces":["果园入口与分拣棚","枝叶茂密的果林深处小径","反锁的看园人木屋单间"],"zone":"south_town","eventGroup":"town","adultPrivate":true},{"id":"nangang_station","name":"南岗镇线终点","aliases":["南岗镇线"],"zone":"south_town","eventGroup":"transport"},{"id":"old_cotton_mill","name":"老棉纺厂家属区","aliases":["棉纺厂","老棉纺厂","老茶馆","棉纺厂家属院"],"spaces":["老茶馆外雨棚与青石板街口","家属院老楼昏暗楼道与自行车棚","顶楼带露台的复古小公寓单间"],"zone":"old","eventGroup":"home","social":true,"adultPrivate":true},{"id":"jazz_bar","name":"夜色爵士清吧","aliases":["夜色清吧","夜色酒吧"],"spaces":["吧台与爵士舞台","靠江卡座","后场休息室"],"zone":"river","eventGroup":"nightlife","social":true,"adultPrivate":true},{"id":"jinshui_resort","name":"金水湾半山温泉度假村","aliases":["金水湾温泉","半山温泉","温泉度假村","温泉"],"spaces":["露天无边际泡池与香槟吧（比基尼辣妹与少妇云集）","半山竹林私汤泡池（雾气缭绕水下贴身磨蹭）","反锁的总统温泉别墅套房"],"zone":"resort_bay","eventGroup":"resort","social":true,"adultPrivate":true},{"id":"yunding_mansions","name":"云顶江景壹号","aliases":["云顶","云顶江景","江景壹号","大平层"],"spaces":["入户大堂与景观泳池","地下私人车库豪车后排与专属入户电梯","270度落地窗江景主卧（俯瞰全县霓虹实战）"],"zone":"resort_bay","eventGroup":"resort","social":true,"adultPrivate":true},{"id":"emerald_villas","name":"翡翠湾独栋别墅群","aliases":["翡翠湾","独栋别墅","别墅区"],"spaces":["环湖林荫道（夜跑瑜伽裤人妻出没）","别墅恒温私人酒窖与家庭影院","反锁的挑高奢华主卧与露台按摩浴缸"],"zone":"resort_bay","eventGroup":"resort","social":true,"adultPrivate":true},{"id":"lulu_pilates","name":"云端空中普拉提会馆","aliases":["普拉提","瑜伽馆","空中普拉提"],"spaces":["落地镜公共拉伸厅（满眼蜜桃臀与紧身瑜伽裤）","半拉纱帘的VIP私教核心床室（手把手矫正体态贴臀深入）","反锁的香薰淋浴更衣单间"],"zone":"resort_bay","eventGroup":"resort","social":true,"adultPrivate":true},{"id":"gold_yacht_club","name":"金水湾游艇与马术俱乐部","aliases":["游艇俱乐部","游艇会","马术俱乐部"],"spaces":["临江甲板餐吧","游艇下层半封闭船舱沙龙","驶向江心锚泊后的游艇主卧大床"],"zone":"resort_bay","eventGroup":"resort","social":true,"adultPrivate":true},{"id":"black_gold_lounge","name":"黑金私享雪茄会所","aliases":["黑金会所","雪茄会所","黑金"],"spaces":["爵士吧台与散座","隔音暗门后的VIP雪茄牌局包房","会所顶层老板娘专属休息暗室"],"zone":"resort_bay","eventGroup":"resort","social":true,"adultPrivate":true},{"id":"university_town_gate","name":"金河大学城（高教园主门）","zone":"education","aliases":["大学城","高教园"],"spaces":["校外便民商铺","接驳点"],"eventGroup":"campus","social":true,"adultPrivate":false,"tag":"campus"},{"id":"campus_food_street","name":"大学城后街堕落街","zone":"education","aliases":["堕落街","大学城后街","大学城堕落街"],"spaces":["校外便民商铺","接驳点"],"eventGroup":"campus","social":true,"adultPrivate":false,"tag":"campus"},{"id":"campus_esports_inn","name":"大学城电竞酒店与日租民宿","zone":"education","aliases":["大学城电竞酒店","日租民宿"],"spaces":["校外便民商铺","接驳点"],"eventGroup":"campus","social":true,"adultPrivate":false,"tag":"campus"},{"id":"second_high_street","name":"金河二中南门文印奶茶街","zone":"education","aliases":["二中","二中南门"],"spaces":["校外便民商铺","接驳点"],"eventGroup":"education","social":true,"adultPrivate":false,"tag":"campus"},{"id":"peidu_community","name":"一中陪读小区与家长接送角","zone":"education","aliases":["陪读小区","家长接送角"],"spaces":["校外便民商铺","接驳点"],"eventGroup":"education","social":true,"adultPrivate":false,"tag":"campus"},{"id":"vocational_back_alley","name":"职校后墙台球零食铺","zone":"education","aliases":["职校后街","技校后墙"],"spaces":["校外便民商铺","接驳点"],"eventGroup":"education","social":true,"adultPrivate":false,"tag":"campus"},{"id":"bank_street","name":"建设路银行街（农商行/工行）","zone":"civic","aliases":["银行街","农商行","工商银行"],"spaces":["临街接待区","等候处"],"eventGroup":"finance","social":true,"adultPrivate":false,"tag":"finance"},{"id":"traffic_police","name":"城东交警大队与扣车场","zone":"civic","aliases":["交警队","扣车场"],"spaces":["业务窗口","门外等候处"],"eventGroup":"civic_order","social":true,"adultPrivate":false,"tag":"civic"},{"id":"police_station","name":"解放路派出所","zone":"civic","aliases":["派出所"],"spaces":["业务窗口","门外等候处"],"eventGroup":"civic_order","social":false,"adultPrivate":false,"tag":"civic"},{"id":"civil_affairs","name":"民政局婚姻登记处","zone":"civic","aliases":["民政局","婚姻登记处"],"spaces":["业务窗口","门外等候处"],"eventGroup":"civic_order","social":true,"adultPrivate":false,"tag":"civic"},{"id":"county_court","name":"金河县人民法院","zone":"civic","aliases":["县法院","法院"],"spaces":["业务窗口","门外等候处"],"eventGroup":"civic_order","social":false,"adultPrivate":false,"tag":"civic"},{"id":"labor_talent_market","name":"县城人才与劳务市场","zone":"civic","aliases":["人才市场","劳务市场"],"spaces":["业务窗口","门外等候处"],"eventGroup":"services","social":true,"adultPrivate":false,"tag":"civic"},{"id":"pawn_shop","name":"信诚典当寄卖行","zone":"old","aliases":["典当行","当铺","寄卖行"],"spaces":["临街接待区","等候处"],"eventGroup":"finance","social":true,"adultPrivate":false,"tag":"finance"},{"id":"ninebot_mod_shop","name":"九号电驴旗舰改装铺","zone":"old","aliases":["电驴改装铺","九号旗舰店"],"spaces":["到达口","候车区"],"eventGroup":"trade","social":true,"adultPrivate":false,"tag":"transit"},{"id":"self_car_wash","name":"24小时自助洗车房","zone":"old","aliases":["自助洗车房"],"spaces":["临街门面","门口等候点"],"eventGroup":"trade","social":true,"adultPrivate":false,"tag":"life"},{"id":"old_realty_agency","name":"老城房产与商铺中介","zone":"old","aliases":["房产中介","商铺中介"],"spaces":["临街接待区","等候处"],"eventGroup":"services","social":true,"adultPrivate":false,"tag":"finance"},{"id":"used_phone_mart","name":"金街二手数码手机城","zone":"gold","aliases":["二手手机城","数码城"],"spaces":["入口","服务区"],"eventGroup":"trade","social":true,"adultPrivate":false,"tag":"mall"},{"id":"private_cinema","name":"蓝调私人点播影院","zone":"gold","aliases":["私人影院","点播影院"],"spaces":["入口","服务区"],"eventGroup":"mall","social":true,"adultPrivate":false,"tag":"mall"},{"id":"cat_cafe_pet","name":"糯米猫咖与宠物生活馆","zone":"gold","aliases":["猫咖","宠物店"],"spaces":["临街门面","门口等候点"],"eventGroup":"leisure","social":true,"adultPrivate":false,"tag":"life"},{"id":"wanxiang_plaza","name":"金河万象广场（综合体）","zone":"west_new","aliases":["万象广场","吾悦广场","大商场"],"spaces":["入口","服务区"],"eventGroup":"mall","social":true,"adultPrivate":false,"tag":"mall"},{"id":"light_aesthetic_clinic","name":"轻医美与皮肤管理工作室","zone":"west_new","aliases":["轻医美","皮肤管理"],"spaces":["入口","服务区"],"eventGroup":"mall","social":true,"adultPrivate":false,"tag":"mall"},{"id":"mcn_photo_studio","name":"星橙MCN网红摄影基地","zone":"west_new","aliases":["MCN基地","摄影基地"],"spaces":["入口","服务区"],"eventGroup":"mall","social":true,"adultPrivate":false,"tag":"mall"},{"id":"self_billiards_24h","name":"24小时无人自助台球厅","zone":"west_new","aliases":["自助台球"],"spaces":["入口","服务区"],"eventGroup":"leisure","social":true,"adultPrivate":false,"tag":"mall"},{"id":"iron_fitness_gym","name":"铁馆24小时健身房","zone":"west_new","aliases":["铁馆","健身房"],"spaces":["临街门面","门口等候点"],"eventGroup":"leisure","social":true,"adultPrivate":false,"tag":"life"},{"id":"high_speed_rail","name":"金河东站（高铁站）","zone":"transit","aliases":["金河东站","高铁站","动车站"],"spaces":["到达口","候车区"],"eventGroup":"transport","social":true,"adultPrivate":false,"tag":"transit"},{"id":"used_car_loan_row","name":"宏发二手车与分期车行","zone":"transit","aliases":["二手车行","分期车行"],"spaces":["临街接待区","等候处"],"eventGroup":"finance","social":true,"adultPrivate":false,"tag":"finance"},{"id":"highway_service_gate","name":"城东高速收费站与服务区","zone":"transit","aliases":["高速收费站","高速服务区"],"spaces":["到达口","候车区"],"eventGroup":"transport","social":false,"adultPrivate":false,"tag":"transit"},{"id":"laundry_24h","name":"桥北24小时自助洗衣房","zone":"north","aliases":["自助洗衣房","烘干房"],"spaces":["临街门面","门口等候点"],"eventGroup":"home","social":true,"adultPrivate":false,"tag":"life"},{"id":"cainiao_mart","name":"桥北菜鸟驿站与社区超市","zone":"north","aliases":["菜鸟驿站","桥北驿站"],"spaces":["临街门面","门口等候点"],"eventGroup":"home","social":true,"adultPrivate":false,"tag":"life"},{"id":"north_chess_teahouse","name":"老小区棋牌茶室","zone":"north","aliases":["棋牌室","麻将馆"],"spaces":["临街门面","门口等候点"],"eventGroup":"leisure","social":true,"adultPrivate":false,"tag":"life"},{"id":"south_labor_street","name":"南园劳务中介一条街","zone":"south_ind","aliases":["南园中介街","日结招工口"],"spaces":["业务窗口","门外等候处"],"eventGroup":"factory","social":true,"adultPrivate":false,"tag":"civic"},{"id":"driving_school_field","name":"金河驾校城郊练车场","zone":"east_logistics","aliases":["金河驾校","练车场"],"spaces":["路口","休息区"],"eventGroup":"suburb_life","social":true,"adultPrivate":false,"tag":"suburb"},{"id":"jinshui_cruise_pier","name":"金水河夜游画舫码头","zone":"river","aliases":["画舫码头","夜游码头"],"spaces":["游客入口","观景与休息区"],"eventGroup":"tourism","social":true,"adultPrivate":false,"tag":"tourism"},{"id":"river_sandbar_beach","name":"金水河心沙洲沙滩公园","zone":"river","aliases":["河心沙洲","沙滩公园"],"spaces":["游客入口","观景与休息区"],"eventGroup":"tourism","social":true,"adultPrivate":false,"tag":"tourism"},{"id":"jinshui_canyon_rafting","name":"金水峡谷漂流与玻璃栈道景区","zone":"resort_bay","aliases":["金水峡谷","玻璃栈道","漂流景区"],"spaces":["游客入口","观景与休息区"],"eventGroup":"tourism","social":true,"adultPrivate":false,"tag":"tourism"},{"id":"cloud_peak_homestay","name":"半山云海网红民宿村与无边泳池","zone":"resort_bay","aliases":["半山民宿村","云海民宿"],"spaces":["游客入口","观景与休息区"],"eventGroup":"tourism","social":true,"adultPrivate":false,"tag":"tourism"},{"id":"xihe_ancient_wharf","name":"西河水乡古镇与青石老码头","zone":"west_town","aliases":["西河古镇","青石码头","古镇老街"],"spaces":["游客入口","观景与休息区"],"eventGroup":"tourism","social":true,"adultPrivate":false,"tag":"tourism"},{"id":"reservoir_camp","name":"金水库环湖露营基地","zone":"west_town","aliases":["金水库","露营基地"],"spaces":["游客入口","观景与休息区"],"eventGroup":"tourism","social":true,"adultPrivate":false,"tag":"tourism"},{"id":"lake_farmhouse","name":"西河渔家乐与荷塘木栈道","zone":"west_town","aliases":["渔家乐","农家乐","荷塘栈道"],"spaces":["游客入口","观景与休息区"],"eventGroup":"suburb_life","social":true,"adultPrivate":false,"tag":"tourism"},{"id":"bamboo_waterfall_valley","name":"南岭翠竹溪谷与龙潭瀑布","zone":"south_town","aliases":["龙潭瀑布","翠竹溪谷","南岭景区"],"spaces":["游客入口","观景与休息区"],"eventGroup":"tourism","social":true,"adultPrivate":false,"tag":"tourism"},{"id":"south_ridge_overlook","name":"南岭云顶观景台与日出露营坡","zone":"south_town","aliases":["南岭观景台","山顶观景台"],"spaces":["游客入口","观景与休息区"],"eventGroup":"suburb_life","social":true,"adultPrivate":false,"tag":"tourism"},{"id":"old_cement_rooftop","name":"废弃水泥厂天台","zone":"south_town","aliases":["老水泥厂","水泥厂天台"],"spaces":["路口","休息区"],"eventGroup":"suburb_life","social":true,"adultPrivate":false,"tag":"suburb"}];
const countyIntentRules = [["university_town_gate",["高校","上大学","大学城"]],["campus_food_street",["大学城小吃","后街夜市","大学城夜市","后街小吃"]],["campus_esports_inn",["开黑过夜","大学城钟点房","电竞酒店","大学城民宿"]],["peidu_community",["家长群","陪读少妇","接娃","接孩子"]],["bank_street",["取钱","存钱","转账","办卡","ATM","银行","取现","办银行卡"]],["traffic_police",["捞车","查车","交罚款","违章处理","交警","扣车","违章"]],["police_station",["报案","做笔录","治安调解","报警"]],["civil_affairs",["领证","离婚冷静期","离婚"]],["county_court",["起诉","开庭","债务调解","讨债调解"]],["labor_talent_market",["找工作","招工","求职"]],["pawn_shop",["典当","变现","回收黄金","二奢回收","抵押","二奢变现"]],["ninebot_mod_shop",["改电驴","换电池","改底盘灯","换电瓶","改装九号"]],["self_car_wash",["洗车","冲水"]],["old_realty_agency",["租房","盘店","看门面","买房","找房","盘铺"]],["used_phone_mart",["修手机","卖手机","贴膜","二手手机","回收手机"]],["private_cinema",["私人影院","包厢看电影"]],["cat_cafe_pet",["撸猫","买猫粮"]],["wanxiang_plaza",["看电影","逛商场","海底捞","地下车库","综合体","电影院"]],["light_aesthetic_clinic",["做脸","美容","水光针","皮肤管理"]],["mcn_photo_studio",["拍短视频","直播基地","拍大片","网红摄影","MCN"]],["self_billiards_24h",["通宵打台球","无人球房"]],["iron_fitness_gym",["健身","撸铁","瑜伽"]],["high_speed_rail",["坐高铁","接站","送站","出差回来","高铁","动车"]],["used_car_loan_row",["买车","二手车","车贷分期","车贷","分期车","买二手车"]],["highway_service_gate",["上高速","服务区","高速口"]],["laundry_24h",["洗衣服","烘干","自助洗衣"]],["cainiao_mart",["拿快递","寄包裹","寄快递","菜鸟"]],["north_chess_teahouse",["打麻将","打牌"]],["south_labor_street",["打日结","找厂工","进厂","招工","找工作"]],["driving_school_field",["学车","练科二","练科三","考驾照","驾校","练车","科二","科三"]],["jinshui_cruise_pier",["坐游船","夜游金水河","画舫","夜游","游船","码头坐船"]],["river_sandbar_beach",["河边沙滩","野餐晒太阳","放风筝","沙洲","露营公园"]],["jinshui_canyon_rafting",["漂流","玻璃栈道","景区门票","峡谷"]],["cloud_peak_homestay",["网红民宿","无边泳池","半山泡汤","半山民宿","云海"]],["xihe_ancient_wharf",["逛古镇","水乡","穿汉服","乌篷船","古镇","汉服"]],["reservoir_camp",["露营","水库","搭帐篷","湖边烧烤","湖边露营"]],["lake_farmhouse",["农家乐","钓鱼","吃河鲜","荷塘"]],["bamboo_waterfall_valley",["看瀑布","爬山","竹林溪谷","徒步","瀑布","竹林","溪谷"]],["south_ridge_overlook",["看夜景","看日出","山顶兜风","看全县夜景"]],["old_cement_rooftop",["天台","废墟打卡","天台废墟"]]];
const countyPlacesById = new Map(countyRoutePlaces.map(place => [place.id, place]));

const countyAliasIndex = countyRoutePlaces
  .flatMap(place => [place.name, ...place.aliases].map(name => [name.toLowerCase(), place]))
  .sort(([a], [b]) => b.length - a.length);
const countyIntentIndex = new Map();
for (const [id, terms] of countyIntentRules) {
  for (const term of terms) {
    const key = term.toLowerCase();
    if (!countyIntentIndex.has(key)) countyIntentIndex.set(key, []);
    countyIntentIndex.get(key).push(countyPlacesById.get(id));
  }
}
const countyIntentTerms = [...countyIntentIndex.keys()].sort((a, b) => b.length - a.length);

function countyPlaceIntent(input, openingLocation, currentZone) {
  const folded = (openingLocation || input).toLowerCase();
  const matches = [];
  for (const [name, place] of countyAliasIndex) {
    if (folded.includes(name) && !matches.some(other => other.name.length > name.length && other.name.includes(name))) {
      matches.push({ name, place });
    }
  }
  const askingDirections = /怎么去|怎么走|怎么到|如何去|如何到|在哪儿|在哪里|哪个.{0,5}(?:近|方便)|哪(?:个|边)好走|怎么选/.test(input);
  const wantsMove = Boolean(openingLocation) ||
    /(?:^|[，。！？；,]|我|咱|我们|直接|出门|然后|先|再|附近|顺路|打算|想|要)(?:走去|前往|转去|去|到|进)/.test(input) &&
    !askingDirections && !/(?:不去|不想去|不要去|别去|吗[？?。]?$)/.test(input);
  const askingPlace = askingDirections ||
    /哪儿|哪里|几点|多少钱|营业|打听|问路|关门|开门|价位|工资|发薪|有什么|有没有|有哪些|介绍一下/.test(input);
  const query = folded.replace(/[\s。！？!?]+$/u, '').trim();
  const existence = query.replace(/^(?:金河(?:县|城)?|这里|这儿)?\s*(?:有没有|有)\s*/, '').replace(/[吗呢]$/u, '').trim();
  let functionalPlace = null;
  if (!matches.length && !/(?:不想|不去|不用|不要|别去|别找)/.test(input)) {
    const functionalText = query.replace(/([取存])(?:点|一点|些|一下)钱/g, '$1钱');
    const eligible = wantsMove || askingPlace || /(?:^|[，。！？；,])(?:我|咱)?(?:想|要|找|办|打算|顺路|附近|能不能)/.test(input);
    const intent = countyIntentTerms.find(term => functionalText === term || existence === term ||
      (eligible && functionalText.includes(term)));
    const candidates = countyIntentIndex.get(intent) || [];
    functionalPlace = candidates.find(place => place.zone === currentZone) || candidates[0] || null;
  }
  const namedIds = matches.length ? [...new Set(matches.map(({ place }) => place.id))] :
    functionalPlace ? [functionalPlace.id] :
    [...new Set(Object.values(countyRoutes.zones).filter(zone => folded.includes(zone.name)).map(zone => zone.entry))];
  const target = namedIds.length === 1 ? countyPlacesById.get(namedIds[0]) : null;
  const namedPlace = matches.length ? target : null;
  const placeLookup = Boolean(target && !wantsMove && (askingPlace ||
    functionalPlace || matches.some(({ name }) => name === query || name === existence)));
  const comparePlaces = askingDirections && namedIds.length > 1 ? namedIds.slice(0, 2).map(id => countyPlacesById.get(id)) : [];
  return { namedIds, wantsMove, target, namedPlace, askingPlace, placeLookup, comparePlaces };
}
// END_JINHE_COUNTY_ROUTES
const countyZones = new Set(Object.keys(countyRoutes.zones));

function countyRegisteredPlace(id) {
  const builtIn = countyPlacesById.get(id);
  if (builtIn || typeof id !== 'string' || !id || typeof window === 'undefined') return builtIn;
  const place = window.parent?.__jinheResolveCustomPlace?.(id);
  const name = shortFact(place?.name);
  if (name && typeof place.zone === 'string' && place.zone.trim()) {
    return { id, name, zone: place.zone };
  }
  return null;
}

function countyExactPlace(value) {
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase();
  const byId = countyPlacesById.get(key);
  if (byId) return byId;
  const byName = countyRoutePlaces.find(place => place.name.toLowerCase() === key);
  if (byName) return byName;
  const matches = countyAliasIndex.filter(([alias]) => alias === key);
  const place = matches[0]?.[1];
  return place && matches.every(([, match]) => match === place) ? place : null;
}
const assetTypes = {"room":{"label":"租房","property":"桥北单间","min":480,"max":760,"price":188000,"location":"bridge_north","locationName":"桥北老小区"},"west_apartment":{"property":"锦西公寓住宅","price":638000,"location":"west_apartment","locationName":"锦西公寓"},"old_cotton_mill":{"property":"老棉纺厂家属区住宅","price":338000,"location":"old_cotton_mill","locationName":"老棉纺厂家属区"},"workers_dorm":{"property":"南园员工宿舍居住单元","price":128000,"location":"workers_dorm","locationName":"南园员工宿舍"},"flat":{"label":"大平层","property":"云顶江景壹号大平层","aliases":["云顶大平层"],"min":2800,"max":5000,"price":5800000,"location":"yunding_mansions","locationName":"云顶江景壹号"},"villa":{"label":"别墅","property":"翡翠湾独栋豪宅别墅","aliases":["翡翠湾别墅","翡翠湾独栋别墅"],"min":8000,"max":20000,"price":9800000,"location":"emerald_villas","locationName":"翡翠湾独栋别墅群"},"stall":{"label":"摊位","property":"解放路夜市摊位","min":450,"max":680,"price":108000,"location":"night_market","business":true,"locationName":"解放路夜市"},"booth":{"label":"包厢","property":"皇冠台球厅小间","min":700,"max":980,"price":298000,"location":"billiard_hall","business":true,"locationName":"皇冠台球厅"},"arcade":{"property":"大玩家电玩城","price":1580000,"location":"arcade","business":true,"locationName":"大玩家电玩城"},"mixue_gate":{"property":"金街奶茶店","price":498000,"location":"mixue_gate","business":true,"locationName":"金街奶茶店"},"net_cafe":{"property":"零点网咖","price":1480000,"location":"net_cafe","business":true,"locationName":"零点网咖"},"golden_years":{"property":"金色年华KTV","price":3680000,"location":"golden_years","business":true,"locationName":"金色年华KTV"},"joy_ktv":{"property":"欢乐迪量贩KTV","price":2680000,"location":"joy_ktv","business":true,"locationName":"欢乐迪量贩KTV"},"shanghai_club":{"property":"夜上海娱乐城","price":7800000,"location":"shanghai_club","business":true,"locationName":"夜上海娱乐城"},"moulin_rouge":{"property":"红磨坊KTV","price":4380000,"location":"moulin_rouge","business":true,"locationName":"红磨坊KTV"},"feiyu_cafe":{"property":"飞宇网咖","price":1080000,"location":"feiyu_cafe","business":true,"locationName":"飞宇网咖"},"star_net":{"property":"星际网络会所","price":1980000,"location":"star_net","business":true,"locationName":"星际网络会所"},"longteng_spa":{"property":"龙腾足疗","price":1680000,"location":"longteng_spa","business":true,"locationName":"龙腾足疗"},"jinzu_spa":{"property":"金足阁养生馆","price":1380000,"location":"jinzu_spa","business":true,"locationName":"金足阁养生馆"},"kangle_spa":{"property":"康乐足道","price":980000,"location":"kangle_spa","business":true,"locationName":"康乐足道"},"royal_club":{"property":"皇家商务会所","price":11800000,"location":"royal_club","business":true,"locationName":"皇家商务会所"},"east_club":{"property":"东方休闲会所","price":4680000,"location":"east_club","business":true,"locationName":"东方休闲会所"},"paris_bar":{"property":"夜巴黎酒吧","price":2980000,"location":"paris_bar","business":true,"locationName":"夜巴黎酒吧"},"yuzhi_spa":{"property":"御指轩按摩店","price":680000,"location":"yuzhi_spa","business":true,"locationName":"御指轩按摩店"},"silk_club":{"property":"丝足会馆","price":1980000,"location":"silk_club","business":true,"locationName":"丝足会馆"},"tian_bath":{"property":"天上人间洗浴中心","price":6380000,"location":"tian_bath","business":true,"locationName":"天上人间洗浴中心"},"starlight_stream":{"property":"星光直播工作室","price":780000,"location":"starlight_stream","business":true,"locationName":"星光直播工作室"},"fashion_hair":{"property":"时尚造型美发店","price":568000,"location":"fashion_hair","business":true,"locationName":"时尚造型美发店"},"fingertip_nails":{"property":"指尖艺术美甲店","price":338000,"location":"fingertip_nails","business":true,"locationName":"指尖艺术美甲店"},"fashion_clothes":{"property":"潮流前线服装店","price":598000,"location":"fashion_clothes","business":true,"locationName":"潮流前线服装店"},"hongda_factory":{"property":"宏达电子厂厂房","price":18800000,"location":"hongda_factory","business":true,"locationName":"宏达电子厂"},"old_wet_market":{"property":"解放路早市固定摊位","price":88000,"location":"old_wet_market","business":true,"locationName":"解放路早市"},"repair_alley":{"property":"同兴修车巷铺面","price":388000,"location":"repair_alley","business":true,"locationName":"同兴修车巷"},"jinjie_square":{"property":"金街商贸广场铺面","price":1680000,"location":"jinjie_square","business":true,"locationName":"金街商贸广场"},"photo_studio":{"property":"青禾照相馆","price":738000,"location":"photo_studio","business":true,"locationName":"青禾照相馆"},"flower_shop":{"property":"沿街栀子花店","price":368000,"location":"flower_shop","business":true,"locationName":"沿街栀子花店"},"river_inn":{"property":"临江旅舍","price":3280000,"location":"river_inn","business":true,"locationName":"临江旅舍"},"north_market":{"property":"桥北农贸市场铺面","price":328000,"location":"north_market","business":true,"locationName":"桥北农贸市场"},"hospital_street":{"property":"医院后街便民铺","price":528000,"location":"hospital_street","business":true,"locationName":"医院后街便民巷"},"industrial_food":{"property":"南园工人饭街餐铺","price":468000,"location":"industrial_food","business":true,"locationName":"南园工人饭街"},"textile_shop":{"property":"兴南制衣车间","price":3280000,"location":"textile_shop","business":true,"locationName":"兴南制衣车间"},"west_convenience":{"property":"西环24小时便利店","price":618000,"location":"west_convenience","business":true,"locationName":"西环24小时便利店"},"east_parcels":{"property":"东郊快递集包场","price":4280000,"location":"east_parcels","business":true,"locationName":"东郊快递集包场"},"truck_yard":{"property":"东郊货运停车场经营区","price":5280000,"location":"truck_yard","business":true,"locationName":"东郊货运停车场"},"wholesale_market":{"property":"东郊蔬果批发市场档口","price":780000,"location":"wholesale_market","business":true,"locationName":"东郊蔬果批发市场"},"xihe_fair":{"property":"西河老集固定摊位","price":68000,"location":"xihe_fair","business":true,"locationName":"西河老集"},"xihe_repair":{"property":"西河综合修理铺","price":288000,"location":"xihe_repair","business":true,"locationName":"西河综合修理铺"},"nangang_orchard":{"property":"岭脚果园经营场地","price":1180000,"location":"nangang_orchard","business":true,"locationName":"岭脚果园"},"jazz_bar":{"property":"夜色爵士清吧","price":2180000,"location":"jazz_bar","business":true,"locationName":"夜色爵士清吧"},"jinshui_resort":{"property":"金水湾半山温泉度假村","price":36800000,"location":"jinshui_resort","business":true,"locationName":"金水湾半山温泉度假村"},"lulu_pilates":{"property":"云端空中普拉提会馆","price":2680000,"location":"lulu_pilates","business":true,"locationName":"云端空中普拉提会馆"},"gold_yacht_club":{"property":"金水湾游艇与马术俱乐部","price":46800000,"location":"gold_yacht_club","business":true,"locationName":"金水湾游艇与马术俱乐部"},"black_gold_lounge":{"property":"黑金私享雪茄会所","price":10800000,"location":"black_gold_lounge","business":true,"locationName":"黑金私享雪茄会所"}};

function countyPropertyNames(offer) {
  return [offer.property, offer.locationName, ...(offer.aliases ?? []), offer.label].filter(Boolean);
}

function countyPropertyCatalog(player) {
  return { ...player?.custom_property_offers, ...assetTypes };
}

function readCountyPurchaseCommand(text, player) {
  const target = String(text ?? '').trim()
    .match(/^(?:我\s*)?(?:确认\s*)?(?:全款\s*)?(?:买断|买下)\s*[:：]?\s*(.+?)[。！!]?$/u)?.[1]?.trim();
  if (!target) return undefined;
  const catalog = countyPropertyCatalog(player);
  return Object.keys(catalog).find(type => countyPropertyNames(catalog[type])
    .some(name => name.toLowerCase() === target.toLowerCase()));
}

function countyMoneyValue(value) {
  if (typeof value !== 'string') return value;
  const match = value.trim().match(/^(\d{1,12}|\d{1,3}(?:[,，]\d{3}){1,3})\s*(?:元|块钱?)?$/u);
  return match ? Number(match[1].replace(/[,，]/g, '')) : value;
}

function countyNamedProperty(text, lease = false, player) {
  const names = Object.entries(lease ? assetTypes : countyPropertyCatalog(player)).flatMap(([id, offer]) =>
    lease && !offer.max ? [] : [id, ...countyPropertyNames(offer)]
      .filter(name => name.length >= 2 && text.includes(name)).map(name => ({id, length:name.length})));
  const longest = Math.max(0, ...names.map(match => match.length));
  const hits = [...new Set(names.filter(match => match.length === longest).map(match => match.id))];
  return hits.length === 1 ? hits[0] : undefined;
}

// 交易金额统一换成整数元。解析失败时不按挂牌价猜付。
function countyTradeAmount(token) {
  const normalized = token.normalize('NFKC').replace(/\s|人民币|圆|元|整|块钱?/gu,'')
    .replace(/[零〇一壹二两贰三叁四肆五伍六陆七柒八捌九玖拾佰仟萬億]/gu,
      ch => '001122233445566778899十百千万亿'['零〇一壹二两贰三叁四肆五伍六陆七柒八捌九玖拾佰仟萬億'.indexOf(ch)]);
  const digits = normalized.match(/^(\d+|\d{1,3}(?:,\d{3})+)(\.\d+)?([万亿]?)$/u);
  if (digits) {
    const places = {万:4,亿:8,'':0}[digits[3]];
    const fraction = (digits[2] || '').slice(1).replace(/0+$/u,'');
    if (fraction.length > places) return;
    const amount = Number(digits[1].replaceAll(',','') + fraction.padEnd(places,'0'));
    return playerMoney(amount) ? amount : undefined;
  }
  if (!/^[0-9十百千万亿]+$/u.test(normalized)) return;
  let total=0, section=0, part='', last=10000, group=Infinity;
  for (const ch of normalized) {
    if (/\d/u.test(ch)) { part+=ch; continue; }
    const unit={十:10,百:100,千:1000,万:10000,亿:100000000}[ch];
    if (unit<10000) {
      if (unit>=last || (!part && unit!==10)) return;
      section+=Number(part || 1)*unit;
      last=unit;
    } else {
      if (unit>=group || !(section+Number(part))) return;
      total+=(section+Number(part))*unit;
      group=unit; section=0; last=10000;
    }
    part='';
  }
  const value=total+section+Number(part);
  return playerMoney(value) ? value : undefined;
}

const countyDealWords = /买断|买下|全款买|付清房款|收购|并购|购入|购置|购买|拿下|盘下|盘了下来|盘下来|盘店|接手|接盘|顶下|过户|转到我名下|转入我名下|产权交割|取得所有权|股权|股份|控股|归我|包圆|我要了/u;
const countyPaidWords = /支付|付清|付讫|付了|付款|结清|结账|全款|转账|转了|转给|转过去|打款|打了|打过去|打到|汇款|划款|花费|花了|出资|斥资|掏了|掏出|刷卡|到账|钱货两清|付给|全额汇出/u;

function countyTradePrice(sentence) {
  // 只取跟付款动词或成交单位相连的金额，排除 100% 股权、日期和同轮餐费。
  const numbers = /(?:\d{1,3}(?:[,，]\d{3})+|\d+)(?:\.\d+)?[万亿萬億]?|[零〇一壹二两贰三叁四肆五伍六陆七柒八捌九玖十拾百佰千仟万萬亿億]+/gu;
  const prices=[];
  for (const match of sentence.normalize('NFKC').matchAll(numbers)) {
    const prefix=match.input.slice(0,match.index), suffix=match.input.slice(match.index+match[0].length);
    if (/^\s*(?:%|成|次|笔|家|处|个|月|日|年|天|块地|并|起|下|套|间|整栋)/u.test(suffix)) continue;
    if (!/^\s*(?:元|圆|块|人民币)/u.test(suffix) && !/[万亿萬億]$/u.test(match[0]) &&
        !/(?:支付|付清|付了|付款|转账|转了|打过去|打了|汇款|花了|出资|斥资|刷卡|掏了|全款)(?:了|人民币)?\s*$/u.test(prefix)) continue;
    if (/^[^，。；]{0,6}(?:餐费|饭钱|打车费|手续费|中介费|税费|吃饭)/u.test(suffix)) continue;
    prices.push(countyTradeAmount(match[0]));
  }
  if (!prices.length) return;
  return new Set(prices).size===1 && prices[0] ? prices[0] : null;
}

function countyPropertyCommit(text, action) {
  const source=String(text || '').trim();
  if (/[?？]|能不能|可不可以|要不要|不想|不要|不买|不租|不签|没买|没租|打算|考虑|如果|以后|想问|多少钱|先问/u.test(source)) return false;
  if (action!=='buy') return /租下|租了|签(?:下|了|订|署)?租约|签约|确认租/u.test(source) &&
    /^(?:我|确认|直接|现在|全款|买断|买下|租下|签约)/u.test(source);
  if (/^我(?:听说|听见|看到|看见|得知|记得|回忆|提醒|告诉)|还没|并没|并未|没有买|不准备|暂不|如果|尚在谈|只是打听|询问|拒付|谈判中|未决定/u.test(source)) return false;
  if (/想(?:要)?(?:支付|买|拿|收|盘|购|接)|问问|询价|问价|请问|行不行|可否|是否|只是说|假如|要是|的话|计划|准备|能否|取消|报价|出价|拟收购|意向|有意|只谈|等对方|待确认|[吗么呢]([。！\s]|$)/u.test(source)) return false;
  if (/没(?:有)?(?:支付|付|买|签|收购|成交|打款)|未(?:付|支付|买|签|成交|打款)|不(?:打算|准备|会|再|支付|付|愿|收购|打款)|尚未|定金|订金|首付|分期|尾款|租下|租赁|代购|(?:替|帮|代)(?!价)|给朋友买|给朋友收购|昨天|昨日|上次|之前|早就|已经付过|重复|拒绝|失败/u.test(source)) return false;
  if (/(?:“|「|『|")[^”」』"]*(?:买断|买下|收购|购入|拿下|盘下)[^”」』"]*(?:”|」|』|")/u.test(source)) return false;
  if (/(?:股权|股份|控股|入股|%|％|百分之)/u.test(source) &&
      !/全部股[权份]|百分之百|百分百|100\s*[%％]|全资/u.test(source)) return false;
  return /^(?:我(?:也|还|又)?|确认|直接|现在|全款|买断|买下|付讫|结清|结账|(?:又|再)?(?:支付|付|花|出资|斥资|打款|汇款|转账|划款|掏|刷卡|给|收购|购入|盘下|全资)|这(?:家|间|个|厂|店))/u.test(source) ||
    /过户到我名下|归我了|我要了|转到我名下|转入我名下/u.test(source);
}

function countyStoryBuyout(text,player,scene,proposed,visible,refused) {
  if (!countyDealWords.test(text) && proposed?.action!=='buy' && !/厂款|房款|购置款|收购款|产权款/u.test(text)) return;
  const catalog=countyPropertyCatalog(player);
  const types=new Set();
  let problem='';
  const sentences=text.split(/[。；;\n]+/u).flatMap(sentence =>
    sentence.split(/[，,](?=\s*(?:我也签|我又签|(?:我又?|我也|又|再)?(?:支付了?|斥资|花了|转账)\s*[\d.,，零一二两三四五六七八九十百千万亿]+\s*[元块]*\s*(?:买[断下]|收购|盘下|购入|拿下)))/u));
  for (const raw of sentences) {
    const clause=raw.trim();
    const paid=countyPaidWords.test(clause);
    const intent=countyDealWords.test(clause);
    const explicit=/买断|买下|全款买|付清房款|全资收购|整体收购|完成收购/u.test(clause);
    const completed=/全款结清|付讫|办理完过户|已(?:经)?(?:到账|付款|成交|付清|过户)|款项到账|交易完成|正式成交|完成交割|收购完成|钱货两清|产权已转移/u.test(visible);
    if (!intent && !(paid && (proposed?.action==='buy' || /厂款|房款|购置款|收购款|产权款/u.test(clause)))) continue;
    let type=countyNamedProperty(clause,false,player);
    // 同句有两处独立挂牌名时，不能用最长名称代替玩家选择。
    const named=Object.entries(catalog).filter(([,offer])=>offer.property?.length>=2 && clause.includes(offer.property));
    if (named.length>1 && !named.every(([,offer])=>catalog[type]?.property.includes(offer.property))) {
      problem='同一句有多处物业，请分开确认买断，未扣款';
      break;
    }
    const indirect=/这(?:套|间|一处|家厂|个厂|家店|处)|该(?:厂|店|物业)|将其|收购协议/u.test(clause);
    if (!type && indirect) {
      const named=countyNamedProperty(visible,false,player);
      const here=Object.hasOwn(catalog,scene.location_id)?scene.location_id:undefined;
      if (named && proposed?.type===named && completed) type=named;
      else if (here && (!proposed?.type || proposed.type===here) && (!named || named===here)) type=here;
    }
    if (!type && !indirect && proposed?.action!=='buy' &&
        !/买断|收购|过户|产权交割|付清房款|盘下|盘了下来|盘店|厂款|购置款|产权款/u.test(clause)) continue;
    // 在厂里购买商品、接手工作等不能被当成收购整个厂。
    if (type && /购买|买下|购入|拿下|接手/u.test(clause) && !/买断|过户|产权|收购/u.test(clause)) {
      const target=clause.split(/购买|买下|购入|拿下|接手/u).at(-1);
      if (!indirect && !countyPropertyNames(catalog[type]).some(name=>target.includes(name)) && !target.includes(type)) continue;
    }
    const price=countyTradePrice(clause);
    // 口头意向、第三方购买、旧账回顾都不得触发整笔扣款。
    if (refused || /[?？]|(?:如果|打算|假如|计划|只是问)[^。；\n]*(?:支付|买断|收购)/u.test(text) || !countyPropertyCommit(clause,'buy') ||
        (!explicit && !(paid && (price!==undefined || completed)) &&
         !(completed && /过户|转到我名下|转入我名下|交割|取得所有权|钱货两清|归我|我要了|包圆|拿下|盘下|接手|接盘|顶下/u.test(clause)))) {
      problem='买断未确认，未扣款';
      break;
    }
    if (!type || !Object.hasOwn(catalog,type)) {
      problem='请核对挂牌名称，未扣款';
      break;
    }
    if (price!==undefined && price!==catalog[type].price) {
      problem=catalog[type].property+'挂牌价为'+catalog[type].price+'元，金额不符，未扣款';
      break;
    }
    types.add(type);
  }
  if (types.size || problem) return {action:'buy',type:types.values().next().value,types:[...types],problem};
}

function countyPurchaseProblem(player, type) {
  const catalog = countyPropertyCatalog(player);
  const offer = Object.hasOwn(catalog, type) ? catalog[type] : null;
  if (!offer || !Number.isSafeInteger(offer.price) || offer.price <= 0 || offer.price > 999999999999) return '没有可买断的这处物业，未扣款';
  if (player.properties?.[type]) return '已经拥有这处物业，未重复扣款';
  if (player.cash < offer.price) return '余额不足，未扣款';
  return '';
}
const maxCountyMonthlyRent = Math.max(...Object.values(assetTypes).flatMap(offer => offer.max ?? []));
const weekdays = '五六日一二三四';
const MAX_CASH = 999999999999;
const playerMoney = value => Number.isSafeInteger(value) && value > 0 && value <= MAX_CASH;
const shortFact = value => typeof value === 'string' ? value.trim().slice(0, 100) : '';

const countyUpdateInputs = new WeakMap();
// 1.3.7：增量校正/插件补丁亲手改过的字段，结算时不再按“每轮封顶”和“方言沿用旧档”拉回去。
// 键形如 girl_xxx.affinity / girl_xxx.meiki / girl_xxx.dialect。
const countyTrustedEdits = new WeakMap();

const countyFloorMarker = /<!--jinhe-floor:(\d+):[a-f0-9]{32}-->/;
const stripCountyFloorMarker = text => text.replace(/\s*<!--jinhe-floor:\d+:[a-f0-9]{32}-->/g, '');

async function markCountyFloor(messageId) {
  const message = getChatMessages(messageId)[0];
  if (!message || message.is_hidden || countyFloorMarker.test(message.message)) return;
  if (message.role === 'assistant' && (messageId === 0 || message.message.trim().length < 5)) return;
  if (message.role === 'user') return;
  if (message.role !== 'assistant' && message.role !== 'user') return;

  const context = SillyTavern.getContext();
  const scripts = context.characters[context.characterId]?.data?.extensions?.tavern_helper?.scripts;
  if (!scripts?.some(script => script.id === 'ad0eae10-ae9f-46ce-993e-ded512e25002')) return;
  const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('');
  const marker = '<!--jinhe-floor:' + messageId + ':' + key + '-->';
  await setChatMessages([{ message_id: messageId, message: message.message + '\n\n' + marker }], { refresh: 'none' });
}

function countyPreviousUser(floor) {
  for (let end = floor - 1; end >= 0; end -= 8) {
    const chunk = getChatMessages(Math.max(0, end - 7) + '-' + end);
    const previous = chunk.findLast(item => item.role === 'user' && !item.is_hidden);
    if (previous) return previous;
  }
}

function bindCountyPlayerText(messageContent) {
  if (typeof getChatMessages !== 'function' || typeof messageContent !== 'string') return null;
  try {
    const marker = messageContent.match(countyFloorMarker);
    const stampedMessage = marker && getChatMessages(Number(marker[1]))[0];
    const matchingText = item => item?.message === messageContent ||
      (typeof item?.message === 'string' && typeof substitudeMacros === 'function' &&
        substitudeMacros(item.message) === messageContent);
    let target = marker && stampedMessage?.message.includes(marker[0]) ? stampedMessage : null;
    if (!target) {
      const latest = getChatMessages(-1)[0];
      const id = latest?.message_id;
      if (!Number.isInteger(id)) return { external: true };
      // If earlier messages were deleted, locate the saved marker at its new floor.
      const history = id > 0 ? getChatMessages('0-' + id) : [latest];
      const matches = history.filter(marker ? item => item?.message.includes(marker[0]) : matchingText);
      if (matches.length > 1) return null;
      [target] = matches;
    }
    if (!target) return marker ? null : { external: true };
    const binding = {
      floor: target.message_id,
      anchor: marker?.[0] ?? target.message,
      replay: !matchingText(target),
    };
    if (target.role === 'user') {
      return { ...binding, text: stripCountyFloorMarker(target.message).trim(), assistant: false };
    }
    if (target.role !== 'assistant') return null;
    const previous = countyPreviousUser(target.message_id);
    return previous ? {
      ...binding, playerFloor: previous.message_id,
      text: stripCountyFloorMarker(previous.message).trim(), assistant: true,
    } : null;
  } catch {
    return null;
  }
}

// MVU 增量校正第二步：把校正补丁并进最新楼层的更新块，再从上一楼重算这一楼。
// 这时正文还没保存，只能按“最新一条 AI 回复 + 它前面那条玩家消息”来认楼层。
function bindCountyLatestFloor(messageContent) {
  if (typeof getChatMessages !== 'function' || typeof messageContent !== 'string') return null;
  try {
    const latest = getChatMessages(-1)[0];
    const id = latest?.message_id;
    if (latest?.role !== 'assistant' || typeof latest.message !== 'string' || !Number.isInteger(id)) return null;
    // 校正补丁并在最后一个更新块里，更新块之前的正文原样保留，用它来认楼层。
    const prefix = text => {
      const cut = text.lastIndexOf('<UpdateVariable');
      return text.slice(0, Math.min(200, cut >= 0 ? cut : 200));
    };
    const head = prefix(latest.message);
    const expanded = typeof substitudeMacros === 'function' ? prefix(substitudeMacros(latest.message)) : head;
    if (!head.trim() || (!messageContent.startsWith(head) && !messageContent.startsWith(expanded))) return null;
    const previous = countyPreviousUser(id);
    return previous ? {
      text: stripCountyFloorMarker(previous.message).trim(), assistant: true,
      floor: id, playerFloor: previous.message_id,
      anchor: latest.message.match(countyFloorMarker)?.[0] ?? latest.message, replay: true,
    } : null;
  } catch {
    return null;
  }
}

function countyStoryDay(scene) {
  const day=scene?.day;
  if (Number.isInteger(day)&&day>=1&&day<=999999) return day;
  const weekday=String(scene?.time_slot||'').match(/^(?:周|星期)([一二三四五六日天])/i)?.[1];
  return weekday ? Math.max(1,'五六日一二三四'.indexOf(weekday==='天'?'日':weekday)+1) : 1;
}
function countyDateFromDay(day) {
  return new Date(Date.UTC(2026,0,1+day)).toISOString().slice(0,10);
}

// A saved calendar date is independent of the plot day. Older saves can omit it.
function countyIsoTimestamp(value) {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const timestamp = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? timestamp : NaN;
}

function countySceneDate(scene) {
  return Number.isFinite(countyIsoTimestamp(scene?.date)) ? scene.date : countyDateFromDay(countyStoryDay(scene));
}

function countyClockView(scene) {
  const day = countyStoryDay(scene);
  const date = countySceneDate(scene);
  const prefix = String(scene?.time_slot || '').trim().replace(/^(?:周|星期)[一二三四五六日天]\s*/, '');
  const hhmm = /^([01]?\d|2[0-3])[:：]([0-5]\d)$/.exec(prefix);
  const weekday = '周' + '日一二三四五六'[new Date(countyIsoTimestamp(date)).getUTCDay()];
  const clock = hhmm ? hhmm[1].padStart(2, '0') + ':' + hhmm[2] : '';
  return { day, date, weekday, clock, slot: clock ? weekday + ' ' + clock : '' };
}

function countyAddDays(date, days) {
  const timestamp = countyIsoTimestamp(date) + days * 86400000;
  const first = Date.parse('0001-01-01T00:00:00Z');
  const last = Date.parse('9999-12-31T00:00:00Z');
  return new Date(Math.max(first, Math.min(last, timestamp))).toISOString().slice(0, 10);
}

function countySetClock(scene, { date, day, time, deltaMinutes }) {
  const current = countyClockView(scene);
  if (deltaMinutes !== undefined) {
    if (!Number.isInteger(deltaMinutes) || Math.abs(deltaMinutes) > 144000) throw Error('时间步进分钟数超出范围。');
    const [hours, minutes] = (current.clock || '21:40').split(':').map(Number);
    const total = hours * 60 + minutes + deltaMinutes;
    const dayDelta = Math.floor(total / 1440);
    const clockMinutes = total - dayDelta * 1440;
    day = Math.max(1, Math.min(999999, current.day + dayDelta));
    date = countyAddDays(current.date, dayDelta);
    time = String(Math.floor(clockMinutes / 60)).padStart(2, '0') + ':' + String(clockMinutes % 60).padStart(2, '0');
  } else {
    if (day === undefined) day = current.day;
    if (!Number.isInteger(day) || day < 1 || day > 999999) throw Error('剧情天数须为 1 到 999999 之间的整数。');
    if (date === undefined) date = countyAddDays(current.date, day - current.day);
    if (!Number.isFinite(countyIsoTimestamp(date))) throw Error('请选择有效的公历日期。');
    if (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw Error('请填写有效的 24 小时制时间。');
  }
  return { day, date, time_slot: countyClockView({ day, date, time_slot: time }).slot };
}

function countyClock(scene, previous, request) {
  const minutes = Number.isInteger(request.minutes) && request.minutes >= 0 ?
    Math.min(request.minutes, 10080) : 0;
  Object.assign(scene, countySetClock(previous, { deltaMinutes: minutes }));
}

const COUNTY_ACCOUNT_KINDS = new Set(['gift', 'shared', 'support', 'expense', 'property', 'lease', 'income']);

function sanitizeCountyAccountRow(row, fallbackTime = '') {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const rawAmt = typeof row.amount === 'string' ? Number(row.amount.replace(/[,，\s元块]/g, '')) : Number(row.amount);
  const amount = Number.isFinite(rawAmt) ? Math.round(rawAmt) : 0;
  if (amount < 1) return null;
  const clamped = Math.min(999999999999, amount);
  const kind = COUNTY_ACCOUNT_KINDS.has(row.kind) ? row.kind : 'expense';
  const person_name = typeof row.person_name === 'string' && row.person_name.trim()
    ? row.person_name.trim().slice(0, 80) : (kind === 'income' ? '收入' : '账目');
  const time = typeof row.time === 'string' && row.time.trim()
    ? row.time.trim().slice(0, 40) : String(fallbackTime || '').slice(0, 40);
  return { kind, amount: clamped, person_name, time };
}

function countyAccountRows(player, time) {
  if (Array.isArray(player?.account_history)) {
    return player.account_history.map(row => sanitizeCountyAccountRow(row, time)).filter(Boolean).slice(-200);
  }
  const receipt = player?.receipt;
  if (!receipt) return [];
  const rows = (receipt.lines || []).map(line => sanitizeCountyAccountRow({ ...line, time }, time)).filter(Boolean);
  const spent = Number.isFinite(Number(receipt.spent)) ? Math.max(0, Math.round(Number(receipt.spent))) : 0;
  const earned = Number.isFinite(Number(receipt.earned)) ? Math.max(0, Math.round(Number(receipt.earned))) : 0;
  const missing = spent - rows.reduce((sum, line) => sum + line.amount, 0);
  if (missing > 0) rows.push({
    kind: /签约|续费|续租/.test(receipt.reason || '') ? 'lease' : 'expense',
    amount: Math.min(999999999999, missing), person_name: String(receipt.reason || '账目').slice(0, 80), time: String(time || '').slice(0, 40),
  });
  if (earned > 0) rows.push({
    kind: 'income', amount: Math.min(999999999999, earned),
    person_name: String(receipt.reason || '收入').slice(0, 80), time: String(time || '').slice(0, 40),
  });
  return rows.slice(-200);
}

// 仅从当前账本提取可核对的旧支出。姓名不明的同价款只能由玩家手动指定。
function countyBuyoutReceipts(player, time) {
  const offers=Object.entries(countyPropertyCatalog(player));
  const prices=new Map();
  for (const [id,offer] of offers) {
    if (player.properties?.[id] || !playerMoney(offer?.price)) continue;
    if (!prices.has(offer.price)) prices.set(offer.price,[]);
    prices.get(offer.price).push([id,offer]);
  }
  const matches=[];
  countyAccountRows(player,time).forEach((row,index)=>{
    if (row.kind!=='expense' || !prices.has(row.amount)) return;
    const label=row.person_name.trim();
    if (/租金|定金|订金|首付|分期|餐费|手续费|中介费|代付|借款|入股/u.test(label)) return;
    const generic=/^(?:正文消费|日常消费|MVU 消费|补录消费|#\d+楼消费补录|账目|买断款?|收购款?|购置款|产权款|房款|厂款|物业款)$/u.test(label);
    const named=generic ? null : countyNamedProperty(label,false,player);
    for (const [id,offer] of prices.get(row.amount)) {
      if (!generic && named!==id) continue;
      matches.push({index,id,name:offer.property,amount:row.amount,time:row.time,label,generic});
    }
  });
  return matches.reverse();
}

function countyOwnedProperty(offer, lease) {
  return {property:offer.property,purchase_price:offer.price,occupants:[...(lease?.occupants ?? [])]};
}

function countyRestoreBuyout(state,action) {
  const player=state.player, time=state.scene.time_slot;
  const found=countyBuyoutReceipts(player,time).find(item=>item.index===action.index &&
    item.id===action.id && item.amount===action.amount && item.label===action.label &&
    item.time===action.time && item.name===action.name);
  if (!found) throw Error('账单或挂牌已变化，或该物业已拥有。请重新核对。');
  const {id,index,name,label,amount}=found;
  const rows=countyAccountRows(player,time);
  const lease=player.assets?.type===id ? player.assets : null;
  const owned=countyOwnedProperty(countyPropertyCatalog(player)[id],lease);
  owned.reconciled_from={label,time:found.time};
  player.properties={...player.properties,[id]:owned};
  if (lease) delete player.assets;
  // 原地更正分类，历史总额、现金和流水条数不变。
  rows[index]={...rows[index],kind:'property',person_name:name};
  player.account_history=rows;
  const receipt=player.receipt;
  const lines=receipt?.lines;
  if (lines?.length) {
    const first=rows.length - (receipt.earned ? 1 : 0) - lines.length;
    const line=lines[index-first];
    if (line?.kind==='expense' && line.amount===amount && (line.person_name||'账目')===label) {
      line.kind='property';
      line.person_name=name;
      receipt.reason='已补登记'+name+'，余额不变';
    }
  }
}

function countyEconomy(state, before, request, turn, opening, remoteRecipients = [], trusted = null) {
  const player = state.player;
  const prior = before.player || {};
  const priorCashRaw = opening?.cash ?? prior.cash ?? 1280;
  const priorCash = Number.isFinite(Number(priorCashRaw)) ? Math.min(MAX_CASH, Math.max(0, Math.round(Number(priorCashRaw)))) : 1280;
  // 补丁重放时旧现金改动可能与同笔买断重合，整笔买断始终从上一楼余额重算。
  const trustedCash = request.property?.action!=='buy' && trusted?.has('player.cash') && Number.isFinite(Number(player.cash))
    ? Math.min(MAX_CASH, Math.max(0, Math.round(Number(player.cash)))) : null;
  const trustedHistory = trusted?.has('player.account_history') && Array.isArray(player.account_history)
    ? player.account_history.map(row => sanitizeCountyAccountRow(row, state.scene?.time_slot || before.scene?.time_slot)).filter(Boolean).slice(-200)
    : null;
  const trustedReceipt = trusted?.has('player.receipt') ? player.receipt : undefined;

  player.cash = trustedCash ?? priorCash;
  if (!trusted?.has('player.assets')) {
    if (prior.assets?.type) player.assets = { ...prior.assets };
    else delete player.assets;
  }
  if (prior.market_transactions) player.market_transactions = prior.market_transactions;
  else delete player.market_transactions;
  if (prior.custom_property_offers) player.custom_property_offers = prior.custom_property_offers;
  else delete player.custom_property_offers;
  if (!trusted?.has('player.properties')) {
    if (prior.properties) player.properties = { ...prior.properties };
    else delete player.properties;
  }
  if (trustedHistory) {
    player.account_history = trustedHistory;
  } else if (Array.isArray(prior.account_history)) {
    player.account_history = countyAccountRows(prior, before.scene?.time_slot);
  } else {
    delete player.account_history;
  }
  if (trustedReceipt !== undefined) {
    if (trustedReceipt) player.receipt = { ...trustedReceipt };
    else delete player.receipt;
  } else if (prior.receipt) {
    player.receipt = { ...prior.receipt, shown: true };
  } else {
    delete player.receipt;
  }

  const purchase = ObjectInput(request.property);
  const charges = request.charges ?? [];
  const earning = ObjectInput(request.earning);
  if (!charges.length && !Object.keys(purchase).length && !Object.keys(earning).length) {
    if (trustedCash !== null && trustedCash !== priorCash && !trustedHistory) {
      const delta = trustedCash - priorCash;
      const time = state.scene?.time_slot || before.scene?.time_slot || '';
      player.account_history = [
        ...countyAccountRows(prior, time),
        { kind: delta > 0 ? 'income' : 'expense', amount: Math.abs(delta), person_name: delta > 0 ? 'MVU 入账' : 'MVU 消费', time },
      ].slice(-200);
      player.receipt = {
        turn,
        spent: delta < 0 ? Math.abs(delta) : 0,
        earned: delta > 0 ? delta : 0,
        reason: delta > 0 ? 'MVU 变量入账' : 'MVU 变量扣款',
        shown: false,
        lines: [{ kind: delta > 0 ? 'income' : 'expense', amount: Math.abs(delta), person_name: delta > 0 ? 'MVU 入账' : 'MVU 消费' }],
      };
    }
    return;
  }

  const cast = { ...before.active_girls, ...state.active_girls };
  const recipients = new Map([...remoteRecipients,
    ...[...Object.entries(before.active_girls || {}), ...Object.entries(state.active_girls || {})]
      .filter(([, girl]) => girl?.present === true && hasEncounterIdentity(girl))]);
  const onlyRecipient = recipients.size === 1 ? recipients.values().next().value : undefined;
  const lines = [];
  const paid = new Map();
  let spent = 0;
  let earned = 0;
  let asset = player.assets && { ...player.assets };
  let properties = player.properties;
  let reason = '';
  const deny = (message) => {
    player.receipt = { turn, spent: 0, earned: 0, reason: message, shown: false };
  };

  if (charges.length > 8) return deny('每轮最多八笔付款，未扣款');
  for (const charge of charges) {
    let { id, amount, person, kind } = charge;
    if (!playerMoney(amount)) return deny('金额有误，未扣款');
    let girl = kind === 'expense' ? undefined : person ? (recipients.get(person) || cast[person] || state.collection?.roster?.[person] || before.collection?.roster?.[person]) : onlyRecipient;
    if (kind !== 'expense' && !girl) {
      kind = 'expense';
    }
    if (id) {
      const details = JSON.stringify([kind, amount, girl?.id ?? null]);
      if (paid.has(id)) {
        if (paid.get(id) !== details) return deny('同一付款编号的内容不一致，未扣款');
        continue;
      }
      paid.set(id, details);
    }
    spent += amount;
    lines.push({ kind, amount, person_name: girl?.name || shortFact(charge.note).slice(0,80) || (kind === 'expense' ? '日常消费' : undefined) });
  }

  if (purchase.action === 'buy') {
    if (purchase.problem) return deny(purchase.problem);
    const catalog = countyPropertyCatalog(player);
    const types = purchase.types ?? [purchase.type];
    if (!purchase.checkedHistory && countyBuyoutReceipts(prior,before.scene?.time_slot).some(row=>types.includes(row.id))) {
      return deny('有同价旧支出，请到钱包核对并补登记产权，未扣款');
    }
    for (const type of types) {
      const problem = countyPurchaseProblem(player, type);
      if (problem) return deny(problem);
      const offer = request[countyDeedKey] === type
        ? {...catalog[type], price:Math.round(catalog[type].price * 0.75)} : catalog[type];
      const ownsCurrentLease = asset?.type === type;
      properties = {
        ...properties,
        [type]: countyOwnedProperty(offer,ownsCurrentLease ? asset : null),
      };
      if (ownsCurrentLease) asset = undefined;
      spent += offer.price;
      lines.push({ kind:'property', amount:offer.price, person_name:offer.property });
    }
    reason = '已全款买断' + types.map(type => catalog[type].property).join('、');
  } else if (purchase.action === 'sign') {
    const offer = Object.hasOwn(assetTypes, purchase.type) ? assetTypes[purchase.type] : null;
    if (!offer?.max || asset || properties?.[purchase.type] ||
        (state.scene.location_id !== offer.location && !purchase.confirmed) || !playerMoney(purchase.amount) ||
        purchase.amount < offer.min || purchase.amount > offer.max) {
      return deny('签约条件未满足，未扣款');
    }
    spent += purchase.amount;
    asset = {
      type: purchase.type, property: offer.property, monthly_cost: purchase.amount,
      due_day: state.scene.day + 30, occupants: [],
    };
    lines.push({kind:'lease', amount:purchase.amount, person_name:offer.property + ' · 首月租金'});
    reason = '已签约 · ' + offer.property;
  } else if (purchase.action === 'renew') {
    if (!asset || state.scene.day < asset.due_day) return deny('未到续费时间，未扣款');
    spent += asset.monthly_cost;
    asset.due_day = state.scene.day + 30;
    lines.push({kind:'lease', amount:asset.monthly_cost, person_name:asset.property + ' · 续租'});
    reason = '已续费 · ' + asset.property;
  } else if (purchase.action === 'share') {
    const record = state.collection?.roster?.[purchase.person];
    const ownedKeys = Object.keys(properties ?? {});
    const type = purchase.type ?? asset?.type ?? (ownedKeys.length === 1 ? ownedKeys[0] : undefined);
    const owned = properties?.[type];
    const destination = owned ?? (asset?.type === type ? asset : undefined);
    if (!destination || (!hasEncounterIdentity(cast[purchase.person]) && record?.wechat_unlocked !== true)) {
      return deny('住处或帮忙的人还没谈妥');
    }
    const occupants = [...new Set([...(destination.occupants ?? []), purchase.person])].slice(0, 3);
    if (owned) properties[type] = { ...owned, occupants };
    else asset.occupants = occupants;
    reason = '人员安排已记下';
  } else if (purchase.action === 'end') {
    if (!asset) return deny('当前没有租约');
    asset = undefined;
    reason = '租约已结束';
  } else if (Object.keys(purchase).length) {
    return deny('无法处理该租约变更');
  }

  if (Object.keys(earning).length) {
    const allowedSale = Object.entries(assetTypes).some(([type,offer]) =>
      offer.business && offer.location === state.scene.location_id && (asset?.type === type || properties?.[type]));
    if (!playerMoney(earning.amount) ||
        !((earning.kind === 'shift' && earning.amount <= 500) ||
          (earning.kind === 'sale' && allowedSale && earning.amount <= 800) ||
          (earning.kind === 'underworld' && earning.amount <= 20000))) {
      return deny('收入来源或金额待核对，尚未入账');
    }
    earned = earning.amount;
  }

  if (spent > player.cash) return deny('余额不足，未扣款');
  // One atomic settlement. Re-evaluating against the same preceding floor yields the same result.
  const afterSpending = player.cash - spent;
  if (earning.exact&&afterSpending+earned>MAX_CASH) return deny('余额将到上限，委托报酬暂未入账');
  earned = Math.min(earned, MAX_CASH - afterSpending);
  player.cash = afterSpending + earned;
  if (asset) player.assets = asset;
  else delete player.assets;
  if (properties) player.properties = properties;
  player.receipt = { turn, spent, earned, reason, shown: false, lines };
  if (spent || earned) {
    const time = state.scene.time_slot;
    const current = lines.map(line => ({ ...line, time }));
    if (earned) current.push({kind:'income',amount:earned,person_name:earning.note || reason ||
      (earning.kind === 'sale' ? '营收入账' : earning.kind === 'underworld' ? '暗线变现' : '工钱到账'),time});
    player.account_history = [...countyAccountRows(prior,before.scene.time_slot), ...current].slice(-200);
  }
}

function countyStoryFinance(request, text, reply, scene, player) {
  const result = {...request};
  const visible = stripCountyFloorMarker(String(reply || '')).split(/<\s*(?:UpdateVariable|JSONPatch|StatusPlaceHolderImpl)\b/iu, 1)[0]
    .replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/gu, '');
  const leaseType = countyNamedProperty(text, true);
  const refusesSettlement = /未能付款|付款失败|支付失败|(?:没有|还没|没能|拒绝)签(?:约|合同)?|没有成交|没有扣款/u.test(visible);
  const buyout = countyStoryBuyout(text, player, scene, result.property, visible,
    refusesSettlement || /交易失败|未成交|收购失败|未到账|余额不足|未付款|未支付|没有付|还没付|并未成交|未能成交|没有到账|未过户|没谈拢|拒绝(?:了)?(?:这笔|你的|该)?收购|拒绝出售|交易取消|交易未完成|还未成交|付款被退回|打款失败|转账失败|尚未签约|只付了定金|只交了定金|仅付定金|并未过户|尚未过户/u.test(visible));
  // 已付定金只记定金。即使副模型把整笔房款也报上来，也不能在此转移产权。
  const deposit=text.match(/(?:支付了?|付了|转了|转账|打款|交了|缴纳了?)\s*([0-9.,，零〇一壹二两贰三叁四肆五伍六陆七柒八捌九玖十拾百佰千仟万萬亿億]+)\s*(?:元|块)?(?:的)?(定金|订金)/u);
  const depositAmount=deposit && countyTradeAmount(deposit[1]);
  if (depositAmount && !refusesSettlement && !/[?？]|如果|打算|准备支付|想付|没付|昨天|之前|未支付|支付失败|拒绝|未到账/u.test(text+visible) &&
      /^(?:我(?:已|已经|先|又)?|先)?(?:支付|付了|转了|转账|打款|交了|缴纳)/u.test(text.trim())) {
    delete result.property;
    const offer=countyPropertyCatalog(player)[countyNamedProperty(text,false,player)];
    result.charges=[...(result.charges||[]).filter(line=>line.amount!==depositAmount &&
      line.amount!==offer?.price && !/定金|订金|买断|收购款/u.test(line.note||'')),
      {kind:'expense',amount:depositAmount,note:(offer?.property||'')+deposit[2]}];
  } else if (buyout) {
    result.property = buyout;
    const catalog = countyPropertyCatalog(player);
    const prices = buyout.types.map(type => catalog[type].price);
    const total = prices.reduce((sum,price) => sum + price, 0);
    // 兼容副模型分笔、合计、无备注和直接扣余额的报法。另付的餐费等照常入账。
    if (result.charges) result.charges = result.charges.filter(line => {
      const note = line.note || '';
      const matchesPrice = line.amount === total || prices.includes(line.amount);
      if (/买断|房款|收购款|购置款|产权款|厂款|全资收购/u.test(note)) return false;
      if (!matchesPrice) {
        if (line.kind==='expense' && (!note || /^(?:正文消费|MVU 消费|日常消费)$/u.test(note)) &&
            [total,...prices].some(price=>price===line.amount*10000 || price===line.amount*100000000)) return false;
        return true;
      }
      return line.kind !== 'expense' && !/收购|购置|产权/u.test(note) &&
        !buyout.types.some(type => note.includes(catalog[type].property));
    });
  } else if (result.property?.action === 'buy') delete result.property;
  const remoteLease = leaseType && countyPropertyCommit(text, 'sign');
  const typedLease = String(text || '').match(/月租\s*(?:是|为|：|:)?\s*([\d,，]{1,15})\s*(?:元|块)/u);
  const repliedLease = visible.match(/月租\s*(?:是|为|：|:)?\s*([\d,，]{1,15})\s*(?:元|块)/u);
  if (!result.property && remoteLease && !refusesSettlement && (typedLease || (
      repliedLease && /签了租约|签下租约|租约生效|已付首月租金|首月租金.{0,8}(?:付清|到账)/u.test(visible)))) {
    result.property = {action:'sign',type:leaseType,amount:countyMoneyValue((typedLease || repliedLease)[1])};
  }
  if (result.property?.action === 'sign' && (refusesSettlement ||
      (!remoteLease && /[?？]|(?:询价|问问|先看看|多少钱|怎么租|能租吗|(?:不|没)(?:想|要)?(?:签|租))/u.test(text)))) delete result.property;
  if (result.property?.action === 'sign' && result.property.type === leaseType && remoteLease) {
    result.property = {...result.property,confirmed:true};
  }

  const explicitAmounts = (source, rx) => [...source.matchAll(rx)].filter(match => {
    const rest=source.slice(match.index+match[0].length).split(/[，。；\n]/u,1)[0];
    return !/[？?]|的话|就能|就可以/u.test(rest);
  }).map(match => ({ index: match.index, amount: countyMoneyValue(match[1]) })).filter(item => playerMoney(item.amount));
  if (!result.charges?.length && !result.property && !request.property) {
    const userDirect = explicitAmounts(text, /(?:^|[，。；！？\n、])\s*(?:我|随后我?|接着我?|又|顺手|当场|直接)?(?:又|也|还)?(?:刚刚|刚|已经|当场|直接)?(?:扫码|微信|支付宝|刷卡|银行卡|现金)?(?:付了|支付了|花了|结账付了|刷了|转了|转账|付清|给了|塞给[^，。；\n]{0,10}|递给[^，。；\n]{0,10})\s*[【\[（(]?\s*([\d,，]{1,15})\s*(?:元|块钱?|块)\s*[】\]）)]?/gu);
    const userHandover = explicitAmounts(text, /(?:掏出|拿出|抽出一张|抽出)\s*[【\[（(]?\s*([\d,，]{1,15})\s*(?:元|块钱?|块)\s*[】\]）)]?\s*(?:现金|钞票|零钱|红包)?(?:[^，。；\n]{0,12})?(?:递给|给了|付给|塞给|交到|拍在|结账|买单|付清|小费)/gu);
    const userPricePaid = explicitAmounts(text, /(?:售价|价格|总价|标价|一共|合计|共|账单|房费|小费)\s*[:：为是]?\s*[【\[（(]?\s*([\d,，]{1,15})\s*(?:元|块钱?|块)\s*[】\]）)]?\s*[，,、）)\s]{0,6}(?:[^，。；\n]{0,18})?(?:当场|直接|痛快|爽快|随即|马上|立刻)?(?:刷卡|扫码|微信|支付宝|现金)?(?:付清|付了|支付了|结清|买单|结账|付款|拿下|买下)/gu);
    const seenIdx = new Set();
    const userPaid = [...userPricePaid, ...userDirect, ...userHandover]
      .sort((a, b) => a.index - b.index)
      .filter(item => {
        for (const prev of seenIdx) if (Math.abs(prev - item.index) <= 4) return false;
        seenIdx.add(item.index);
        return true;
      })
      .map(item => item.amount);
    const askedToPay = /^(?:我(?:来|去|决定)?|帮我|给我|直接)?\s*(?:结账|买单|付款|付钱|扫码|请客|买(?:一|两|个|杯|份))/u.test(text.trim());
    const storyPaid = askedToPay && !refusesSettlement ? explicitAmounts(visible,
      /(?:^|[，。；\n])\s*你(?:刚刚|刚|已经|当场|直接)?(?:扫码|微信|现金)?(?:付了|支付了|花了|结账付了)\s*([\d,，]{1,15})\s*(?:元|块)/gu).map(item => item.amount) : [];
    const amounts = refusesSettlement ? [] : (userPaid.length ? userPaid : storyPaid);
    if (amounts.length) result.charges = amounts.map(amount => ({kind:'expense',amount}));
  }
  if (!result.earning && !result.job_complete) {
    const earns = explicitAmounts(text,/^\s*我(?:刚刚|刚|已经)?(?:收到了?|领到了?)\s*([\d,，]{1,15})\s*(?:元|块)(?:的)?(?:工钱|工资|兼职费|报酬)/gu).map(item => item.amount);
    if (earns.length === 1) result.earning = {kind:'shift',amount:earns[0]};
  }
  if (['sign','renew'].includes(result.property?.action) && result.charges?.length) {
    const propertyAmount = result.property.action === 'sign' ? result.property.amount : undefined;
    result.charges = result.charges.filter(charge => charge.kind !== 'expense' ||
      !/房款|买断|房租|租金|续租/.test(charge.note || '') ||
      (propertyAmount !== undefined && charge.amount !== propertyAmount));
  }
  return result;
}

function countyHasFinance(request) {
  return Boolean(request.charges?.length || request.earning || request.property);
}

function countyLedger(state, before, request, turn) {
  const prior = before.world_ledger?.threads || [];
  const previousEvent = typeof before.event_queue?.next === 'string' ? before.event_queue.next : '';
  const seen = typeof request.event_seen === 'string' && request.event_seen === previousEvent;
  const threads = prior.filter(thread => {
    if (seen && thread.id === previousEvent) return false;
    const match = /^t_(\d+)$/.exec(String(thread?.id || ''));
    const createdTurn = match ? Number(match[1]) : turn;
    if (thread.countdown === 0 && turn - createdTurn >= 5) return false;
    return true;
  }).map(thread => ({
    ...thread, countdown: Math.max(0, thread.countdown - 1),
  }));
  const proposed = ObjectInput(request.thread);
  const summary = shortFact(proposed.summary);
  const nextBeat = shortFact(proposed.next_beat);
  if (summary && nextBeat && ['player', 'world'].includes(proposed.origin) &&
      !threads.some(thread => thread.summary === summary || thread.next_beat === nextBeat)) {
    threads.push({
      id: 't_' + turn, origin: proposed.origin, summary, next_beat: nextBeat,
      countdown: Number.isInteger(proposed.countdown) ? Math.min(6, Math.max(1, proposed.countdown)) : 2,
    });
  }
  state.world_ledger = { turn, threads: threads.slice(-3) };
  const id = state.scene.location_id;
  const due = state.world_ledger.threads.find(thread => thread.countdown === 0);
  const localKey = 'local_' + id;
  const pendingHere = !seen && (previousEvent === localKey || previousEvent?.startsWith(localKey + '@'));
  let sequence = before.event_queue?.sequence || 0;
  let next = due?.id || (pendingHere ? previousEvent : '');
  const present = Object.values(state.active_girls || {}).filter(person => person?.present === true).length;
  if (!next && turn % (present > 1 ? 5 : 4) === 0) {
    sequence += 1;
    next = localKey + '@' + sequence;
  }
  state.event_queue = { next, sequence };
}

function countyPurchaseState(before, type) {
  const next = { ...before, player:{ ...before.player } };
  countyEconomy(next, before, {property:{action:'buy',type}}, before.world_ledger?.turn ?? 0, null);
  return next;
}

function countyEconomyFields(player) {
  return [player?.cash, player?.assets, player?.properties, player?.account_history,
    player?.receipt && {...player.receipt,shown:undefined}];
}

function notifyCountyFloorSaved(chat,floor) {
  const host=window.parent;
  host?.dispatchEvent?.(new host.CustomEvent('jinhe:floor-state-saved',{detail:{chat,floor}}));
}

// Some receive paths only copy the last floor. Recompute economy from the preceding floor once.
async function finishCountyEconomyReply(messageId) {
  if (messageId <= 0 || messageId !== getLastMessageId()) return;
  const message = getChatMessages(messageId)[0];
  if (message?.role !== 'assistant' || message.is_hidden) return;
  const text = stripCountyFloorMarker(countyPreviousUser(messageId)?.message ?? '');
  const mvu = window.Mvu ?? window.parent?.Mvu;
  if (!mvu?.getMvuData || !mvu.replaceMvuData || mvu.isDuringExtraAnalysis?.()) return;
  const chat = SillyTavern.getCurrentChatId();
  const selector = {type:'message',message_id:messageId};
  const before = mvu.getMvuData({...selector,message_id:messageId-1})?.stat_data;
  const current = mvu.getMvuData(selector);
  if (before?.scene?.county_name !== '金河县' || !before.player) return;
  const state = current?.stat_data?.player ? current.stat_data : before;
  if (state.scene?.county_name !== '金河县') return;
  if (!_.isEqual(countyEconomyFields(state.player),countyEconomyFields(before.player))) {
    notifyCountyFloorSaved(chat,messageId);
    return;
  }
  const confirmed = readCountyPurchaseCommand(text, before.player);
  const parsed = readCountyReplyRequest(message.message);
  if (parsed.job_complete && !confirmed) return;
  const request = confirmed ? {property:{action:'buy',type:confirmed}} :
    countyStoryFinance(parsed,text,message.message,state.scene,before.player);
  if (!countyHasFinance(request)) return;
  const next = {...state,player:{...state.player}};
  countyEconomy(next,before,request,state.world_ledger?.turn ?? 0,null);
  const latest=getChatMessages(messageId)[0];
  if (SillyTavern.getCurrentChatId()!==chat || getLastMessageId()!==messageId ||
      latest?.message!==message.message || latest?.swipe_id!==message.swipe_id ||
      !_.isEqual(mvu.getMvuData(selector)?.stat_data,current?.stat_data)) return;
  if (_.isEqual(next.player,state.player)) return;
  await mvu.replaceMvuData({...current,stat_data:next},selector);
  if (SillyTavern.getCurrentChatId()!==chat || getLastMessageId()!==messageId) return;
  await SillyTavern.getContext().saveChat?.();
  if (SillyTavern.getCurrentChatId()===chat) notifyCountyFloorSaved(chat,messageId);
}

async function finishCountyJobReply(messageId) {
  if (messageId<=0||messageId!==getLastMessageId()) return;
  const message=getChatMessages(messageId)[0];
  if (message?.role!=='assistant'||message.is_hidden) return;
  const job=readCountyLifeJob(stripCountyFloorMarker(countyPreviousUser(messageId)?.message??''));
  const completion=readCountyJobCompletion(message.message);
  if (!job&&!completion) return;
  const mvu=window.Mvu??window.parent?.Mvu;
  if (!mvu?.getMvuData||!mvu.replaceMvuData) return;
  const chat=SillyTavern.getCurrentChatId(), selector={type:'message',message_id:messageId};
  const previous=mvu.getMvuData({...selector,message_id:messageId-1}),prior=previous?.stat_data,current=mvu.getMvuData(selector);
  const state=current?.stat_data;
  if (prior?.scene?.county_name!=='金河县'||state?.scene?.county_name!=='金河县'||!state.player) return;
  let next;
  if (job&&!countyJobStatus(state.player,job.id)&&!countyJobStatus(prior.player,job.id)&&
      !Object.values(state.player.life_jobs||{}).some(entry=>entry.completedTurn===undefined)) {
    const life_jobs={...prior.player.life_jobs,...state.player.life_jobs,[job.id]:{acceptedTurn:prior.world_ledger?.turn||0}};
    next={...current,stat_data:{...state,player:{...state.player,life_jobs}}};
  } else {
    const started=countyJobStatus(prior.player,completion);
    // Certain receive paths copy the previous floor without running its update block.
    // Replay only a pending commission on an untouched floor, using MVU's own command parser.
    if (!completion||!started||started.completedTurn!==undefined||!mvu.parseMessage||
        mvu.isDuringExtraAnalysis?.()||!_.isEqual(state,prior)) return;
    const parsed=await mvu.parseMessage(message.message,structuredClone(previous));
    if (countyJobStatus(parsed?.stat_data?.player,completion)?.completedTurn===undefined) return;
    next={...current,...parsed};
  }
  if (SillyTavern.getCurrentChatId()!==chat||getLastMessageId()!==messageId) return;
  const latest=getChatMessages(messageId)[0];
  if(latest?.message!==message.message||latest?.swipe_id!==message.swipe_id||
      !_.isEqual(mvu.getMvuData(selector)?.stat_data,state)) return;
  await mvu.replaceMvuData(next,selector);
  if (SillyTavern.getCurrentChatId()===chat) await SillyTavern.getContext().saveChat?.();
}

function readCountyReplyRequest(text) {
  const patch=String(text||'').match(/<UpdateVariable\b[^>]*>([\s\S]*?)<\/UpdateVariable>/iu)?.[1]
    ?.match(/<JSONPatch\b[^>]*>([\s\S]*?)<\/JSONPatch>/iu)?.[1];
  if (!patch) return {};
  try {
    const commands=JSON.parse(patch);
    if (!Array.isArray(commands)) return {};
    let request={};
    for (const command of commands) {
      if (!['insert','replace'].includes(command?.op) || typeof command.path !== 'string') continue;
      const leaf=command.path.match(/^\/turn_request(?:\/([a-z_]+))?$/u);
      if (leaf) request=countyMergeTurnRequest(request,countyTurnRequest(leaf[1]?{[leaf[1]]:command.value}:command.value));
    }
    return request;
  } catch {return {};}
}

function readCountyJobCompletion(text) {
  const id=readCountyReplyRequest(text).job_complete;
  return countyLifeJobs.some(job=>job.id===id)?id:undefined;
}

function countyJobRequest(state,before,request,text,turn) {
  const jobs=Object.fromEntries(Object.entries(before.player.life_jobs||{}).map(([id,entry])=>[id,{...entry}]));
  const accepted=readCountyLifeJob(text);
  if (accepted&&!jobs[accepted.id]&&!Object.values(jobs).some(entry=>entry.completedTurn===undefined)) {
    jobs[accepted.id]={acceptedTurn:turn};
  }
  if (Object.keys(jobs).length) state.player.life_jobs=jobs;
  if (!request.job_complete) return {payment:accepted?{...request,earning:undefined}:request};
  const job=countyLifeJobs.find(item=>item.id===request.job_complete);
  const entry=job&&countyJobStatus(before.player,job.id);
  const payment={...request};
  delete payment.earning;
  const canSettle=entry&&entry.completedTurn===undefined&&(job.endId||job.placeId)===state.scene.location_id&&
    (before.player.stamina??100)>=(job.stamina||0);
  if (!canSettle) return {payment};
  payment.earning={...countyJobEarning(job),note:job.title};
  return {payment,job};
}
function countyJobEarning(job) {
  return {kind:'shift',amount:job.pay,exact:true};
}
function countyCompleteJob(state,before,job,turn) {
  if (!job||state.player.receipt?.earned!==job.pay) return;
  state.player.life_jobs[job.id].completedTurn=turn;
  state.player.receipt.reason='委托完成 · '+job.title;
  if (job.stamina) state.player.stamina=Math.max(0,(before.player.stamina??100)-job.stamina);
  const active=state.active_girls?.[job.personId];
  const record=state.collection?.roster?.[job.personId];
  if (!job.affinity||(!active&&!record)) return;
  const rank=Math.min(100,(before.active_girls?.[job.personId]?.affinity??before.collection?.roster?.[job.personId]?.affinity??0)+job.affinity);
  if (active) active.affinity=rank;
  if (record) {
    record.affinity=rank;
    if (record.snapshot) record.snapshot.affinity=rank;
  }
}

function applyCountyOpening(variables, previous, text) {
  const state = variables?.stat_data;
  const before = previous?.stat_data;
  if (state?.scene?.county_name !== '金河县' || !state.player) return null;
  if (before?.scene?.setup_pending !== true) {
    if (state.scene.setup_pending === true) delete state.scene.setup_pending;
    return null;
  }
  if (!text) return null;
  state.scene.setup_pending = false;
  const choice = readCountyOpening(text);
  if (choice?.nameMode) state.scene.encounter_name_mode = choice.nameMode;
  const place = choice?.location && (countyExactPlace(choice.location) ||
    countyPlaceIntent('', choice.location).target);
  if (place) {
    state.scene.location_id = place.id;
    state.scene.location_name = place.name;
    state.scene.zone_id = place.zone;
    if (state.scene.vibe_note === before.scene.vibe_note && place.id !== before.scene.location_id) {
      state.scene.vibe_note = '在' + place.name + '开场';
    }
  }
  if (choice && Object.keys(choice.profile).length) state.player.return_profile = choice.profile;
  if (choice?.items !== undefined) state.player.items = choice.items;
  return choice;
}

function countySyncPresent(state, before, ids) {
  if (!ids) return;
  const cast = state.active_girls ?? {};
  const present = new Set(ids);
  if (ids.some(id => !Object.hasOwn(cast, id) || cast[id]?.present !== true)) return;

  for (const [id, person] of Object.entries(cast)) {
    if (present.has(id)) continue;
    if (before.active_girls?.[id] || before.collection?.roster?.[id]) person.present = false;
    else delete cast[id];
  }
}

export function settleCountyTurn(variables, previous, text = '', opening = null, reply = '') {
  const state = variables?.stat_data;
  if (state?.scene?.county_name !== '金河县' || !state.player || !previous?.stat_data?.scene) return;
  const before = migrateCast(previous.stat_data);
  const request = state.turn_request ?? {};
  delete state.turn_request;
  const turn = (before.world_ledger?.turn || 0) + 1;
  if (before.player.phone_gifts) state.player.phone_gifts=before.player.phone_gifts.map(gift=>({...gift}));

  const start = opening?.time
    ? { ...before.scene, time_slot: opening.time, day: weekdays.indexOf(opening.time[1]) + 1 }
    : before.scene;
  countyClock(state.scene, start, request);
  let place = countyExactPlace(state.scene.location_id) || countyRegisteredPlace(state.scene.location_id);
  if (place) {
    state.scene.location_id = place.id;
  } else if (!/^(?:[a-z][a-z0-9_]{0,63}|custom_[a-z0-9-]{1,64})$/.test(state.scene.location_id)) {
    state.scene.location_id = before.scene.location_id;
    state.scene.location_name = before.scene.location_name;
    place = countyRegisteredPlace(state.scene.location_id);
  }
  const id = state.scene.location_id;
  const moved = id !== before.scene.location_id;
  if (moved && state.scene.spot === before.scene.spot) delete state.scene.spot;
  const name = moved && state.scene.location_name === before.scene.location_name ? '' : shortFact(state.scene.location_name);
  const property = state.player.custom_property_offers?.[id]?.property;
  state.scene.location_name = place?.name || shortFact(property) || name || id;
  state.scene.zone_id = place?.zone ||
    (countyZones.has(request.zone_id) ? request.zone_id :
      countyZones.has(before.scene.zone_id) ? before.scene.zone_id : 'old');
  delete state.scene.space_level;
  delete state.scene.content_mode;
  delete state.scene.mode_participants;

  countySyncPresent(state, before, request.present_ids);

  const trusted = countyTrustedEdits.get(variables);
  countyProgress(state, before, trusted);
  countyPhysiologyTick(state, before, request, text, reply, trusted);
  const {payment,job}=countyJobRequest(state,before,countyStoryFinance(request,text,reply,state.scene,before.player),text,turn);
  // 复述手机上已经付过的订单不能再走一次剧情扣费。
  const bookForRecap=before.player?.phone_book;
  const phonePaid=Object.values(bookForRecap?.receipts||{});
  if(payment?.charges?.length&&/已经|刚才|付过|刚刚|刚付|已付|已买/.test(text)&&!/再买|再来|再点|再送|另付|又买|再次/.test(text)){
    const rows=bookForRecap?.economy?.personal||[];
    const matched=new Set();
    payment.charges=payment.charges.filter(charge=>{
      const row=rows.find(x=>x.from==='me'&&x.day===before.scene.day&&x.amount===Number(charge.amount)&&
        x.reason.includes(' · ')&&text.includes(x.reason.split(' · ').slice(1).join(' · '))&&!matched.has(x.seq)&&
        !rows.some(y=>y.seq>x.seq&&y.ref===x.ref&&y.to==='me'&&y.reason.startsWith('原路退回')));
      if(row)matched.add(row.seq);
      return !row;
    });
  }
  if (payment?.charges?.length && /九号机|微聊|外卖|美团|打赏|直播间|红包|转账|球桌|约球/.test(text) &&
      /已经|刚才|付过|刚刚|刚付|已付|刚点|刚送|之前/.test(text) && !/再买|再来|再点|再送|另付|又买/.test(text)) {
    payment.charges=payment.charges.filter(charge=>!phonePaid.some(row=>row.amount===Number(charge.amount)*100 &&
      (row.status==='accepted'||['group','meal','live','pool'].includes(row.kind))));
  }
  countyEconomy(state, before, payment, turn, opening, [], trusted);
  countyCompleteJob(state,before,job,turn);
  countyLedger(state, before, request, turn);
  countyMoments(state, request, turn);
}


function countyPhysiologyTick(state, before, request = {}, text = '', reply = '', trusted = new Set()) {
  if (!state || !state.active_girls || typeof state.active_girls !== 'object') return;
  const elapsedMinutes = Number.isInteger(request?.minutes) && request.minutes > 0 ? Math.min(request.minutes, 10080) : 0;
  const curDay = countyStoryDay(state.scene);
  const prevDay = countyStoryDay(before?.scene);
  const dayDelta = Math.max(0, curDay - prevDay);
  const combinedNarrative = `${String(text || '')}\n${String(reply || '')}`;
  const cleanedCue = /(洗澡|冲凉|淋浴|泡澡|洗了澡|冲了个澡|冲洗|清洗|擦洗|浴室冲|排出来|清理干净|去洗手间清理)/.test(combinedNarrative);
  const intimateCue = /(内射|射在里面|射进|灌满|高潮|潮吹|抽插|顶撞|做爱|操|干她|舌吻|抚摸|爱抚|亲热|缠绵|娇喘)/.test(combinedNarrative);

  const cycleBaseChance = (stage = '') => {
    const s = String(stage || '');
    if (/(?:已确认怀孕|孕早期|孕中期|孕晚期|确认怀孕)/.test(s)) return 0;
    if (/排卵日|高危/.test(s)) return 46;
    if (/排卵|易孕/.test(s)) return 26;
    if (/经期/.test(s)) return 1;
    if (/安全期/.test(s)) return 4;
    return 10;
  };

  for (const [id, girl] of Object.entries(state.active_girls)) {
    if (!girl || typeof girl !== 'object') continue;
    const prior = before?.active_girls?.[id] ?? before?.collection?.roster?.[id]?.snapshot ?? null;

    // 1) 名器开发阶段自动同步与非亲密自然回落
    if (girl.meiki && typeof girl.meiki === 'object') {
      const dev = Math.max(0, Math.min(100, Number(girl.meiki.dev_degree ?? 0) || 0));
      girl.meiki.dev_degree = dev;
      girl.meiki.dev_stage = dev >= 70 ? '专属性器期' : dev >= 30 ? '熟稔期' : '生涩期';

      if (!intimateCue && (elapsedMinutes >= 20 || dayDelta > 0)) {
        const coolFactor = dayDelta > 0 ? 0.15 : Math.pow(0.72, elapsedMinutes / 60);
        const curWet = Number(girl.meiki.wetness ?? 0) || 0;
        girl.meiki.wetness = curWet <= 5 ? 0 : Math.round(curWet * coolFactor);
      }
    }

    if (girl.body_status && typeof girl.body_status === 'object' && !intimateCue && (elapsedMinutes >= 20 || dayDelta > 0)) {
      const coolFactor = dayDelta > 0 ? 0.15 : Math.pow(0.70, elapsedMinutes / 60);
      const curArousal = Number(girl.body_status.arousal ?? 0) || 0;
      girl.body_status.arousal = curArousal <= 5 ? 0 : Math.round(curArousal * coolFactor);
    }

    // 2) 子宫与精液本地代谢消化（跨天 / 洗澡 / 时间流逝自动回落，绝不永久淤积）
    if (girl.womb && typeof girl.womb === 'object') {
      const priorWomb = prior?.womb ?? {};
      const priorVol = Math.max(0, Number(priorWomb.semen_volume ?? 0) || 0);
      let vol = Math.max(0, Number(girl.womb.semen_volume ?? priorVol) || 0);
      const priorCreampie = Number(prior?.meiki?.creampie_count ?? 0) || 0;
      const curCreampie = Number(girl.meiki?.creampie_count ?? priorCreampie) || 0;
      const deltaCreampie = Math.max(0, curCreampie - priorCreampie);
      const newlyInjected = deltaCreampie > 0 || vol > priorVol;

      // 若本轮新增内射但模型未递增 semen_volume，由本地脚本按次补齐（单次约 25ml）
      if (deltaCreampie > 0 && vol <= priorVol) {
        vol = Math.min(500, priorVol + deltaCreampie * 25);
      }

      if (!trusted.has(id + '.womb') && !newlyInjected && vol > 0) {
        if (cleanedCue) {
          vol = Math.round(vol * 0.08);
        } else if (dayDelta > 0) {
          const overnightFactor = elapsedMinutes >= 360 ? 0.08 : 0.12;
          vol = Math.round(vol * Math.pow(overnightFactor, dayDelta));
        } else if (elapsedMinutes > 0) {
          // 每小时自然吸收与排出约 22%
          vol = Math.round(vol * Math.pow(0.78, elapsedMinutes / 60));
        }
        if (vol <= 4) vol = 0;
      }

      girl.womb.semen_volume = Math.max(0, Math.min(500, Math.round(vol)));

      // 灌满度与实时体感自动同步（若未刚新增内射，随精液量同步回落）
      const computedFill = Math.min(100, Math.round(girl.womb.semen_volume * 1.15));
      if (!newlyInjected) {
        girl.womb.fill_rate = computedFill;
        if (girl.womb.semen_volume === 0) {
          girl.womb.womb_react = cleanedCue ? '冲洗清理后小腹清爽，宫腔已恢复安稳' : '先前留存已代谢清空，宫腔安稳如常';
        } else if (computedFill >= 60) {
          girl.womb.womb_react = `宫腔仍充盈温热（留存约 ${girl.womb.semen_volume}ml），小腹微微发沉`;
        } else if (computedFill >= 25) {
          girl.womb.womb_react = `温热精液正在缓慢吸收代谢（余约 ${girl.womb.semen_volume}ml），花径微潮`;
        } else {
          girl.womb.womb_react = `代谢接近尾声（仅余约 ${girl.womb.semen_volume}ml），只剩淡淡余韵`;
        }
      } else {
        girl.womb.fill_rate = Math.max(computedFill, Math.min(100, Number(girl.womb.fill_rate ?? 0) || 0));
      }

      // 受孕概率本地确定性计算（按周期相位 × 当前留存量；排除“未受孕/易孕期”误判）
      const cycle = String(girl.womb.cycle_stage || girl.body_profile?.fertility_state || '');
      const pregText = String(girl.womb.pregnancy_state || '');
      const isPregnant = /(?:已确认怀孕|孕早期|孕中期|孕晚期|确认怀孕)/.test(pregText)
        || /(?:已确认怀孕|孕早期|孕中期|孕晚期)/.test(cycle);
      if (isPregnant) {
        girl.womb.conception_chance = 0;
      } else if (girl.womb.semen_volume <= 0) {
        girl.womb.conception_chance = 0;
      } else {
        const base = cycleBaseChance(cycle);
        const volBonus = Math.min(35, Math.round(girl.womb.semen_volume * 0.45));
        girl.womb.conception_chance = Math.min(88, Math.max(1, base + volBonus));
      }
    }

    // 3) 暴露给金河宇宙通用插件直读的精简快照
    girl._plugin_sync = {
      dev_stage: girl.meiki?.dev_stage || '生涩期',
      dev_degree: Number(girl.meiki?.dev_degree ?? 0) || 0,
      wetness: Number(girl.meiki?.wetness ?? 0) || 0,
      arousal: Number(girl.body_status?.arousal ?? 0) || 0,
      semen_volume: Number(girl.womb?.semen_volume ?? 0) || 0,
      fill_rate: Number(girl.womb?.fill_rate ?? 0) || 0,
      cycle_stage: String(girl.womb?.cycle_stage || ''),
      conception_chance: girl.womb?.conception_chance ?? 0,
      womb_react: String(girl.womb?.womb_react || ''),
    };
  }
}

function countyProgress(state, before, trusted = new Set()) {
  // 1.3.6：心声、反差面、身体标签等描述字段不再按私密名单回滚。
  // 数值仍按上一楼层封顶：混熟度每轮 ±3，开发度每轮 +3，累计次数每项 +1。
  // 1.3.7：增量校正或插件手动改过的数值是“纠错”，不封顶。
  for (const [id, girl] of Object.entries(state.active_girls)) {
    const record = before.collection?.roster?.[id];
    const prior = before.active_girls?.[id] ?? record?.snapshot;
    const oldAffinity = prior?.affinity ?? record?.affinity ?? 0;
    const change = (girl.affinity ?? oldAffinity) - oldAffinity;
    if (!trusted.has(id + '.affinity')) {
      girl.affinity = Math.min(100, Math.max(0, oldAffinity + Math.min(3, Math.max(-3, change))));
    }
    if (girl.meiki) {
      const priorMeiki = prior?.meiki ?? {};
      if (!trusted.has(id + '.meiki')) {
        const oldDev = priorMeiki.dev_degree ?? 0;
        girl.meiki.dev_degree = Math.max(oldDev, Math.min(oldDev + 25, girl.meiki.dev_degree ?? oldDev));
        for (const key of ['orgasm_count', 'creampie_count']) {
          const oldCount = priorMeiki[key] ?? 0;
          girl.meiki[key] = Math.max(oldCount, Math.min(oldCount + 10, girl.meiki[key] ?? oldCount));
        }
      }
      const currentDay = countyStoryDay(state.scene);
      const priorDay = priorMeiki.today_stats_day ?? countyStoryDay(before.scene);
      const sameDay = currentDay === priorDay;
      const baseTodayOrgasm = sameDay ? (priorMeiki.today_orgasm_count ?? 0) : 0;
      const baseTodayCreampie = sameDay ? (priorMeiki.today_creampie_count ?? 0) : 0;
      const deltaOrgasm = Math.max(0, (girl.meiki.orgasm_count ?? 0) - (priorMeiki.orgasm_count ?? 0));
      const deltaCreampie = Math.max(0, (girl.meiki.creampie_count ?? 0) - (priorMeiki.creampie_count ?? 0));
      const explicitTodayOrgasm = sameDay && Number.isInteger(girl.meiki.today_orgasm_count) ? girl.meiki.today_orgasm_count : 0;
      const explicitTodayCreampie = sameDay && Number.isInteger(girl.meiki.today_creampie_count) ? girl.meiki.today_creampie_count : 0;
      girl.meiki.today_orgasm_count = Math.min(999, Math.max(baseTodayOrgasm + deltaOrgasm, explicitTodayOrgasm));
      girl.meiki.today_creampie_count = Math.min(999, Math.max(baseTodayCreampie + deltaCreampie, explicitTodayCreampie));
      girl.meiki.today_stats_day = currentDay;
    }
  }
}

function countyMoments(state, request, turn) {
  const collection = state.collection;
  const list = (collection.moments ?? []).slice();
  const data = request.moment;
  if (!data) return;
  const girlId = data.girl_id;
  const ref = state.active_girls[girlId] ?? collection.roster[girlId]?.snapshot ?? collection.roster[girlId];
  if (!hasEncounterIdentity(ref)) return;
  const privateOnly = data.private_only === true;
  const text = shortFact(data.text);
  const photo = shortFact(data.photo);
  if (!text && !photo) return;
  if (!list.some(m => m.girl_id === girlId && m.text === text && m.photo === photo)) {
    list.push({
      id: 'm_' + turn,
      girl_id: girlId,
      name: ref.name,
      dialect: ref.dialect,
      time: state.scene.time_slot,
      private_only: privateOnly,
      visibility_verified: true,
      text,
      photo,
      comments: shortFact(data.comments),
    });
  }
  collection.moments = list.slice(-6);
}

const { Schema, ObjectInput, hasEncounterIdentity, withPresetIdentity, assignEncounterDialect, migrateCast,
  ActiveGirlSchema, DailyLifeSchema, OutfitStateSchema, BodyProfileSchema, BodyStatusSchema, MeikiSchema, WombSchema,
  SexualHistorySchema, isAutoContrast, TurnRequest, dialects, inferDialect } = createCountySchema(
  z, presetPeople, countyOpeningProfile, countyNameKey, assetTypes, maxCountyMonthlyRent);

const countyLegacyAliases = new WeakMap();

function prepareEncounterState(variables) {
  const state = variables?.stat_data;
  if (state?.scene?.county_name !== '金河县') return;
  const migrated = migrateCast(state);
  const people = countyContactDirectory(migrated.collection?.roster, migrated.active_girls);
  countyLegacyAliases.set(variables, people.aliases);
  for (const [id, girl] of Object.entries(people.active)) {
    const profile = ObjectInput(girl.body_profile);
    const archived = people.roster[id]?.snapshot?.body_profile?.sexual_history;
    girl.body_profile = { ...profile, sexual_history: SexualHistorySchema.parse({
      ...ObjectInput(archived), ...ObjectInput(profile.sexual_history),
    }) };
  }
  state.active_girls = people.active;
  delete state.active_girl;
  delete state.turn_request;
}

// MVU saves the message after this event. Archive each participant independently.
export function recordEncounters(variables, previous, contactIds = []) {
  const state = variables?.stat_data;
  if (state?.scene?.county_name !== '金河县' || !state.collection?.roster) return;

  const previousState = migrateCast(previous?.stat_data);
  const collection = state.collection;
  const oldCollection = previousState.collection;
  const continuing = {};
  const newStyles = [];
  const contacts = new Set(contactIds);
  let arrivals = 0;
  for (const [id, person] of Object.entries(state.active_girls ?? {})) {
    const existing = collection.roster[id];
    const priorRecord = oldCollection?.roster?.[id];
    // 有时模型只补一个零碎字段（好感、开发度、穿搭），没有姓名与方言。
    // 这类局部更新也要落到通讯录，否则后宫数值会一直停在旧值。
    const archived = existing?.snapshot ?? priorRecord?.snapshot ?? priorRecord ?? previousState.active_girls?.[id];
    let encounter = { ...person, id };
    if (!hasEncounterIdentity(encounter) && hasEncounterIdentity(archived)) {
      encounter = { ...archived, ...person, id };
    }
    if (!hasEncounterIdentity(encounter)) continue;
    const remembered = countyTrustedEdits.get(variables)?.has(id + '.dialect') && dialects.has(encounter.dialect)
      ? encounter
      : [priorRecord, priorRecord?.snapshot, previousState.active_girls?.[id], existing]
        .find(record => dialects.has(record?.dialect));
    const girl = Object.hasOwn(presetPeople, id) ? withPresetIdentity(id, encounter) :
      assignEncounterDialect(encounter, remembered);
    if (!priorRecord && !previousState.active_girls?.[id]) {
      arrivals += 1;
      if (girl.interaction_style && girl.interaction_style !== '未记录') newStyles.push(girl.interaction_style);
    }

    collection.roster[id] = {
      ...priorRecord,
      ...existing,
      name: girl.name,
      daily_life: girl.daily_life,
      dialect: girl.dialect,
      dialect_label: girl.dialect_label,
      hometown: girl.hometown,
      dialect_override: girl.dialect_override,
      archetype: girl.archetype,
      interaction_style: girl.interaction_style,
      affinity: girl.affinity,
      meiki_name: girl.meiki?.name ?? '未鉴定',
      meiki_grade: girl.meiki?.grade ?? '未鉴定',
      dev_degree: girl.meiki?.dev_degree ?? 0,
      orgasm_count: girl.meiki?.orgasm_count ?? 0,
      creampie_count: girl.meiki?.creampie_count ?? 0,
      wechat_unlocked: priorRecord?.wechat_unlocked === true || contacts.has(id),
      last_location: girl.present === true ? state.scene.location_name :
        existing?.last_location ?? priorRecord?.last_location ?? previousState.scene?.location_name ?? state.scene.location_name,
      snapshot: JSON.parse(JSON.stringify({
        ...girl,
        social_state: girl.social_state ?? existing?.snapshot?.social_state ?? priorRecord?.snapshot?.social_state,
        physiology: girl.physiology ?? existing?.snapshot?.physiology ?? priorRecord?.snapshot?.physiology,
        body_marks: girl.body_marks ?? existing?.snapshot?.body_marks ?? priorRecord?.snapshot?.body_marks,
      })),
    };
    if (girl.present === true) continuing[id] = girl;
    if (collection.roster[id].wechat_unlocked) collection.unlocked_dialects[girl.dialect] = true;
  }
  for (const id of contacts) {
    if (!Object.hasOwn(collection.roster, id)) continue;
    const record = collection.roster[id];
    record.wechat_unlocked = true;
    if (dialects.has(record.dialect)) collection.unlocked_dialects[record.dialect] = true;
  }
  state.active_girls = continuing;
  state.scene.encounter_lock = Object.keys(continuing).length > 0;
  collection.total_encountered = Object.keys(countyContactDirectory(collection.roster, continuing).roster).length;
  if (oldCollection && arrivals > 0) {
    collection.recent_styles = [...(oldCollection.recent_styles ?? []), ...newStyles].slice(-4);
  }
}


const countyGirlId = /^girl_[a-z0-9_]{1,56}$/;
const countyPresetIdsByName = new Map(Object.entries(presetPeople).map(([id, person]) => [countyNameKey(person.name), id]));
const countyPresetProfileIdsByName = new Map(Object.entries(presetProfiles).map(([id, person]) => [countyNameKey(person.name), id]));
const countyFigureCup = value => typeof value === 'string'
  ? value.normalize('NFKC').match(/\b([a-k]{1,2})\s*(?:罩\s*)?杯/i)?.[1].toUpperCase() : undefined;

function countyAllowsPresetFigure(preset, profile, field, value) {
  const savedCup = countyFigureCup(profile?.figure_summary) ?? countyFigureCup(preset?.figure_summary);
  if (!preset || !savedCup || !['figure_summary', 'figure'].includes(field)) return true;
  const proposedCup = countyFigureCup(value);
  return proposedCup === savedCup || (field === 'figure' && !proposedCup);
}
// 1.3.6：下列字段在日常和亲密场景都可以写，不再按私密名单拦截。
// 档案锁：人物档案分六组，只有玩家在插件人物档案中解锁的分组，正文模型才能改写。
const countyProfileLockGroups = ['identity', 'look', 'meiki', 'life', 'temper', 'outfit'];
const countyProfileLockFields = {
  identity: { top: ['dialect', 'dialect_label', 'hometown', 'archetype'] },
  look: { top: ['body_tags'], body_profile: ['figure_summary', 'figure', 'tattoo_piercing'] },
  meiki: { meiki: ['name', 'grade', 'outer_shape', 'inner_texture', 'climax_reflex', 'cervix_trait', 'perk_tags', 'tightness', 'suction'] },
  life: { daily_life: ['work', 'income', 'routine'] },
  temper: { top: ['interaction_style', 'personality_contrast'] },
  outfit: { outfit: ['style_name', 'outer_wear', 'inner_secret'] },
};
const countyLockedGroups = (state, id) => {
  const list = state?.collection?.profile_locks?.[id];
  return Array.isArray(list) ? list.filter(group => countyProfileLockGroups.includes(group)) : [];
};
const countyLockedTop = (state, id, field) => countyLockedGroups(state, id)
  .some(group => (countyProfileLockFields[group].top ?? []).includes(field));
const countyLockedKeys = (state, id, field) => {
  const keys = new Set();
  for (const group of countyLockedGroups(state, id)) {
    for (const key of countyProfileLockFields[group][field] ?? []) keys.add(key);
  }
  return keys;
};

const countyPublicFields = new Set(['present', 'affinity', 'interaction_style', 'inner_voice', 'personality_contrast', 'archetype']);
const countyDetailFields = new Set(['body_profile', 'body_status', 'meiki', 'outfit', 'womb']);
const countyContrastPending = value => typeof value !== 'string' || !value.trim() ||
  /^(?:待解锁反差面|待解锁|未解锁|未记录|未知)$/.test(value.trim());

function countyHistoryUpdates(raw) {
  const history = ObjectInput(raw);
  return Object.fromEntries(['basic', 'advanced', 'extreme', 'special']
    .filter(key => typeof history[key] === 'string' && history[key].trim())
    .map(key => [key, history[key].trim().slice(0, 400)]));
}

function countyCommandValue(command) {
  try { return JSON.parse(command.args.at(-1)); }
  catch { return undefined; }
}

function countyCommandPath(command) {
  const path = _.toPath(command.args[0]);
  if (command.type === 'insert' && command.args.length === 3) {
    try { path.push(JSON.parse(command.args[1])); } catch { return null; }
  }
  return path;
}

const countyIdList = value => Array.isArray(value)
  ? [...new Set(value.filter(id => typeof id === 'string' && /^girl_[a-z0-9_]+$/.test(id)))] : value;

// 回合请求逐项校验：某一项写错只丢那一项，不再连带丢掉时间、在场名单和账目。
function countyTurnRequest(value, player, people = null) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const input = { ...value };
  if (Array.isArray(input.charges)) {
    const cleanCharges = [];
    for (const item of input.charges) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rawAmount = countyMoneyValue(item.amount);
      const amount = typeof rawAmount === 'number' && Number.isFinite(rawAmount) ? Math.round(rawAmount) : rawAmount;
      if (!playerMoney(amount)) continue;
      let note = typeof item.note === 'string' ? item.note.trim().slice(0, 80) : '';
      let person = typeof item.person === 'string' ? item.person.trim() : '';
      let resolvedPerson;
      if (person) {
        if (countyGirlId.test(person)) {
          resolvedPerson = people?.aliases?.get(person) ?? person;
        } else {
          const nameKey = countyNameKey(person);
          const mapped = (nameKey && (people?.names?.get(nameKey) ?? countyPresetIdsByName.get(nameKey) ?? countyPresetProfileIdsByName.get(nameKey))) || '';
          if (mapped && countyGirlId.test(mapped)) {
            resolvedPerson = mapped;
          } else {
            if (!note) note = person.slice(0, 80);
            else if (!note.includes(person)) note = (person + ' · ' + note).slice(0, 80);
          }
        }
      }
      const rawKind = typeof item.kind === 'string' ? item.kind.trim().toLowerCase() : '';
      let kind = ['gift', 'shared', 'support', 'expense'].includes(rawKind) ? rawKind : '';
      if (!kind) {
        kind = resolvedPerson && ['transfer', 'redpacket', 'present', 'tip'].includes(rawKind) ? 'gift' : 'expense';
      }
      if (kind !== 'expense' && person && !resolvedPerson) kind = 'expense';
      const rawId = typeof item.id === 'string' ? item.id.trim() : '';
      const id = /^[a-z0-9_-]{1,32}$/.test(rawId) ? rawId : undefined;
      const entry = { kind, amount };
      if (id) entry.id = id;
      if (resolvedPerson) entry.person = resolvedPerson;
      if (note) entry.note = note;
      cleanCharges.push(entry);
    }
    if (cleanCharges.length) input.charges = cleanCharges.slice(0, 24);
    else delete input.charges;
  }
  for (const key of ['property','earning']) {
    if (input[key] && typeof input[key] === 'object' && Object.hasOwn(input[key],'amount')) {
      input[key] = {...input[key],amount:countyMoneyValue(input[key].amount)};
    }
  }
  const clip = (object, keys) => {
    for (const key of keys) if (typeof object[key] === 'string') object[key] = object[key].trim().slice(0, 100);
  };
  if (typeof input.minutes === 'number' && Number.isFinite(input.minutes)) {
    input.minutes = Math.max(0, Math.min(10080, Math.round(input.minutes)));
  }
  for (const key of ['present_ids', 'contacts', 'mode_participants']) input[key] = countyIdList(input[key]);
  if (typeof input.event_seen === 'string') input.event_seen = input.event_seen.slice(0, 100);
  if (input.thread && typeof input.thread === 'object') {
    input.thread = { ...input.thread };
    clip(input.thread, ['summary', 'next_beat']);
    if (typeof input.thread.countdown === 'number') {
      input.thread.countdown = Math.max(1, Math.min(6, Math.round(input.thread.countdown)));
    }
  }
  if (input.moment && typeof input.moment === 'object') {
    input.moment = { ...input.moment };
    clip(input.moment, ['text', 'photo', 'comments']);
  }
  if (input.property?.type && !/^custom_[a-z0-9-]{1,64}$/.test(input.property.type) && !Object.hasOwn(assetTypes,input.property.type)) {
    input.property = {...input.property,type:countyNamedProperty(String(input.property.type),input.property.action==='sign', player) ?? input.property.type};
  }
  const result = {};
  for (const [key, schema] of Object.entries(TurnRequest.shape)) {
    if (input[key] === undefined) continue;
    const parsed = schema.safeParse(input[key]);
    if (parsed.success && parsed.data !== undefined) result[key] = parsed.data;
  }
  return result;
}

function countyMergeTurnRequest(before, incoming) {
  const result = {...before,...incoming};
  if (before.charges && incoming.charges) {
    const seen = new Set(before.charges.map(line => JSON.stringify(line)));
    result.charges = [...before.charges,...incoming.charges.filter(line => !seen.has(JSON.stringify(line)))];
  }
  return result;
}

const countyShortValue = (value, limit = 100) =>
  (typeof value === 'string' && value.trim() && value.length <= limit) ||
  (typeof value === 'number' && Number.isFinite(value)) ||
  (Array.isArray(value) && value.length <= 8 && value.every(item => typeof item === 'string' && item.trim() && item.length <= 40));

function allowedCountyCommand(command, state, people) {
  const args = command.args;
  if (command.reason !== 'json_patch' || !['set', 'insert', 'add'].includes(command.type)) return false;
  const path = countyCommandPath(command);
  if (!path) return false;
  const [root, requestedId, field, leaf, ...tail] = path;
  let section = requestedId;
  const value = countyCommandValue(command);
  if (root === 'turn_request' && path.length <= 2 && command.type !== 'add') {
    const request = countyTurnRequest(path.length === 1 ? value : {[section]:value}, state.player, people);
    if (!Object.keys(request).length) return false;
    command.type = 'insert';
    command.args = ['',JSON.stringify('turn_request'),JSON.stringify(request)];
    return true;
  }
  if (root === 'scene' && path.length === 2 && ['set', 'insert'].includes(command.type)) {
    if (!['location_id', 'location_name', 'spot', 'vibe_note'].includes(section)) return false;
    if (typeof value !== 'string' || value.length > 100) return false;
    if (command.type === 'insert') {
      if (args.length !== 3) return false;
      command.type = 'set';
      args.splice(0, args.length, path.join('.'), args[2]);
    }
    return true;
  }
  if (root === 'player' && section === 'cash' && path.length === 2 && ['set', 'add'].includes(command.type)) {
    const rawNum = countyMoneyValue(value);
    if (typeof rawNum !== 'number' || !Number.isFinite(rawNum)) return false;
    const currentCash = Number.isFinite(Number(state.player?.cash)) ? Math.round(Number(state.player.cash)) : 1280;
    const delta = command.type === 'add' ? Math.round(rawNum) : Math.round(rawNum) - currentCash;
    if (delta < 0 && playerMoney(-delta)) {
      command.type = 'insert';
      command.args = ['', JSON.stringify('turn_request'), JSON.stringify({ charges: [{ kind: 'expense', amount: -delta, note: '正文消费' }] })];
      command._fromDirectCash = true;
      return true;
    }
    return false;
  }
  if (root === 'player' && section === 'items' && path.length === 2 && command.type === 'set') {
    return Array.isArray(value) && value.length <= 24 &&
      value.every(item => typeof item === 'string' && item.trim() && item.length <= 50);
  }
  if (root === 'player' && section === 'stamina' && path.length === 2 && ['set', 'add'].includes(command.type)) {
    return typeof value === 'number' && Number.isFinite(value);
  }
  if (root === 'player' && ['heat_level', 'black_market_rep'].includes(section) && path.length === 2 && ['set', 'add'].includes(command.type)) {
    return typeof value === 'number' && Number.isFinite(value);
  }
  if (root === 'player' && section === 'contraband' && path.length === 2 && ['set', 'insert'].includes(command.type)) {
    if (!Array.isArray(value) || value.length > 40) return false;
    const valid = value.every(item => item && typeof item === 'object' && !Array.isArray(item) &&
      typeof item.name === 'string' && item.name.trim() && item.name.length <= 60 &&
      (item.qty === undefined || (typeof item.qty === 'number' && Number.isFinite(item.qty) && item.qty >= 1)));
    if (!valid) return false;
    if (command.type === 'insert') {
      if (args.length !== 3) return false;
      command.type = 'set';
      args.splice(0, args.length, path.join('.'), args[2]);
    }
    return true;
  }
  if (root === 'player' && section === 'active_heist' && ['set', 'insert'].includes(command.type)) {
    if (path.length === 2) {
      if (value === null) {
        if (command.type === 'insert') {
          if (args.length !== 3) return false;
          command.type = 'set';
          args.splice(0, args.length, path.join('.'), 'null');
        }
        return true;
      }
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
      if (command.type === 'insert') {
        if (args.length !== 3) return false;
        command.type = 'set';
        args.splice(0, args.length, path.join('.'), args[2]);
      }
      return true;
    }
    if (path.length === 3 && state.player?.active_heist && ['kind', 'stage', 'target', 'note', 'started_turn'].includes(field)) {
      if (field === 'stage') return ['scout', 'prepare', 'hit', 'escape', 'done'].includes(value);
      if (field === 'started_turn') return typeof value === 'number' && Number.isFinite(value);
      return typeof value === 'string' && value.length <= 160;
    }
    return false;
  }
  if (root === 'player' && section === 'return_profile' && ['set', 'insert'].includes(command.type)) {
    // 首轮或玩家自述身份、外貌、住处、座驾、避雷底线时，允许写回常驻人设。
    if (path.length === 2) return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
    if (path.length === 3 && typeof value === 'string' && value.trim()) {
      args[args.length - 1] = JSON.stringify(value.trim().slice(0, 140));
      return true;
    }
    return false;
  }
  if (root !== 'active_girls' || !countyGirlId.test(requestedId ?? '')) return false;
  section = people.aliases.get(requestedId) ?? requestedId;
  if (Array.isArray(state.collection?.removed_presets) && state.collection.removed_presets.includes(section)) return false;
  if (path.length === 2) {
    if (command.type !== 'insert' || args.length !== 3) return false;
    const staysPresent = value?.present !== false;
    const inputName = countyNameKey(countyContactName(section, presetPeople[section]?.name, value?.name));
    if (!state.active_girls?.[section] && !state.collection?.roster?.[section]) {
      if (people.ambiguousNames.has(inputName)) return false;
      const plan = people.encounterPlan();
      const candidate = plan.useCommonNames && plan.offers.find(item => item.id === section);
      if (candidate?.nameByModel) {
        const reserved = people.names.has(inputName) ||
          Array.from(countyAuthoredContacts.values()).some(person => countyNameKey(person.name) === inputName) ||
          plan.offers.some(item => item.id !== section && countyNameKey(item.name) === inputName);
        if (!/^\p{Script=Han}{2,4}$/u.test(inputName) || countyNameStopWords.test(inputName) || reserved ||
            (candidate.surname && !inputName.startsWith(candidate.surname))) return false;
      } else if (!candidate?.name) {
        section = people.names.get(inputName) ?? countyPresetIdsByName.get(inputName) ?? countyPresetProfileIdsByName.get(inputName) ?? section;
      }
    }
    if (!countyGirlId.test(section)) return false;
    if (section !== requestedId) {
      people.aliases.set(requestedId, section);
      args[1] = JSON.stringify(section);
    }
    if (state.active_girls?.[section] || people.inserted.has(section)) return false;
    const record = state.collection?.roster?.[section];
    if (record) {
      const saved = record.snapshot ?? {
        dialect: record.dialect,
        dialect_label: record.dialect_label,
        hometown: record.hometown,
        dialect_override: record.dialect_override,
        affinity: record.affinity,
        interaction_style: record.interaction_style,
        daily_life: record.daily_life,
      };
      const name = countyContactName(section, saved.name, record.name) ||
        countyContactName(section, value?.name).slice(0, 40) || countySuggestedName(section, people.names);
      const key = countyNameKey(name);
      if (!key) return false;
      const authored = presetProfiles[section];
      const seeded = authored ? JSON.parse(JSON.stringify(authored)) : {};
      const preset = presetPeople[section];
      const merged = { ...seeded, ...saved, id: section, name, present: staysPresent };
      if (typeof value?.inner_voice==='string' && value.inner_voice.trim()) {
        merged.inner_voice=value.inner_voice.trim().slice(0,160);
      }
      for (const [field,keys,limit] of [
        ['outfit',['style_name','outer_wear','inner_secret','strip_stage'],240],
        ['body_status',['posture','current_react'],240],
        ['daily_life',['work','income','routine','availability'],160],
      ]) {
        const locked=countyLockedKeys(state,section,field);
        const updates=Object.fromEntries(keys
          .filter(key=>!locked.has(key)&&typeof value?.[field]?.[key]==='string'&&value[field][key].trim())
          .map(key=>[key,value[field][key].trim().slice(0,limit)]));
        if (Object.keys(updates).length) merged[field]={...merged[field],...updates};
      }
      if (preset) merged.body_profile = { figure_summary: preset.figure_summary, figure: preset.figure, ...(merged.body_profile || {}) };
      args[args.length - 1] = JSON.stringify(ActiveGirlSchema.parse(merged));
      people.inserted.add(section);
      return true;
    }
    const preset = presetPeople[section];
    const identity = preset ?? value;
    const plan = preset ? null : people.encounterPlan();
    const namedCandidate = plan?.useCommonNames ? plan.offers.find(item => item.id === section)?.name : '';
    const name = namedCandidate || countyContactName(section, identity?.name).slice(0, 40) ||
      (plan?.useCommonNames ? '' : countySuggestedName(section, people.names));
    const key = countyNameKey(name);
    if (!key) return false;
    const owner = people.names.get(key);
    if (owner && owner !== section) return false;
    people.names.set(key, section);

    let plannedDialect, plannedHometown, offer;
    if (plan) {
      offer = plan.offers.find(item => countyNameKey(item.name) === key) ||
        plan.offers.find(item => item.id === section);
      plannedDialect = offer?.dialect || (people.hasSingleNewActor ? plan.requestedDialect : null);
      if (plannedDialect) people.plannedDialects.set(section, plannedDialect);
      plannedHometown = offer?.hometown ?? (plannedDialect ? plan.openingChoice?.scene?.hometown : undefined);
    }
    const publicProfile = {
      id: section, name,
      dialect: plannedDialect || inferDialect(identity?.dialect, identity?.dialect_label) || identity?.dialect,
      dialect_label: offer?.dialect_label ?? (plannedDialect ? undefined : identity?.dialect_label),
      hometown: plannedHometown ?? value?.hometown,
      dialect_override: plannedDialect === 'mandarin' ? 'mandarin' : undefined,
      affinity: 0,
      present: staysPresent,
      archetype: value?.archetype,
      interaction_style: value?.interaction_style,
      daily_life: value?.daily_life,
      outfit: value?.outfit && typeof value.outfit === 'object' ? value.outfit : { outer_wear: value?.outfit?.outer_wear },
    };
    // 第一次见面时模型写出的全部档案（含名器、亲密偏好、身材经验等）一并保留，缺省项由 ActiveGirlSchema 一次性补齐。
    for (const key of ['personality_contrast', 'inner_voice', 'body_tags', 'body_profile', 'body_status', 'meiki', 'womb']) {
      if (value?.[key] !== undefined) publicProfile[key] = value[key];
    }
    const authored = presetProfiles[section];
    if (authored) {
      // 预设人物第一次登场：档案以开场白里的原设定为准，模型只保留在场的这个事实。
      const seeded = JSON.parse(JSON.stringify(authored));
      seeded.id = section;
      seeded.present = staysPresent;
      seeded.affinity = 0;
      args[args.length - 1] = JSON.stringify(ActiveGirlSchema.parse(seeded));
      people.inserted.add(section);
      return true;
    }
    if (preset) {
      publicProfile.body_profile = {
        ...ObjectInput(publicProfile.body_profile), figure_summary: preset.figure_summary, figure: preset.figure,
      };
    }
    args[args.length - 1] = JSON.stringify(ActiveGirlSchema.parse(publicProfile));
    people.inserted.add(section);
    return true;
  }
  const inCast = Object.hasOwn(state.active_girls ?? {}, section) || people.inserted.has(section);
  if (!inCast) return false;
  if (command.type === 'insert') {
    // 1.3.7：模型常把已有字段写成 insert（MVU 本身会照样覆盖）。按 replace 处理，不再整条丢掉。
    if (args.length !== 3 || path.length < 3) return false;
    command.type = 'set';
    args.splice(0, args.length, path.join('.'), args[2]);
  }
  if (section !== requestedId) args[0] = [root, section, field, leaf, ...tail].filter(part => part !== undefined).join('.');
  const current = people.currentCast[section] ?? {};
  const preset = presetPeople[section];
  // 1.3.7：自建人物的方言记错了，正文模型可以 replace /active_girls/ID/dialect 改正一次；预设人物的方言固定。
  if (path.length === 3 && (field === 'dialect' || field === 'dialect_label') && command.type === 'set') {
    if (countyLockedTop(state, section, 'dialect') || Object.hasOwn(presetPeople, section) || current.dialect_override || people.plannedDialects.has(section)) return false;
    const dialect = inferDialect(value);
    if (!dialect) return false;
    if (dialects.has(current.dialect) && current.dialect !== dialect && people.encounterPlan().offers.length) return false;
    // 只改了 dialect_label 也按改方言处理（状态栏按 dialect 显示方言）。
    args.splice(0, args.length, [root, section, 'dialect'].join('.'), JSON.stringify(dialect));
    people.dialectFixes.add(section);
    return true;
  }
  if (path.length === 3 && field === 'body_tags' && command.type === 'set') {
    if (countyLockedTop(state, section, 'body_tags')) return false;
    if (!Array.isArray(value)) return false;
    const tags = value.filter(item => typeof item === 'string' && item.trim()).slice(0, 6).map(item => item.trim().slice(0, 30));
    if (!tags.length) return false;
    args[args.length - 1] = JSON.stringify(tags);
    return true;
  }
  if (path.length === 3 && countyPublicFields.has(field)) {
    if (field === 'affinity') return typeof value === 'number' && Number.isFinite(value);
    if (countyLockedTop(state, section, field)) return false;
    if (command.type !== 'set') return false;
    if (field === 'present') return value === false;
    if (field === 'personality_contrast' && !people.inserted.has(section) &&
        (Object.hasOwn(presetPeople, section) || !isAutoContrast(current.personality_contrast))) return false;
    if (typeof value !== 'string' || !value.trim()) return false;
    args[args.length - 1] = JSON.stringify(value.trim().slice(0, 160));
    return true;
  }
  const subSchemas = {
    daily_life: DailyLifeSchema,
    outfit: OutfitStateSchema,
    body_profile: BodyProfileSchema,
    body_status: BodyStatusSchema,
    meiki: MeikiSchema,
    womb: WombSchema,
  };
  if (path.length === 3 && Object.hasOwn(subSchemas, field) && command.type === 'set' &&
      value && typeof value === 'object' && !Array.isArray(value)) {
    const lockedKeys = countyLockedKeys(state, section, field);
    if (lockedKeys.size) {
      for (const key of lockedKeys) delete value[key];
      if (!Object.keys(value).length) return false;
    }
    const merged = { ...(current[field] || {}), ...value };
    if (field === 'body_profile') {
      if (Object.hasOwn(value, 'sexual_history')) {
        merged.sexual_history = { ...current.body_profile?.sexual_history, ...countyHistoryUpdates(value.sexual_history) };
      }
      if (preset) {
        for (const key of ['figure_summary', 'figure']) {
          if (!countyAllowsPresetFigure(preset, current.body_profile, key, merged[key])) {
            merged[key] = current.body_profile?.[key] ?? preset[key];
          } else if (!Object.hasOwn(merged, key)) {
            merged[key] = preset[key];
          }
        }
      }
    }
    // 模型这次写残了也不要紧：能补就补，补不动先按原文收下，别让一条更新把整轮打断。
    args[args.length - 1] = JSON.stringify(countySafeParse(subSchemas[field], merged));
    return true;
  }
  if (field === 'daily_life' && path.length === 4 && command.type === 'set') {
    if (!['work', 'income', 'routine', 'availability'].includes(leaf) || typeof value !== 'string' || !value.trim()) return false;
    if (countyLockedKeys(state, section, 'daily_life').has(leaf)) return false;
    args[args.length - 1] = JSON.stringify(value.trim().slice(0, 160));
    return true;
  }
  if (leaf && countyLockedKeys(state, section, field).has(leaf)) return false;
  if (!countyDetailFields.has(field) || !leaf) return false;
  if (field === 'body_profile' && !countyAllowsPresetFigure(preset, current.body_profile, leaf, value)) return false;
  if (field === 'body_profile' && leaf === 'sexual_history') {
    if (command.type !== 'set' || tail.length > 1) return false;
    const [key] = tail;
    const updates = countyHistoryUpdates(key === undefined ? value : { [key]: value });
    if (!Object.keys(updates).length) return false;
    args[args.length - 1] = JSON.stringify(key === undefined
      ? { ...current.body_profile?.sexual_history, ...updates } : updates[key]);
    return true;
  }
  if (tail.length) return false;
  if (command.type === 'add') return typeof value === 'number' && Number.isFinite(value);
  if (command.type !== 'set') return false;
  if (typeof value === 'string' && value.trim()) {
    args[args.length - 1] = JSON.stringify(value.trim().slice(0, 240));
    return true;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return true;
  if (Array.isArray(value)) {
    const list = value.filter(item => typeof item === 'string' && item.trim()).slice(0, 8).map(item => item.trim().slice(0, 40));
    if (!list.length) return false;
    args[args.length - 1] = JSON.stringify(list);
    return true;
  }
  return false;
}

// ---- 1.3.7：MVU 增量校正和其他插件的补丁 ----
// 正文模型自己的更新仍按上面的规则过滤；插件/手动校正是玩家主动纠错，照单全收，
// 只守硬规则：保留变量结构和县名。
const countyExternalPatches = new Map();
const countyCommandKey = command => JSON.stringify([command.type, command.args]);

function rememberCountyExternalPatch(commands) {
  const latest = getChatMessages(-1)[0];
  if (latest?.role !== 'assistant' || !commands.length) return;
  const anchor = latest.message.match(countyFloorMarker)?.[0] ?? latest.message;
  const records = countyExternalPatches.get(anchor) ?? new Map();
  const keys = commands.map(countyCommandKey);
  records.set(JSON.stringify(keys), keys);
  while (records.size > 8) records.delete(records.keys().next().value);
  countyExternalPatches.set(anchor, records);
  while (countyExternalPatches.size > 8) countyExternalPatches.delete(countyExternalPatches.keys().next().value);
}

function countyRepairTail(binding, commands) {
  const keys = commands.map(countyCommandKey);
  const isTail = (all, tail) => tail.length <= all.length &&
    tail.every((key, index) => key === all[all.length - tail.length + index]);
  const onFloor = getChatMessages(binding.floor)[0]?.data?.stat_data?.county_repair;
  const records = countyExternalPatches.get(binding.anchor);
  const matching = binding.replay && records ? [...records.entries()]
    .filter(([, recorded]) => isTail(keys, recorded))
    .sort((left, right) => right[1].length - left[1].length)[0] : null;
  if (matching) records.delete(matching[0]);

  const appended = matching?.[1] ?? [];
  const prior = onFloor?.anchor === binding.anchor && Array.isArray(onFloor.commands) &&
    isTail(keys.slice(0, keys.length - appended.length), onFloor.commands) ? onFloor.commands : [];
  return [...prior, ...appended];
}

function countyTrustedCommand(command, trusted) {
  const args = command.args;
  const path = countyCommandPath(command);
  if (!path || !path.length || path[0] === 'county_repair' ||
      (path[0] === 'scene' && path[1] === 'county_name')) return false;
  if (path[0] === 'player' && ['custom_property_offers','market_transactions'].includes(path[1])) return false;
  const writes = ['set', 'insert', 'assign'].includes(command.type);
  let value = writes ? countyCommandValue(command) : undefined;
  if (path.length === 1 && path[0] === 'scene' && writes && value?.county_name !== '金河县') return false;
  if (path.length === 1 && path[0] === 'turn_request' && writes) {
    value = countyTurnRequest(value);
    if (!Object.keys(value).length) return false;
    if (command.type === 'set') {
      command.type = 'insert';
      command.args = ['', JSON.stringify('turn_request'), JSON.stringify(value)];
      return true;
    }
  }
  if (writes && value !== undefined) args[args.length - 1] = JSON.stringify(value);

  // 记下改了谁的哪些数值，结算时不再封顶或拉回旧方言或旧钱包数值。
  if (path[0] === 'player' && ['cash', 'account_history', 'receipt', 'assets', 'properties'].includes(path[1])) {
    trusted.add('player.' + path[1]);
  }
  const roster = path[0] === 'collection' && path[1] === 'roster';
  const id = path[0] === 'active_girls' ? path[1] : roster ? path[2] : undefined;
  if (typeof id === 'string' && countyGirlId.test(id)) {
    const rest = path.slice(roster ? 3 : 2).filter(part => part !== 'snapshot');
    const fields = rest.length ? [rest[0]] : value && typeof value === 'object' ? Object.keys(value) : [];
    for (const field of fields) {
      if (field === 'affinity' || field === 'meiki') trusted.add(id + '.' + field);
      if (field === 'dialect' || field === 'dialect_label') trusted.add(id + '.dialect');
    }
  }
  return true;
}

function filterCountyCommands(variables, commands, messageContent) {
  const state = variables.stat_data;
  if (state?.scene?.county_name !== '金河县') return;
  countyTrustedEdits.delete(variables);
  let binding = bindCountyPlayerText(messageContent);
  if (binding?.external) {
    const floor = bindCountyLatestFloor(messageContent);
    if (floor) {
      // Compatibility for older saves that have no saved floor marker.
      binding = floor;
    } else {
      const latest = typeof getChatMessages === 'function' ? getChatMessages(-1)[0] : null;
      const previous = latest?.role === 'assistant' ? countyPreviousUser(latest.message_id) : null;
      const hasEconomyRequest = commands.some(command => {
        const p = countyCommandPath(command);
        if (p?.[0] !== 'turn_request') return false;
        const v = countyCommandValue(command);
        return Boolean(v && typeof v === 'object' && (v.charges || v.earning || v.property || v.minutes));
      });
      const extraBuyout = previous && (window.Mvu ?? window.parent?.Mvu)?.isDuringExtraAnalysis?.() &&
        (countyDealWords.test(previous.message) || /厂款|房款|购置款|收购款|产权款|定金|订金/u.test(previous.message));
      if ((hasEconomyRequest || extraBuyout) && previous) {
        binding = {
          text: stripCountyFloorMarker(previous.message).trim(), assistant: true,
          floor: latest.message_id, playerFloor: previous.message_id,
          anchor: latest.message.match(countyFloorMarker)?.[0] ?? latest.message, replay: true,
          storyReply: extraBuyout ? latest.message : undefined,
        };
      } else {
        rememberCountyExternalPatch(commands);
        const trusted = new Set();
        commands.splice(0, commands.length, ...commands.filter(command =>
          countyCommandPath(command)?.[0] !== 'turn_request' && countyTrustedCommand(command, trusted)));
        if (trusted.size) countyTrustedEdits.set(variables, trusted);
        return;
      }
    }
  }
  if (binding) {
    binding.reply = binding.storyReply ?? messageContent;
    countyUpdateInputs.set(variables, binding);
  }
  if (!binding?.assistant) {
    commands.length = 0;
    return;
  }
  binding.purchaseType = readCountyPurchaseCommand(binding.text, state.player);
  if (binding.purchaseType) {
    commands.length = 0;
    return;
  }
  const repairKeys = countyRepairTail(binding, commands);
  binding.repairKeys = repairKeys;
  const repairs = repairKeys.length ? commands.splice(commands.length - repairKeys.length) : [];
  const placeInquiry = countyPlaceIntent(binding.text).placeLookup;
  const people = countyContactDirectory(state.collection?.roster, state.active_girls);
  people.currentCast = _.cloneDeep(people.active);
  people.inserted = new Set();
  people.dialectFixes = new Set();
  people.plannedDialects = new Map();
  let encounterPlan;
  people.encounterPlan = () => encounterPlan ??= prepareCountyTurn({
    text: binding.text, messageId: binding.playerFloor, stat: state,
  });
  for (const [alias, id] of countyLegacyAliases.get(variables) ?? []) people.aliases.set(alias, id);
  const newActors = new Set();
  for (const command of commands) {
    if (command.type !== 'insert') continue;
    const path = countyCommandPath(command);
    if (path?.length !== 2 || path[0] !== 'active_girls' || !countyGirlId.test(path[1])) continue;
    const id = people.aliases.get(path[1]) ?? path[1];
    if (!Object.hasOwn(presetPeople, id) && !Object.hasOwn(state.active_girls ?? {}, id) &&
        !Object.hasOwn(state.collection?.roster ?? {}, id) && countyCommandValue(command)?.present !== false) {
      newActors.add(id);
    }
  }
  people.hasSingleNewActor = newActors.size === 1;
  const seen = new Set();
  const accepted = commands.filter(command => {
    const proposedPath = countyCommandPath(command);
    if (placeInquiry && proposedPath?.[0] === 'scene' &&
        ['location_id', 'location_name', 'spot'].includes(proposedPath[1])) return false;
    if (!allowedCountyCommand(command, state, people)) return false;
    const normalizedPath = countyCommandPath(command);
    const [root, id, ...field] = normalizedPath;
    if (root === 'turn_request') return true;
    const bodyField = root === 'active_girls' &&
      (countyDetailFields.has(field[0]) || field[0] === 'daily_life');
    const path = JSON.stringify(bodyField && command.type === 'set'
      ? [normalizedPath, countyCommandValue(command)] : normalizedPath);
    if (seen.has(path)) return false;
    seen.add(path);
    if (root === 'active_girls') {
      const value = countyCommandValue(command);
      if (!field.length && command.type === 'insert') people.currentCast[id] = value;
      else if (bodyField && _.has(people.currentCast, [id, ...field])) {
        if (command.type === 'set') _.set(people.currentCast, [id, ...field], value);
        if (command.type === 'add') {
          const old = _.get(people.currentCast, [id, ...field]);
          if (typeof old === 'number') _.set(people.currentCast, [id, ...field], old + value);
        }
      }
    }
    return true;
  });
  const canonical = id => people.aliases.get(id) ?? id;
  for (const command of accepted) {
    if (countyCommandPath(command).join('.') !== 'turn_request') continue;
    const request = countyCommandValue(command);
    if (placeInquiry) {
      delete request.zone_id;
      delete request.space;
    }
    if (request.contacts) request.contacts = [...new Set(request.contacts.map(canonical))];
    if (request.mode_participants) request.mode_participants = [...new Set(request.mode_participants.map(canonical))];
    if (request.present_ids) request.present_ids = [...new Set(request.present_ids.map(canonical))];
    for (const charge of request.charges ?? []) {
      if (charge.person) charge.person = canonical(charge.person);
    }
    if (request.property?.person) request.property.person = canonical(request.property.person);
    if (request.moment) request.moment.girl_id = canonical(request.moment.girl_id);
    command.args[command.args.length - 1] = JSON.stringify(request);
  }
  const trusted = new Set([...people.dialectFixes].map(id => id + '.dialect'));
  const fixes = repairs.filter(command => countyTrustedCommand(command, trusted));
  if (trusted.size) countyTrustedEdits.set(variables, trusted);
  // 校正补丁里的回合请求是对本楼原请求的补充（例如只补在场名单），合并而不是覆盖，
  // 否则本楼原本的时间推进、账目和暗线会被冲掉。
  const isRequest = command => countyCommandPath(command)?.join('.') === 'turn_request';
  const hasExplicitEconomy = accepted.some(command => {
    if (!isRequest(command) || command._fromDirectCash) return false;
    const req = countyCommandValue(command);
    return Boolean(req?.charges?.length || req?.property || req?.earning);
  });
  const dedupedAccepted = hasExplicitEconomy ? accepted.filter(command => !command._fromDirectCash) : accepted;
  const original = dedupedAccepted.find(isRequest);
  const unified = dedupedAccepted.filter(command => {
    if (command === original || !isRequest(command)) return true;
    const value = countyMergeTurnRequest(countyCommandValue(original),countyCommandValue(command));
    original.args[original.args.length - 1] = JSON.stringify(value);
    return false;
  });
  const merged = fixes.filter(command => {
    if (!original || !isRequest(command)) return true;
    const value = { ...countyCommandValue(original), ...countyCommandValue(command) };
    original.args[original.args.length - 1] = JSON.stringify(value);
    return false;
  });
  commands.splice(0, commands.length, ...unified, ...merged);
}

$(() => {
  registerMvuSchema(Schema);
  eventMakeFirst(tavern_events.MESSAGE_SENT, markCountyFloor);
  eventMakeFirst(tavern_events.MESSAGE_RECEIVED, markCountyFloor);
  eventMakeLast(tavern_events.MESSAGE_RECEIVED, finishCountyEconomyReply);
  eventMakeLast(tavern_events.MESSAGE_SWIPED, finishCountyEconomyReply);
  eventMakeLast(tavern_events.MESSAGE_RECEIVED, finishCountyJobReply);
  eventOn(tavern_events.CHAT_CHANGED, () => countyExternalPatches.clear());
  eventOn('mag_variable_update_started', prepareEncounterState);
  eventOn('mag_command_parsed', countyV61Commands);
  eventOn('mag_variable_update_ended', (variables, previous) => {
    const visibility = countyV61Filter();
    try {
    const state = variables?.stat_data;
    const before = previous?.stat_data;
    if (before?.scene?.county_name !== '金河县' || !before.player) return;
    const binding = countyUpdateInputs.get(variables);
    countyUpdateInputs.delete(variables);
    if (!binding) return;
    const { text, assistant } = binding;
    if (!assistant || state?.scene?.county_name !== '金河县') return;
    if (binding.purchaseType) {
      variables.stat_data = countyPurchaseState(before,binding.purchaseType);
      return;
    }
    if (binding.repairKeys?.length) state.county_repair = { anchor: binding.anchor, commands: binding.repairKeys };
    else delete state.county_repair;

    const migrated = migrateCast(before);
    const changed = ['scene', 'player', 'active_girls', 'turn_request'].some(key => !_.isEqual(state[key], migrated[key]));
    const contacts = state.turn_request?.contacts ?? [];
    const opening = applyCountyOpening(variables, previous, text);
    const finance = countyHasFinance(countyStoryFinance(state.turn_request || {},text,binding.reply,state.scene,before.player));
    if (changed || opening || finance || readCountyLifeJob(text) || before.scene.setup_pending === true) {
      settleCountyTurn(variables, previous, text, opening, binding.reply);
      recordEncounters(variables, previous, contacts);
    } else {
      if (before.player.receipt && !before.player.receipt.shown) {
        state.player.receipt = { ...before.player.receipt, shown: true };
      }
    }
    } finally {
      countyV61KeepProfiles(variables?.stat_data, previous?.stat_data, visibility);
      const phone = previous?.stat_data?.player?.phone_book;
      if (phone && variables?.stat_data?.player) variables.stat_data.player.phone_book=_.cloneDeep(phone);
      const device=globalThis.parent?.JinheUniverse?.phone;
      const origin=device?.countyScope?.();
      if (origin) globalThis.setTimeout?.(()=>device.onConfirmedSnapshot?.(origin),0);
    }
  });
});


// This payload runs inside the card's Zod script, alongside its existing settlement functions.
(() => {
  const key='__jinhePhoneKernel142';
  const presets={"girl_dongbei_ren_xiaoman":{"name":"任小满","dialect":"dongbei","dialect_label":"东北·鞍山","interaction_style":"嘴硬心软自来熟／爱骑电驴带着哥哥兜风／被夸身材或撑腰就秒变黏人精","personality_contrast":"街头叼电子烟炸街的飒爽机车小太妹，进了包厢被按住亲时浑身发软、带着哭腔求轻点","body_tags":["挑染冰蓝短发","紧绷白腻大腿根","腰窝小巧蝴蝶纹身"],"body_profile":{"figure_summary":"168cm · 48kg · C+杯紧实长腿腰精","figure":"高挑紧致的机车辣妹身材，饱满挺拔的C+杯浑圆奶子（浅粉乳晕），紧绷腰窝配圆润翘臀，一双大长腿又直又白","tattoo_piercing":"后腰窝纹着一只展翅蓝蝴蝶、右侧锁骨下方一行小英文；左耳三颗银色耳骨钉","sex_exp":"只跟前任边缘蹭过两次的半生手，表面嘴硬懂得多，实则里头紧得要命、一被插深就哭腔求饶的秒潮体质","fertility_state":"⚠️ 排卵危险期 ｜ 嘴上嚷嚷必须戴套，被干爽了会夹着腰求你内射灌满"},"daily_life":{"work":"客运站便利店替班 & 球厅兼职","income":"约3400元/月，常缺钱改车买衣服","routine":"住桥北合租房，夜里爱骑电驴去解放路夜市晃悠","availability":"周五21:18刚下班，正要骑车回老城"},"outfit":{"style_name":"机车辣妹风","outer_wear":"敞怀黑色短款机车皮衣，紧身白色低胸小吊带配超短牛仔热裤、过膝长靴","inner_secret":"黑色细绳蕾丝丁字裤与聚拢前扣胸贴","strip_stage":"皮衣敞开，低胸吊带勒出深邃乳沟"},"body_status":{"arousal":22,"shame":10,"sensitivity_tags":["后腰蝴蝶纹身","耳垂","大腿内侧"],"fetish_xp":"电驴后座贴背摸腰、半公开场合按在车座后入","current_react":"长腿跨在车座上紧绷，盯着你看的眼神发亮","posture":"跨坐改装电驴拍后座邀你"},"inner_voice":"（哎呀妈呀，这帅哥长得也太板正了！穿得干净又有派头，比街上那帮虎了吧唧的黄毛强一万倍，待会儿让他坐后座抱紧我腰，美死我算了！）","meiki":{"name":"玉扣","grade":"良器","outer_shape":"窄小粉润的紧致蜜穴，热裤下轮廓饱满弹手","inner_texture":"遍布细密肉环，抽出时嫩肉主动外翻咬住柱身","climax_reflex":"高潮时穴口锁死般剧烈收缩，双腿夹紧腰腹","tightness":90,"suction":84,"wetness":20,"dev_degree":0,"orgasm_count":0,"creampie_count":0,"cervix_trait":"浅宫易顶型，宫口又小又浅，被顶到就整条背脊一弹、腿根跟着发抖","perk_tags":["冠沟死锁","秒潮喷泉"]},"archetype":"active_spirit_girl","womb":{"cycle_stage":"排卵易孕期","womb_temp":"37.4℃ 宫口微张发烫","semen_volume":0,"fill_rate":0,"conception_chance":48,"pregnancy_state":"未受孕","womb_react":"小腹里隐隐发胀发热，骑电驴颠一下都能感觉到深处在跳"},"id":"girl_dongbei_ren_xiaoman","present":true,"affinity":0},"girl_zhongyuan_xu_nan":{"name":"许楠","dialect":"zhongyuan","dialect_label":"豫·洛阳","interaction_style":"表面温柔会照顾人／打台球时爱贴身手把手教／私底下对哥哥言听计从","personality_contrast":"台球厅里端庄能干的晚班御姐，关上包厢门被揉捏时耳根通红、软着身子任你摆布","body_tags":["大圈银耳环","饱满D杯雪白乳沟","圆润紧翘蜜桃臀"],"body_profile":{"figure_summary":"166cm · 49kg · D杯丰乳肥臀肉感尤物","figure":"极品肉感沙漏身材，一对呼之欲出的D杯雪白水滴巨乳（软糯弹手、粉嫩乳尖微翘），细腰下是浑圆肥美的蜜桃臀，黑丝包裹的大腿肉感十足","tattoo_piercing":"左侧大腿根内侧贴着一小枚红色爱心纹身贴（掀开短裙才看得见）；双耳戴大圈银耳环","sex_exp":"谈过一次短暂恋爱，已经有半年空窗期，身体早就渴着男人摸，一碰胸口和腿心就会泛滥湿透的易孕体质","fertility_state":"⚠️ 易孕危险期 ｜ 害羞不敢提戴套，被按在台球桌上顶入宫口时会主动迎合求中出"},"daily_life":{"work":"皇冠台球厅晚班前台兼助教","income":"底薪加提成约4200元/月","routine":"与邓阿桃在桥北合租，下班常吃夜市烤冷面","availability":"周五22:08正要上二楼球厅靠窗包厢"},"outfit":{"style_name":"球厅擦边助教风","outer_wear":"深V领紧身黑针织衫配包臀皮短裙、黑丝高跟","inner_secret":"酒红色半杯蕾丝内衣配同色开档珍珠内裤","strip_stage":"俯身时深V领口大敞，雪白软肉晃眼"},"body_status":{"arousal":25,"shame":18,"sensitivity_tags":["锁骨","D杯胸口软肉","黑丝大腿根"],"fetish_xp":"台球桌前从身后贴身架杆揉胸、包厢呢绒球桌后入","current_react":"帮你提箱子时胸口剧烈起伏，耳根泛红不敢直视","posture":"站在桌边微俯身冲你浅笑"},"inner_voice":"（这哥刚盯俺胸口瞅那两眼，看得俺腿根都有些发软了……二楼包厢刚空出来，要是能哄他上楼单独打两杆，中不中让他手把手从后头抱着俺教？）","meiki":{"name":"同心环","grade":"极品名器","outer_shape":"肥厚饱满的极品玉鲍，黑丝与珍珠内裤下温热多汁","inner_texture":"天生多重同心圆肉环逐层递进，深处软嫩宫口主动贴合","climax_reflex":"抽插时层层肉环交替收缩吮吸，高潮时所有肉环同时锁死","tightness":90,"suction":92,"wetness":28,"dev_degree":0,"orgasm_count":0,"creampie_count":0,"cervix_trait":"软唇吸附宫口，位置偏浅，被顶开会主动含住不放","perk_tags":["宫口吮吸","温度滚烫"]},"archetype":"factory_shift_girl","womb":{"cycle_stage":"排卵易孕期","womb_temp":"37.3℃ 温热软唇微开","semen_volume":0,"fill_rate":0,"conception_chance":48,"pregnancy_state":"未受孕","womb_react":"空窗半年多，小腹一被按住就自发地一下一下收紧"},"id":"girl_zhongyuan_xu_nan","present":true,"affinity":0},"girl_sichuan_deng_tao":{"name":"邓阿桃","dialect":"sichuan","dialect_label":"川渝·成都","interaction_style":"自来熟小辣椒／爱跟姐妹抢哥哥注意力／撒起娇来尾音软糯要命","personality_contrast":"街面上嘴凶爱起哄的奶茶店甜妹，被按在怀里亲嘴时腿根发软、主动盘腰索取","body_tags":["盈盈一握白腻细腰","粉色舌钉微闪","灰丝包裹的匀称小腿"],"body_profile":{"figure_summary":"159cm · 41kg · C杯娇小纤瘦漫画腿","figure":"娇小玲珑的纤瘦身材，皮肤白得像牛奶，一手刚好握满的C杯坚挺嫩乳，盈盈一握的蚂蚁腰配紧致小巧的蜜桃臀，灰丝小腿匀称笔直","tattoo_piercing":"粉嫩舌尖打着一颗银色小舌钉（接吻口交时专磨冠沟）、小腹下方贴着粉色魅魔淫纹贴","sex_exp":"纯正处女（平时爱跟姐妹聊骚吹牛装老手，实则连真家伙都没吃过，穴口紧窄如一线天，极易被调教成喷水小母狗）","fertility_state":"安全期 ｜ 仗着安全期胆子贼大，被破处开发后会主动缠着你无套内射"},"daily_life":{"work":"中专毕业后在金街奶茶店上班","income":"约2800元/月，总不够买新裙子","routine":"下班就去球厅找许楠混着玩，爱刷抖音帅哥","availability":"周五22:08已下班，准备跟许楠上球厅玩"},"outfit":{"style_name":"甜辣露脐辣妹风","outer_wear":"紫色露脐短卫衣配超短百褶裙、字母灰丝袜","inner_secret":"粉色草莓印低腰纯棉小内裤（已微湿）","strip_stage":"短卫衣上缩露出一截白嫩小蛮腰与肚脐"},"body_status":{"arousal":20,"shame":12,"sensitivity_tags":["小蛮腰","带舌钉的舌尖","灰丝脚踝"],"fetish_xp":"当着闺蜜面在桌下用丝袜脚蹭你大腿根、舌钉深度口交","current_react":"咬着吸管露出舌钉冲你放电，灰丝小腿轻轻晃荡","posture":"靠着栏杆挺起胸口冲你眨眼"},"inner_voice":"（哦豁，这帅哥巴适得板！许楠那家伙眼睛都看直了，不行，我娃得搞快点儿先把他微信加上，待会儿上楼坐他怀里头！）","meiki":{"name":"浅湾","grade":"凡品","outer_shape":"粉嫩微翘的小巧唇瓣，未经历事的一线窄缝","inner_texture":"入口生着一圈敏感细腻的软肉褶，刚顶入那两寸箍得极紧","climax_reflex":"高潮时入口肉环高频颤抖夹吸，灰丝小腿控制不住打颤","tightness":94,"suction":78,"wetness":18,"dev_degree":0,"orgasm_count":0,"creampie_count":0,"cervix_trait":"浅宫易顶型，宫口娇嫩未开，第一次被顶到会疼得整个人弹起来","perk_tags":["冠沟死锁","拔出挽留"]},"archetype":"active_spirit_girl","womb":{"cycle_stage":"安全期","womb_temp":"37.1℃ 紧凑未开","semen_volume":0,"fill_rate":0,"conception_chance":3,"pregnancy_state":"未受孕","womb_react":"宫腔紧得几乎没有空隙，什么都还没被放进去过"},"id":"girl_sichuan_deng_tao","present":true,"affinity":0},"girl_beijing_zhao_xiaoxian":{"name":"赵小弦","dialect":"beijing","dialect_label":"京·南城","interaction_style":"一口一个您拿腔拿调逗人／颜控得厉害，还护短／进屋关上门就主动往怀里钻","personality_contrast":"嘴上贫嘴傲娇的京腔小妖精，单间门一锁就勾着脖子浪叫、骨头都酥在床上","body_tags":["锁骨红玫瑰纹身","真空T恤下的浑圆凸起","笔直晃眼的大白腿"],"body_profile":{"figure_summary":"167cm · 46kg · D杯真空长腿私房模","figure":"私房擦边模特级的惹火身材，没穿内衣的D杯浑圆软乳随着走动剧烈晃荡，腰肢柔韧、臀型挺翘饱满，一双光溜溜的大白腿又长又滑腻","tattoo_piercing":"左锁骨下方纹着一朵妖艳红玫瑰、右侧臀峰上方有一小枚蝴蝶遮疤纹身；肚脐戴着水钻脐环","sex_exp":"只被前任草草弄过两次从未体会过真高潮，嘴上贫得像老手，实则身体敏感怕痒、一被顶到底就会失控潮吹的极品尤物","fertility_state":"⚠️ 排卵危险期 ｜ 刚洗完澡屋里没备套，被按在单人床上磨蹭两下就会半推半就让你无套顶进去"},"daily_life":{"work":"青禾照相馆修图兼私房擦边模特","income":"底薪加约拍约4500元/月","routine":"独居桥北三楼单间，下午才去金街上班","availability":"周六上午刚洗完澡在家，下午才去店里"},"outfit":{"style_name":"居家真空男友衬衫风","outer_wear":"洗得发软的宽大黑色男友风T恤，堪堪遮到大腿根","inner_secret":"完全真空未着寸缕，刚涂完蜜桃身体乳","strip_stage":"真空凸点若隐若现，下摆随时会走光"},"body_status":{"arousal":28,"shame":20,"sensitivity_tags":["锁骨玫瑰纹身","胸前嫣红乳尖","光滑大腿根"],"fetish_xp":"真空穿大T恤引诱、在出租屋全身镜前被从身后抱起来猛干","current_react":"呼吸带蜜桃甜香，T恤下两点随呼吸轻轻挺立","posture":"斜倚半开的门框握着螺丝刀睨着你"},"inner_voice":"（哎哟喂，对门新搬来这么个大帅哥？瞧他盯着我腿看的眼神儿……得嘞，今儿这门锁坏得可太是时候了，先把人哄进屋里再说！）","meiki":{"name":"鸣潮","grade":"极品名器","outer_shape":"外软内窄的吸魂蜜壶，真空T恤下泛着蜜桃甜香","inner_texture":"入口绵软多汁，深处骤然收窄并布满密集波浪肉褶","climax_reflex":"高潮时内部掀起连续波浪式痉挛绞紧，伴随失控潮吹喷涌","tightness":86,"suction":96,"wetness":30,"dev_degree":0,"orgasm_count":0,"creampie_count":0,"cervix_trait":"深渊吞吐型，宫口藏在波浪肉褶最深处，要顶到底才碰得到","perk_tags":["秒潮喷泉","温度滚烫"]},"archetype":"active_spirit_girl","womb":{"cycle_stage":"排卵易孕期","womb_temp":"37.5℃ 宫口湿润发紧","semen_volume":0,"fill_rate":0,"conception_chance":50,"pregnancy_state":"未受孕","womb_react":"刚洗完澡，小腹里热得发懒，碰一下就一阵阵往里缩"},"id":"girl_beijing_zhao_xiaoxian","present":true,"affinity":0},"girl_sichuan_lin_yaqi":{"name":"林雅琪","dialect":"sichuan","dialect_label":"川渝·自贡","interaction_style":"先拿玩笑试探／熟了暴躁护短／被摸头撑腰就黏人得甩不开","personality_contrast":"台球厅里嘴硬护短的川南辣妹，进了包厢被按在怀里时满脸通红、软着嗓子求哥哥轻点","body_tags":["栗棕双马尾","大腿打火机烫伤水泡","山寨粉色洛丽塔","B杯聚拢深沟"],"body_profile":{"figure_summary":"158cm · 42kg · B杯娇小纤细洛丽塔","figure":"偏瘦娇小，靠加厚海绵内衣挤出深邃B罩杯白腻乳沟，细白腰肢，双腿套着破洞白色渔网袜","tattoo_piercing":"左大腿外侧“永远爱你豪哥”（刚拿打火机烫出三个红肿水泡，底下黑墨盖着旧纹身“伟哥”）、右锁骨纹着初恋“小军”；黑色掉漆蕾丝项圈","sex_exp":"谈过几任精神小伙次次被骗钱骗色，从未被真正的大男子压住过，一碰深处就哭腔求饶","fertility_state":"安全期 ｜ 恋爱脑上头，被干爽了甚至主动求哥哥把名字刻在心口内射灌满","dating_count":6,"partner_count":5,"pregnancy_history":"早年人工流产1次（男方跑路未出钱）","debt_status":"花呗与网贷共欠款1800元","sexual_history":{"basic":"常规性交、接吻、手交、后入、女上位、口交","advanced":"体外射精、射在胸部、洛丽塔制服诱惑、轻度打臀","extreme":"无","special":"台球厅VIP包房、出租屋内"}},"daily_life":{"work":"皇冠台球厅助教（底薪300+小费）","income":"约750元/月，花呗与小额网贷欠款1800元","routine":"住老汽车站旁步梯六楼合租屋，月租600三人分摊","availability":"周六夜里在夜巴黎门边等雨小，再商量回程。"},"meiki":{"name":"回潮蚌","grade":"名器","outer_shape":"粉嫩微张的蝴蝶蝶唇，花穴紧致潮润","inner_texture":"扇贝状层叠软肉，受激时疯狂收合","climax_reflex":"高潮时连续剧烈痉挛并失控潮吹喷水","tightness":86,"suction":88,"wetness":35,"dev_degree":15,"orgasm_count":0,"creampie_count":0,"cervix_trait":"软唇吸附宫口，宫口偏软偏浅，磨两下就自己下沉","perk_tags":["秒潮喷泉","宫口吮吸"]},"outfit":{"style_name":"山寨洛丽塔风","outer_wear":"拼多多粉色荷叶边低胸洛丽塔蓬蓬裙、破洞白色渔网袜","inner_secret":"加厚聚拢海绵内衣配白色蕾丝小内裤（脖戴黑色掉漆蕾丝项圈）","strip_stage":"低胸领口挤出深邃B杯白腻乳沟，裙摆下左腿露着刚烫出的三个红肿水泡"},"body_status":{"arousal":22,"shame":16,"sensitivity_tags":["大腿烫伤边缘嫩肉","后颈蕾丝项圈处","细白腰窝"],"fetish_xp":"在台球厅包房被掀起洛丽塔蓬蓬裙按桌后入、握着双马尾深喉口交","current_react":"粉色洛丽塔裙摆下的渔网袜沾了点夜雨潮气，一边数球厅零钱一边拿发亮的眼睛瞄你","posture":"坐在夜巴黎散台边把快浸湿的车钥匙和骰盅往桌心推"},"inner_voice":"（雨越下越大咯，桥北那头还封了路，正好这位哥哥过来了，待会儿看他往哪头走噻！）","archetype":"active_spirit_girl","womb":{"cycle_stage":"安全期","womb_temp":"37.2℃ 温热紧闭","semen_volume":0,"fill_rate":0,"conception_chance":6,"pregnancy_state":"未受孕","womb_react":"宫腔安稳，只是深处隐隐发空，被抱紧了才踏实"},"id":"girl_sichuan_lin_yaqi","present":true,"affinity":0},"girl_sichuan_zhou_yurou":{"name":"周雨柔","dialect":"sichuan","dialect_label":"川渝·泸州","interaction_style":"说话轻声细语／记工单分毫不差／一旦认准恩人便百依百顺","personality_contrast":"龙腾足疗里逆来顺受的9号苦命小棉袄，关上门被疼爱时泪眼汪汪、连脚趾都蜷缩着主动迎合","body_tags":["锁骨小骚货青黑刺青","竹竿纤瘦骨感","足道技师深V短裙","薄黑丝破洞脚尖"],"body_profile":{"figure_summary":"160cm · 40kg · A杯骨感柔弱","figure":"瘦得见骨，单薄娇小的A罩杯嫩乳（空荡未穿内衣），手腕锁骨骨节凸出，双腿套着超薄连裤黑丝","tattoo_piercing":"左锁骨下方胸口处刺有歪斜青黑色的“小骚货”三个字（前男友强迫）；手腕黑色塑料头绳","sex_exp":"曾受前男友虐待与客人揩油，身心遭遇践踏，但从未被温存怜爱过，只要被粗大贯穿就会失禁高潮","fertility_state":"经期刚过 ｜ 自卑到认定自己命贱如纸，随你怎么折腾内射都百依百顺","dating_count":3,"partner_count":18,"pregnancy_history":"早年药流人流各1次，身体宫寒虚弱","debt_status":"高危裸贷逾期3800元（今晚12点为生死线）","sexual_history":{"basic":"常规性交、口交吞精、手交、后入、女上位","advanced":"丝袜足交、平胸乳交、体外射精、颜射、轻度打臀","extreme":"曾被迫拍全裸举身份证裸照借条","special":"足疗包厢按摩床"}},"daily_life":{"work":"龙腾足疗二楼9号按摩技师","income":"底薪300元加提成，通常月入约1050元。","routine":"住足疗店三楼多人潮湿宿舍，床铺连帘子都没有","availability":"周六夜里在夜巴黎门边等雨小，再商量回程。"},"meiki":{"name":"绫纹","grade":"名器","outer_shape":"粉白窄小的一线缝隙，毛发稀疏细软","inner_texture":"斜织网状细密肉棱，紧致窄小刮擦感极强","climax_reflex":"高频微颤痉挛，失控绞死不放","tightness":92,"suction":82,"wetness":25,"dev_degree":10,"orgasm_count":0,"creampie_count":0,"cervix_trait":"浅宫易顶型，宫口敏感到一碰就缩，顶狠了会连着整个人一起抖","perk_tags":["冠沟死锁","夹腿催精"]},"outfit":{"style_name":"足道技师制服风","outer_wear":"深玫红深V包臀技师短裙（别着裂壳的9号工牌）、超薄黑色连裤丝袜（脚尖微磨破）","inner_secret":"领口内空荡未穿内衣，下身黑色薄棉细带丁字裤","strip_stage":"深V领口微敞，露出平坦雪白胸口与左锁骨下歪斜的「小骚货」青黑刺青"},"body_status":{"arousal":18,"shame":32,"sensitivity_tags":["左锁骨小骚货刺青","柔嫩足心","纤细脚踝"],"fetish_xp":"在足疗包厢按摩床上跪地温存口交、破洞黑丝足交侍奉","current_react":"换下工牌后依然缩着单薄肩膀，破洞黑丝小腿并拢避开棚子滴下的雨水","posture":"在夜巴黎散台边拿纸巾细心擦着电动车座"},"inner_voice":"（雨这么大，两辆电瓶车怕是挤不下六个人，听听瑶姐和这位哥哥怎么安排吧。）","archetype":"factory_shift_girl","womb":{"cycle_stage":"安全期","womb_temp":"37.0℃ 刚过经期，宫口还没合拢","semen_volume":0,"fill_rate":0,"conception_chance":4,"pregnancy_state":"未受孕","womb_react":"经期刚过，小腹还带着一点坠胀的余感，被按住会发酸"},"id":"girl_sichuan_zhou_yurou","present":true,"affinity":0},"girl_sichuan_chen_mengyao":{"name":"陈梦瑶","dialect":"sichuan","dialect_label":"川渝·宜宾","interaction_style":"熟脸先呛一句／嘴碎刀子嘴豆腐心／认定的人谁敢碰就护短到底","personality_contrast":"老街上雷厉风行、张口喊老登的港风飒爽御姐，私下被强势按在怀里时傲气秒碎、红着眼眶求饶","body_tags":["红棕大波浪卷发","野生浓眉大耳圈","复古宽大皮衣","坚挺饱满C罩杯"],"body_profile":{"figure_summary":"165cm · 49kg · C杯挺拔修长御姐","figure":"港风御姐骨相，一米六五黄金比例，紧身工装背心下勒出挺拔坚挺的C罩杯曲线，腰肢柔韧修长，双腿紧致笔直","tattoo_piercing":"全身无纹身，皮肤呈健康小麦色；大号黄铜金属耳圈","sex_exp":"仅与初恋牵手拥抱，从未发生过性关系，初夜身心完全留给崇拜的对门大哥","fertility_state":"⚠️ 易孕期 ｜ 嘴硬心软，一旦被捣透宫口娇啼瘫软，甚至会死缠着你要孩子","dating_count":1,"partner_count":0,"pregnancy_history":"无（初夜完好）","debt_status":"无负债","sexual_history":{"basic":"仅与初恋牵手拥抱，未发生过性交","advanced":"无","extreme":"无","special":"无"}},"daily_life":{"work":"县城潮牌买手店穿搭销售","income":"底薪800+提成，月入约1600元","routine":"住老棉纺厂家属院顶楼露台小公寓，月租600，厨房飘老姜红糖汤香","availability":"周六夜里在夜巴黎门边等雨小，再商量回程。"},"meiki":{"name":"双弧","grade":"良器","outer_shape":"紧闭如处子的一线窄缝，饱满温热","inner_texture":"内外双层紧窄肉环，层层阻滞箍紧","climax_reflex":"深入时两段式吞吐箍死，高潮时下腹狂跳痉挛","tightness":89,"suction":84,"wetness":20,"dev_degree":5,"orgasm_count":0,"creampie_count":0,"cervix_trait":"深渊吞吐型，宫口深而软，从没被碰开过","perk_tags":["冠沟死锁","宫口吮吸"]},"outfit":{"style_name":"街头美式复古风","outer_wear":"滴水的复古宽大棕色皮夹克、紧身灰工装打底背心、高腰直筒牛仔裤配厚底马丁靴","inner_secret":"黑色运动聚拢抹胸内衣配无痕纯棉平角裤","strip_stage":"皮衣袖口高高卷起，紧身灰背心被雨水潮气贴出坚挺饱满的C罩杯曲线"},"body_status":{"arousal":16,"shame":10,"sensitivity_tags":["戴大耳圈的耳垂","修长后颈","紧致大腿内侧"],"fetish_xp":"嘴硬吐槽时被强行按在墙角深吻堵嘴、双腿紧盘腰腹深度冲撞","current_react":"野生浓眉微挑，一边盘算绕行老城的路，一边拍拍身边空出的椅子招呼你入座","posture":"撑起店里的大伞招呼姐妹往里坐，拿杯底压住小票画路线"},"inner_voice":"（一桌子姐妹七嘴八舌讲不清路线，正好这哥过来了，今晚干脆让他拍板！）","archetype":"reformed_young_wife","womb":{"cycle_stage":"排卵易孕期","womb_temp":"37.3℃ 未开合，温热紧闭","semen_volume":0,"fill_rate":0,"conception_chance":46,"pregnancy_state":"未受孕","womb_react":"干干净净什么都没经历过，小腹一紧张就绷得平平的"},"id":"girl_sichuan_chen_mengyao","present":true,"affinity":0},"girl_sichuan_tang_shihan":{"name":"唐诗涵","dialect":"sichuan","dialect_label":"川渝·成都","interaction_style":"主动抛话头接梗／偏爱沉稳靠谱的哥哥／忙乱时先把错单核清","personality_contrast":"柜台前爱笑爱闹的快手粉发甜妹，私下里迷成熟大哥迷得不行、主动贴进怀里撒娇索吻","body_tags":["樱花粉双马尾公主切","纯天然大C酥胸","百褶超短裙","白色过膝堆堆袜"],"body_profile":{"figure_summary":"160cm · 47kg · C杯纯欲微肉极品甜妹","figure":"纯欲微肉极品身段，腰细胯宽，一对饱满挺拔的大C罩杯雪乳随着走动剧烈晃荡，大腿软白滑嫩，小腿裹着白色过膝袜","tattoo_piercing":"全身无纹身，皮肤粉白娇嫩；戴水润灰蓝美瞳、水光唇釉","sex_exp":"纯真处女（曾被幼稚前任连哄带骗但连接吻都嫌恶心，身心完完整整只愿献给成熟大叔）","fertility_state":"安全期 ｜ 仗着年轻与安全期直球求带走，被开发后恨不得把精液全留在肚子里炫耀","dating_count":1,"partner_count":0,"pregnancy_history":"无（纯真处女）","debt_status":"无负债","sexual_history":{"basic":"曾与前任牵手拥抱，未发生过性交，未口交","advanced":"无","extreme":"无","special":"无"}},"daily_life":{"work":"金街奶茶店兼职店员 / 快手舞蹈小网红","income":"时薪12元，月入约1200元，快手拥有3万粉丝","routine":"住步行街老商厦五楼单间，挂满粉色彩灯和库洛米玩偶","availability":"周六夜里在夜巴黎门边等雨小，再商量回程。"},"meiki":{"name":"春汛","grade":"良器","outer_shape":"粉嫩水润的饱满嫩鲍，阴蒂挺立多汁","inner_texture":"细密竖向肉褶与温软颗粒，汁水充沛至极","climax_reflex":"稍微抽插便汁水四溅噗嗤作响，高潮时滚烫喷潮","tightness":88,"suction":86,"wetness":45,"dev_degree":20,"orgasm_count":0,"creampie_count":0,"cervix_trait":"软唇吸附宫口，宫口饱满多汁，稍一顶就含吸","perk_tags":["温度滚烫","秒潮喷泉"]},"outfit":{"style_name":"纯欲甜妹女团风","outer_wear":"金街奶茶店棕色小围裙、紧身露脐浅粉小吊带、灰色百褶超短裙配白色过膝堆堆袜","inner_secret":"粉色草莓丝质聚拢内衣配同款低腰三角裤","strip_stage":"小围裙系在细腰后，粉色深U吊带把纯天然大C罩杯饱满雪乳挤得呼之欲出"},"body_status":{"arousal":24,"shame":10,"sensitivity_tags":["敏感耳垂","精致锁骨","大C罩杯饱满酥胸","白袜大腿根"],"fetish_xp":"穿着百褶裙与白袜在休息室单独跳舞诱惑、跨坐怀里抱着脖子求宠","current_react":"灰色百褶超短裙下的白袜沾了点水星子，正捏着袋底多出来的一串钥匙冲你眨眼","posture":"护着一路端来的奶茶袋坐进伞下，翻看群里的找钥匙消息"},"inner_voice":"（怪事咯，群里两个人都在找钥匙，袋子底下这串到底是哪个落下的嘛？正好让哥哥帮我瞅瞅！）","archetype":"active_spirit_girl","womb":{"cycle_stage":"安全期","womb_temp":"37.4℃ 湿热，宫口松软","semen_volume":0,"fill_rate":0,"conception_chance":7,"pregnancy_state":"未受孕","womb_react":"小腹里常年热乎乎的，一被撩就泛水，宫口跟着发软"},"id":"girl_sichuan_tang_shihan","present":true,"affinity":0},"girl_sichuan_su_zixuan":{"name":"苏梓萱","dialect":"sichuan","dialect_label":"川渝·自贡","interaction_style":"说话细声细气慢半拍／内向怯生守规矩／绝不自称“老子”","personality_contrast":"美发店里受尽委屈却干干净净的纯白山茶花，得到温柔庇护时会红着眼眶怯生生依偎在你怀里","body_tags":["全身零纹身纯净雪白","天然挺翘B杯美乳","美发店紧绷白衬衫","纯棉工装短裙短袜"],"body_profile":{"figure_summary":"157cm · 43kg · B杯纯净如白山茶","figure":"娇嫩无瑕的少女身材，未受半点风尘玷污的冷白凝脂，紧绷白衬衫下包裹着纯天然紧实娇小的B罩杯白兔（粉嫩如樱花细小乳晕），双腿光洁柔嫩无暇","tattoo_piercing":"全身无任何纹身、无耳洞，皮肤如初雪般干净无瑕","sex_exp":"100%绝对纯洁处女，初夜完好无损，仅与初恋牵过手轻碰过唇，从未口交手交或被抚摸过私处，花穴粉白紧闭不留分毫缝隙","fertility_state":"安全期 ｜ 生理期规律，子宫产道完全未经任何开发，初次破瓜需格外温柔怜惜","dating_count":1,"partner_count":0,"pregnancy_history":"无（100%纯洁真处女，处女膜完好）","debt_status":"父亲欠赌债8000元（逼她今晚交500元）","sexual_history":{"basic":"仅初恋时期牵手、拥抱、楼梯转角轻吻（从未性交、未口交、未手交、未被摸过私处）","advanced":"无","extreme":"无","special":"无"}},"daily_life":{"work":"金街时尚造型美发店洗头学徒（早辍学）","income":"底薪500+提成，月入约600元，全被好赌父亲搜刮走；赌鬼父亲欠赌债今晚逼交500元","routine":"住县化肥厂家属院不足八平米的阴暗漏风小偏房，书桌整齐码着几本旧课本","availability":"周六夜里在夜巴黎门边等雨小，再商量回程。"},"meiki":{"name":"一线月","grade":"极品名器","outer_shape":"粉嫩纯白的一线闭合玉穴，处女膜完好如初","inner_texture":"滚烫紧窄的幼嫩肉道，紧得一点缝都没有","climax_reflex":"初次破瓜落红后紧紧咬住冠沟，痉挛时软肉寸寸箍死","tightness":98,"suction":80,"wetness":15,"dev_degree":0,"orgasm_count":0,"creampie_count":0,"cervix_trait":"倒钩锁精型，宫口小而娇，第一次被顶开会疼得掉眼泪","perk_tags":["冠沟死锁","宫口吮吸"]},"outfit":{"style_name":"纯真学徒工装风","outer_wear":"金街美发店略紧绷的白衬衫制服、深色修身及膝半身裙、洗到褪色的白棉袜与帆布鞋","inner_secret":"纯白色细肩带棉质少女抹胸配浅蓝碎花纯棉小内裤","strip_stage":"衣着完整，偏小的白衬衫扣子被天然挺翘的B罩杯酥胸撑得绷紧"},"body_status":{"arousal":12,"shame":38,"sensitivity_tags":["小巧耳垂","纤细腰肢","未经触碰的初绽乳尖","大腿内侧嫩肉"],"fetish_xp":"关灯后在被窝里被温柔抱紧轻哄、循序渐进的怜惜抚慰","current_react":"浅亚麻色齐刘海下眼神干净怯生，听见宋思媛拦她才乖巧停下脚步，悄悄朝你投来依赖的目光","posture":"站在夜巴黎门边抱着送完货的空帆布袋准备避雨"},"inner_voice":"（雨下大了，要是淋湿了感冒明天洗头又要挨店长骂，还好有这位哥哥和姐姐们在一块儿。）","archetype":"factory_shift_girl","womb":{"cycle_stage":"安全期","womb_temp":"37.1℃ 完全未开","semen_volume":0,"fill_rate":0,"conception_chance":3,"pregnancy_state":"未受孕","womb_react":"子宫从未被开发过，小腹细软平坦，碰一下都会下意识缩起来"},"id":"girl_sichuan_su_zixuan","present":true,"affinity":0},"girl_sichuan_song_siyuan":{"name":"宋思媛","dialect":"sichuan","dialect_label":"川渝·成都","interaction_style":"慢热说话有分寸／厌恶油腻暴发户／熟了会用眼神与低语撩拨","personality_contrast":"清吧舞台上清冷优雅的黑旗袍驻唱女神，认准真正沉稳的男人后就缠得甩不开，媚眼如丝","body_tags":["及腰黑长直冷白皮","高开叉真丝露背旗袍","纯天然饱满D罩杯","迪奥真我幽香"],"body_profile":{"figure_summary":"167cm · 50kg · D杯冷艳长腿旗袍狐","figure":"冷白皮绝美黄金身段，黑色露背旗袍下一路深V开到腰窝以下，大片雪白滑腻蝴蝶骨，饱满挺翘的纯天然D罩杯酥胸（真空无内衣），高开叉露出笔直圆润的雪白长腿","tattoo_piercing":"全身无纹身，右侧蝴蝶骨线条生得周正；戴细钻手链、迪奥香水","sex_exp":"大学谈过一段仅限接吻的纯情恋爱，厌恶凡夫俗子从未有过性交，身心完完全全留待能彻底降服她的真龙大叔","fertility_state":"⚠️ 排卵危险期 ｜ 视俗物如草芥，唯独对你极尽承欢主动求灌满内射","dating_count":1,"partner_count":0,"pregnancy_history":"无（身心纯洁留待真龙）","debt_status":"父病遗留债务两万元（正在按月偿还）","sexual_history":{"basic":"仅大学纯情恋爱仅限接吻，未发生过性交，未口交","advanced":"无","extreme":"无","special":"无"}},"daily_life":{"work":"夜色爵士清吧首席调酒师兼驻唱歌手","income":"底薪1500+提成，月入约3500元","routine":"住江景高层单身公寓，黑胶唱机伴眠，真丝床品","availability":"周六夜里在夜巴黎门边等雨小，再商量回程。"},"meiki":{"name":"九曲回旋","grade":"名器","outer_shape":"白虎饱满肥美鼓包，冷白如羊脂玉","inner_texture":"层叠螺旋肉纹，由浅向深层层回旋吸附","climax_reflex":"深处自动呈螺旋吸附锁死，连续潮吹浪涌","tightness":90,"suction":92,"wetness":30,"dev_degree":10,"orgasm_count":0,"creampie_count":0,"cervix_trait":"倒钩锁精型，宫口藏在螺旋涡心最深处，顶开就咬住不放","perk_tags":["冠沟死锁","宫口吮吸"]},"outfit":{"style_name":"冷艳高定旗袍风","outer_wear":"高开叉黑色真丝露背旗袍、十厘米细带高跟鞋（刚摘下演出耳返）","inner_secret":"旗袍内上身完全真空未穿内衣，下身黑色极细真丝丁字裤","strip_stage":"背后深V一路开到腰窝展露大片雪白蝴蝶骨，高开叉随交叠双腿露出圆润雪白长腿"},"body_status":{"arousal":26,"shame":14,"sensitivity_tags":["雪白蝴蝶骨","纤长后颈","真丝丁字裤包裹处"],"fetish_xp":"微醺打烊后高撩真丝旗袍跨坐大腿耳语、在江景落地窗前从身后拥抱深合","current_react":"黑色高开叉真丝旗袍外搭了件薄披肩，冷白面容在霓虹雨夜里冲你笑了笑","posture":"从清吧带了两把伞站在夜巴黎门边，温声拦住要冒雨走的苏梓萱"},"inner_voice":"（苏妹妹年纪小又老实，这么大的雨哪能让她一个人走，看看这位哥哥今晚打算先送谁回去吧。）","archetype":"gangster_sister","womb":{"cycle_stage":"排卵易孕期","womb_temp":"37.4℃ 宫口微张，热而紧","semen_volume":0,"fill_rate":0,"conception_chance":49,"pregnancy_state":"未受孕","womb_react":"冷白的小腹此刻烫得厉害，深处一下一下往下沉"},"id":"girl_sichuan_song_siyuan","present":true,"affinity":0},"girl_zhongyuan_han_yutang":{"name":"韩予棠","dialect":"zhongyuan","dialect_label":"河南·开封","archetype":"active_spirit_girl","interaction_style":"一分钟三条微信／要东西时秒切甜腻普通话／妈妈一上门就炸毛死赖不走","personality_contrast":"河南话炸街的小太妹，一想要东西就变成软糯普通话的黏人哈基米，被妈妈逮住时当场蔫了","body_tags":["奶茶棕半丸子头","洗旧的宽松短T","白嫩细腰小翘臀","卡通猫保温杯"],"body_profile":{"figure_summary":"161cm · 44kg · C杯白嫩紧致少女胴体","figure":"白嫩紧致，C杯不算大但形状极好，腰细得一掐就软，屁股小而翘，腿直。","tattoo_piercing":"耳骨一枚小银钉；左手腕用马克笔自己画的小猫，洗了三次还没掉干净。","sex_exp":"在老家只跟同班男生到摸手为止，来金河后被人灌过两次酒都自己躲开了，跟{{user}}是第一次真正的经历，紧得厉害也学得快。","fertility_state":"安全期 ｜ 一给爆金币就主动夹腰求中出，事后才想起来问会不会怀"},"daily_life":{"work":"奶茶店、台球厅零散打工，最近赖着没去上班","income":"不稳定，靠{{user}}接济和偶尔的日结","routine":"住{{user}}住处附近，一天三趟往这边跑，微信消息秒回","availability":"周六晚上刚闹完一场，正窝在沙发里等奶茶"},"outfit":{"style_name":"赖家哈基米风","outer_wear":"洗旧的宽松短T恤配牛仔短裤，光着腿盘在沙发上","inner_secret":"浅粉色少女系软绵内衣与同色三角裤","strip_stage":"衣着完整，T恤下摆卷到腰上"},"body_status":{"arousal":18,"shame":12,"sensitivity_tags":["耳后","腰窝","大腿内侧"],"fetish_xp":"被叫“棠棠”就软，被给钱买东西会主动坐上来","current_react":"窝在沙发里刷手机，时不时抬眼瞄一下厨房方向","posture":"抱着靠枕蜷在沙发角"},"meiki":{"name":"玉扣","grade":"良器","outer_shape":"窄小粉润的紧致蜜穴，入口天生小巧紧实","inner_texture":"内壁遍布细密肉环，四壁软肉紧密贴合挤压","climax_reflex":"高潮时入口锁死般剧烈收缩，紧紧咬住不放","tightness":88,"suction":78,"wetness":22,"dev_degree":0,"orgasm_count":0,"creampie_count":0,"cervix_trait":"浅宫易顶型，宫口还没被真正顶开过，一碰就酸得直哼哼","perk_tags":["冠沟死锁","温度滚烫"]},"inner_voice":"（哥咋还不回俺消息哩……俺妈在厨房忙活，俺这会儿要是撒个娇，他会不会真给俺买那杯杨枝甘露？）","womb":{"cycle_stage":"安全期","womb_temp":"37.2℃ 温热紧闭","semen_volume":0,"fill_rate":0,"conception_chance":5,"pregnancy_state":"未受孕","womb_react":"小腹软软的，什么都还没经历过，被问起会不会怀才后知后觉地慌"},"id":"girl_zhongyuan_han_yutang","present":true,"affinity":0},"girl_zhongyuan_shen_xiulian":{"name":"沈秀莲","dialect":"zhongyuan","dialect_label":"河南·开封","archetype":"relapsed_mature_mom","interaction_style":"话不多但句句落地／先硬后软／被当成女人看待时会慌","personality_contrast":"灶台边一板一眼的严母，围裙一解、被夸一句“还是个女人”，手足无措得像小姑娘","body_tags":["盘发碎发贴颈","围裙勒出的E杯","丰腴蜜桃臀","眼角细纹"],"body_profile":{"figure_summary":"166cm · 54kg · E杯丰乳肥臀沙漏型","figure":"E杯丰乳肥臀的沙漏型身材，腰不算细但收得利落，屁股丰腴，腿型修长，皮肤是灶台边熏出来的暖白。","tattoo_piercing":"没有纹身；左手虎口有一道切菜留下的旧疤。","sex_exp":"早年生女，丈夫早逝，此后十几年没有过男人，久到她自己都忘了是什么感觉。","fertility_state":"非经期 ｜ 十几年没被人碰过，一碰就泛滥成灾"},"daily_life":{"work":"老家开过小饭馆，来金河后在亲戚店里帮厨","income":"一个月四千出头，攒着给女儿","routine":"住亲戚家，白天帮厨，晚上给女儿打电话，打不通就自己坐车过来看","availability":"周六晚上做了一桌菜，正端着最后一盘从厨房出来"},"outfit":{"style_name":"围裙持家风","outer_wear":"紧身针织衫配包臀半身裙，外面系着碎花围裙，胸前的带子被勒得深陷","inner_secret":"肉色无钢圈内衣与高腰三角裤","strip_stage":"衣着完整，围裙还没解"},"body_status":{"arousal":12,"shame":30,"sensitivity_tags":["耳后","颈侧","乳根","腰腹软肉"],"fetish_xp":"被夸“还是个女人”当场腿软，最吃被人当女人而不是当妈","current_react":"端着汤碗，视线在女儿和你之间来回","posture":"站在饭桌边，围裙带子勒进腰里"},"meiki":{"name":"鸣潮","grade":"极品名器","outer_shape":"外软内窄的蜜壶形态，入口绵软温润","inner_texture":"深处骤然收窄并布满密集波浪肉褶，动情时极易湿透","climax_reflex":"高潮时内部掀起连续数波强烈的波浪式痉挛绞紧","tightness":88,"suction":95,"wetness":18,"dev_degree":0,"orgasm_count":0,"creampie_count":0,"cervix_trait":"深渊吞吐型，宫口深而松软，十几年没被碰过，一顶就自己往下沉","perk_tags":["温度滚烫","宫口吮吸"]},"inner_voice":"（这后生有房有本事，对丫头也是真心……俺这些年一个人，咋就忽然站不住了哩。）","womb":{"cycle_stage":"安全期","womb_temp":"37.3℃ 久未被开，湿热而下沉","semen_volume":0,"fill_rate":0,"conception_chance":6,"pregnancy_state":"未受孕","womb_react":"十几年没被碰过的身子，小腹一热就止不住地发颤"},"id":"girl_zhongyuan_shen_xiulian","present":true,"affinity":0},"girl_suzhou_lu_man":{"name":"陆曼","dialect":"mandarin","dialect_label":"江苏·苏州（普通话）","interaction_style":"白天端庄娴静古筝师／夜晚微信虎狼之词聊骚狂／巴望着被粗大肉棒填满的性瘾痴女","personality_contrast":"讲台上穿旗袍挽低髻仙气飘飘的才女老师，深夜甩掉文胸在马桶上自己插到高潮抽搐、疯狂求深喉的性瘾人妻","body_tags":["金丝眼镜书卷气","94cm极品蜜桃臀","天生内陷充血乳头","无赘肉强韧腰腹"],"body_profile":{"figure_summary":"165cm · 51kg · C杯饱满蜜桃臀","figure":"极品腰臀比62cm/94cm，单日环太湖268公里虐出的高弹紧实翘臀与饱满修长玉腿，水滴C杯天然胸，腹部平坦且核心力量惊人","tattoo_piercing":"全身无纹身无耳洞，皮肤冷白细嫩，右耳后有一颗极小的暗色小痣","sex_exp":"男友异国常年空虚，私底下靠各种粗假鸡巴与跳蛋夜夜自慰，耐受度高却渴着活人肉棒与浓精浇灌的重度性瘾体质","fertility_state":"⚠️ 排卵日高危 ｜ 渴精渴得厉害，嘴上说着不敢怀孕，真被顶进子宫口会失控缠着不放求内射"},"daily_life":{"work":"金街雅韵琴行古筝全职教师","income":"月入约6500元，另有私教与考级提成","routine":"住西环教师公寓，常年公路车骑行与力量健身","availability":"周日凌晨01:52独处自慰中，正缠着你要求深夜上门"},"outfit":{"style_name":"独处真空性感风","outer_wear":"墨绿色深V细吊带真丝睡裙，底下完全真空未着寸缕，下摆堪堪遮住大腿根","inner_secret":"完全真空（脱下来的深灰色高腰提臀瑜伽裤堆在浴室脚踝处）","strip_stage":"睡裙单薄贴身，两颗硬邦邦的内陷乳头顶起明显凸点，下身完全真空"},"body_status":{"arousal":92,"shame":45,"sensitivity_tags":["内陷乳头","大腿内侧薄肉","耳后软肉","深处宫颈口"],"fetish_xp":"微信大尺度聊骚、深喉吞精、骑在男人身上全自动电臀榨精","current_react":"坐在马桶上双腿发抖余潮微颤，下体爱液顺着大腿内侧淌落，捧着手机呼吸粗重","posture":"跨坐在马桶上微弓着腰握着手机语音输入"},"inner_voice":"（天呐……我怎么能这么贱……可是听到他说刚打完飞机，我逼里又缩得发酸流口水了……好想看他的大鸡巴，好想真的跪在他两腿中间把整根肉棒吞进喉咙里……求他答应让我过去吧，我真的快受不了了！）","meiki":{"name":"太湖春潮·回旋锁玉蚌","grade":"极品名器","outer_shape":"白嫩饱满的熟润外唇，严丝合缝，毛发激光脱得极干净只留浅浅一层软绒，阴蒂敏感充血微挺","inner_texture":"入口窄箍咬合力强，中段高热湿烂布满斜织回旋肉棱，抽送时层层吸绞包裹，水声极重","climax_reflex":"高潮时整条肉道由深至浅层层暴烈痉挛绞紧，蜜汁失控喷射，盆底肌高频内缩抽搐","tightness":94,"suction":92,"wetness":98,"dev_degree":15,"orgasm_count":3,"creampie_count":0,"cervix_trait":"吸附含吮型，宫口娇嫩微垂，被粗长硬物顶到底部研磨便整条脊梁骨酥麻酸软","perk_tags":["马甲线核心绞杀","失控秒潮喷泉","贪婪宫口含吮"]},"archetype":"yoga_pants_milf","womb":{"cycle_stage":"排卵日高危","womb_temp":"37.6℃ 宫口饥渴微张","semen_volume":0,"fill_rate":0,"conception_chance":78,"pregnancy_state":"未受孕","womb_react":"宫腔深处因刚才假鸡巴的深顶酸胀发颤，渴望真正的滚烫浓精灌满封存"},"affinity":35,"hometown":"江苏·苏州","id":"girl_suzhou_lu_man","present":true}};
  const own=(obj,name)=>Object.hasOwn(obj||{},name);
  const clone=value=>structuredClone(value);
  const bounded=(value,max)=>Number.isSafeInteger(value)&&value>=0&&value<=max;
  const isId=id=>typeof id==='string'&&/^girl_[a-z0-9_]+$/.test(id);
  const playerFields=new Map(countyOpeningProfile.filter(([name])=>name!=='age').map(([name,,limit])=>[name,limit]));
  const fields={
    work:'daily_life.work',income:'daily_life.income',routine:'daily_life.routine',availability:'daily_life.availability',
    archetype:'archetype',
    dialect:'dialect',dialect_label:'dialect_label',hometown:'hometown',interactionStyle:'interaction_style',contrast:'personality_contrast',
    look:'body_tags',bodyTags:'body_tags',bodyMarks:'body_marks',voice:'inner_voice',
    figureSummary:'body_profile.figure_summary',figure:'body_profile.figure',tattoo:'body_profile.tattoo_piercing',
    pastExperience:'body_profile.sex_exp',experienceSummary:'body_profile.experience_summary',sensitivityProfile:'body_profile.sensitivity_profile',fertility:'body_profile.fertility_state',debt:'body_profile.debt_status',
    datingCount:'body_profile.dating_count',partnerCount:'body_profile.partner_count',pregnancyHistory:'body_profile.pregnancy_history',
    experienceBasic:'body_profile.sexual_history.basic',experienceAdvanced:'body_profile.sexual_history.advanced',
    experienceExtreme:'body_profile.sexual_history.extreme',experienceSpecial:'body_profile.sexual_history.special',
    phase:'physiology.cycle_phase',contraception:'physiology.contraception',pregnancyNote:'physiology.pregnancy_note',
    style:'outfit.style_name',wardrobe:'outfit.outer_wear',innerWear:'outfit.inner_secret',dressState:'outfit.strip_stage',
    arousal:'body_status.arousal',shame:'body_status.shame',sensitivity:'body_status.sensitivity_tags',
    preference:'body_status.fetish_xp',reaction:'body_status.current_react',posture:'body_status.posture',
    traitName:'meiki.name',traitGrade:'meiki.grade',tightness:'meiki.tightness',suction:'meiki.suction',wetness:'meiki.wetness',
    development:'meiki.dev_degree',peakCount:'meiki.orgasm_count',insideCount:'meiki.creampie_count',
    outerShape:'meiki.outer_shape',innerTexture:'meiki.inner_texture',reflex:'meiki.climax_reflex'
  };
  const numberLimits={datingCount:999,partnerCount:999,arousal:100,shame:100,tightness:100,suction:100,wetness:100,
    development:100,peakCount:9999,insideCount:9999};

  function readPerson(state,id) {
    const record=state.collection.roster[id];
    const girl=state.active_girls[id]||record?.snapshot||(record?.name?{...presets[id],...record,id}:presets[id]);
    if (!girl?.name) return null;
    const p={id,name:girl.name,affinity:girl.affinity??record?.affinity??0,
      archetype:girl.archetype||record?.archetype||'',
      archetypeLabel:countyArchetypeLabel(girl.archetype||record?.archetype||''),
      lastLocation:record?.last_location||'',rosterNote:record?.secret_note||''};
    for (const [field,path] of Object.entries(fields)) {
      const value=_.get(girl,path);
      if (value!==undefined) p[field]=field==='look'?String(Array.isArray(value)?value.join('、'):value):clone(value);
    }
    Object.assign(p, countyContactSpeech(id, state.active_girls[id] ?? record ?? girl, record));
    return p;
  }
  function project(raw) {
    const state=migrateCast(raw);
    const roster=state.collection.roster;
    const knownIds=Object.keys(roster).filter(isId);
    const presentIds=Object.keys(state.active_girls).filter(id=>isId(id)&&state.active_girls[id].present!==false);
    const people={};
    for (const id of new Set([...knownIds,...presentIds])) {
      const p=readPerson(state,id);
      if (p) people[id]=p;
    }
    const receipt=state.player.receipt;
    const account=countyAccountRows(state.player,state.scene.time_slot);
    return {
      scene:{...clone(state.scene),date:countySceneDate(state.scene)},people,knownIds:knownIds.filter(id=>own(people,id)),presentIds:presentIds.filter(id=>own(people,id)),
      friends:knownIds.filter(id=>own(people,id)&&roster[id].wechat_unlocked===true),
      affinity:Object.fromEntries(Object.values(people).map(p=>[p.id,p.affinity])),
      cash:state.player.cash,stamina:state.player.stamina,items:clone(state.player.items||[]),
      property:clone(state.player.assets||null),properties:clone(state.player.properties??{}),customPropertyOffers:clone(state.player.custom_property_offers??{}),profileLocks:clone(state.collection?.profile_locks??{}),returnProfile:Object.fromEntries(
        Object.entries(state.player.return_profile||{}).filter(([name])=>playerFields.has(name))),
      buyoutReceipts:countyBuyoutReceipts(state.player,state.scene.time_slot),
      ledger:account.filter(line=>line.kind!=='income').map(line=>({kind:line.kind,name:line.person_name||'账目',
        time:line.time||state.scene.time_slot,amount:line.amount})),
      incomeLedger:account.filter(line=>line.kind==='income').map(line=>({name:line.person_name||'收入',
        time:line.time||state.scene.time_slot,amount:line.amount})),
      groupPayments:clone(state.player.group_payments||[]),income:receipt?.earned||0,incomeReason:receipt?.reason||'',
      phoneGifts:clone(state.player.phone_gifts||[]),lifeJobs:clone(state.player.life_jobs||{}),
      moments:clone(state.collection.moments||[]),removedPresets:clone(state.collection.removed_presets||[]),turn:state.world_ledger?.turn??0,localEvent:state.event_queue?.next||''
    };
  }
  // 人物子结构修补：把 daily_life / outfit / body_profile / body_status / meiki / womb
  // 逐个过一遍各自的变量结构。缺字段的补默认值，类型错的改正，修不动就保持原样。
  function repairGirlShapes(girl) {
    if (!girl || typeof girl !== 'object' || Array.isArray(girl)) return girl;
    return {
      ...girl,
      daily_life: countySafeParse(DailyLifeSchema, girl.daily_life),
      outfit: countySafeParse(OutfitStateSchema, girl.outfit),
      body_profile: countySafeParse(BodyProfileSchema, girl.body_profile),
      body_status: countySafeParse(BodyStatusSchema, girl.body_status),
      meiki: countySafeParse(MeikiSchema, girl.meiki),
      womb: countySafeParse(WombSchema, girl.womb),
    };
  }
  function repairPlayerWallet(player, fallbackTime = '', turn = 0, backfill = []) {
    if (!player || typeof player !== 'object') return;
    const rawCash = Number(player.cash);
    player.cash = Number.isFinite(rawCash) ? Math.min(MAX_CASH, Math.max(0, Math.round(rawCash))) : 1280;
    const merged = [];
    const seen = new Set();
    const pushRow = row => {
      const clean = sanitizeCountyAccountRow(row, fallbackTime);
      if (!clean) return;
      const sig = `${clean.kind}|${clean.amount}|${clean.person_name}|${clean.time}`;
      if (seen.has(sig)) return;
      seen.add(sig);
      merged.push(clean);
    };
    const corrected=Object.values(player.properties||{}).filter(item=>item.reconciled_from);
    if (Array.isArray(backfill)) for (const row of backfill) {
      if (row?.kind==='expense' && corrected.some(item=>item.purchase_price===row.amount &&
          item.reconciled_from.label===row.person_name && item.reconciled_from.time===row.time)) continue;
      pushRow(row);
    }
    if (Array.isArray(player.account_history)) for (const row of player.account_history) pushRow(row);
    if (player.receipt && typeof player.receipt === 'object') {
      const spent = Number.isFinite(Number(player.receipt.spent)) ? Math.max(0, Math.round(Number(player.receipt.spent))) : 0;
      const earned = Number.isFinite(Number(player.receipt.earned)) ? Math.max(0, Math.round(Number(player.receipt.earned))) : 0;
      const rLines = Array.isArray(player.receipt.lines) ? player.receipt.lines : [];
      for (const line of rLines) pushRow({ ...line, time: line?.time || fallbackTime });
      const linesSum = rLines.reduce((s, l) => s + (Number.isFinite(Number(l?.amount)) ? Math.max(0, Math.round(Number(l.amount))) : 0), 0);
      if (spent > linesSum) {
        pushRow({
          kind: /签约|续费|续租/.test(player.receipt.reason || '') ? 'lease' : 'expense',
          amount: spent - linesSum,
          person_name: String(player.receipt.reason || '补录消费').slice(0, 80),
          time: fallbackTime,
        });
      }
      if (earned > 0 && !rLines.some(l => l?.kind === 'income' && Math.round(Number(l?.amount || 0)) === earned)) {
        pushRow({
          kind: 'income',
          amount: earned,
          person_name: String(player.receipt.reason || '补录入账').slice(0, 80),
          time: fallbackTime,
        });
      }
      if (spent === 0 && earned === 0) delete player.receipt;
      else player.receipt = {
        turn: Math.min(999999, Math.max(0, Math.floor(Number(turn) || 0))),
        spent,
        earned,
        reason: typeof player.receipt.reason === 'string' ? player.receipt.reason.slice(0, 120) : '',
        shown: true,
        lines: rLines.map(l => sanitizeCountyAccountRow(l, fallbackTime)).filter(Boolean).map(({ kind, amount, person_name }) => ({ kind, amount, person_name })),
      };
    }
    if (merged.length) player.account_history = merged.slice(-200);
    else if (Array.isArray(player.account_history)) player.account_history = [];
    if (Array.isArray(player.market_transactions)) {
      player.market_transactions = player.market_transactions.filter(row =>
        row && typeof row === 'object' && typeof row.id === 'string' && /^[a-z0-9_-]{1,32}$/.test(row.id) &&
        ['pay', 'earn'].includes(row.mode) && Number.isSafeInteger(row.amount) && row.amount >= 1 && row.amount <= 1000000 &&
        typeof row.label === 'string' && row.label.trim() && row.label.length <= 40
      ).slice(-200);
    }
  }
  // 整份存档修补：在场人物、通讯录快照与玩家钱包账本都过一遍，单个残缺字段不再连累其他操作。
  function repairCountyState(state) {
    if (!state || typeof state !== 'object') return state;
    if (state.player && typeof state.player === 'object' && Array.isArray(state.player.account_history)) {
      state.player.account_history = state.player.account_history
        .map(row => sanitizeCountyAccountRow(row, state.scene?.time_slot || ''))
        .filter(Boolean)
        .slice(-200);
    }
    const girls=state.active_girls;
    if (girls && typeof girls==='object' && !Array.isArray(girls)) {
      for (const [id,girl] of Object.entries(girls)) girls[id]=repairGirlShapes(girl);
    }
    const roster=state.collection&&typeof state.collection==='object'?state.collection.roster:null;
    if (roster && typeof roster==='object' && !Array.isArray(roster)) {
      for (const record of Object.values(roster)) {
        if (record && typeof record==='object' && record.snapshot) record.snapshot=repairGirlShapes(record.snapshot);
      }
    }
    return state;
  }
  function requirePerson(state,id) {
    if (!isId(id)) throw Error('人物编号不正确。');
    const record=state.collection.roster[id];
    const identity=record?.name?countySafeParse(ActiveGirlSchema,{...record,id}):null;
    const character=state.active_girls[id]||record?.snapshot||presets[id]||identity;
    if (!character) throw Error('这个人物没有可编辑的档案。');
    return repairGirlShapes(clone(character));
  }
  function savePerson(state,id,girl,present,friend,summary={}) {
    const roster=state.collection.roster, record=roster[id]||{};
    girl=repairGirlShapes(girl)||girl;
    girl.id=id;
    girl.present=present;
    if (present) state.active_girls[id]=girl;
    else delete state.active_girls[id];
    roster[id]={...record,name:girl.name,daily_life:clone(girl.daily_life),
      dialect:girl.dialect,dialect_label:girl.dialect_label,hometown:girl.hometown,dialect_override:girl.dialect_override,archetype:girl.archetype,interaction_style:girl.interaction_style,affinity:girl.affinity,
      body_summary:girl.body_profile?.figure_summary,meiki_name:girl.meiki?.name,meiki_grade:girl.meiki?.grade,
      dev_degree:girl.meiki?.dev_degree,orgasm_count:girl.meiki?.orgasm_count,creampie_count:girl.meiki?.creampie_count,
      wechat_unlocked:friend,last_location:summary.lastLocation??record.last_location??state.scene.location_name,
      secret_note:summary.rosterNote??record.secret_note??'',snapshot:clone(girl)};
    if (!Object.hasOwn(record,'snapshot')&&!record.name) state.collection.total_encountered=Math.min(999,(state.collection.total_encountered||0)+1);
    if (dialects.has(girl.dialect)) state.collection.unlocked_dialects={...state.collection.unlocked_dialects,[girl.dialect]:true};
  }
  function validateValue(field,value) {
    if (own(numberLimits,field)) return bounded(value,numberLimits[field]);
    if (field==='phase') return ['未告知','经期','非经期','已确认怀孕'].includes(value);
    if (field==='dialect') return dialects.has(value)||value==='none';
    if (field==='archetype') return typeof value==='string'&&value.length<=40;
    if (field==='hometown') return typeof value==='string'&&value.length<=40;
    if (['bodyTags','sensitivity','bodyMarks'].includes(field)) return Array.isArray(value)&&value.length<=(field==='bodyMarks'?2:40)&&value.every(tag=>typeof tag==='string'&&tag.length<=120);
    return typeof value==='string'&&value.length<=400;
  }
  function checkedList(value) {
    if (!Array.isArray(value)||value.length>50||value.some(id=>!isId(id))) throw Error('人物名单格式不正确。');
    return new Set(value);
  }
  function forgetPersonArchive(state,id) {
    if (!own(state.collection.roster,id)) return;
    delete state.collection.roster[id];
    state.collection.total_encountered=Math.max(0,(state.collection.total_encountered||0)-1);
  }
  function deletePersonProfile(state,action) {
    const {id}=action;
    if (!isId(id)||(!own(state.collection.roster,id)&&!own(state.active_girls,id)&&!own(presetPeople,id))) {
      throw Error('当前存档没有这份人物档案。');
    }
    if (state.player.phone_gifts?.some(gift=>gift.personId===id&&gift.status==='pending')) {
      throw Error('这位人物还有待处理的红包或转账，请先处理这笔款项。');
    }
    forgetPersonArchive(state,id);
    delete state.active_girls[id];
    if (state.active_girl?.id===id) delete state.active_girl;
    if (state.collection.profile_locks) delete state.collection.profile_locks[id];
    if (Array.isArray(state.player?.assets?.occupants)) {
      state.player.assets.occupants=state.player.assets.occupants.filter(occ=>occ!==id);
    }
    if (state.player?.properties && typeof state.player.properties==='object') {
      for (const prop of Object.values(state.player.properties)) {
        if (Array.isArray(prop?.occupants)) prop.occupants=prop.occupants.filter(occ=>occ!==id);
      }
    }
    if (own(presetPeople,id)) {
      const removed=Array.isArray(state.collection.removed_presets)?state.collection.removed_presets:[];
      if (!removed.includes(id)) state.collection.removed_presets=[...removed,id];
    }
  }
  function restoreRemovedPreset(state,action) {
    const {id}=action;
    if (!isId(id)||!own(presetPeople,id)) throw Error('没有找到对应的预设人物。');
    if (Array.isArray(state.collection.removed_presets)) {
      const next=state.collection.removed_presets.filter(item=>item!==id);
      if (next.length) state.collection.removed_presets=next;
      else delete state.collection.removed_presets;
    }
  }
  function editCharacters(state,patch) {
    const roster=state.collection.roster,active=state.active_girls;
    const present=patch.presentIds?checkedList(patch.presentIds):new Set(Object.keys(active).filter(id=>active[id].present!==false));
    const friends=patch.friends?checkedList(patch.friends):new Set(Object.keys(roster).filter(id=>roster[id]?.wechat_unlocked));
    const candidates=new Set([...present,...friends,...Object.keys(active).filter(id=>active[id].present!==false),...Object.keys(roster).filter(id=>roster[id]?.wechat_unlocked),
      ...Object.keys(patch.personEdits||{}),...Object.keys(patch.affinity||{}),...checkedList(patch.learned||[])]);
    for (const id of candidates) {
      const overrides=patch.personEdits?.[id]||{},record=roster[id];
      const need=Object.keys(overrides).length||own(patch.affinity,id)||present.has(id)!==(active[id]?.present!==false&&own(active,id))||
        friends.has(id)!==(record?.wechat_unlocked===true)||(!record&&patch.learned?.includes(id));
      if (!need) continue;
      const girl=requirePerson(state,id),summary={};
      for (const [field,value] of Object.entries(overrides)) {
        if (!own(fields,field)&&!['lastLocation','rosterNote','styleKey'].includes(field)) throw Error('这个人物字段不支持回写。');
        if (value===null&&['bodyMarks','contraception','pregnancyNote'].includes(field)) {
          _.unset(girl,fields[field]);
          continue;
        }
        if (!validateValue(field,value)) throw Error('人物字段范围有误。');
        if (field==='styleKey') continue;
        if (field==='lastLocation'||field==='rosterNote') {summary[field]=value;continue;}
        if (field==='look') {
          if (!own(overrides,'bodyTags')) girl.body_tags=value.split(/[、，,\n]/).map(tag=>tag.trim()).filter(Boolean).slice(0,40);
        } else if (field==='archetype') {
          const clean=String(value||'').trim().slice(0,40);
          girl.archetype=countyArchetypeOfName(clean)||clean;
        } else _.set(girl,fields[field],clone(value));
      }
      if (own(overrides,'dialect')) {
        const previous=active[id]||record?.snapshot||record||presets[id];
        if (!own(overrides,'hometown') && girl.hometown===undefined && previous?.dialect_label &&
            previous.dialect!=='mandarin') girl.hometown=previous.dialect_label.slice(0,40);
        if (dialects.has(girl.dialect)) {
          girl.dialect_override=girl.dialect;
          if (!own(overrides,'dialect_label') || girl.dialect==='mandarin') girl.dialect_label=countySpeechLabels[girl.dialect];
        } else {
          delete girl.dialect_override;
        }
      }
      if (girl.dialect==='mandarin') girl.dialect_label=countySpeechLabels.mandarin;
      if (own(patch.affinity,id)) {
        if (!bounded(patch.affinity[id],100)) throw Error('好感度需要在 0 到 100 之间。');
        girl.affinity=patch.affinity[id];
      }
      savePerson(state,id,girl,present.has(id),friends.has(id),summary);
    }
    for (const id of checkedList(patch.forgotten||[])) {
      if (present.has(id)||friends.has(id)) throw Error('请先移出在场与微信好友名单。');
      forgetPersonArchive(state,id);
    }
    state.scene.encounter_lock=present.size>0;
  }
  function editState(state,patch) {
    for (const [field,max] of [['cash',999999999999],['stamina',100]]) {
      if (!own(patch,field)) continue;
      // 小手机的数字框会把金额当成字符串或带小数传回来，先规整成整数再判断范围。
      const raw=patch[field];
      const numeric=typeof raw==='string'&&raw.trim()?Number(raw):raw;
      const value=typeof numeric==='number'&&Number.isFinite(numeric)?Math.round(numeric):numeric;
      if (!bounded(value,max)) throw Error('玩家数值超出范围。');
      state.player[field]=value;
    }
    if (own(patch,'items')) {
      if (!Array.isArray(patch.items)||patch.items.length>50||patch.items.some(item=>typeof item!=='string'||item.length>1600)) throw Error('道具格式有误。');
      state.player.items=clone(patch.items);
    }
    if (own(patch,'returnProfile')) {
      if (Object.entries(patch.returnProfile).some(([name,text])=>!playerFields.has(name)||typeof text!=='string'||text.length>playerFields.get(name))) throw Error('玩家档案字段格式有误。');
      const untouched=Object.entries(state.player.return_profile||{}).filter(([name])=>!playerFields.has(name));
      state.player.return_profile={...Object.fromEntries(untouched),...patch.returnProfile};
    }
    if (own(patch,'property')) {
      const p=patch.property;
      if (!p) delete state.player.assets;
      else {
        if (!own(assetTypes,p.type)||!assetTypes[p.type].max||state.player.properties?.[p.type]||
          typeof p.property!=='string'||p.property.length>80||!bounded(p.monthly_cost,maxCountyMonthlyRent)||
          !bounded(p.due_day??1,999999)||p.due_day===0||
          (p.occupants&&checkedList(p.occupants).size>3)) throw Error('租约字段格式有误。');
        state.player.assets=clone(p);
      }
    }
    if (patch.scenePatch) {
      const s=patch.scenePatch,place=countyRegisteredPlace(s.location_id);
      if (!place||!bounded(s.day,999999)||s.day===0||!/^周[一二三四五六日] (?:[01]\d|2[0-3]):[0-5]\d$/.test(s.time_slot)||
        typeof s.spot!=='string'||s.spot.length>80||typeof s.vibe_note!=='string'||s.vibe_note.length>180) throw Error('场景字段格式有误。');
      if (!Number.isInteger(s.day)) throw Error('剧情天数必须是整数。');
      const clock=countySetClock(state.scene,{date:s.date,day:s.day,time:s.time_slot.slice(-5)});
      Object.assign(state.scene,{location_id:place.id,location_name:place.name,zone_id:place.zone,...clock,
        spot:s.spot,vibe_note:s.vibe_note});
    }
    if (patch.receiptLine) {
      const latest=state.player.receipt, chosen=patch.receiptLine, line=latest?.lines?.at(-1);
      if (!line||['property','lease'].includes(line.kind)||!bounded(chosen.amount,999999999999)) throw Error('最近一笔账单不可更正。');
      const before=line.amount;
      latest.spent=latest.spent-before+chosen.amount;
      line.amount=chosen.amount;
      const historyLine=state.player.account_history?.findLast(entry=>entry.kind!=='income');
      if (historyLine && historyLine.kind===line.kind && historyLine.person_name===line.person_name && historyLine.amount===before) {
        historyLine.amount=chosen.amount;
      }
    }
    if (patch.personEdits||patch.affinity||patch.presentIds||patch.friends||patch.learned||patch.forgotten) editCharacters(state,patch);
  }
  function pay(state,before,action) {
    const {id,kind,amount,requestId}=action;
    if (!isId(id)||!['gift','shared','support'].includes(kind)||!bounded(amount,999999999999)||amount===0||
      typeof requestId!=='string'||!/^[a-z0-9_-]{1,32}$/.test(requestId)) throw Error('支付信息有误。');
    const girl=requirePerson(state,id);
    if (!state.active_girls[id] || state.active_girls[id].present===false) throw Error('需要人物在场，原卡才受理付款。');
    const charge={id:requestId,kind,person:id,amount};
    const request=countyTurnRequest({charges:[charge]});
    countyEconomy(state,before,request,state.world_ledger?.turn??0,null);
    const receipt=state.player.receipt;
    if (receipt?.spent!==amount||!receipt.lines?.length) throw Error(receipt?.reason||'原卡没有通过这笔账。');
    if (kind==='gift') girl.affinity=Math.min(100,(girl.affinity||0)+1);
    if (kind==='support'&&Number(action.debtDue)>0&&amount>=Number(action.debtDue)) {
      girl.body_profile={...girl.body_profile,debt_status:'已帮付 '+amount+' 元'};
    }
    savePerson(state,id,girl,true,state.collection.roster[id]?.wechat_unlocked===true);
  }
const countyArchiveFormat = 'jinhe-character';
const countyArchiveDialect = ['dongbei','zhongyuan','beijing','sichuan','cantonese','guangxi','mandarin','none'];
const countyArchiveFields = {
  daily_life: ['work','income','routine','availability'],
  body_profile: ['figure_summary','figure','tattoo_piercing','sex_exp','experience_summary','sensitivity_profile',
    'dating_count','partner_count','pregnancy_history','sexual_history'],
  outfit: ['style_name','outer_wear','inner_secret'],
  body_status: ['sensitivity_tags','fetish_xp'],
  meiki: ['name','grade','outer_shape','inner_texture','cervix_trait','perk_tags','climax_reflex','tightness','suction'],
};

function countyArchiveRecord(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function countyArchivePick(source, keys) {
  if (!countyArchiveRecord(source)) return {};
  const result = {};
  for (const key of keys) {
    if (!Object.hasOwn(source, key)) continue;
    const value = source[key];
    if (typeof value === 'string' && value.trim()) result[key] = value.slice(0, 1200);
    else if (['dating_count','partner_count','tightness','suction'].includes(key) &&
        Number.isSafeInteger(value) && value >= 0 && value <= (key.endsWith('_count') ? 999 : 100)) result[key] = value;
    else if (['body_tags','body_marks','sensitivity_tags','perk_tags'].includes(key) && Array.isArray(value)) {
      result[key] = value.filter(item => typeof item === 'string' && item.trim()).slice(0, 40).map(item => item.slice(0, 120));
    } else if (key === 'sexual_history') {
      result[key] = countyArchivePick(value, ['basic','advanced','extreme','special']);
    }
  }
  return result;
}

function countyCharacterArchive(id, source) {
  const name = typeof source?.name === 'string' ? source.name.trim() : '';
  if (typeof id !== 'string' || !/^girl_[a-z0-9_]{1,100}$/.test(id) || !name || name.length > 60 ||
      /[\r\n<>{}]/.test(name) || !countyArchiveDialect.includes(source.dialect)) {
    throw Error('人物编号、姓名或方言格式有误。');
  }
  const profile = countyArchivePick(source, ['dialect_label','hometown','archetype','interaction_style',
    'personality_contrast','body_tags','body_marks']);
  profile.name = name;
  profile.dialect = source.dialect;
  if (source.dialect_override === source.dialect) profile.dialect_override = source.dialect;
  for (const [group, keys] of Object.entries(countyArchiveFields)) {
    const selected = countyArchivePick(source[group], keys);
    if (Object.keys(selected).length) profile[group] = selected;
  }
  return { format: countyArchiveFormat, version: 1, id, profile };
}

function parseCountyCharacterArchive(value) {
  if (value?.format !== countyArchiveFormat || value.version !== 1 || !countyArchiveRecord(value.profile)) {
    throw Error('请选择金河人物档案 JSON（版本 1）。');
  }
  return countyCharacterArchive(value.id, value.profile);
}

  function restoreCountyPerson(state, action) {
    const {id: savedId, profile} = parseCountyCharacterArchive(action.archive);
    const nameKey = countyNameKey(profile.name);
    if (!nameKey) throw Error('这份档案没有可用的姓名。');
    const roster = state.collection.roster;
    const active = state.active_girls;
    const used = new Set([...Object.keys(roster), ...Object.keys(active), ...Object.keys(presetPeople)]);
    if ([...Object.values(roster), ...Object.values(active)].some(person => countyNameKey(person?.name) === nameKey)) {
      throw Error('当前聊天已有人叫「' + profile.name + '」，原档案没有改动。');
    }
    const canonicalId = Object.keys(presetPeople).find(id => countyNameKey(presetPeople[id].name) === nameKey);
    let id = canonicalId ?? savedId;
    if (own(roster,id) || own(active,id) || (!canonicalId && own(presetPeople,id))) {
      if (canonicalId) throw Error('当前聊天已经使用了这个固定人物编号。');
      let suffix = 1;
      do { id = 'girl_' + profile.dialect + '_archive' + suffix++; } while (used.has(id));
    }
    const present = action.present === true;
    const person = ActiveGirlSchema.parse(withPresetIdentity(id, {...profile, id, present, affinity:20}));
    savePerson(state, id, person, present, false);
    if (present) state.scene.encounter_lock = true;
  }

  // 自建人物：小手机填表后按变量结构建档，直接进通讯录与在场名单。
  function createPerson(state,action) {
    const input=action&&typeof action.person==='object'&&action.person?action.person:{};
    const name=String(input.name||'').replace(/\s+/g,'').slice(0,4);
    if (!/^[\u4e00-\u9fa5]{2,4}$/.test(name)) throw Error('姓名要写 2-4 个汉字。');
    const roster=state.collection.roster||{},active=state.active_girls||{};
    const clash=[...Object.values(roster),...Object.values(active)].some(person=>person&&person.name===name);
    if (clash) throw Error('档案里已经有叫「'+name+'」的人了。');
    const dialect=dialects.has(input.dialect)?input.dialect:'mandarin';
    // 口音标签没填就按方言给一个，免得档案里显示成「待偶遇触发」。
    const dialectLabel=String(input.dialect_label||'').trim().slice(0,24)||countySpeechLabels[dialect];
    const used=new Set([...Object.keys(roster),...Object.keys(active)]);
    let index=1;
    while (used.has('girl_'+dialect+'_custom'+index)) index+=1;
    const id='girl_'+dialect+'_custom'+index;
    const present=action.present!==false;
    const friend=action.friend!==false;
    // 没填的字段交给变量结构补默认值，填了的按原文保留。
    let girl;
    try {
      girl=ActiveGirlSchema.parse({
        ...input,
        id,
        name,
        dialect,
        dialect_label:dialectLabel,
        ...(dialects.has(dialect)?{dialect_override:dialect}:{}),
        hometown:String(input.hometown||'').trim().slice(0,40),
        present,
        affinity:input.affinity!==''&&input.affinity!=null&&Number.isFinite(Number(input.affinity))?Number(input.affinity):20,
      });
    } catch (error) {
      throw Error('这份档案写不进变量结构：'+String(error&&error.message||error).slice(0,120));
    }
    savePerson(state,id,girl,present,friend);
    if (present) state.scene.encounter_lock=true;
    return id;
  }
  function addMoment(state,action) {
    const id=action.id;
    const girl=requirePerson(state,id);
    const before=state.collection.moments||[];
    const request=countyTurnRequest({moment:{girl_id:id,private_only:action.private===true,
      text:String(action.text||'').slice(0,100),photo:String(action.photo||'').slice(0,100)}});
    countyMoments(state,request,state.world_ledger?.turn??0);
    const newest=state.collection.moments?.at(-1);
    if (newest&&!before.some(item=>item.id===newest.id&&item.text===newest.text&&item.photo===newest.photo)) {
      newest.id=String(action.momentId||'').slice(0,80);
      newest.name=girl.name;
      if (!newest.private_only) {
        const canComment=personId=>isId(personId)&&(own(state.collection.roster,personId)||own(state.active_girls,personId));
        const seen=new Set([id]);
        newest.thread=(Array.isArray(action.thread)?action.thread:[]).slice(0,3).flatMap(entry=>{
          const text=String(entry?.text||'').trim().slice(0,120);
          if (!text||!canComment(entry?.from)||(entry.from===id&&!entry.to)||
              (entry.to&&(!seen.has(entry.to)||entry.to===entry.from))) return [];
          seen.add(entry.from);
          return [{from:entry.from,text,...(entry.to?{to:entry.to}:{})}];
        });
        newest.liked_by=[...new Set(Array.isArray(action.likedBy)?action.likedBy:[])].filter(personId=>personId!==id&&canComment(personId)).slice(0,3);
      }
    } else throw Error('这条动态和现有内容相同，请换一条再试。');
  }
  function marketWallet(state,before,action) {
    const {requestId:id,mode,amount,label}=action;
    if (typeof id!=='string'||!/^[a-z0-9_-]{1,32}$/.test(id)||!['pay','earn'].includes(mode)||
        !Number.isSafeInteger(amount)||amount<1||amount>1000000||
        typeof label!=='string'||!label.trim()||label.length>40) throw Error('钱包项目或金额无效。');
    if (!Number.isSafeInteger(before.player?.cash) || before.player.cash < 0 || before.player.cash > MAX_CASH)
      throw Error('当前余额无效，请先核对存档。');
    const records=Array.isArray(before.player.market_transactions) ? before.player.market_transactions : [];
    const match=records.find(row=>row?.id===id);
    if (match) {
      if (match.mode!==mode||match.amount!==amount||match.label!==label) throw Error('该编号已用于另一笔交易。');
      return;
    }
    const earn=mode==='earn';
    const cash=before.player.cash+(earn?amount:-amount);
    if (cash<0||cash>MAX_CASH) throw Error('该笔交易会使余额超出范围。');
    const entry={kind:earn?'income':'expense',amount,person_name:label};
    state.player.cash=cash;
    state.player.account_history=[...countyAccountRows(before.player,before.scene.time_slot),
      {...entry,time:state.scene.time_slot}].slice(-200);
    const receiptTurn=state.world_ledger?.turn??0;
    const prior=before.player.receipt;
    // 同一轮里还没显示的小票继续累加，避免第二笔商城交易把第一笔挤掉。
    if (prior&&prior.shown===false&&prior.turn===receiptTurn) {
      state.player.receipt={...clone(prior),
        spent:(prior.spent||0)+(earn?0:amount),earned:(prior.earned||0)+(earn?amount:0),
        reason:[prior.reason,label].filter(Boolean).join('；').slice(-120),
        lines:earn?[...(prior.lines||[])]:[...(prior.lines||[]),entry]};
    } else {
      state.player.receipt={turn:receiptTurn,spent:earn?0:amount,earned:earn?amount:0,
        reason:label,shown:false,lines:earn?[]:[entry]};
    }
    const turn=Math.min(999999,Math.max(0,Math.floor(Number(receiptTurn)||0)));
    state.player.market_transactions=[...records,{id,mode,amount,label,turn}];
  }
  function phoneGift(state,before,action) {
    const {requestId,id,amount,kind,decision}=action;
    if (typeof requestId!=='string'||!/^[a-z0-9_-]{1,32}$/.test(requestId)) throw Error('红包编号有误。');
    const list=state.player.phone_gifts||=[];
    const record=list.find(item=>item.id===requestId);
    if (action.type==='gift-create') {
      if (record) {
        if (record.personId!==id||record.amount!==amount||record.kind!==kind) throw Error('这个编号已用于另一笔红包。');
        return;
      }
      if (!isId(id)||state.collection.roster[id]?.wechat_unlocked!==true||
          !['gift','transfer'].includes(kind)||!bounded(amount,999999999999)||amount<1||amount>before.player.cash) {
        throw Error('请核对微信好友、金额和当前余额。');
      }
      list.push({id:requestId,personId:id,amount,kind,status:'pending',at:Date.now()});
      return;
    }
    if (!record||!['accepted','returned'].includes(decision)) throw Error('当前楼层没有这笔待处理款项。');
    if (record.status!=='pending') {
      if (record.status!==decision) throw Error('这笔款项已处理。');
      return;
    }
    if (decision==='accepted') {
      if (state.collection.roster[record.personId]?.wechat_unlocked!==true) throw Error('这位收款人已不在好友名单。');
      const girl=requirePerson(state,record.personId);
      countyEconomy(state,before,{charges:[{kind:'gift',person:record.personId,amount:record.amount,id:requestId}]},
        state.world_ledger?.turn??0,null,[[record.personId,girl]]);
      if (state.player.receipt?.spent!==record.amount) throw Error(state.player.receipt?.reason||'当前未扣款。');
      girl.affinity=Math.min(100,(girl.affinity||0)+1);
      savePerson(state,record.personId,girl,state.active_girls[record.personId]?.present===true,true);
    }
    record.status=decision;
  }
  function phoneJob(state,before,action) {
    const job=countyLifeJobs.find(entry=>entry.id===action.id);
    if (!job) throw Error('没有找到这个委托。');
    const record=countyJobStatus(before.player,job.id);
    if (record?.completedTurn!==undefined) return;
    const turn=state.world_ledger?.turn||0;
    if (action.type==='job-accept') {
      if (record) return;
      if (Object.values(before.player.life_jobs||{}).some(entry=>entry.completedTurn===undefined)) {
        throw Error('手头还有进行中的委托，做完再接新的。');
      }
      if (!Number.isInteger(action.floor)||action.floor<0) throw Error('无法确认当前楼层。');
      (state.player.life_jobs||={})[job.id]={acceptedTurn:turn,acceptedFloor:action.floor};
      return;
    }
    if (!record) throw Error('当前没有接过这个委托。');
    if (record.acceptedFloor!==undefined&&!(action.floor>record.acceptedFloor)) throw Error('请先在正文里推进委托，再确认完工。');
    if ((job.endId||job.placeId)!==state.scene.location_id) throw Error('请先到委托的交接地点。');
    if ((before.player.stamina??100)<(job.stamina||0)) throw Error('体力不足，这笔委托还未结算。');
    countyEconomy(state,before,{earning:countyJobEarning(job)},turn,null);
    if (state.player.receipt?.earned!==job.pay) throw Error(state.player.receipt?.reason||'报酬尚未入账。');
    countyCompleteJob(state,before,job,turn);
  }
  function payGroup(state, before, { groupId, ids, amount, requestId }) {
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length || ids.length < 2 || ids.length > 6 ||
        !bounded(amount,999999999999) || amount < ids.length || typeof requestId !== 'string' ||
        !/^[a-z0-9_-]{1,28}$/.test(requestId) || typeof groupId !== 'string' || !/^group_[a-z0-9_-]{1,64}$/i.test(groupId)) {
      throw Error('请给每位群成员至少分 1 元。');
    }
    const payments = state.player.group_payments ?? [];
    const committed = payments.find(item => item.id === requestId);
    if (committed) {
      if (committed.groupId !== groupId || committed.amount !== amount) throw Error('这个红包编号已有另一笔付款。');
      return;
    }
    const recipients = ids.map(id => {
      if (!isId(id) || state.collection.roster[id]?.wechat_unlocked !== true) throw Error('群成员有未加微信的联系人。');
      return [id, requirePerson(state, id)];
    });
    const share = Math.floor(amount / ids.length);
    const extra = amount % ids.length;
    const charges = ids.map((person, index) => ({ id: requestId + '_' + index, kind: 'gift', person,
      amount: share + (index < extra ? 1 : 0) }));
    countyEconomy(state, before, { charges }, state.world_ledger?.turn ?? 0, null, recipients);
    const receipt = state.player.receipt;
    if (receipt?.spent !== amount || receipt.lines?.length !== ids.length) throw Error(receipt?.reason || '群红包未扣款。');
    for (const [id, girl] of recipients) {
      girl.affinity = Math.min(100, (girl.affinity || 0) + 1);
      savePerson(state, id, girl, state.active_girls[id]?.present === true, true);
    }
    state.player.group_payments = [...payments, { id: requestId, groupId, amount, at: Date.now() }];
  }
  function useRawDelta(target,before,after) {
    if (!before||!after||typeof before!=='object'||typeof after!=='object'||Array.isArray(before)||Array.isArray(after)) return clone(after);
    const next={...target};
    for (const key of new Set([...Object.keys(before),...Object.keys(after)])) {
      if (['__proto__','constructor','prototype'].includes(key)) throw Error('JSON 含有保留字段。');
      if (_.isEqual(before[key],after[key])) continue;
      if (own(after,key)) next[key]=useRawDelta(next[key],before[key],after[key]);
      else delete next[key];
    }
    return next;
  }
  function replaceRaw(raw,before) {
    if (!raw||raw.scene?.county_name!=='金河县'||!raw.player||!raw.collection?.roster||!raw.active_girls) throw Error('需要完整的金河 stat_data JSON。');
    const next=migrateCast(clone(raw)),roster=next.collection.roster;
    for (const id of new Set([...Object.keys(next.active_girls),...Object.keys(roster)])) {
      if (!isId(id)) continue;
      const active=next.active_girls[id],entry=roster[id];
      const oldActive=before.active_girls[id],oldEntry=before.collection.roster[id];
      const prior=active||entry?.snapshot||oldActive||oldEntry?.snapshot;
      if (!prior||(!active&&!entry?.snapshot)) continue;
      if (_.isEqual(active,oldActive)&&_.isEqual(entry,oldEntry)) continue;
      let girl=clone(prior);
      if (entry?.snapshot&&!_.isEqual(oldEntry?.snapshot,entry.snapshot)) {
        girl=useRawDelta(girl,oldEntry?.snapshot||{},entry.snapshot);
      }
      for (const field of ['name','dialect','dialect_label','hometown','dialect_override','daily_life','interaction_style','affinity']) {
        if (own(entry,field)&&!_.isEqual(oldEntry?.[field],entry[field])) girl[field]=clone(entry[field]);
      }
      if (active&&!_.isEqual(oldActive,active)) girl=useRawDelta(girl,oldActive||{},active);
      girl=withPresetIdentity(id,girl);
      savePerson(next,id,girl,Boolean(active&&active.present!==false),entry?.wechat_unlocked===true);
    }
    const checked=Schema.safeParse(next);
    if (!checked.success) {
      const issue=checked.error.issues[0];
      throw Error('字段格式有误 · '+issue.path.join('.'));
    }
    return checked.data;
  }
  function apply(raw,action) {
    if (raw.scene?.county_name!=='金河县') throw Error('这不是金河县的存档。');
    if (action.type==='set-time') {
      const clock=countySetClock(raw.scene,action);
      const state=clone(raw);
      Object.assign(state.scene,clock);
      return validateWrite(state);
    }
    const before=migrateCast(clone(raw));
    if (action.type==='replace') return replaceRaw(action.raw,before);
    const state=migrateCast(clone(raw));
    if (action.type==='register-property') {
      const {assetType:id, name, price, business} = action;
      if (typeof id !== 'string' || !/^custom_[a-z0-9-]{1,64}$/.test(id) ||
          typeof name !== 'string' || !name.trim() || name !== name.trim() || name.length > 16 ||
          !Number.isSafeInteger(price) || price < 1 || price > 999999999999 || typeof business !== 'boolean') {
        throw Error('请填写地点名称和有效的整数总价。');
      }
      const listings = state.player.custom_property_offers ?? {};
      const existing = listings[id];
      if (existing && (existing.property !== name || existing.price !== price || existing.business !== business))
        throw Error('这个地点已经挂牌，请到钱包查看原报价。');
      if (!existing) {
        const key = name.toLowerCase();
        if (Object.entries(countyPropertyCatalog(state.player)).some(([type, offer]) =>
            [type, ...countyPropertyNames(offer)].some(alias => alias.toLowerCase() === key)) ||
            Object.values(state.player.properties ?? {}).some(owned => owned.property.toLowerCase() === key))
          throw Error('同名物业已登记，请换一个地点名。');
        state.player.custom_property_offers = {...listings, [id]:{property:name, price, business}};
      }
    } else if (action.type==='unregister-property') {
      const id = action.assetType;
      if (typeof id !== 'string' || !/^custom_[a-z0-9-]{1,64}$/.test(id))
        throw Error('无效的自定义物业编号。');
      if (state.player.properties?.[id])
        throw Error('该物业已买断为自有物业，无法撤回挂牌。');
      const listings = { ...(state.player.custom_property_offers ?? {}) };
      delete listings[id];
      state.player.custom_property_offers = listings;
    } else if (action.type==='restore-property') {
      countyRestoreBuyout(state,action);
    } else if (action.type==='buy-property') {
      const problem=countyPurchaseProblem(before.player,action.assetType);
      if (problem) throw Error(problem);
      const suspect=countyBuyoutReceipts(before.player,before.scene.time_slot).some(row=>row.id===action.assetType);
      if (suspect && !action.checkedHistory) throw Error('有同价旧支出，请从钱包核对后选择补登记或重新付款。');
      countyEconomy(state,before,{property:{action:'buy',type:action.assetType,checkedHistory:true}},state.world_ledger?.turn??0,null);
    } else if (action.type==='edit') editState(state,action.patch);
    else if (action.type==='wallet-repair') repairPlayerWallet(state.player,state.scene?.time_slot||'',state.world_ledger?.turn??0,action.backfill);
    else if (action.type==='market-wallet') marketWallet(state,before,action);
    else if (action.type==='pay') pay(state,before,action);
    else if (action.type==='group-pay') payGroup(state,before,action);
    else if (action.type==='gift-create'||action.type==='gift-resolve') phoneGift(state,before,action);
    else if (action.type==='job-accept'||action.type==='job-complete') phoneJob(state,before,action);
    else if (action.type==='profile-lock') {
      const {id, groups} = action;
      if (typeof id!=='string' || !countyGirlId.test(id) || !Array.isArray(groups)) throw Error('档案锁参数不对。');
      const locks = {...(state.collection.profile_locks ?? {})};
      const allowed = [...new Set(groups.filter(group => countyProfileLockGroups.includes(group)))];
      if (allowed.length) locks[id] = allowed; else delete locks[id];
      state.collection.profile_locks = locks;
    }
    else if (action.type==='person-create') createPerson(state,action);
    else if (action.type==='person-delete') deletePersonProfile(state,action);
    else if (action.type==='preset-restore') restoreRemovedPreset(state,action);
    else if (action.type==='person-restore') restoreCountyPerson(state,action);
    else if (action.type==='moment') addMoment(state,action);
    else if (action.type==='comment') {
      const moment=state.collection.moments?.find(item=>item.id===action.momentId);
      if (!moment) throw Error('原动态已移出最新列表。');
      moment.comments=[moment.comments,String(action.comment||'').slice(0,280)].filter(Boolean).join(' ｜ ').slice(-400);
    } else if (action.type === 'set-encounter-name-mode') {
      if (action.mode === 'common') state.scene.encounter_name_mode = 'common';
      else delete state.scene.encounter_name_mode;
    } else throw Error('这个操作不支持写回。');
    // 写回前先把人物子结构补全，再整体校验；真失败时把具体字段说出来，方便定位。
    return validateWrite(state);
  }
  function validateWrite(state) {
    repairCountyState(state);
    const checked=Schema.safeParse(state);
    if (!checked.success) {
      const issue=checked.error.issues[0]||{};
      const path=(issue.path||[]).join('.')||'根节点';
      throw Error('金河变量结构拒绝了本次修改：'+path+(issue.message?' · '+issue.message:''));
    }
    return checked.data;
  }
  function initialize(greeting) {
    if (greeting?.scene?.county_name!=='金河县'||!greeting.player||!greeting.collection) throw Error('此开场没有可读的金河初始值。');
    return Schema.parse(greeting);
  }
    function projectPhone(raw) {
    const roster = raw.collection?.roster || {};
    const active = raw.active_girls || {};
    const filter = countyV61Filter();
    const removed = new Set(raw.collection?.removed_presets || []);
    const people = [];
    for (const id of new Set([...Object.keys(presets), ...Object.keys(roster), ...Object.keys(active)])) {
      const record = roster[id], girl = active[id] || record?.snapshot;
      const name = girl?.name || record?.name || presets[id]?.name;
      if (!isId(id) || !name || removed.has(id) || filter.hit(id) || filter.hit(name)) continue;
      const present = !!active[id] && active[id].present!==false;
      const friend = record?.wechat_unlocked===true && !raw.player?.phone_book?.contacts?.[id]?.blocked;
      people.push({ id,name,known:!!record||present,friend,present,delivery:friend&&present,
        affinity:Number(girl?.affinity ?? record?.affinity ?? 0),
        ...(typeof phonePersona==='function'?phonePersona(raw,id):{}) });
    }
    return {people,groups:clone(raw.player?.phone_book?.groups||{}),cash:raw.player?.cash,day:raw.scene?.day,time:raw.scene?.time_slot,place:raw.scene?.location_name};
  }

  // All monetary amounts are integer yuan. No app owns a resident's wallet.
  const moneyLimit=999999999999;
  const yuan=n=>Number.isSafeInteger(n)&&n>=0&&n<=moneyLimit;
  function economy(raw,book,v){
    const bank=book.economy||={version:1,seq:0,accounts:{},shops:{},reserve:0,history:[],day:0};
    if(bank.version!==1||!yuan(bank.reserve)||!yuan(bank.seq)||!yuan(v.day)||v.day<1)throw Error('本局经济账本或日期异常');
    const day=v.day;
    function ledger(from,to,amount,reason,ref=''){
      if(!yuan(amount)||!amount||from===to)throw Error('请检查收支双方与金额');
      const line={seq:++bank.seq,day,from,to,amount,reason,ref};
      bank.history.unshift(line);bank.history.length=Math.min(180,bank.history.length);
      if(from==='me'||to==='me'){
        bank.personal||=[];bank.personal.unshift(line);bank.personal.length=Math.min(80,bank.personal.length);
      }
    }
    function person(id){
      if(!/^girl_[a-z0-9_]+$/.test(id))throw Error('居民编号无效');
      if(!Object.hasOwn(bank.accounts,id)){
        const seed=townHash(id),profile=raw.active_girls?.[id]||raw.collection?.roster?.[id]?.snapshot;
        const text=String(profile?.daily_life?.income||'');
        const stated=Number(text.match(/(\d{3,5})\s*元?\s*(?:\/月|每月|一月|月薪)/)?.[1]||0);
        const wage=stated>=800&&stated<=50000?stated:2600+seed%30*100;
        const initial=Math.floor(wage*(40+seed%81)/100);
        bank.accounts[id]={cash:initial,initial,wage,payday:1+seed%28,day,daily:Math.floor(wage*(35+seed%19)/3000),
          rent:Math.floor(wage*.19),saving:10+seed%31,spent:0,earned:0,paidDay:0,shopping:0};
      }
      const a=bank.accounts[id];
      if(!yuan(a.cash)||!yuan(a.day)||a.day>day)throw Error('请核对居民钱包与游戏时间');
      return a;
    }
    function move(from,to,n,why,ref='',paid=false){
      if(n===0)return;
      if(!yuan(n)||from===to)throw Error('交易参数不正确');
      const change=(id,delta)=>{
        if(id==='me'){
          if(paid)return;
          const prior=raw.player.cash;
          marketWallet(raw,{player:{...raw.player},scene:raw.scene},{requestId:'jx_'+(bank.seq+1),mode:delta>0?'earn':'pay',amount:n,label:why.slice(0,40)});
          if(raw.player.cash!==prior+delta)throw Error('钱包变动未确认');
        }else if(id==='hold'){
          if(!yuan(bank.reserve+delta))throw Error('托管金额不匹配');
          bank.reserve+=delta;
        }else if(id.startsWith('shop:')){
          const balance=(bank.shops[id]||0)+delta;
          if(!yuan(balance))throw Error('商家余额不足');
          bank.shops[id]=balance;
        }else if(id!=='employer'){
          const a=person(id);
          if(!yuan(a.cash+delta))throw Error('居民余额不足');
          a.cash+=delta;
          if(delta>0)a.earned+=n;else a.spent+=n;
        }
      };
      change(from,-n);change(to,n);ledger(from,to,n,why,ref);
    }
    // Advance each salary and each expense once even with multiple apps or a large time jump.
    function advance(){
      if(day<bank.day)throw Error('请从对应楼层恢复账本');
      for(const p of v.people.filter(townMember)){
        const a=person(p.id),start=a.day;
        if(start>=day)continue;
        const cycles=offset=>Math.floor((day-offset)/30)-Math.floor((start-offset)/30);
        const salary=cycles(a.payday)*a.wage;
        const extra=(Math.floor(day/7)-Math.floor(start/7))*(40+townHash(p.id)%71);
        move('employer',p.id,salary,'工资');move('employer',p.id,extra,'兼职');
        move(p.id,'shop:rent',Math.min(a.cash,cycles(1)*a.rent),'房租');
        move(p.id,'shop:living',Math.min(a.cash,a.daily*(day-start)),'餐饮交通');
        a.day=day;a.shopping=0;
      }
      bank.day=day;
    }
    const balance=id=>id==='me'?raw.player.cash:person(id).cash;
    function budget(id){
      const a=person(id);
      return Math.max(0,Math.min(a.cash-Math.floor(a.wage*a.saving/100),Math.ceil(a.wage/15)-a.shopping));
    }
    return {bank,person,move,balance,budget,advance};
  }
  function bankView(raw,v){
    const b=raw.player.phone_book?.economy;
    const people=v.people.filter(p=>townMember(p)&&b?.accounts?.[p.id]);
    const allowed=id=>!id?.startsWith('girl_')||people.some(p=>p.id===id);
    const visible=r=>allowed(r.from)&&allowed(r.to)&&!countyV61Filter().hit(r.reason);
    return {cash:v.cash,reserve:b?.reserve||0,day:b?.day||0,seq:b?.seq||0,
      residents:people.map(p=>({id:p.id,name:p.name,...b.accounts[p.id]})),
      personal:(b?.personal||[]).filter(visible),history:(b?.history||[]).filter(visible)};
  }
  // Existing checkout has already charged the player. Only book the other side here.
  function settleLegacy(data,book,v,kind,o){
    const e=economy(data,book,v);e.advance();
    const n=o.amount/100;
    if(kind==='group'){
      o.ids.forEach((id,i)=>e.move('me',id,Math.floor(n/o.ids.length)+Number(i<n%o.ids.length),'群红包',o.id,true));
    }else if(['live','gift','transfer','meal','pool'].includes(kind)){
      const to=['meal','pool'].includes(kind)?'shop:'+o.sku:o.actorId;
      e.move('me',to,n,({meal:'外卖',pool:'球桌预约',gift:'红包',transfer:'转账',live:'直播打赏'})[kind],o.id,true);
    }
  }

  const phonePrices={mt_noodle:18,mt_tea:24,mt_bbq:88,mt_billiard:120,mt_spa:268,mt_bar:580,mt_hotel:398,mt_crayfish:138,mt_coffee:56,mt_adult_silk:98,mt_adult_kit:128,mt_flower:168,mt_ktv:248,mt_silk_club:388,
    heart:1,rose:9,milktea:28,firework:88,car:188,rocket:520};
  function applyPhone(raw, cmd) {
    if (raw?.scene?.county_name!=='金河县') throw Error('存档不匹配');
    const {id,kind,sku,actorId,amount,groupId,ids,source}=cmd;
    if (!/^ph_[a-z0-9]{12,24}$/.test(id)) throw Error('缺少业务单号');
    const book=clone(raw.player.phone_book || {receipts:{},contacts:{},groups:{}});
    if(kind==='townTick')return townTick(raw,cmd);
    if(kind==='business')return marketBusiness(raw,cmd,book);
    const sig=JSON.stringify([kind,sku,actorId,amount,groupId,ids]);
    const prior=book.receipts[id];
    if (prior) {
      if (sig!==prior.sig) throw Error('同一编号的交易内容有变化');
      return {data:raw,receipt:prior,repeated:true};
    }
    const view=projectPhone(raw);
    const person=view.people.find(p=>p.id===actorId);
    let data, label;
    if (kind==='pool') {
      const booking=checkPool(raw,cmd);
      label=booking.label;
      data=apply(raw,{type:'market-wallet',mode:'pay',requestId:id,amount:amount/100,label});
      if (data.player.cash!==view.cash-amount/100) throw Error('预约付款未确认');
    } else if (kind==='meal' || kind==='live') {
      if (!Object.hasOwn(phonePrices,sku) || sku.startsWith('mt_')!==(kind==='meal') ||
        amount!==phonePrices[sku]*100) throw Error('报价已失效');
      if (kind==='meal' && actorId && (!person?.delivery || !['mt_noodle','mt_tea','mt_bbq','mt_crayfish','mt_coffee','mt_flower'].includes(sku)))
        throw Error('仅可给同场且已互加的好友一起点餐');
      if (kind==='live' && (!person || !presets[actorId] || person.present || person.blocked))
        throw Error('直播已结束或对方不可用');
      if (view.cash<amount/100) throw Error('余额不足');
      label=kind==='meal'?'美团 · '+sku:'直播 · '+person.name;
      data=apply(raw,{type:'market-wallet',mode:'pay',requestId:id,amount:amount/100,label});
      if (data.player.cash!==raw.player.cash-amount/100) throw Error('付款金额不一致');
    } else if (typeof phoneSocialAction==='function') {
      const result=phoneSocialAction(raw,cmd,book,view,person);
      if (result.direct) return {data:validateWrite(result.direct)};
      data=result.data;
      label=result.label;
    } else throw Error('未开放的九号机动作');
    const receipt={id,kind,sku,amount,actorId,label,sig,source,groupId,ids,
      time:view.time,day:view.day,balance:data.player.cash};
    if (['gift','transfer'].includes(kind)) receipt.status='pending';
    if(!['gift','transfer'].includes(kind))settleLegacy(data,book,view,kind,receipt);
    book.receipts[id]=receipt;
    data.player.phone_book=book;
    return {data:validateWrite(data),receipt};
  }

  // 13 人的固定消息间隔，全天生效。间隔一律为游戏分钟。
  const phoneProfiles={
    girl_dongbei_ren_xiaoman:[4,'换班','来，咱唠唠。','收工想去整碗热汤。'],
    girl_zhongyuan_xu_nan:[6,'球桌','刚看见。要打球的话，来之前再问我一声哈。','今晚有人想拼一桌吗？'],
    girl_sichuan_deng_tao:[3,'奶茶','看到啦，慢慢说嘛。','金街那杯新品有人喝过没？'],
    girl_beijing_zhao_xiaoxian:[9,'约拍','成，回头细说。','想找个不挤的取景地。'],
    girl_sichuan_lin_yaqi:[5,'开台','嗯嗯，你接着摆。','站了一晚上，想换双软底鞋。'],
    girl_sichuan_zhou_yurou:[12,'晚饭','在呢，咋啦？','晚饭又吃晚了。'],
    girl_sichuan_chen_mengyao:[7,'收摊','看见了，你说。','又想给摊子添两盏灯。'],
    girl_sichuan_tang_shihan:[3,'夜景','好呀，等我一下。','广场的灯，拍出来比看着好看。'],
    girl_sichuan_su_zixuan:[10,'替班','好啊，想去哪儿？','想挑个空晚上出去走走。'],
    girl_sichuan_song_siyuan:[8,'清吧','收到，你说。','今天想听点轻的。'],
    girl_zhongyuan_han_yutang:[11,'回家','嗯，我看到了。','晚上还是在家舒服。'],
    girl_zhongyuan_shen_xiulian:[15,'家常','知道了，别着急啊。','今天的青菜倒是新鲜。'],
    girl_suzhou_lu_man:[14,'琴行','嗯，我听着呢。','练完琴想去河边走走。']
  };
  function phonePersona(raw,id) {
    const [delay,topic,reply,post]=phoneProfiles[id]||[10,'近况','看到了，待会儿聊。','想出去走走。'];
    const c=raw.player.phone_book?.contacts?.[id]||{};
    return {delay,topic,reply,post,blocked:!!c.blocked,requested:c.requested};
  }
  function phoneNow(view) {
    const m=String(view.time).match(/(?:^|\D)([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)/);
    if (!m || !Number.isInteger(view.day)) throw Error('请先确认游戏时间');
    return (view.day-1)*1440+Number(m[1])*60+Number(m[2]);
  }
  function phoneSocialAction(raw,c,book,view,p) {
    const {id,actorId,amount,kind,groupId,ids,operation}=c;
    const now=phoneNow(view);
    const eligible=x=>x?.friend && !x.blocked;
    const member=x=>eligible(view.people.find(m=>m.id===x));
    const state=migrateCast(clone(raw));
    state.player.phone_book=book;
    if (kind==='batch') {
      let next=raw;
      for (const task of c.batch) {
        if (!['contact','resolve'].includes(task.kind)) throw Error('未知待办');
        next=applyPhone(next,{...task,id}).data;
      }
      return {direct:next};
    }
    if (kind==='contact') {
      if (!p || !['request','accept','delete','block','unblock','cancel'].includes(operation)) throw Error('联系人不可用');
      const note=book.contacts[actorId]||={};
      if (operation==='request') {
        if (!p.known || p.friend || p.blocked || note.requested!=null) throw Error('请先在剧情中认识对方');
        note.requested=now;
      } else if (operation==='unblock') {
        note.blocked=false;
      } else if (operation==='cancel') {
        delete note.requested;
      } else {
        const accept=operation==='accept';
        if (accept && (note.requested==null || p.blocked || !p.known || now<note.requested+p.delay ||
          p.affinity<0 || now-note.requested>=1440)) throw Error('对方尚未通过');
        if (operation==='block') note.blocked=true;
        delete note.requested;
        if (p.known) savePerson(state,actorId,requirePerson(state,actorId),p.present,accept);
      }
      return {direct:state};
    }
    if (kind==='membership') {
      if (!/^group_[a-z0-9_]{1,44}$/.test(groupId)) throw Error('群编号无效');
      let g=book.groups[groupId];
      if (operation==='create') {
        if (g || !Array.isArray(ids) || ids.length<2 || ids.length>6 || !ids.every(member) || new Set(ids).size!==ids.length) throw Error('请选择 2 到 6 位不同的好友');
        g=book.groups[groupId]={name:String(c.name||'新群聊').slice(0,18),ids,owner:'me',joined:now,active:true};
      } else if (operation==='join') {
        const presets={
          group_pool:['皇冠台球厅约球群',/皇冠|台球/,['许楠','林雅琪','邓阿桃']],
          group_bike:['金河九号车友群',/车友会|骑行活动/,['任小满','邓阿桃']],
          group_food:['金街夜宵搭子群',/夜市聚餐/,['陈梦瑶','邓阿桃']],
          group_home:['桥北小区业主群',/桥北小区物业登记/,['沈秀莲','韩予棠']]
        };
        const spec=presets[groupId];
        if (!spec || g?.active) throw Error('不能加入该群');
        const candidates=view.people.filter(x=>spec[2].includes(x.name)&&!x.blocked);
        const proof=groupId==='group_home'?Object.values(raw.player.properties||{}).some(x=>/桥北/.test(x.name||'')):
          spec[1].test(view.place) || candidates.some(x=>eligible(x)&&x.affinity>=30);
        if (!proof || !candidates.length) throw Error('还没有活动凭证、熟人邀请或居住证明');
        book.groups[groupId]={name:spec[0],ids:candidates.map(x=>x.id),owner:candidates[0].id,joined:now,active:true};
      } else {
        if (!g?.active) throw Error('尚未加入');
        if (operation==='leave' && g.owner!=='me') g.active=false;
        else if (g.owner!=='me') throw Error('只有群主可管理');
        else if (operation==='disband') {g.active=false;g.closed=true;}
        else if (operation==='invite'&&member(actorId)&&!g.ids.includes(actorId)&&g.ids.length<6) g.ids.push(actorId);
        else if (operation==='remove'&&g.ids.includes(actorId)) g.ids=g.ids.filter(x=>x!==actorId);
        else if (operation==='transfer'&&g.ids.includes(actorId)) g.owner=actorId;
        else if (operation==='notice') g.notice=String(c.name||'').slice(0,100);
        else throw Error('请核对群成员及管理权限');
      }
      return {direct:state};
    }
    if (kind==='resolve') {
      const receipt=book.receipts[c.original];
      const gift=raw.player.phone_gifts?.find(x=>x.id===c.original);
      if (!gift || gift.status!=='pending'|| !receipt || gift.personId!==actorId) throw Error('没有待处理款项');
      const elapsed=now-phoneNow(receipt);
      const decision=c.decision==='accepted'?'accepted':'returned';
      if (decision==='accepted' && (!eligible(p)||elapsed>=1440||elapsed<p.delay||p.affinity<0)) throw Error('此刻不能领取');
      const next=apply(raw,{type:'gift-resolve',requestId:c.original,decision});
      if(decision==='accepted')settleLegacy(next,book,view,receipt.kind,receipt);
      receipt.status=decision;
      next.player.phone_book=book;
      return {direct:next};
    }
    if (!Number.isSafeInteger(amount)||amount<100||amount%100||amount>view.cash*100) throw Error('请填写余额内的整元金额');
    if (kind==='group') {
      const g=book.groups[groupId];
      if (!g?.active || JSON.stringify(g.ids)!==JSON.stringify(ids)||!ids.every(member)) throw Error('成员变动或尚未互加，请重新确认');
      return {data:apply(raw,{type:'group-pay',groupId,ids,amount:amount/100,requestId:id}),label:g.name+' · 群红包'};
    }
    if (!['transfer','gift'].includes(kind)||!eligible(p)) throw Error('只能给好友发款');
    return {data:apply(raw,{type:'gift-create',id:actorId,kind,amount:amount/100,requestId:id}),label:p.name+(kind==='transfer'?' · 转账':' · 红包')};
  }

  // Shared by the workshop and the card builder. Only data is accepted.
// Shared by the workshop and the card builder. Only data is accepted.
function sceneOf(raw){
  const need=(v,m='互动方案不完整')=>{if(!v)throw Error(m);};
  const word=(s,n=12)=>typeof s==='string'&&s.length>0&&s.length<=n&&s.trim()===s&&!/[<>\x00-\x1f]/.test(s);
  need(raw&&typeof raw==='object'&&Object.keys(raw).every(k=>['layout','noun','open','post','join','steps','entries','mode','fee','delivery'].includes(k)),'互动方案有未知字段');
  const {layout,noun,open,post,join,steps,entries}=raw;
  need(['橱窗','海报','清单'].includes(layout),'布局选橱窗、海报或清单');
  need([noun,open,post,join].every(x=>word(x,8)),'请给空间和操作取短名字');
  need(Array.isArray(steps)&&steps.length>=1&&steps.length<=6&&steps.every(a=>Array.isArray(a)&&a.length===2&&['发起方','参与者'].includes(a[0])&&word(a[1])),'请指定 1 到 6 个步骤及各步操作者');
  need(Array.isArray(entries)&&entries.length>0&&entries.length<=12,'需提供 1 到 12 个项目');
  const names=new Set();
  const list=entries.map(g=>{
    need(Array.isArray(g)&&g.length>=2&&g.length<=4,'项目请用名称、价格、容量和选项');
    const [name,cost,limit=10,options=['标准']]=g;
    need(word(name,18)&&!names.has(name)&&Number.isInteger(cost)&&cost>=0&&cost<=999&&Number.isInteger(limit)&&limit>=1&&limit<=99&&Array.isArray(options)&&options.length>=1&&options.length<=6&&new Set(options).size===options.length&&options.every(x=>word(x,10)),'项目名须唯一，价格 0–999，容量 1–99，选项 1–6 个');
    names.add(name);return [name,cost,limit,options.slice()];
  });
  const mode=raw.mode??(layout==='橱窗'?'商品':'服务');
  const fee=raw.fee??0,delivery=raw.delivery??0;
  need(['商品','二手','服务','预约','悬赏','拼单','订阅'].includes(mode),'请选择支持的结算方式');
  need(Number.isInteger(fee)&&fee>=0&&fee<=15&&Number.isInteger(delivery)&&delivery>=0&&delivery<=20,'平台费 0–15%，配送 0–20 元');
  need(!delivery||['商品','二手'].includes(mode)&&list.every(([,p])=>p>=delivery*2),'每件配送费最多为标价的一半');
  need(mode!=='拼单'||list.every(([,price,cap])=>cap>=2&&cap<=8&&price>=cap&&price%cap===0),'拼单须 2–8 人，整单金额须能平分');
  need(mode!=='预约'||steps.at(-1)[0]==='参与者','最后一步须由参与者确认并支付尾款');
  need(!['订阅','悬赏','预约','二手','商品'].includes(mode)||list.every(([,price])=>price>=1),'付费项目价格至少为 1 元');
  return {layout,noun,open,post,join,steps:steps.map(a=>a.slice()),entries:list,mode,fee,delivery};
}

  function saleCost(d,index){
    const [,price,cap]=d.entries[index];
    return (d.mode==='悬赏'?price:['商品','二手'].includes(d.mode)?Math.ceil(price*.55):0)*cap;
  }
  function buyStock(s,v,id,index){
    const d=s.spec,n=saleCost(d,index),bounty=d.mode==='悬赏';
    if(n>0){
      v.bank.move(id,bounty?'hold':'shop:supply',n,(bounty?'悬赏预存 · ':'进货 · ')+d.entries[index][0],s.session);
      if(!bounty){
        s.cost+=n;
        if(id==='me')s.myCost+=n;
      }
    }
  }
  function availableAmount(v,id){return id==='me'?v.bank.balance(id):v.bank.budget(id);}
  function hold(s,v,r){
    if(s.spec.mode==='悬赏'){r.held=r.total;return;}
    const first=s.spec.mode==='预约'?Math.ceil(r.total*.3):r.total;
    if(first>availableAmount(v,r.guest))throw Error('可用余额不足');
    v.bank.move(r.guest,'hold',first,'下单托管 · '+r.name,r.key);
    if(r.guest!=='me')v.bank.person(r.guest).shopping+=first;
    r.held=first;
  }
  function recordSale(s,v,r){
    const {fee,delivery,mode}=s.spec,amount=r.total,bank=v.bank;
    const to=mode==='悬赏'?r.guest:r.owner;
    const courier=delivery?v.people.filter(p=>townMember(p)&&![r.guest,r.owner].includes(p.id)).sort((a,b)=>a.id.localeCompare(b.id))[0]:null;
    const shipping=delivery*r.qty;
    const cut=Math.floor(amount*fee/100);
    const net=amount-cut-shipping;
    if(net<0||amount!==r.held)throw Error('分账金额不正确');
    bank.move('hold',to,net,(mode==='悬赏'?'赏金':'成交')+' · '+r.name,r.key);
    bank.move('hold',courier?.id||'shop:delivery',shipping,'配送 · '+r.name,r.key);
    bank.move('hold','me',cut,'平台分成 · '+r.name,r.key);
    r.held=0;r.share={net,shipping,cut};s.gross+=amount;s.fees+=cut;
    if(to==='me')s.mySales+=net;

    const shop=s.spaces.find(x=>x.actor===r.owner);
    shop.volume+=to===r.owner?net:0;
    if(mode==='订阅')r.nextDay=v.day+30;
  }
  function clearSceneFunds(s,v){
    for(const r of s.runs)if(r.status==='进行中')releaseScene(s,v,r);
    if(s.spec.mode==='悬赏')for(const item of s.items){
      v.bank.move('hold',item.seller,item.left*item.price,'撤回赏金 · '+item.name,s.session);
    }
  }
  function renewScene(s,v){
    if(s.spec.mode!=='订阅')return;
    for(const r of s.runs){
      if(!r.auto||r.nextDay>v.day)continue;
      const valid=sceneVisible(v,r.guest)&&sceneVisible(v,r.owner)&&s.items.some(x=>x.id===r.item&&x.active);
      if(!valid||availableAmount(v,r.guest)<r.total||v.day>=r.nextDay+30){r.auto=0;s.rev++;continue;}
      hold(s,v,r);recordSale(s,v,r);r.auto--;s.rev++;
    }
  }
  function openScene(raw,session){
    const spec=sceneOf(raw);
    if(countyV61Filter().hit(JSON.stringify(spec)))throw Error('方案含不可见内容');
    return {spec,rev:0,serial:0,spaces:[],items:[],runs:[],session,gross:0,cost:0,fees:0,myCost:0,mySales:0};
  }
  const sceneOwner=(s,r)=>s.spec.steps[r.step]?.[0]==='发起方'?r.owner:r.guest;
  const sceneVisible=(v,id)=>id==='me'||townMember(v.people.find(p=>p.id===id));
  const scoreOf=x=>x.count?x.stars/x.count:3.5;

  function sceneSnapshot(v,s){
    if(!s||countyV61Filter().hit(JSON.stringify(s.spec)))return null;
    const visible=id=>sceneVisible(v,id);
    return {rev:s.rev,cash:v.cash,session:s.session,gross:s.gross,cost:s.cost,fees:s.fees,myCost:s.myCost,mySales:s.mySales,spaces:s.spaces.filter(x=>visible(x.actor)),
      items:s.items.filter(x=>visible(x.seller)),
      runs:s.runs.filter(r=>visible(r.owner)&&visible(r.guest)).map(r=>({...r,next:sceneOwner(s,r)}))};
  }
  function releaseScene(s,v,r){
    s.items.find(x=>x.id===r.item).left+=r.qty;
    if(s.spec.mode!=='悬赏'){
      v.bank.move('hold',r.guest,r.held,'原路退回 · '+r.name,r.key);
    }
    if(s.spec.mode==='拼单'){
      for(const peer of s.runs)if(peer.item===r.item&&peer.status==='进行中')peer.formed=false;
    }
    r.held=0;r.status='已撤销';s.rev++;
  }
  function sweepScene(s,v,slot){
    renewScene(s,v);
    for(const r of s.runs){
      if(r.status==='进行中'&&(slot>=r.until||!sceneVisible(v,r.owner)||!sceneVisible(v,r.guest)))releaseScene(s,v,r);
    }
  }
  function sceneAct(s,v,id,a,slot,emit){
    const demand=(x,m='这项操作已失效，请刷新')=>{if(!x)throw Error(m);};
    demand(s&&a&&s.rev===a.rev&&s.session===a.session&&sceneVisible(v,id)&&!countyV61Filter().hit(JSON.stringify(s.spec)));
    const spec=s.spec,own=s.spaces.find(x=>x.actor===id),item=s.items.find(x=>x.id===a.item);
    const ev=(verb,text,other)=>emit(verb,text,other&&other!=='me'?{via:other}:{});
    if(a.op==='open'){
      demand(!own&&s.spaces.length<32);
      s.spaces.push({actor:id,count:0,stars:0,done:0,volume:0});ev(spec.open,spec.noun+'已开放');
    }else if(a.op==='post'){
      const g=spec.entries[a.index];
      demand(own&&Number.isInteger(a.index)&&g&&!s.items.some(i=>i.seller===id&&i.index===a.index));
      const [name,listPrice,left,choices]=g;
      buyStock(s,v,id,a.index);
      const price=spec.mode==='拼单'?listPrice/left:listPrice;
      s.items.push({id:++s.serial,index:a.index,seller:id,name,price,left,choices,sold:0,active:true});ev(spec.post,name);
    }else if(['toggle','adjust','refill'].includes(a.op)){
      demand(item&&item.seller===id);
      const [,cost,cap]=spec.entries[item.index];
      if(a.op==='toggle'){item.active=!item.active;ev(item.active?'恢复':'暂停',item.name);}
      else if(a.op==='refill'){
        demand(spec.mode!=='二手'&&item.left===0&&!s.runs.some(r=>r.item===item.id&&r.status==='进行中'),'尚有未完成的项目');
        buyStock(s,v,id,item.index);item.left=cap;ev('补充名额',item.name);
      }else{
        demand(!['悬赏','拼单','订阅'].includes(spec.mode)&&cost>0&&[1,-1].includes(a.delta));
        const n=item.price+a.delta*Math.max(1,Math.round(cost*.05));
        demand(n>=Math.max(1,spec.delivery*2,Math.floor(cost*.5))&&n<=Math.min(999,Math.ceil(cost*1.5)),'超出允许的价格范围');
        item.price=n;ev('调整价格',item.name+' · '+n+'点');
      }
    }else if(a.op==='join'){
      demand(item?.active&&item.seller!==id&&sceneVisible(v,item.seller)&&item.choices.includes(a.variant));
      demand(Number.isInteger(a.qty)&&a.qty>0&&a.qty<=9&&a.qty<=item.left,'余量不足');
      const total=item.price*a.qty;
      demand(a.expected===total&&(!['拼单','订阅'].includes(spec.mode)||a.qty===1),'请核对报价和数量');
      demand(spec.mode==='悬赏'||availableAmount(v,id)>=total,'余额不足或超出预算');
      demand(spec.mode!=='订阅'||!s.runs.some(x=>x.item===item.id&&x.guest===id&&x.nextDay>v.day),'当前订阅还未到期');
      const pending=s.runs.filter(r=>r.status==='进行中');
      demand(pending.length<36&&!pending.some(r=>r.item===item.id&&r.guest===id),'请先完成进行中的项目');
      item.left-=a.qty;
      s.runs.unshift({id:++s.serial,item:item.id,name:item.name,owner:item.seller,guest:id,qty:a.qty,variant:a.variant,total,step:0,at:slot,last:slot,until:slot+36,status:'进行中'});
      const added=s.runs[0];
      added.key=s.session+'_'+added.id;
      hold(s,v,added);
      if(spec.mode==='拼单'&&!item.left){
        for(const x of s.runs)if(x.item===item.id&&x.status==='进行中'){x.formed=true;x.until=slot+36;}
      }
      s.runs=s.runs.filter((r,i)=>i<60||r.status==='进行中'||r.nextDay>v.day||r.auto);
      ev(spec.join,item.name+' · '+a.variant+' × '+a.qty,item.seller);
    }else{
      const r=s.runs.find(x=>x.id===a.run);
      demand(r&&[r.guest,r.owner].includes(id)&&sceneVisible(v,r.owner)&&sceneVisible(v,r.guest)&&slot>=r.last);
      const other=id===r.guest?r.owner:r.guest;
      if(a.op==='renew'){
        demand(id===r.guest&&spec.mode==='订阅'&&r.nextDay>v.day&&typeof a.enabled==='boolean'&&(a.enabled?!r.enrolled:!!r.auto));
        r.enrolled=true;r.auto=a.enabled?3:0;
      }else if(a.op==='rate'){
        demand(id===r.guest&&r.status==='待评价'&&Number.isInteger(a.stars)&&a.stars>=1&&a.stars<=5);
        if(spec.mode==='订阅'&&id!=='me'&&a.stars>=4){r.auto=3;r.enrolled=true;}
        r.rating=a.stars;r.status='已评价';
        const provider=s.spaces.find(x=>x.actor===r.owner);
        provider.count++;provider.stars+=r.rating;ev('体验评价',r.name+' · '+r.rating+'星',other);
      }else{
        demand(r.status==='进行中'&&slot<r.until);
        if(a.op==='cancel'){releaseScene(s,v,r);ev('撤销',r.name,other);return;}
        demand(spec.mode!=='拼单'||r.formed,'尚未拼满');
        demand(a.op==='next'&&sceneOwner(s,r)===id&&a.step===r.step);
        const verb=spec.steps[r.step][1];r.step++;r.last=slot;r.until=slot+36;
        if(r.step===spec.steps.length){
          if(r.held<r.total){
            const tail=r.total-r.held;
            demand(id===r.guest&&availableAmount(v,id)>=tail,'尾款余额不足');
            v.bank.move(id,'hold',tail,'预约尾款 · '+r.name,r.key);
            if(id!=='me')v.bank.person(id).shopping+=tail;
            r.held=r.total;
          }
          r.status='待评价';recordSale(s,v,r);
          const provider=s.spaces.find(x=>x.actor===r.owner);
          provider.done++;s.items.find(x=>x.id===r.item).sold+=r.qty;
        }
        ev(verb,r.name+' · '+r.variant,other);
      }
    }
    s.rev++;
  }
  function sceneDue(s,id){
    if(!s)return;
    const due=r=>r.status==='进行中'&&(s.spec.mode!=='拼单'||r.formed)&&sceneOwner(s,r)===id||r.status==='待评价'&&r.guest===id;
    return s.runs.findLast(r=>(r.owner==='me'||r.guest==='me')&&due(r))||s.runs.findLast(due);
  }
  function residentScene(s,v,p,slot,chance,add){
    if(countyV61Filter().hit(JSON.stringify(s.spec)))return false;
    const id=p.id,visible=x=>sceneVisible(v,x);
    const act=a=>{sceneAct(s,v,id,{...a,rev:s.rev,session:s.session},slot,add);return true;};
    const task=sceneDue(s,id);
    if(task&&visible(task.owner)&&visible(task.guest)){
      if(task.last>=slot)return false;
      if(task.status==='进行中'&&task.step+1===s.spec.steps.length&&task.total-task.held>availableAmount(v,id))return act({op:'cancel',run:task.id});
      if(task.status==='进行中')return act({op:'next',run:task.id,step:task.step});
      const base=s.spec.entries[s.items.find(i=>i.id===task.item).index][1];
      const stars=Math.max(1,5-Number(task.total>base*task.qty)-Math.min(2,Math.floor((task.last-task.at)/6))-chance%2);
      return act({op:'rate',run:task.id,stars});
    }
    const own=s.spaces.find(x=>x.actor===id),mine=s.items.filter(i=>i.seller===id);
    const active=s.spaces.filter(x=>visible(x.actor));
    const limit=Math.min(5,Math.max(1,Math.ceil(v.people.filter(townMember).length/2)));
    if(!own&&s.spaces.length<31&&(active.length===0||active.length<limit&&chance%3===0))return act({op:'open'});
    if(own){
      const missing=s.spec.entries.map((g,i)=>i).filter(i=>!mine.some(x=>x.index===i)&&saleCost(s.spec,i)<=v.bank.balance(id)*.5);
      if(missing.length&&(!mine.length||chance%4===1))return act({op:'post',index:missing[chance%missing.length]});
      const empty=mine.find(i=>!i.left&&!s.runs.some(r=>r.item===i.id&&r.status==='进行中'));
      if(empty&&s.spec.mode!=='二手'&&saleCost(s.spec,empty.index)<=v.bank.balance(id)*.5)return act({op:'refill',item:empty.id});
      const rival=mine.find(i=>i.price>1&&s.items.some(o=>o.seller!==id&&visible(o.seller)&&o.index===i.index&&o.active&&o.left&&o.price<=i.price));
      if(rival&&!['悬赏','拼单','订阅'].includes(s.spec.mode)&&chance%4===0){
        const base=s.spec.entries[rival.index][1];
        if(rival.price-Math.max(1,Math.round(base*.05))>=Math.max(1,s.spec.delivery*2,Math.floor(base*.5)))return act({op:'adjust',item:rival.id,delta:-1});
      }
    }
    const pending=s.runs.filter(r=>r.status==='进行中');
    if(pending.length>=36)return false;
    const offers=s.items.filter(i=>i.active&&i.left&&i.seller!==id&&visible(i.seller)&&(s.spec.mode==='悬赏'||i.price<=v.bank.budget(id))&&!(s.spec.mode==='订阅'&&s.runs.some(r=>r.item===i.id&&r.guest===id&&r.nextDay>v.day))&&!pending.some(r=>r.item===i.id&&r.guest===id));
    const utility=i=>scoreOf(active.find(x=>x.actor===i.seller))*12+townHash(id+'_'+slot+'_'+i.id)%24+
      (i.name.includes(p.topic)?20:0)+(s.spec.mode==='悬赏'?20:-40)*i.price/Math.max(1,s.spec.entries[i.index][1])-pending.filter(r=>r.owner===i.seller).length*6;
    const first=offers.sort((a,b)=>utility(b)-utility(a))[0];
    return first?act({op:'join',item:first.id,qty:1,variant:first.choices[chance%first.choices.length],expected:first.price}):false;
  }

  // Service requests are county simulation only. They never debit or credit the player's wallet.
  const townRequests={
    flow:['想问问，今天还有空接活吗？','能不能先给我排个号？','这边有个活儿，方便接吗？'],
    food:['收工想带一份夜宵，能提前留吗？','想给同事也带一份，方便打包吗？'],
    pool:['晚点想练会儿，有空桌记得喊我。','我们两个人，帮忙看看有合适的时段吗？'],
    price:['能按两份算个价吗？','价格还有商量吗？'],
    form:['想给我留个报名名额。','报名还来得及吗？'],
    inventory:['这两天方便到店看货吗？','下班过去挑挑，能留货吗？']
  };
  function townOffer(life,p,slot,page,chance){
    const messages=townRequests[page];
    if(!messages||life.jobs.some(j=>j.actor===p.id&&(j.state<2||slot-j.start<24)))return null;
    if(life.jobs.filter(j=>j.state<2).length>=8)return null;
    const job={id:p.id+'_'+slot,actor:p.id,page,start:slot,expires:slot+16,state:0,text:messages[chance%messages.length]};
    life.jobs.unshift(job);life.leads++;
    life.jobs=life.jobs.filter((j,i)=>i<24||j.state<2);
    return job;
  }
  function townResolve(b,c,v){
    const slot=Math.floor(phoneNow(v)/30),life=b.town;
    const job=life.jobs.find(j=>j.id===c.job);
    if(!job||!townMember(v.people.find(p=>p.id===job.actor))||slot>=job.expires||slot<job.start)throw Error('咨询已过期或人物不可见');
    if(c.operation==='accept'&&job.state===0){job.state=1;job.accepted=slot;}
    else if(c.operation==='decline'&&job.state===0){job.state=3;life.lost++;}
    else if(c.operation==='finish'&&job.state===1){
      if(slot<=job.accepted)throw Error('等下一个游戏半小时再确认处理结果');
      job.state=2;life.solved++;
    }else throw Error('这笔咨询已经处理过');
  }
  function townAnswer(p,text,seed){
    const personal={
      球桌:['球厅前台找我就行。','你想几点来？'],
      开台:['我在球厅门口等，别绕去后街。','想约哪一场？'],
      约拍:['河边那块有光，站桥头等我吧。','日落前最好，太晚了拍不清。'],
      奶茶:['找个有饮品店的路口嘛。','等我拿完喝的，很快。'],
      换班:['夜市口见呗。','你定个时间，咱们碰头。'],
      琴行:['琴行门口碰头吧。','我把这段练完就过去。'],
      夜景:['广场亮灯那边见，行吗？','等灯亮了再约呀。'],
      家常:['菜场外头那排店好找。','等我把晚饭做了再说。']
    };
    if(/哪里|哪儿|地点|在哪/.test(text))return personal[p.topic]?.[0]||['夜市入口好找，我认那儿。','别扎在人堆里，路口见。','广场边上碰头吧。'][seed%3];
    if(/几点|时间|什么时候/.test(text))return personal[p.topic]?.[1]||'你看几点合适？';
    if(/贵|价格|多少钱/.test(text))return ['能先发个价目表吗？','报个总价，我看合不合适。','能凑一起算吗？'][seed%3];
    return p.post;
  }
  // Published apps share a pool of residents. A person can choose only one app in each half hour.
  const townTopics={
    pool:['球桌','开台'],food:['奶茶','晚饭','收摊','家常','换班'],board:['清吧','琴行','夜景','约拍','回家'],
    calendar:['替班','换班','约拍','开台'],flow:['收摊','换班','开台','奶茶'],map:['夜景','约拍','回家'],
    inventory:['家常','收摊','换班'],price:['奶茶','开台','约拍'],game:['球桌','清吧','琴行'],habits:['琴行','晚饭']
  };
  function townHash(x){
    let h=7;for(const c of x){h=Math.imul(h^c.charCodeAt(0),16777619);h^=h>>>13;}
    return h>>>0;
  }
  function townMember(p){return !!p&&!p.blocked&&(p.known||p.friend)&&p.affinity>=0;}
  function townTick(raw,request){
    const {batch,eligible}=request;
    const next=batch?.length?applyPhone(raw,{...request,kind:'batch'}).data:raw;
    const data=clone(next),view=projectPhone(data),minute=phoneNow(view),end=Math.floor(minute/30);
    const apps=Object.entries(data.player.phone_book?.companies||{}).filter(([id,b])=>eligible.includes(id)&&b.town);
    const people=view.people.filter(townMember);
    const book=data.player.phone_book||={receipts:{},groups:{},contacts:{}};
    const bank=economy(data,book,view);bank.advance();view.bank=bank;
    if(!apps.length)return {data:validateWrite(data)};
    const start=Math.max(end-5,Math.min(...apps.map(([,b])=>b.town.slot))+1);
    for(let slot=start;slot<=end;slot++){
      const targets=apps.filter(([,b])=>b.town.slot<slot);
      for(const [,b] of targets){
        if(b.town.scene)sweepScene(b.town.scene,view,slot);
        for(const j of b.town.jobs)if(j.state<2&&slot>=j.expires){j.state=4;b.town.lost++;}
      }
      for(const p of people){
        const roll=townHash(p.id+'_'+slot);
        const rank=targets.map(([id,b])=>{
          const life=b.town,member=life.users[p.id];
          const match=b.pages.filter(k=>townTopics[k]?.includes(p.topic)).length;
          const interest=Math.min(3,match)*13+(b.pages.includes('board')?9:0)+
            (b.pages.includes('poll')?5:0)+(p.friend?12:0)+Math.min(18,Math.floor(p.affinity/4));
          const score=interest+(life.scene?(sceneDue(life.scene,p.id)?100:20):0)+(member?.installed?9:!member&&slot-life.started<6?8:0)+(life.tips[p.id]?23:0)+
            townHash(slot+'|'+p.id+'|'+id)%32;
          return {id,b,life,member,score,match};
        }).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
        const pick=rank[0];
        if(!pick||pick.score<23+roll%12)continue;
        const {id,b,life,match}=pick;
        const add=(kind,text,extra={})=>{
          const event={key:id+'_'+slot+'_'+p.id+'_'+kind,at:slot*30,actor:p.id,kind,text,...extra};
          life.feed.unshift(event);life.feed.length=Math.min(90,life.feed.length);
        };
        const u=life.users[p.id]||={visits:0};

        const source=people.some(x=>x.id===life.tips[p.id])?life.tips[p.id]:null;
        if(!u.installed){
          u.installed=true;u.since=slot;
          add('安装',source?'收到推荐后安装了应用':match?'找到了感兴趣的功能':'从同城榜发现了应用',source?{via:source}:{});
          delete life.tips[p.id];
        }
        u.visits++;
        const chance=townHash(id+slot+p.id);
        if(!life.scene?.runs.some(r=>r.status==="进行中"&&[r.owner,r.guest].includes(p.id))&&!sceneDue(life.scene,p.id)&&u.visits>4&&!match&&chance%5===0){
          add('卸载','最近用不上，先卸了。');
          u.installed=false;life.churn++;
          continue;
        }
        if(life.scene&&residentScene(life.scene,view,p,slot,chance,add)){life.visits++;continue;}
        let done=false;
        if(b.pages.includes('board')&&life.topic&&life.topic.at<=slot*30&&!countyV61Filter().hit(life.topic.text)&&u.answered!==life.topic.key){
          u.answered=life.topic.key;
          const line=townAnswer(p,life.topic.text,chance);
          add('回复',line,{topic:life.topic.key});done=true;
        }else if(b.pages.includes('poll')&&life.options.length&&!Number.isInteger(u.vote)){
          const picks=life.options.map((v,i)=>countyV61Filter().hit(v)?-1:i).filter(i=>i>=0);
          if(!picks.length)continue;
          u.vote=picks[chance%picks.length];add('投票',life.options[u.vote]);done=true;
        }else if(b.pages.includes('board')&&(!u.posted||u.visits%4===0)){
          const other=life.feed.find(e=>e.kind==='发帖'&&e.actor!==p.id&&people.some(x=>x.id===e.actor));
          if(other&&u.posted&&u.responded!==other.key){
            add('评论',p.reply,{via:other.actor});u.responded=other.key;
          }else{
            add('发帖',u.posted?'附近有没有人也在看'+p.topic+'？':p.post);u.posted=true;
          }
          done=true;
        }
        if(!done&&(u.visits===1||u.visits%3===0)){
          const page=b.pages.find(k=>townRequests[k]&&townTopics[k]?.includes(p.topic))||b.pages.find(k=>townRequests[k]);
          const job=townOffer(life,p,slot,page,chance);
          if(job){add('咨询',job.text,{page});done=true;}
        }
        if(!done&&u.visits%3===0){
          const peers=people.filter(x=>x.id!==p.id&&!life.users[x.id]?.installed&&!life.tips[x.id]);
          if(peers.length){
            const to=peers[chance%peers.length];
            life.tips[to.id]=p.id;life.shares++;add('推荐','把应用推荐给了熟人',{via:to.id});done=true;
          }
        }
        if(!done&&u.visits%2===0){
          u.rating=Math.max(2,Math.min(5,3+Number(match>0)+chance%2));
          add('评价',u.rating>=4?'用着顺手，先留在手机里。':'有些功能还用不着。',{rating:u.rating});done=true;
        }
        if(!done){
          const intents={food:'挑选了一份夜宵',pool:'查看了今天的球桌档期',flow:'浏览了办事流程',game:'完成了一轮挑战',
            price:'比较了几份报价',inventory:'查看了店铺的货品分类',map:'查看了附近的地点',calendar:'查看了活动时间',form:'登记了参与意向',board:'浏览了同城动态',poll:'查看了投票结果'};
          const page=b.pages.find(k=>intents[k]&&townTopics[k]?.includes(p.topic))||b.pages.find(k=>intents[k]);

          add('使用',intents[page]||'打开了个人工具页',{page:page||b.pages[0]});
        }
        life.visits++;
      }
      for(const [,b] of targets)b.town.slot=slot;
    }
    return {data:validateWrite(data)};
  }
  function townStats(v,b){
    const life=b.town,people=v.people.filter(townMember);
    const filter=countyV61Filter();
    const shown=id=>people.some(p=>p.id===id);
    const users=Object.entries(life.users).filter(([id])=>shown(id));
    const feed=life.feed.filter(e=>shown(e.actor)&&(!e.via||shown(e.via))&&!filter.hit(e.text));
    const fans=users.filter(([,u])=>u.installed).map(([id])=>id);
    const ratings=users.map(([,u])=>u.rating).filter(Boolean);
    const votes=life.options.map((option,i)=>({option,count:users.filter(([,u])=>u.vote===i).length})).filter(x=>!filter.hit(x.option));
    return {scene:sceneSnapshot(v,life.scene),feed,fans,votes,jobs:life.jobs.filter(j=>shown(j.actor)&&!filter.hit(j.text)),solved:life.solved,lost:life.lost,shares:life.shares,visits:life.visits,churn:life.churn,leads:life.leads,
      topic:life.topic&&!filter.hit(life.topic.text)?life.topic:null,ratings:ratings.length,score:ratings.length?ratings.reduce((x,y)=>x+y,0)/ratings.length:null};
  }

  // 两小时标准桌，按游戏日和场次出号。商家、价格和档期只由卡端生成。
  function marketView(raw){
    const v=projectPhone(raw);
    let now;
    try { now=phoneNow(v); } catch { return {slots:[]}; }
    const receipts=Object.values(raw.player?.phone_book?.receipts||{});
    const slots=[];
    for(let day=v.day;day<=v.day+1;day++) {
      for(const hour of [12,14,16,18,20,22]) {
        const at=(day-1)*1440+hour*60;
        if(at<=now) continue;
        const sku='pool_'+day+'_'+hour;
        const used=receipts.some(r=>r.kind==='pool' && r.sku===sku);
        slots.push({sku,at,used,amount:12000,label:'皇冠球厅 · 第'+day+'天 '+hour+':00'});
      }
    }
    const companies=raw.player.phone_book?.companies||{};
    return {slots,economy:bankView(raw,v),companies:Object.fromEntries(Object.entries(companies).map(([id,b])=>[id,{...marketReport(raw,b),source:b.source}]))};
  }
  function checkPool(raw,cmd){
    const slot=marketView(raw).slots.find(s=>s.sku===cmd.sku);
    if(!slot||slot.used||slot.amount!==cmd.amount||cmd.actorId||cmd.groupId||cmd.ids?.length) throw Error('球桌已订、场次已过或报价失效');
    if(raw.player.cash*100<cmd.amount)throw Error('余额不足');
    return slot;
  }
  // Only the card computes audience, expenses and income. One settlement per business per game day.
  function marketReport(raw,company) {
    const v=projectPhone(raw);
    const days=Math.max(0,v.day-company.day);
    const stats=townStats(v,company);
    const boost=Math.min(320,stats.visits+stats.shares*4+stats.leads*2);
    const size=company.pages.length;
    const installs=stats.fans.length,active=installs,retention=Math.round(100*active/Math.max(1,active+stats.churn));
    const sc=company.town.scene,shops=stats.scene?.spaces?.length||0;
    const gross=sc?.gross||0,cost=sc?.myCost||0,net=(sc?.mySales||0)+(sc?.fees||0)-cost;
    return {installs,active,retention,shops,gross,cost,net,
      rating:(stats.score??Math.min(4.9,3.5+size*.1+company.seed*.04)).toFixed(1),
      ...stats,
      claimable:0,real:true,day:company.day,earned:net};
  }
  function marketBusiness(raw,c,book){
    const key=c.appId;
    if(!/^wa_[a-f0-9]{20}$/.test(key))throw Error('应用身份无效');
    if(book.receipts[c.id])throw Error('业务单号已使用');
    const world=projectPhone(raw),day=world.day;
    if(!Number.isSafeInteger(day)||day<1)throw Error('请先确认游戏日期');
    const list=book.companies||={};
    const b=list[key];
    let state=clone(raw);
    world.bank=economy(state,book,world);world.bank.advance();
    if(c.operation==='publish'){
      if(b||Object.keys(list).length>=3)throw Error('同局最多运营三个不同应用');
      if(!Array.isArray(c.pages)||c.pages.length<1||c.pages.length>10||
        c.pages.some(p=>typeof p!=='string'||!/^[a-z]{2,16}$/.test(p))||new Set(c.pages).size!==c.pages.length) throw Error('应用页配置不正确');
      const options=Array.isArray(c.options)&&c.pages.includes('poll')?[...new Set(c.options.filter(x=>typeof x==='string'&&x.length<=40&&!countyV61Filter().hit(x)))].slice(0,16):[];
      const town={started:Math.floor(phoneNow(world)/30),jobs:[],solved:0,lost:0,users:{},slot:Math.floor(phoneNow(world)/30),churn:0,tips:{},shares:0,visits:0,leads:0,feed:[],options};
      if(c.pages.includes('play'))town.scene=openScene(c.scene,c.id);
      list[key]={day,town,last:day,earned:0,pages:c.pages.slice(),seed:Math.min(10,world.people.filter(p=>p.friend&&!p.blocked).length),source:c.source};
    }else if(['accept','finish','decline'].includes(c.operation)){
      if(!b?.town)throw Error('应用未营业');
      townResolve(b,c,world);
    }else if(c.operation==='scene'){
      const s=b?.town?.scene;
      const slot=Math.floor(phoneNow(world)/30);
      if(!s||slot<b.town.slot)throw Error('请检查应用与游戏时间');
      sceneAct(s,world,'me',c.input,slot,()=>{});
    }else if(c.operation==='topic'){
      if(!b?.pages.includes('board')||typeof c.text!=='string'||c.text.length>100||countyV61Filter().hit(c.text))throw Error('请检查公开话题');
      b.town.topic=c.text.trim()?{key:c.id,text:c.text.trim(),at:phoneNow(world)}:null;
    }else if(c.operation==='withdraw'){
      if(!b)throw Error('应用尚未公开');
      if(b.town?.scene)clearSceneFunds(b.town.scene,world);
      delete list[key];
    }else if(c.operation==='claim'){
      throw Error('按实际成交自动分账，不可重复领取');
    }else throw Error('不支持的经营操作');
    state.player.phone_book=book;
    return {data:validateWrite(state),receipt:book.receipts[c.id]};
  }

  const kernel={project,apply,initialize,purchaseWithDeed,projectPhone,phoneStage:2,applyPhone,marketVersion:1,residentVersion:1,sceneVersion:1,economyVersion:2,marketView};
  window.parent[key]=kernel;
  window.addEventListener('pagehide',()=>{if(window.parent[key]===kernel) delete window.parent[key];},{once:true});
})();
