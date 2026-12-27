import test from 'node:test';
import { cardPath as v55Path, hasCard as hasV55 } from './v55-card.mjs';
import { decodeCard, patchCard } from '../scripts/v55.mjs';
import { applyStrict } from '../scripts/strict.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = path => fs.readFileSync(resolve(root, path), 'utf8').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
const cardPath = resolve(process.env.JINHE_V43_CARD || 'D:/Download/金河县的精神小妹们v4.3.json');
const card = fs.existsSync(cardPath) ? JSON.parse(read(cardPath)) : null;
const cardTest = (name, fn) => test(name, { skip: !card && '缺少 v4.3 原卡，请设置 JINHE_V43_CARD' }, fn);
const baseline = JSON.parse(read('patches/v4.3/baseline.json'));
const names = { 'phone-host': '九号随身机', 'memory-console': '记忆与控制台', universe: '宇宙内核' };

const scripts = {};
if (card) for (const [id, short] of Object.entries(names)) {
  const name = '金河县 · ' + short;
  const record = card.data.extensions.tavern_helper.scripts.find(s => s.name === name);
  let source = record.content.replaceAll('\r\n', '\n');
  assert.equal(createHash('sha256').update(source).digest('hex'), baseline.scripts[name]);
  if (id === 'phone-host') {
    assert.match(source, /^const phoneHtml=(".*");$/m);
    source = source.replace(/^const phoneHtml=(".*");$/m, 'const phoneHtml=__JINHE_EMBEDDED_HTML__;');
  }
  const filename = name + (id === 'phone-host' ? '.host.js' : '.js');
  scripts[id] = applyStrict(source, read('patches/v4.3/' + id + '.patch'), 'scripts/' + filename);
  test(id + ' applies exactly at baseline offsets and compiles', () => new vm.Script(scripts[id], { filename }));
}


const API = 'jinhe-phone-api-settings-v1';
const META = 'jinhe_phone_sync_meta_v2';
const OWN = 'jinhe-memory-global-api-v1';
const THEME = 'jinhe-phone-theme';
const config = (model, extra = {}) => JSON.stringify({ chat: {
  base: 'https://provider.invalid/v1/', model, forward: 'relay', key: 'device-only', ...extra,
} });
const tick = () => new Promise(resolve => setImmediate(resolve));
const phoneRecord = card?.data.extensions.tavern_helper.scripts.find(s => s.name === '金河县 · 九号随身机');
const phoneHtml = card && applyStrict(JSON.parse(/^const phoneHtml=(".*");$/m.exec(phoneRecord.content)[1]).replaceAll('\r\n', '\n'),
  read('patches/v4.3/phone-ui.patch'), 'scripts/phoneHtml.html');

const phones = [];
if (card) phones.push({ version: 'v4.3', scripts, phoneHtml });
if (hasV55) {
  const [v55] = decodeCard(fs.readFileSync(v55Path)).cards;
  patchCard(v55);
  const host = (v55.data || v55).extensions.tavern_helper.scripts.find(s => s.name === '金河县 · 九号随身机').content;
  phones.push({ version: 'v5.5', scripts: { 'phone-host': host },
    phoneHtml: JSON.parse(/^const phoneHtml=(".*");$/m.exec(host)[1]) });
}

function phoneTest(name, run) {
  if (!phones.length) test.skip(name, run);
  for (const phone of phones) test(phone.version + ' ' + name, () => run(phone));
}

function memoryStorage(initial, backing, onWrite) {
  class Storage {
    values = backing || new Map(Object.entries(initial));
    get length() { return this.values.size; }
    key(index) { return [...this.values.keys()][index]; }
    getItem(key) { return this.values.get(key) ?? null; }
    setItem(key, value) {
      this.beforeWrite?.(key, String(value));
      const oldValue = this.getItem(key), newValue = String(value);
      this.values.set(key, newValue);
      if (oldValue !== newValue) onWrite?.({ key, oldValue, newValue });
    }
    removeItem(key) {
      this.beforeWrite?.(key, null);
      const oldValue = this.getItem(key);
      this.values.delete(key);
      if (oldValue !== null) onWrite?.({ key, oldValue, newValue: null });
    }
  }
  return new Storage();
}

// Requests run in order. Writes become visible together on commit, and abort discards them.
function database(initial = {}, state = 'ready') {
  const db = {
    rows: new Map(Object.entries(initial)), state, opens: 0, closes: 0, active: 0, peak: 0,
    open() {
      this.opens++;
      const open = {};
      queueMicrotask(() => {
        if (db.state === 'legacy') return open.onupgradeneeded({ target: { transaction: { abort() {} } } });
        if (db.state === 'blocked') return open.onblocked();
        if (db.state === 'error') return open.onerror();
        open.result = {
          close: () => db.closes++,
          objectStoreNames: { contains: () => db.state !== 'no-store' },
          transaction(_, mode) {
            db.peak = Math.max(db.peak, ++db.active);
            let staged;
            const tasks = [];
            let aborted = false;
            const tx = {
              abort() { aborted = true; },
              objectStore() {
                const request = getter => {
                  const req = {};
                  tasks.push(() => {
                    if (db.state === 'read-error') { req.onerror?.(); tx.abort(); return; }
                    req.result = getter();
                    req.onsuccess?.();
                  });
                  return req;
                };
                return {
                  get: key => request(() => staged.get(key)),
                  getAllKeys: () => request(() => [...staged.keys()]),
                  put: (value, key) => { assert.equal(mode, 'readwrite'); tasks.push(() => staged.set(key, value)); },
                  delete: key => { assert.equal(mode, 'readwrite'); tasks.push(() => staged.delete(key)); },
                };
              },
            };
            queueMicrotask(() => {
              staged = new Map(db.rows);
              db.beforeReads?.();
              for (const task of tasks) { if (!aborted) task(); }
              db.beforeCommit?.(mode);
              db.active--;
              if (aborted || db.state === 'abort') return tx.onabort?.();
              if (mode === 'readwrite') db.rows = staged;
              tx.oncomplete?.();
            });
            return tx;
          },
        };
        open.onsuccess();
      });
      return open;
    },
  };
  return db;
}

function settings({ db = database({}, 'legacy'), local = {}, shared = {}, profile = {}, storage } = {}) {
  const ls = storage || memoryStorage(local), listeners = {};
  const events = new EventTarget();
  const store = { version: 2, shared, profiles: { local: profile, remote: {} } };
  const server = {};
  const ctx = { extensionSettings: { jinhe_phone_sync_v1: store },
    saveSettings() { server.saved = structuredClone(store); } };
  const box = { localStorage: ls, Storage: ls.constructor, indexedDB: db, location: { hostname: 'localhost' },
    console: { warn() {} }, URL, setTimeout: () => 1, clearTimeout() {},
    SillyTavern: { getContext: () => ctx }, document: { documentElement: {}, querySelectorAll: () => [] },
    CustomEvent, dispatchEvent: events.dispatchEvent.bind(events), removeEventListener: events.removeEventListener.bind(events),
    addEventListener(type, cb) { listeners[type] = cb; events.addEventListener(type, cb); },
    MutationObserver: class { constructor(cb) { listeners.mutations = cb; } observe() {} },
  };
  vm.runInNewContext(read('integrations/jinhe-phone-settings-sync/index.js'), box);
  return { sync: box.__JINHE_PHONE_SYNC__, box, store, db, ls, ctx, server, listeners, meta: () => JSON.parse(ls.getItem(META) || '{}') };
}

test('startup and queued pulls resolve each key against its authoritative storage', async () => {
  const db = database({ [API]: { value: JSON.parse(config('idb')) } });
  const e = settings({ db, local: { [API]: config('legacy'), [THEME]: 'local', [META]: JSON.stringify({ [API]: 20, [THEME]: 20 }) },
    profile: { [API]: { value: config('old-server'), updatedAt: 10 } }, shared: { [THEME]: { deleted: true, updatedAt: 10 } } });
  await Promise.all([e.sync.whenReady(), e.sync.forcePullServer(), e.sync.forcePushLocal()]);
  assert.equal(db.peak, 1);
  assert.equal(e.box.__jinhePhoneChatApi.chat.model, 'idb');
  assert.equal(e.box.__jinhePhoneChatApi.chat.base, 'https://provider.invalid/v1');
  assert.equal(e.box.__jinhePhoneChatApi.chat.key, 'device-only');
  assert.equal(e.store.shared[THEME].value, 'local');
  assert.equal(JSON.parse(e.store.profiles.local[API].value).chat.key, undefined);
  assert.equal(JSON.parse(e.store.profiles.local[API].value).chat.model, 'idb');
  assert.equal(e.meta()[API].source, 'idb');
  assert.equal(e.meta()[THEME].source, 'ls');
});

test('equal timestamps choose server on LS and IDB, newer local deletions survive', async () => {
  for (const [key, source] of [[THEME, 'ls'], ['jinhe-phone-themes-v1', 'idb']]) {
    const e = settings({ db: database(source === 'idb' ? { [key]: 'idb' } : {}),
      local: { [key]: 'ls', [META]: JSON.stringify({ [key]: 20 }) }, shared: { [key]: { value: 'tie', updatedAt: 20 } } });
    await e.sync.whenReady();
    assert.equal(source === 'idb' ? e.db.rows.get(key) : e.ls.getItem(key), 'tie');
    if (source === 'ls') e.ls.removeItem(key);
    else { e.db.rows.delete(key); e.sync.onStorageWrite(key, null); }
    await e.sync.whenReady();
    assert.equal(e.meta()[key].deleted, true);
    e.store.shared[key] = { value: 'obsolete', updatedAt: 10 };
    await e.sync.forcePullServer();
    assert.equal(e.store.shared[key].deleted, true);
    assert.equal(source === 'ls' ? e.ls.getItem(key) : e.db.rows.get(key) ?? null, null);
  }
});

test('forcePushLocal keeps IDB tombstones, distinguishes untracked absence and legacy timestamps', async () => {
  const db = database(), e = settings({ db, local: { [API]: config('stale'), [META]: JSON.stringify({ [API]: { updatedAt: 20, deleted: true } }) },
    profile: { [API]: { value: config('remote'), updatedAt: 10 } } });
  await e.sync.whenReady();
  await e.sync.forcePushLocal();
  assert.equal(e.store.profiles.local[API].deleted, true);
  assert.equal(db.rows.get(META + ':' + API).deleted, true);
  assert.equal(e.box.__jinhePhoneChatApi, null);
  const fresh = settings({ db: database(), local: { [API]: config('stale') }, profile: { [API]: { value: config('remote'), updatedAt: 10 } } });
  await fresh.sync.whenReady();
  assert.equal(JSON.parse(fresh.db.rows.get(API)).chat.model, 'remote');
  assert.equal(fresh.box.__jinhePhoneChatApi.chat.key, 'device-only');
});

