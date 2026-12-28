const SCOPE = 'global:preferences';
const PIN = 'jinhe_toolkit_api_preset_v1';
const CHANGED = 'ub-statusbar-config-changed';
const clean = value => typeof value === 'string' ? value.trim() : '';
const record = value => value && typeof value === 'object' && !Array.isArray(value);

const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (value, count) => (value >>> count) | (value << (32 - count));

// 纯 JS 同步 SHA-256，与统一状态栏 external-storage-codec 同源；
// 不依赖安全上下文才提供的 crypto.subtle 或未加载的 CryptoJS（兼容局域网/Tailscale HTTP 访问）。
export function sha256Hex(text) {
    const input = new TextEncoder().encode(String(text));
    const bitLength = input.length * 8;
    const paddedLength = Math.ceil((input.length + 9) / 64) * 64;
    const padded = new Uint8Array(paddedLength);
    padded.set(input);
    padded[input.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000));
    view.setUint32(paddedLength - 4, bitLength >>> 0);

    const hash = new Uint32Array([
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ]);
    const words = new Uint32Array(64);

    for (let offset = 0; offset < paddedLength; offset += 64) {
        for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4);
        for (let i = 16; i < 64; i++) {
            const w15 = words[i - 15], w2 = words[i - 2];
            const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
            const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
            words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
        }
        let [a, b, c, d, e, f, g, h] = hash;
        for (let i = 0; i < 64; i++) {
            const sum1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const ch = (e & f) ^ (~e & g);
            const t1 = (h + sum1 + ch + SHA256_K[i] + words[i]) >>> 0;
            const sum0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const t2 = (sum0 + maj) >>> 0;
            h = g; g = f; f = e; e = (d + t1) >>> 0;
            d = c; c = b; b = a; a = (t1 + t2) >>> 0;
        }
        hash[0] = (hash[0] + a) >>> 0; hash[1] = (hash[1] + b) >>> 0;
        hash[2] = (hash[2] + c) >>> 0; hash[3] = (hash[3] + d) >>> 0;
        hash[4] = (hash[4] + e) >>> 0; hash[5] = (hash[5] + f) >>> 0;
        hash[6] = (hash[6] + g) >>> 0; hash[7] = (hash[7] + h) >>> 0;
    }
    return Array.from(hash, word => word.toString(16).padStart(8, '0')).join('');
}

function fail(code) {
    const error = Error(code);
    error.code = code;
    return error;
}

