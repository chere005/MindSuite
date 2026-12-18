'use strict';

// tools/calmind-carryover-gate.cjs: CalMind's carry-over gate in front of every MindSuite Desktop release (the hosted CalMind is
// the pinned one, not HEAD). A fake exec stands in for CalMind/tools/carryover-gate.sh; publish-desktop.test.cjs and
// release-ci.test.cjs prove the publishers refuse a release without the gate's result.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { runGate, runCoreGate, checkGate, GATE } = require('../tools/calmind-carryover-gate.cjs');

const read = file => fs.readFileSync(join(__dirname, '..', file), 'utf8');

function staged(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'calmind-gate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(join(dir, 'web'), { recursive: true });
  fs.writeFileSync(join(dir, 'web', 'index.html'), '<script src="/calmind/_expo/a.js"></script>');
  const gate = join(dir, 'carryover-gate.sh');
  fs.writeFileSync(gate, 'exit 1\n');
  return { dir, gate };
}
const fakeExec = (statuses = {}) => {
  const calls = [];
  return { calls, exec: args => { calls.push(args); return statuses[args[0]] ?? 0; } };
};

test('the gate script it runs is CalMind\'s', () => {
  assert.equal(GATE, join(__dirname, '..', '..', 'CalMind', 'tools', 'carryover-gate.sh'));
  assert.ok(fs.existsSync(GATE), 'CalMind/tools/carryover-gate.sh exists');
});

test('runGate: the core rule, then the staged bundle; a pass names the bundle by its index digest', t => {
  const { dir, gate } = staged(t);
  const { calls, exec } = fakeExec();
  const result = runGate(dir, { exec, gate, now: () => new Date('2026-12-18T06:00:00Z') });
  assert.deepEqual(calls, [['--core'], ['--dist', join(dir, 'web')]]);
  assert.deepEqual(result, {
    carryover: 'passed', at: '2026-12-18T06:00:00.000Z',
    calmindIndex: createHash('sha256').update(fs.readFileSync(join(dir, 'web', 'index.html'))).digest('hex'),
  });
});

test('runGate: any red step, a missing gate or a missing bundle throws, and nothing after it runs', t => {
  const { dir, gate } = staged(t);
  const core = fakeExec({ '--core': 1 });
  assert.throws(() => runGate(dir, { exec: core.exec, gate }), /carry-over gate --core failed/);
  assert.deepEqual(core.calls, [['--core']], 'the bundle check does not run after a red core');
  const dist = fakeExec({ '--dist': 2 });
  assert.throws(() => runGate(dir, { exec: dist.exec, gate }), /carry-over gate --dist .* failed \(status 2\)/);
  const none = fakeExec();
  assert.throws(() => runGate(dir, { exec: none.exec, gate: join(dir, 'absent.sh') }), /is missing; the carry-over gate could not run/);
  assert.throws(() => runGate(join(dir, 'nowhere'), { exec: none.exec, gate }), /index\.html is missing/);
  assert.deepEqual(none.calls, []);
  const changing = { exec: args => { if (args[0] === '--dist') fs.appendFileSync(join(dir, 'web', 'index.html'), 'x'); return 0; } };
  assert.throws(() => runGate(dir, { ...changing, gate }), /changed while the carry-over gate ran/);
});

test('runCoreGate: the core rule, then the pinned tree\'s rule; a pass names the pinned commit', t => {
  const { dir, gate } = staged(t);
  fs.mkdirSync(join(dir, 'packages', 'mind-core', 'src'), { recursive: true });
  fs.writeFileSync(join(dir, 'packages', 'mind-core', 'src', 'index.ts'), '');
  const { calls, exec } = fakeExec();
  const result = runCoreGate(dir, { exec, gate, head: () => 'a'.repeat(40), now: () => new Date('2026-12-18T06:00:00Z') });
  assert.deepEqual(calls, [['--core'], ['--core-of', dir]]);
  assert.deepEqual(result, { carryover: 'passed', scope: 'core', calmindCommit: 'a'.repeat(40), at: '2026-12-18T06:00:00.000Z' });
  assert.throws(() => runCoreGate(dir, { exec: fakeExec({ '--core-of': 1 }).exec, gate, head: () => 'a'.repeat(40) }), /--core-of .* failed/);
  assert.throws(() => runCoreGate(join(dir, 'web'), { exec, gate, head: () => 'a'.repeat(40) }), /holds no packages\/mind-core/);
});

test('checkGate: only a passed gate on the very bundle (Mac) or commit (CI) the release hosts', () => {
  const index = 'd'.repeat(64), commit = 'e'.repeat(40);
  checkGate({ carryover: 'passed', calmindIndex: index }, { calmind: { index } });
  checkGate({ carryover: 'passed', calmindCommit: commit }, { calmind: { commit } }, { scope: 'core' });
  for (const [gates, hosted, opts, message] of [
    [undefined, { calmind: { index } }, {}, /no passed carry-over gate/],
    [{ carryover: 'failed', calmindIndex: index }, { calmind: { index } }, {}, /no passed carry-over gate/],
    [{ carryover: 'passed', calmindIndex: index }, { calmind: { index: 'f'.repeat(64) } }, {}, /another CalMind bundle/],
    [{ carryover: 'passed', calmindIndex: index }, {}, {}, /another CalMind bundle/],
    [{ carryover: 'passed', calmindCommit: commit }, { calmind: { commit: 'f'.repeat(40) } }, { scope: 'core' }, /another CalMind commit/],
    [{ carryover: 'passed', calmindIndex: index }, { calmind: { index, commit } }, { scope: 'core' }, /another CalMind commit/],
  ]) assert.throws(() => checkGate(gates, hosted, opts), message);
});

test('release-mac runs the gate on the staged CalMind between staging and the build, under the lock, and records it', () => {
  const src = read('tools/release-mac.cjs');
  const line = src.split('\n').find(l => l.includes('heavy_lock "MindSuite Desktop release build"'));
  assert.ok(line, 'the locked build line');
  const [stage, gate, build] = ['${stage}', 'node tools/calmind-carryover-gate.cjs runtime/calmind', 'electron-builder --mac'].map(s => line.indexOf(s));
  assert.ok(stage > 0 && gate > stage && build > gate, 'stage, then the gate, then electron-builder, joined by &&');
  assert.match(line.slice(stage, build), /^\$\{stage\} && node tools\/calmind-carryover-gate\.cjs runtime\/calmind --out "\$1" && node_modules\/\.bin\/$/);
  assert.ok(src.indexOf("checkGate(gates, staged)") > src.indexOf(line) && src.indexOf("checkGate(gates, staged)") < src.indexOf("mac-sign-install.sh'), '--universal', '--no-install'"), 'checked before signing');
  assert.match(src, /hosted: \{ calmind: staged\.calmind \}, gates,/);
  assert.doesNotMatch(read('tools/calmind-carryover-gate.cjs'), /process\.env/, 'no variable skips it');
});
