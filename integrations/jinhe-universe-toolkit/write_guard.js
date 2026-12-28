function capture(t, rules) {
    const snap = t.api.countyControl.getMvuSnapshot();
    if (!snap?.ok || !snap.data?.available) return;
    const { floorIndex, swipeId, rawStatData, writeRevision } = snap.data;
    const chat = t.ctx.chat;
    const row = chat[floorIndex];
    if (!row || row.is_user || (row.swipe_id ?? 0) !== swipeId ||
        floorIndex !== chat.findLastIndex(m => !m.is_user && m.variables?.[m.swipe_id ?? 0]?.stat_data) ||
        JSON.stringify(row.variables?.[swipeId]?.stat_data) !== JSON.stringify(rawStatData)) return;
    const chain = rules.sources(chat.slice(0, floorIndex + 1));
    return { floorIndex, swipeId, raw: rawStatData, writeRevision, row, chain, source: chain.at(-1) };
}

// 一次操作固定在同一聊天、原楼层对象、同一回答链。写回后只允许预期的变量变化。
export function watchFloor(host, target, blocked) {
    const { api, ctx, scope, rules } = target;
    const { chat, chatId } = ctx;
    const mvu = host.Mvu;
    const base = capture(target, rules);
    if (!base?.source) return;
    function current(expected = base.raw) {
        if (blocked() || host.Mvu !== mvu || host.JinheUniverse !== api) return false;
        const live = host.SillyTavern?.getContext?.();
        const next = api.phone.countyScope();
        if (!live || live.groupId || live.chatId !== chatId || live.chat !== chat ||
            next?.key !== scope.key || next.stamp !== scope.stamp ||
            live.chat[base.floorIndex] !== base.row || (base.row.swipe_id ?? 0) !== base.swipeId) return false;
        const snap = capture(target, rules);
        return snap?.row === base.row && snap.source === base.source && snap.floorIndex === base.floorIndex &&
            snap.swipeId === base.swipeId && JSON.stringify(snap.raw) === JSON.stringify(expected) &&
            (expected !== base.raw || snap.writeRevision === base.writeRevision);
    }
    return { base, current };
}

export async function diskMatches(t, base, expected, current, load) {
    const { ctx } = t;
    const { saveAndCheck } = await load('adapters/services/county_write_guard');
    // 和官方付款服务的 readDisk 一样，只读核对。实际 saveChat 由 writes.commit 调用，
    // 不能在异步 replaceMvuData 后盲目保存已经切换的聊天。
    if (!current(expected)) return false;
    const confirmed = await saveAndCheck(ctx, async () => true, (_, rows) => {
        const row = rows[base.floorIndex];
        return rows.length === base.floorIndex + 1 && (row?.swipe_id ?? 0) === base.swipeId &&
            t.rules.sources(rows).at(-1) === base.source &&
            JSON.stringify(row?.variables?.[base.swipeId]?.stat_data) === JSON.stringify(expected);
    });
    return confirmed === true && current(expected);
}
