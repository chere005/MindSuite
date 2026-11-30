'use strict';

// The MealMind view's preload (sandboxed): one capability, the recipe import's in-app browser reader
// (pagereader.cjs), as window.mindsuiteDesktop.readPage, and cancelRead to end it when the recipe editor closes. Not
// window.__TAURI__: MealMind reads that as "the standalone Tauri shell" and would sign in through commands MindSuite
// does not have. Only plain values cross.

const { contextBridge, ipcRenderer } = require('electron');

function readPage(url, scripts) {
  const s = scripts && typeof scripts === 'object' ? scripts : {};
  const text = v => (typeof v === 'string' ? v : '');
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  return ipcRenderer.invoke('mealmind:read-page', {
    url: text(url), stateJs: text(s.stateJs), snapshotJs: text(s.snapshotJs), timeoutMs: num(s.timeoutMs), settleMs: num(s.settleMs),
  });
}

function cancelRead() {
  return ipcRenderer.invoke('mealmind:cancel-read').then(() => undefined, () => undefined);
}

contextBridge.exposeInMainWorld('mindsuiteDesktop', Object.freeze({ readPage, cancelRead }));
