'use strict';

// MindSuite is a viewer of the CalMind app. Everything CalMind needs on the desktop (its web export, the page handler and
// policy, the preload, the sign-in commands) is the CalMind app's own shell, staged by stage-local.cjs from the installed,
// pinned CalMind app (runtime-pins.json) into runtime/calmind: shell/ (CalMind/apps/desktop/shell) and web/ (its export).
// MindSuite keeps only the pane, its session (local-apps.cjs CALMIND_PARTITION) and the one sign-in (suite-signin.cjs).

const { existsSync } = require('node:fs');
const { join } = require('node:path');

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

module.exports = { loadCalMind };