test('empty, oversized and malformed records suppress legacy seeds and credential leaks', async () => {
  const big = 'jinhe-phone-image-presets-v1', empty = 'jinhe-phone-themes-v1';
  const e = settings({ db: database({ [API]: '{broken credentials', [empty]: '', [big]: 'x'.repeat(524289) }),
    local: { [API]: config('legacy'), [empty]: 'old', [big]: 'old' } });
  await e.sync.whenReady();
  await e.sync.forcePushLocal();
  assert.equal(e.store.shared[empty].value, '');
  assert.equal(e.store.shared[big], undefined);
  assert.equal(e.store.profiles.local[API], undefined);
  e.ls.setItem(THEME, 'ordinary');
  await e.sync.whenReady();
  assert.equal(e.store.shared[THEME].value, 'ordinary');
});

test('open, blocked, request and commit failures abort pushes and preserve published state', async () => {
  const e = settings({ db: database({ [API]: config('trusted') }), local: { [API]: config('stale') } });
  await e.sync.whenReady();
  const snapshot = JSON.stringify([e.meta(), e.store, e.box.__jinhePhoneChatApi, e.box.__jinhePhoneChatApiExtVer]);
  for (const failure of ['error', 'blocked', 'read-error', 'abort']) {
    e.db.state = failure;
    assert.equal(await e.sync.forcePushLocal(), 0);
    assert.equal(JSON.stringify([e.meta(), e.store, e.box.__jinhePhoneChatApi, e.box.__jinhePhoneChatApiExtVer]), snapshot);
  }
  e.store.profiles.local[API] = { deleted: true, updatedAt: Date.now() + 100 };
  assert.equal(await e.sync.forcePullServer(), false);
  assert.equal(e.db.rows.get(API), config('trusted'));
});

test('commit rechecks meta, bucket and cache revision and merges independent changes', async () => {
  const changed = 'jinhe-phone-themes-v1', stable = 'jinhe-phone-custom-places-v1';
  const e = settings({ db: database({ [API]: config('snapshot'), [changed]: 'old', [stable]: 'keep' }) });
  e.db.beforeCommit = () => {
    delete e.db.beforeCommit;
    e.ls.setItem(META, JSON.stringify({ [changed]: 999, other: 42 }));
    e.store.profiles.local[API] = { value: config('other-writer', { key: '' }), updatedAt: 99 };
    e.box.__jinhePhoneChatApiExtVer = 30;
    e.box.__jinhePhoneChatApi = { chat: { model: 'new-cache' } };
  };
  await e.sync.whenReady();
  assert.equal(e.meta()[changed], 999);
  assert.equal(e.meta().other, 42);
  assert.equal(e.meta()[stable].source, 'idb');
  assert.equal(e.store.shared[changed], undefined);
  assert.equal(JSON.parse(e.store.profiles.local[API].value).chat.model, 'other-writer');
  assert.equal(e.box.__jinhePhoneChatApi.chat.model, 'new-cache');
  assert.equal(e.box.__jinhePhoneChatApiExtVer, 30);
});

test('only authoritative writes and current cross-tab events publish the API cache', async () => {
  const e = settings({ db: database({ [API]: config('first') }) });
  await e.sync.whenReady();
  const old = e.box.__jinhePhoneChatApiExtVer;
  e.ls.setItem(API, config('old-ls'));
  e.ls.removeItem(API);
  e.db.rows.set(API, config('latest'));
  e.sync.onStorageWrite(API, config('latest'), 'idb');
  e.ls.setItem(API, config('stale-again'));
  await e.sync.whenReady();
  assert.equal(e.box.__jinhePhoneChatApi.chat.model, 'latest');
  assert.equal(e.box.__jinhePhoneChatApiExtVer, old + 1);
  const legacy = settings();
  await legacy.sync.whenReady();
  legacy.ls.setItem(API, config('ls'));
  await legacy.sync.whenReady();
  const ver = legacy.box.__jinhePhoneChatApiExtVer;
  legacy.listeners.storage({ storageArea: legacy.ls, key: API, newValue: null });
  await legacy.sync.whenReady();
  assert.equal(legacy.box.__jinhePhoneChatApiExtVer, ver);
  legacy.ls.values.delete(API);
  const oldValue = legacy.ls.getItem(META);
  legacy.ls.setItem(META, JSON.stringify({ [API]: { source: 'ls', origin: 'other', updatedAt: legacy.meta()[API].updatedAt + 1, deleted: true } }));
  legacy.listeners.storage({ storageArea: legacy.ls, key: META, oldValue, newValue: legacy.ls.getItem(META) });
  await legacy.sync.whenReady();
  assert.equal(legacy.box.__jinhePhoneChatApi, null);
  assert.equal(legacy.meta()[API].deleted, true);
});

test('streamed text and leaves skip scans, nested matching iframes get a load hook', async () => {
  const e = settings();
  await e.sync.whenReady();
  const frame = { nodeType: 1, tagName: 'IFRAME', jinhePhoneBridge: {}, contentWindow: {}, addEventListener(t, f) { this[t] = f; } };
  let scans = 0;
  e.listeners.mutations([{ target: { id: 'chat' }, addedNodes: [
    { nodeType: 3 }, { nodeType: 1, childElementCount: 0, querySelectorAll() { assert.fail('scanned a leaf'); } },
    { nodeType: 1, childElementCount: 1, getElementsByTagName(tag) { scans++; assert.equal(tag, 'iframe'); return [frame, { tagName: 'IFRAME' }]; } },
  ] }]);
  assert.equal(scans, 1);
  assert.equal(frame.contentWindow.SillyTavern, e.box.SillyTavern);
  frame.contentWindow = {};
  frame.load();
  assert.equal(frame.contentWindow.SillyTavern, e.box.SillyTavern);
});


// Evaluate the declarations from the strictly patched scripts; stub only their browser/Tavern dependencies.
function declaration(source, name) {
  const match = new RegExp('^( *)(?:async )?function ' + name + '\\(', 'm').exec(source);
  assert.ok(match, name);
  const end = source.indexOf('\n' + match[1] + '}', match.index);
  assert.notEqual(end, -1);
  return source.slice(match.index, end + match[1].length + 2);
}

function cardRuntime(id, db, initial = {}, worlds = database()) {
  const isMemory = id === 'memory-console', source = scripts[id];
  const hostPage = { indexedDB: { open: (name, ...args) => (name === 'world-test' ? worlds : db).open(name, ...args) }, localStorage: memoryStorage(initial),
    SillyTavern: { getContext: () => ({ getRequestHeaders: () => ({ 'test-csrf': 'from-tavern' }) }) } };
  const requests = [], delays = [], store = { scopeKey: 'A', rev: 1, gazettes: [], settings: { provider: 'custom' } };
  const box = { hostPage, URL, getChatScope: () => 'A', activeScope: 'A', GLOBAL_API_STORAGE_KEY: OWN, requireActiveWorld: () => store,
    getLastIdSafe: () => 5, readLatestCountyStat: () => ({}),
    buildGazettePromptFacts: () => ({ cal: { day: 1 }, userContent: 'public facts' }), makeId: () => 'issue',
    notifyListeners() {}, persistWorld() {}, renderDrawer() {}, setStatus(msg, tone) { if (tone === 'err') throw Error(msg); },
    AbortSignal: { timeout(ms) {
      delays.push(ms);
      const ctl = new AbortController();
      if (box.expire) setImmediate(() => ctl.abort(Error('deadline')));
      return ctl.signal;
    } },
    FormData: class { constructor(form) { this.form = form; } get(k) { return this.form.elements[k]?.value; } },
  };
  hostPage.fetch = async (url, opts) => {
    requests.push({ url, opts, body: JSON.parse(opts.body) });
    if (box.expire) return new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(opts.signal.reason)));
    return { ok: true, json: async () => box.response };
  };
  const common = ['safeJsonParse','safeLsGet','normalizeApiBase','isLocalApiEndpoint','extractPhoneChatApi',
    'readIdbRecordState','loadPhoneChatApi','relayBaseURL','refreshPhoneChatApi','readPhoneChatApi','requestCustomChat','normalizeOpenAiEndpoint'];
  const specific = isMemory
    ? ['clampInt','safeLsSet','loadGlobalApi','saveGlobalApi','callSummaryModel','showApiDraft','handleDrawerChange','handleDrawerClick','handleDrawerSubmit']
    : ['safeLsSet','openIdb','idbGet','idbPut','trimText','cleanText','readGlobalApiConfig','generateCountyGazette','parseGazetteReply'];
  Object.assign(box, { CHAT_CACHE_PREFIX: 'jinhe-universe-chat-v1:', IDB_NAME: 'world-test', IDB_STORE: 'worlds' });
  vm.runInNewContext('let idbPromise, cachedPhoneChatApi = null, phoneApiRefresh = null, phoneIdbOwned = false, isGazetteGenerating = false;\n' +
    [...common, ...specific].map(name => declaration(source, name)).join('\n'), box);
  box.engine = { updateGlobalApi: box.saveGlobalApi };
  return { box, db, hostPage, requests, delays, store, invoke: () => isMemory
    ? box.callSummaryModel(store, 'system message', 'input message') : box.generateCountyGazette() };
}

