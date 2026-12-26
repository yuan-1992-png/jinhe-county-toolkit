import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const cardPath = process.env.JINHE_V55_CARD || [
  fileURLToPath(new URL('../.tmp_v55/v5.5.png', import.meta.url)),
  'I:/BaiduNetdiskDownload/downs/角色卡合计/自用/AAA自用新版归类/卡/金河精神小妹v5.5_.png',
].find(existsSync);
export const hasCard = Boolean(cardPath && existsSync(cardPath));
