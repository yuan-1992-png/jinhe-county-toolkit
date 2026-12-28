import { compactDone, contacts, importLines, planSync, readHistory } from './sync_core.js';
import { loadPhoneData, official } from './official.js';
import { createLogStore } from './storage.js';
import { diskMatches, watchFloor } from './write_guard.js';

function target(host) {
    const api = host.JinheUniverse;
    const adapter = host.__jinheSeseAdapter164;
    const kernel = host.__jinhePhoneKernel142;
    if (!adapter?.readPage || !adapter.append || !kernel?.projectPhone || !host.navigator?.locks?.request) return;
    const scope = api?.phone?.countyScope?.();
    if (!scope?.key || !scope.stamp || !(scope.stage >= 2) || kernel.phoneStage !== scope.stage) return;
    const ctx = host.SillyTavern?.getContext?.();
    const character = ctx?.characters?.[ctx.characterId]?.avatar;
    const storageId = ctx?.chatMetadata?.unifiedStatusbar?.storageId;
    if (!character || !ctx.chatId || ctx.groupId || typeof storageId !== 'string' || !storageId) return;
    const phone = { character, chat: ctx.chatId };
    if (adapter.revision?.(phone) === null) return;
    return { api, adapter, kernel, ctx, scope, storageId, phone };
}

function friendPatch(kernel, raw, ids) {
    const roster = raw.collection.roster;
    // 保留被投影隐藏的原有好友。不能只拿 view.people 重建整份名单。
    const friends = Object.keys(roster).filter(id => roster[id]?.wechat_unlocked === true);
    if (friends.length + ids.length > 50) return;
    const next = kernel.apply(structuredClone(raw), { type: 'edit', patch: { friends: [...friends, ...ids] } });
    const patch = structuredClone(raw);
    for (const id of ids) {
        const entry = next.collection.roster[id];
        if (entry?.wechat_unlocked !== true || roster[id]?.wechat_unlocked === true) return;
        patch.collection.roster[id] = roster[id] ? { ...roster[id], wechat_unlocked: true } : entry;
    }
    return patch;
}

export function createSync(host, {
    logs = createLogStore(host.indexedDB), loadData = loadPhoneData, load = official, busy = () => false,
} = {}) {
    let idle;
    const uncertain = new Set();
    const blocked = () => host.document.hidden || busy() || host.Mvu?.isDuringExtraAnalysis?.();
    return async function sync() {
        if (host.document.hidden || busy()) return false;
        const t = target(host);
        if (!t || blocked()) return false;
        const { scope, adapter, api, storageId, phone, kernel } = t;
        const cc = api.countyControl;
        const pair = scope.key + '::' + storageId;
        const { rules, journal } = await loadData();
        if (blocked() || api.phone.countyScope()?.stamp !== scope.stamp) return false;
        t.rules = rules;
        const guard = watchFloor(host, t, blocked);
        if (!guard) return false;
        const { base } = guard;
        const mvu = host.Mvu;
        const same = expected => {
            if (!guard.current(expected)) return false;
            const live = target(host);
            return live?.adapter === adapter && live.kernel === kernel &&
                live.storageId === storageId && live.phone.chat === phone.chat && live.phone.character === phone.character;
        };
        // snapshot 自己申请同一把非重入锁，必须在外面完成官方可用性检查。
        const snapshot = await cc.freshPhone.snapshot();
        if (!snapshot?.ok || !snapshot.data?.social || snapshot.data.pending || !same()) return false;
        // 空闲时利用官方投影和米米版本号，避免每三秒再加载整份日志和全部分页。
        const version = adapter.revision?.(phone);
        const signature = version != null && snapshot.data.threads && JSON.stringify([
            pair, scope.stamp, base.source, base.writeRevision, version,
            Object.entries(snapshot.data.threads).map(([id, rows]) => [id, rows.length, rows.at(-1)?.id]),
        ]);
        if (signature && idle?.signature === signature && idle.adapter === adapter && Date.now() < idle.until) return false;
        idle = null;
        return host.navigator.locks.request('jinhe-phone:' + scope.key, async () => {
            if (!same()) return false;
            const stored = await journal.load(scope.key, base.chain);
            if (stored.pending || !same()) return false;
            // 保存失败时宿主可能仍保留乐观更新，不能在下一轮把内存中的好友当成已保存。
            if (uncertain.has(pair)) {
                if (!await diskMatches(t, base, base.raw, same, load)) return false;
                uncertain.delete(pair);
            }
            const state = stored.state || rules.blankPhone();
            const log = await logs.load(scope.key, storageId, same);
            if (!log || !same()) return false;
            const cast = cc.getPresetVisibility();
            const filter = cc.getPresetFilter();
            if (!cast || !filter?.hit) return false;
            const view = kernel.projectPhone(base.raw);
            const people = contacts(view, cast, base.raw, filter);
            if (!people.length) return false;
            t.revision = adapter.revision?.(phone);
            const history = readHistory(adapter, phone, people);
            if (!history) return false;
            const plan = planSync({ people, history, state, source: base.source, now: rules.phoneClock(view), filter, log });
            const current = (expected) => same(expected) && adapter.revision?.(phone) === t.revision;
            if (plan.unlock.length && typeof mvu?.isDuringExtraAnalysis === 'function' &&
                typeof t.ctx.saveChat === 'function' && cc.patchMvuVariables && kernel.apply &&
                base.writeRevision != null && base.floorIndex === t.ctx.chat.length - 1) {
                const patch = friendPatch(kernel, base.raw, plan.unlock);
                if (patch) {
                    if (!await diskMatches(t, base, base.raw, current, load) || !current()) return false;
                    uncertain.add(pair);
                    const result = await cc.patchMvuVariables({ replaceStatData: patch }, { writeRevision: base.writeRevision });
                    if (!result?.ok || !current(patch) || !await diskMatches(t, base, patch, current, load) || !current(patch)) return false;
                    uncertain.delete(pair);
                    const done = compactDone([...(log.done || []), ...plan.unlock.map(id => 'contact:' + id)]);
                    await logs.save(scope.key, storageId, { ...log, done });
                    return true;
                }
            }
            if (!current()) return false;
            if (plan.imports.length) {
                importLines(state, plan.imports);
                await journal.save(scope.key, base.source, state);
                if (!current()) return false;
            }
            // 先记入站和时间分配，再逐页确认出站。失败页保留相同 ts，游标仅在全部成功后推进。
            const persist = cursors => logs.save(scope.key, storageId, {
                done: compactDone(plan.done), cursors, lastTs: plan.lastTs, times: plan.times,
            });
            if (plan.pages.length) await persist(log.cursors || {});
            for (const [index, page] of plan.pages.entries()) {
                if (!current() || !await adapter.append(phone, [page.update]) || !same()) return false;
                t.revision = adapter.revision?.(phone);
                for (const token of page.tokens) plan.done.add(token);
                if (index + 1 < plan.pages.length) await persist(log.cursors || {});
            }
            if (!current()) return false;
            if (plan.imports.length || plan.pages.length || plan.done.size !== (log.done?.length || 0) ||
                JSON.stringify(plan.cursors) !== JSON.stringify(log.cursors || {})) await persist(plan.cursors);
            if (!plan.imports.length && !plan.pages.length && !plan.unlock.length && signature) {
                idle = { signature, adapter, until: Date.now() + 30000 };
            }
            return !!(plan.imports.length || plan.pages.length);
        });
    };
}
