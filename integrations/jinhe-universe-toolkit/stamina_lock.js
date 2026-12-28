import { loadPhoneData, official } from './official.js';
import { diskMatches, watchFloor } from './write_guard.js';

const SETTING = 'jinhe_toolkit_infinite_stamina_v1';
const PROMPT = 'jinhe_toolkit_infinite_stamina';
const TEXT = '主角精力与腰力无限，始终保持满格 100。严禁在变量更新中扣减 player.stamina。剧情描写须体现主角体力充沛、永不疲惫。';

function county(host, ctx) {
    if (!ctx || ctx.groupId) return;
    const scope = host.JinheUniverse?.phone?.countyScope?.();
    if (typeof scope?.key === 'string' && scope.key.trim()) return scope;
}

export function createStaminaLock(host, {
    busy = () => false, changed = () => {}, loadData = loadPhoneData, load = official, now = Date.now,
} = {}) {
    let enabled = true, epoch = 0, lastPrompt;
    try { enabled = host.localStorage?.getItem(SETTING) !== '0'; } catch {}
    const uncertain = new WeakMap();

    function syncPrompt(force = false) {
        const ctx = host.SillyTavern?.getContext?.();
        if (typeof ctx?.setExtensionPrompt !== 'function') return;
        let scope;
        try { scope = enabled && county(host, ctx); } catch { /* 接口失效时也清空旧提示词 */ }
        const key = scope?.key || '';
        if (!force && lastPrompt === key) return;
        try {
            ctx.setExtensionPrompt(PROMPT, key ? TEXT : '', ctx.extension_prompt_types?.IN_PROMPT ?? 1, 0, false);
            lastPrompt = key;
        } catch { lastPrompt = undefined; }
    }

    function toggle() {
        enabled = !enabled;
        epoch++;
        let saved = false;
        try {
            host.localStorage.setItem(SETTING, enabled ? '1' : '0');
            saved = true;
        } catch { /* 禁用站点存储时，仅本页生效 */ }
        syncPrompt(true);
        host.toastr?.info?.('无限腰力已' + (enabled ? '开启' : '关闭') + (saved ? '' : '（仅本页）'));
        changed();
    }

    async function refill() {
        const ticket = epoch;
        const blocked = () => !enabled || ticket !== epoch || host.document.hidden || busy() ||
            host.Mvu?.isDuringExtraAnalysis?.();
        if (blocked()) return false;
        const ctx = host.SillyTavern?.getContext?.();
        const scope = county(host, ctx);
        const api = host.JinheUniverse;
        const cc = api?.countyControl;
        if (!scope?.stamp || !host.navigator?.locks?.request || !cc?.patchMvuVariables ||
            !cc.getMvuSnapshot || !cc.freshPhone?.snapshot || typeof ctx.saveChat !== 'function') return false;
        const row = ctx.chat?.at(-1);
        const value = Number(row?.variables?.[row.swipe_id ?? 0]?.stat_data?.player?.stamina);
        if (row?.is_user || !Number.isFinite(value) || value >= 100) return false;

        const { rules, journal } = await loadData();
        if (blocked() || api.phone.countyScope()?.stamp !== scope.stamp || row !== ctx.chat.at(-1)) return false;
        const target = { api, ctx, scope, rules };
        const guard = watchFloor(host, target, blocked);
        if (!guard) return false;
        const { base, current } = guard;
        const stamina = Number(base.raw?.player?.stamina);
        if (base.row !== row || base.writeRevision == null || base.floorIndex !== ctx.chat.length - 1 ||
            !Number.isFinite(stamina) || stamina >= 100) return false;
        const valid = expected => base.floorIndex === ctx.chat.length - 1 && current(expected);
        const cooling = () => {
            const failed = uncertain.get(row);
            return failed?.source === base.source && failed.revision === base.writeRevision && now() < failed.until;
        };
        // snapshot 自己申请手机锁，不能在同名锁内调用。排队后还要再读一次 pending。
        if (cooling() || !valid()) return false;
        const snapshot = await cc.freshPhone.snapshot();
        if (!snapshot?.ok || !snapshot.data || snapshot.data.pending || !valid()) return false;
        return host.navigator.locks.request('jinhe-phone:' + scope.key, async () => {
            if (cooling() || !valid()) return false;
            const stored = await journal.load(scope.key, base.chain);
            if (stored.pending || !valid()) return false;
            // 切聊或生成打断读盘时没有提交写入，恢复后应允许立即核验。
            const matches = await diskMatches(target, base, base.raw, valid, load);
            if (!valid()) return false;
            uncertain.set(row, { source: base.source, revision: base.writeRevision, until: now() + 60000 });
            if (!matches) return false;
            const expected = { ...base.raw, player: { ...base.raw.player, stamina: 100 } };
            const result = await cc.patchMvuVariables({ playerPatch: { stamina: 100 } }, { writeRevision: base.writeRevision });
            if (!result?.ok || !valid(expected) || !await diskMatches(target, base, expected, valid, load)) return false;
            uncertain.delete(row);
            return true;
        });
    }
    return { get enabled() { return enabled; }, toggle, syncPrompt, refill };
}
