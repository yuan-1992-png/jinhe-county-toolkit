// Zero-invasion localStorage + IndexedDB <-> SillyTavern server sync for Jinhe Nine Phone.
// - Explicit allowlist only (UI appearance, themes, image presets, TTS meta, custom places, market/API non-secret fields).
// - Plan A credential hygiene: strips keys/tokens/passwords before storing on server & cleans legacy server secrets on startup;
//   preserves local device secrets only when the provider base URL matches and the entry was not remotely deleted.
// - Profile-split keys (jinhe-phone-api-settings-v1): separated into 'local' vs 'remote' profiles.
// - Tombstones ({ deleted: true, updatedAt }): prevents offline/stale devices from resurrecting deleted keys.

const SYNC_VERSION = 2;
const SETTINGS_KEY = 'jinhe_phone_sync_v1';
const META_STORAGE_KEY = 'jinhe_phone_sync_meta_v2';
const PHONE_IDB_NAME = 'jinhe-phone-storage-v1';
const PHONE_IDB_STORE = 'records';

const ALLOWED_SHARED_KEYS = new Set([
    'jinhe-phone-appearance-v1',
    'jinhe-phone-themes-v1',
    'jinhe-phone-theme',
    'jinhe-phone-wallpaper',
    'jinhe-phone-image-presets-v1',
    'jinhe-phone-tts-voice-v1',
    'jinhe-phone-custom-places-v1',
    'jinhe-phone-moment-count-v1',
    'jinhe-phone-window-size-v1',
    'jinhe-phone-app-market-v1',
    'jinhe-phone-app-market-v2',
    'jinhe-phone-market-ai-settings-v1',
]);

const ALLOWED_SPLIT_KEYS = new Set([
    'jinhe-phone-api-settings-v1',
]);

const CREDENTIAL_JSON_KEYS = new Set([
    'jinhe-phone-api-settings-v1',
    'jinhe-phone-tts-voice-v1',
    'jinhe-phone-market-ai-settings-v1',
]);

const SECRET_FIELD_RE = /^(?:key|apiKey|api_key|token|accessToken|secret|password|authorization|remember|rememberKey)$/i;
const URL_FIELD_RE = /(?:url|uri|endpoint)$|^(?:base|reverse_proxy|reverseProxy)$/i;
const URL_SENSITIVE_PARAM_RE = /(?:key|token|secret|auth|pass|pwd|sig|credential|bearer)/i;
const MAX_VALUE_CHARS = 512 * 1024; // 512 KB safety cap per key

let isHydrating = false;
let saveTimer = null;
let idbSyncQueue = Promise.resolve();

function detectEnv() {
    try {
        const host = String(globalThis.location?.hostname || '').toLowerCase();
        if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') {
            return 'local';
        }
    } catch {}
    return 'remote';
}

function shouldSyncKey(key) {
    if (typeof key !== 'string' || !key) return false;
    return ALLOWED_SHARED_KEYS.has(key) || ALLOWED_SPLIT_KEYS.has(key);
}

function normalizeBaseUrl(raw) {
    return typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
}

function sanitizeUrlForServer(raw) {
    const trimmed = normalizeBaseUrl(raw);
    if (!trimmed) return '';
    try {
        const parsed = new URL(trimmed);
        if (!['https:', 'http:'].includes(parsed.protocol) || !parsed.hostname) return '';
        parsed.username = '';
        parsed.password = '';
        parsed.hash = '';
        for (const paramKey of [...parsed.searchParams.keys()]) {
            if (URL_SENSITIVE_PARAM_RE.test(paramKey)) {
                parsed.searchParams.delete(paramKey);
            }
        }
        return parsed.toString().replace(/\/+$/, '');
    } catch {
        return '';
    }
}

let publishedRevision;
function publishPhoneChatApiCache(value, stamp) {
    let next = null;
    try {
        const parsed = typeof value === 'string' ? JSON.parse(value) : value;
        const c = parsed?.chat;
        const forward = typeof c?.forward === 'string' ? c.forward.trim() : '';
        if (c && (!forward || forward === 'self' || forward === 'relay')) {
            const base = normalizeBaseUrl(c.base);
            const model = typeof c.model === 'string' ? c.model.trim() : '';
            const key = typeof c.key === 'string' ? c.key.trim() : '';
            if (base || model || key) next = { chat: { forward: forward || 'self', base, model, key } };
        }
    } catch {}
    const version = JSON.stringify(stamp);
    if (version === publishedRevision && JSON.stringify(globalThis.__jinhePhoneChatApi) === JSON.stringify(next)) return;
    globalThis.__jinhePhoneChatApi = next;
    globalThis.__jinhePhoneChatApiExtVer = (Number(globalThis.__jinhePhoneChatApiExtVer) || 0) + 1;
    publishedRevision = version;
}

