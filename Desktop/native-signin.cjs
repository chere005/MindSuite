'use strict';

// System-browser sign-in for the PlanMind and TaskMind panes: a Node port of the retired Tauri shells' plugin
// (tauri-plugin-mind-signin, in git history: protocol.rs, lib.rs, desktop.rs; seancheren-site docs/MINDSUITE-LOGIN.md, "Scoped
// sessions for installed webviews").
//
// The pane never renders an account page: its navigations go through classify(). The neutral status page
// `/account/app/native.php?app=<app>` offers "Sign in with MindSuite" (a link to /account/?native_signin=<app>), which the
// pane turns into a PKCE S256 sign-in in the default browser with a loopback return (signin-loopback.cjs). The code is
// redeemed at `/account/app/session.php` for a `native_<app>` credential that only the pane's cookie store holds (Secure,
// HttpOnly, SameSite=Lax, host-only, the app's own path). The remote page gets no IPC from this and never sees a code,
// verifier or token. Nothing here logs one either. No Electron in this file: the caller hands in the pane, its cookies,
// the browser opener and the HTTPS client, so every rule is a Node test.

const https = require('node:https');
const { createHash, randomBytes } = require('node:crypto');
const loopback = require('./signin-loopback.cjs');

/** What a navigation of the pane does (protocol::Nav). */
const Nav = Object.freeze({
  Allow: 'allow',              // load it: the app itself, and the neutral sign-in status page for this app
  Deny: 'deny',                // refuse it
  StartSignin: 'start-signin', // the status page's "Sign in with MindSuite": run the system-browser sign-in
  ShowSignin: 'show-signin',   // show the status page instead (the gate's /account/?next=, or the page after a native sign-out)
  OpenExternal: 'open-external', // another account page (settings, passkeys): the system browser opens it, never the pane
});

/** The exact paths the site names in its native credential replies (MSA_NATIVE_WEB_PATHS). */
const NATIVE_APP_PATHS = Object.freeze({ planmind: '/PlanMind/', taskmind: '/TaskMind/' });

/** TaskMind Desktop uses the existing workspace until the Expo app has its views and data. The site already accepts
 *  the same TaskMind credential there (MSA_NATIVE_WEB_LEGACY_PATHS). */
const NATIVE_PANE_PATHS = Object.freeze({ ...NATIVE_APP_PATHS, taskmind: '/taskmind/' });

/** Each native pane's own persistent session, as CalMind's and MealMind's panes have theirs (local-apps.cjs). */
const NATIVE_APP_PARTITIONS = Object.freeze({ planmind: 'persist:planmind', taskmind: 'persist:taskmind' });

/** Where MindSuite 0.13 and older kept each app's credential: in the default session, TaskMind's at the interim /taskmind/. */
const LEGACY_NATIVE_PATHS = Object.freeze({ planmind: ['/PlanMind/'], taskmind: ['/TaskMind/', '/taskmind/'] });

/** The full-account cookies an old in-pane sign-in may have left, on any instance (all at path "/"). */
const LEGACY_COOKIES = Object.freeze(['MSSESS', 'MSSESS_TEST', 'MSSESS_DEV']);

const DEFAULT_PORTS = { 'http:': '80', 'https:': '443' };

function toURL(value) {
  if (value instanceof URL) return value;
  try { return new URL(String(value)); } catch { return null; }
}

function portOf(url) { return url.port || DEFAULT_PORTS[url.protocol] || ''; }

/** The raw query (null when the address has no '?', '' for a bare '?'), as url::Url::query() gives it. */
function rawQuery(url) {
  const href = url.href;
  const hash = href.indexOf('#');
  const before = hash < 0 ? href : href.slice(0, hash);
  const at = before.indexOf('?');
  return at < 0 ? null : before.slice(at + 1);
}

function hasFragment(url) { return url.href.includes('#'); }

/** The origin of a start address ("https://host[:port]"), with no path. */
function originOf(start) { return toURL(start).origin; }

/** The status page this pane may show, with its optional status ("waiting" or "error"). */
function statusPage(origin, app, status) {
  return status ? `${origin}/account/app/native.php?app=${app}&status=${status}` : `${origin}/account/app/native.php?app=${app}`;
}

