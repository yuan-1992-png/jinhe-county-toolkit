const PAGE = 250;
const LIMIT = 30000;
const NINE = 'jinhe_nine_';
const SESE = 'jinhe_sese_';
const normalize = name => typeof name === 'string' ? name.normalize('NFKC').replace(/\s+/g, '').toLowerCase() : '';
const native = id => typeof id === 'string' && id && !id.startsWith(NINE) && !id.startsWith(SESE);
const minutes = n => Number.isSafeInteger(n) && n >= 0 && n < 1e12;

export function storyTime(at) {
    if (!minutes(at)) return '';
    const pad = n => String(n).padStart(2, '0');
    return '第' + (Math.floor(at / 1440) + 1) + '天 ' + pad(Math.floor(at / 60) % 24) + ':' + pad(at % 60);
}

export function gameMinute(label, clock, now) {
    const match = typeof label === 'string' && label.trim().match(/^第\s*(\d+)\s*天\s*([01]?\d|2[0-3])[:：]([0-5]\d)$/);
    const at = match ? (Number(match[1]) - 1) * 1440 + Number(match[2]) * 60 + Number(match[3]) : null;
    return [at, clock, now, 0].find(minutes);
}

export function contacts(view, cast, raw, filter) {
    const hidden = new Set([...cast.hidden, ...(raw.collection?.removed_presets || [])]);
    for (const p of cast.people) if (p.hidden || p.deleted) hidden.add(p.id);
    const names = new Map(cast.people.filter(p => hidden.has(p.id)).map(p => [normalize(p.name), null]));
    for (const p of view.people) {
        const key = normalize(p.name);
        if (!key || !/^girl_[a-z0-9_]+$/.test(p.id)) continue;
        const note = raw.player?.phone_book?.contacts?.[p.id];
        // v6.1 删除好友也会留下 contacts[id]（可能仅为 {}）。不能把它当新好友。
        const skip = names.has(key) || p.name.length > 60 || hidden.has(p.id) || p.blocked || note?.blocked ||
            filter.hit(p.id) || filter.hit(p.name) || !p.friend && (!p.known || note != null || p.requested != null);
        names.set(key, skip ? null : p);
    }
    return [...names.values()].filter(Boolean);
}

// readPage 的偏移量包括被米米过滤的非文字/语音行。读完所有页后才允许 append 触发截断。
export function readHistory(adapter, scope, people) {
    const names = people.map(p => p.name);
    let result;
    for (let offset = 0; ; offset += PAGE) {
        const page = adapter.readPage(scope, names, offset, PAGE);
        if (!page) return null;
        if (!result) result = { friends: page.friends, conversations: page.conversations };
        else {
            if (page.conversations.length !== result.conversations.length) return null;
            for (const [index, chat] of page.conversations.entries()) {
                const dest = result.conversations[index];
                if (chat.name !== dest.name) return null;
                dest.messages.push(...chat.messages);
            }
        }
        if (!page.hasMore) return result;
    }
}

export function compactDone(entries, limit = LIMIT) {
    const friends = [], messages = [];
    for (const token of new Set(entries)) (token.startsWith('contact:') ? friends : messages).push(token);
    const room = Math.max(0, limit - friends.length);
    return friends.slice(-limit).concat(room ? messages.slice(-room) : []);
}

export function planSync({ people, state, history, source, now, filter, log = {}, unix = Date.now() }) {
    const friends = new Set(history.friends.map(normalize));
    const chats = new Map();
    for (const chat of history.conversations) {
        const key = normalize(chat.name);
        chats.set(key, chats.has(key) ? null : chat.messages);
    }
    const done = new Set(log.done);
    const cursors = { ...log.cursors };
    const times = new Map(log.times);
    let lastTs = log.lastTs || 0;
    const imports = [], unlock = [], pages = [];
    function unseen(side, id, lines, copies, prefix) {
        const slot = side + ':' + id;
        const rows = lines.filter(row => native(row?.id));
        let previous = rows.findIndex(row => row.id === cursors[slot]);
        // 源端删掉了游标行时，退回最近一条仍有确认记录的行，不回填它之前的旧历史。
        if (previous < 0 && cursors[slot]) {
            previous = rows.findLastIndex(row => done.has(slot + ':' + row.id));
        }
        if (rows.length) cursors[slot] = rows.at(-1).id;
        const existing = new Set(copies.map(row => row?.id));
        const fresh = [];
        for (const row of rows.slice(previous + 1)) {
            const target = prefix + row.id;
            const token = slot + ':' + row.id;
            if (done.has(token)) continue;
            if (existing.has(target)) {
                done.add(token);
                continue;
            }
            existing.add(target);
            if (row.recalled === true) continue;
            fresh.push({ row, target, token });
        }
        return fresh;
    }
    for (const { id, name, friend, known } of people) {
        const key = normalize(name);
        const right = chats.get(key) ?? [];
        if (chats.get(key) === null) continue;
        const contact = 'contact:' + id;
        const hasSese = friends.has(key);
        if (!friend && !hasSese) continue;
        if ((!friend || !hasSese) && done.has(contact)) continue;
        if (!friend) {
            if (known) unlock.push(id);
            continue; // 重新读取已保存的投影，再允许私聊写入。
        }
        if (hasSese) done.add(contact);
        const left = state.threads[id] || [];
        const incoming = [];
        for (const { row, target, token } of unseen('sese', id, right, left, SESE)) {
            if (!['text', 'voice'].includes(row.type) || typeof row.content !== 'string' || !row.content.trim() ||
                filter.hit(row.content) || !Number.isFinite(row.ts) || row.from !== 'me' && normalize(row.from) !== key) continue;
            incoming.push({ id: target, sender: row.from === 'me' ? 'me' : id, text: row.content.slice(0, 4000),
                at: gameMinute(row.storyTime, state.clock, now), source, read: true });
            done.add(token);
        }
        if (incoming.length) imports.push({ id, incoming });
        const outgoing = [];
        for (const { row, target, token } of unseen('nine', id, left, right, NINE)) {
            if (row.sender !== 'me' && row.sender !== id || typeof row.text !== 'string' ||
                !row.text.trim() || filter.hit(row.text)) continue;
            if (!times.has(token)) {
                lastTs = Math.max(unix, lastTs + 1);
                times.set(token, lastTs);
            }
            outgoing.push({ token, message: { id: target, from: row.sender === 'me' ? 'me' : name, type: 'text',
                content: row.text.slice(0, 4000), ts: times.get(token), storyTime: storyTime(row.at) } });
        }
        for (let i = 0; i < outgoing.length || (!i && !hasSese); i += PAGE) {
            const batch = outgoing.slice(i, i + PAGE);
            const addFriend = !i && !hasSese;
            pages.push({
                update: { name, addFriend, messages: batch.map(x => x.message) },
                tokens: batch.map(x => x.token).concat(addFriend ? [contact] : []),
            });
        }
    }
    return { imports, unlock, pages, done, cursors, lastTs, times: [...times].slice(-LIMIT) };
}

export function importLines(state, imports) {
    for (const { id, incoming } of imports) {
        state.threads[id] = [...(state.threads[id] || []), ...incoming].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    }
}
