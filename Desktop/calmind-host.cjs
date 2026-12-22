'use strict';

// MindSuite's CalMind tab IS the installed CalMind app. MindSuite carries no CalMind of its own, on any system, and never
// falls back to one: the page, its policy, the preload and the sign-in commands are the installed app's shell/ and web/
// (CalMind/apps/desktop), read from its app.asar. Without a CalMind, or with one older than MINIMUM, the tab says so and
// offers to get or open the app (createCalMind().state().offer). Desktop/tools/check-no-copies.cjs refuses a build that
// holds any CalMind file.
//
// What is loaded is an unchanged snapshot of the installed app.asar, taken at every start and again whenever the
// installed file changes (follow()), so an update to CalMind is an update to the tab without restarting MindSuite. It is
// a snapshot and not the file itself because Electron keeps an archive it has opened open: on Windows that would stop
// CalMind from updating, and everywhere it would keep showing the old one.
// MindSuite keeps only the pane, its session (local-apps.cjs CALMIND_PARTITION) and the one sign-in (suite-signin.cjs).

const { spawnSync } = require('node:child_process');
const { constants } = require('node:fs');
const { posix, win32 } = require('node:path');
const path = require('node:path');
const { compareVersions, readSignature } = require('./update-guard.cjs');

// Electron's own fs looks inside .asar files; original-fs sees them as the plain files they are.
const rawFs = process.versions.electron ? require('original-fs') : require('node:fs');

/** The first CalMind that shares this major with MindSuite 2: older ones are updated, never shown. */
const MINIMUM = '4.0.0';
const CALMIND_BUNDLE_ID = 'com.seancheren.calmind.desktop';
const GET_URL = 'https://github.com/chere005/MindSuite/releases';

const MISSING = {
  darwin: 'Install CalMind in Applications to use it here.',
  win32: 'Install CalMind to use it here.',
  linux: 'Install CalMind’s .deb package to use it here.',
};

/** Where CalMind's own installer puts it: { app, archive }, or null where it has none. */
function location(platform = process.platform, env = process.env) {
  if (platform === 'darwin') return { app: '/Applications/CalMind.app', archive: '/Applications/CalMind.app/Contents/Resources/app.asar' };
  if (platform === 'win32') {
    if (!env.LOCALAPPDATA) return null;
    const folder = win32.join(env.LOCALAPPDATA, 'Programs', 'calmind-desktop');
    return { app: win32.join(folder, 'CalMind.exe'), archive: win32.join(folder, 'resources', 'app.asar') };
  }
  if (platform === 'linux') return { app: posix.join('/opt/CalMind', 'calmind'), archive: '/opt/CalMind/resources/app.asar' };
  return null;
}

/**
 * macOS: is `app` intact and signed as CalMind by the Developer ID team that signed this MindSuite (`self`, its bundle)?
 * CalMind's code runs in MindSuite's main process, so nothing else is loaded. (Windows and Linux installers are unsigned.)
 */
function signedAsCalMind(app, self, { spawn = spawnSync } = {}) {
  const own = readSignature(self, { spawn });
  if (!own.developerId || own.adhoc || !own.team) return false;
  const requirement = `=anchor apple generic and identifier "${CALMIND_BUNDLE_ID}" and certificate leaf[subject.OU] = "${own.team}"`;
  try {
    return spawn('/usr/bin/codesign', ['--verify', '--strict', '-R', requirement, app], { encoding: 'utf8', timeout: 10_000 }).status === 0;
  } catch { return false; }
}

/** The CalMind at `dir` (an app.asar or a folder): { ok: true, shell, web, version } or { ok: false, why, old }. */
function loadCalMind(dir, { load = require, exists = require('node:fs').existsSync, minimum = MINIMUM } = {}) {
  const broken = { ok: false, old: false, why: 'The installed CalMind could not be opened. Install it again.' };
  const web = path.join(dir, 'web'), entry = path.join(dir, 'shell', 'calmind.cjs');
  if (!exists(entry) || !exists(path.join(web, 'index.html'))) return broken;
  let shell, version;
  try { shell = load(entry); version = shell.version(); } catch { return broken; }
  if (!(compareVersions(version, minimum) >= 0) || compareVersions(version, minimum) === null) {
    return { ok: false, old: true, why: `This CalMind is ${version ?? 'an unknown version'}. Update it to ${minimum} or newer.` };
  }
  if (typeof shell.installPage !== 'function' || typeof shell.installSignin !== 'function' || typeof shell.CHANNEL !== 'string'
    || typeof shell.preload !== 'string' || !exists(shell.preload)) return broken;
  return { ok: true, shell, web, version };
}

/**
 * The CalMind the tab shows, following the installed one.
 *   place     { app, archive } (location()); a test's own may be a folder
 *   trusted   () => boolean, asked before each load (signedAsCalMind on the Mac)
 *   scratch   a folder of MindSuite's own for the snapshots, emptied at start
 * state() is the current answer: { ok: true, shell, web, version } or { ok: false, why, offer: 'get' | 'open' }.
 * follow() looks at the installed app again and returns true when state() changed. A CalMind that is being replaced, is
 * gone or no longer loads never takes away one that is already showing.
 */
function createCalMind({ place, trusted = () => true, scratch, platform = process.platform, minimum = MINIMUM, load, exists, fs = rawFs }) {
  let current = null, seen, count = 0;
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });

  const stamp = () => {
    try { const s = fs.statSync(place.archive); return `${s.ino}:${s.size}:${s.mtimeMs}`; } catch { return null; }
  };

  function look(mark) {
    if (!mark) return { ok: false, offer: 'get', why: MISSING[platform] ?? MISSING.win32 };
    if (!trusted()) return { ok: false, offer: 'get', why: 'The installed CalMind is not one MindSuite can trust. Install it again.' };
    const to = path.join(scratch, String(++count));
    const snapshot = path.join(to, 'app.asar');
    try {
      fs.mkdirSync(to, { recursive: true, mode: 0o700 });
      if (fs.statSync(place.archive).isDirectory()) fs.cpSync(place.archive, snapshot, { recursive: true });
      else fs.copyFileSync(place.archive, snapshot, constants.COPYFILE_FICLONE);
      if (stamp() !== mark) return null; // it changed while it was read: look again later
    } catch { return null; }
    const found = loadCalMind(snapshot, { load, exists, minimum });
    return found.ok ? found : { ok: false, offer: found.old ? 'open' : 'get', why: found.why };
  }

  function follow() {
    const mark = stamp();
    if (current && mark === seen) return false;
    const next = look(mark);
    if (!next) { current ??= { ok: false, offer: 'open', why: 'CalMind is being updated. Try again in a moment.' }; return false; }
    seen = mark;
    if (current?.ok && !next.ok) return false;
    const changed = !current || next.ok || next.why !== current.why;
    current = next;
    return changed;
  }

  follow();
  return { state: () => current, follow };
}

module.exports = { MINIMUM, GET_URL, CALMIND_BUNDLE_ID, location, signedAsCalMind, loadCalMind, createCalMind };
