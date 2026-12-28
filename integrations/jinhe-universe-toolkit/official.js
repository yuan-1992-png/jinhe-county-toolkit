export function officialUrl(path, base = import.meta.url) {
    return new URL('../jinhe-universe/' + path + '.js', base).href;
}

export async function official(path) {
    try {
        return await import(officialUrl(path));
    } catch (cause) {
        throw new Error('无法加载金河宇宙模块 ' + path + '，请检查插件目录和版本。', { cause });
    }
}

let phoneData;
export async function loadPhoneData() {
    if (phoneData) return phoneData;
    const [rules, journal] = await Promise.all([
        official('core/county_phone_rules'),
        official('adapters/services/county_phone_journal'),
    ]);
    if (!rules.sources || !rules.phoneClock || !rules.blankPhone || !journal.openPhoneJournal) {
        throw Error('金河宇宙的手机存储接口已变更，已暂停互通。');
    }
    return phoneData ||= { rules, journal: journal.openPhoneJournal() };
}
