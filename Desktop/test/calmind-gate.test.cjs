'use strict';

// tools/calmind-carryover-gate.cjs: CalMind's carry-over gate in front of every MindSuite Desktop release. publish.test.cjs
// and release-ci.test.cjs prove the publishers refuse a release without its result.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { runGate, checkGate, GATE } = require('../tools/calmind-carryover-gate.cjs');

const read = file => fs.readFileSync(join(__dirname, '..', file), 'utf8');

test('the gate script it runs is CalMind\'s', () => {
  assert.equal(GATE, join(__dirname, '..', '..', 'CalMind', 'tools', 'carryover-gate.sh'));
  assert.ok(fs.existsSync(GATE), 'CalMind/tools/carryover-gate.sh exists');
});

test('runGate runs the rule; a red or missing gate throws', () => {
  const calls = [];
  const result = runGate({ exec: args => { calls.push(args); return 0; }, now: () => new Date('2026-12-18T06:00:00Z') });
  assert.deepEqual(calls, [['--core']]);
  assert.deepEqual(result, { carryover: 'passed', at: '2026-12-18T06:00:00.000Z' });
  assert.throws(() => runGate({ exec: () => 1 }), /carry-over gate --core failed \(status 1\)/);
  assert.throws(() => runGate({ exec: () => 0, gate: join(__dirname, 'absent.sh') }), /is missing; the carry-over gate could not run/);
});

test('checkGate: only a passed gate', () => {
  checkGate({ carryover: 'passed' });
  for (const gates of [undefined, null, {}, { carryover: 'failed' }]) assert.throws(() => checkGate(gates), /no passed carry-over gate/);
});

test('release-mac runs the gate between staging and the build, under the lock, and records it', () => {
  const src = read('tools/release-mac.cjs');
  const line = src.split('\n').find(l => l.includes('heavy_lock "MindSuite Desktop release build"'));
  assert.ok(line, 'the locked build line');
  assert.match(line, /\$\{stage\} && node tools\/calmind-carryover-gate\.cjs --out "\$1" && node_modules\/\.bin\/electron-builder --mac/);
  const checked = src.indexOf('checkGate(gates)');
  assert.ok(checked > src.indexOf(line) && checked < src.indexOf("mac-sign-install.sh'), '--universal', '--no-install'"), 'checked before signing');
  assert.match(src, /hosted: \{ acctmind: staged\.acctmind \}, gates,/);
  assert.doesNotMatch(read('tools/calmind-carryover-gate.cjs'), /process\.env/, 'no variable skips it');
});
