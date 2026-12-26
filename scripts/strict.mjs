import assert from 'node:assert/strict';

export function applyStrict(source, patch, path) {
  const lines = source.split('\n'), out = [];
  const [from, to, ...diff] = patch.replace(/\n$/, '').split('\n');
  assert.equal(from, '--- a/' + path);
  assert.equal(to, '+++ b/' + path);
  let pos = 0, i = 0;
  while (i < diff.length) {
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(diff[i++]);
    assert.ok(h, 'invalid hunk');
    const start = Number(h[1]) - 1;
    assert.ok(start >= pos);
    out.push(...lines.slice(pos, start));
    pos = start;
    const dest = out.length;
    assert.equal(dest + 1, Number(h[3]));
    while (i < diff.length && !diff[i].startsWith('@@ ')) {
      const line = diff[i++] || ' ', op = line[0], content = line.slice(1);
      assert.ok(' +-'.includes(op) && op);
      if (op !== '+') assert.equal(lines[pos++], content, path + ' line ' + pos);
      if (op !== '-') out.push(content);
    }
    assert.equal(pos - start, Number(h[2] ?? 1));
    assert.equal(out.length - dest, Number(h[4] ?? 1));
  }
  return out.concat(lines.slice(pos)).join('\n');
}