for (const id of ['memory-console', 'universe']) {
  const isMemory = id === 'memory-console';
  cardTest(id + ' distinguishes legacy, missing, disabled and failed reads without transient LS publication', async () => {
    for (const state of ['legacy', 'no-store']) {
      const { box, hostPage } = cardRuntime(id, database({}, state), { [API]: config('legacy') });
      assert.equal(box.readPhoneChatApi(), null);
      assert.equal((await box.refreshPhoneChatApi()).model, 'legacy');
      hostPage.localStorage.setItem(META, JSON.stringify({ [API]: { updatedAt: 20, deleted: true } }));
      assert.equal(await box.refreshPhoneChatApi(), null);
    }
    const { box, db, hostPage } = cardRuntime(id, database({ [API]: { value: config('trusted') } }), { [API]: config('obsolete') });
    assert.equal((await box.refreshPhoneChatApi()).model, 'trusted');
    for (const fail of ['error','blocked','read-error','abort']) {
      db.state = fail;
      assert.equal((await box.refreshPhoneChatApi()).model, 'trusted');
    }
    db.state = 'ready';
    for (const record of [undefined, {}, '', config('off', { forward: 'host' })]) {
      if (record === undefined) db.rows.delete(API);
      else db.rows.set(API, record);
      assert.equal(await box.refreshPhoneChatApi(), null);
      assert.equal(hostPage.__jinhePhoneChatApi, null);
    }
    db.state = 'legacy';
    assert.equal(await box.refreshPhoneChatApi(), null);
  });

  cardTest(id + ' relay preserves messages, routing, model-specific limits and text response formats', async () => {
    const e = cardRuntime(id, database());
    for (const model of ['standard', 'o3-mini']) {
      e.db.rows.set(API, config(model, { base: 'https://provider.invalid/v1/chat/completions/' }));
      const text = isMemory ? 'summary' : '{"headline":"issue","items":["one"]}';
      e.box.response = model === 'standard' ? { choices: [{ text }] }
        : { choices: [{ message: { content: [{ type: 'text', text: text.slice(0, 3) }, { type: 'text', text: text.slice(3) }] } }] };
      const result = await e.invoke();
      assert.equal(isMemory ? result : result.issue?.items[0], isMemory ? 'summary' : 'one', result.error);
      const { url, opts, body } = e.requests.at(-1);
      assert.equal(url, '/api/backends/chat-completions/generate');
      assert.equal(opts.headers['test-csrf'], 'from-tavern');
      assert.equal(opts.credentials, 'same-origin');
      assert.equal(opts.redirect, 'error');
      assert.equal(opts.signal.aborted, false);
      assert.equal(e.delays.at(-1), 45000);
      assert.equal(body.reverse_proxy, 'https://provider.invalid/v1');
      assert.equal(body.proxy_password, 'device-only');
      assert.equal(body.chat_completion_source, 'openai');
      assert.equal(body.stream, false);
      assert.equal(body.model, model);
      assert.equal(body.messages[0].role, 'system');
      if (isMemory) assert.equal(body.messages[0].content, 'system message');
      else assert.match(body.messages[0].content, /县城早报/);
      assert.equal(body.messages[1].content, isMemory ? 'input message' : 'public facts');
      const tokens = isMemory ? 1200 : 450;
      assert.equal(body.max_tokens, model === 'standard' ? tokens : undefined);
      assert.equal(body.temperature, model === 'standard' ? (isMemory ? 0.3 : 0.7) : undefined);
      assert.equal(body.max_completion_tokens, model === 'standard' ? undefined : tokens);
    }
    e.db.rows.set(API, config('direct', { forward: 'self' }));
    e.box.response = { choices: [{ message: { content: 'text' } }] };
    await e.invoke();
    assert.equal(e.requests.at(-1).url, 'https://provider.invalid/v1/chat/completions');
    assert.equal(e.requests.at(-1).opts.headers.Authorization, 'Bearer device-only');
  });

  cardTest(id + ' surfaces HTTP 200 errors, missing Tavern headers and deadline aborts', async () => {
    const e = cardRuntime(id, database({ [API]: config('model') }));
    const check = async pattern => {
      if (isMemory) await assert.rejects(e.invoke(), pattern);
      else assert.match((await e.invoke()).error, pattern);
    };
    e.box.response = { error: { message: 'upstream busy' } };
    await check(/upstream busy/);
    const st = e.hostPage.SillyTavern;
    delete e.hostPage.SillyTavern;
    await check(/getRequestHeaders/);
    assert.equal(e.requests.length, 1);
    e.hostPage.SillyTavern = st;
    e.box.expire = true;
    await check(/deadline/);
    assert.equal(e.delays.at(-1), 45000);
  });
}

cardTest('gazette locks before reading IDB and releases on validation errors and completion', async () => {
  const e = cardRuntime('universe', database());
  const first = e.invoke();
  assert.match((await e.invoke()).error, /生成中/);
  assert.match((await first).error, /尚未配置/);
  e.db.rows.set(API, config('ok'));
  e.box.response = { content: 'news' };
  const second = e.invoke();
  assert.match((await e.invoke()).error, /生成中/);
  assert.equal((await second).ok, true);
  assert.equal(e.store.gazettes.length, 1);
  assert.equal(e.requests.length, 1);
});

cardTest('drawer handlers restore the independent bundle and copy editable drafts without saving secrets across modes', async () => {
  const e = cardRuntime('memory-console', database({ [API]: config('phone') }),
    { [OWN]: JSON.stringify({ baseUrl: 'https://own.invalid', model: 'own', apiKey: 'independent', forward: 'self' }) });
  const { box } = e;
  await box.refreshPhoneChatApi();
  const hint = {}, fields = {}, form = { elements: fields, dataset: { jhmForm: 'save-api' },
    isConnected: true, querySelector: () => hint, closest() { return this; } };
  for (const name of ['usePhoneApi','baseUrl','model','apiKey','forward']) fields[name] = { name, form };
  const toggle = checked => { fields.usePhoneApi.checked = checked; box.handleDrawerChange({ target: fields.usePhoneApi }); };
  const submit = () => box.handleDrawerSubmit({ target: form, preventDefault() {} });
  toggle(true);
  assert.equal(fields.apiKey.readOnly, true);
  assert.match(hint.textContent, /Key 取自手机设置.*酒馆代发/);
  fields.apiKey.value = 'ignored-readonly';
  submit();
  assert.equal(JSON.parse(e.hostPage.localStorage.getItem(OWN)).apiKey, 'independent');
  toggle(false);
  assert.equal(fields.baseUrl.value, 'https://own.invalid');
  assert.equal(fields.model.value, 'own');
  for (const field of ['model','baseUrl','apiKey']) assert.equal(fields[field].readOnly, false);
  assert.equal(fields.forward.disabled, false);
  const button = { dataset: { jhm: 'sync-phone-api' }, closest: () => form };
  box.handleDrawerClick({ target: { closest: () => button } });
  await tick();
  assert.equal(fields.usePhoneApi.checked, false);
  assert.equal(fields.forward.value, 'relay');
  assert.equal(fields.apiKey.value, 'device-only');
  assert.equal(JSON.parse(e.hostPage.localStorage.getItem(OWN)).baseUrl, 'https://own.invalid');
  fields.model.value = 'edited';
  fields.apiKey.value = '';
  submit();
  const saved = box.loadGlobalApi();
  assert.equal(saved.model, 'edited');
  assert.equal(saved.apiKey, '');
  assert.equal(saved.forward, 'relay');
  assert.equal(saved.source, 'own');
});


phoneTest('phone host commits the deletion marker with the record and refuses stale migration after restart', async ({ scripts }) => {
  const db = database({ [API]: config('v43') });
  const ls = memoryStorage({ [API]: config('stale') });
  const notifications = [];
  const page = { indexedDB: db, localStorage: ls, sessionStorage: memoryStorage({}),
    __JINHE_PHONE_SYNC__: { onStorageWrite: (...args) => notifications.push(args) } };
  const makeStorage = vm.runInNewContext('(' + declaration(scripts['phone-host'], 'createJinhePhoneStorage') + ')');
  const host = makeStorage(page, assert.fail);
  await host.prepare();
  assert.equal(host.getItem(API), config('v43'));
  await host.setItem(API, config('new'));
  assert.equal(page.__jinhePhoneChatApi.chat.base, 'https://provider.invalid/v1');
  assert.equal(page.__jinhePhoneChatApi.chat.forward, 'relay');
  await host.removeItem(API);
  assert.equal(db.rows.get(META + ':' + API).deleted, true);
  assert.equal(db.rows.has(API), false);
  assert.deepEqual(notifications.at(-1).slice(0,3), [API, null, 'idb']);
  assert.equal(notifications.at(-1)[3].origin, db.rows.get(META + ':' + API).origin);
  const fresh = makeStorage(page, assert.fail);
  await fresh.prepare();
  assert.equal(fresh.isApiSettingsDeleted(), true);
  assert.equal(fresh.getItem(API), null);
  assert.equal(db.rows.has(API), false);
  assert.equal(page.__jinhePhoneChatApi, null);
});

test('v5.5 auxiliary API rechecks IDB before send and clears deleted credentials', {skip: !hasV55}, async () => {
  const { scripts } = phones.find(p => p.version === 'v5.5');
  const source = scripts['phone-host'];
  const db = database({ [API]: config('first', {remember:true}) });
  const hostPage = { indexedDB: db, localStorage: memoryStorage({ [OWN]: JSON.stringify({usePhoneApi:true}) }) };
  const phoneStorage = createHost(scripts, hostPage);
  await phoneStorage.prepare();
  const sent = [];
  const box = { URL, hostPage, phoneStorage, disposed:false, phoneStoryScope: () => ({chat:'A',character:'C'}),
    relayChat: (_, messages, cfg) => sent.push(cfg.model) };
  vm.runInNewContext(['readPhoneAuxConfig','parseBase','relayBaseURL'].map(name => declaration(source,name)).join('\n') +
    '\n' + source.slice(source.indexOf('const phoneAuxApi ='), source.indexOf('const jinheSesePrefix')) +
    '\nthis.api = phoneAuxApi;', box);
  assert.equal(box.api.describe().model, 'first');
  db.rows.set(API, config('second', {remember:true}));
  await box.api.request('system','message');
  assert.deepEqual(sent, ['second']);
  db.rows.delete(API);
  await assert.rejects(box.api.request('system','message'), /九号机/);
  assert.equal(box.api.available(), false);
  assert.equal(hostPage.__jinhePhoneChatApi, null);
  assert.deepEqual(sent, ['second']);
});

phoneTest('journal prioritizes recent contacts, caps exactly at 30000 and preserves insertion order', ({ scripts }) => {
  const encode = vm.runInNewContext('(' + declaration(scripts['phone-host'], 'encodeSeseJournal') + ')');
  for (const contacts of [29998, 30000, 30001]) {
    const done = new Set(['line:first', 'contact:0', 'line:middle']);
    for (let i = 1; i < contacts; i++) done.add('contact:' + i);
    done.add('line:last');
    const result = JSON.parse(encode(done));
    assert.equal(result.length, 30000);
    assert.deepEqual(result.filter(x => x.startsWith('line:')), contacts < 30000 ? ['line:middle','line:last'] : []);
    assert.equal(result[0], contacts > 30000 ? 'contact:1' : 'contact:0');
    assert.deepEqual(result, [...done].filter(Set.prototype.has.bind(new Set(result))));
  }
});