function stripSecretsDeep(node) {
    if (Array.isArray(node)) {
        return node.map(item => stripSecretsDeep(item));
    }
    if (!node || typeof node !== 'object') {
        return node;
    }
    const out = {};
    for (const [k, v] of Object.entries(node)) {
        if (SECRET_FIELD_RE.test(k)) continue;
        if (URL_FIELD_RE.test(k)) {
            const url = sanitizeUrlForServer(v);
            if (url) out[k] = url;
            continue;
        }
        out[k] = stripSecretsDeep(v);
    }
    return out;
}

function sanitizeValueForServer(key, strVal) {
    const raw = String(strVal ?? '');
    if (!CREDENTIAL_JSON_KEYS.has(key)) return raw;
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;
        return JSON.stringify(stripSecretsDeep(parsed));
    } catch {
        return null;
    }
}

function mergeLocalSecretsIntoSection(serverSection, localSection, rememberField) {
    if (!serverSection || typeof serverSection !== 'object') return serverSection;
    const merged = { ...serverSection };
    if (!localSection || typeof localSection !== 'object') return merged;
    const pickEndpoint = sec => sec.base ?? sec.baseUrl ?? sec.base_url ?? sec.url ?? sec.endpoint ?? sec.reverse_proxy ?? sec.reverseProxy ?? '';
    const serverBase = sanitizeUrlForServer(pickEndpoint(serverSection));
    const localBase = sanitizeUrlForServer(pickEndpoint(localSection));
    const sameProviderDefault = !pickEndpoint(serverSection) && !pickEndpoint(localSection) &&
        typeof serverSection.provider === 'string' && serverSection.provider &&
        serverSection.provider === localSection.provider;
    if ((serverBase && serverBase === localBase) || sameProviderDefault) {
        for (const field of ['base', 'baseUrl', 'base_url', 'url', 'endpoint', 'reverse_proxy', 'reverseProxy']) {
            if (typeof localSection[field] === 'string' && localSection[field] && Object.hasOwn(serverSection, field)) {
                merged[field] = localSection[field];
            }
        }
        for (const field of ['key', 'apiKey', 'api_key', 'token', 'accessToken', 'secret', 'password', 'authorization']) {
            if (typeof localSection[field] === 'string' && localSection[field]) {
                merged[field] = localSection[field];
            }
        }
        if (rememberField && typeof localSection[rememberField] === 'boolean') {
            merged[rememberField] = localSection[rememberField];
        } else if (typeof localSection.remember === 'boolean') {
            merged[rememberField || 'remember'] = localSection.remember;
        } else if (typeof localSection.rememberKey === 'boolean') {
            merged[rememberField || 'rememberKey'] = localSection.rememberKey;
        }
    }
    return merged;
}

function mergePulledValueWithLocal(key, serverStrVal, localStrVal) {
    if (!CREDENTIAL_JSON_KEYS.has(key)) return serverStrVal;
    let serverObj;
    let localObj = null;
    try {
        serverObj = JSON.parse(serverStrVal);
    } catch {
        return serverStrVal;
    }
    if (!serverObj || typeof serverObj !== 'object') return serverStrVal;
    if (typeof localStrVal === 'string' && localStrVal) {
        try {
            localObj = JSON.parse(localStrVal);
        } catch {
            localObj = null;
        }
    }
    const cleanServer = stripSecretsDeep(serverObj);
    if (key === 'jinhe-phone-api-settings-v1') {
        const out = { ...cleanServer };
        for (const kind of ['chat', 'image']) {
            if (cleanServer[kind] && typeof cleanServer[kind] === 'object') {
                out[kind] = mergeLocalSecretsIntoSection(cleanServer[kind], localObj?.[kind], 'remember');
            }
        }
        return JSON.stringify(out);
    }
    if (key === 'jinhe-phone-tts-voice-v1') {
        const out = { ...cleanServer };
        if (cleanServer.api && typeof cleanServer.api === 'object') {
            out.api = mergeLocalSecretsIntoSection(cleanServer.api, localObj?.api, 'rememberKey');
        }
        return JSON.stringify(out);
    }
    if (key === 'jinhe-phone-market-ai-settings-v1') {
        return JSON.stringify(mergeLocalSecretsIntoSection(cleanServer, localObj));
    }
    return JSON.stringify(cleanServer);
}

