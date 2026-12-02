'use strict';

// The standalone CalMind window's lockdown: only CalMind's own pages render in it. The navigation table of the retired Tauri
// shell, kept to what a single-app window needs:
//  - https://seancheren.com/calmind/... loads in the window (the bundled export answers it; the API is fetched, never
//    navigated to);
//  - the suite's account pages (/account, /account/..., also under /test or /dev; repeated slashes count as one, as Apache
//    maps them) never render here: a page a person asked for (settings, passkeys) opens in the system browser, the web gate's
//    /account/?next= is only refused (signing in there would not sign the app in: it signs in through appsignin.cjs);
//  - anything else http(s) opens in the system browser; every other scheme, popup and <webview> is refused.
// Nothing opens while testing.

const { origin } = require('./local-app.cjs');

const preferences = Object.freeze({ sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true });

function httpsURL(value) {
  const url = URL.parse(value);
  return url && (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url : null;
}

/** 'app' (load it), 'account' (refuse; open in the browser unless it is the gate's redirect), 'gate' (refuse), 'external', 'refuse'. */
function classify(value, prefix = '/calmind/') {
  const url = httpsURL(value);
  if (!url) return 'refuse';
  if (url.protocol === 'https:' && url.origin === origin) {
    if (/^\/+(?:(?:test|dev)\/+)?account(?:\/|$)/i.test(url.pathname)) return /^\?next=/.test(url.search) ? 'gate' : 'account';
    if (url.pathname.startsWith(prefix)) return 'app';
  }
  return 'external';
}

/** Lock `contents` to CalMind. `openExternal(url)` is the system browser. */
function lockWindow(contents, { openExternal, testing = false, prefix = '/calmind/' }) {
  const open = url => { if (!testing) void Promise.resolve(openExternal(url)).catch(() => {}); };
  function guard(event, mayOpen) {
    const kind = classify(event.url, prefix);
    if (kind === 'app') return;
    if (!event.isMainFrame && /^about:(blank|srcdoc)$/.test(event.url)) return;
    event.preventDefault();
    if (mayOpen && event.isMainFrame && (kind === 'account' || kind === 'external')) open(httpsURL(event.url).href);
  }
  contents.on('will-frame-navigate', event => guard(event, true));
  contents.on('will-redirect', event => guard(event, false));
  contents.on('will-attach-webview', event => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    const kind = classify(url, prefix);
    if (kind === 'account' || kind === 'external' || kind === 'app') open(httpsURL(url).href);
    return { action: 'deny' };
  });
}

/** Only CalMind's own origin may use the clipboard or go full screen; nothing else is ever granted. */
function configurePermissions(session) {
  const allowed = new Set(['clipboard-sanitized-write', 'fullscreen']);
  const ours = value => URL.parse(value ?? '')?.origin === origin;
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin) => allowed.has(permission) && ours(requestingOrigin));
  session.setPermissionRequestHandler((_contents, permission, callback, details) => callback(allowed.has(permission) && ours(details.requestingUrl)));
}

module.exports = { preferences, classify, lockWindow, configurePermissions };
