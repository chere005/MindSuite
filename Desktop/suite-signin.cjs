'use strict';

// MindSuite's one sign-in: ONE trip to the system browser and ONE Continue sign every account app in (CalMind, MealMind,
// PlanMind, TaskMind). The MindSuite account is shared completely across the apps; each app still gets only its own
// credential, exactly as its own sign-in gives it (docs/AUTH-CONTRACT.md, "App sign-in").
//
// A trip is one request to the site's /account/app/ naming several apps (apps=a,b,...), each with its own PKCE S256
// challenge and its own state, and one loopback return (signin-loopback.cjs listenFor). After the person signs in and
// presses Continue once, the browser comes back with one one-time code per app (code_<app>, or error_<app> for an app the
// instance holds), each bound to that app's own challenge, and each is redeemed exactly as the app's own sign-in redeems it:
//   - PlanMind and TaskMind: at /account/app/session.php for their native_<app> cookie (native-signin.cjs redeemNativeCode);
//   - CalMind and MealMind: at their API's signin_redeem for a calmind-scoped bearer token. When the page started the trip
//     (its Sign in: signin_listen, open_in_browser, signin_wait) its own challenge goes in the request and its signin_wait
//     gets its code back as `code=..&state=..`, so the page redeems it itself as before. For a CalMind or MealMind that did
//     not ask, MindSuite holds the verifier, redeems the code at once (a code lives 120 s) and keeps the session for that
//     pane alone until its sign-in card takes it (signin_suite_take). A pane known to be signed in (it waits on
//     signin_signout_wait) is never in a trip, and a held session whose pane turns out to be signed in is revoked at once.
// The app that asks is always in its trip (a cookie that looks live may be dead at the site), and its second Sign in
// starts the browser trip again.
// Nothing here logs a code, a verifier, a state or a token, and no pane can read another pane's answer (the CalMind app's shell/appsignin.cjs only
// answers a view's own main frame for its own key). "Sign Out of MindSuite" ends every app's credential (signOutAll).

const loopback = require('./signin-loopback.cjs');
const { newPkce, redeemOverHttps } = require('./native-signin.cjs');

/** Every app the suite signs in, in the order a trip names them. */
const SUITE_APPS = Object.freeze(['calmind', 'mealmind', 'planmind', 'taskmind']);
/** The apps whose page keeps its own token (it signs in through appsignin.cjs and signs out on signin_signout_wait). */
const PAGE_APPS = Object.freeze(['calmind', 'mealmind']);

const hex64 = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const challengeOk = v => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v);

/** Every parameter exactly once, as written (nothing is decoded), or null. */
function params(query) {
  if (typeof query !== 'string' || query === '' || query.includes('#')) return null;
  const out = new Map();
  for (const pair of query.split('&')) {
    const i = pair.indexOf('=');
    if (i <= 0) return null;
    const k = pair.slice(0, i);
    if (out.has(k)) return null;
    out.set(k, pair.slice(i + 1));
  }
  return out;
}

/** The site page for `entries` ([app, { state, challenge }] in order) on `base` (https://host[/test|/dev]). One app is the
 *  single-app request the apps have always sent; two or more is the MindSuite request. */
function tripUrl(base, redirect, entries) {
  if (entries.length === 1) {
    const [[app, { state, challenge }]] = entries;
    return `${base}/account/app/?${new URLSearchParams([['app', app], ['redirect_uri', redirect], ['state', state],
      ['code_challenge', challenge], ['code_challenge_method', 'S256']])}`;
  }
  const q = [['apps', entries.map(([app]) => app).join(',')], ['redirect_uri', redirect]];
  for (const [app, { state, challenge }] of entries) q.push([`state_${app}`, state], [`code_challenge_${app}`, challenge]);
  q.push(['code_challenge_method', 'S256']);
  return `${base}/account/app/?${new URLSearchParams(q)}`;
}

/**
 * Judge a return for `entries` (as tripUrl had them): { denied: true } (the person pressed Cancel), { error: true } (any
 * other refusal for the whole trip) or { codes: { app: code }, errors: { app: word } }; null when it is not this trip's return.
 * Every app's state must come back exactly, and nothing else may.
 */