phoneTest('visibility listener immediately replays a bounded backlog in both directions and destroy unregisters it', async ({ scripts }) => {
  const source = scripts['phone-host'], listeners = new Map(), calls = [], written = [];
  const hostDocument = { hidden: false,
    addEventListener(k, v) { assert.equal(k, 'visibilitychange'); listeners.set(v, v); },
    removeEventListener(k, v) { assert.equal(k, 'visibilitychange'); assert.ok(listeners.delete(v)); } };
  const scope = { chat: 'scope', character: 'card' }, data = { friends: ['p'], knownIds: ['p'], presentIds: [], people: { p: { name: '测试' } } };
  const year = { archive: [{ chats: { p: [] } }] }, remote = [];
  const storage = memoryStorage({ archive: JSON.stringify(year) });
  const adapter = { revision: () => 1,
    read(_, names, limit) {
      calls.push(limit);
      return { friends: ['测试'], conversations: [{ name: '测试', messages: remote.slice(-limit) }] };
    },
    async append(_, updates) { for (const u of updates) { assert.ok(u.messages.length <= 250); written.push(...u.messages); } return true; },
  };
  const box = { hostDocument, hostPage: { document: hostDocument, __jinheSeseAdapter164: adapter, addEventListener() {}, removeEventListener() {} },
    window: { setInterval(cb, ms) { assert.equal(ms, 3000); box.timer = cb; return 17; }, clearTimeout() {} },
    clearInterval(id) { assert.equal(id, 17); box.cleared = true; }, namespace: 'host', disposed: false, generationActive: false,
    phoneStoryScope: () => scope, preparePhoneStorage: async () => {}, phoneStorageKey: () => 'archive', phoneStorage: Object.assign(storage, { dispose() {} }),
    rawSnapshot: () => ({ signature: 'current', kernel: { project: () => data }, data: { stat_data: {} } }),
    SillyTavern: { getContext: () => ({ chat: [{ variables: [{ stat_data: {} }] }] }) },
    activeFrame: null, clearPhoneStoryPrompt() {}, inboxTimer: 1, close() {}, shell: { remove() {} }, subscriptions: [],
    mountShell() {}, bindLauncherDrag() {}, hostNotice: { addEventListener() {} }, bar: { querySelector: () => ({ addEventListener() {} }) },
    bindDrag() {}, fitDrawer() {}, on() {}, getButtonEvent() {}, title: '', open() {}, tavern_events: {}, sendUpdate() {},
    injectPhoneStory() {}, schedulePhoneInbox() {}, console,
    globalTimeApi: {}, phoneAuxApi: {}, resolvePhoneCustomPlace() {}, jinheRecordDiag() {},
    mountJinheFeatures() {}, mountJinheStoryImages() {}, stopJinheFeatures() {}, hideInboxNotice() {},
    panel: {hidden:true}, syncPhoneVisibility() {}, injectJinhePlays() {}, clearJinhePlaysAfterReply() {},
  };
  // Run the actual startup callback, timer, visibility handler, planner, writer and cleanup.
  const start = source.indexOf('$(async()=>{');
  const end = source.indexOf("window.addEventListener('pagehide'", start);
  box.$ = cb => { box.mounted = cb(); };
  vm.runInNewContext(source.slice(source.indexOf('const jinheSesePrefix'), source.indexOf('function phoneStoryScope()')) +
    '\n' + declaration(source, 'destroy') + '\n' + source.slice(start, end), box);
  await box.mounted;
  await box.timer();
  assert.deepEqual(calls, [Number.MAX_SAFE_INTEGER]);
  hostDocument.hidden = true;
  for (let i = 0; i < 350; i++) {
    year.archive[0].chats.p.push({ id: 'n' + i, role: 'user', at: i, text: 'from nine' });
    remote.push({ id: 's' + i, from: 'me', ts: i, content: 'from companion', type: 'text' });
  }
  storage.setItem('archive', JSON.stringify(year));
  await box.timer();
  assert.deepEqual(calls, [Number.MAX_SAFE_INTEGER]);
  hostDocument.hidden = false;
  for (const listener of listeners.values()) listener();
  await tick();
  assert.deepEqual(calls, [Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER]);
  assert.equal(written.length, 350);
  assert.equal(JSON.parse(storage.getItem('archive')).archive[0].chats.p.length, 700);
  assert.ok(JSON.parse(storage.getItem('archive:sese-sync-v1')).includes('line:sese:p:jinhe_nine_n0'));
  box.destroy();
  assert.equal(listeners.size, 0);
  assert.equal(box.cleared, true);
});

test('companion and injected ledger guard recognize the same supported avatar names', () => {
  const companion = vm.runInNewContext('(' + declaration(read('integrations/sese-phone-1308.js'), 'isSupportedJinheAvatar') + ')');
  // Execute the real injection with a small bundle containing the required unique anchors.
  const source = read('scripts/apply.mjs');
  const guardInput = 'v();const u=qe(o),f=[];for(const e of r){const t=Fe(o,e);';
  const bundle = 'function Fe(e,t){} function run(){' + guardInput + '}return {source:n,ops:r,changedTables:m,atTime:t()};}';
  const item = { id: '5fb341e7-cb20-433a-868b-b2fadd06caa5', content: 's.textContent = ' + JSON.stringify(bundle) + ';' };
  const sha = value => createHash('sha256').update(value).digest('hex');
  const inject = vm.runInNewContext('(' + declaration(source, 'applyLedger') + ')', {
    json: () => item, lf: value => value, sha, baseline: new Proxy({}, { get: () => sha(item.content) }), vm,
    read, root: '.', join: (...parts) => parts.join('/'),
  });
  const generated = JSON.parse(inject('fixture').content.slice('s.textContent = '.length, -1));
  new vm.Script(generated);
  const condition = /const guard=(.*?) \? jinheBirthdayGuard/.exec(generated)[1];
  const ledger = vm.runInNewContext("(name,n='ai') => {const c={characterId:name}; return " + condition + ';}');
  const cases = [
    ['v4.3 · 九号随身机.png', true], ['v4.3.png', false], ['金河县的精神小妹们v4.3.png', true], ['金河县的精神小妹们v4.3 · 九号随身机.png', true],
    ['金河县的精神小妹们v2.0 · 九号随身机（九号机数据库版）.png', true], ['金河县的精神小妹们v1.6.4 · 九号随身机.png', true],
    ['金河县的精神小妹们v6.1 · 统一经济.png', true],
    ['金河县的精神小妹们v4..x · 九号随身机.png', false], ['金河县的精神小妹们v4.3-other · 九号随身机.png', false],
    ['金河县的精神小妹们v4.3 · 九号随身机-extra.png', false], ['其他v4.3 · 九号随身机.png', false],
    ['金河县的精神小妹们v2.0 · 九号随身机_1.png', true], ['金河县的精神小妹们v2.0 · 九号随身机1.png', true],
    ['金河县的精神小妹们v4.3_12.png', true], ['金河县的精神小妹们v4.3 · 九号随身机_1x.png', false],
  ];
  for (const [name, accepted] of cases) {
    assert.equal(companion(name), accepted, name);
    assert.equal(ledger(name), accepted, name);
    assert.equal(ledger(name, 'manual'), false);
  }
});


test('cache-only and bucket-only races independently invalidate an IDB publication', async () => {
  for (const race of ['cache','bucket']) {
    const e = settings({ db: database({ [API]: config('stale snapshot') }) });
    e.db.beforeCommit = () => {
      delete e.db.beforeCommit;
      if (race === 'cache') {
        e.box.__jinhePhoneChatApi = { chat: { model: 'live' } };
        e.box.__jinhePhoneChatApiExtVer = 1;
      } else {
        e.store.profiles.local[API] = { value: config('concurrent', { key: '' }), updatedAt: 23 };
      }
    };
    await e.sync.whenReady();
    assert.equal(e.meta()[API], undefined);
    if (race === 'cache') {
      assert.equal(e.box.__jinhePhoneChatApi.chat.model, 'live');
      assert.equal(e.store.profiles.local[API], undefined);
    } else {
      assert.equal(JSON.parse(e.store.profiles.local[API].value).chat.model, 'concurrent');
      assert.equal(e.box.__jinhePhoneChatApi, undefined);
    }
  }
});

test('confirmed absence retains IDB ownership without inventing a deletion or blocking a remote seed', async () => {
  const e = settings({ db: database(), local: { [API]: config('stale') } });
  await e.sync.whenReady();
  assert.equal(e.meta()[API], undefined);
  assert.equal(e.db.rows.has(META + ':' + API), false);
  e.db.state = 'legacy';
  await e.sync.forcePushLocal();
  assert.equal(e.store.profiles.local[API], undefined);
  e.db.state = 'ready';
  e.store.profiles.local[API] = { value: config('remote', { key: '' }), updatedAt: 5 };
  await e.sync.forcePullServer();
  assert.equal(JSON.parse(e.db.rows.get(API)).chat.model, 'remote');
});

test('pull retains device credentials only for the matching authoritative endpoint', async () => {
  const e = settings({ db: database({ [API]: config('local') }), local: { [API]: config('stale', { key: 'wrong' }) },
    profile: { [API]: { value: config('same', { key: '' }), updatedAt: 2 } } });
  await e.sync.whenReady();
  assert.equal(e.box.__jinhePhoneChatApi.chat.key, 'device-only');
  e.store.profiles.local[API] = { value: config('other', { base: 'https://other.invalid', key: '' }), updatedAt: 3 };
  await e.sync.forcePullServer();
  assert.equal(e.box.__jinhePhoneChatApi.chat.key, '');
  assert.equal(JSON.parse(e.db.rows.get(API)).chat.key, undefined);
});

test('standalone integration scripts and ES modules compile', () => {
  for (const file of ['integrations/jinhe-phone-settings-sync/index.js','integrations/sese-phone-1308.js',
    'integrations/status-host.js','integrations/ledger-birthday.js']) new vm.Script(read(file), { filename: file });
  for (const file of ['scripts/apply.mjs','tests/regression.test.mjs']) {
    const check = spawnSync(process.execPath, ['--check', resolve(root, file)], { stdio: 'inherit' });
    assert.ifError(check.error);
    assert.equal(check.status, 0, file);
  }
});


test('changes between transaction start and the final read cannot authorize a stale write', async () => {
  const theme = 'jinhe-phone-themes-v1';
  const e = settings({ db: database({ [API]: config('old'), [theme]: 'original' }),
    shared: { [theme]: { value: 'old-server', updatedAt: 30 } } });
  e.db.beforeReads = () => {
    e.box.__jinhePhoneChatApiExtVer = 5;
    e.box.__jinhePhoneChatApi = { chat: { model: 'new' } };
    e.ls.setItem(META, JSON.stringify({ [theme]: 40 }));
  };
  await e.sync.whenReady();
  assert.equal(e.box.__jinhePhoneChatApi.chat.model, 'new');
  assert.equal(e.store.profiles.local[API], undefined);
  assert.equal(e.db.rows.get(theme), 'original');
  assert.equal(e.db.rows.has(META + ':' + theme), false);
  assert.equal(e.meta()[theme], 40);
});

