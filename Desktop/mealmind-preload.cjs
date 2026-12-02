'use strict';

// The MealMind view's preload (sandboxed). Two capabilities:
//  - the recipe import's in-app browser reader (pagereader.cjs), as window.mindsuiteDesktop.readPage, and cancelRead to
//    end it when the recipe editor closes;
//  - app sign-in through the system browser (appsignin.cjs), as window.__TAURI__.core.invoke with exactly the four
//    commands MealMind's desktop-shell flow calls (MealMind/app/src/appsignin-browser.ts). MealMind reads __TAURI__ as
//    "a desktop shell": it then signs in with a scoped bearer token, never the suite cookie, and hides its in-pane passkey
//    buttons; plus signin_suite_take and signin_signout_wait for MindSuite's one sign-in (suite-signin.cjs). The same lines are in the CalMind app's shell/preload.cjs (a sandboxed preload can require nothing of its own).
// Only plain values cross.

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

contextBridge.exposeInMainWorld('mindsuiteDesktop', Object.freeze({ readPage, cancelRead }));
contextBridge.exposeInMainWorld('__TAURI__', Object.freeze({ core: Object.freeze({ invoke }) }));