/** Classify a navigation of the pane whose app opens `start`. Same origin only (scheme, host and port, no userinfo). */
function classify(start, app, target) {
  const s = toURL(start), url = toURL(target);
  if (!s || !url) return Nav.Deny;
  const sameOrigin = url.protocol === s.protocol && url.hostname === s.hostname && portOf(url) === portOf(s)
    && url.username === '' && url.password === '';
  if (!sameOrigin) return Nav.Deny;
  const base = s.pathname.replace(/\/+$/, '');
  const path = url.pathname;
  if (path === base || path.startsWith(`${base}/`)) return Nav.Allow;
  if (hasFragment(url)) return Nav.Deny;
  const query = rawQuery(url);
  if (path === '/account/app/native.php') {
    return [`app=${app}`, `app=${app}&status=waiting`, `app=${app}&status=error`].includes(query) ? Nav.Allow : Nav.Deny;
  }
  if (path !== '/account/') return Nav.Deny;
  if (query === `native_signin=${app}`) return Nav.StartSignin;
  if (query === `native_signed_out=${app}`) return Nav.ShowSignin;
  if (query !== null && query.startsWith('next=')) return Nav.ShowSignin;
  if (query !== null && (query.startsWith('native_signin=') || query.startsWith('native_signed_out='))) return Nav.Deny;
  return Nav.OpenExternal;
}

/** base64url(sha256(verifier)) without padding (RFC 7636 section 4.2). */
function s256(verifier) { return createHash('sha256').update(verifier).digest('base64url'); }

/** 32 random bytes each for the verifier and the state (43 characters of base64url), and the verifier's S256 challenge. */
function newPkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: s256(verifier), state: randomBytes(32).toString('base64url') };
}

/** The site's confirm page with every parameter encoded (the site's mss_app_signin_request reads exactly these five). */
function authorizeUrl(origin, app, redirect, state, challenge) {
  const query = new URLSearchParams([['app', app], ['redirect_uri', redirect], ['state', state],
    ['code_challenge', challenge], ['code_challenge_method', 'S256']]).toString();
  return `${origin}/account/app/?${query}`;
}

/** The desktop's loopback return (RFC 8252 section 7.3). */
function loopbackRedirect(port) { return `http://127.0.0.1:${port}/signin`; }

const hex64 = code => typeof code === 'string' && /^[0-9a-f]{64}$/.test(code);

function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Every parameter exactly once, as written (nothing is decoded), or null. */
function params(query) {
  const out = [];
  for (const pair of query.split('&')) {
    const i = pair.indexOf('=');
    if (i < 0) return null;
    const k = pair.slice(0, i);
    if (out.some(([seen]) => seen === k)) return null;
    out.push([k, pair.slice(i + 1)]);
  }
  return out;
}

/** Judge what the browser handed back: { kind: 'code', code } | { kind: 'denied' } | { kind: 'invalid' }. */
function parseCallback(url, expectedRedirect, state) {
  const invalid = { kind: 'invalid' };
  if (typeof url !== 'string' || !url.startsWith(expectedRedirect)) return invalid;
  const rest = url.slice(expectedRedirect.length);
  if (!rest.startsWith('?')) return invalid;
  const query = rest.slice(1);
  if (query.includes('#')) return invalid;
  const pairs = params(query);
  if (!pairs) return invalid;
  const get = name => pairs.find(([k]) => k === name)?.[1];
  const got = get('state');
  if (got === undefined || !same(got, state)) return invalid;
  const code = get('code'), error = get('error');
  if (code !== undefined && error === undefined && pairs.length === 2 && hex64(code)) return { kind: 'code', code };
  if (code === undefined && error !== undefined && pairs.length === 2 && error !== '') return { kind: 'denied' };
  return invalid;
}

/** The JSON session.php reads. The site derives the app and the cookie from the stored code alone. */
function redemptionBody(code, verifier, redirect) {
  return JSON.stringify({ code, verifier, redirect_uri: redirect });
}

/** Accept only the answer this app can use: ok, this app, `<instance cookie>_APP_<app>`, its issuance path exactly,
 *  and a 64-hex token. Throws otherwise. */
function checkReply(body, app, startPath) {
  const bad = () => { throw new Error('unusable sign-in reply'); };
  let v;
  try { v = JSON.parse(body); } catch { bad(); }
  if (!v || typeof v !== 'object' || v.ok !== true || v.app !== app) bad();
  const { cookie, token, path } = v;
  if (typeof cookie !== 'string' || typeof token !== 'string' || typeof path !== 'string') bad();
  const suffix = `_APP_${app}`;
  const prefix = cookie.endsWith(suffix) ? cookie.slice(0, -suffix.length) : '';
  if (!/^[A-Za-z0-9_]+$/.test(prefix) || path !== startPath || !hex64(token)) bad();
  return { cookie, token, path };
}