test('an unencodable IDB record occupies its key without blocking independent settings', async () => {
  const cyclic = {};
  cyclic.loop = cyclic;
  const e = settings({ db: database({ [API]: cyclic }), local: { [API]: config('stale'), [THEME]: 'light' } });
  await e.sync.whenReady();
  assert.equal(await e.sync.forcePushLocal(), 1);
  assert.equal(e.store.profiles.local[API], undefined);
  assert.equal(e.db.rows.get(API), cyclic);
  assert.equal(e.box.__jinhePhoneChatApi, null);
  assert.equal(e.store.shared[THEME].value, 'light');
});

test('IDB commit conflict restores the device value and the second pull publishes only that value at 30', async () => {
  for (const durable of [false, true]) {
    const key = 'jinhe-phone-themes-v1', stamp = META + ':' + key;
    const db = database({ [key]: 'device', ...(durable ? { [stamp]: { updatedAt: 10, source: 'idb' } } : {}) });
    const e = settings({ db, local: { [META]: JSON.stringify({ [key]: 10 }) },
      shared: { [key]: { value: 'stale pull', updatedAt: 20 } } });
    db.beforeCommit = () => {
      delete db.beforeCommit;
      e.ls.setItem(META, JSON.stringify({ [key]: 30 }));
    };
    assert.equal(await e.sync.whenReady(), true);
    for (let round = 0; round < 2; round++) {
      assert.equal(db.rows.get(key), 'device');
      assert.equal(db.rows.get(stamp).updatedAt, 30);
      assert.equal(e.meta()[key].updatedAt, 30);
      assert.equal(e.store.shared[key].value, 'device');
      assert.equal(e.store.shared[key].updatedAt, 30);
      if (!round) assert.equal(await e.sync.forcePullServer(), true);
    }
  }
});

cardTest('readonly IDB completion cannot restore a snapshot over a concurrent commit', async () => {
  const e = cardRuntime('universe', database({ [API]: config('first') }));
  e.db.beforeCommit = mode => {
    delete e.db.beforeCommit;
    assert.equal(mode, 'readonly');
    e.db.rows.set(API, config('second'));
  };
  assert.equal((await e.box.refreshPhoneChatApi()).model, 'first');
  assert.equal((await e.box.refreshPhoneChatApi()).model, 'second');
});

test('LS quota errors leave sibling writes and IDB compensation recoverable even across reload', async () => {
  const key = 'jinhe-phone-themes-v1', stamp = META + ':' + key, wallpaper = 'jinhe-phone-wallpaper';
  for (const failingValue of ['changed', null]) for (const recovery of ['immediate', 'retry', 'reload']) {
    const db = database({ [key]: 'device', [stamp]: { source: 'idb', updatedAt: 10 } });
    const publications = [];
    const shared = new Proxy({ [key]: { value: 'stale pull', updatedAt: 20 },
      [THEME]: failingValue === null ? { deleted: true, updatedAt: 20 } : { value: failingValue, updatedAt: 20 },
      [wallpaper]: { value: 'sibling', updatedAt: 20 } }, {
      set(bucket, id, entry) {
        if (id === key) publications.push({ ...entry });
        return Reflect.set(bucket, id, entry);
      },
    });
    const ls = memoryStorage({ [THEME]: 'unchanged', [META]: JSON.stringify({ [key]: 10 }) });
    let faults = 0;
    ls.beforeWrite = (id, value) => {
      if (id === THEME && value === failingValue) {
        faults++;
        throw new DOMException('fixture', 'QuotaExceededError');
      }
    };
    db.beforeCommit = () => {
      ls.setItem(META, JSON.stringify({ [key]: 30 }));
      delete db.beforeCommit;
      if (recovery !== 'immediate') db.beforeCommit = () => { db.state = 'abort'; delete db.beforeCommit; };
    };
    let e = settings({ db, shared, storage: ls });
    assert.equal(await e.sync.whenReady(), false);
    assert.equal(faults, 1);
    assert.equal(ls.getItem(THEME), 'unchanged');
    assert.equal(e.meta()[THEME], undefined);
    assert.equal(ls.getItem(wallpaper), 'sibling');
    assert.equal(e.meta()[wallpaper].updatedAt, 20);
    assert.equal(e.meta()[key].updatedAt ?? e.meta()[key], 30);
    assert.equal(db.rows.get(key), recovery === 'immediate' ? 'device' : 'stale pull');
    assert.equal(db.rows.get(stamp).updatedAt, recovery === 'immediate' ? 30 : 20);
    delete ls.beforeWrite;
    db.state = 'ready';
    if (recovery === 'reload') {
      e = settings({ db, shared, storage: memoryStorage({}, ls.values) });
      assert.equal(await e.sync.whenReady(), true);
    }
    for (let round = 0; round < 2; round++) {
      assert.equal(await e.sync.forcePullServer(), true);
      assert.equal(db.rows.get(key), 'device');
      assert.equal(db.rows.get(stamp).updatedAt, 30);
      assert.equal(e.meta()[key].updatedAt, 30);
      assert.equal(shared[key].value, 'device');
      assert.equal(shared[key].updatedAt, 30);
      assert.equal(ls.getItem(THEME), failingValue);
    }
    assert.ok(publications.length > 0);
    assert.ok(publications.every(entry => entry.value === 'device' && entry.updatedAt === 30));
  }
});

test('reloaded compensation leaves a subsequent independent IDB commit intact', async () => {
  const key = 'jinhe-phone-themes-v1', stamp = META + ':' + key;
  const db = database({ [key]: 'device' });
  const e = settings({ db, local: { [META]: JSON.stringify({ [key]: 10 }) },
    shared: { [key]: { value: 'stale pull', updatedAt: 20 } } });
  db.beforeCommit = () => {
    e.ls.setItem(META, JSON.stringify({ [key]: 30 }));
    db.beforeCommit = () => { db.state = 'abort'; delete db.beforeCommit; };
  };
  assert.equal(await e.sync.whenReady(), false);
  assert.equal(db.rows.get(key), 'stale pull');
  db.state = 'ready';
  db.rows.set(key, 'independent');
  db.rows.set(stamp, { source: 'idb', updatedAt: 40, origin: 'another-writer', deleted: false });
  const fresh = settings({ db, shared: e.store.shared, storage: memoryStorage({}, e.ls.values) });
  assert.equal(await fresh.sync.whenReady(), true);
  assert.equal(db.rows.get(key), 'independent');
  assert.equal(fresh.meta()[key].updatedAt, 40);
  assert.equal(fresh.store.shared[key].value, 'independent');
  assert.equal(fresh.store.shared[key].updatedAt, 40);
});

test('known LS edits and deletions advance during IDB outage and survive two subsequent pulls', async () => {
  for (const value of ['new', null]) {
    const e = settings({ db: database(), local: { [THEME]: 'old' }, shared: { [THEME]: { value: 'old', updatedAt: 7 } } });
    await e.sync.whenReady();
    e.db.state = 'error';
    if (value === null) e.ls.removeItem(THEME); else e.ls.setItem(THEME, value);
    await e.sync.whenReady();
    const stamp = e.meta()[THEME];
    assert.ok(stamp.updatedAt > 7);
    assert.equal(stamp.deleted, value === null);
    assert.ok(stamp.origin);
    e.db.state = 'ready';
    e.store.shared[THEME] = { value: 'old', updatedAt: 7 };
    for (let n = 0; n < 2; n++) {
      assert.equal(await e.sync.forcePullServer(), true);
      assert.equal(e.ls.getItem(THEME), value);
      assert.equal(e.store.shared[THEME].value ?? null, value);
      assert.equal(e.store.shared[THEME].updatedAt, stamp.updatedAt);
      assert.equal(e.meta()[THEME].origin, stamp.origin);
    }
  }
});

test('unconfirmed LS intent survives restart, then defers to an existing IDB owner or replays at its original revision', async () => {
  for (const owner of ['idb','ls']) for (const value of [null,'edited']) {
    const db = database(owner === 'idb' ? { [THEME]: 'database' } : {}, 'error');
    const e = settings({ db, local: { [THEME]: 'old' } });
    await e.sync.whenReady();
    if (value === null) e.ls.removeItem(THEME); else e.ls.setItem(THEME, value);
    assert.equal(await e.sync.whenReady(), false);
    const savedIntent = JSON.parse(e.ls.getItem(META + ':pending:' + THEME));
    assert.ok(savedIntent.origin);
    db.state = 'ready';
    const fresh = settings({ db, local: Object.fromEntries(e.ls.values), shared: { [THEME]: { value: 'old', updatedAt: 7 } } });
    if (owner === 'idb') db.rows.set(META + ':' + THEME, { source: 'idb', updatedAt: 12 });
    await fresh.sync.whenReady();
    assert.equal(fresh.ls.getItem(META + ':pending:' + THEME), null);
    assert.equal(fresh.store.shared[THEME].value ?? null, owner === 'idb' ? 'database' : value);
    assert.equal(fresh.meta()[THEME].updatedAt, owner === 'idb' ? 12 : savedIntent.updatedAt);
    if (owner === 'ls') assert.equal(fresh.meta()[THEME].origin, savedIntent.origin);
  }
});

