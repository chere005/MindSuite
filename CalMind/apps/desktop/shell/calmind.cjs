'use strict';

// What any desktop host needs to show CalMind: the canonical CalMind app's own shell. The standalone CalMind app
// (../main.cjs) uses it for its window; MindSuite Desktop loads this folder from the installed, pinned CalMind app
// (Desktop/stage-local.cjs copies Resources/app.asar's shell/ and web/) and gives CalMind only a pane and a session. A host
// adds nothing of CalMind's own: the export it serves, the page policy, the preload and the sign-in commands all come from
// here.
//
//   app            CalMind's path on the site and its page policy (local-app.cjs)
//   preload        the sandboxed preload for CalMind's page (window.__TAURI__.core.invoke, the sign-in commands)
//   installPage(session, webDir, options)    serve the bundled export on `session` (options: offline, forward)
//   installSignin(ipcMain, options)          the sign-in commands; `apps` defaults to CalMind alone
//   version        the CalMind app this shell came from (its package.json)

const { join } = require('node:path');
const { origin, installLocalApp } = require('./local-app.cjs');
const { CHANNEL, installAppSignin } = require('./appsignin.cjs');

const app = Object.freeze({ prefix: '/calmind/', network: true });
const preload = join(__dirname, 'preload.cjs');
const startUrl = origin + app.prefix;

function installPage(session, webDir, options = {}) {
  installLocalApp(session, app, webDir, options);
}

function installSignin(ipcMain, { apps = { calmind: 'CalMind' }, ...options }) {
  return installAppSignin(ipcMain, { apps, origin, ...options });
}

function version() {
  try { return require('../package.json').version; } catch { return null; }
}

module.exports = { origin, app, preload, startUrl, installPage, installSignin, CHANNEL, version };
