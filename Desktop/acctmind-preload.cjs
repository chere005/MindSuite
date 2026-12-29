'use strict';

// The AcctMind view's preload (sandboxed): the bridge its bundle looks for, window.__TAURI__.core.invoke, with exactly
// the four commands its Tauri shell had (acctmind.cjs answers them), and the standalone app's ledger taken over once.

const { contextBridge, ipcRenderer } = require('electron');

const STORE_KEY = 'acctmind.store.v1';
const COMMANDS = new Set(['icloud_read', 'icloud_write', 'icloud_available', 'icloud_status']);

try {
  const ledger = ipcRenderer.sendSync('acctmind:handoff');
  if (typeof ledger === 'string') {
    if (window.localStorage.getItem(STORE_KEY) === null) window.localStorage.setItem(STORE_KEY, ledger);
    ipcRenderer.send('acctmind:handoff-done');
  }
} catch { /* the app opens with what it has */ }

function invoke(command, args) {
  if (!COMMANDS.has(command)) return Promise.reject(new Error(`${command} is not available`));
  if (command !== 'icloud_write') return ipcRenderer.invoke('acctmind:' + command);
  return ipcRenderer.invoke('acctmind:' + command, args?.value, args?.replace === true, args?.base);
}

contextBridge.exposeInMainWorld('__TAURI__', Object.freeze({ core: Object.freeze({ invoke }) }));