test('LS edit and delete retain their revisions when pending metadata hits quota during IDB outage', async () => {
  for (const value of ['new', null]) for (const metaAtQuota of [false, true]) {
    const e = settings({ db: database(), shared: { [THEME]: { value: 'old', updatedAt: 7 } } });
    await e.sync.whenReady();
    assert.equal(e.meta()[THEME].source, 'ls');
    e.db.state = 'error';
    // One older intent reached disk. A second edit happens before the first job runs.
    e.ls.setItem(THEME, 'intermediate');
    const pendingKey = META + ':pending:' + THEME;
    const older = JSON.parse(e.ls.getItem(pendingKey));
    let faults = 0;
    e.ls.beforeWrite = key => {
      if (key === pendingKey || (metaAtQuota && key === META)) {
        faults++;
        throw new DOMException('fixture', 'QuotaExceededError');
      }
    };
    if (value === null) e.ls.removeItem(THEME); else e.ls.setItem(THEME, value);
    assert.equal(await e.sync.whenReady(), true);
    assert.ok(faults > 0);
    const edited = e.store.shared[THEME];
    assert.ok(edited.updatedAt > older.updatedAt);
    assert.equal(edited.value ?? null, value);
    assert.equal(edited.deleted === true, value === null);
    if (metaAtQuota) {
      assert.equal(e.meta()[THEME].updatedAt, 7);
      assert.deepEqual(e.server.saved.shared[THEME], structuredClone(edited));
    } else assert.equal(e.server.saved, undefined);
    delete e.ls.beforeWrite;
    e.db.state = 'ready';
    for (let round = 0; round < 2; round++) {
      e.store.shared[THEME] = { value: 'old', updatedAt: 7 };
      assert.equal(await e.sync.forcePullServer(), true);
      assert.equal(e.ls.getItem(THEME), value);
      assert.deepEqual(e.store.shared[THEME], edited);
      assert.equal(e.meta()[THEME].updatedAt, edited.updatedAt);
      assert.equal(e.meta()[THEME].deleted, value === null);
    }
  }
});

for (const id of ['memory-console', 'universe']) {
  cardTest(id + ' overlapping refresh after API deletion sends zero requests to the disabled provider', async () => {
    const e = cardRuntime(id, database({ [API]: config('disabled-next') }));
    assert.equal((await e.box.refreshPhoneChatApi()).model, 'disabled-next');
    e.db.rows.delete(API);
    const before = e.db.opens;
    const generate = e.invoke();
    const overlapping = e.box.refreshPhoneChatApi();
    assert.equal(await overlapping, null);
    if (id === 'memory-console') await assert.rejects(generate, /API|配置/);
    else assert.equal((await generate).ok, false);
    assert.equal(e.db.opens - before, 1);
    assert.equal(e.requests.length, 0);
  });
}

cardTest('gazette cancels chat switches during IDB and during HTTP, then releases the lock', async () => {
  for (const timing of ['IDB','HTTP']) {
    const e = cardRuntime('universe', database({ [API]: config('model') }));
    const other = { gazettes: [] };
    let current = 'A', release, entered;
    const responsePending = new Promise(resolve => { entered = resolve; });
    const fetch = e.hostPage.fetch;
    if (timing === 'HTTP') e.hostPage.fetch = async (...args) => {
      entered();
      await new Promise(resolve => { release = resolve; });
      return fetch(...args);
    };
    e.box.getChatScope = () => current;
    e.box.requireActiveWorld = () => e.box.activeScope === 'A' ? e.store : other;
    e.box.getLastIdSafe = () => current === 'A' ? 11 : 22;
    e.box.readLatestCountyStat = floor => ({ floor });
    e.box.buildGazettePromptFacts = (store, stat) => ({ cal: { day: 1 }, userContent: current + '+' + stat.floor });
    e.box.response = { content: 'news' };
    const pending = e.invoke();
    if (timing === 'HTTP') await responsePending;
    current = 'B'; // CHAT_CHANGED may reach activeScope after getChatScope has switched.
    release?.();
    assert.match((await pending).error, /切换/);
    assert.equal(e.requests.length, timing === 'IDB' ? 0 : 1);
    if (timing === 'HTTP') assert.equal(e.requests[0].body.messages[1].content, 'A+11');
    assert.equal(e.store.gazettes.length, 0);
    assert.equal(other.gazettes.length, 0);
    e.hostPage.fetch = fetch;
    e.box.activeScope = 'B';
    assert.equal((await e.invoke()).ok, true);
    assert.equal(other.gazettes.length, 1);
    assert.equal(e.requests.at(-1).body.messages[1].content, 'B+22');
  }
});

test('malformed credential URLs never enter serialized new or existing profile buckets', async () => {
  const marker = 'query-marker-fixture';
  const unsafe = config('local', { base: 'invalid base?token=' + marker, endpoint: 'custom:opaque?token=' + marker,
    nested: { url: ['broken?token=' + marker] } });
  const e = settings({ db: database({ [API]: unsafe }), profile: { [API]: { value: unsafe, updatedAt: 1 } } });
  e.store.profiles.remote[API] = { value: unsafe, updatedAt: 2 };
  await e.sync.whenReady();
  await e.sync.forcePushLocal();
  assert.equal(JSON.stringify(e.store.profiles).includes(marker), false);
  for (const profile of Object.values(e.store.profiles)) {
    const chat = JSON.parse(profile[API].value).chat;
    assert.equal(chat.base, undefined);
    assert.equal(chat.endpoint, undefined);
    assert.equal(chat.nested.url, undefined);
  }
});

cardTest('gazette cancels independent floor and archive revision advances during IDB and HTTP waits', async () => {
  for (const phase of ['IDB', 'HTTP']) for (const advance of ['floor', 'revision']) {
    const e = cardRuntime('universe', database({ [API]: config('model') }));
    let floor = 11, saves = 0, notifications = 0;
    e.store.rev = 1;
    e.box.getLastIdSafe = () => floor;
    e.box.persistWorld = () => { saves++; };
    e.box.notifyListeners = () => { notifications++; };
    e.box.response = { content: 'news' };
    const advanceWorld = () => { if (advance === 'floor') floor = 22; else e.store.rev++; };
    if (phase === 'IDB') e.db.beforeReads = advanceWorld;
    else {
      const fetch = e.hostPage.fetch;
      e.hostPage.fetch = async (...args) => {
        const response = await fetch(...args);
        advanceWorld();
        return response;
      };
    }
    assert.match((await e.invoke()).error, /楼层或存档已更新/);
    assert.equal(e.requests.length, phase === 'IDB' ? 0 : 1);
    assert.equal(e.store.gazettes.length, 0);
    assert.equal(e.store.lastGazetteDay, undefined);
    assert.equal(saves, 0);
    assert.equal(notifications, 0);
    delete e.db.beforeReads;
    // The next invocation must acquire the lock even if the previous request was cancelled.
    e.hostPage.fetch = async () => ({ ok: true, json: async () => e.box.response });
    assert.equal((await e.invoke()).ok, true);
    assert.equal(saves, 1);
  }
});

test('dual metadata quota survives reload before debounce and reports immediate save failures', async () => {
  for (const value of ['new', null]) for (const failure of ['none', 'throw', 'reject']) {
    const db = database();
    const e = settings({ db, shared: { [THEME]: { value: 'old', updatedAt: 7 } } });
    assert.equal(await e.sync.whenReady(), true);
    db.state = 'error';
    const pending = META + ':pending:' + THEME;
    const faults = new Set();
    e.ls.beforeWrite = key => {
      if (key === META || key === pending) {
        faults.add(key);
        throw new DOMException('fixture', 'QuotaExceededError');
      }
    };
    const save = e.ctx.saveSettings;
    if (failure === 'throw') e.ctx.saveSettings = () => { throw Error('offline'); };
    if (failure === 'reject') e.ctx.saveSettings = async () => { throw Error('offline'); };
    if (value === null) e.ls.removeItem(THEME); else e.ls.setItem(THEME, value);
    assert.equal(await e.sync.whenReady(), failure === 'none');
    assert.deepEqual(faults, new Set([META, pending]));
    assert.equal(e.ls.getItem(pending), null);
    assert.equal(e.meta()[THEME].updatedAt, 7);
    if (failure !== 'none') {
      assert.equal(e.server.saved, undefined);
      e.ctx.saveSettings = save;
      // Retry while IDB and both LS metadata paths are still unavailable.
      await e.sync.forcePullServer();
    }
    const saved = e.server.saved;
    assert.ok(saved.shared[THEME].updatedAt > 7);
    db.state = 'ready';
    const reload = settings({ db, local: Object.fromEntries(e.ls.values),
      shared: saved.shared, profile: saved.profiles.local });
    assert.equal(await reload.sync.whenReady(), true);
    assert.equal(reload.ls.getItem(THEME), value);
    assert.equal(reload.meta()[THEME].updatedAt, saved.shared[THEME].updatedAt);
    assert.equal(reload.meta()[THEME].deleted, value === null);
  }
});

cardTest('gazette detects another page committing revision two before HTTP or during HTTP', async () => {
  for (const phase of ['before', 'during']) for (const layer of ['LS', 'IDB', 'both']) {
    const worlds = database(), db = database({ [API]: config('model') });
    const a = cardRuntime('universe', db, {}, worlds), b = cardRuntime('universe', db, {}, worlds);
    const cacheKey = a.box.CHAT_CACHE_PREFIX + 'A';
    b.hostPage.localStorage = a.hostPage.localStorage;
    for (const page of [a,b]) {
      page.box.hydratedWorldScopes = new Set();
      Object.assign(page.store, { processedFloors: {}, debts: [], offscreenEvents: [], ripples: [] });
      vm.runInNewContext(declaration(scripts.universe, 'persistWorld'), page.box);
    }
    let calls = 0;
    const entered = Promise.withResolvers(), response = Promise.withResolvers();
    a.hostPage.fetch = () => { calls++; entered.resolve(); return response.promise; };
    const pending = phase === 'during' && a.invoke();
    if (pending) await entered.promise;
    b.store.gazettes.push({ headline: 'from page B' });
    b.box.persistWorld(b.store);
    await tick();
    assert.equal(worlds.rows.get('A').rev, 2);
    assert.equal(JSON.parse(a.hostPage.localStorage.getItem(cacheKey)).rev, 2);
    if (layer === 'LS') worlds.rows.delete('A');
    if (layer === 'IDB') a.hostPage.localStorage.removeItem(cacheKey);
    response.resolve({ ok: true, json: async () => ({ content: 'news' }) });
    const result = await (pending || a.invoke());
    assert.equal(result.ok, false);
    assert.match(result.error, /存档已更新/);
    assert.equal(calls, phase === 'during' ? 1 : 0);
    assert.deepEqual(a.store.gazettes, []);
    assert.equal(vm.runInNewContext('isGazetteGenerating', a.box), false);
    await tick();
    for (const copy of [worlds.rows.get('A'), JSON.parse(a.hostPage.localStorage.getItem(cacheKey))].filter(Boolean)) {
      assert.equal(copy.rev, 2);
      assert.deepEqual(structuredClone(copy.gazettes), [{ headline: 'from page B' }]);
    }
  }
});

