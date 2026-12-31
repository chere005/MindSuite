'use strict';

// CalMind for macOS (Apple silicon and Intel), Windows and Linux: one window around CalMind's own web export, bundled in the app and
// served at the path the site serves it from (shell/calmind.cjs), syncing through the site's CalMind API and signing in
// through the system browser (shell/appsignin.cjs). This is the canonical CalMind desktop app; MindSuite Desktop's
// CalMind tab is this installed app (Desktop/calmind-host.cjs); it carries no CalMind of its own.

const { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, powerMonitor, session, shell, WebContentsView } = require('electron');
const { appendFile, writeFile } = require('node:fs/promises');
const { existsSync, mkdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const calmind = require('./shell/calmind.cjs');
const { preferences, lockWindow, configurePermissions } = require('./shell/window.cjs');
const updater = require('./updater.cjs');
const { renderDockIcon, startDockIcon } = require('./dock-icon.cjs');
const platform = require('./platform.cjs');

function licenseItems() {
  const appDir = app.isPackaged ? process.resourcesPath : __dirname;
  // Electron Builder retains the framework notices in Resources on macOS and beside the executable elsewhere.
  const electronDir = !app.isPackaged ? join(__dirname, 'node_modules', 'electron', 'dist')
    : process.platform === 'darwin' ? process.resourcesPath : join(process.execPath, '..');
  const entries = [
    ['Software Licenses', join(appDir, 'THIRD-PARTY-NOTICES.txt')],
    ['Electron License', join(electronDir, app.isPackaged ? 'LICENSE.electron.txt' : 'LICENSE')],
    ['Chromium Licenses', join(electronDir, 'LICENSES.chromium.html')],
  ];
  if (app.isPackaged && (process.platform === 'win32' || process.platform === 'linux')) {
    entries.push(['Installer Licenses', join(electronDir, 'Installer Licenses', 'README.txt')]);
  }
  return entries.map(([label, file]) => ({ label, click: async () => {
    const error = await shell.openPath(file);
    if (error) dialog.showErrorBox(label, error);
  } }));
}

const NAME = 'CalMind';
// The one fixed feed (app-update.yml, packed into the app's resources). Not the retired Tauri shell's CalMind-updates feed:
// its copies must never be offered a document they would try to apply.
const FEED = 'https://github.com/chere005/MindSuite/releases/download/CalMindDesktop-updates';
const IDENTITY = Object.freeze({ name: NAME, bundleId: 'com.seancheren.calmind.desktop' });
const PARTITION = 'persist:calmind';

/** A test's stand-in for the site's API: a loopback address only, read only while testing. */
function loopbackApi(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ? url.origin : null;
  } catch { return null; }
}

