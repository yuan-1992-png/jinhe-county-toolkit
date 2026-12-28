import { createStatusbar } from './statusbar.js';

const SETTING = 'jinhe_toolkit_api_proxy_v1';
const installed = new WeakMap();
const IMAGE = /comfy[\s_-]*ui|stable[\s_-]*diffusion|(?:^|[^\w])\/sd\b|txt2img|img2img|sdapi|image[_-]?(?:gen|generation)|generate(?:scheduled)?(?:image|floorillustration|portrait)|portraitdiff|extractvisualdiff|画图|绘图|生图/i;
const TOOL_CALL_TAIL = /\n+Call the `[A-Za-z0-9_.-]{6,}` function exactly once\b[\s\S]*$/;
const SAFE_REASONS = {
    PREF_FETCH_FAILED: '读取状态栏偏好文件失败',
    PREF_HTTP_ERROR: '状态栏偏好接口返回异常',
    PREF_BAD_JSON: '状态栏偏好文件格式异常',
    PREF_BAD_ENVELOPE: '状态栏偏好文件校验未通过',
    PRESET_NOT_FOUND: '未找到对应的状态栏 API 预设',
    API_KEY_MISSING: '缺少该预设的 API 密钥',
    QUIET_FALLBACK_BLOCKED: '已拦截金河静默回退请求',
    REQUEST_TIMEOUT: '请求超时',
    EMPTY_REPLY: '上游返回空内容',
    SECRET_ECHOED: '回复异常已拦截',
    UPSTREAM_FAILED: '上游接口请求失败',
    BIND_FAILED: '宿主接口挂载异常',
};

function fail(code) {
    const error = Error(code);
    error.code = code;
    return error;
}

function normalizeUrl(url) {
    return typeof url === 'string' ? url.replace(/\s+/g, '').replace(/\/+$/, '') : '';
}

// 仅按精确指纹剥离宿主工具调用注入，防止宿主开启「函数调用」时第三方工具导致副模型空回复。
function armToolShield(host, api, messages) {
    let ctx;
    try { ctx = host.SillyTavern?.getContext?.(); } catch {}
    const eventSource = ctx?.eventSource;
    const eventName = ctx?.event_types?.CHAT_COMPLETION_SETTINGS_READY;
    if (typeof eventSource?.on !== 'function' || !eventName) return () => {};

    const apiurl = normalizeUrl(api.apiurl);
    const model = api.model;
    const head = typeof messages?.[0]?.content === 'string' ? messages[0].content.slice(0, 64) : '';
    let active = true;

    const handler = data => {
        if (!active || !data || typeof data !== 'object') return;
        if (normalizeUrl(data.reverse_proxy) !== apiurl || data.model !== model) return;
        const rows = Array.isArray(data.messages) ? data.messages : Array.isArray(data.prompt) ? data.prompt : null;
        if (head && (!rows?.length || typeof rows[0]?.content !== 'string' || !rows[0].content.startsWith(head))) return;
        active = false;
        delete data.tools;
        delete data.tool_choice;
        if ('custom_prompt_post_processing' in data) data.custom_prompt_post_processing = '';
        if (rows?.length) {
            const last = rows[rows.length - 1];
            if (typeof last?.content === 'string' && TOOL_CALL_TAIL.test(last.content)) {
                last.content = last.content.replace(TOOL_CALL_TAIL, '');
            }
        }
    };

    try { eventSource.on(eventName, handler); } catch { return () => {}; }
    return () => {
        active = false;
        try {
            if (typeof eventSource.removeListener === 'function') eventSource.removeListener(eventName, handler);
            else if (typeof eventSource.off === 'function') eventSource.off(eventName, handler);
        } catch {}
    };
}