function getContext() {
    return globalThis.SillyTavern?.getContext?.() || null;
}

const unsavedLsStamps = new Map();
function loadLocalMeta() {
    let meta = {};
    try {
        const raw = globalThis.localStorage?.getItem(META_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed && typeof parsed === 'object') meta = parsed;
    } catch {}
    for (const [key, stamp] of unsavedLsStamps) {
        if (meta[key]?.source !== 'idb' && timestamp(meta[key]) < stamp.updatedAt) meta[key] = stamp;
        else unsavedLsStamps.delete(key);
    }
    return meta;
}

function saveLocalMeta(meta) {
    try {
        globalThis.localStorage?.setItem(META_STORAGE_KEY, JSON.stringify(meta));
        unsavedLsStamps.clear();
    } catch {
        for (const [key, stamp] of Object.entries(meta)) {
            if (stamp?.source === 'ls') unsavedLsStamps.set(key, stamp);
        }
    }
}

function ensureStore(ctx) {
    const ext = ctx?.extensionSettings;
    if (!ext || typeof ext !== 'object') return null;
    if (!ext[SETTINGS_KEY] || typeof ext[SETTINGS_KEY] !== 'object') {
        ext[SETTINGS_KEY] = {
            version: SYNC_VERSION,
            shared: {},
            profiles: { local: {}, remote: {} },
        };
    }
    const store = ext[SETTINGS_KEY];
    if (!store.shared || typeof store.shared !== 'object') store.shared = {};
    if (!store.profiles || typeof store.profiles !== 'object') store.profiles = {};
    if (!store.profiles.local || typeof store.profiles.local !== 'object') store.profiles.local = {};
    if (!store.profiles.remote || typeof store.profiles.remote !== 'object') store.profiles.remote = {};
    return store;
}

function getBucket(store, key, env) {
    if (ALLOWED_SPLIT_KEYS.has(key)) {
        return store.profiles[env];
    }
    return store.shared;
}

function migrateServerStore(store) {
    let changed = false;
    if (store.version !== SYNC_VERSION) {
        store.version = SYNC_VERSION;
        changed = true;
    }

    const cleanBucket = (bucket, expectedSet) => {
        for (const key of Object.keys(bucket)) {
            if (!expectedSet.has(key)) {
                delete bucket[key];
                changed = true;
                continue;
            }
            const entry = bucket[key];
            if (!entry || typeof entry !== 'object') {
                delete bucket[key];
                changed = true;
                continue;
            }
            if (entry.deleted === true) {
                if (Object.hasOwn(entry, 'value')) {
                    delete entry.value;
                    changed = true;
                }
                continue;
            }
            if (typeof entry.value !== 'string') {
                delete bucket[key];
                changed = true;
                continue;
            }
            const sanitized = sanitizeValueForServer(key, entry.value);
            if (sanitized === null) {
                delete bucket[key];
                changed = true;
            } else if (sanitized !== entry.value) {
                entry.value = sanitized;
                changed = true;
            }
        }
    };

    cleanBucket(store.shared, ALLOWED_SHARED_KEYS);
    cleanBucket(store.profiles.local, ALLOWED_SPLIT_KEYS);
    cleanBucket(store.profiles.remote, ALLOWED_SPLIT_KEYS);
    return changed;
}

function scheduleSave(ctx) {
    if (!ctx) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        saveTimer = null;
        try {
            if (typeof ctx.saveSettingsDebounced === 'function') {
                ctx.saveSettingsDebounced();
            } else if (typeof ctx.saveSettings === 'function') {
                ctx.saveSettings();
            }
        } catch (err) {
            console.warn('[jinhe-phone-settings-sync] Failed to save settings:', err);
        }
    }, 600);
}

// Saves the server copy now. Used when no local revision could reach disk,
// so a reload before the debounced save cannot fall back to an older server value.
async function saveNow(ctx) {
    if (!ctx) return false;
    try {
        if (typeof ctx.saveSettings === 'function') {
            const result = await ctx.saveSettings();
            return result !== false;
        }
    } catch (err) {
        console.warn('[jinhe-phone-settings-sync] Immediate settings save failed:', err);
    }
    return false;
}

