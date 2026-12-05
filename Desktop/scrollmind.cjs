'use strict';

const { app, clipboard, dialog, ipcMain, screen, session, shell, WebContentsView } = require('electron');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { acquireLease, releaseLease } = require('./scroll-lease.cjs');
const { inputMonitoringSettings, scrollPenHelper } = require('./platform.cjs');

const changesWriting = new Set(['notebook:save', 'scroll:save-changes', 'scroll:open',
  'workspace:switch', 'workspace:new', 'workspace:rename', 'workspace:delete',
  'workspace:close', 'workspace:select']);

function windowIcon(root) {
  const file = join(root, 'build/icon.png');
  return require('node:fs').existsSync(file) ? file : undefined;
}

async function openScrollMind(window, root, dataDirectory, { testing = false } = {}) {
  const lease = await acquireLease(app, join(dataDirectory, 'App'));
  if (!lease) throw new Error('ScrollMind’s workspace is unavailable. If its standalone window is open, close it and retry here.');
  const channels = [];
  let store, view, pen, copy, sync, copyTimer, closeReply, clipboardFixture = '';
  const syncHolds = new Map();
  let syncListener = null, syncHoldSeq = 0, stoppingSync;
  const main = file => require(join(root, 'src/main', file));
  const hasLease = () => lease.exitCode === null && lease.signalCode === null;
  function getStore() {
    if (!hasLease()) throw new Error('The ScrollMind workspace is unavailable (its lease ended).');
    return store;
  }
  const answerHolds = () => { for (const [id, resolve] of syncHolds) { syncHolds.delete(id); resolve(false); } };
  function stopSync() {
    answerHolds();
    return stoppingSync ??= sync?.dispose().catch(() => {});
  }
  let releasing = false;
  lease.once('exit', (code, signal) => {
    if (releasing) return;
    console.error(`MindSuite: the ScrollMind lease ended on its own (${signal || code})`);
    // Another app may now open the workspace. Stop scheduling sync or copies from this window.
    clearTimeout(copyTimer);
    copy?.dispose();
    void stopSync();
  });
  async function release() {
    if (!hasLease()) return;
    releasing = true;
    await releaseLease(lease);
  }

  try {
    const { validateSnapshot } = await import(pathToFileURL(join(root, 'src/core/model.mjs')).href);
    if (!hasLease()) throw new Error('The ScrollMind workspace lease ended before it could open.');
    const { createDocumentWorkspaces } = main('documents.cjs');
    const { createDocumentIO } = main('document-io.cjs');
    const { createICloudCopy, iCloudDriveRoot } = main('icloud-copy.cjs');
    const cloud = testing ? null : iCloudDriveRoot(app.getPath('home'));
    copy = createICloudCopy({
      dataDirectory, iCloudRoot: cloud, target: cloud && join(cloud, 'ScrollMind'),
      prefsFile: join(dataDirectory, 'App/icloud-copy.json'),
      stateFile: join(dataDirectory, 'App/icloud-copy-state.json'),
    });
    store = createDocumentWorkspaces(dataDirectory, { validate: validateSnapshot });
    const documents = createDocumentIO({ getStore, getWindow: () => window, dataDirectory, testing });
    const localSession = session.fromPartition('mindsuite-scroll');
    localSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    localSession.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: !/^(file:|data:|blob:|devtools:)/.test(details.url) });
    });
    view = new WebContentsView({ webPreferences: {
      session: localSession, preload: join(root, 'src/main/preload.cjs'),
      sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false,
    } });
    const contents = view.webContents;
    // Two-way iCloud sync (ScrollMind 2.4+): the same service the standalone app runs. The view holds the document on screen
    // while sync replaces or removes it, so nothing is changed behind it.
    // Scoped to this page (contents.ipc), so they go away with it and never touch another host's listeners.
    contents.ipc.on('sync:listening', event => { if (event.senderFrame === contents.mainFrame) syncListener = contents; });
    contents.ipc.on('sync:held', (event, value) => {
      const waiting = syncHolds.get(value?.id);
      if (!waiting || syncListener !== contents || event.senderFrame !== contents.mainFrame) return;
      syncHolds.delete(value.id);
      waiting(value.ok === true);
    });
    async function holdShown(key) {
      if (!hasLease() || stoppingSync) throw Object.assign(new Error('The ScrollMind workspace is unavailable.'), { code: 'LOCAL_CHANGED' });
      if (contents.isDestroyed() || contents.isCrashed() || syncListener !== contents || contents.isLoading()) return async () => {};
      const id = ++syncHoldSeq;
      const ok = await new Promise(resolve => {
        syncHolds.set(id, resolve);
        setTimeout(() => { if (syncHolds.delete(id)) resolve(false); }, 15000).unref?.();
        contents.send('sync:hold', { id, key });
      });
      if (!ok) throw Object.assign(new Error('This document is open and being written in; iCloud brings the other version in when writing pauses.'), { code: 'LOCAL_CHANGED' });
      return async update => { if (!contents.isDestroyed()) contents.send('sync:release', { id, ...(update || {}) }); };
    }
    let createSyncService = null, CLOUD = null;
    try { ({ createSyncService } = main('icloud-sync-service.cjs')); ({ CLOUD } = main('icloud-web.cjs')); } catch { createSyncService = null; }
    if (createSyncService && CLOUD && !testing) {
      sync = createSyncService({
        dataDirectory, getStore,
        config: CLOUD, icon: windowIcon(root),
        log: line => console.log(`ScrollMind ${line}`), holdShown,
        openReader: () => { void shell.openExternal('https://seancheren.com/MindSuite/#scrollmind').catch(() => {}); },
        onChanged: what => {
          if (!hasLease()) return;
          copy.changed();
          if (!contents.isDestroyed()) contents.send('sync:changed', what);
        },
      });
    }
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault());
    contents.on('will-attach-webview', event => event.preventDefault());

    function handle(channel, callback, { allowWithoutLease = false } = {}) {
      ipcMain.handle(channel, (event, ...args) => {
        const why = event.sender !== contents ? 'another page asked'
          : event.senderFrame !== contents.mainFrame ? 'a subframe asked'
          : !allowWithoutLease && !hasLease() ? 'its lease ended' : null;
        if (why) throw new Error(`The ScrollMind workspace is unavailable (${why}).`);
        const result = callback(...args);
        if (changesWriting.has(channel)) Promise.resolve(result).then(() => {
          if (!hasLease()) return;
          copy.changed();
          sync?.changed();
        }, () => {});
        return result;
      });
      channels.push(channel);
    }

    handle('notebook:load', () => store.load());
    handle('notebook:save', document => store.save(document));
    handle('scroll:save-changes', changes => {
      if (changes.scrollId && changes.scrollId !== store.workspaceState().activeId) {
        throw new Error('The active scroll changed before saving.');
      }
      return store.saveChanges(changes);
    });
    handle('scroll:open', () => documents.openDocument());
    handle('scroll:export', (format, options) => documents.exportDocument(format, options));
    const workspaceCommands = {
      state: 'workspaceState', switch: 'switchWorkspace', new: 'newScroll', select: 'selectScroll',
      close: 'closeScroll', delete: 'deleteScroll', rename: 'renameScroll',
    };
    for (const [channel, method] of Object.entries(workspaceCommands)) {
      handle('workspace:' + channel, (...args) => store[method](...args));
    }
    handle('clipboard:read', () => testing ? clipboardFixture : clipboard.readText());
    handle('clipboard:write', text => {
      if (typeof text !== 'string' || Buffer.byteLength(text) > 32 * 1024 * 1024) {
        throw new Error('The selection is too large to copy.');
      }
      if (testing) clipboardFixture = text;
      else clipboard.writeText(text);
    });
    handle('window:toggle-fullscreen', () => window.setFullScreen(!window.isFullScreen()));
    handle('window:leave-fullscreen', () => window.setFullScreen(false));
    // The renderer still needs to tell us whether any edits remain after losing the lease.
    handle('app:quit', () => window.close(), { allowWithoutLease: true });
    handle('window:ready-to-close', result => closeReply?.(result?.error), { allowWithoutLease: true });
    handle('notebook:open-folder', async () => {
      const error = await shell.openPath(dataDirectory);
      if (error) throw new Error(error);
    });
    const { version } = require(join(root, 'version.json'));
    handle('app:info', () => ({ version, dataPath: store.filePath, testMode: testing, webSync: Boolean(sync), sync: Boolean(sync) }));
    handle('web:show', () => { if (!sync) throw new Error('iCloud sync needs ScrollMind 2.4 or later.'); sync.show(); });
    handle('display:list', () => {
      const current = screen.getDisplayMatching(window.getBounds());
      return screen.getAllDisplays().map(display => ({
        id: display.id, label: display.label || `Display ${display.id}`, selected: display.id === current.id,
      }));
    });
    handle('display:move', id => {
      const display = screen.getAllDisplays().find(candidate => candidate.id === Number(id));
      if (!display) throw new Error('That display is no longer connected.');
      window.setFullScreen(false);
      window.setBounds(display.workArea);
    });

    await contents.loadFile(join(root, 'src/renderer/index.html'));
    const { createNativePen, pagePoint, RELEASED } = main('native-pen.cjs');
    const penHelper = scrollPenHelper(process.platform, root);
    if (!testing && hasLease()) {
      copyTimer = setTimeout(() => { void copy.sync(); }, 20000);
      copyTimer.unref();
      void sync?.startup().catch(error => console.error(`ScrollMind iCloud sync: ${error?.message ?? error}`));
    }
    if (!testing && penHelper && hasLease()) {
      const { penAccessPrompt } = main('pen-access.cjs');
      let asked = false;
      pen = createNativePen({
        file: penHelper,
        onAccess(status) {
          const prompt = penAccessPrompt(status);
          if (!prompt || asked || window.isDestroyed()) return;
          asked = true;
          void dialog.showMessageBox(window, {
            type: 'info', message: prompt.message, detail: prompt.detail.replaceAll('ScrollMind', 'MindSuite'),
            buttons: prompt.buttons, defaultId: 0, cancelId: 1, noLink: true,
          }).then(async ({ response }) => {
            const settings = inputMonitoringSettings(process.platform);
            if (prompt.opensSettings && response === 0 && settings) {
              await pen?.requestAccess();
              await shell.openExternal(settings);
            }
          }).catch(() => {});
        },
        onState: state => {
          if (!hasLease() || !view.getVisible() || !window.isFocused() || contents.isDestroyed()) return;
          let point;
          if (Number.isFinite(state?.x) && Number.isFinite(state?.y)) {
            const display = screen.getAllDisplays().find(candidate => /wacom/i.test(candidate.label))
              || screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
            const content = window.getContentBounds(), bounds = view.getBounds();
            point = pagePoint(state, display, { x: content.x + bounds.x, y: content.y + bounds.y }, contents.getZoomFactor());
            const out = point.clientX < 0 || point.clientY < 0
              || point.clientX >= bounds.width / contents.getZoomFactor()
              || point.clientY >= bounds.height / contents.getZoomFactor();
            if (out) return contents.send('pen:native', RELEASED);
          }
          contents.send('pen:native', { ...state, ...point });
        },
      });
      pen.start();
      const releasePen = () => { if (!contents.isDestroyed()) contents.send('pen:native', RELEASED); };
      window.on('blur', releasePen);
      contents.on('blur', releasePen);
      contents.once('destroyed', () => window.removeListener('blur', releasePen));
    }

    async function finish() {
      if (!contents.isDestroyed() && !contents.isCrashed()) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            closeReply = null;
            reject(new Error(hasLease() ? 'ScrollMind is still saving. Try closing again.'
              : 'ScrollMind lost access to its workspace and did not confirm that all edits were saved.'));
          }, 10000);
          closeReply = error => {
            closeReply = null;
            clearTimeout(timer);
            if (error) reject(new Error(error));
            else resolve();
          };
          contents.send('app:before-close');
        });
      }
      await stopSync();
      // Both store operations can write to disk. A clean renderer can close without them after lease loss.
      if (hasLease()) await store.flush();
      if (hasLease()) await store.close();
      clearTimeout(copyTimer);
      if (hasLease()) await copy.flush().catch(() => {});
      copy.dispose();
      pen?.stop();
      for (const channel of channels) ipcMain.removeHandler(channel);
      const leaseLost = !hasLease();
      await release();
      return { leaseLost };
    }
    return { view, finish };
  } catch (error) {
    await stopSync();
    pen?.stop();
    clearTimeout(copyTimer);
    for (const channel of channels) ipcMain.removeHandler(channel);
    if (hasLease()) await store?.close().catch(() => {});
    if (hasLease()) await copy?.flush().catch(() => {});
    copy?.dispose();
    view?.webContents.close();
    await release();
    throw error;
  }
}

module.exports = { openScrollMind };
