'use strict';

const { spawn } = require('node:child_process');
const { mkdirSync } = require('node:fs');

const flag = '--mindsuite-scroll-lease';

// The helper uses the same Electron singleton as the standalone ScrollMind app.
// Holding it until the editor has flushed prevents two processes writing the workspace.
function runLease(app) {
  const profile = process.env.MINDSUITE_SCROLL_PROFILE;
  mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
  if (process.platform === 'darwin') app.setActivationPolicy('accessory');
  if (!app.requestSingleInstanceLock()) {
    process.stdout.write('busy\n', () => app.exit(0));
    return;
  }
  process.stdout.write('locked\n');
  process.stdin.resume();
  process.stdin.once('end', () => app.exit(0));
}

// Resolves the lease process, or null when the profile is busy or the lease could not start. `onRefused` gets why
// (busy, an early exit, a start error, a timeout, plus the lease's stderr) so a refusal is never silent in the logs.
function acquireLease(app, profile, { timeout = 30000, onRefused = reason => console.error(`MindSuite: lease for ${profile} refused: ${reason}`) } = {}) {
  // A copy started with --no-sandbox (an AppImage where Chromium's sandbox is unavailable) starts its lease the same way.
  const sandbox = process.argv.includes('--no-sandbox') ? ['--no-sandbox'] : [];
  const args = [...(app.isPackaged ? [] : [app.getAppPath()]), flag, ...sandbox];
  const child = spawn(process.execPath, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, MINDSUITE_SCROLL_PROFILE: profile },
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
    function receive(chunk) {
      output += chunk;
      if (!output.includes('\n')) return;
      if (output.trim() === 'locked') finish(child);
      else { child.stdin.end(); finish(null, output.trim() === 'busy' ? 'busy' : `unexpected answer ${JSON.stringify(output.trim().slice(0, 200))}`); }
    }
    const timer = setTimeout(() => { child.stdin.end(); finish(null, `no answer in ${timeout} ms`); }, timeout);
    child.stdout.on('data', receive);
    child.once('error', error => finish(null, `could not start: ${error.message}`));
    child.once('exit', (code, signal) => finish(null, `exited (${signal || code}) before answering`));
  });
}

module.exports = { flag, runLease, acquireLease };