// These two legacy appearance keys are outside the v4.3 host's shared IDB set.
// An actual IDB record (or a durable tombstone) still takes precedence.
const legacyAppearanceKeys = new Set(['jinhe-phone-theme', 'jinhe-phone-wallpaper']);
const allKeys = [...ALLOWED_SHARED_KEYS, ...ALLOWED_SPLIT_KEYS];
const apiKey = 'jinhe-phone-api-settings-v1';
const pendingChanges = new Map();
const observedIdbKeys = new Set();
const observedLsKeys = new Set();
const pageOrigin = globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random();
let commitSequence = 0;
const repairKey = key => META_STORAGE_KEY + ':repair:' + key;
const intentKey = key => META_STORAGE_KEY + ':pending:' + key;
const timestamp = stamp => Number(stamp?.updatedAt ?? stamp) || 0;
function readIntent(key) {
    try { return JSON.parse(globalThis.localStorage.getItem(intentKey(key))); } catch { return null; }
}
const stampKey = key => META_STORAGE_KEY + ':' + key;
const revision = () => Number(globalThis.__jinhePhoneChatApiExtVer) || 0;

function withPhoneStore(execute) {
    return new Promise((resolve, reject) => {
        const factory = globalThis.indexedDB;
        if (!factory) return resolve('legacy');
        const req = factory.open(PHONE_IDB_NAME);
        let cancelled = false;
        req.onblocked = () => { cancelled = true; reject(Error('Phone database blocked')); };
        req.onerror = () => { cancelled = true; reject(req.error || Error('Phone database unavailable')); };
        req.onupgradeneeded = ev => {
            ev.target.transaction.abort();
            if (!cancelled) resolve('legacy');
            cancelled = true;
        };
        req.onsuccess = () => {
            const db = req.result;
            if (cancelled) return db.close();
            let tx;
            try {
                if (!db.objectStoreNames.contains(PHONE_IDB_STORE)) {
                    db.close();
                    return resolve('legacy');
                }
                tx = db.transaction(PHONE_IDB_STORE, 'readwrite');
                tx.oncomplete = () => { db.close(); resolve('idb'); };
                tx.onabort = () => { db.close(); reject(tx.error || Error('Phone transaction aborted')); };
                execute(tx.objectStore(PHONE_IDB_STORE), tx);
            } catch (error) {
                tx?.abort();
                db.close();
                reject(error);
            }
        };
    });
}

function recordString(raw) {
    const value = raw && typeof raw === 'object' && Object.hasOwn(raw, 'value') ? raw.value : raw;
    if (typeof value === 'string') return value;
    try { return JSON.stringify(value); }
    catch { return undefined; }
}

function decide(key, raw, stamp, entry, mode, change, legacySecrets) {
    const localTs = timestamp(stamp);
    if (entry?.deleted !== true && typeof entry?.value !== 'string') entry = null;
    const remoteTs = timestamp(entry);
    const deleted = change ? change.value === null : stamp?.deleted === true;
    const localRevision = change?.updatedAt ?? localTs;
    const pull = entry && (mode !== 'push' || entry.deleted) &&
        (remoteTs >= localRevision || (!change && !localRevision && raw === null));
    if (pull) {
        const clean = entry.deleted ? null : sanitizeValueForServer(key, entry.value);
        if (!entry.deleted && clean === null) return null;
        return {
            value: entry.deleted ? null : mergePulledValueWithLocal(key, clean, deleted ? null : raw ?? legacySecrets),
            updatedAt: remoteTs, origin: entry.origin || 'server',
        };
    }
    const value = deleted ? null : raw;
    if (value === null && !deleted) return { value: null };
    const clean = value === null ? null : sanitizeValueForServer(key, value);
    const updatedAt = change?.updatedAt ?? (mode === 'push'
        ? Math.max(Date.now(), localTs + 1, remoteTs + 1) : localTs || Date.now());
    const origin = change?.origin || stamp?.origin || pageOrigin;
    const server = value === null ? { deleted: true, updatedAt, origin }
        : clean !== null && clean.length <= MAX_VALUE_CHARS ? { value: clean, updatedAt, origin } : undefined;
    return { value, updatedAt, origin, server };
}

// Consume an unfinished commit only while its exact row and revision still own the slot.
function restoreCommit(records, key, journal, raw, durable, latest) {
    if (JSON.stringify(durable) !== JSON.stringify(journal.nextStamp) ||
        (raw === undefined ? null : recordString(raw)) !== journal.value) return [raw, durable];
    raw = journal.original;
    durable = journal.durable;
    if (JSON.stringify(latest) !== journal.previous && timestamp(latest) > timestamp(durable) &&
        latest?.source !== 'ls' && (raw !== undefined || latest?.deleted)) {
        if (latest?.deleted) raw = undefined;
        durable = { ...latest, updatedAt: timestamp(latest), source: 'idb' };
    }
    if (raw === undefined) records.delete(key);
    else records.put(raw, key);
    if (durable === undefined) records.delete(stampKey(key));
    else records.put(durable, stampKey(key));
    return [raw, durable];
}

