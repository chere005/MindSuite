'use strict';

// The workspace lease: granted on "locked", refused (with a logged reason) on busy, an early exit or a timeout.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { acquireLease, releaseLease } = require('../scroll-lease.cjs');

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

// runLease in a real child process with a stand-in Electron app; `parent` is another disposable process.
function leaseProcess(platform, parentPid) {
  const script = `const { runLease } = require(${JSON.stringify(require.resolve('../scroll-lease.cjs'))});
    runLease({ setPath() {}, setActivationPolicy() {}, requestSingleInstanceLock: () => true, exit: code => process.exit(code) },
      { platform: ${JSON.stringify(platform)}, parent: ${parentPid} });`;
  const dir = mkdtempSync(join(tmpdir(), 'lease-run-'));
  const child = spawn(process.execPath, ['-e', script], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, MINDSUITE_SCROLL_PROFILE: join(dir, 'profile') } });
  child.once('exit', () => rmSync(dir, { recursive: true, force: true }));
  return child;
}
const exits = (child, ms) => Promise.race([once(child, 'exit').then(() => true), new Promise(resolve => setTimeout(() => resolve(false), ms))]);

test('on Windows the lease ignores a closed stdin but never outlives the app that started it', async () => {
  const parent = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)']);
  const lease = leaseProcess('win32', parent.pid);
  try {
    assert.equal((await once(lease.stdout, 'data'))[0].toString().trim(), 'locked');
    lease.stdin.end();
    assert.equal(await exits(lease, 1500), false, 'a closed stdin does not end it on Windows');
    parent.kill();
    assert.equal(await exits(lease, 4000), true, 'it ends once its app is gone');
  } finally { parent.kill(); lease.kill(); }
});

test('elsewhere a closed stdin ends the lease; releaseLease ends a Windows lease outright', async () => {
  const lease = leaseProcess('linux', 0);
  assert.equal((await once(lease.stdout, 'data'))[0].toString().trim(), 'locked');
  lease.stdin.end();
  assert.equal(await exits(lease, 4000), true);
  const windows = leaseProcess('win32', 0);
  await once(windows.stdout, 'data');
  await releaseLease(windows, { platform: 'win32' });
  assert.notEqual(windows.exitCode ?? windows.signalCode, null);
});
