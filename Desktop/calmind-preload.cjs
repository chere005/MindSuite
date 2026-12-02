'use strict';

// The CalMind view's preload (sandboxed): app sign-in through the system browser (appsignin.cjs), as the four commands
// CalMind's desktop-shell flow calls on window.__TAURI__.core.invoke (CalMind/apps/app/src/appsignin-browser.ts). With it
// present CalMind never uses the suite cookie in the pane, hides its in-pane passkey buttons and keeps a scoped bearer
// session. MindSuite's one sign-in adds signin_suite_take and signin_signout_wait (suite-signin.cjs). Only plain values cross; a failed command rejects with an Error whose message is the main process's short word
// ('timeout' when the browser never came back).
// MealMind's preload (mealmind-preload.cjs) carries the same lines: a sandboxed preload can require nothing of its own.

const { contextBridge, ipcRenderer } = require('electron');

const COMMANDS = new Set(['signin_listen', 'open_in_browser', 'signin_wait', 'signin_cancel', 'signin_suite_take', 'signin_signout_wait']);

async function invoke(cmd, args) {
  if (!COMMANDS.has(cmd)) throw new Error('unavailable');
  const a = args && typeof args === 'object' ? args : {};
  const plain = {};
  if (typeof a.state === 'string') plain.state = a.state;
  if (typeof a.url === 'string') plain.url = a.url;
  const r = await ipcRenderer.invoke('appsignin:invoke', cmd, plain);
  if (r && r.ok === true) return r.value;
  throw new Error(r && typeof r.error === 'string' ? r.error : 'the sign-in stopped');
}

contextBridge.exposeInMainWorld('__TAURI__', Object.freeze({ core: Object.freeze({ invoke }) }));