function parseReturn(query, entries) {
  const p = params(query);
  if (!p || !entries.length) return null;
  const same = (got, want) => typeof got === 'string' && loopback.same(got, want);
  if (entries.length === 1) {
    const [[app, { state }]] = entries;
    if (p.size !== 2 || !same(p.get('state'), state)) return null;
    if (p.has('code')) return hex64(p.get('code')) ? { codes: { [app]: p.get('code') }, errors: {} } : null;
    if (p.has('error') && p.get('error')) return p.get('error') === 'access_denied' ? { denied: true } : { error: true, word: p.get('error') };
    return null;
  }
  for (const [app, { state }] of entries) if (!same(p.get(`state_${app}`), state)) return null;
  if (p.has('error')) {
    if (p.size !== entries.length + 1 || !p.get('error')) return null;
    return p.get('error') === 'access_denied' ? { denied: true } : { error: true, word: p.get('error') };
  }
  if (p.size !== entries.length * 2) return null;
  const codes = {}, errors = {};
  for (const [app] of entries) {
    const code = p.get(`code_${app}`), error = p.get(`error_${app}`);
    if (code !== undefined && hex64(code)) codes[app] = code;
    else if (error !== undefined && /^[a-z_]{1,40}$/.test(error)) errors[app] = error;
    else return null;
  }
  return { codes, errors };
}

/** The `code=..&state=..` (or `error=..&state=..`) a page's own signin_wait has always answered, for its own state. */
function pageAnswer(result, state) {
  if (result.code) return `code=${result.code}&state=${state}`;
  return `error=${result.word || 'access_denied'}&state=${state}`;
}

/** Where CalMind and MealMind redeem (both talk to CalMind's API; MealMind names its sync space, as its page does). */
const PAGE_API = { calmind: { path: '/calmind/api/index.php' }, mealmind: { path: '/calmind/api/index.php', space: 'chef' } };

/**
 * Redeem a CalMind or MealMind code at the API exactly as the page's signInThroughAccount does (signin_redeem with the
 * verifier and the return address): { token, username }, or null for any refusal.
 */
async function redeemAtApi(origin, app, code, verifier, redirect, { post = redeemOverHttps } = {}) {
  const api = PAGE_API[app];
  if (!api || !hex64(code)) return null;
  const body = JSON.stringify({ action: 'signin_redeem', code, code_verifier: verifier, redirect_uri: redirect, ...(api.space && { space: api.space }) });
  let reply;
  try { reply = await post(origin + api.path, body); } catch { return null; }
  if (!reply || reply.status !== 200) return null;
  let v;
  try { v = JSON.parse(reply.body); } catch { return null; }
  if (!v || v.ok !== true || !hex64(v.token) || typeof v.username !== 'string' || !v.username || v.username.length > 200) return null;
  return { token: v.token, username: v.username };
}

/** End a CalMind or MealMind session MindSuite redeemed but no pane will use (the API's logout for that bearer token). */
async function revokeAtApi(origin, app, token, { post = redeemOverHttps } = {}) {
  const api = PAGE_API[app];
  if (!api || !hex64(token)) return false;
  const body = JSON.stringify({ action: 'logout', ...(api.space && { space: api.space }) });
  try {
    const reply = await post(origin + api.path, body, { headers: { Authorization: `Bearer ${token}` } });
    return Boolean(reply && reply.status === 200);
  } catch { return false; }
}

/**
 * The broker. `origin` is the suite's site (https://seancheren.com); `openExternal(url)` the system browser; `focus()` brings
 * MindSuite back after the browser half.
 *   signedIn(app)                   true leaves PlanMind or TaskMind out of a trip it did not ask for
 *   redeemNative(app, code, verifier, redirect)   'done' | 'failed' (PlanMind, TaskMind)
 *   redeemPage(app, code, verifier, redirect)     { token, username } or null (CalMind, MealMind, MindSuite-held)
 *   signOutNative(app)              ends that app's native credential
 *   revokePage(app, token)          ends a CalMind or MealMind session MindSuite redeemed and will not hand over
 *   onSignedIn(app, { atGate })     a session for `app` came from a trip it did not start (show or reload its pane)
 *   onSignedOut(app)                Sign Out of MindSuite reached `app` (show its signed-out page)
 *   memory { load(), save(state) }  the persisted hints: which page apps were signed in here and which owe a sign-out
 */