// 只认包装函数的直接调用方。不能让外层金河栈帧把助手、其他插件的嵌套调用也变成金河请求。
function fromJinhe(stack) {
    if (typeof stack !== 'string') return false;
    const frames = stack.replaceAll('\\', '/').split('\n').filter(line => /^\s*at\s|@/.test(line));
    const caller = frames[1]?.split(/[?#]/, 1)[0] || '';
    return /(?:^|[ (/@])jinhe-universe\/[^ ]+/.test(caller) &&
        !caller.includes('jinhe-universe-toolkit/') && !frames.slice(1).some(line => IMAGE.test(line));
}

function textMessages(method, args) {
    const scribe = method === 'runCompletion';
    const request = scribe ? args[3] : args[0];
    if (request && typeof request === 'object') {
        if (request.image || request.images || request.image_url || request.workflow ||
            request.custom_api || request.modalities?.includes?.('image') ||
            [request.type, request.mode, request.feature, request.provider, request.source, request.endpoint,
                request.url, request.command, request.label, request.model].some(v =>
                typeof v === 'string' && (IMAGE.test(v) || /^(sd|image|portrait|illustration)$/i.test(v)))) return;
    }
    const prompt = typeof request === 'string' ? request : request?.prompt;
    let rows = scribe ? args[1] : request?.messages ?? prompt;
    if (typeof rows === 'string') rows = [{ role: 'user', content: rows }];
    if (!Array.isArray(rows) || !rows.length) return;
    if (!scribe && request?.systemPrompt) rows = [{ role: 'system', content: request.systemPrompt }, ...rows];
    if (rows.some(m => !['system', 'assistant', 'user'].includes(m?.role) ||
        typeof m.content !== 'string' || IMAGE.test(m.content))) return;
    return rows.map(({ role, content }) => ({ role, content }));
}

function cleanReply(result) {
    const content = typeof result === 'string' ? result :
        result?.choices?.[0]?.message?.content ?? result?.text ?? result?.content;
    if (typeof content !== 'string' || result?.error) throw fail('EMPTY_REPLY');
    // 嵌套、多个或被截断的思考块均不能落入气泡。
    let text = '', depth = 0, start = 0;
    for (const tag of content.matchAll(/<(\/?)think\b[^>]*>/gi)) {
        if (!depth) text += content.slice(start, tag.index);
        if (tag[1]) {
            if (!depth) text = '';
            else depth--;
        } else depth++;
        start = tag.index + tag[0].length;
    }
    if (!depth) text += content.slice(start);
    if (!text.trim()) throw fail('EMPTY_REPLY');
    return text.trim();
}

async function direct(host, api, messages, signal) {
    const { apiurl, key, model, ...sampling } = api;
    const base = apiurl.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
    const numbers = Object.fromEntries(Object.entries(sampling).filter(([, value]) => Number.isFinite(value)));
    const response = await host.fetch(base + '/chat/completions', {
        method: 'POST', signal, redirect: 'error', credentials: 'omit',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({ model, messages, stream: false, ...numbers }),
    });
    if (!response.ok) throw fail('UPSTREAM_FAILED');
    return response.json();
}

// 优先原地替换方法。宿主冻结了返回值时复制属性描述符并保留原型。
function replace(target, name, fn) {
    const descriptor = Object.getOwnPropertyDescriptor(target, name);
    const next = { value: fn, enumerable: descriptor?.enumerable ?? true,
        configurable: descriptor?.configurable ?? true, writable: descriptor?.writable ?? true };
    if (Reflect.defineProperty(target, name, next)) return target;
    const descriptors = Object.getOwnPropertyDescriptors(target);
    descriptors[name] = next;
    return Object.create(Object.getPrototypeOf(target), descriptors);
}

export function installApiProxy(host) {
    if (installed.has(host)) return installed.get(host);
    let enabled = true, inFlightProxy = false, notified = -Infinity, sequence = 0;
    let onChange, stHook, assistantHook;
    const wrappers = new WeakSet();
    const originals = new WeakMap();
    const status = createStatusbar(host, () => onChange?.());
    try { enabled = host.localStorage?.getItem(SETTING) !== '0'; } catch {}

    function warn(code) {
        const safeCode = Object.hasOwn(SAFE_REASONS, code) ? code : 'UPSTREAM_FAILED';
        try { console.warn('[jinhe-universe-toolkit:api-proxy]', safeCode); } catch {}
        if (Date.now() - notified < 30000) return;
        notified = Date.now();
        host.toastr?.warning?.(
            '金河状态栏 API 不可用（' + SAFE_REASONS[safeCode] + '），请检查预设、密钥或连接。未回退酒馆主模型。'
        );
    }

    async function send(api, messages, options) {
        const helper = host.TavernHelper;
        const viaHelper = typeof helper?.generateRaw === 'function';
        const id = 'jinhe-toolkit-' + Date.now() + '-' + (++sequence);
        const controller = new AbortController();
        const signal = options?.signal;
        if (signal?.aborted) throw fail('REQUEST_TIMEOUT');
        const abort = () => controller.abort();
        const timer = setTimeout(abort, options?.timeoutMs > 0 ? options.timeoutMs : 45000);
        signal?.addEventListener('abort', abort, { once: true });
        const cancelled = new Promise((_, reject) => controller.signal.addEventListener('abort', () => {
            reject(fail('REQUEST_TIMEOUT'));
            if (viaHelper) {
                try { Promise.resolve(helper.stopGenerationById?.(id)).catch(() => {}); } catch {}
            }
        }, { once: true }));
        const disarmShield = viaHelper ? armToolShield(host, api, messages) : () => {};
        try {
            // 标记只覆盖同步分派。跨 await 持有全局锁会让并发的金河请求偷跑到主模型。
            let request;
            inFlightProxy = true;
            try {
                request = viaHelper ? helper.generateRaw({
                    custom_api: api, ordered_prompts: messages, should_stream: false,
                    should_silence: true, max_chat_history: 0, generation_id: id,
                }) : direct(host, api, messages, controller.signal);
            } finally { inFlightProxy = false; }
            const text = cleanReply(await Promise.race([request, cancelled]));
            if (text.includes(api.key)) throw fail('SECRET_ECHOED');
            return text;
        } finally {
            disarmShield();
            clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
        }
    }

    async function route(method, messages, args, original, receiver) {
        const scribe = method === 'runCompletion';
        const options = scribe ? args[3] : args[0];
        try {
            const api = await status.resolve();
            if (!enabled || !api) return original.apply(receiver, args);
            // 地点侦察与刷帖在 raw 失败后还会再试 quiet，禁止该次主模型兜底。
            if (method === 'generateQuietPrompt') throw fail('QUIET_FALLBACK_BLOCKED');
            const text = await send(api, messages, options);
            return scribe ? { ok: true, degraded: false, text, modelId: api.model,
                externalJobId: null, usage: 'unknown', usageStatus: 'unknown' } : text;
        } catch (err) {
            if (scribe && options?.signal?.aborted) return { ok: false, degraded: true, reason: 'ABORTED' };
            warn(err?.code);
            throw Error('金河状态栏 API 请求失败');
        }
    }

    function wrap(method, original) {
        if (wrappers.has(original)) return original;
        let methods = originals.get(original);
        if (!methods) originals.set(original, methods = new Map());
        if (methods.has(method)) return methods.get(method);
        function wrapped(...args) {
            if (enabled && !inFlightProxy && fromJinhe(new Error().stack)) {
                if (method === 'runCompletion') {
                    const [slot, , config] = args;
                    const choice = config?.slots?.[slot];
                    // runRoutedCompletion 已将 aiRouter 合并进该槽。保留显式配置，包括只填了一半的槽。
                    if (!['diaryClerk', 'chiefEditor'].includes(slot) || choice?.baseUrl?.trim() ||
                        choice?.model?.trim() || choice?.useHostMainApi) return original.apply(this, args);
                }
                const messages = textMessages(method, args);
                if (messages) return route(method, messages, args, original, this);
            }
            return original.apply(this, args);
        }
        wrappers.add(wrapped);
        methods.set(method, wrapped);
        return wrapped;
    }

    function contextHook(original) {
        return function getContext(...args) {
            let ctx = original.apply(this, args);
            if (enabled) for (const name of ['generateRaw', 'generateQuietPrompt']) {
                const fn = ctx?.[name];
                if (typeof fn === 'function' && !wrappers.has(fn)) ctx = replace(ctx, name, wrap(name, fn));
            }
            return ctx;
        };
    }

    function restore(hook) {
        if (hook && hook.target[hook.name] === hook.fn) {
            if (hook.descriptor) Reflect.defineProperty(hook.target, hook.name, hook.descriptor);
            else Reflect.deleteProperty(hook.target, hook.name);
        }
    }

    function hook(target, name, previous, make) {
        if (target && target === previous?.target && previous.fn === target[name] && enabled) return previous;
        restore(previous);
        if (!enabled || typeof target?.[name] !== 'function') return;
        const descriptor = Object.getOwnPropertyDescriptor(target, name);
        const fn = make(target[name]);
        const patched = replace(target, name, fn);
        if (patched !== target) {
            if (name !== 'getContext' || !Reflect.set(host, 'SillyTavern', patched)) throw fail('BIND_FAILED');
            return { target: host, name: 'SillyTavern', fn: patched, descriptor: { ...Object.getOwnPropertyDescriptor(host, 'SillyTavern'), value: target } };
        }
        return { target, name, fn, descriptor };
    }

    function bind() {
        try {
            if (stHook?.target !== host || !enabled || stHook.fn !== host.SillyTavern) {
                stHook = hook(host.SillyTavern, 'getContext', stHook, contextHook);
            }
            assistantHook = hook(host.JinheUniverse?.assistants, 'runCompletion', assistantHook,
                fn => wrap('runCompletion', fn));
        } catch (err) { warn(err?.code || 'BIND_FAILED'); }
    }

    const proxy = {
        bind,
        get enabled() { return enabled; },
        get title() { return status.title + '（Shift 点击选择预设）'; },
        choose: status.choose,
        subscribe(fn) { onChange = fn; },
        toggle() {
            enabled = !enabled;
            let saved = false;
            try { host.localStorage.setItem(SETTING, enabled ? '1' : '0'); saved = true; } catch {}
            bind();
            if (enabled) void status.refresh();
            host.toastr?.info?.('金河状态栏 API 已' + (enabled ? '开启' : '关闭') + (saved ? '' : '（仅本页）'));
            onChange?.();
        },
    };
    installed.set(host, proxy);
    bind();
    if (host.fetch) void status.refresh();
    return proxy;
}
