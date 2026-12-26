import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { decodeCard, patchCard } from '../scripts/v55.mjs';
import { cardPath, hasCard } from './v55-card.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const digest = text => createHash('sha256').update(text).digest('hex');
const lf = text => text.replaceAll('\r\n', '\n');
const payload = /^const phoneHtml=(".*");$/m;
function modules(card) {
  const ext = (card.data || card).extensions;
  const script = name => lf(ext.tavern_helper.scripts.find(s => s.name === '金河县 · ' + name).content);
  const phone = script('九号随身机');
  return {
    'phone-host': phone.replace(payload, 'const phoneHtml=__JINHE_EMBEDDED_HTML__;'),
    'phone-ui': lf(JSON.parse(payload.exec(phone)[1])),
    universe: script('宇宙内核'),
    'memory-console': script('记忆与控制台'),
    zod: script('Zod'),
    'status-ui': lf(ext.regex_scripts.find(r => r.scriptName === '金河县·同楼层状态栏').replaceString),
  };
}

test('v5.5 rejects corrupt PNG and mismatched JSON before patching', () => {
  assert.throws(() => decodeCard(Buffer.from('89504e470d0a1a0a0000000049454e4400000000', 'hex')), /CRC/);
  assert.throws(() => patchCard({name:'other'}), /名称/);
});