phoneTest('opening an old chat after extension and host startup preserves deleted API settings', async ({ scripts, phoneHtml }) => {
  for (const layer of ['durable', 'meta']) {
    const archiveKey = 'jinhe-phone-v142-design-2:chat:old:card:test';
    const old = JSON.parse(config('old', { remember: true }));
    old.image = { key: 'old-image', remember: true };
    const mark = { source: 'idb', deleted: true, updatedAt: 20 };
    const db = database({ [archiveKey]: JSON.stringify(old),
      ...(layer === 'durable' && { [META + ':' + API]: mark }) });
    const e = settings({ db, local: layer === 'meta' ? { [META]: JSON.stringify({ [API]: mark }) } : {},
      profile: { [API]: { value: config('old'), updatedAt: 7 } } });
    assert.equal(await e.sync.whenReady(), true);
    const phoneStorage = createHost(scripts, e.box);
    await phoneStorage.prepare(archiveKey);
    assert.equal(phoneStorage.isApiSettingsDeleted(), true);
    const bridgeStorage = /storage:(\{getItem:phoneStorage\.getItem,[^}]+\})/.exec(scripts['phone-host'])[1];
    const ui = { phoneStorage: vm.runInNewContext('(' + bridgeStorage + ')', { phoneStorage }),
      storeKey: archiveKey, defaults: { chat: { key: '', model: '' }, image: { key: '' } } };
    const hostConfig = vm.runInNewContext('(' + declaration(scripts['phone-host'], 'phoneStorageConfig') + ')', {
      phoneStorage, phoneStorageKey: () => archiveKey, phoneSessionConfigs: new Map(),
    });
    assert.equal(hostConfig({}).key, undefined);
    const start = phoneHtml.indexOf('function readLocal()');
    const end = phoneHtml.indexOf('const tts =', start);
    vm.runInNewContext(phoneHtml.slice(start, end) + '\nthis.current = settings;', ui);
    await tick();
    assert.equal(await e.sync.whenReady(), true);
    assert.equal(ui.current.chat.key, '');
    assert.equal(ui.current.chat.model, '');
    assert.equal(ui.current.image.key, '');
    assert.equal(db.rows.has(API), false);
    assert.equal(db.rows.get(META + ':' + API).deleted, true);
    assert.equal(db.rows.get(META + ':' + API).updatedAt, 20);
    assert.equal(phoneStorage.getItem(API), null);
    assert.equal(e.box.__jinhePhoneChatApi, null);
    await phoneStorage.setItem(API, config('explicit'), null);
    await e.sync.whenReady();
    assert.equal(db.rows.get(META + ':' + API).deleted, false);
    assert.equal(phoneStorage.isApiSettingsDeleted(), false);
    phoneStorage.dispose();
  }
});

phoneTest('archive API migration claims an empty record but preserves a deletion committed after prepare', async ({ scripts }) => {
  const db = database();
  const page = { indexedDB: db, localStorage: memoryStorage({}) };
  const host = createHost(scripts, page, undefined, () => {});
  await host.prepare();
  await host.migrateApiSettings(config('legacy'));
  assert.equal(db.rows.get(API), config('legacy'));
  const writer = createHost(scripts, page);
  await writer.prepare();
  await writer.removeItem(API);
  const stamp = structuredClone(db.rows.get(META + ':' + API));
  await assert.rejects(host.migrateApiSettings(config('stale')), /取消旧存档迁移/);
  assert.equal(db.rows.has(API), false);
  assert.deepEqual(structuredClone(db.rows.get(META + ':' + API)), stamp);
  assert.equal(page.__jinhePhoneChatApi, null);
});

function createHost(scripts, page, onFrameChange, onError = assert.fail) {
  const create = vm.runInNewContext('(' + declaration(scripts['phone-host'], 'createJinhePhoneStorage') + ')');
  return create(page, onError, onFrameChange);
}

phoneTest('extension-first empty IDB allows host migration, including legacy empty ownership markers, exactly once', async ({ scripts }) => {
  for (const previous of [undefined, { source: 'idb' }, { source: 'ls', updatedAt: 11 }]) {
    const db = database(previous?.source === 'idb' ? { [META + ':' + API]: previous } : {});
    const e = settings({ db, local: { [API]: config('only-device-copy'), [META]: JSON.stringify({ [API]: previous }) } });
    await e.sync.whenReady();
    assert.equal(db.rows.has(API), false);
    assert.deepEqual(db.rows.get(META + ':' + API), previous?.source === 'idb' ? previous : undefined);
    const host = createHost(scripts, e.box);
    await host.prepare();
    await e.sync.whenReady();
    assert.equal(e.ls.getItem(API), null);
    assert.equal(host.getItem(API), config('only-device-copy'));
    assert.equal(db.rows.get(API), config('only-device-copy'));
    assert.equal(db.rows.get(META + ':' + API).migrated, true);
    assert.equal(JSON.parse(e.store.profiles.local[API].value).chat.model, 'only-device-copy');
    await host.removeItem(API);
    await e.sync.whenReady();
    e.ls.setItem(API, config('stale-copy'));
    await e.sync.whenReady();
    await host.prepare();
    assert.equal(host.getItem(API), null);
    assert.equal(db.rows.has(API), false);
    assert.equal(db.rows.get(META + ':' + API).deleted, true);
    host.dispose();
  }
});

phoneTest('extension-first upgrade recovers matching device secrets from a previously synced LS profile', async ({ scripts }) => {
  for (const scenario of ['equal revision', 'newer remote', 'different endpoint', 'durable deletion']) {
    const legacy = settings();
    await legacy.sync.whenReady();
    const device = {
      chat: JSON.parse(config('first', { remember: true })).chat,
      image: { base: 'https://images.invalid', key: 'image-device-only', remember: true },
    };
    legacy.ls.setItem(API, JSON.stringify(device));
    await legacy.sync.whenReady();
    const profile = legacy.store.profiles.local, entry = profile[API];
    const ts = legacy.meta()[API].updatedAt;
    assert.equal(entry.updatedAt, ts);
    assert.equal(JSON.parse(entry.value).chat.key, undefined);
    assert.equal(JSON.parse(entry.value).image.key, undefined);
    if (scenario !== 'equal revision') {
      const remote = JSON.parse(entry.value);
      remote.chat.model = 'second';
      if (scenario === 'different endpoint') remote.chat.base = 'https://other.invalid';
      entry.value = JSON.stringify(remote);
      entry.updatedAt = ts + 2;
    }
    const db = database();
    if (scenario === 'durable deletion') db.rows.set(META + ':' + API, { source: 'idb', updatedAt: ts + 1, deleted: true });
    const e = settings({ db, storage: memoryStorage({}, legacy.ls.values), profile });
    assert.equal(await e.sync.whenReady(), true);
    const host = createHost(scripts, e.box);
    await host.prepare();
    const row = JSON.parse(db.rows.get(API));
    assert.deepEqual(JSON.parse(host.getItem(API)), row);
    assert.equal(row.chat.model, scenario === 'equal revision' ? 'first' : 'second');
    const matching = scenario === 'equal revision' || scenario === 'newer remote';
    assert.equal(row.chat.key, matching ? device.chat.key : undefined);
    assert.equal(row.chat.remember, matching ? true : undefined);
    assert.equal(row.image.key, scenario === 'durable deletion' ? undefined : device.image.key);
    assert.equal(e.box.__jinhePhoneChatApi.chat.key, row.chat.key ?? '');
    assert.equal(e.box.__jinhePhoneChatApi.chat.model, row.chat.model);
    assert.equal(db.rows.get(META + ':' + API).updatedAt, entry.updatedAt);
    await e.sync.forcePushLocal();
    assert.ok(!JSON.stringify(profile).includes('device-only'));
    host.dispose();
  }
});

async function twoPages(db) {
  const backing = new Map(), events = [[], []];
  const pages = [];
  for (const queue of events) {
    const storage = memoryStorage({}, backing, event => queue.push(event));
    const page = settings({ db, storage });
    await page.sync.whenReady();
    pages.push(page);
  }
  const deliver = async (from, event) => {
    const peer = pages[1 - from];
    peer.listeners.storage({ ...event, storageArea: peer.ls });
    await peer.sync.whenReady();
  };
  return { pages, events, deliver };
}

test('two tabs replay LS pulls, writes and deletes at the original version and a newer tombstone wins', async () => {
  const { pages: [a,b], events, deliver } = await twoPages(database());
  a.store.shared[THEME] = { value: 'server replay', updatedAt: 20 };
  await a.sync.forcePullServer();
  const dataEvent = events[0].find(e => e.key === THEME);
  const metaEvent = events[0].find(e => e.key === META);
  assert.equal(dataEvent.newValue, b.ls.getItem(THEME));
  assert.ok(JSON.parse(metaEvent.newValue)[THEME].origin);
  b.store.shared[THEME] = { deleted: true, updatedAt: 30, origin: 'newer-device' };
  for (const event of [dataEvent, metaEvent, dataEvent, metaEvent]) await deliver(0, event);
  assert.equal(b.ls.getItem(THEME), null);
  assert.equal(b.store.shared[THEME].deleted, true);
  assert.equal(b.meta()[THEME].updatedAt, 30);
  assert.equal(b.meta()[THEME].origin, 'newer-device');
  for (const value of ['explicit write', null]) {
    events[0].length = 0;
    if (value === null) a.ls.removeItem(THEME); else a.ls.setItem(THEME, value);
    await a.sync.whenReady();
    const original = a.meta()[THEME];
    for (let n = 0; n < 2; n++) for (const ev of events[0]) await deliver(0, ev);
    assert.deepEqual(b.meta()[THEME], original);
    assert.equal(b.store.shared[THEME].updatedAt, original.updatedAt);
    assert.equal(b.store.shared[THEME].origin, original.origin);
    assert.equal(b.store.shared[THEME].value ?? null, value);
  }
});

phoneTest('two actual host and extension contexts propagate IDB commit and deletion via only the shared meta event', async ({ scripts }) => {
  const db = database({ [API]: config('first') });
  const { pages: [a,b], events, deliver } = await twoPages(db);
  const writer = createHost(scripts, a.box), reader = createHost(scripts, b.box);
  await writer.prepare();
  await reader.prepare();
  for (const value of [config('second'), null]) {
    events[0].length = 0;
    const before = b.box.__jinhePhoneChatApiExtVer;
    if (value === null) await writer.removeItem(API); else await writer.setItem(API, value);
    await a.sync.whenReady();
    const event = events[0].findLast(e => e.key === META);
    assert.ok(event);
    const mark = JSON.parse(event.newValue)[API];
    assert.equal(mark.updatedAt, db.rows.get(META + ':' + API).updatedAt);
    assert.equal(mark.origin, db.rows.get(META + ':' + API).origin);
    await deliver(0, event);
    assert.equal(reader.getItem(API), value);
    assert.equal(b.box.__jinhePhoneChatApi?.chat?.model ?? null, value && 'second');
    const version = b.box.__jinhePhoneChatApiExtVer;
    assert.ok(version > before);
    await deliver(0, event);
    assert.equal(b.box.__jinhePhoneChatApiExtVer, version);
    assert.equal(b.meta()[API].updatedAt, mark.updatedAt);
  }
  writer.dispose(); reader.dispose();
});

