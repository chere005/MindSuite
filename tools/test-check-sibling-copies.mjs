import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { main, PAIRS } from './suite/check-sibling-copies.mjs';

const PAIR = [{ id: 'x', a: { repo: 'One', path: 'src/a.cjs' }, b: { repo: 'Two', path: 'src/main/a.cjs' } }];

function world(t, files) {
  const parent = mkdtempSync(join(tmpdir(), 'sibling-copies-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(parent, ...rel.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    if (content !== null) writeFileSync(abs, content);
  }
  const lines = [];
  return { parent, lines, run: () => main([], { pairs: PAIR, parent, out: (l) => lines.push(l), err: (l) => lines.push(l) }) };
}

test('identical copies pass and are counted', (t) => {
  const w = world(t, { 'One/src/a.cjs': 'same\n', 'Two/src/main/a.cjs': 'same\n' });
  assert.equal(w.run(), 0);
  assert.equal(w.lines.at(-1), '1 pair(s): 1 compared, 0 drifted, 0 skipped, 0 failures');
});

test('a changed copy fails as drift', (t) => {
  const w = world(t, { 'One/src/a.cjs': 'same\n', 'Two/src/main/a.cjs': 'changed\n' });
  assert.equal(w.run(), 1);
  assert.match(w.lines.join('\n'), /FAIL drift x: Two\/src\/main\/a\.cjs differs from One\/src\/a\.cjs/);
});

test('a missing file in a present checkout fails; an absent checkout is skipped', (t) => {
  const gone = world(t, { 'One/src/a.cjs': 'same\n', 'Two/src/main/.keep': '' });
  assert.equal(gone.run(), 1);
  assert.match(gone.lines.join('\n'), /FAIL missing x: Two\/src\/main\/a\.cjs is gone/);
  const absent = world(t, { 'One/src/a.cjs': 'same\n' });
  assert.equal(absent.run(), 0);
  assert.match(absent.lines.join('\n'), /pair x: skipped \(no checkout at .*Two\)/);
});

test('a link where the file should be fails', { skip: process.platform === 'win32' }, (t) => {
  const w = world(t, { 'One/src/a.cjs': 'same\n', 'Two/src/main/.keep': '' });
  symlinkSync(join(w.parent, 'One/src/a.cjs'), join(w.parent, 'Two/src/main/a.cjs'));
  assert.equal(w.run(), 1);
  assert.match(w.lines.join('\n'), /is not a plain file/);
});

test('the real pair list names the Apple ID sign-in twins', () => {
  const apple = PAIRS.find((p) => p.id === 'apple-signin-cjs');
  assert.deepEqual([apple.a, apple.b], [{ repo: 'NoteMind', path: 'src/apple-signin.cjs' }, { repo: 'ScrollMind', path: 'src/main/apple-signin.cjs' }]);
  assert.equal(main(['--bogus'], { out: () => {}, err: () => {} }), 1);
});
