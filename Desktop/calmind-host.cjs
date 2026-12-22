'use strict';

// MindSuite is a viewer of the CalMind app. Everything CalMind needs on the desktop (its web export, the page handler and
// policy, the preload, the sign-in commands) is the CalMind app's own shell (CalMind/apps/desktop/shell) and web/ (its export).
// On a Mac with CalMind installed, both are read straight out of that app (installedCalMind), so the pane is the CalMind the
// person has and an update to CalMind is an update to the pane. Without one, or when it fails a check, the pane runs the copy
// staged by stage-local.cjs from the pinned CalMind app (runtime-pins.json) into runtime/calmind.
// MindSuite keeps only the pane, its session (local-apps.cjs CALMIND_PARTITION) and the one sign-in (suite-signin.cjs).

const { spawnSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { compareVersions, readSignature } = require('./update-guard.cjs');

const CALMIND_APP = '/Applications/CalMind.app';
const CALMIND_BUNDLE_ID = 'com.seancheren.calmind.desktop';

/**
 * The staged CalMind app at `dir`: { ok: true, shell, web, version } or { ok: false, why } (a copy staged without CalMind,
 * or with a shell that does not load: only CalMind's pane says so).
 */
function loadCalMind(dir, { load = require } = {}) {
  const web = join(dir, 'web');
  const entry = join(dir, 'shell', 'calmind.cjs');
  if (!existsSync(entry) || !existsSync(join(web, 'index.html'))) return { ok: false, why: 'The bundled CalMind app is missing.' };
  let shell;
  try { shell = load(entry); } catch (error) { return { ok: false, why: `The bundled CalMind app did not load: ${String(error?.message ?? error).split('\n')[0]}` }; }
  for (const name of ['installPage', 'installSignin']) {
    if (typeof shell?.[name] !== 'function') return { ok: false, why: 'The bundled CalMind app is not one MindSuite can show.' };
  }
  if (typeof shell.preload !== 'string' || !existsSync(shell.preload)) return { ok: false, why: 'The bundled CalMind app has no preload.' };
  return { ok: true, shell, web, version: typeof shell.version === 'function' ? shell.version() : null };
}

/**
 * The installed CalMind app's archive, or null. Its code runs in MindSuite's main process, so the app must be intact and
 * signed as CalMind by the same Developer ID team as this copy of MindSuite (`self`, its own bundle); a MindSuite without a
 * Developer ID (a development run) never uses it. Electron keeps an archive it has opened open, so a CalMind that updates
 * itself meanwhile is picked up when MindSuite next starts.
 */
function installedCalMind(self, { bundle = CALMIND_APP, spawn = spawnSync } = {}) {
  const archive = join(bundle, 'Contents/Resources/app.asar');
  if (!existsSync(archive)) return null;
  const own = readSignature(self, { spawn });
  if (!own.developerId || own.adhoc || !own.team) return null;
  const requirement = `=anchor apple generic and identifier "${CALMIND_BUNDLE_ID}" and certificate leaf[subject.OU] = "${own.team}"`;
  try {
    const checked = spawn('/usr/bin/codesign', ['--verify', '--strict', '-R', requirement, bundle], { encoding: 'utf8', timeout: 10_000 });
    return checked.status === 0 ? archive : null;
  } catch { return null; }
}

/** The CalMind the pane shows: the installed app unless it is older than the staged copy or does not load; else that copy. */
function chooseCalMind(staged, installed, options) {
  const bundled = loadCalMind(staged, options);
  if (!installed) return bundled;
  const own = loadCalMind(installed, options);
  const newer = compareVersions(own.version, bundled.version); // null when either is not a plain x.y.z
  return own.ok && (!bundled.ok || (newer !== null && newer >= 0)) ? { ...own, installed: true } : bundled;
}

module.exports = { loadCalMind, installedCalMind, chooseCalMind };