if (!hasCard) {
  test.skip('缺少 v5.5 原卡，请设置 JINHE_V55_CARD 或放入 .tmp_v55/v5.5.png');
} else {
  const input = fs.readFileSync(cardPath);
  const file = decodeCard(input);
  const before = modules(file.cards[0]);
  for (const card of file.cards) patchCard(card);
  const after = modules(file.cards[0]);
  const { 'phone-host': host, 'phone-ui': ui, universe, 'memory-console': memory } = after;
  const temp = t => {
    const dir = fs.mkdtempSync(join(tmpdir(), 'jinhe-v55-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
  };

  test('v5.5 git apply --unidiff-zero matches strict offsets for all six patches', t => {
    const cwd = temp(t);
    const paths = {
      'phone-host': 'scripts/金河县 · 九号随身机.host.js', 'phone-ui': 'scripts/phoneHtml.html',
      zod: 'scripts/金河县 · Zod.js', universe: 'scripts/金河县 · 宇宙内核.js',
      'memory-console': 'scripts/金河县 · 记忆与控制台.js', 'status-ui': 'regex/金河县·同楼层状态栏.html',
    };
    for (const [id, path] of Object.entries(paths)) {
      const target = join(cwd, path);
      fs.mkdirSync(dirname(target), { recursive: true });
      fs.writeFileSync(target, before[id]);
      const patch = join(root, 'patches/v5.5', id + '.patch');
      const git = spawnSync('git', ['apply', '--unidiff-zero', '--whitespace=nowarn', '-'], {
        cwd, input: lf(fs.readFileSync(patch, 'utf8')), encoding: 'utf8',
        env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(cwd) },
      });
      assert.ifError(git.error);
      assert.equal(git.status, 0, git.stderr);
      assert.equal(digest(lf(fs.readFileSync(target, 'utf8'))), digest(after[id]), id);
    }
  });

  test('v5.5 CLI round-trips every card chunk, preserves non-card bytes and refuses overwrite', t => {
    const out = join(temp(t), 'patched');
    const run = () => spawnSync(process.execPath, [join(root, 'scripts/apply.mjs'), cardPath, out, '--version', 'v5.5'], { encoding: 'utf8' });
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    const bytes = fs.readFileSync(out);
    const checked = decodeCard(bytes);
    assert.equal(checked.cards.length, file.cards.length);
    const original = decodeCard(input);
    for (const [i, card] of checked.cards.entries()) {
      assert.equal(digest(JSON.stringify(card)), digest(JSON.stringify(file.cards[i])));
      assert.equal(digest(JSON.stringify((card.data || card).character_book)),
        digest(JSON.stringify((original.cards[i].data || original.cards[i]).character_book)));
      assert.throws(() => patchCard(card), /基线/);
    }
    if (input[0] === 137) {
      const other = buffer => {
        const hash = createHash('sha256');
        for (let i = 8; i < buffer.length; ) {
          const end = i + 12 + buffer.readUInt32BE(i);
          if (!/^tEXt(chara|ccv3)\0/.test(buffer.toString('latin1', i + 4, i + 14))) hash.update(buffer.subarray(i, end));
          i = end;
        }
        return hash.digest('hex');
      };
      assert.equal(other(bytes), other(input));
    }
    assert.match(run().stderr, /EEXIST/);
    assert.equal(digest(fs.readFileSync(out)), digest(bytes));
  });

  test('v5.5 JSON exports apply identically and reject modified baselines', () => {
    const [original] = decodeCard(input).cards;
    const json = decodeCard(Buffer.from(JSON.stringify(original)));
    patchCard(json.cards[0]);
    assert.equal(digest(json.encode()), digest(JSON.stringify(file.cards[0], null, 2) + '\n'));
    const data = original.data || original;
    data.extensions.tavern_helper.scripts.find(s => s.name === '金河县 · MVU').content += ' ';
    assert.throws(() => patchCard(original), /MVU.*基线/);
  });

  function evaluate(source, names, context = {}) {
    const code = names.map(name => {
      const match = new RegExp('^( *)(?:async )?function ' + name + '\\(', 'm').exec(source);
      assert.ok(match, name);
      const end = source.indexOf('\n' + match[1] + '}', match.index);
      assert.ok(end > match.index);
      return source.slice(match.index, end + match[1].length + 2);
    }).join('\n');
    new vm.Script(code).runInNewContext(context);
    return context;
  }

  test('v5.5 relay paths, model limits, preset injection and error responses', async () => {
    for (const source of [host, ui]) {
      let body;
      const phone = evaluate(source, ['relayBaseURL', 'relayChat', 'phoneUsesPresetPrompts', 'phonePresetForRequest',
        'resolvePhonePromptWithPreset', 'withHostPresetPrompts'], {
        URL, relayContext: () => ({}), phoneRequestMessages: x => x, readPhoneReply: () => 'ok',
        resolvePhoneHostPreset: async () => ({ promptText: 'preset-marker' }),
        fetch: async (path, opts) => {
          assert.equal(path, '/api/backends/chat-completions/generate');
          body = JSON.parse(opts.body);
          return {ok:true, json: async () => ({})};
        },
      });
      for (const source of [universe, memory]) {
        const api = evaluate(source, ['normalizeOpenAiEndpoint', 'readAuxText'], { URL });
        for (const [path, expected] of [['', '/v1'], ['/openai', '/openai/v1'], ['/v1/models','/v1'],
          ['/v2beta/chat/completions/', '/v2beta'], ['/v1/images/generations', '/v1']]) {
          const base = 'https://provider.invalid' + path;
          const proxy = phone.relayBaseURL({base});
          assert.equal(proxy, 'https://provider.invalid' + expected);
          assert.equal(api.normalizeOpenAiEndpoint(base, 'relay'), proxy + '/chat/completions');
        }
        for (const suffix of ['?', '#', '?a=1', '#x']) {
          const base = 'https://provider.invalid/v1' + suffix;
          assert.throws(() => phone.relayBaseURL({base}));
          assert.throws(() => api.normalizeOpenAiEndpoint(base, 'relay'));
        }
        assert.throws(() => api.readAuxText({error:{message:'failed'}}), /failed/);
        assert.equal(api.readAuxText({content:[{text:'a'}, 'b']}), 'ab');
      }
      const config = {model:'O3-mini', base:'https://provider.invalid', presetMode:'pick', tokens:777, testResult:{}};
      await phone.relayChat('system', [], config);
      assert.equal(body.max_completion_tokens, 777);
      assert.equal(body.temperature, undefined);
      assert.equal(body.messages[0].content.split('preset-marker').length, 2);
      assert.equal(config.testResult.presetInjected, true);
      phone.resolvePhoneHostPreset = async () => ({promptText:' '});
      await phone.relayChat('system', [], config);
      assert.equal(config.testResult.presetInjected, false);
    }
  });

  test('v5.5 copy fills only a draft, changing endpoint or mode discards the copied key', () => {
    const fields = {usePhoneApi:{checked:true}, independent:{}, modelChoice:{replaceChildren() {}},
      baseUrl:{}, model:{}, apiKey:{}, forward:{}};
    const form = {elements:fields, dataset:{jhmForm:'save-api'}, querySelector: () => ({})};
    for (const [name, field] of Object.entries(fields)) Object.assign(field, {form,name});
    const saved = {baseUrl:'https://own.invalid', model:'own', forward:'self'};
    const box = evaluate(memory, ['handleApiInput','handleDrawerClick','refreshApiSource','isLocalApiEndpoint'], {
      apiModelLookup:null, setStatus() {}, loadGlobalApi: () => saved,
      hostPage:{__jinhePhoneAuxApi:{available: () => true},
        __jinhePhoneChatApi:{chat:{base:'https://phone.invalid', key:'test-only', model:'phone', forward:'relay'}}},
    });
    const copy = () => box.handleDrawerClick({target:{closest: () => ({dataset:{jhm:'copy-phone-api'},form})}});
    copy();
    assert.equal(fields.apiKey.value, 'test-only');
    assert.equal(fields.forward.value, 'relay');
    assert.equal(fields.usePhoneApi.checked, false);
    box.handleApiInput({target:fields.baseUrl});
    assert.equal(fields.apiKey.value, '');
    copy();
    fields.usePhoneApi.checked = true;
    box.handleApiInput({target:fields.usePhoneApi});
    assert.equal(fields.apiKey.value, '');
    assert.equal(fields.model.value, 'own');
    assert.equal(fields.independent.disabled, true);
  });

  test('v5.5 native MVU, themes, vehicle management and legacy collapse preference', () => {
    const data = file.cards[0].data || file.cards[0];
    for (const name of ['[mvu_update]变量输出格式', '[mvu_update]变量更新规则']) {
      const entry = Object.values(data.character_book.entries).find(e => e.comment === name);
      for (const field of ['dating_count','partner_count','pregnancy_history','debt_status','insert','replace']) {
        assert.ok(entry.content.includes(field), field);
      }
    }
    for (const theme of ['iosglass','glass3d','obsidian']) assert.ok(after['status-ui'].includes('data-theme-pick="' + theme + '"'));
    const status = after['status-ui'];
    const setup = status.slice(status.indexOf('      const savedCast ='), status.indexOf('      if (castToggleBtn)'));
    for (const [value, open] of [[null,false], ['open',true], ['closed',false]]) {
      let actual;
      vm.runInNewContext(setup, {foldStore:{getItem: k => k === 'jinhe-hud-cast-panel' ? value : '1'}, setCastPanel:x => {actual=x;}});
      assert.equal(actual, open);
    }
    const store = {customVehicles:[]};
    const methods = universe.slice(universe.indexOf('    addCustomVehicle:'), universe.indexOf('    assignStaff:'));
    const vehicles = vm.runInNewContext('({' + methods + '})', {mutateWorld: fn => fn(store), makeId: () => 'custom',
      getAvailableVehicles: () => store.customVehicles, customVehicle: (id, input) => ({id,...input})});
    vehicles.addCustomVehicle({name:'新车'});
    assert.equal(store.activeVehicleId, 'custom');
    vehicles.removeCustomVehicle('custom');
    assert.equal(store.customVehicles.length, 0);
    assert.notEqual(store.activeVehicleId, 'custom');
  });

  test('v5.5 gazette locks before IDB, rejects stale floors and durable revisions and releases on completion', async () => {
    const store = {rev:1, gazettes:[]};
    let floor = 1, calls = 0, durable = null, advance = false;
    const box = evaluate(universe, ['generateCountyGazette'], {
      getChatScope: () => 'a', activeScope:'a', chatEpoch:1, disposed:false, requireActiveWorld: () => store,
      worldStores:new Map([['a', store]]), generatingGazetteScopes:new Set(), CHAT_CACHE_PREFIX:'cache',
      safeLsGet: () => null, safeJsonParse: () => null, getLastIdSafe: () => floor, clamp:x => x,
      readLatestCountyStat: () => ({scene:{day:1}}), buildGazettePromptFacts: () => ({cal:{day:1}}),
      readGlobalApiConfig: () => ({usePhoneApi:true}), idbGet: async () => durable,
      hostPage:{setTimeout, clearTimeout, __jinhePhoneAuxApi:{available: () => true, request: async () => {
        calls++; if (advance) floor++; return 'text';
      }}}, AbortController, parseGazetteReply: () => ({items:['ok']}), makeId: () => 'gz',
      normalizeWorldStore:x => x, persistWorld() {}, notifyListeners() {},
    });
    const pending = box.generateCountyGazette();
    const duplicate = box.generateCountyGazette();
    floor++;
    assert.match((await duplicate).error, /生成中/);
    assert.equal((await pending).ok, false);
    assert.equal(calls, 0);
    advance = true;
    assert.equal((await box.generateCountyGazette()).ok, false);
    assert.equal(store.gazettes.length, 0);
    advance = false;
    assert.equal((await box.generateCountyGazette()).ok, true);
    durable = {rev:2};
    assert.equal((await box.generateCountyGazette()).ok, false);
    assert.equal(calls, 2);
    assert.equal(box.generatingGazetteScopes.size, 0);
  });

  test('v5.5 Zod keeps custom names, clears stale built-ins and respects property names', () => {
    const code = after.zod.slice(after.zod.indexOf('  const id = state.scene.location_id;', after.zod.indexOf('export function settleCountyTurn')),
      after.zod.indexOf('  state.scene.zone_id = place?.zone', after.zod.indexOf('export function settleCountyTurn')));
    function move(id, name, property) {
      const state = {scene:{location_id:'custom_new', location_name:name}, player:{custom_property_offers:{custom_new:{property}}}};
      new vm.Script(code).runInNewContext({ state, before:{scene:{location_id:id, location_name:name}},
        countyRegisteredPlace: key => key === 'park' ? {name:'公园'} : null, place:null, shortFact:x => x || '' });
      return state.scene.location_name;
    }
    assert.equal(move('custom_old', '小院'), '小院');
    assert.equal(move('park', '公园'), 'custom_new');
    assert.equal(move('custom_old', 'custom_old'), 'custom_new');
    assert.equal(move('custom_old', '小院', '新居'), '新居');
  });
}