/** POST the JSON body; { status, body }. No Origin header, no cookies, no redirects followed, 30 s at most. */
function redeemOverHttps(endpoint, body, { timeoutMs = 30_000, ca, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(endpoint, {
      method: 'POST', timeout: timeoutMs, ...(ca && { ca }),
      headers: { ...headers, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Accept: 'application/json' },
    }, res => {
      const chunks = [];
      let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > 65536) { req.destroy(new Error('network')); return; }
        chunks.push(chunk);
      });
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', () => reject(new Error('network')));
    });
    req.on('timeout', () => req.destroy(new Error('network')));
    req.on('error', () => reject(new Error('network')));
    req.end(body);
  });
}

/** Delete every full-account cookie `host` would carry from `cookies` (an Electron Cookies). A pane keeps only its app
 *  credential. Rejects when one could not be read or deleted, so the caller fails closed. */
async function purgeLegacyCookies(cookies, host) {
  const all = await cookies.get({ domain: host });
  for (const c of all) {
    if (!LEGACY_COOKIES.includes(c.name)) continue;
    const domain = String(c.domain || '').replace(/^\./, '');
    if (domain !== host && !(!c.hostOnly && host.endsWith(`.${domain}`))) continue;
    await cookies.remove(`https://${domain}${c.path || '/'}`, c.name);
  }
  if (typeof cookies.flushStore === 'function') await cookies.flushStore();
}

/**
 * Redeem one code for this app's credential at `/account/app/session.php` and keep it in `cookies` (an Electron Cookies),
 * then drop any full-account cookie. 'done' or 'failed'. The pane's own sign-in and MindSuite's one sign-in
 * (suite-signin.cjs) both end here, so the credential is the same whichever trip produced the code.
 */
async function redeemNativeCode({ origin, app, startPath, cookies, code, verifier, redirect, redeem = redeemOverHttps }) {
  if (startPath !== NATIVE_PANE_PATHS[app] || !hex64(code)) return 'failed';
  let reply;
  try { reply = await redeem(`${origin}/account/app/session.php`, redemptionBody(code, verifier, redirect)); } catch { return 'failed'; }
  if (!reply || reply.status !== 200) return 'failed';
  let cred;
  try { cred = checkReply(reply.body, app, NATIVE_APP_PATHS[app]); } catch { return 'failed'; }
  try {
    await cookies.set({
      url: origin + startPath, name: cred.cookie, value: cred.token, path: startPath, secure: origin.startsWith('https:'),
      httpOnly: true, sameSite: 'lax', expirationDate: Math.floor(Date.now() / 1000) + 400 * 24 * 3600,
    });
    // Fails closed: an old full-account cookie that could not be deleted keeps the app shut.
    await purgeLegacyCookies(cookies, new URL(origin).hostname);
  } catch { return 'failed'; }
  return 'done';
}

/** This app's credential cookie in `cookies` at its path, or null. */
async function nativeCookie(cookies, origin, app, path) {
  const matching = app === 'taskmind' ? await taskMindCookies(cookies, origin, path) : await nativeCookies(cookies, origin, app, path);
  return matching[0] ?? null;
}

/** Every credential cookie of this app in `cookies` that a request to `path` would carry (one per site instance). */
async function nativeCookies(cookies, origin, app, path) {
  const all = await cookies.get({ url: origin + path });
  return all.filter(c => typeof c.name === 'string' && c.name.endsWith(`_APP_${app}`) && /^[A-Za-z0-9_]+$/.test(c.name.slice(0, -`_APP_${app}`.length) || '-')
    && hex64(c.value));
}

/** TaskMind's exact host-only credentials at one of its two registered paths. */
async function taskMindCookies(cookies, origin, path) {
  const host = new URL(origin).hostname;
  return (await nativeCookies(cookies, origin, 'taskmind', path)).filter(c =>
    c.path === path && c.domain === host && c.hostOnly && c.secure && c.httpOnly);
}

/**
 * Move one app's credential out of the default session (`from`, where MindSuite 0.13 and older kept it) into the pane's own
 * session (`to`), at the path the pane opens. The site knows the path and accepts the same native_<app> credential.
 * The copy is written first and the old one removed after, so a failure leaves a credential
 * somewhere and the move is tried again. 'moved', 'present' (the pane's session already holds one; the old copy is dropped)
 * or 'none'. Logs nothing, returns no token.
 */
