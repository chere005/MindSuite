'use strict';

const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, powerSaveBlocker, session, shell, WebContentsView } = require('electron');
const { appendFile } = require('node:fs/promises');
const { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { homedir } = require('node:os');
const { origin, localApps, CALMIND_PARTITION, MEALMIND, installLocalApp } = require('./local-apps.cjs');
const { GET_URL, createCalMind, location, signedAsCalMind } = require('./calmind-host.cjs');
const { CHANNEL: SIGNIN_CHANNEL, installAppSignin } = require('./appsignin.cjs');
const { installAcctMind } = require('./acctmind.cjs');
const { createPageReader, installPageReader } = require('./pagereader.cjs');
const { configurePermissions, external, lockWebContents, preferences, refuseAppleSignIn } = require('./web-contents.cjs');
const {
  NATIVE_APP_PARTITIONS, NATIVE_PANE_PATHS, createNativeSignin, moveNativeCredential, moveTaskMindPaneCredential, nativeCookie,
  purgeLegacyCookies, redeemNativeCode, signOutNative,
} = require('./native-signin.cjs');
const { createSuiteSignin, redeemAtApi, revokeAtApi } = require('./suite-signin.cjs');
const { apps, restore, select, toggle, paneBounds, ratioFor } = require('./workspace.cjs');
const picker = require('./picker.js');
const updater = require('./updater.cjs');
const closingWords = require('./closing.cjs');
const platform = require('./platform.cjs');
const { createSisterUpdates, netFetch, programsFolder, system } = require('./sister-updates.cjs');

function licenseItems() {
  const appDir = app.isPackaged ? process.resourcesPath : __dirname;
  // Electron Builder retains the framework notices in Resources on macOS and beside the executable elsewhere.
  const electronDir = !app.isPackaged ? join(__dirname, 'node_modules', 'electron', 'dist')
    : process.platform === 'darwin' ? process.resourcesPath : join(process.execPath, '..');
  const hostedDir = app.isPackaged ? join(appDir, 'mindsuite-local') : join(appDir, 'runtime');
  return [
    ['Software Licenses', join(appDir, 'THIRD-PARTY-NOTICES.txt')],
    ['Electron License', join(electronDir, app.isPackaged ? 'LICENSE.electron.txt' : 'LICENSE')],
    ['Chromium Licenses', join(electronDir, 'LICENSES.chromium.html')],
    ['Installer Licenses', join(electronDir, 'Installer Licenses', 'README.txt')],
  ].filter(([, file]) => existsSync(file)).map(([label, file]) => ({ label, click: async () => {
    const error = await shell.openPath(file);
    if (error) dialog.showErrorBox(label, error);
  } }));
}

// The one fixed feed (package.json build.publish writes it into the app as Resources/app-update.yml).
const FEED = 'https://github.com/chere005/MindSuite/releases/download/MindSuiteDesktop-updates';

// Is something typed and unsaved in the page? (An empty or untouched field is not.)
const TYPING = `[...document.querySelectorAll('input, textarea, [contenteditable="true"]')].some(field =>
  !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'hidden'].includes(field.type) && String(field.value ?? field.textContent ?? '').trim() !== '')`;

start();

/** A test's loopback address (http on 127.0.0.1, localhost or [::1]), else null. */
function loopbackOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ? url.origin : null;
  } catch { return null; }
}

