const SCOPE = 'global:preferences';
const PIN = 'jinhe_toolkit_api_preset_v1';
const CHANGED = 'ub-statusbar-config-changed';
const clean = value => typeof value === 'string' ? value.trim() : '';
const record = value => value && typeof value === 'object' && !Array.isArray(value);

async function sha256(text) {
    if (!globalThis.crypto?.subtle) return globalThis.CryptoJS.SHA256(text).toString();
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}

function sorted(_, value) {
    if (!record(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
}

async function readPreferences(host) {
    const hash = (await sha256(SCOPE)).slice(0, 24);
    const path = '/user/files/usb_global_preferences_' + hash + '.json?v=' + Date.now();
    const res = await host.fetch(path, {
        method: 'GET', cache: 'no-store', credentials: 'same-origin', redirect: 'error',
        signal: AbortSignal.timeout(10000),
    });
    if (res.status === 404) return {};
    if (!res.ok) throw Error();
    const { checksum, ...data } = await res.json();
    if (data.schema !== 3 || data.kind !== 'global-preferences' || data.scopeId !== SCOPE ||
        !Number.isInteger(data.revision) || data.revision < 0 || !Number.isFinite(data.updatedAt) ||
        !record(data.value) || checksum !== await sha256(JSON.stringify(data, sorted))) throw Error();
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
    const st = host.SillyTavern;
    const root = st?.extensionSettings ?? st?.getContext?.()?.extensionSettings;
    return root?.__userscripts?.unified_statusbar__settings_v1?.secrets ?? {};
}

// 缓存中仅保留白名单字段。请求发送前才从酒馆读取密钥，不从偏好文件取 key。
export function createStatusbar(host, changed) {
    let pinned = '', presets = [], active = '', custom = false, pending, failed = false;
    try { pinned = host.localStorage?.getItem(PIN) || ''; } catch {}

    function refresh() {
        const task = readPreferences(host).then(cfg => {
            if (pending !== task) return;
            custom = cfg.apiMode === 'custom';
            active = clean(cfg.activeApiPresetId);
            presets = Array.isArray(cfg.customApiPresets) ? cfg.customApiPresets.map(presetOf).filter(Boolean) : [];
            failed = false;
        }).catch(() => {
            if (pending === task) failed = true;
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
        try { if (host[key]) targets.add(host[key]); } catch {}
    }
    for (const target of targets) {
        try { target.addEventListener?.(CHANGED, refresh); } catch {}
    }

    function selection() {
        if (failed) throw Error();
        if (!pinned && !custom) return null;
        const id = pinned || active;
        const preset = presets.find(p => p.id === id);
        if (!preset) throw Error();
        const secrets = readSecrets(host);
        const keys = secrets.customApiPresetKeys;
        // 旧版单密钥只用于当前预设，不能把它转发给固定的另一家服务商。
        const key = clean(keys && Object.hasOwn(keys, id) && keys[id]) ||
            (id === active ? clean(secrets.customApiKey) : '');
        if (!key) throw Error();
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
            if (pending || failed) return;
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