function createSuiteSignin({
  origin, openExternal, focus = () => {}, listenFor = loopback.listenFor, limitMs = loopback.LIMIT_MS, apps = SUITE_APPS,
  signedIn = async () => false, redeemNative = async () => 'failed', redeemPage = async () => null, signOutNative = async () => true,
  revokePage = async () => true, onSignedIn = () => {}, onSignedOut = () => {}, memory = { load: () => null, save: () => {} },
}) {
  let trip = null, starting = null, signingOut = null;
  const redemptions = new Set();
  const held = new Map();      // page app -> { token, username }: redeemed here, waiting for its pane
  const atGate = new Set();    // page apps whose sign-in card asked since their last session
  const signoutWaits = new Map(); // page app -> Set(resolve)
  let hints = { signedIn: [], signOut: [] };
  try {
    const saved = memory.load();
    if (saved && Array.isArray(saved.signedIn) && Array.isArray(saved.signOut)) {
      hints = { signedIn: saved.signedIn.filter(a => PAGE_APPS.includes(a)), signOut: saved.signOut.filter(a => PAGE_APPS.includes(a)) };
    }
  } catch { /* a new memory */ }
  const remember = () => { try { memory.save({ version: 1, ...hints }); } catch { /* the hints are only hints */ } };
  const hint = (list, app, on) => {
    const has = hints[list].includes(app);
    if (on === has) return;
    hints = { ...hints, [list]: on ? [...hints[list], app] : hints[list].filter(a => a !== app) };
    remember();
  };

  /** A new trip with its listener (one at a time). Its states may be added to until it is launched. */
  async function newTrip() {
    const t = { entries: null, states: new Map(), page: null, followers: new Set(), askers: new Set(), launched: false, ready: null, ended: false, pkce: new Map() };
    t.done = new Promise(resolve => { t.finish = resolve; });
    t.pending = await listenFor(query => {
      if (!t.entries) return false;
      return parseReturn(query, t.entries) !== null;
    }, { appName: 'MindSuite', limitMs });
    t.redirect = `http://127.0.0.1:${t.pending.port}/signin`;
    return t;
  }

  async function ensureTrip() {
    while (signingOut) await signingOut;
    if (trip && !trip.ended) return trip;
    if (!starting) starting = newTrip().then(t => { trip = t; return t; }).finally(() => { starting = null; });
    return starting;
  }

  /** A page app this MindSuite knows is signed in: it waits for sign-out and its card has not asked since. */
  const pageSignedIn = app => hints.signedIn.includes(app) && !atGate.has(app);

  /** End a session MindSuite redeemed for a pane that will not use it. */
  function revoke(app, session) {
    return Promise.resolve().then(() => revokePage(app, session.token)).catch(() => { /* it expires on its own */ });
  }

  /** Decide the trip's apps and send the browser: `base` is the instance (origin or origin/test). The app that asked
   *  (`ask`) is always in it; every other app that is signed in is left out, so no live credential is replaced. */
  function launch(t, base, opts) {
    t.launched = true;
    t.ready = launchNow(t, base, opts);
    return t.ready;
  }

  async function launchNow(t, base, { ask = null, raw = null } = {}) {
    const entries = [];
    for (const app of apps) {
      if (t.page && t.page.key === app && t.page.challenge) {
        entries.push([app, { state: t.page.state, challenge: t.page.challenge }]);
        continue;
      }
      let skip = false;
      if (app !== ask) {
        try { skip = PAGE_APPS.includes(app) ? held.has(app) || pageSignedIn(app) : await signedIn(app); }
        catch { skip = false; }
      }
      if (skip) continue;
      const pkce = newPkce();
      t.pkce.set(app, pkce);
      entries.push([app, { state: pkce.state, challenge: pkce.challenge }]);
    }
    if (t.ended) return;
    t.entries = entries;
    if (!entries.length) { t.pending.cancel(); end(t, { nothing: true }); return; }
    try {
      await openExternal(raw ?? tripUrl(base, t.redirect, entries));
    } catch {
      t.pending.cancel();
      end(t, { error: true, word: 'browser' });
      throw new Error('could not open the browser');
    }
    void run(t);
  }

  async function run(t) {
    let query;
    try { query = await t.pending.wait(); } catch (error) { end(t, { timeout: error?.message === 'timeout' }); return; }
    if (t.ended) return;
    if (query === null) { end(t, { cancelled: true }); return; }
    const back = parseReturn(query, t.entries);
    query = null;
    try { focus(); } catch { /* the panes still get their answers */ }
    if (!back) { end(t, { error: true }); return; }
    if (back.denied || back.error) { end(t, back.denied ? { denied: true } : back); return; }
    const redemption = redeemTrip(t, back.codes);
    redemptions.add(redemption);
    try { end(t, { results: await redemption }); }
    finally { redemptions.delete(redemption); }
  }

  async function redeemTrip(t, codes) {
    const results = {};
    await Promise.all(t.entries.map(async ([app]) => {
      const code = codes[app];
      if (!code) { results[app] = 'unavailable'; return; }
      if (t.page && t.page.key === app && t.page.challenge) { results[app] = { code }; return; }
      const { verifier } = t.pkce.get(app);
      if (PAGE_APPS.includes(app)) {
        let session = null;
        try { session = await redeemPage(app, code, verifier, t.redirect); } catch { session = null; }
        if (!session || !hex64(session.token) || typeof session.username !== 'string' || !session.username) { results[app] = 'failed'; return; }
        if (t.ended) { await revoke(app, session); return; }
        // The pane signed in on its own while the browser was out: it keeps its session, this one ends.
        if (pageSignedIn(app)) { revoke(app, session); results[app] = 'done'; return; }
        const old = held.get(app);
        if (old) revoke(app, old);
        held.set(app, { token: session.token, username: session.username });
        hint('signOut', app, false);
        results[app] = 'done';
        try { onSignedIn(app, { atGate: atGate.has(app) }); } catch { /* the pane takes it when it next asks */ }
        return;
      }
      let outcome = 'failed';
      try { outcome = await redeemNative(app, code, verifier, t.redirect); } catch { outcome = 'failed'; }
      results[app] = outcome;
      if (!t.ended && outcome === 'done') { try { onSignedIn(app, { atGate: false }); } catch { /* the pane shows the app when it next opens */ } }
    }));
    return results;
  }

  function end(t, outcome) {
    if (t.ended) return;
    t.ended = true;
    if (trip === t) trip = null;
    t.finish(outcome);
  }

  /** What one app got from a finished trip: 'done' | 'cancelled' | 'failed' | 'timeout' | 'unavailable'. */
  function outcomeFor(outcome, app) {
    if (outcome.results) {
      const r = outcome.results[app];
      return r === undefined ? 'done' : typeof r === 'object' ? 'done' : r;
    }
    if (outcome.nothing) return 'done';
    if (outcome.denied || outcome.cancelled) return 'cancelled';
    return outcome.timeout ? 'timeout' : 'failed';
  }

  const instanceBase = url => {
    const u = new URL(url);
    const prefix = u.pathname.startsWith('/test/') ? '/test' : u.pathname.startsWith('/dev/') ? '/dev' : '';
    return u.origin + prefix;
  };

  // The four commands CalMind's and MealMind's desktop flow calls (the CalMind app's shell/appsignin.cjs), answered from the one trip.
  const page = {
    async listen(key, state) {
      if (!loopback.validState(state)) throw new Error('invalid state');
      // A second Sign in from the same page (it closed the browser tab) ends the first trip, as its own sign-in always did.
      if (trip && !trip.ended && trip.page?.key === key) { trip.pending.cancel(); end(trip, { cancelled: true }); }
      const t = await ensureTrip();
      if (t.ended) throw new Error('no sign-in is waiting');
      if (!t.launched && !t.page) t.page = { key, state, challenge: null, taken: false };
      else if (t.page?.key !== key) t.followers.add(key);
      else t.page = { key, state, challenge: null, taken: false };
      return t.pending.port;
    },
    /** true when the URL was this page's own sign-in and the trip has it; false when the caller should just open it. */
    async open(key, url) {
      if (!loopback.checkUrl(url, origin)) throw new Error('not an account page');
      const t = trip && !trip.ended ? trip : null;
      if (!t) return false;
      if (t.followers.has(key)) return true; // the browser is already open for every app
      if (t.page?.key !== key || t.launched) return false;
      const u = new URL(url);
      const q = u.searchParams;
      const ours = q.get('redirect_uri') === t.redirect && q.get('state') === t.page.state;
      if (!ours) return false;
      const path = u.pathname.replace(/^\/(?:test|dev)(?=\/)/, '');
      if (path === '/account/app/' && q.get('app') === key && q.get('code_challenge_method') === 'S256' && challengeOk(q.get('code_challenge'))
        && [...q.keys()].length === 5) {
        t.page.challenge = q.get('code_challenge');
        await launch(t, instanceBase(url));
      } else {
        // Another way to the same return ("Forgot password?": the account page first): that page goes as it is, for this app.
        t.page.challenge = 'raw';
        t.launched = true;
        t.ready = Promise.resolve();
        t.entries = [[key, { state: t.page.state, challenge: 'raw' }]];
        try { await openExternal(url); } catch { t.pending.cancel(); end(t, { error: true }); throw new Error('could not open the browser'); }
        void run(t);
      }
      return true;
    },
    async wait(key) {
      const t = trip && !trip.ended ? trip : null;
      if (!t) throw new Error('no sign-in is waiting');
      if (t.page?.key === key && !t.page.taken) {
        const me = t.page;
        me.taken = true;
        const outcome = await t.done;
        if (outcome.timeout) throw new Error('timeout');
        if (outcome.results && me.challenge && typeof outcome.results[key] === 'object') {
          // After receiving its code, the pane may still be redeeming it when Sign Out reaches it.
          if (signingOut) return null;
          hint('signedIn', key, true);
          hint('signOut', key, false);
          return pageAnswer(outcome.results[key], me.state);
        }
        if (outcome.results && outcome.results[key] === 'unavailable') return pageAnswer({ word: 'temporarily_unavailable' }, me.state);
        if (outcome.denied) return pageAnswer({ word: 'access_denied' }, me.state);
        if (outcome.error && outcome.word && outcome.word !== 'browser') return pageAnswer({ word: outcome.word }, me.state);
        if (outcome.results) return null; // a page that joined without its own challenge takes its session on reload
        if (outcome.cancelled || outcome.nothing) return null;
        throw new Error('the sign-in stopped');
      }
      if (t.followers.has(key)) {
        t.followers.delete(key);
        const outcome = await t.done;
        if (outcome.timeout) throw new Error('timeout');
        return null; // its session (if any) waits for signin_suite_take
      }
      throw new Error('no sign-in is waiting');
    },
    async cancel(key) {
      const t = trip && !trip.ended ? trip : null;
      if (!t) return;
      if (t.page?.key === key) { t.pending.cancel(); end(t, { cancelled: true }); }
      else t.followers.delete(key);
    },
  };

  async function signOut() {
    const active = trip ?? await starting?.catch(() => null);
    if (active && !active.ended) { active.pending.cancel(); end(active, { cancelled: true }); }
    const ending = [...held].map(([key, session]) => revoke(key, session));
    held.clear();
    for (const key of PAGE_APPS) {
      if (!apps.includes(key)) continue;
      const waits = signoutWaits.get(key);
      signoutWaits.delete(key);
      // An open page signs out now. A page that already received a code signs out when it finishes redeeming it.
      for (const resolve of waits ?? []) resolve('signout');
      hint('signOut', key, !atGate.has(key) || hints.signedIn.includes(key));
      hint('signedIn', key, false);
      try { onSignedOut(key); } catch { /* it signs out when it next asks */ }
    }
    // A native redemption may still be writing its cookie. Clear and revoke after that write, before another trip.
    await Promise.allSettled(redemptions);
    const natives = apps.filter(app => !PAGE_APPS.includes(app));
    await Promise.all(natives.map(async app => {
      try { await signOutNative(app); } catch { /* its page shows signed out after the cookie is gone */ }
      try { onSignedOut(app); } catch { /* nothing to show */ }
    }));
    await Promise.all(ending);
  }

  return {
    page,
    /** Start (or join) the one trip for `app` ('planmind', 'taskmind', or null for every app that is signed out: "Sign In
     *  to MindSuite…"). A second ask from the same one (it closed the browser tab) ends that trip and opens a new one; a
     *  trip already out without `app` is waited out, then `app` gets its own. */
    async request(app = null) {
      const who = app ?? '*';
      for (;;) {
        const t = await ensureTrip();
        if (t.ended) return answer(await t.done);
        if (t.launched) {
          try { await t.ready; } catch { /* it ended */ }
          if (t.ended) return answer(await t.done);
          if (t.askers.has(who)) { t.pending.cancel(); end(t, { cancelled: true }); continue; }
          if (app !== null && !t.entries.some(([key]) => key === app)) { await t.done; continue; }
          t.askers.add(who);
        } else {
          t.askers.add(who);
          // A page that listened but never opened its page joins as a follower.
          if (t.page && !t.page.challenge) { t.followers.add(t.page.key); t.page = null; }
          await launch(t, origin, { ask: app });
        }
        return answer(await t.done);
      }
      function answer(outcome) {
        return app === null ? (outcome.results ? 'done' : outcomeFor(outcome, '')) : outcomeFor(outcome, app);
      }
    },
    /** A CalMind or MealMind sign-in card asks: the session MindSuite holds for it (once), or null. */
    take(key) {
      if (!PAGE_APPS.includes(key)) return null;
      const s = held.get(key);
      held.delete(key);
      hint('signOut', key, false);
      if (s) { atGate.delete(key); hint('signedIn', key, true); return s; }
      atGate.add(key);
      hint('signedIn', key, false);
      return null;
    },
    /** A signed-in CalMind or MealMind waits here for "Sign Out of MindSuite"; it answers 'signout' at once when one is owed. */
    signoutWait(key) {
      if (!PAGE_APPS.includes(key)) return Promise.resolve(null);
      if (hints.signOut.includes(key)) { hint('signOut', key, false); hint('signedIn', key, false); return Promise.resolve('signout'); }
      // Only a signed-in page waits here: remember it (a session from before the one sign-in included), and end any
      // session MindSuite held for it, so its own Log out stays out.
      atGate.delete(key);
      hint('signedIn', key, true);
      const extra = held.get(key);
      held.delete(key);
      if (extra) revoke(key, extra);
      return new Promise(resolve => {
        if (!signoutWaits.has(key)) signoutWaits.set(key, new Set());
        signoutWaits.get(key).add(resolve);
      });
    },
    /** "Sign Out of MindSuite": every app's credential ends; a page that is not open signs out when it next opens. */
    signOutAll() {
      if (!signingOut) signingOut = Promise.resolve().then(signOut).finally(() => { signingOut = null; });
      return signingOut;
    },
    dispose() {
      if (trip && !trip.ended) { trip.pending.cancel(); end(trip, { cancelled: true }); }
      for (const waits of signoutWaits.values()) for (const resolve of waits) resolve(null);
      signoutWaits.clear();
      for (const [key, s] of held) revoke(key, s);
      held.clear();
    },
    get busy() { return Boolean(trip && !trip.ended); },
  };
}

module.exports = { PAGE_APPS, SUITE_APPS, createSuiteSignin, parseReturn, redeemAtApi, revokeAtApi, tripUrl };