async function moveNativeCredential({ from, to, origin, app }) {
  const path = NATIVE_PANE_PATHS[app], legacy = LEGACY_NATIVE_PATHS[app];
  if (!path || !legacy) throw new Error(`no native app ${app}`);
  const old = [];
  for (const at of legacy) {
    const matching = app === 'taskmind' ? await taskMindCookies(from, origin, at) : await nativeCookies(from, origin, app, at);
    old.push(...matching.filter(c => c.path === at));
  }
  let outcome = 'none';
  if (await nativeCookie(to, origin, app, path)) outcome = 'present';
  else if (old.length) {
    // One per cookie name (a site instance), the first path in LEGACY_NATIVE_PATHS winning.
    const names = new Set();
    for (const { name, value, expirationDate } of old) {
      if (names.has(name)) continue;
      names.add(name);
      await to.set({
        url: origin + path, name, value, path, secure: origin.startsWith('https:'), httpOnly: true, sameSite: 'lax',
        expirationDate: expirationDate ?? Math.floor(Date.now() / 1000) + 400 * 24 * 3600,
      });
    }
    if (typeof to.flushStore === 'function') await to.flushStore();
    outcome = 'moved';
  }
  for (const cookie of old) await from.remove(origin + cookie.path, cookie.name);
  if (old.length && typeof from.flushStore === 'function') await from.flushStore();
  return outcome;
}

/** Move a credential saved by Desktop 0.14–0.16 to the workspace path within its own TaskMind cookie store. */
async function moveTaskMindPaneCredential(cookies, origin) {
  const from = NATIVE_APP_PATHS.taskmind, to = NATIVE_PANE_PATHS.taskmind;
  const previous = await taskMindCookies(cookies, origin, from);
  if (previous.length === 0) return;
  const current = new Set((await taskMindCookies(cookies, origin, to)).map(c => c.name));
  for (const { name, value, expirationDate } of previous) {
    if (!current.has(name)) await cookies.set({
      url: origin + to, name, value, path: to, secure: true, httpOnly: true, sameSite: 'lax', expirationDate,
    });
  }
  if (typeof cookies.flushStore === 'function') await cookies.flushStore();
  for (const { name } of previous) await cookies.remove(origin + from, name);
  if (typeof cookies.flushStore === 'function') await cookies.flushStore();
}

/**
 * Sign this app out: the site revokes the credential (session.php {"signout": token}, which ends only a native session of
 * this app), then the cookie is removed whatever the site said, so the pane is signed out here either way. true when the
 * site confirmed the revocation.
 */
async function signOutNative({ origin, app, path, cookies, redeem = redeemOverHttps }) {
  if (path !== NATIVE_PANE_PATHS[app]) return false;
  let credentials;
  try {
    if (app === 'taskmind') {
      // Include an older copy if the migration could not finish removing it.
      credentials = [...await taskMindCookies(cookies, origin, path), ...await taskMindCookies(cookies, origin, NATIVE_APP_PATHS.taskmind)];
    } else {
      const cookie = await nativeCookie(cookies, origin, app, path);
      credentials = cookie ? [{ ...cookie, path }] : [];
    }
  } catch { return true; }
  if (credentials.length === 0) return true;
  let revoked = true;
  for (const token of new Set(credentials.map(c => c.value))) {
    try {
      const reply = await redeem(`${origin}/account/app/session.php`, JSON.stringify({ signout: token, app }));
      if (reply?.status !== 200) revoked = false;
    } catch { revoked = false; }
  }
  try {
    for (const cookie of credentials) await cookies.remove(origin + cookie.path, cookie.name);
    if (typeof cookies.flushStore === 'function') await cookies.flushStore();
  } catch { /* the pane reloads to its page either way */ }
  return revoked;
}

/**
 * One pane's sign-in. `start` is its NATIVE_PANE_PATHS address. The pane is `contents()` (an Electron WebContents or
 * null), its store `cookies`.
 *   firstUrl()            purge the old full-account cookie, then the app; the status page when the purge failed
 *   open(load)            load firstUrl() with `load`; a first load the judge sent elsewhere is not a failure
 *   judge(url, details)   true loads it; otherwise the navigation is refused and its action runs beside it
 *   signIn()              the whole sign-in; ends on the app or the status page
 *   dispose()             end a sign-in that is waiting
 */
