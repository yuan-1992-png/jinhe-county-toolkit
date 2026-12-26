import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { crc32 } from 'node:zlib';
import vm from 'node:vm';
import { applyStrict } from './strict.mjs';

const read = name => readFileSync(new URL('../patches/v5.5/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const baseline = JSON.parse(read('baseline.json'));
const signature = Buffer.from('89504e470d0a1a0a', 'hex');
const anchor = 'const phoneHtml=__JINHE_EMBEDDED_HTML__;';
const payload = /^const phoneHtml=(".*");$/m;

function parseJSON(text) {
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw Error('角色卡 JSON 无效。'); }
}

// Keep the two exports independent. Some editors store different metadata in chara and ccv3.
export function decodeCard(bytes) {
  if (!bytes.subarray(0, 8).equals(signature)) {
    const card = parseJSON(bytes.toString());
    return { cards: [card], encode: () => Buffer.from(JSON.stringify(card, null, 2) + '\n') };
  }
  const cards = [], parts = [signature], keys = new Set();
  for (let pos = 8; ; ) {
    if (pos + 12 > bytes.length) throw Error('PNG 缺少完整的 IEND。');
    const end = pos + 12 + bytes.readUInt32BE(pos);
    if (end > bytes.length || crc32(bytes.subarray(pos + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) {
      throw Error('PNG 数据块长度或 CRC 错误。');
    }
    const type = bytes.toString('latin1', pos + 4, pos + 8);
    const chunk = bytes.subarray(pos, end);
    const data = chunk.subarray(8, -4);
    const key = type === 'tEXt' && data.toString('latin1', 0, data.indexOf(0));
    if (key === 'chara' || key === 'ccv3') {
      if (keys.has(key)) throw Error('PNG 中存在重复的 ' + key);
      keys.add(key);
      const card = parseJSON(Buffer.from(data.subarray(key.length + 1).toString(), 'base64').toString());
      cards.push(card);
      parts.push(() => {
        const text = Buffer.from(key + '\0' + Buffer.from(JSON.stringify(card)).toString('base64'));
        const out = Buffer.alloc(text.length + 12);
        out.writeUInt32BE(text.length);
        out.write('tEXt', 4);
        text.copy(out, 8);
        out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
        return out;
      });
    } else parts.push(chunk);
    pos = end;
    if (type === 'IEND') {
      parts.push(bytes.subarray(end));
      break;
    }
  }
  if (!cards.length) throw Error('PNG 缺少 chara / ccv3 角色卡。');
  return { cards, encode: () => Buffer.concat(parts.map(part => typeof part === 'function' ? part() : part)) };
}

function verified(items, section, key, field) {
  const records = {};
  for (const [name, digest] of Object.entries(baseline[section])) {
    const matches = Object.values(items || {}).filter(item => item[key] === name);
    const source = matches[0]?.[field]?.replaceAll('\r\n', '\n');
    if (matches.length !== 1 || !source || createHash('sha256').update(source).digest('hex') !== digest) {
      throw Error(name + ' 与原版 v5.5 基线不匹配。');
    }
    records[name] = { item: matches[0], source };
  }
  return records;
}

function checkHtml(html, filename) {
  for (const [, attrs, code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!attrs.includes('application/json')) new vm.Script(code, { filename });
  }
}

export function patchCard(card) {
  const data = card.data || card;
  if (data.name !== baseline.card) throw Error('角色卡名称与原版 v5.5 不匹配。');
  const scripts = verified(data.extensions?.tavern_helper?.scripts, 'scripts', 'name', 'content');
  const regex = verified(data.extensions?.regex_scripts, 'regex', 'scriptName', 'replaceString');
  verified(data.character_book?.entries, 'worldbook', 'comment', 'content');
  const patch = (id, path, source) => applyStrict(source, read(id + '.patch'), path);
  for (const [id, short] of Object.entries({
    'memory-console': '记忆与控制台', universe: '宇宙内核', zod: 'Zod', 'phone-host': '九号随身机',
  })) {
    const name = '金河县 · ' + short;
    const { item, source } = scripts[name];
    const filename = name + (id === 'phone-host' ? '.host.js' : '.js');
    let result;
    if (id === 'phone-host') {
      const match = payload.exec(source);
      if (!match) throw Error('找不到九号机页面源码。');
      const host = patch(id, 'scripts/' + filename, source.replace(payload, anchor));
      const html = patch('phone-ui', 'scripts/phoneHtml.html', JSON.parse(match[1]).replaceAll('\r\n', '\n'));
      checkHtml(html, 'phoneHtml.html');
      result = host.replace(anchor, () => 'const phoneHtml=' + JSON.stringify(html).replaceAll('<', '\\u003c') + ';');
    } else result = patch(id, 'scripts/' + filename, source);
    if (id === 'zod') {
      // Zod uses top-level await and exports. Parse as a module without executing card code.
      const check = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: result, encoding: 'utf8' });
      if (check.error) throw check.error;
      if (check.status !== 0) throw Error('Zod 模块语法检查失败。');
    } else new vm.Script(result, { filename });
    item.content = result;
  }
  const status = regex['金河县·同楼层状态栏'];
  status.item.replaceString = patch('status-ui', 'regex/金河县·同楼层状态栏.html', status.source);
  checkHtml(status.item.replaceString, 'status.html');
}

export function runV55(input, output) {
  const file = decodeCard(readFileSync(input));
  for (const card of file.cards) patchCard(card);
  writeFileSync(output, file.encode(), { flag: 'wx' });
  console.log('v5.5 补丁合并完成。' + output);
}
