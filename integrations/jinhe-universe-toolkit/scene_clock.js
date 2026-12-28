import { official } from './official.js';

export function installSceneClock(host, load = official) {
    if (host.__jinheToolkitApi?.getConfirmedSceneClock) return;
    let sources;
    // 只加载纯规则，不打开手机日志，也不依赖米米适配器。
    void load('core/county_phone_rules').then(rules => { sources = rules.sources; }).catch(() => {});

    function getConfirmedSceneClock() {
        try {
            if (!sources || host.Mvu?.isDuringExtraAnalysis?.()) return null;
            const ctx = host.SillyTavern?.getContext?.();
            if (!ctx?.chatId || ctx.groupId || !Array.isArray(ctx.chat)) return null;
            const scope = host.JinheUniverse?.phone?.countyScope?.();
            if (!scope?.key) return null;
            // OS 7.5 countyScope.key = JSON.stringify([userSpace, cardId, chatKey, branchKey])。
            const [, cardId, chatKey] = JSON.parse(scope.key);
            if (cardId !== 'jinhe.modern.county' || typeof chatKey !== 'string' || !chatKey.trim()) return null;
            const floorIndex = ctx.chat.findLastIndex(row => row && !row.is_user);
            const row = ctx.chat[floorIndex];
            const swipeId = row?.swipe_id ?? 0;
            if (!Number.isSafeInteger(swipeId) || swipeId < 0) return null;
            const scene = row?.variables?.[swipeId]?.stat_data?.scene;
            if (!scene || !Number.isSafeInteger(scene.day) || scene.day < 1) return null;
            const timeSlot = (scene.time_slot || scene.time)?.trim();
            const date = scene.date?.trim() ?? '';
            if (!timeSlot || date && (!/^\d{4}-\d\d-\d\d$/.test(date) ||
                new Date(date).toISOString().slice(0, 10) !== date)) return null;
            const source = sources(ctx.chat.slice(0, floorIndex + 1)).at(-1);
            if (typeof source !== 'string' || !source) return null;
            return Object.freeze({ cardId, chatKey, floorIndex, swipeId, source, day: scene.day, timeSlot, date });
        } catch { return null; }
    }

    Object.defineProperty(host, '__jinheToolkitApi', {
        value: Object.freeze({ getConfirmedSceneClock }), writable: false, configurable: true,
    });
}
