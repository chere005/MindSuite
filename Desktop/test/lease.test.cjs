'use strict';

// The workspace lease: granted on "locked", refused (with a logged reason) on busy, an early exit or a timeout.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync, rmSync, existsSync, openSync, closeSync, symlinkSync, constants } = require('node:fs');
const { join } = require('node:path');
const { tmpdir, hostname } = require('node:os');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { acquireLease, releaseLease, profileHeld } = require('../scroll-lease.cjs');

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
    const { EventEmitter } = require('node:events');
    const app = Object.assign(new EventEmitter(), {
      setPath() {}, setActivationPolicy() {}, requestSingleInstanceLock: () => true, exit: code => process.exit(code),
    });
    runLease(app, { platform: ${JSON.stringify(platform)}, parent: ${parentPid} });
    process.on('message', message => {
      if (message !== 'quit') return;
      let prevented = false;
      app.emit('before-quit', { preventDefault() { prevented = true; } });
      if (prevented) process.send('quit prevented');
      else app.exit(1);
    });
    process.channel.unref();`;
  const dir = mkdtempSync(join(tmpdir(), 'lease-run-'));
  const child = spawn(process.execPath, ['-e', script], { stdio: ['pipe', 'pipe', 'inherit', 'ipc'], env: { ...process.env, MINDSUITE_SCROLL_PROFILE: join(dir, 'profile') } });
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

test('normal Quit preserves the lease until the parent closes stdin', async () => {
  const lease = leaseProcess('darwin', 0);
  try {
    assert.equal((await once(lease.stdout, 'data'))[0].toString().trim(), 'locked');
    const reply = once(lease, 'message', { signal: AbortSignal.timeout(4000) });
    lease.send('quit');
    assert.equal((await reply)[0], 'quit prevented');
    const exited = once(lease, 'exit', { signal: AbortSignal.timeout(4000) });
    lease.stdin.end();
    assert.deepEqual(await exited, [0, null]);
  } finally { lease.kill(); }
});

test('on Linux a closed stdin ends the lease; releaseLease ends a Windows lease outright', async () => {
  const lease = leaseProcess('linux', 0);
  assert.equal((await once(lease.stdout, 'data'))[0].toString().trim(), 'locked');
  lease.stdin.end();
  assert.equal(await exits(lease, 4000), true);
  const windows = leaseProcess('win32', 0);
  await once(windows.stdout, 'data');
  await releaseLease(windows, { platform: 'win32' });
  assert.notEqual(windows.exitCode ?? windows.signalCode, null);
});

// A running standalone app holds the profile the way Chromium does on this platform: Windows keeps `lockfile` open
// unshared (libuv's UV_FS_O_EXLOCK, 0x10000000, which fs.constants does not name), elsewhere `SingletonLock` names
// "<host>-<pid>" of a live process.
const UV_FS_O_EXLOCK = 0x10000000;
function holdProfile(profile) {
  if (process.platform === 'win32') {
    const fd = openSync(join(profile, 'lockfile'), constants.O_RDWR | constants.O_CREAT | UV_FS_O_EXLOCK);
    return () => closeSync(fd);
  }
  symlinkSync(`${hostname()}-${process.pid}`, join(profile, 'SingletonLock'));
  return () => rmSync(join(profile, 'SingletonLock'), { force: true });
}

test('a profile a running app holds is refused without starting a lease, so that app is never sent second-instance', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lease-held-'));
  const marker = join(dir, 'lease-started');
  // The lease stand-in leaves a mark when it starts: a started lease is what reaches the holder.
  const fake = fakeApp(`require('node:fs').writeFileSync(${JSON.stringify(marker)}, ''); process.stdout.write('busy\\n');`);
  const reasons = [];
  const release = holdProfile(dir);
  try {
    assert.equal(profileHeld(dir, { isApp: () => true }), true);
    assert.equal(await acquireLease(fake.app, dir, { held: p => profileHeld(p, { isApp: () => true }), onRefused: reason => reasons.push(reason) }), null);
    assert.deepEqual(reasons, ['busy (held by a running app, not asked)']);
    assert.equal(existsSync(marker), false, 'no lease process was started');
  } finally { release(); }
  try {
    // Let go, the same profile is free and the lease is asked as before.
    assert.equal(profileHeld(dir, { isApp: () => true }), false);
    assert.equal(await acquireLease(fake.app, dir, { held: p => profileHeld(p, { isApp: () => true }), onRefused: reason => reasons.push(reason) }), null);
    assert.equal(existsSync(marker), true, 'a free profile starts the lease');
  } finally { fake.done(); rmSync(dir, { recursive: true, force: true }); }
});

test('profileHeld: only a clear hold counts; a stale, foreign or unreadable lock is left to the lease', () => {
  const link = target => ({ readlinkSync: () => target });
  const gone = { readlinkSync: () => { throw Object.assign(new Error('none'), { code: 'ENOENT' }); } };
  const posix = (files, alive = () => true, isApp = () => true) => profileHeld('p', { platform: 'linux', files, host: 'mac-1.local', alive, isApp });
  assert.equal(posix(link('mac-1.local-4242')), true, 'this machine, a live pid');
  assert.equal(posix(link('mac-1.local-4242'), () => false), false, 'a dead pid: stale, Chromium takes it over');
  assert.equal(posix(link('mac-1.local-4242'), () => true, () => false), false, 'a live pid that is not an app (reused after a crash): stale');
  assert.equal(posix(link('other-host-4242')), false, 'another machine: the lease answers busy and notifies no one');
  assert.equal(posix(link('garbage')), false);
  assert.equal(posix(gone), false);
  const windows = code => profileHeld('p', { platform: 'win32', files: { openSync: () => { throw Object.assign(new Error(code), { code }); }, closeSync() {} } });
  assert.equal(windows('EBUSY'), true, 'open unshared by the holder');
  assert.equal(windows('ENOENT'), false, 'no lockfile: nobody holds it');
  assert.equal(windows('EACCES'), false);
});
