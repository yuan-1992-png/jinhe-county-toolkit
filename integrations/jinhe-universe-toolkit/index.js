import { installShortcuts } from './shortcut_ui.js';
import { createSync } from './sync.js';
import { createStaminaLock } from './stamina_lock.js';
import { official } from './official.js';
import { installApiProxy } from './api_proxy.js';
import { installSceneClock } from './scene_clock.js';

export function start(host, makeSync = createSync, shortcuts = installShortcuts, makeStamina = createStaminaLock) {
    let generating = false, running = false, pending = false, bound = false, revision = 0, lastError;
    let cycle;
    const busy = () => generating || cycle !== revision;
    const sync = makeSync(host, { busy });
    const stamina = makeStamina(host, { busy, changed: () => { void run(); } });
    const proxy = installApiProxy(host);
    installSceneClock(host);
    const ui = shortcuts(host, official, stamina, proxy);

    async function run() {
        if (!bound || generating || host.document.hidden) return;
        if (running) {
            pending = true;
            return;
        }
        running = true;
        cycle = revision;
        try {
            let failure;
            for (const task of [stamina.refill, sync]) {
                if (busy() || host.document.hidden) break;
                try {
                    if (await task()) await ui.refresh();
                } catch (error) {
                    failure = error?.message || 'unknown';
                }
            }
            if (failure && lastError !== failure) {
                host.toastr?.warning?.('金河增强套件部分操作未完成，请检查金河宇宙版本、MVU 和本机存储。');
            }
            lastError = failure;
        } finally {
            running = false;
            if (pending) {
                pending = false;
                void run();
            }
        }
    }

    function bind() {
        if (bound) return;
        const ctx = host.SillyTavern?.getContext?.();
        const events = ctx?.event_types;
        if (!ctx?.eventSource?.on || !events?.GENERATION_STARTED || !events.GENERATION_ENDED) return;
        const on = (key, fn) => {
            if (events[key]) ctx.eventSource.on(events[key], fn);
        };
        on('GENERATION_STARTED', (_, __, dry) => {
            if (dry === true) return;
            generating = true;
            revision++;
            stamina.syncPrompt(true);
        });
        for (const key of ['GENERATION_ENDED', 'GENERATION_STOPPED']) on(key, () => {
            generating = false;
            void run();
            void ui.refresh();
        });
        on('CHAT_CHANGED', () => {
            revision++;
            stamina.syncPrompt(true);
            ui.close();
            ui.mount();
            void run();
        });
        for (const key of ['MESSAGE_SENT', 'MESSAGE_RECEIVED', 'MESSAGE_EDITED', 'MESSAGE_UPDATED',
            'MESSAGE_SWIPED', 'MESSAGE_DELETED']) on(key, () => {
            revision++;
            void ui.refresh();
            void run();
        });
        bound = true;
    }

    host.document.addEventListener('visibilitychange', () => {
        revision++;
        if (!host.document.hidden) void run();
    });
    function tick() {
        proxy.bind();
        bind();
        stamina.syncPrompt();
        if (host.JinheUniverse?.phone) {
            ui.mount();
            void run();
        }
    }
    tick();
    host.setInterval(tick, 3000);
}

if (globalThis.document?.body) start(globalThis);