phoneTest('same-page pull refreshes prepared host and the running phone settings, retaining optimistic conflict checks', async ({ scripts, phoneHtml }) => {
  const e = settings({ db: database({ [API]: config('first') }) });
  await e.sync.whenReady();
  const session = [], notifications = [];
  const ui = { phoneApiSettingsKey: API, settings: {}, defaults: { chat: { model: '', forward: 'tavern', key: '' }, image: {} },
    jinheBridge: { setChatConfig: chat => session.push(chat.model) }, $: () => ({ open: false }),
    document: {}, render() {}, CustomEvent, window: { dispatchEvent: event => notifications.push(event.detail.key) } };
  vm.runInNewContext(['privatePhoneApiSettings','receiveJinheStorageChange'].map(x => declaration(phoneHtml, x)).join('\n'), ui);
  // Run the host's actual frame callback, including invalidating the session used when the frame is closed.
  const source = scripts['phone-host'];
  const start = source.indexOf('const phoneStorage=createJinhePhoneStorage(');
  const wiring = { hostPage: e.box, createJinhePhoneStorage: createHostForFrame, phoneSessionConfigs: new Map([['old',{}]]),
    activeFrame: { contentWindow: ui } };
  const errors = [];
  function createHostForFrame(page, onError, onFrameChange) { return createHost(scripts, page, onFrameChange, error => errors.push(error)); }
  vm.runInNewContext(source.slice(start, source.indexOf('const hostDocument=', start)) + '\nthis.host = phoneStorage;', wiring);
  const host = wiring.host;
  await host.prepare();
  assert.equal(host.getItem(API), config('first'));
  e.store.profiles.local[API] = { value: config('second', { key: '' }), updatedAt: e.meta()[API].updatedAt + 1 };
  await e.sync.forcePullServer();
  assert.equal(JSON.parse(host.getItem(API)).chat.model, 'second');
  assert.equal(ui.settings.chat.model, 'second');
  assert.deepEqual(session, ['second']);
  assert.deepEqual(notifications, [API]);
  assert.equal(wiring.phoneSessionConfigs.size, 0);
  await host.setItem(API, config('third'));
  await e.sync.whenReady();
  e.db.rows.set(API, config('outside'));
  await assert.rejects(host.setItem(API, config('stale-form')), /别处修改/);
  assert.equal(e.db.rows.get(API), config('outside'));
  assert.match(errors[0].message, /别处修改/);
  host.dispose();
});

phoneTest('a focused form submits its render-time baseline and a conflict preserves the pulled settings', async ({ scripts, phoneHtml }) => {
  const e = settings({ db: database({ [API]: config('first', { remember: true }) }) });
  await e.sync.whenReady();
  let form, renders = 0, archiveWrites = 0;
  const errors = [], feedback = { textContent: '' };
  const host = createHost(scripts, e.box, (key, value) => ui.receiveJinheStorageChange(key, value), err => errors.push(err.message));
  await host.prepare();
  const defaults = { chat: { provider: 'openai', base: '', model: '', key: '', forward: 'self', remember: false }, image: {} };
  const ui = { phoneStorage: host, phoneApiSettingsKey: API, defaults, URL, CustomEvent, settings: JSON.parse(host.getItem(API)),
    jinheBridge: { storage: host }, chatProviders: {}, chatDefaults: {}, notes: {}, hostPresetCache: {},
    formValue: (form, name) => form.elements[name]?.value || '', esc: String,
    $: id => id === 'modal' ? { open: false } : form, document: { activeElement: { closest: () => form } },
    window: { dispatchEvent() {} }, render() { renders++; }, async save() { archiveWrites++; return true; } };
  const helpers = phoneHtml.slice(phoneHtml.indexOf('const attr ='), phoneHtml.indexOf('const formValue ='));
  const baseline = /^let settingsFormBaseline = .*;$/m.exec(phoneHtml)[0];
  const drafts = /^const chatSettingsDrafts = .*;$/m.exec(phoneHtml)[0];
  vm.runInNewContext([helpers, baseline, drafts, ...['settingsForm','forwardStatusPanel','privatePhoneApiSettings',
    'receiveJinheStorageChange','getConfig','parseBase','apiStatus','saveSettings'].map(n => declaration(phoneHtml, n))].join('\n'), ui);
  function renderForm() {
    const html = ui.settingsForm('chat', ui.settings.chat);
    const elements = {};
    for (const [tag, name] of html.matchAll(/<input[^>]* name="([^"]+)"[^>]*>/g)) {
      elements[name] = { value: / value="([^"]*)"/.exec(tag)?.[1] || '', checked: / checked/.test(tag) };
    }
    return { dataset: { kind: 'chat', baseline: / data-baseline="(\d+)"/.exec(html)[1] }, elements,
      isConnected: true, querySelector: () => feedback };
  }
  form = renderForm();
  assert.equal(form.elements.model.value, 'first');
  e.store.profiles.local[API] = { value: config('second', { key: '' }), updatedAt: e.meta()[API].updatedAt + 1 };
  assert.equal(await e.sync.forcePullServer(), true);
  assert.equal(renders, 0);
  assert.equal(ui.settings.chat.model, 'second');
  assert.equal(form.elements.model.value, 'first');
  const pulled = host.getItem(API), stamp = e.db.rows.get(META + ':' + API);
  await ui.saveSettings(form);
  assert.match(feedback.textContent, /别处修改/);
  assert.match(errors[0], /别处修改/);
  assert.equal(host.getItem(API), pulled);
  assert.equal(e.db.rows.get(API), pulled);
  assert.deepEqual(e.db.rows.get(META + ':' + API), stamp);
  assert.equal(ui.settings.chat.model, 'second');
  assert.equal(archiveWrites, 0);
  assert.equal(renders, 0);
  form = renderForm();
  form.elements.model.value = 'third';
  await ui.saveSettings(form);
  await e.sync.whenReady();
  assert.equal(JSON.parse(e.db.rows.get(API)).chat.model, 'third');
  assert.equal(archiveWrites, 1);
  assert.match(feedback.textContent, /设置已保存/);
  host.dispose();
});

cardTest('three production relay senders resolve identical upstream paths and reject query and fragment before fetch', async () => {
  const phone = { URL, relayContext: () => ({}), phoneRequestMessages: x => x, readPhoneReply: () => 'ok' };
  const sent = [];
  phone.fetch = async (endpoint, opts) => {
    assert.equal(endpoint, '/api/backends/chat-completions/generate');
    sent.push(JSON.parse(opts.body));
    return { ok: true, json: async () => ({}) };
  };
  vm.runInNewContext(['relayBaseURL','relayChat'].map(n => declaration(scripts['phone-host'], n)).join('\n'), phone);
  for (const [path, expected] of [['','/v1'], ['/openai','/openai/v1'], ['/v1/','/v1'], ['/openai/v1/models','/openai/v1'],
    ['/v2beta/chat/completions/','/v2beta'], ['/v1/images/generations','/v1'], ['/openai?q=1',null], ['/v1#part',null],
    ['/v1?',null], ['/v1#',null]]) {
    const base = 'https://provider.invalid' + path;
    const senders = [];
    for (const id of ['memory-console','universe']) {
      const e = cardRuntime(id, database({ [API]: config('o3-mini', { base }) }));
      e.box.response = { content: 'ok' };
      senders.push({ send: async () => {
        const result = await e.invoke();
        if (result.ok === false) throw Error(result.error);
      }, last: () => e.requests.at(-1)?.body, count: () => e.requests.length });
    }
    const before = sent.length;
    senders.push({ send: () => phone.relayChat('sys', [], { model: 'o3-mini', base, key: 'device-only' }),
      last: () => sent.at(-1), count: () => sent.length - before });
    for (const sender of senders) {
      if (expected === null) {
        await assert.rejects(sender.send(), /查询参数|片段/);
        assert.equal(sender.count(), 0);
      } else {
        await sender.send();
        assert.equal(sender.count(), 1);
        assert.equal(sender.last().reverse_proxy + '/chat/completions', 'https://provider.invalid' + expected + '/chat/completions');
        assert.equal(sender.last().proxy_password, 'device-only');
        assert.equal(sender.last().temperature, undefined);
        assert.ok(sender.last().max_completion_tokens > 0);
      }
    }
  }
});

cardTest('drawer preserves keystrokes after delayed fill and retains the full draft when persistence fails', async () => {
  const e = cardRuntime('memory-console', database({ [API]: config('late') }),
    { [OWN]: JSON.stringify({ model: 'saved', usePhoneApi: false }) });
  const messages = [], hint = {}, fields = {};
  const form = { elements: fields, dataset: { jhmForm: 'save-api' }, isConnected: true, querySelector: () => hint, closest() { return this; } };
  for (const name of ['model','apiKey','baseUrl','forward','usePhoneApi']) fields[name] = { name, form };
  e.box.setStatus = (...args) => messages.push(args);
  const source = scripts['memory-console'];
  const update = /    updateGlobalApi: (patch => \{[\s\S]*?\n    \}),/.exec(source)[1];
  e.box.engine.updateGlobalApi = vm.runInContext('(' + update + ')', vm.createContext(e.box));
  e.box.showApiDraft(form);
  const button = { dataset: { jhm: 'sync-phone-api' }, closest: () => form };
  e.box.handleDrawerClick({ target: { closest: () => button } });
  fields.model.value = 'typed while IDB pending';
  fields.apiKey.value = 'typed key';
  form.oninput();
  await tick();
  assert.equal(fields.model.value, 'typed while IDB pending');
  assert.equal(fields.apiKey.value, 'typed key');
  e.hostPage.localStorage.setItem = () => { throw Error('QuotaExceededError'); };
  e.box.handleDrawerSubmit({ target: form, preventDefault() {} });
  assert.match(messages.at(-1)[0], /保存失败/);
  assert.equal(messages.some(([msg]) => msg.includes('已保存')), false);
  assert.equal(form.dataset.edited, 'yes');
  assert.equal(fields.model.value, 'typed while IDB pending');
  assert.equal(fields.apiKey.value, 'typed key');
  assert.equal(JSON.parse(e.hostPage.localStorage.getItem(OWN)).model, 'saved');
});