async function finishCommits(keys, commitId, invalidated) {
    if (!keys.size) return;
    await withPhoneStore(records => {
        for (const key of keys) {
            const marker = records.get(repairKey(key));
            marker.onsuccess = () => {
                const journal = marker.result;
                if (journal?.commitId !== commitId) return;
                records.delete(repairKey(key));
                if (!invalidated.has(key)) return;
                const row = records.get(key), stamp = records.get(stampKey(key));
                stamp.onsuccess = () => restoreCommit(records, key, journal, row.result, stamp.result, loadLocalMeta()[key]);
            };
        }
    });
}

async function coordinate(ctx, env, mode, change, keys = change ? [change.key] : allKeys) {
    const store = ensureStore(ctx);
    if (!store) return mode === 'push' ? 0 : false;
    const invalidated = new Set();
    const journals = new Set();
    const commitId = pageOrigin + ':' + ++commitSequence;
    let retryChange = false;
    const refreshHost = [];
    const plans = new Map();
    let meta;
    function plan(key, source, raw, durable, legacySecrets) {
        const migratingDelete = source === 'idb' && change?.source === 'ls' && change.value === null &&
            raw === null && durable?.updatedAt == null && !durable?.deleted && !durable?.migrated;
        if (change && (pendingChanges.get(change.source + key) !== change ||
            (source !== change.source && !migratingDelete) || change.value !== raw)) return;
        if (!change && pendingChanges.has(source + key)) return;
        const previous = meta[key];
        const foreign = source === 'idb' && previous?.source === 'ls' && raw !== null;
        const stamp = durable?.updatedAt != null || durable?.deleted ? durable : foreign ? undefined : previous;
        if (change && (timestamp(stamp) > change.updatedAt ||
            (source === 'ls' && supersedes(readIntent(key), change)))) return;
        const bucket = getBucket(store, key, env);
        const decision = decide(key, raw, stamp, bucket[key], mode, change, legacySecrets);
        if (!decision) return;
        const nextStamp = decision.updatedAt === undefined ? undefined
            : { updatedAt: decision.updatedAt, deleted: decision.value === null, source, origin: decision.origin };
        if (nextStamp && durable?.migrated) nextStamp.migrated = true;
        const result = { ...decision, source, nextStamp, raw, previous: JSON.stringify(previous),
            remote: JSON.stringify(bucket[key]), version: revision() };
        plans.set(key, result);
        return result;
    }

    const authority = new Set();
    const initialVersion = revision();
    const database = await withPhoneStore((records, tx) => {
        const initialMeta = loadLocalMeta();
        const initialEntries = new Map(keys.map(key => [key, JSON.stringify(getBucket(store, key, env)[key])]));
        const values = new Map(), stamps = new Map(), unfinished = new Map();
        let remaining = keys.length * 3;
        function readRecord(key, id, target) {
            const req = records.get(id);
            req.onerror = () => tx.abort();
            req.onsuccess = () => {
                target.set(key, req.result);
                if (--remaining) return;
                // Decide against one serialized IDB snapshot and update its metadata atomically.
                meta = loadLocalMeta();
                for (const k of keys) {
                    let raw = values.get(k), durable = stamps.get(k);
                    const prior = unfinished.get(k);
                    if (prior) {
                        if (JSON.stringify(meta[k]) !== JSON.stringify(prior.nextStamp)) {
                            [raw, durable] = restoreCommit(records, k, prior, raw, durable, meta[k]);
                        }
                        records.delete(repairKey(k));
                    }
                    if (legacyAppearanceKeys.has(k) && raw === undefined && !durable && meta[k]?.source !== 'idb') continue;
                    const unclaimed = raw === undefined && durable?.updatedAt == null && !durable?.deleted && !durable?.migrated &&
                        !meta[k]?.deleted;
                    if (unclaimed && change?.source === 'ls' && change.value !== null) continue;
                    authority.add(k);

                    if (JSON.stringify(initialMeta[k]) !== JSON.stringify(meta[k]) ||
                        initialEntries.get(k) !== JSON.stringify(getBucket(store, k, env)[k]) ||
                        (k === apiKey && revision() !== initialVersion)) {
                        retryChange = Boolean(change);
                        continue;
                    }
                    const current = raw === undefined ? null : recordString(raw);
                    // Structured-clone can hold values (e.g. cycles) that are not JSON settings.
                    if (current === undefined) {
                        plans.set(k, { source: 'idb', value: null, previous: JSON.stringify(meta[k]),
                            remote: initialEntries.get(k), version: initialVersion });
                        continue;
                    }
                    const legacySecrets = k === apiKey && raw === undefined && !durable?.deleted && !meta[k]?.deleted
                        ? globalThis.localStorage.getItem(k) : null;
                    const p = plan(k, 'idb', current, durable, legacySecrets);
                    if (!p) continue;
                    if (p.nextStamp && (current !== p.value || JSON.stringify(durable) !== JSON.stringify(p.nextStamp))) {
                        // The rollback image commits atomically with the speculative row, even at LS quota.
                        const journal = { commitId, original: raw, durable, previous: p.previous, nextStamp: p.nextStamp, value: p.value };
                        records.put(journal, repairKey(k));
                        journals.add(k);
                    }
                    if (current !== p.value) {
                        if (p.value === null) records.delete(k);
                        else records.put(p.value, k);
                    }
                    if (p.nextStamp && JSON.stringify(durable) !== JSON.stringify(p.nextStamp)) records.put(p.nextStamp, stampKey(k));
                }
            };
        }
        for (const key of keys) {
            readRecord(key, key, values);
            readRecord(key, stampKey(key), stamps);
            readRecord(key, repairKey(key), unfinished);
        }
    }).catch(error => {
        // A confirmed LS owner can record an edit while IDB is unavailable.
        const owner = change && loadLocalMeta()[change.key]?.source;
        if (change?.source !== 'ls' || !(owner === 'ls' || (!owner && observedLsKeys.has(change.key)))) throw error;
        authority.clear();
        plans.clear();
        journals.clear();
        return 'unavailable';
    });

    if (database === 'idb' || database === 'legacy') {
        for (const key of keys) {
            if (authority.has(key)) {
                observedIdbKeys.add(key);
                observedLsKeys.delete(key);
            } else if (!observedIdbKeys.has(key)) observedLsKeys.add(key);
        }
    }
    meta = loadLocalMeta();
    const currentStore = ensureStore(ctx);
    let changed = false, count = 0, metaDirty = false;
    let lsFailed = false;
    // Classify all committed IDB rows before touching unrelated LS settings.
    for (const [key, p] of plans) {
        if (JSON.stringify(meta[key]) !== p.previous || JSON.stringify(getBucket(currentStore, key, env)[key]) !== p.remote ||
            (key === apiKey && revision() !== p.version) ||
            (pendingChanges.has('idb' + key) && pendingChanges.get('idb' + key) !== change)) {
            invalidated.add(key);
            retryChange = Boolean(change);
        }
    }
    for (const key of keys) {
        if (invalidated.has(key)) continue;
        if (!authority.has(key)) {
            // A missing database cannot undo a previously confirmed takeover.
            if (database === 'legacy' && (meta[key]?.source === 'idb' || observedIdbKeys.has(key) || pendingChanges.has('idb' + key))) continue;
            if (key === apiKey && revision() !== initialVersion) continue;
            plan(key, 'ls', globalThis.localStorage.getItem(key));
        }
        const p = plans.get(key);
        const bucket = getBucket(currentStore, key, env);
        if (!p) continue;
        if (p.source === 'ls' && p.raw !== p.value) {
            isHydrating = true;
            try {
                if (p.value === null) globalThis.localStorage.removeItem(key);
                else globalThis.localStorage.setItem(key, p.value);
            } catch (error) {
                console.warn('[jinhe-phone-settings-sync] Local setting write failed:', key, error);
                lsFailed = true;
                continue;
            } finally { isHydrating = false; }
        }
        if (p.nextStamp && JSON.stringify(p.nextStamp) !== p.previous) {
            meta[key] = p.nextStamp;
            metaDirty = true;
        }
        if (p.server) {
            count++;
            if (JSON.stringify(p.server) !== p.remote) {
                bucket[key] = p.server;
                changed = true;
            }
        }
        if (p.source === 'idb' && (mode === 'observe' || p.raw !== p.value || p.previous !== JSON.stringify(p.nextStamp))) refreshHost.push(key);
        if (key === apiKey) publishPhoneChatApiCache(p.value, p.nextStamp);
    }
    if (metaDirty || unsavedLsStamps.size) saveLocalMeta(meta);
    let urgentFailed = false;
    const needsSave = migrateServerStore(currentStore) || changed;
    // A failed immediate save leaves the pending change in memory. Retry even if
    // its bucket already contains the desired value from the previous attempt.
    if (change?.source === 'ls' && unsavedLsStamps.get(change.key)?.updatedAt === change.updatedAt) {
        urgentFailed = !await saveNow(ctx);
    } else if (needsSave) scheduleSave(ctx);
    if (refreshHost.length && globalThis.dispatchEvent) {
        const reads = [];
        globalThis.dispatchEvent(new CustomEvent('jinhe-phone-storage-commit', {
            detail: { keys: refreshHost, waitUntil: promise => reads.push(promise) },
        }));
        await Promise.allSettled(reads);
    }
    await finishCommits(journals, commitId, invalidated);
    if (invalidated.size) {
        const retry = [...invalidated].filter(key => plans.get(key).raw !== plans.get(key).value);
        if (retry.length) await coordinate(ctx, env, 'pull', undefined, retry);
    }
    if (retryChange && pendingChanges.get(change.source + change.key) === change) {
        return coordinate(ctx, env, mode, change, keys);
    }
    return mode === 'push' ? count : !lsFailed && !urgentFailed;
}

