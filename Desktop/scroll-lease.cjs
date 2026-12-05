'use strict';

const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { hostname } = require('node:os');
const { join } = require('node:path');
const { mkdirSync } = fs;

const flag = '--mindsuite-scroll-lease';

// The helper uses the same Electron singleton as the standalone ScrollMind app.
// Holding it until the editor has flushed prevents two processes writing the workspace.
// It ends when its stdin closes (macOS, Linux) and never outlives the app that started it. On Windows a packaged
// Electron app's stdin reads as closed at once, so there it ignores stdin and releaseLease() ends it instead.
function runLease(app, { platform = process.platform, parent = Number(process.env.MINDSUITE_LEASE_PARENT), alive = isAlive } = {}) {
  const profile = process.env.MINDSUITE_SCROLL_PROFILE;
  mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
  if (platform === 'darwin') app.setActivationPolicy('accessory');
  if (!app.requestSingleInstanceLock()) {
    process.stdout.write('busy\n', () => app.exit(0));
    return;
  }
  // This helper shares the host's app bundle. A normal Quit can reach it too.
  // The parent's release paths use app.exit() or terminate the child directly.
  app.on('before-quit', event => event.preventDefault());
  process.stdout.write('locked\n');
  if (platform !== 'win32') {
    process.stdin.resume();
    process.stdin.once('end', () => app.exit(0));
  }
  if (parent > 0) setInterval(() => { if (!alive(parent)) app.exit(0); }, 1000);
}

// A PID in a SingletonLock can be reused by an unrelated process after a crash; only an Electron-family process counts.
function isAppProcess(pid) {
  try {
    const out = spawnSync('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8', timeout: 2000 });
    return out.status === 0 && /electron|scrollmind|notemind|mindsuite/i.test(out.stdout);
  } catch { return false; }
}

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

/**
 * Whether a running app already holds the Electron singleton of `profile`, found without asking it. Asking is what
 * requestSingleInstanceLock does when it loses: the holder gets 'second-instance', and the standalone NoteMind and
 * ScrollMind answer that by showing and focusing their window, so a mere check from MindSuite raised them. Chromium's
 * lock is `lockfile` held open unshared on Windows (EBUSY to anyone opening it for writing) and the `SingletonLock`
 * symlink "<host>-<pid>" elsewhere. Only a confirmed hold counts (on POSIX the pid must also be an app process, since a stale lock's pid may be reused); anything unclear is left to the lease itself.
 */
function profileHeld(profile, { platform = process.platform, files = fs, host = hostname(), alive = isAlive, isApp = isAppProcess } = {}) {
  if (platform === 'win32') {
    try { files.closeSync(files.openSync(join(profile, 'lockfile'), 'r+')); return false; }
    catch (error) { return error.code === 'EBUSY'; }
  }
  let target;
  try { target = files.readlinkSync(join(profile, 'SingletonLock')); } catch { return false; }
  const dash = target.lastIndexOf('-'), pid = Number(target.slice(dash + 1));
  return dash > 0 && target.slice(0, dash) === host && Number.isInteger(pid) && pid > 0 && alive(pid) && isApp(pid);
}

/** End a lease (letting the profile go) and wait for it to exit; on Windows it is ended outright (see runLease). */
async function releaseLease(child, { platform = process.platform } = {}) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.stdin.end();
  if (platform === 'win32') child.kill();
  await exited;
}

// Resolves the lease process, or null when the profile is busy or the lease could not start. `onRefused` gets why
// (busy, an early exit, a start error, a timeout, plus the lease's stderr) so a refusal is never silent in the logs.
function acquireLease(app, profile, { timeout = 30000, held = profileHeld, onRefused = reason => console.error(`MindSuite: lease for ${profile} refused: ${reason}`) } = {}) {
  // Held by a running app: refused here, with no lease process and nothing sent to that app (see profileHeld).
  if (held(profile)) { onRefused('busy (held by a running app, not asked)'); return Promise.resolve(null); }
  // A copy started with --no-sandbox (an AppImage where Chromium's sandbox is unavailable) starts its lease the same way.
  const sandbox = process.argv.includes('--no-sandbox') ? ['--no-sandbox'] : [];
  const args = [...(app.isPackaged ? [] : [app.getAppPath()]), flag, ...sandbox];
  const child = spawn(process.execPath, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, MINDSUITE_SCROLL_PROFILE: profile, MINDSUITE_LEASE_PARENT: String(process.pid) },
    windowsHide: true,
  });
  child.stdin.on('error', () => {});
  let errors = '';
  const keepErrors = chunk => { if (errors.length < 2000) errors += chunk; };
  child.stderr.on('data', keepErrors);
  return new Promise(resolve => {
    let output = '', done = false;
    function finish(result, reason) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.stdout.removeListener('data', receive);
      if (result) child.stderr.removeListener('data', keepErrors);
      else onRefused(`${reason}${errors.trim() ? `; stderr: ${errors.trim()}` : ''}`);
      resolve(result);
    }
    // The answer is the first "locked" or "busy" line; anything else Electron prints first (on Windows a blank line) is skipped.
    function receive(chunk) {
      output += chunk;
      const lines = output.split(/\r?\n/);
      output = lines.pop();
      for (const line of lines.map(text => text.trim())) {
        if (line === 'locked') return finish(child);
        if (line === 'busy') { child.stdin.end(); return finish(null, 'busy'); }
      }
    }
    const timer = setTimeout(() => { child.stdin.end(); finish(null, `no answer in ${timeout} ms`); }, timeout);
    child.stdout.on('data', receive);
    child.once('error', error => finish(null, `could not start: ${error.message}`));
    child.once('exit', (code, signal) => finish(null, `exited (${signal || code}) before answering`));
  });
}

module.exports = { flag, runLease, acquireLease, releaseLease, profileHeld };