function sorted(_, value) {
    if (!record(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
}

function hostContexts(host) {
    const list = [];
    for (const win of [host, safeGet(host, 'parent'), safeGet(host, 'top')]) {
        if (!win) continue;
        const st = safeGet(win, 'SillyTavern');
        if (!st) continue;
        if (typeof st.getContext === 'function') {
            try { const ctx = st.getContext(); if (ctx) list.push(ctx); } catch {}
        }
        list.push(st);
    }
    return list;
}

function safeGet(obj, key) {
    try { return obj?.[key]; } catch { return undefined; }
}

function requestHeaders(host) {
    for (const ctx of hostContexts(host)) {
        if (typeof ctx?.getRequestHeaders === 'function') {
            try {
                const headers = ctx.getRequestHeaders();
                if (record(headers)) return headers;
            } catch {}
        }
    }
    return null;
}

const PREF_PATH_PREFIX = '/user/files/usb_global_preferences_' + sha256Hex(SCOPE).slice(0, 24) + '.json?v=';

async function readPreferences(host) {
    const init = {
        method: 'GET', cache: 'no-store', credentials: 'same-origin', redirect: 'error',
        signal: AbortSignal.timeout(10000),
    };
    const headers = requestHeaders(host);
    if (headers) init.headers = headers;
    let res;
    try {
        res = await host.fetch(PREF_PATH_PREFIX + Date.now(), init);
    } catch {
        throw fail('PREF_FETCH_FAILED');
    }
    if (res.status === 404) return {};
    if (!res.ok) throw fail('PREF_HTTP_ERROR');
    let body;
    try {
        body = await res.json();
    } catch {
        throw fail('PREF_BAD_JSON');
    }
    if (!record(body)) throw fail('PREF_BAD_ENVELOPE');
    const { checksum, ...data } = body;
    if (data.schema !== 3 || data.kind !== 'global-preferences' || data.scopeId !== SCOPE ||
        !Number.isInteger(data.revision) || data.revision < 0 || !Number.isFinite(data.updatedAt) ||
        !record(data.value) || checksum !== sha256Hex(JSON.stringify(data, sorted))) {
        throw fail('PREF_BAD_ENVELOPE');
    }
    return data.value;
}

function sampling(value) {
    return value === 'same_as_preset' || Number.isFinite(value) ? value : 'unset';
}

function presetOf(p) {
    const id = clean(p?.id);
    const model = clean(p?.model);
    const apiurl = clean(p?.url);
    if (!id || !model || !/^https?:\/\//i.test(apiurl)) return null;
    try {
        const url = new URL(apiurl);
        if (url.username || url.password || url.search || url.hash) return null;
    } catch { return null; }
    return {
        id, name: clean(p.name) || model,
        api: {
            apiurl, model, max_tokens: sampling(p.maxTokens), temperature: sampling(p.temperature),
            frequency_penalty: sampling(p.frequencyPenalty), presence_penalty: sampling(p.presencePenalty),
            top_p: sampling(typeof p.topP === 'number' && !(p.topP > 0 && p.topP <= 1) ? null : p.topP),
            top_k: sampling(p.topK),
        },
    };
}

function readSecrets(host) {
    for (const ctx of hostContexts(host)) {
        const raw = ctx?.extensionSettings?.__userscripts?.unified_statusbar__settings_v1;
        if (record(raw?.secrets)) return raw.secrets;
        if (typeof raw === 'string') {
            try {
                const parsed = JSON.parse(raw);
                if (record(parsed?.secrets)) return parsed.secrets;
            } catch {}
        }
    }
    return {};
}

// 缓存中仅保留白名单字段。请求发送前才从酒馆读取密钥，不从偏好文件取 key。
export function createStatusbar(host, changed) {
    let pinned = '', presets = [], active = '', custom = false, pending, loaded = false, failedCode = '';
    try { pinned = host.localStorage?.getItem(PIN) || ''; } catch {}

    function refresh() {
        const task = readPreferences(host).then(cfg => {
            if (pending !== task) return;
            custom = cfg.apiMode === 'custom';
            active = clean(cfg.activeApiPresetId);
            presets = Array.isArray(cfg.customApiPresets) ? cfg.customApiPresets.map(presetOf).filter(Boolean) : [];
            loaded = true;
            failedCode = '';
        }).catch(err => {
            if (pending === task) failedCode = err?.code || 'PREF_FETCH_FAILED';
        }).finally(() => {
            if (pending !== task) return;
            pending = null;
            changed();
        });
        pending = task;
        return task;
    }

    const targets = new Set([host]);
    for (const key of ['parent', 'top']) {
        const win = safeGet(host, key);
        if (win) targets.add(win);
    }
    for (const target of targets) {
        try { target.addEventListener?.(CHANGED, refresh); } catch {}
    }

    function selection() {
        if (failedCode) throw fail(failedCode);
        if (!pinned && !custom) return null;
        const id = pinned || active;
        const preset = presets.find(p => p.id === id);
        if (!preset) throw fail('PRESET_NOT_FOUND');
        const secrets = readSecrets(host);
        const keys = secrets.customApiPresetKeys;
        // 旧版单密钥只用于当前预设，不能把它转发给固定的另一家服务商。
        const key = clean(keys && Object.hasOwn(keys, id) && keys[id]) ||
            (id === active ? clean(secrets.customApiKey) : '');
        if (!key) throw fail('API_KEY_MISSING');
        return { ...preset.api, key };
    }

    function label(p) {
        const secrets = readSecrets(host);
        const keys = [secrets.customApiKey, ...Object.values(secrets.customApiPresetKeys || {})];
        return keys.some(key => clean(key) && p.name.includes(clean(key))) ? '自定义预设' : p.name;
    }

    return {
        refresh,
        async resolve() {
            // 切预设时旧请求可能比新请求晚返回。
            while (pending) await pending;
            // 启动瞬间网络抖动失败时自动按需重拉一次，避免永久锁死。
            if ((!loaded || failedCode) && host.fetch) {
                await refresh();
                while (pending) await pending;
            }
            return selection();
        },
        get title() {
            if (pending) return '正在读取状态栏预设';
            try {
                if (!selection()) return '未选自定义预设，沿用金河原路由';
                return (pinned ? '固定 · ' : '跟随 · ') + label(presets.find(p => p.id === (pinned || active)));
            } catch { return '状态栏预设不可用，请检查配置和密钥'; }
        },
        choose() {
            if (pending || failedCode) return;
            const options = ['0. 跟随状态栏', ...presets.map((p, i) => (i + 1) + '. ' + label(p))];
            const answer = host.prompt?.('输入序号选择状态栏 API 预设\n' + options.join('\n'),
                String(presets.findIndex(p => p.id === pinned) + 1));
            if (!answer || !/^\d+$/.test(answer) || Number(answer) > presets.length) return;
            pinned = presets[Number(answer) - 1]?.id || '';
            let saved = false;
            try { host.localStorage.setItem(PIN, pinned); saved = true; } catch {}
            host.toastr?.info?.('状态栏 API 选择已更新' + (saved ? '' : '（仅本页）'));
            changed();
        },
    };
}