function sameIntent(a, b) {
    return a && b && a.origin === b.origin && a.updatedAt === b.updatedAt;
}

function supersedes(candidate, current) {
    return candidate && (!current || (candidate.updatedAt >= current.updatedAt && !sameIntent(candidate, current)));
}

async function flushChange(ctx, env, change) {
    const slot = change.source + change.key;
    if (pendingChanges.get(slot) !== change) return true;
    if (!await coordinate(ctx, env, 'write', change)) return false;
    if (pendingChanges.get(slot) !== change) return true;
    pendingChanges.delete(slot);
    if (change.source === 'ls' && sameIntent(readIntent(change.key), change)) {
        try { globalThis.localStorage.removeItem(intentKey(change.key)); } catch {}
    }
    return true;
}

function enqueue(ctx, env, mode, change, keys) {
    const run = async () => {
        if (change) return flushChange(ctx, env, change);
        for (const key of keys || allKeys) {
            const intent = readIntent(key);
            if (supersedes(intent, pendingChanges.get('ls' + key))) {
                const value = globalThis.localStorage.getItem(key);
                if ((value === null) === intent.deleted) pendingChanges.set('ls' + key, { ...intent, key, value, source: 'ls' });
            }
        }
        let pendingFailed = false;
        for (const pending of [...pendingChanges.values()]) {
            if (!await flushChange(ctx, env, pending)) pendingFailed = true;
        }
        const result = await coordinate(ctx, env, mode, undefined, keys);
        return pendingFailed && mode !== 'push' ? false : result;
    };
    idbSyncQueue = idbSyncQueue.then(() => globalThis.navigator?.locks
        ? globalThis.navigator.locks.request(META_STORAGE_KEY, run) : run()).catch(error => {
        console.warn('[jinhe-phone-settings-sync]', error);
        return mode === 'push' ? 0 : false;
    });
    return idbSyncQueue;
}