function start() {
  const isMac = process.platform === 'darwin';
  const fixture = process.env.MINDSUITE_SMOKE_ROOT;
  const testing = Boolean(fixture);
  if (testing) {
    // An uncaught error ends the test with its message. Electron's own answer is an error box, with a ding, that waits for a click.
    process.on('uncaughtException', error => { console.error(error); app.exit(1); });
    for (const name of ['profile', 'documents']) mkdirSync(join(fixture, name), { recursive: true });
    app.setPath('userData', join(fixture, 'profile'));
    app.setPath('documents', join(fixture, 'documents'));
    if (isMac) app.setActivationPolicy('accessory');
  }
  app.setName('MindSuite');
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }

  const runtime = app.isPackaged ? join(process.resourcesPath, 'mindsuite-local') : join(__dirname, 'runtime');
  // CalMind's pane is the installed CalMind app itself (calmind-host.cjs). MindSuite holds no copy: without the app, that pane
  // says how to get it. A test may name a CalMind of its own (MINDSUITE_SMOKE_CALMIND, an app.asar or a staged folder).
  const calmindFixture = testing ? process.env.MINDSUITE_SMOKE_CALMIND : undefined;
  const calmindPlace = calmindFixture === undefined ? location() : { app: calmindFixture, archive: calmindFixture };
  const calmind = createCalMind({
    place: calmindPlace ?? { app: '', archive: '' }, scratch: join(app.getPath('userData'), 'calmind-app'),
    trusted: () => !isMac || calmindFixture !== undefined || signedAsCalMind(calmindPlace.app, join(process.resourcesPath, '../..')),
    ...(calmindFixture !== undefined && { minimum: '0.0.0' }),
  });
  let useCalMind = () => {};
  // Windows takes the picture of the size it needs from the .ico; from the .png it shrinks 1024 px and blurs the letters.
  const icon = join(__dirname, process.platform === 'win32' ? 'assets/icon.ico' : 'assets/icon.png');
  const stateFile = join(app.getPath('userData'), 'workspace.json');
  let initial;
  try { initial = JSON.parse(readFileSync(stateFile, 'utf8')); } catch { /* a new workspace */ }
  let state = restore(initial);
  let window, suiteMenu, closing = false, cleanClose = false, quitting = false;
  let updates = null, updatesOffReason = 'Updates are not available.', installing = false;
  let saveTimer, queuedLayout, editingPicker = false;
  const views = new Map(), pending = new Map(), errors = new Map(), localSessions = new Map(), nativeSessions = new Map(), nativeSignins = new Map();
  // Tests answer the question before closing (0 keeps everything open).
  const closeAnswers = testing ? (process.env.MINDSUITE_CLOSE_ANSWERS || '').split(',').filter(Boolean) : [];
  let suiteSignin = null, following = false, updatingOthers = false;
  // PlanMind and TaskMind sign in through the system browser and keep only their app credential (native-signin.cjs), each in a
  // session of its own (NATIVE_APP_PARTITIONS). Their panes open the paths in NATIVE_PANE_PATHS.
  const NATIVE_APPS = { planmind: { app: 'planmind', name: 'PlanMind' }, taskmind: { app: 'taskmind', name: 'TaskMind' } };
  const paneFor = key => NATIVE_PANE_PATHS[key] ?? appFor(key).path;
  // Every sign-in page opens in the system browser; tests open nothing.
  const openBrowser = url => (testing ? Promise.resolve() : shell.openExternal(url));
  const bringBack = key => {
    if (!window || window.isDestroyed()) return;
    showWindow();
    if (isOpen(key)) selectApp(key);
  };

  const splitMenuItem = { label: 'Split View', accelerator: platform.splitAccelerator(process.platform), click: () => update(toggle(state)) };
  const updateMenuItem = { label: 'Check for Updates…', click: () => { void checkForUpdates(); } };
  const appFor = key => apps.find(entry => entry.key === key);
  const isOpen = key => key === state.left || key === state.right;
  const shortMessage = error => typeof error?.message === 'string' ? error.message.split('\n')[0].slice(0, 260) : 'Could not open the app.';
  const snapshot = () => ({
    ...state, apps,
    errors: Object.fromEntries(errors),
    offers: { ...(errors.has('calmind') && !calmind.state().ok && { calmind: calmind.state().offer }) },
    ready: [...views.keys()].filter(key => !pending.has(key) && !errors.has(key)),
    ...(testing && {
      bounds: Object.fromEntries([...views].map(([key, view]) => [key, view.getBounds()])),
      menu: Menu.getApplicationMenu()?.items.map(item => [item.label, (item.submenu?.items ?? []).map(entry => entry.label)]),
    }),
  });

  function publishMenu() {
    if (suiteMenu && Menu.getApplicationMenu() !== suiteMenu) Menu.setApplicationMenu(suiteMenu);
  }

  function layoutPanes() {
    clearImmediate(queuedLayout);
    queuedLayout = undefined;
    if (!window || window.isDestroyed()) return;
    // The panes fill the content view as it is laid out now. On Windows and Linux the menu bar comes and goes (full
    // screen hides it) without a resize, so getContentSize() can be a menu bar's height (26 px) out.
    const { width, height } = window.contentView.getBounds();
    const bounds = paneBounds(width, height, state.split, state.ratio);
    for (const [key, view] of views) {
      if (!isOpen(key)) continue;
      const current = view.getBounds();
      const next = bounds[key === state.right ? 1 : 0];
      if (current.x !== next.x || current.y !== next.y || current.width !== next.width || current.height !== next.height) {
        view.setBounds(next);
      }
    }
  }

  function queueLayout() {
    queuedLayout ??= setImmediate(layoutPanes);
  }

  function publish() {
    if (!window || window.isDestroyed()) return;
    const shown = key => isOpen(key) && !errors.has(key) && !editingPicker;
    let hiddenFocus = false;
    for (const [key, view] of views) {
      const visible = shown(key);
      if (view.getVisible() !== visible) view.setVisible(visible);
      if (!visible && !view.webContents.isDestroyed() && view.webContents.isFocused()) hiddenFocus = true;
    }
    // A pane hidden while it has the keyboard keeps it, and then no key reaches anything (Alt+1-5, Ctrl+W, Ctrl+R): hand
    // it to the app now shown in its place, or to the shell.
    if (hiddenFocus) {
      const active = shown(state.active) ? views.get(state.active)?.webContents : null;
      (active && !active.isDestroyed() ? active : window.webContents).focus();
    }
    layoutPanes();
    publishMenu();
    if (!window.webContents.isDestroyed()) window.webContents.send('suite:state', snapshot());
  }

  function saveState() {
    clearTimeout(saveTimer);
    try {
      const temp = stateFile + '.tmp';
      writeFileSync(temp, JSON.stringify(state), { mode: 0o600 });
      renameSync(temp, stateFile);
    } catch { /* the open views still work */ }
  }

  function update(next) {
    if (closing || !window || window.isDestroyed()) return snapshot();
    state = next;
    saveState();
    void ensureView(state.left);
    if (state.right) void ensureView(state.right);
    publish();
    return snapshot();
  }

  function selectApp(key, side) { return update(select(state, key, side)); }

  function resizeSplit(ratio) {
    if (closing || !state.split) return;
    const next = ratioFor(ratio);
    if (next === state.ratio) return;
    state = { ...state, ratio: next };
    publish();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveState, 150);
  }

  function keyboard(contents) {
    contents.on('before-input-event', (event, input) => {
      const match = /^Digit([1-5])$/.exec(input.code || '');
      if (input.type === 'keyDown' && input.alt && !input.control && !input.meta && !input.shift && match) {
        const key = picker.visible(state.picker)[Number(match[1]) - 1];
        if (!key) return;
        event.preventDefault();
        selectApp(key, 'left');
      }
    });
  }

  function attach(key, view) {
    const contents = view.webContents;
    view.setVisible(false);
    window.contentView.addChildView(view);
    views.set(key, view);
    keyboard(contents);
    contents.on('focus', () => {
      if (isOpen(key) && state.active !== key) selectApp(key);
    });
    contents.on('render-process-gone', () => {
      errors.set(key, 'The app stopped responding. Reopen the saved view.');
      publish();
    });
  }

  async function createView(key) {
    const local = localSessions.get(key) ?? null, own = local ?? nativeSessions.get(key) ?? session.defaultSession;
    if (key === 'calmind') {
      if (calmind.follow()) useCalMind();
      if (!calmind.state().ok) throw new Error(calmind.state().why);
    }
    if (localApps[key] && !existsSync(join(runtime, key, 'index.html'))) {
      throw new Error(`The bundled ${appFor(key).label} export is missing.`);
    }
    const view = new WebContentsView({ webPreferences: {
      ...preferences, session: own,
      ...(key === 'acctmind' && { preload: join(__dirname, 'acctmind-preload.cjs') }),
      ...(key === 'calmind' && { preload: calmind.state().shell.preload }),
      ...(key === 'mealmind' && { preload: join(__dirname, 'mealmind-preload.cjs') }),
    } });
    const contents = view.webContents;
    let native = null;
    if (NATIVE_APPS[key]) {
      const path = paneFor(key);
      native = createNativeSignin({
        ...NATIVE_APPS[key], start: origin + path, cookies: own.cookies,
        contents: () => (views.get(key) === view ? contents : null), openExternal: openBrowser, focus: () => bringBack(key),
        broker: suiteSignin,
      });
      nativeSignins.get(key)?.dispose();
      nativeSignins.set(key, native);
    }
    lockWebContents(contents, { testing, judge: native ? (url, details) => native.judge(url, details) : null });
    attach(key, view);
    try {
      // A signed-out PlanMind or TaskMind pane: the gate's 303 is refused and the pane shown the status page instead,
      // which aborts this first load; native.open() keeps the pane for that.
      if (native) await native.open(url => contents.loadURL(url));
      else await contents.loadURL(origin + paneFor(key));
    } catch (error) {
      if (!contents.isDestroyed()) contents.close();
      window.contentView.removeChildView(view);
      views.delete(key);
      throw error;
    }
  }

  function ensureView(key) {
    if (views.has(key) || errors.has(key) || pending.has(key)) return;
    pending.set(key, createView(key).catch(error => {
      console.error(`MindSuite: ${key} did not open:`, error);
      errors.set(key, shortMessage(error));
    }).finally(() => { pending.delete(key); publish(); }));
  }

  function retry(key) {
    if (!isOpen(key) || !errors.has(key)) return snapshot();
    const view = views.get(key);
    if (view) view.webContents.reload();
    errors.delete(key);
    return update(state);
  }

  /**
   * The installed CalMind changed (it updated itself, or was just installed): show that one. The open page is replaced only
   * while nothing is typed in it; else at the next look.
   */
  async function followCalMind() {
    // Not while CalMind is being updated: a copy of CalMind's archive then could be of a half-written one.
    if (closing || following || updatingOthers || pending.has('calmind')) return;
    following = true;
    try {
      const view = views.get('calmind');
      if (view && !view.webContents.isDestroyed()) {
        const typing = await view.webContents.executeJavaScript(TYPING).catch(() => false);
        if (typing || closing) return;
      }
      if (!calmind.follow() || !calmind.state().ok) return;
      useCalMind();
      if (view) {
        views.delete('calmind');
        window?.contentView.removeChildView(view);
        if (!view.webContents.isDestroyed()) view.webContents.close();
      }
      errors.delete('calmind');
      update(state);
    } finally { following = false; }
  }

  /** The button beside an app that cannot open: get CalMind, or open it so that it updates itself. */
  async function offer(key) {
    if (key !== 'calmind' || calmind.state().ok || testing) return;
    if (calmind.state().offer === 'open') await shell.openPath(calmindPlace.app); else await openBrowser(GET_URL);
  }

  const writeDown = () => closingWords.writeDown([...views.values()].map(view => view.webContents));

  /** Unsaved words in any open app: the person is asked before anything closes (closing.cjs). */
  async function mayClose() {
    const held = await closingWords.unsaved([...views].map(([key, view]) => [key, view.webContents]));
    if (!held.length) return true;
    const options = closingWords.question(held.map(key => appFor(key).label), { updating: installing });
    if (testing) {
      console.error(`asked before closing: ${options.message}`);
      return Number(closeAnswers.shift() ?? closingWords.CLOSE) === closingWords.CLOSE;
    }
    return (await dialog.showMessageBox(window, options)).response === closingWords.CLOSE;
  }

  async function finishClose() {
    if (closing) return;
    closing = true;
    try {
      await Promise.allSettled(pending.values());
      if (!(await mayClose())) {
        quitting = false;
        installing = false;
        closing = false;
        update(state);
        return;
      }
      saveState();
      // What the pages wrote down in their own storage (PlanMind's unsent words) is on the disk before they go.
      writeDown();
      for (const view of views.values()) {
        window.contentView.removeChildView(view);
        if (!view.webContents.isDestroyed()) view.webContents.close();
      }
      views.clear();
      cleanClose = true;
      window.close();
    } catch (error) {
      quitting = false;
      installing = false;
      closing = false;
      if (testing) { console.error(error); app.exit(1); return; }
      update(state);
      await dialog.showMessageBox(window, {
        type: 'error', title: 'Writing has not been saved', message: 'MindSuite is staying open to protect your writing.',
        detail: shortMessage(error), buttons: ['Keep Writing'],
      });
    }
  }

  const logUpdate = (level, text) => {
    void appendFile(join(app.getPath('userData'), 'update.log'), `${new Date().toISOString()} ${level} ${text}\n`).catch(() => {});
  };

  /** The suite's own apps that are installed, today CalMind, updated before MindSuite itself (sister-updates.cjs). */
  function sisterUpdates(team) {
    const programs = programsFolder();
    return programs && createSisterUpdates({
      ...system, programs, team, fetch: netFetch(net), work: app.getPath('temp'), log: logUpdate,
      busy: on => {
        updatingOthers = on;
        if (window && !window.isDestroyed()) window.setProgressBar(on ? 2 : -1); // over 1: working, no amount to show
        if (!on) void followCalMind();
      },
    });
  }

  function startUpdates() {
    // Tests drive the real updater only against a loopback feed, and answer its prompts from MINDSUITE_UPDATE_ANSWERS
    // (comma separated button indexes). Without MINDSUITE_SMOKE_ROOT neither variable is read.
    const feed = testing ? updater.loopbackFeed(process.env.MINDSUITE_UPDATE_FEED) : null;
    const bundle = isMac ? join(app.getPath('exe'), '../../..') : '';
    const signature = isMac && app.isPackaged ? updater.readSignature(bundle) : null;
    const kind = platform.updaterKind(process.platform, { exists: existsSync });
    const eligible = updater.updateEligibility({
      platform: process.platform, arch: process.arch, universalMac: true, packaged: app.isPackaged, testing, feedOverride: Boolean(feed),
      hasFeedFile: app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml')), bundle, signature, kind,
    });
    if (!eligible.ok) { updatesOffReason = eligible.why; return; }
    try {
      if (!feed) {
        updater.checkFeedFile(readFileSync(join(process.resourcesPath, 'app-update.yml'), 'utf8'), FEED);
      }
      const autoUpdater = updater.platformUpdater(kind, require('electron-updater'), {
        options: feed ? { provider: 'generic', url: feed } : undefined,
        mac: {
          verify: updater.verifyUpdateZip,
          getRunning: () => ({ version: app.getVersion(), team: signature?.team }),
          notarized: feed && process.env.MINDSUITE_UPDATE_UNNOTARIZED === '1' ? 'skip' : 'required',
        },
      });
      if (feed) autoUpdater.forceDevUpdateConfig = true;
      const answers = feed ? (process.env.MINDSUITE_UPDATE_ANSWERS || '').split(',').filter(Boolean).map(Number) : null;
      updates = updater.createUpdater({
        autoUpdater, version: app.getVersion(), log: logUpdate, firstCheckMs: feed ? 1000 : undefined,
        before: testing ? null : sisterUpdates(signature?.team), // a test never looks for real apps
        dialog: answers ? { showMessageBox: async (...args) => {
          logUpdate('dialog', args.at(-1).message);
          return { response: answers.shift() ?? 0 };
        } } : dialog,
        getWindow: () => window,
        install: () => {
          installing = true;
          quitting = true;
          if (window) window.close(); else app.quit();
        },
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

  // MindSuite 0.5 opened MealMind as the live site in the default session; it is now local, in a session of its own. Its
  // sign-in (the site's cookies) moves with it once, so nobody is signed out by the update. A failure only means signing in.
  async function migrateSignIn() {
    const marker = join(app.getPath('userData'), 'local-sessions.json');
    if (testing || existsSync(marker)) return;
    try {
      const cookies = await session.defaultSession.cookies.get({ url: origin });
      for (const key of ['mealmind']) {
        const target = localSessions.get(key);
        for (const cookie of cookies) {
          const { name, value, path, secure, httpOnly, expirationDate, sameSite } = cookie;
          await target.cookies.set({ url: origin + (path || '/'), name, value, path, secure, httpOnly, expirationDate,
            sameSite, ...(cookie.hostOnly ? {} : { domain: cookie.domain }) }).catch(() => {});
        }
        await target.cookies.flushStore();
      }
    } catch { /* they sign in again */ }
    try { writeFileSync(marker, JSON.stringify({ migrated: ['mealmind'] }), { mode: 0o600 }); } catch { /* tried again next start */ }
  }

  // MindSuite 0.13 kept the PlanMind and TaskMind panes' credentials in the default session (TaskMind's at the interim
  // /taskmind/); each pane now has a session of its own. The credentials move once, to the path each is for now, so a pane
  // signed in before the update stays signed in. A failure is tried again next start; failing for good means one sign-in.
  async function migrateNativeSessions() {
    const marker = join(app.getPath('userData'), 'native-sessions.json');
    if (testing || existsSync(marker)) return;
    let done = true;
    for (const [key, own] of nativeSessions) {
      try { await moveNativeCredential({ from: session.defaultSession.cookies, to: own.cookies, origin, app: key }); } catch { done = false; }
    }
    if (!done) return;
    try { writeFileSync(marker, JSON.stringify({ migrated: [...nativeSessions.keys()] }), { mode: 0o600 }); } catch { /* tried again next start */ }
  }

  function showWindow() {
    if (window) { if (window.isMinimized()) window.restore(); window.focus(); return; }
    cleanClose = false;
    closing = false;
    editingPicker = false;
    window = new BrowserWindow({
      title: 'MindSuite', width: 1200, height: 820, minWidth: 600, minHeight: 440,
      icon, show: false, backgroundColor: nativeTheme.shouldUseDarkColors ? '#18181a' : '#eeeeeb',
      webPreferences: { ...preferences, preload: join(__dirname, 'shell-preload.cjs') },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    keyboard(window.webContents);
    window.on('resize', queueLayout);
    window.on('focus', () => { void followCalMind(); });
    // What the pages keep of unsaved words is on the disk within seconds, and before Windows ends the session (closing.cjs).
    const writing = setInterval(() => { if (window?.isFocused()) writeDown(); }, closingWords.FLUSH_MS);
    window.once('closed', () => clearInterval(writing));
    for (const event of ['blur', 'query-session-end', 'session-end']) window.on(event, writeDown);
    // The content view changes size without a resize when the menu bar shows or hides (entering and leaving full screen).
    window.contentView.on('bounds-changed', queueLayout);
    for (const event of ['enter-full-screen', 'leave-full-screen']) window.on(event, queueLayout);
    // Windows and Linux: the Window menu offers Maximize or Restore, whichever applies (macOS has neither item).
    const maximized = () => {
      const maxItem = suiteMenu?.getMenuItemById(platform.MAXIMIZE_ID), restoreItem = suiteMenu?.getMenuItemById(platform.RESTORE_ID);
      if (!maxItem || !restoreItem || !window || window.isDestroyed()) return;
      maxItem.enabled = !window.isMaximized();
      restoreItem.enabled = window.isMaximized();
    };
    for (const event of ['maximize', 'unmaximize', 'restore']) window.on(event, maximized);
    maximized();
    window.on('close', event => { if (!cleanClose) { event.preventDefault(); void finishClose(); } });
    window.on('closed', () => {
      clearImmediate(queuedLayout);
      queuedLayout = undefined;
      errors.clear();
      if (suiteMenu) Menu.setApplicationMenu(suiteMenu);
      window = null;
      if (installing && updates) {
        // The workspaces are flushed and closed; hand over to the platform's installer (Squirrel.Mac, NSIS, AppImage, dpkg).
        setImmediate(() => {
          platform.keepNoSandbox(process.platform);
          try { updates.quitAndInstall(!testing); } catch (error) { logUpdate('error', `install failed: ${error?.message ?? error}`); app.quit(); }
        });
      } else if (quitting || testing) setImmediate(() => app.quit());
    });
    window.once('ready-to-show', () => { if (!testing) window.show(); });
    void window.loadFile(join(__dirname, 'shell.html')).then(() => update(state));
  }

  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.on('window-all-closed', () => { if (!isMac) setImmediate(() => app.quit()); });
  app.on('will-quit', () => updates?.dispose());
  app.on('before-quit', event => {
    if (window && !cleanClose) { event.preventDefault(); quitting = true; window.close(); }
  });

  // Apple ID sign-in never renders in MindSuite (web-contents.cjs): every window refuses it, and all but the page reader's
  // hidden window (which hands nothing to the system) open it in the system browser instead.
  app.on('web-contents-created', (_event, contents) => {
    // The reader's in-memory session, with the reader's own options (whichever asks first creates it).
    const reader = contents.session === session.fromPartition('mindsuite-pagereader', { cache: false });
    refuseAppleSignIn(contents, { testing, ...(reader && { open: () => {} }) });
  });

  void app.whenReady().then(async () => {
    configurePermissions(session.defaultSession);
    if (testing) session.defaultSession.webRequest.onBeforeRequest((details, callback) =>
      callback({ cancel: /^https?:/.test(details.url) }));
    for (const [key, entry] of Object.entries(localApps)) {
      const local = session.fromPartition(entry.partition);
      configurePermissions(local);
      installLocalApp(local, entry, join(runtime, key), { offline: testing });
      localSessions.set(key, local);
    }
    // MealMind is the live site's own page, in the session its pane always had, so what it saved there stays. Its service
    // worker opens it without a network. A test gives it an export of its own (MINDSUITE_SMOKE_MEALMIND), offline.
    const mealmindSession = session.fromPartition(MEALMIND.partition);
    configurePermissions(mealmindSession);
    if (testing) installLocalApp(mealmindSession, MEALMIND, process.env.MINDSUITE_SMOKE_MEALMIND || join(fixture, 'mealmind'), { offline: true });
    localSessions.set('mealmind', mealmindSession);
    // CalMind: the session its pane always had, served by the installed CalMind app's own handler.
    const calmindSession = session.fromPartition(CALMIND_PARTITION);
    configurePermissions(calmindSession);
    localSessions.set('calmind', calmindSession);
    // PlanMind and TaskMind load the live site, each in its own session; tests reach no network from them either.
    for (const [key, partition] of Object.entries(NATIVE_APP_PARTITIONS)) {
      const own = session.fromPartition(partition);
      configurePermissions(own);
      if (testing) own.webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^https?:/.test(details.url) }));
      nativeSessions.set(key, own);
    }
    installAcctMind(ipcMain, {
      view: () => views.get('acctmind')?.webContents ?? null,
      home: testing ? fixture : homedir(), userData: app.getPath('userData'),
    });
    // MealMind's recipe import reads a link no plain fetch can in a hidden, private window (pagereader.cjs).
    installPageReader(ipcMain, {
      view: () => views.get('mealmind')?.webContents ?? null,
      reader: createPageReader({ BrowserWindow, session, powerSaveBlocker }),
    });
    await migrateSignIn();
    await migrateNativeSessions();
    // Older Desktop releases already moved TaskMind out of the default session. Re-scope that copy before opening its pane.
    if (!testing) await moveTaskMindPaneCredential(nativeSessions.get('taskmind').cookies, origin).catch(() => {});
    // CalMind and MealMind sign in through the system browser with a scoped bearer token (the CalMind app's shell/appsignin.cjs); the suite's
    // full-account cookie an older MindSuite let their panes hold is removed, so they ask for one sign-in. A failure only
    // leaves the cookie unused: those apps no longer read it in MindSuite.
    for (const key of ['calmind', 'mealmind']) await purgeLegacyCookies(localSessions.get(key).cookies, new URL(origin).hostname).catch(() => {});
    // One sign-in for every account app (suite-signin.cjs): a pane's Sign in, or Sign In to MindSuite…, is one browser trip
    // and one Continue for CalMind, MealMind, PlanMind and TaskMind; each still gets only its own credential.
    const nativeStore = key => nativeSessions.get(key).cookies;
    const nativePath = key => paneFor(key);
    const memoryFile = join(app.getPath('userData'), 'suite-signin.json');
    suiteSignin = createSuiteSignin({
      origin, openExternal: openBrowser, focus: () => bringBack(state.active),
      signedIn: async key => Boolean(await nativeCookie(nativeStore(key), origin, key, nativePath(key))),
      redeemNative: (key, code, verifier, redirect) => redeemNativeCode({ origin, app: key, startPath: nativePath(key), cookies: nativeStore(key), code, verifier, redirect }),
      redeemPage: (key, code, verifier, redirect) => redeemAtApi(origin, key, code, verifier, redirect),
      signOutNative: key => signOutNative({ origin, app: key, path: nativePath(key), cookies: nativeStore(key) }),
      revokePage: (key, token) => revokeAtApi(origin, key, token),
      onSignedIn: (key, { atGate }) => {
        if (NATIVE_APPS[key]) nativeSignins.get(key)?.show(true);
        else if (atGate) views.get(key)?.webContents.reload();
      },
      onSignedOut: key => { if (NATIVE_APPS[key]) nativeSignins.get(key)?.show(false); },
      memory: {
        load: () => JSON.parse(readFileSync(memoryFile, 'utf8')),
        save: value => { writeFileSync(memoryFile + '.tmp', JSON.stringify(value), { mode: 0o600 }); renameSync(memoryFile + '.tmp', memoryFile); },
      },
    });
    // A test may give the CalMind pane a loopback stand-in for the site's API (MINDSUITE_SMOKE_CALMIND_API), as the CalMind
    // app's own smoke does; anything else stays offline while testing.
    const calmindApi = testing ? loopbackOrigin(process.env.MINDSUITE_SMOKE_CALMIND_API) : null;
    const forward = calmindApi ? async request => {
      const url = new URL(request.url);
      const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer();
      return fetch(calmindApi + url.pathname + url.search, { method: request.method, headers: request.headers, body, redirect: 'manual' });
    } : null;
    // CalMind's and MealMind's sign-in commands (MealMind signs in to CalMind's API the same way), answered by the one
    // sign-in: the installed CalMind app's own (its shell/appsignin.cjs), or, without CalMind, MindSuite's for MealMind alone.
    let appSignin = null;
    useCalMind = () => {
      const found = calmind.state();
      const options = { view: key => views.get(key)?.webContents ?? null, openExternal: openBrowser, focus: bringBack, suite: suiteSignin };
      if (appSignin) { appSignin.dispose(); ipcMain.removeHandler(SIGNIN_CHANNEL); }
      if (found.ok) {
        if (calmindSession.protocol.isProtocolHandled('https')) calmindSession.protocol.unhandle('https');
        found.shell.installPage(calmindSession, found.web, { offline: testing, forward });
        appSignin = found.shell.installSignin(ipcMain, { apps: { calmind: 'CalMind', mealmind: 'MealMind' }, ...options });
      } else appSignin = installAppSignin(ipcMain, { apps: { mealmind: 'MealMind' }, origin, ...options });
    };
    useCalMind();
    app.on('will-quit', () => { appSignin.dispose(); suiteSignin.dispose(); for (const native of nativeSignins.values()) native.dispose(); });

    const actions = {
      state: snapshot, select: selectApp, split: () => update(toggle(state)), resize: resizeSplit, retry, offer,
      picker: config => update({ ...state, picker: picker.normalize(apps.map(app => app.key), config) }),
      editing: editing => { editingPicker = editing === true; publish(); },
      external: () => { if (!testing) external(origin + paneFor(state.active)); },
    };
    for (const [verb, action] of Object.entries(actions)) {
      ipcMain.handle('suite:' + verb, (event, ...args) => {
        if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
          throw new Error('This action is unavailable.');
        }
        return action(...args);
      });
    }

    const reloadItem = { label: 'Reload App', accelerator: 'CmdOrCtrl+R', click: () => {
      views.get(state.active)?.webContents.reload();
    } };
    const accountItems = [
      { label: 'Sign In to MindSuite…', click: () => { void suiteSignin.request(null).catch(() => {}); } },
      { label: 'Sign Out of MindSuite', click: () => { void suiteSignin.signOutAll().catch(() => {}); } },
    ];
    suiteMenu = Menu.buildFromTemplate(platform.menuTemplate(process.platform, { appName: app.name, splitMenuItem, updateMenuItem, reloadItem, accountItems, licenseItems: licenseItems() }));
    Menu.setApplicationMenu(suiteMenu);
    startUpdates();
    showWindow();
  }).catch(error => { console.error(error); app.exit(1); });
}
