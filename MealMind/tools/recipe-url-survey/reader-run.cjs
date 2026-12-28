'use strict';
// Page-reader survey, run half: reads every link in <dir>/urls.txt with MindSuite Desktop's in-app browser reader
// (Desktop/pagereader.cjs, the code the app runs), using <dir>/state.js and <dir>/snapshot.js from reader-setup.mjs,
// and writes <dir>/out/<n>.html (or .err). Hidden: no window is shown, no Dock icon. Then reader-analyse.mjs.
//
//   node reader-run.cjs <dir>        (starts Desktop's Electron itself; run `npm ci` in Desktop first)
const { join, resolve } = require('node:path');

if (!process.versions.electron) {
  const desktop = resolve(__dirname, '../../../Desktop');
  const { spawnSync } = require('node:child_process');
  const r = spawnSync(require(join(desktop, 'node_modules/electron')), [__filename, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

const { app, BrowserWindow, session, powerSaveBlocker } = require('electron');
// An uncaught error ends the test with its message. Electron's own answer is an error box, with a ding, that waits for a click.
process.on('uncaughtException', error => { console.error(error); app.exit(1); });
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { createPageReader } = require('../../../Desktop/pagereader.cjs');

app.on('window-all-closed', () => { /* the run decides when to quit */ });
(async () => {
  const dir = process.argv[process.argv.length - 1];
  app.dock?.hide();
  await app.whenReady();
  const read = f => readFileSync(join(dir, f), 'utf8');
  const urls = read('urls.txt').split('\n').map(s => s.trim()).filter(Boolean);
  const scripts = { stateJs: read('state.js'), snapshotJs: read('snapshot.js'), timeoutMs: 25_000, settleMs: 5_000 };
  mkdirSync(join(dir, 'out'), { recursive: true });
  const reader = createPageReader({ BrowserWindow, session, powerSaveBlocker });
  for (const [n, url] of urls.entries()) {
    const t = Date.now();
    try { writeFileSync(join(dir, 'out', `${n}.html`), await reader.read(url, scripts)); } catch (e) { writeFileSync(join(dir, 'out', `${n}.err`), String(e?.message ?? e)); }
    console.log(`page-reader ${n} ${Date.now() - t}ms ${url}`);
  }
  app.exit(0);
})().catch(e => { console.error(e); app.exit(1); });