function recordLocalChange(ctx, env, key, value, source, stamp) {
    if (isHydrating || !shouldSyncKey(key)) return false;
    source = source === 'idb' ? 'idb' : 'ls';
    const store = ensureStore(ctx);
    const updatedAt = stamp?.updatedAt ?? Math.max(Date.now(), timestamp(loadLocalMeta()[key]) + 1,
        timestamp(pendingChanges.get(source + key)) + 1, timestamp(readIntent(key)) + 1,
        timestamp(getBucket(store, key, env)[key]) + 1);
    const change = { key, value, source, updatedAt, origin: stamp?.origin || pageOrigin };
    pendingChanges.set(source + key, change);
    if (source === 'ls') {
        try {
            globalThis.localStorage.setItem(intentKey(key), JSON.stringify({ updatedAt, origin: change.origin, deleted: value === null }));
        } catch (error) { console.warn('[jinhe-phone-settings-sync] Pending edit retained in memory:', key, error); }
    }
    enqueue(ctx, env, 'write', change);
    return true;
}

function installStorageHookOnWindow(win, ctx, env) {
    try {
        const proto = win?.Storage?.prototype;
        if (!proto || proto.__jinhePhoneSyncInstalled) return;

        const origSetItem = proto.setItem;
        const origRemoveItem = proto.removeItem;

        proto.setItem = function jinheSyncSetItem(key, value) {
            const result = origSetItem.call(this, key, value);
            try {
                if (this === win.localStorage) {
                    recordLocalChange(ctx, env, String(key), String(value), 'ls');
                }
            } catch {}
            return result;
        };

        proto.removeItem = function jinheSyncRemoveItem(key) {
            const result = origRemoveItem.call(this, key);
            try {
                if (this === win.localStorage) {
                    recordLocalChange(ctx, env, String(key), null, 'ls');
                }
            } catch {}
            return result;
        };

        proto.__jinhePhoneSyncInstalled = true;
    } catch {}
}

