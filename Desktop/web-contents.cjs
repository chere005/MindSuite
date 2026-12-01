'use strict';

const { origin } = require('./local-apps.cjs');

// Every sign-in goes through the system browser: no pane renders the suite's account pages or Apple's sign-in pages.
//  - /account/ (and /account/app/, and the /test and /dev forms) inside a pane: refused; a page a person asked for
//    (settings, passkeys) opens in the system browser instead. The web gate's /account/?next= is only refused: signing in
//    there would not sign the pane in. PlanMind and TaskMind panes pass a `judge` (native-signin.cjs) that decides their
//    suite navigations itself.
//  - appleid.apple.com and idmsa.apple.com (Apple ID sign-in): refused in every locked pane and its popups (refuseAppleSignIn,
//    which lockWebContents installs), and opened in the system browser instead. Not app-wide yet: NoteMind's and
//    ScrollMind's iCloud bridges still need CloudKit JS's in-window Apple popup until the site's hand-off ships.

function electronShell() { return require('electron').shell; }

function httpsURL(value) {
  const url = URL.parse(value);
  return url?.protocol === 'https:' && !url.username && !url.password ? url : null;
}

function isSuiteURL(value) { return httpsURL(value)?.origin === origin; }

function isApple(value) {
  const host = httpsURL(value)?.hostname || '';
  return ['apple.com', 'icloud.com', 'apple-cloudkit.com'].some(suffix => host === suffix || host.endsWith('.' + suffix));
}

/** Apple ID's sign-in hosts, over any scheme. */
function isAppleSignIn(value) {
  const url = URL.parse(value);
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return false;
  const host = url.hostname.toLowerCase();
  return ['appleid.apple.com', 'idmsa.apple.com'].some(name => host === name || host.endsWith('.' + name));
}

/** A suite account page: /account or /account/... at the suite's origin, optionally under /test or /dev. Repeated slashes
 *  count as one, as Apache maps them (//account/ is the account page). */
function isAccountPage(value) {
  const url = isSuiteURL(value) ? httpsURL(value) : null;
  return Boolean(url) && /^\/+(?:(?:test|dev)\/+)?account(?:\/|$)/i.test(url.pathname);
}

/** The web gate's redirect to sign in (/account/?next=...): never useful outside the pane, so only refused. */
function isGateRedirect(value) {
  return isAccountPage(value) && /^\?next=/.test(httpsURL(value).search);
}

function external(value) {
  const url = httpsURL(value);
  if (url) void electronShell().openExternal(url.href).catch(() => {});
}

const preferences = { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true };

const appleGuarded = new WeakSet();

/** Never render Apple's sign-in in `contents`: refuse it and open it in the system browser (not while testing). */
function refuseAppleSignIn(contents, { testing = false, open = external } = {}) {
  if (appleGuarded.has(contents)) return;
  appleGuarded.add(contents);
  let last = { url: '', at: 0 };
  const send = (url, isMainFrame) => {
    if (testing || !isMainFrame) return;
    const now = Date.now();
    if (last.url === url && now - last.at < 2000) return;
    last = { url, at: now };
    open(url);
  };
  for (const name of ['will-frame-navigate', 'will-redirect']) {
    contents.on(name, event => {
      if (!isAppleSignIn(event.url)) return;
      event.preventDefault();
      send(event.url, event.isMainFrame);
    });
  }
  // A window opened straight at Apple's sign-in starts its first load without a will-* event: stop it there, and close the
  // window when nothing else was ever shown in it.
  contents.on('did-start-navigation', (details, legacyUrl, _inPlace, legacyMainFrame) => {
    const url = details?.url ?? legacyUrl;
    const isMainFrame = details?.isMainFrame ?? legacyMainFrame;
    if (!isMainFrame || !isAppleSignIn(url) || details?.isSameDocument) return;
    const blank = !contents.getURL() || contents.getURL() === 'about:blank';
    contents.stop();
    send(url, isMainFrame);
    if (isMainFrame && blank) setImmediate(() => { if (!contents.isDestroyed()) contents.close(); });
  });
}

/**
 * Lock a pane to the suite: its own origin loads, anything else opens in the system browser (main frame, not while
 * testing) or nowhere. `apple` also lets Apple's CloudKit pages load (never its sign-in). `judge(url, { isMainFrame })`,
 * when given, decides every suite navigation (true loads it; false refuses it, the judge having acted).
 */
function lockWebContents(contents, { apple = false, testing = false, judge = null } = {}) {
  refuseAppleSignIn(contents, { testing });
  function guard(event, mayOpen) {
    if (isAppleSignIn(event.url)) return; // refuseAppleSignIn has it
    if (judge && isSuiteURL(event.url)) {
      if (!judge(event.url, { isMainFrame: event.isMainFrame })) event.preventDefault();
      return;
    }
    if (isAccountPage(event.url)) {
      event.preventDefault();
      if (mayOpen && event.isMainFrame && !testing && !isGateRedirect(event.url)) external(event.url);
      return;
    }
    if (isSuiteURL(event.url) || (apple && isApple(event.url))) return;
    if (!event.isMainFrame && /^about:(blank|srcdoc)$/.test(event.url)) return;
    event.preventDefault();
    if (mayOpen && event.isMainFrame && !testing) external(event.url);
  }
  contents.on('will-frame-navigate', event => guard(event, true));
  contents.on('will-redirect', event => guard(event, false));
  contents.on('will-attach-webview', event => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    if (isAppleSignIn(url)) {
      if (!testing) external(url);
      return { action: 'deny' };
    }
    if (judge && isSuiteURL(url) && !judge(url, { isMainFrame: true })) return { action: 'deny' };
    if (isAccountPage(url)) {
      if (!testing && !isGateRedirect(url)) external(url);
      return { action: 'deny' };
    }
    if (!testing && (isSuiteURL(url) || (apple && isApple(url)))) {
      return { action: 'allow', overrideBrowserWindowOptions: { webPreferences: preferences } };
    }
    if (!testing) external(url);
    return { action: 'deny' };
  });
  contents.on('did-create-window', (child, details) => lockWebContents(child.webContents, { apple: isApple(details.url), testing }));
}

function configurePermissions(session) {
  const allowed = new Set(['clipboard-sanitized-write', 'fullscreen']);
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    allowed.has(permission) && isSuiteURL(requestingOrigin));
  session.setPermissionRequestHandler((_contents, permission, callback, details) =>
    callback(allowed.has(permission) && isSuiteURL(details.requestingUrl)));
}

module.exports = {
  configurePermissions, external, isAccountPage, isAppleSignIn, isGateRedirect, isSuiteURL, lockWebContents, preferences,
  refuseAppleSignIn,
};
