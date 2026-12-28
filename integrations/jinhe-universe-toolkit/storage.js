// 独立数据库。米米跨聊天沿用 storageId 时，先在一个事务内核对归属，拒绝第二个分支。
export function createLogStore(indexedDB) {
    let ready;
    function db() {
        return ready ||= new Promise((resolve, reject) => {
            const request = indexedDB.open('jinhe.universe.sese.v1', 1);
            request.onupgradeneeded = () => request.result.createObjectStore('sync');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        }).catch(error => { ready = null; throw error; });
    }
    async function run(mode, action) {
        const database = await db();
        return new Promise((resolve, reject) => {
            const tx = database.transaction('sync', mode);
            tx.onabort = () => reject(tx.error || Error('同步日志事务已取消'));
            const result = action(tx.objectStore('sync'));
            tx.oncomplete = () => resolve(result?.result);
        });
    }
    return {
        async load(scopeKey, storageId, current) {
            const owner = ['owner', storageId];
            const key = scopeKey + '::' + storageId;
            const bound = await run('readonly', store => store.get(owner));
            if (!current() || bound && bound !== scopeKey) return null;
            if (!bound) {
                let claimed = false;
                await run('readwrite', store => {
                    const check = store.get(owner);
                    check.onsuccess = () => {
                        if (!current() || check.result && check.result !== scopeKey) return;
                        store.put(scopeKey, owner);
                        claimed = true;
                    };
                });
                if (!claimed) return null;
            }
            return (await run('readonly', store => store.get(key))) || {};
        },
        save(scopeKey, storageId, log) {
            return run('readwrite', store => store.put(log, scopeKey + '::' + storageId));
        },
    };
}