function isJinhePhoneIframe(node) {
    if (!node || node.tagName !== 'IFRAME') return false;
    return node.title === '金河九号随身机' || Boolean(node.jinhePhoneBridge);
}

function patchJinheIframe(iframe, ctx, env) {
    if (!isJinhePhoneIframe(iframe)) return;

    const inject = () => {
        try {
            const win = iframe.contentWindow;
            if (!win) return;
            if (!win.SillyTavern && globalThis.SillyTavern) {
                win.SillyTavern = globalThis.SillyTavern;
            }
            installStorageHookOnWindow(win, ctx, env);
        } catch {}
    };

    inject();
    if (!iframe.__jinheHostBridgeBound) {
        iframe.__jinheHostBridgeBound = true;
        iframe.addEventListener('load', inject);
    }
}

function installIframeObserver(ctx, env) {
    if (typeof globalThis.MutationObserver !== 'function' || !globalThis.document?.documentElement) return;

    try {
        for (const iframe of globalThis.document.querySelectorAll('iframe')) {
            patchJinheIframe(iframe, ctx, env);
        }
    } catch {}

    const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
            for (const node of m.addedNodes) {
                if (!node || node.nodeType !== 1) continue;
                if (node.tagName === 'IFRAME') {
                    patchJinheIframe(node, ctx, env);
                } else if (node.childElementCount !== 0) {
                    // Streaming text and leaf elements never contain frames. Search only the inserted subtree.
                    const frames = node.getElementsByTagName?.('iframe') ?? node.querySelectorAll?.('iframe') ?? [];
                    for (const iframe of frames) {
                        patchJinheIframe(iframe, ctx, env);
                    }
                }
            }
        }
    });
    observer.observe(globalThis.document.documentElement, { childList: true, subtree: true });
}

function installStorageHook(ctx, env) {
    installStorageHookOnWindow(globalThis, ctx, env);

    if (typeof globalThis.addEventListener === 'function') {
        globalThis.addEventListener('storage', (ev) => {
            if (!ev || ev.storageArea !== globalThis.localStorage || !ev.key) return;
            if (ev.key === META_STORAGE_KEY) {
                let before;
                try { before = JSON.parse(ev.oldValue || '{}') || {}; } catch { before = {}; }
                const meta = loadLocalMeta();
                const keys = allKeys.filter(key => JSON.stringify(meta[key]) !== JSON.stringify(before[key]));
                if (keys.length) enqueue(ctx, env, 'observe', undefined, keys);
            } else if (shouldSyncKey(ev.key) && globalThis.localStorage.getItem(ev.key) === ev.newValue) {
                // A browser storage event has no revision. Only the writer creates an edit.
                // Its intent/meta event follows; a delayed or repeated data event is a pull.
                enqueue(ctx, env, 'observe', undefined, [ev.key]);
            }
        });
    }
}

function init() {
    const ctx = getContext();
    const env = detectEnv();
    if (!ctx) return;

    const store = ensureStore(ctx);
    if (!store) return;
    if (migrateServerStore(store)) scheduleSave(ctx);
    enqueue(ctx, env, 'pull');
    installStorageHook(ctx, env);
    installIframeObserver(ctx, env);

    globalThis.__JINHE_PHONE_SYNC__ = {
        version: SYNC_VERSION,
        env,
        allowSharedKeys: [...ALLOWED_SHARED_KEYS],
        splitKeys: [...ALLOWED_SPLIT_KEYS],
        shouldSyncKey,
        onStorageWrite(key, value, source = 'idb', stamp) {
            return recordLocalChange(ctx, env, key, value == null ? null : String(value), source, stamp);
        },
        // await forcePushLocal() resolves to the number of published entries.
        async forcePushLocal() {
            return enqueue(ctx, env, 'push');
        },
        forcePullServer() {
            return enqueue(ctx, env, 'pull');
        },
        whenReady() {
            return idbSyncQueue;
        },
    };
}

init();
