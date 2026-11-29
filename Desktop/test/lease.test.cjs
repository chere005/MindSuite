'use strict';

// The workspace lease: granted on "locked", refused (with a logged reason) on busy, an early exit or a timeout.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { acquireLease } = require('../scroll-lease.cjs');

// An unpackaged app runs `node <getAppPath()> --mindsuite-scroll-lease`: the script plays the lease process.
function fakeApp(body) {
  const dir = mkdtempSync(join(tmpdir(), 'lease-test-'));
  const script = join(dir, 'lease.cjs');
  writeFileSync(script, body);
  return { app: { isPackaged: false, getAppPath: () => script }, done: () => rmSync(dir, { recursive: true, force: true }) };
}

async function attempt(body, options = {}) {
  const fake = fakeApp(body);
  const reasons = [];
  try {
    const lease = await acquireLease(fake.app, 'profile', { onRefused: reason => reasons.push(reason), ...options });
    if (lease) { lease.stdin.end(); await new Promise(resolve => lease.once('exit', resolve)); }
    return { lease, reasons };
  } finally { fake.done(); }
}

test('a lease that answers "locked" is granted and nothing is logged, even after other output (Windows prints a blank line first)', async () => {
  for (const before of ['', '\\r\\n', '\\n[123:ERROR] gpu noise\\n']) {
    const { lease, reasons } = await attempt(`process.stdout.write('${before}locked\\r\\n'); process.stdin.resume(); process.stdin.on('end', () => process.exit(0));`);
    assert.ok(lease, JSON.stringify(before));
    assert.deepEqual(reasons, []);
  }
});

test('a refused lease says why: busy, an early exit with its stderr, or no answer in time', async () => {
  assert.deepEqual((await attempt("process.stdout.write('busy\\n'); process.stdin.resume();")).reasons, ['busy']);
  const exited = await attempt("process.stderr.write('no display'); process.exit(3);");
  assert.equal(exited.lease, null);
  assert.match(exited.reasons[0], /exited \(3\) before answering; stderr: no display/);
  const slow = await attempt('process.stdin.resume();', { timeout: 200 });
  assert.equal(slow.lease, null);
  assert.deepEqual(slow.reasons, ['no answer in 200 ms']);
});