function createNativeSignin({
  app, name, start, contents, cookies, openExternal, focus = () => {},
  redeem = redeemOverHttps, listen = loopback.listen, limitMs = loopback.LIMIT_MS, defer = setImmediate, broker = null,
}) {
  const startUrl = new URL(start);
  const origin = startUrl.origin;
  const status = s => statusPage(origin, app, s);
  let generation = 0, flight = null, redirects = 0;

  function navigate(url) {
    redirects++;
    defer(() => {
      const wc = contents();
      if (wc && !wc.isDestroyed()) wc.loadURL(url).catch(() => {});
    });
  }

  async function purge() { await purgeLegacyCookies(cookies, startUrl.hostname); }

  async function firstUrl() {
    try { await purge(); return startUrl.href; } catch { return status(); }
  }

  /** Open the pane: `load(url)` loads the first address (contents.loadURL). The web gate answers a pane with no app
   *  credential with a 303 to /account/?next=; the judge refuses that redirect and sends the pane to the status page, so
   *  the first load rejects (ERR_ABORTED, or ERR_FAILED for the refused redirect). Once the judge has sent the pane
   *  elsewhere, the first load's fate is moot: that is the pane opening, not failing. */
  async function open(load) {
    const url = await firstUrl();
    const before = redirects;
    try {
      await load(url);
    } catch (error) {
      if (redirects !== before) return;
      throw error;
    }
  }

  async function attempt() {
    // A pane that opens another path can never use the cookie: say so without spending a code.
    if (startUrl.pathname !== NATIVE_PANE_PATHS[app]) return 'failed';
    // In MindSuite the one sign-in (suite-signin.cjs) runs the browser half for every app at once and redeems this app's
    // code through redeemNativeCode, as below.
    if (broker) return broker.request(app);
    const pkce = newPkce();
    let pending;
    try { pending = await listen(pkce.state, { appName: name, limitMs }); } catch { return 'failed'; }
    // One wait at a time: a second "Sign in" (the person closed the browser tab) ends the first one's wait.
    const old = flight;
    flight = pending;
    old?.cancel();
    const redirect = loopbackRedirect(pending.port);
    let query;
    try {
      const url = authorizeUrl(origin, app, redirect, pkce.state, pkce.challenge);
      if (!loopback.checkUrl(url, origin)) throw new Error('not an account page');
      await openExternal(url);
      query = await pending.wait();
    } catch {
      pending.cancel();
      return 'failed';
    } finally {
      if (flight === pending) flight = null;
    }
    if (query === null) return 'cancelled';
    const back = parseCallback(`${redirect}?${query}`, redirect, pkce.state);
    query = null;
    if (back.kind === 'denied') return 'cancelled';
    if (back.kind !== 'code') return 'failed';
    return redeemNativeCode({ origin, app, startPath: startUrl.pathname, cookies, code: back.code, verifier: pkce.verifier, redirect, redeem });
  }

  async function signIn() {
    const me = ++generation;
    navigate(status('waiting'));
    const outcome = await attempt();
    if (generation !== me) return outcome; // a newer sign-in owns the pane now
    // The browser was in front: bring the pane back once the browser half is over.
    try { focus(); } catch { /* the pane still ends on its page */ }
    navigate(outcome === 'done' ? startUrl.href : outcome === 'cancelled' ? status() : status('error'));
    return outcome;
  }

  function judge(url, { isMainFrame = true } = {}) {
    const nav = classify(startUrl, app, url);
    if (nav === Nav.Allow) return true;
    if (!isMainFrame) return false;
    if (nav === Nav.ShowSignin) navigate(status());
    else if (nav === Nav.StartSignin) void signIn();
    else if (nav === Nav.OpenExternal) Promise.resolve().then(() => openExternal(toURL(url).href)).catch(() => {});
    return false;
  }

  return {
    firstUrl, open, judge, signIn, dispose: () => flight?.cancel(), get origin() { return origin; },
    /** MindSuite signed this app in (or out) elsewhere: show the app, or the status page. */
    show: signedIn => navigate(signedIn ? startUrl.href : status()),
  };
}

module.exports = {
  LEGACY_COOKIES, LEGACY_NATIVE_PATHS, NATIVE_APP_PARTITIONS, NATIVE_APP_PATHS, NATIVE_PANE_PATHS, Nav, authorizeUrl, checkReply, classify, createNativeSignin, loopbackRedirect, newPkce, originOf,
  moveNativeCredential, moveTaskMindPaneCredential, nativeCookie, parseCallback, purgeLegacyCookies, redeemNativeCode, redeemOverHttps, redemptionBody, s256, signOutNative, statusPage,
};
