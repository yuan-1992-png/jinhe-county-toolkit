import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyStrict } from '../scripts/strict.mjs';
import { decodeCard } from '../scripts/v55.mjs';
import { patchCardV61, runV61 } from '../scripts/v61.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = rel => fs.readFileSync(resolve(root, rel), 'utf8').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
const sha = text => createHash('sha256').update(text).digest('hex');

const candidates = [
  process.env.JINHE_V61_CARD,
  'I:/BaiduNetdiskDownload/downs/角色卡合计/自用/AAA自用新版归类/卡/金河精神小妹v6.1_.png',
  'D:/Download/金河精神小妹v6.1_.png',
].filter(Boolean);
const cardPath = candidates.find(p => fs.existsSync(p));
const skip = cardPath ? false : '未找到 v6.1 原卡 PNG，跳过实卡测试用例';

test('v6.1 baseline rejects modified Zod script', { skip }, () => {
  const { cards } = decodeCard(fs.readFileSync(cardPath));
  const clone = JSON.parse(JSON.stringify(cards[0]));
  const zod = clone.data.extensions.tavern_helper.scripts.find(s => s.name === '金河县 · Zod');
  zod.content += '\n// tampered';
  assert.throws(() => patchCardV61(clone), /基线不匹配/);
});

test('v6.1 git apply --unidiff-zero matches strict zod.patch output', { skip }, () => {
  const { cards } = decodeCard(fs.readFileSync(cardPath));
  const zod = cards[0].data.extensions.tavern_helper.scripts.find(s => s.name === '金河县 · Zod').content.replaceAll('\r\n', '\n');
  const patch = read('patches/v6.1/zod.patch');
  const strictOut = applyStrict(zod, patch, 'scripts/金河县 · Zod.js');

  const dir = fs.mkdtempSync(join(tmpdir(), 'jinhe-v61-git-'));
  try {
    fs.mkdirSync(join(dir, 'scripts'), { recursive: true });
    fs.writeFileSync(join(dir, 'scripts/金河县 · Zod.js'), zod, 'utf8');
    const res = spawnSync('git', ['apply', '--unidiff-zero', '--whitespace=nowarn', resolve(root, 'patches/v6.1/zod.patch')], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, res.stderr);
    const gitOut = fs.readFileSync(join(dir, 'scripts/金河县 · Zod.js'), 'utf8').replaceAll('\r\n', '\n');
    assert.equal(gitOut, strictOut);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v6.1 CLI round-trips PNG chunks, preserves worldbook and refuses overwrite', { skip }, () => {
  const origBytes = fs.readFileSync(cardPath);
  const origCards = decodeCard(origBytes).cards;
  const dir = fs.mkdtempSync(join(tmpdir(), 'jinhe-v61-cli-'));
  const outPng = join(dir, 'v61_patched.png');
  try {
    runV61(cardPath, outPng);
    assert.throws(() => runV61(cardPath, outPng), /EEXIST/);
    const patchedCards = decodeCard(fs.readFileSync(outPng)).cards;
    assert.equal(patchedCards.length, origCards.length);
    for (let i = 0; i < origCards.length; i++) {
      assert.equal(
        sha(JSON.stringify(patchedCards[i].data.character_book)),
        sha(JSON.stringify(origCards[i].data.character_book))
      );
      const patchedZod = patchedCards[i].data.extensions.tavern_helper.scripts.find(s => s.name === '金河县 · Zod').content;
      assert.ok(patchedZod.includes('const staleName = moved && state.scene.location_name === before.scene.location_name'));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
