import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { applyStrict } from './strict.mjs';
import { decodeCard } from './v55.mjs';

const read = name => readFileSync(new URL('../patches/v6.1/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const baseline = JSON.parse(read('baseline.json'));

function verified(items, section, key, field) {
  const records = {};
  for (const [name, digest] of Object.entries(baseline[section])) {
    const matches = Object.values(items || {}).filter(item => item[key] === name);
    const source = matches[0]?.[field]?.replaceAll('\r\n', '\n');
    if (matches.length !== 1 || !source || createHash('sha256').update(source).digest('hex') !== digest) {
      throw Error(name + ' 与原版 v6.1 基线不匹配。');
    }
    records[name] = { item: matches[0], source };
  }
  return records;
}

export function patchCardV61(card) {
  const container = card.data || card;
  const th = container.extensions?.tavern_helper;
  const list = Array.isArray(th) ? th.find(x => Array.isArray(x) && x[0] === 'scripts')?.[1] : th?.scripts;
  const scripts = verified(list, 'scripts', 'name', 'content');
  const zod = applyStrict(scripts['金河县 · Zod'].source, read('zod.patch'), 'scripts/金河县 · Zod.js');
  if (typeof vm.SourceTextModule === 'function') {
    new vm.SourceTextModule(zod, { identifier: '金河县 · Zod.js' });
  }
  scripts['金河县 · Zod'].item.content = zod;
  return card;
}

export function runV61(input, output) {
  const bytes = readFileSync(input);
  const { cards, encode } = decodeCard(bytes);
  for (const card of cards) patchCardV61(card);
  writeFileSync(output, encode(), { flag: 'wx' });
  console.log('v6.1 补丁合并完成。' + output);
}
