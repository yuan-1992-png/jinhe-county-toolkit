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
const URL_FIELD_RE = /^(?:base|baseUrl|base_url|url|endpoint|reverse_proxy|reverseProxy)$/i;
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
        return trimmed.replace(/^(https?:\/\/)[^/@]+@/i, '$1').split('#')[0].replace(/\/+$/, '');
    }
}

function publishPhoneChatApiCache(value) {
    try {
        const nextVer = (Number(globalThis.__jinhePhoneChatApiExtVer) || 0) + 1;
        globalThis.__jinhePhoneChatApiExtVer = nextVer;
        if (value === null || value === undefined) {
            globalThis.__jinhePhoneChatApi = null;
            return;
        }
        const parsed = typeof value === 'string' ? JSON.parse(value) : value;
        const c = parsed?.chat && typeof parsed.chat === 'object' ? parsed.chat : null;
        const fwd = typeof c?.forward === 'string' ? c.forward.trim() : '';
        if (!c || (fwd && fwd !== 'self' && fwd !== 'relay')) {
            globalThis.__jinhePhoneChatApi = null;
            return;
        }
        const base = normalizeBaseUrl(c.base);
        const model = typeof c.model === 'string' ? c.model.trim() : '';
        const key = typeof c.key === 'string' ? c.key.trim() : '';
        globalThis.__jinhePhoneChatApi = (base || model || key)
            ? { chat: { forward: fwd || 'self', base, model, key } }
            : null;
    } catch {
        globalThis.__jinhePhoneChatApiExtVer = (Number(globalThis.__jinhePhoneChatApiExtVer) || 0) + 1;
        globalThis.__jinhePhoneChatApi = null;
    }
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
        if (URL_FIELD_RE.test(k) && typeof v === 'string') {
            out[k] = sanitizeUrlForServer(v);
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
        if (!parsed || typeof parsed !== 'object') return raw;
        return JSON.stringify(stripSecretsDeep(parsed));
    } catch {
        return raw;
    }
}