function start() {
  const isMac = process.platform === 'darwin';
  // Tests run the app hidden with disposable data (CALMIND_SMOKE_ROOT) and reach no network: the API goes to the loopback
  // stand-in CALMIND_SMOKE_API or nowhere, and every other request is refused.
  const fixture = process.env.CALMIND_SMOKE_ROOT;
  const testing = Boolean(fixture);
  if (testing) {
    // An uncaught error ends the test with its message. Electron's own answer is an error box, with a ding, that waits for a click.
    process.on('uncaughtException', error => { console.error(error); app.exit(1); });
    mkdirSync(join(fixture, 'profile'), { recursive: true });
    app.setPath('userData', join(fixture, 'profile'));
    if (isMac) app.setActivationPolicy('accessory');
  }
  app.setName(NAME);
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }

  const web = join(__dirname, 'web');
  // Windows takes the picture of the size it needs from the .ico; from the .png it shrinks 1024 px and blurs the letters.
  const icon = join(__dirname, process.platform === 'win32' ? 'assets/icon.ico' : 'assets/icon.png');
  const api = testing ? loopbackApi(process.env.CALMIND_SMOKE_API) : null;
  let window = null, own = null, updates = null, updatesOffReason = 'Updates are not available.', installing = false;
  const opened = [];
  // Every page the app sends out opens in the system browser; tests only note it.
  const openExternal = url => {
    if (!testing) return shell.openExternal(url);
    opened.push(url);
    return writeFile(join(fixture, 'opened.json'), JSON.stringify(opened));
  };

  function showWindow() {
    if (window) { if (window.isMinimized()) window.restore(); if (!testing) window.focus(); return; }
    window = new BrowserWindow({
      title: NAME, width: 1280, height: 820, minWidth: 420, minHeight: 480, icon, show: false,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#111111' : '#ffffff',
      webPreferences: { ...preferences, session: own, preload: calmind.preload },
    });
    const contents = window.webContents;
    lockWindow(contents, { openExternal }); // openExternal itself only takes a note while testing
    contents.on('render-process-gone', () => {
      if (testing || !window || window.isDestroyed()) return;
      void dialog.showMessageBox(window, { type: 'error', message: 'CalMind stopped responding', detail: 'Reload to continue. Anything already synced is safe.', buttons: ['Reload'] })
        .then(() => { if (window && !window.isDestroyed()) contents.reload(); });
    });
    window.once('ready-to-show', () => { if (!testing) window.show(); });
    window.on('closed', () => {
      window = null;
      if (installing && updates) {
        setImmediate(() => {
          platform.keepNoSandbox(process.platform);
          try { updates.quitAndInstall(!testing); } catch (error) { logUpdate('error', `install failed: ${error?.message ?? error}`); app.quit(); }
        });
      }
    });
    if (!existsSync(join(web, 'index.html'))) {
      if (testing) { console.error('CalMind: its bundled app is missing'); app.exit(1); return; }
      void dialog.showMessageBox({ type: 'error', message: 'This copy of CalMind is incomplete', detail: 'Its bundled app is missing. Install CalMind again.', buttons: ['Quit'] })
        .then(() => app.quit());
      return;
    }
    void contents.loadURL(calmind.startUrl).catch(error => console.error(`CalMind: the page did not load: ${error?.message ?? error}`));
  }

  const logUpdate = (level, text) => {
    void appendFile(join(app.getPath('userData'), 'update.log'), `${new Date().toISOString()} ${level} ${text}\n`).catch(() => {});
  };

  function startUpdates() {
    const bundle = isMac ? join(app.getPath('exe'), '../../..') : '';
    const signature = isMac && app.isPackaged ? updater.readSignature(bundle) : null;
    const kind = platform.updaterKind(process.platform, { exists: existsSync });
    const eligible = updater.updateEligibility({
      platform: process.platform, arch: process.arch, universalMac: true, packaged: app.isPackaged, testing, feedOverride: false, name: NAME,
      hasFeedFile: app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml')), bundle, signature, kind,
    });
    if (!eligible.ok) { updatesOffReason = eligible.why; return; }
    try {
      updater.checkFeedFile(readFileSync(join(process.resourcesPath, 'app-update.yml'), 'utf8'), FEED);
      const autoUpdater = updater.platformUpdater(kind, require('electron-updater'), {
        name: NAME,
        mac: {
          verify: (zip, options) => updater.verifyUpdateZip(zip, { ...options, app: IDENTITY }),
          getRunning: () => ({ version: app.getVersion(), team: signature?.team }),
          notarized: 'required',
        },
      });
      updates = updater.createUpdater({
        autoUpdater, version: app.getVersion(), log: logUpdate, dialog, name: NAME, getWindow: () => window,
        install: () => { installing = true; if (window) window.close(); else app.quit(); },
      });
      updates.start();
    } catch (error) {
      updatesOffReason = 'The updater could not start.';
      logUpdate('error', `the updater did not start: ${error?.message ?? error}`);
    }
  }

  async function checkForUpdates() {
    if (updates) return updates.check({ manual: true });
    return dialog.showMessageBox(window && !window.isDestroyed() ? window : undefined, {
      type: 'info', message: 'Updates are off for this copy', detail: updatesOffReason, buttons: ['OK'], noLink: true,
    });
  }

  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.on('window-all-closed', () => { if (!isMac || testing || installing) app.quit(); });
  app.on('web-contents-created', (_event, contents) => {
    // Only the CalMind window exists; anything else (a devtools window aside) is refused a popup.
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });

  void app.whenReady().then(async () => {
    if (testing) session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^https?:/.test(details.url) }));
    own = session.fromPartition(PARTITION);
    configurePermissions(own);
    const forward = api ? async request => {
      const url = new URL(request.url);
      const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer();
      return fetch(api + url.pathname + url.search, { method: request.method, headers: request.headers, body, redirect: 'manual' });
    } : null;
    calmind.installPage(own, web, { offline: testing, forward });
    const signin = calmind.installSignin(ipcMain, {
      view: key => (key === 'calmind' && window && !window.isDestroyed() ? window.webContents : null),
      openExternal,
      focus: () => { if (window && !window.isDestroyed() && !testing) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } },
    });
    app.on('will-quit', () => { signin.dispose(); updates?.dispose(); });

    const updateMenuItem = { label: 'Check for Updates…', click: () => { void checkForUpdates(); } };
    const reloadItem = { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => window?.webContents.reload() };
    const menu = Menu.buildFromTemplate(platform.menuTemplate(process.platform, { appName: NAME, updateMenuItem, reloadItem, licenseItems: licenseItems() }));
    Menu.setApplicationMenu(menu);
    if (testing) {
      await writeFile(join(fixture, 'menu.json'), JSON.stringify(menu.items.map(item => [item.label, (item.submenu?.items ?? []).map(entry => entry.label)])));
    }
    startUpdates();
    showWindow();
    if (isMac) {
      const stopDockIcon = startDockIcon({
        app, powerMonitor,
        render: async label => {
          const image = await renderDockIcon(label, { nativeImage, WebContentsView });
          if (testing) await writeFile(join(fixture, 'dock.png'), image.toPNG());
          return image;
        },
      });
      app.once('will-quit', stopDockIcon);
    }
  }).catch(error => { console.error(error); app.exit(1); });
}

start();