function mergeLocalSecretsIntoSection(serverSection, localSection, rememberField) {
    if (!serverSection || typeof serverSection !== 'object') return serverSection;
    const merged = { ...serverSection };
    if (!localSection || typeof localSection !== 'object') return merged;
    const pickEndpoint = sec => sec.base ?? sec.baseUrl ?? sec.base_url ?? sec.url ?? sec.endpoint ?? sec.reverse_proxy ?? sec.reverseProxy ?? '';
    const serverBase = sanitizeUrlForServer(pickEndpoint(serverSection));
    const localBase = sanitizeUrlForServer(pickEndpoint(localSection));
    const sameProviderDefault = !serverBase && !localBase &&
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

function loadLocalMeta() {
    try {
        const raw = globalThis.localStorage?.getItem(META_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function saveLocalMeta(meta) {
    try {
        globalThis.localStorage?.setItem(META_STORAGE_KEY, JSON.stringify(meta));
    } catch {}
}

function getLocalTimestamp(key) {
    const meta = loadLocalMeta();
    return Number.isFinite(Number(meta[key])) ? Number(meta[key]) : 0;
}

function setLocalTimestamp(key, ts) {
    const meta = loadLocalMeta();
    meta[key] = Number(ts) || Date.now();
    saveLocalMeta(meta);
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
            if (entry.deleted === true) continue;
            if (typeof entry.value !== 'string') {
                delete bucket[key];
                changed = true;
                continue;
            }
            const sanitized = sanitizeValueForServer(key, entry.value);
            if (sanitized !== entry.value) {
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

function withPhoneIdbStore(mode, execute) {
    return new Promise((resolve) => {
        try {
            const factory = globalThis.indexedDB;
            if (!factory || typeof factory.open !== 'function') return resolve({ ok: false, result: null });
            const req = factory.open(PHONE_IDB_NAME);
            let aborted = false;
            req.onupgradeneeded = (ev) => {
                // Do not bootstrap a fresh schema before the Nine Phone host script creates it.
                aborted = true;
                try { ev?.target?.transaction?.abort(); } catch {}
                try { req.result?.close?.(); } catch {}
                resolve({ ok: false, result: null });
            };
            req.onsuccess = () => {
                if (aborted) return;
                const db = req.result;
                let settled = false;
                const finish = (ok, result) => {
                    if (settled) return;
                    settled = true;
                    try { db?.close?.(); } catch {}
                    resolve({ ok, result });
                };
                try {
                    if (!db?.objectStoreNames?.contains?.(PHONE_IDB_STORE)) return finish(false, null);
                    const tx = db.transaction(PHONE_IDB_STORE, mode);
                    let out = null;
                    tx.oncomplete = () => finish(true, out);
                    tx.onerror = () => finish(false, null);
                    tx.onabort = () => finish(false, null);
                    execute(tx.objectStore(PHONE_IDB_STORE), val => { out = val; }, () => { try { tx.abort(); } catch {} });
                } catch {
                    finish(false, null);
                }
            };
            req.onerror = () => resolve({ ok: false, result: null });
        } catch {
            resolve({ ok: false, result: null });
        }
    });
}

function recordLocalChange(ctx, env, key, value, isRemove = false) {
    if (isHydrating || !shouldSyncKey(key)) return;
    const store = ensureStore(ctx);
    if (!store) return;

    const bucket = getBucket(store, key, env);
    const now = Date.now();
    if (isRemove) {
        const existing = bucket[key];
        if (!existing || existing.deleted !== true) {
            bucket[key] = { deleted: true, updatedAt: now };
            setLocalTimestamp(key, now);
            scheduleSave(ctx);
        }
        return;
    }

    const sanitized = sanitizeValueForServer(key, String(value));
    if (sanitized.length > MAX_VALUE_CHARS) {
        console.warn(`[jinhe-phone-settings-sync] Skipped oversized key "${key}" (${sanitized.length} chars)`);
        return;
    }

    const existing = bucket[key];
    if (existing && existing.deleted !== true && existing.value === sanitized) {
        setLocalTimestamp(key, now);
        return;
    }
    bucket[key] = { value: sanitized, updatedAt: now };
    setLocalTimestamp(key, now);
    scheduleSave(ctx);
}

function hydrateAndBootstrap(ctx, env) {
    const store = ensureStore(ctx);
    const ls = globalThis.localStorage;
    if (!store || !ls) return false;

    let dirtyServer = migrateServerStore(store);
    isHydrating = true;
    try {
        // 1) Pull server -> localStorage for allowlisted shared keys & current env profile keys
        const pullBuckets = [store.shared, store.profiles[env]];
        for (const bucket of pullBuckets) {
            for (const [key, entry] of Object.entries(bucket)) {
                if (!shouldSyncKey(key) || !entry || typeof entry !== 'object') continue;
                const entryTs = Number(entry.updatedAt) || 0;
                if (entry.deleted === true) {
                    if (entryTs >= getLocalTimestamp(key)) {
                        if (ls.getItem(key) !== null) ls.removeItem(key);
                        setLocalTimestamp(key, entryTs);
                        if (key === 'jinhe-phone-api-settings-v1') publishPhoneChatApiCache(null);
                    }
                    continue;
                }
                if (typeof entry.value === 'string') {
                    const currentLocal = ls.getItem(key);
                    const merged = mergePulledValueWithLocal(key, entry.value, currentLocal);
                    if (currentLocal !== merged) {
                        ls.setItem(key, merged);
                    }
                    if (entryTs > getLocalTimestamp(key)) {
                        setLocalTimestamp(key, entryTs);
                    }
                    if (key === 'jinhe-phone-api-settings-v1') publishPhoneChatApiCache(merged);
                }
            }
        }

        // 2) Seed server from localStorage for allowlisted keys not yet tracked on server (never resurrect tombstones)
        for (let i = 0; i < ls.length; i++) {
            const key = ls.key(i);
            if (!shouldSyncKey(key)) continue;
            const bucket = getBucket(store, key, env);
            if (!Object.prototype.hasOwnProperty.call(bucket, key)) {
                const rawVal = ls.getItem(key);
                if (typeof rawVal !== 'string') continue;
                const sanitized = sanitizeValueForServer(key, rawVal);
                if (sanitized.length <= MAX_VALUE_CHARS) {
                    const now = Date.now();
                    bucket[key] = { value: sanitized, updatedAt: now };
                    setLocalTimestamp(key, now);
                    dirtyServer = true;
                }
            }
        }
    } finally {
        isHydrating = false;
    }

    if (dirtyServer) {
        scheduleSave(ctx);
    }
    return true;
}

async function hydrateIndexedDb(ctx, env) {
    const store = ensureStore(ctx);
    if (!store) return false;

    const keysToCheck = [...ALLOWED_SHARED_KEYS, ...ALLOWED_SPLIT_KEYS];
    let dirtyServer = false;
    let publishedApiUpdate = false;
    let publishedApiValue = undefined;

    // Perform read, timestamp conflict check, and write/delete atomically inside ONE readwrite transaction
    const txRes = await withPhoneIdbStore('readwrite', (idbStore, setResult) => {
        if (!keysToCheck.length) {
            setResult(true);
            return;
        }
        let left = keysToCheck.length;
        const doneOne = () => {
            if (--left === 0) setResult(true);
        };
        for (const key of keysToCheck) {
            const req = idbStore.get(key);
            req.onsuccess = () => {
                try {
                    const bucket = getBucket(store, key, env);
                    const hasServerEntry = Object.prototype.hasOwnProperty.call(bucket, key);
                    const entry = hasServerEntry ? bucket[key] : null;
                    const idbRaw = req.result;
                    const idbStr = (idbRaw !== undefined && idbRaw !== null)
                        ? (typeof idbRaw === 'string' ? idbRaw : String(idbRaw))
                        : null;
                    const localTs = getLocalTimestamp(key);

                    if (entry && entry.deleted === true) {
                        const entryTs = Number(entry.updatedAt) || 0;
                        // Re-evaluate inside this readwrite tx: only delete if no newer local write occurred
                        if (entryTs >= localTs) {
                            if (idbStr !== null) idbStore.delete(key);
                            setLocalTimestamp(key, entryTs);
                            if (key === 'jinhe-phone-api-settings-v1') {
                                publishedApiUpdate = true;
                                publishedApiValue = null;
                            }
                        }
                    } else if (entry && typeof entry.value === 'string') {
                        const entryTs = Number(entry.updatedAt) || 0;
                        if (entryTs >= localTs || idbStr === null) {
                            const merged = mergePulledValueWithLocal(key, entry.value, idbStr);
                            if (idbStr !== merged) idbStore.put(String(merged), key);
                            if (entryTs > localTs) setLocalTimestamp(key, entryTs);
                            if (key === 'jinhe-phone-api-settings-v1') {
                                publishedApiUpdate = true;
                                publishedApiValue = merged;
                            }
                        }
                    } else if (!hasServerEntry && typeof idbStr === 'string' && idbStr.length > 0) {
                        const sanitized = sanitizeValueForServer(key, idbStr);
                        if (sanitized.length <= MAX_VALUE_CHARS) {
                            const now = Date.now();
                            bucket[key] = { value: sanitized, updatedAt: now };
                            setLocalTimestamp(key, now);
                            dirtyServer = true;
                        }
                    }
                } finally {
                    doneOne();
                }
            };
            req.onerror = () => doneOne();
        }
    });

    if (!txRes.ok) return false;
    if (publishedApiUpdate) publishPhoneChatApiCache(publishedApiValue);
    if (dirtyServer) scheduleSave(ctx);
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
                    recordLocalChange(ctx, env, String(key), value, false);
                }
            } catch {}
            return result;
        };

        proto.removeItem = function jinheSyncRemoveItem(key) {
            const result = origRemoveItem.call(this, key);
            try {
                if (this === win.localStorage) {
                    recordLocalChange(ctx, env, String(key), null, true);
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
                } else if (typeof node.querySelectorAll === 'function') {
                    for (const iframe of node.querySelectorAll('iframe')) {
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
            if (ev.newValue === null) {
                recordLocalChange(ctx, env, ev.key, null, true);
            } else {
                recordLocalChange(ctx, env, ev.key, ev.newValue, false);
            }
        });
    }
}

function init() {
    const ctx = getContext();
    const env = detectEnv();
    if (!ctx) return;

    hydrateAndBootstrap(ctx, env);
    idbSyncQueue = idbSyncQueue.then(() => hydrateIndexedDb(ctx, env)).catch(() => false);
    installStorageHook(ctx, env);
    installIframeObserver(ctx, env);

    globalThis.__JINHE_PHONE_SYNC__ = {
        version: SYNC_VERSION,
        env,
        allowSharedKeys: [...ALLOWED_SHARED_KEYS],
        splitKeys: [...ALLOWED_SPLIT_KEYS],
        shouldSyncKey,
        onStorageWrite(key, value) {
            const strKey = String(key || '');
            if (!shouldSyncKey(strKey)) return false;
            if (value === null || value === undefined) {
                recordLocalChange(ctx, env, strKey, null, true);
            } else {
                recordLocalChange(ctx, env, strKey, String(value), false);
            }
            return true;
        },
        forcePushLocal() {
            const store = ensureStore(ctx);
            const ls = globalThis.localStorage;
            if (!store || !ls) return 0;
            let count = 0;
            const now = Date.now();
            for (const key of [...ALLOWED_SHARED_KEYS, ...ALLOWED_SPLIT_KEYS]) {
                const rawVal = ls.getItem(key);
                if (typeof rawVal !== 'string') continue;
                const sanitized = sanitizeValueForServer(key, rawVal);
                if (sanitized.length <= MAX_VALUE_CHARS) {
                    getBucket(store, key, env)[key] = { value: sanitized, updatedAt: now };
                    setLocalTimestamp(key, now);
                    count++;
                }
            }
            if (count > 0) scheduleSave(ctx);
            return count;
        },
        forcePullServer() {
            const ok = hydrateAndBootstrap(ctx, env);
            idbSyncQueue = idbSyncQueue.then(() => hydrateIndexedDb(ctx, env)).catch(() => false);
            return ok;
        },
        whenReady() {
            return idbSyncQueue;
        },
    };
}

init();
