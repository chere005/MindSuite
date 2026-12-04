'use strict';

// MindSuite's one sign-in (suite-signin.cjs) with a fake system browser that plays the site's /account/app/: it reads the
// request, makes one code per app bound to that app's challenge, and comes back to the real loopback listener. The fake
// redeemers check each verifier against its own challenge, as the site does. Nothing leaves 127.0.0.1.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createHash, randomBytes } = require('node:crypto');
const { createSuiteSignin, parseReturn, redeemAtApi, revokeAtApi, tripUrl, SUITE_APPS } = require('../suite-signin.cjs');
// The sign-in commands are the CalMind app's (MindSuite loads them from the staged CalMind app); its source here.
const { CHANNEL, installAppSignin } = require('../../CalMind/apps/desktop/shell/appsignin.cjs');

const ORIGIN = 'https://seancheren.com';
const s256 = v => createHash('sha256').update(v).digest('base64url');
const b64 = () => randomBytes(32).toString('base64url');
const hit = (port, query) => new Promise(resolve => {
  http.get(`http://127.0.0.1:${port}/signin?${query}`, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); })
    .on('error', () => resolve(0));
});

/** The site: remembers each code's app, challenge and return address; `answer` decides what the browser does. */
function fakeSite({ answer = 'continue', hold = [] } = {}) {
  const codes = new Map(), trips = [];
  async function openExternal(url) {
    const u = new URL(url);
    assert.equal(u.origin, ORIGIN);
    assert.equal(u.pathname, '/account/app/');
    const q = u.searchParams;
    const redirect = q.get('redirect_uri');
    const port = Number(new URL(redirect).port);
    const apps = q.has('apps') ? q.get('apps').split(',') : [q.get('app')];
    const state = app => (q.has('apps') ? q.get(`state_${app}`) : q.get('state'));
    const challenge = app => (q.has('apps') ? q.get(`code_challenge_${app}`) : q.get('code_challenge'));
    trips.push({ apps, url });
    if (answer === 'never') return;
    setImmediate(async () => {
      let back;
      if (answer === 'cancel') {
        back = q.has('apps') ? ['error=access_denied', ...apps.map(a => `state_${a}=${state(a)}`)].join('&') : `error=access_denied&state=${state(apps[0])}`;
      } else {
        const parts = apps.map(app => {
          if (hold.includes(app)) return `error_${app}=temporarily_unavailable&state_${app}=${state(app)}`;
          const code = randomBytes(32).toString('hex');
          codes.set(code, { app, challenge: challenge(app), redirect });
          return q.has('apps') ? `code_${app}=${code}&state_${app}=${state(app)}` : `code=${code}&state=${state(app)}`;
        });
        back = parts.join('&');
      }
      // A stray return first: another state never ends the wait.
      assert.equal(await hit(port, 'code=' + 'a'.repeat(64) + '&state=' + 'x'.repeat(43)), 400);
      assert.equal(await hit(port, back), 200);
    });
  }
  /** One attempt per code, bound to its app, challenge and return address. */
  function redeem(app, code, verifier, redirect) {
    const row = codes.get(code);
    codes.delete(code);
    return Boolean(row && row.app === app && row.challenge === s256(verifier) && row.redirect === redirect);
  }
  return { openExternal, redeem, trips, codes };
}

function setup({ site = fakeSite(), signedIn = {}, limitMs = 5000, saved = null, beforeRedeem = null } = {}) {
  const calls = { native: [], page: [], signedIn: [], signedOut: [], nativeOut: [], revoked: [] };
  let memory = saved;
  const suite = createSuiteSignin({
    origin: ORIGIN, openExternal: site.openExternal, limitMs,
    signedIn: async app => signedIn[app] === true,
    redeemNative: async (app, code, verifier, redirect) => {
      calls.native.push(app);
      if (!site.redeem(app, code, verifier, redirect)) return 'failed';
      if (beforeRedeem) await beforeRedeem(app);
      signedIn[app] = true;
      return 'done';
    },
    redeemPage: async (app, code, verifier, redirect) => {
      calls.page.push(app);
      if (beforeRedeem) await beforeRedeem(app);
      return site.redeem(app, code, verifier, redirect) ? { token: randomBytes(32).toString('hex'), username: 'alex' } : null;
    },
    signOutNative: async app => { calls.nativeOut.push(app); signedIn[app] = false; return true; },
    revokePage: async (app, token) => { assert.match(token, /^[0-9a-f]{64}$/); calls.revoked.push(app); },
    onSignedIn: (app, how) => calls.signedIn.push([app, how.atGate]),
    onSignedOut: app => calls.signedOut.push(app),
    memory: { load: () => memory, save: value => { memory = value; } },
  });
  return { suite, site, calls, signedIn, memory: () => memory };
}

/** CalMind's page flow (appsignin.ts signInThroughAccount) through the page commands. */
async function pageSignIn(suite, key) {
  const verifier = b64(), state = b64();
  const port = await suite.page.listen(key, state);
  const redirect = `http://127.0.0.1:${port}/signin`;
  const url = `${ORIGIN}/account/app/?app=${key}&redirect_uri=${encodeURIComponent(redirect)}&state=${state}&code_challenge=${s256(verifier)}&code_challenge_method=S256`;
  assert.equal(await suite.page.open(key, url), true, 'the page\'s own sign-in becomes the trip');
  return { verifier, state, redirect, answer: suite.page.wait(key) };
}

test('one browser trip and one Continue sign in CalMind, MealMind, PlanMind and TaskMind', async () => {
  const { suite, site, calls, signedIn } = setup();
  // MealMind's card is up and asked first: nothing is held for it yet.
  assert.equal(suite.take('mealmind'), null);
  const cal = await pageSignIn(suite, 'calmind');
  const plan = suite.request('planmind');
  const task = suite.request('taskmind');
  const query = await cal.answer;
  assert.equal(site.trips.length, 1, 'one browser trip');
  assert.deepEqual(site.trips[0].apps, SUITE_APPS, 'naming every account app');
  const m = /^code=([0-9a-f]{64})&state=(.+)$/.exec(query);
  assert.ok(m && m[2] === cal.state, 'CalMind\'s signin_wait gets its own code and state');
  assert.ok(site.redeem('calmind', m[1], cal.verifier, cal.redirect), 'and the page redeems it with its own verifier');
  assert.deepEqual([await plan, await task], ['done', 'done'], 'PlanMind and TaskMind from the same trip');
  assert.deepEqual(calls.native.sort(), ['planmind', 'taskmind']);
  assert.ok(signedIn.planmind && signedIn.taskmind);
  assert.deepEqual(calls.page, ['mealmind'], 'MindSuite redeemed MealMind\'s code itself');
  assert.deepEqual(calls.signedIn.find(([a]) => a === 'mealmind'), ['mealmind', true], 'the waiting MealMind card is told (and reloaded)');
  const meal = suite.take('mealmind');
  assert.ok(meal && /^[0-9a-f]{64}$/.test(meal.token) && meal.username === 'alex', 'MealMind takes its session');
  assert.equal(suite.take('mealmind'), null, 'once');
  assert.equal(suite.take('calmind'), null, 'nothing is held for the page that redeemed its own code');
  assert.equal(site.codes.size, 0, 'every code was redeemed');
});

test('a late pane: one that asks after the trip takes what it left; a sign-in with nothing held runs one more trip for what is signed out', async () => {
  const signedIn = {};
  const { suite, site } = setup({ signedIn });
  assert.equal(await suite.request(null), 'done', 'Sign In to MindSuite…');
  assert.equal(site.trips.length, 1);
  assert.ok(suite.take('calmind'), 'CalMind opened later takes its session');
  assert.ok(suite.take('mealmind'), 'and so does MealMind');
  // TaskMind signed out on its own; PlanMind is still in. Its Sign in names only what is signed out.
  signedIn.taskmind = false;
  assert.equal(suite.take('calmind'), null); // CalMind's card is up again (it signed out on its own)
  assert.equal(await suite.request('taskmind'), 'done');
  assert.equal(site.trips.length, 2);
  assert.deepEqual(site.trips[1].apps, ['calmind', 'taskmind'], 'only the apps that are signed out');
  assert.ok(suite.take('calmind'));
});

test('a pane that asks while the trip is out joins it: no second browser, and its card takes the session', async () => {
  const site = fakeSite({ answer: 'never' });
  const { suite } = setup({ site, limitMs: 400 });
  const cal = await pageSignIn(suite, 'calmind');
  const state = b64();
  await suite.page.listen('mealmind', state);
  assert.equal(await suite.page.open('mealmind', `${ORIGIN}/account/app/?app=mealmind&state=${state}`), true, 'its page is not opened again');
  const meal = suite.page.wait('mealmind');
  await assert.rejects(cal.answer, /timeout/, 'the browser that never comes back times out');
  await assert.rejects(meal, /timeout/);
  assert.equal(site.trips.length, 1);
  assert.equal(suite.busy, false);
});

test('Cancel in the browser reaches every app; a cancel in the pane ends the trip', async () => {
  const { suite } = setup({ site: fakeSite({ answer: 'cancel' }) });
  const cal = await pageSignIn(suite, 'calmind');
  const plan = suite.request('planmind');
  assert.equal(await cal.answer, `error=access_denied&state=${cal.state}`, 'the page reads its own cancel');
  assert.equal(await plan, 'cancelled');
  const quiet = setup({ site: fakeSite({ answer: 'never' }) });
  const again = await pageSignIn(quiet.suite, 'calmind');
  const task = quiet.suite.request('taskmind');
  await quiet.suite.page.cancel('calmind');
  assert.equal(await again.answer, null);
  assert.equal(await task, 'cancelled');
});

test('a second Sign in from the same page ends the first trip and starts a new one', async () => {
  let n = 0;
  const site = fakeSite();
  const lazy = { ...site, openExternal: async url => { n += 1; if (n > 1) await site.openExternal(url); } };
  const { suite } = setup({ site: lazy });
  const first = await pageSignIn(suite, 'calmind');
  const second = await pageSignIn(suite, 'calmind');
  assert.equal(await first.answer, null, 'the first wait ends');
  assert.match(await second.answer, new RegExp(`^code=[0-9a-f]{64}&state=${second.state}$`));
  assert.equal(n, 2);
});

test('the browser that never comes back times out for everyone', async () => {
  const { suite } = setup({ site: fakeSite({ answer: 'never' }), limitMs: 200 });
  assert.equal(await suite.request('planmind'), 'timeout');
  assert.equal(suite.busy, false);
});

test('an app the instance holds comes back unavailable; the others still sign in', async () => {
  const { suite } = setup({ site: fakeSite({ hold: ['taskmind'] }) });
  const cal = await pageSignIn(suite, 'calmind');
  const task = suite.request('taskmind');
  assert.match(await cal.answer, /^code=/);
  assert.equal(await task, 'unavailable');
});

test('Sign Out of MindSuite: the open pages sign out now, the others when they next open, PlanMind and TaskMind are ended', async () => {
  const { suite, calls, memory } = setup();
  await suite.request(null);
  assert.ok(suite.take('calmind'));
  const calWait = suite.signoutWait('calmind');
  await suite.signOutAll();
  assert.equal(await calWait, 'signout', 'the open CalMind signs out');
  assert.deepEqual(calls.nativeOut.sort(), ['planmind', 'taskmind']);
  assert.deepEqual(calls.signedOut.sort(), ['calmind', 'mealmind', 'planmind', 'taskmind']);
  assert.equal(suite.take('mealmind'), null, 'the session MindSuite held for MealMind is gone');
  assert.deepEqual(calls.revoked, ['mealmind'], 'and ended at the API, not only forgotten');
  assert.equal(suite.take('calmind'), null, 'CalMind signed out: its card is up');
  assert.deepEqual(memory().signOut, [], 'a card that asked owes nothing');
  // A MealMind that was signed in but not open owes a sign-out, kept across a restart.
  const later = setup();
  await later.suite.request(null);
  assert.ok(later.suite.take('mealmind'));
  await later.suite.signOutAll();
  assert.deepEqual(later.memory().signOut, ['calmind', 'mealmind'], 'CalMind too: nothing says its card is up');
  const restarted = setup({ saved: later.memory() });
  assert.equal(await restarted.suite.signoutWait('mealmind'), 'signout', 'it signs out when it next opens');
  assert.deepEqual(restarted.memory().signOut, ['calmind'], 'CalMind still owes it until it opens');
});

test('Sign Out revokes credentials from a browser approval already being redeemed', async () => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const waiting = new Set(SUITE_APPS);
  const { suite, calls, signedIn, site } = setup({
    beforeRedeem: app => {
      waiting.delete(app);
      if (!waiting.size) started.resolve();
      return release.promise;
    },
  });
  const signingIn = suite.request();
  await started.promise;
  const signingOut = suite.signOutAll();
  assert.equal(await signingIn, 'cancelled');
  const signingInAgain = suite.request();
  await new Promise(resolve => setImmediate(resolve));
  const tripsBeforeSignOut = site.trips.length;
  release.resolve();
  await signingOut;
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(signedIn, { planmind: false, taskmind: false }, 'neither native cookie survives');
  assert.deepEqual(calls.revoked.sort(), ['calmind', 'mealmind'], 'late tokens are revoked without handing them to a pane');
  assert.deepEqual(calls.signedIn, [], 'the cancelled trip does not show a signed-in pane');
  assert.equal(suite.take('calmind'), null);
  assert.equal(suite.take('mealmind'), null);
  assert.equal(tripsBeforeSignOut, 1, 'a fresh sign-in waits until sign-out finishes');
  assert.equal(await signingInAgain, 'done');
  assert.deepEqual(signedIn, { planmind: true, taskmind: true });
});

test('Sign Out also reaches the page redeeming its own code', async () => {
  const { suite, memory } = setup();
  assert.equal(suite.take('calmind'), null, 'CalMind starts on its sign-in card');
  const cal = await pageSignIn(suite, 'calmind');
  assert.match(await cal.answer, /^code=/, 'CalMind is responsible for redeeming the code');
  await suite.signOutAll();
  assert.ok(memory().signOut.includes('calmind'));
  assert.equal(await suite.signoutWait('calmind'), 'signout', 'the pane signs out when its code redemption finishes');
});

test('the return is judged strictly', () => {
  const entries = [['calmind', { state: 'a'.repeat(43), challenge: 'A'.repeat(43) }], ['planmind', { state: 'b'.repeat(43), challenge: 'B'.repeat(43) }]];
  const c = 'e'.repeat(64), p = 'f'.repeat(64), sa = 'a'.repeat(43), sb = 'b'.repeat(43);
  assert.deepEqual(parseReturn(`code_calmind=${c}&state_calmind=${sa}&code_planmind=${p}&state_planmind=${sb}`, entries), { codes: { calmind: c, planmind: p }, errors: {} });
  assert.deepEqual(parseReturn(`code_calmind=${c}&state_calmind=${sa}&error_planmind=temporarily_unavailable&state_planmind=${sb}`, entries), { codes: { calmind: c }, errors: { planmind: 'temporarily_unavailable' } });
  assert.deepEqual(parseReturn(`error=access_denied&state_calmind=${sa}&state_planmind=${sb}`, entries), { denied: true });
  for (const bad of [
    `code_calmind=${c}&state_calmind=${sa}`,
    `code_calmind=${c}&state_calmind=${sb}&code_planmind=${p}&state_planmind=${sb}`,
    `code_calmind=${c}&state_calmind=${sa}&code_planmind=${p}&state_planmind=${sb}&x=1`,
    `code_calmind=${c}&state_calmind=${sa}&code_calmind=${c}&state_planmind=${sb}`,
    `code_calmind=${c.toUpperCase()}&state_calmind=${sa}&code_planmind=${p}&state_planmind=${sb}`,
    `code_calmind=${c}&state_calmind=${sa}&code_planmind=${p}&state_planmind=${sb}#x`,
    `error=access_denied&state_calmind=${sa}`,
    '',
  ]) assert.equal(parseReturn(bad, entries), null, bad);
  const url = new URL(tripUrl(ORIGIN, 'http://127.0.0.1:5000/signin', entries));
  assert.deepEqual([...url.searchParams.keys()], ['apps', 'redirect_uri', 'state_calmind', 'code_challenge_calmind', 'state_planmind', 'code_challenge_planmind', 'code_challenge_method']);
  assert.equal(url.searchParams.get('apps'), 'calmind,planmind');
  assert.equal(new URL(tripUrl(ORIGIN, 'http://127.0.0.1:5000/signin', entries.slice(0, 1))).searchParams.get('app'), 'calmind', 'one app is the single-app request');
});

test('MindSuite redeems CalMind and MealMind at their API exactly as the page does', async () => {
  const sent = [];
  const post = async (url, body) => { sent.push([url, JSON.parse(body)]); return { status: 200, body: JSON.stringify({ ok: true, token: 'c'.repeat(64), username: 'alex' }) }; };
  assert.deepEqual(await redeemAtApi(ORIGIN, 'mealmind', 'd'.repeat(64), 'v'.repeat(43), 'http://127.0.0.1:5000/signin', { post }), { token: 'c'.repeat(64), username: 'alex' });
  assert.deepEqual(sent[0], [`${ORIGIN}/calmind/api/index.php`, { action: 'signin_redeem', code: 'd'.repeat(64), code_verifier: 'v'.repeat(43), redirect_uri: 'http://127.0.0.1:5000/signin', space: 'chef' }]);
  await redeemAtApi(ORIGIN, 'calmind', 'd'.repeat(64), 'v'.repeat(43), 'r', { post });
  assert.equal('space' in sent[1][1], false, 'CalMind names no space');
  assert.equal(await redeemAtApi(ORIGIN, 'planmind', 'd'.repeat(64), 'v', 'r', { post }), null, 'not a page app');
  assert.equal(await redeemAtApi(ORIGIN, 'calmind', 'd'.repeat(64), 'v', 'r', { post: async () => ({ status: 400, body: '{}' }) }), null);
  assert.equal(await redeemAtApi(ORIGIN, 'calmind', 'd'.repeat(64), 'v', 'r', { post: async () => ({ status: 200, body: '{"ok":true,"token":"x","username":"a"}' }) }), null);
});

test('the views reach the one sign-in only through their own key (appsignin.cjs with `suite`)', async () => {
  const handlers = new Map();
  const views = { calmind: { mainFrame: {} }, mealmind: { mainFrame: {} } };
  const { suite } = setup();
  installAppSignin({ handle: (c, fn) => handlers.set(c, fn) }, { apps: { calmind: 'CalMind', mealmind: 'MealMind' }, origin: ORIGIN, view: k => views[k], openExternal: async () => {}, suite });
  const call = (key, cmd, args, frame) => handlers.get(CHANNEL)({ sender: views[key], senderFrame: frame ?? views[key].mainFrame }, cmd, args);
  assert.deepEqual(await call('mealmind', 'signin_suite_take'), { ok: true, value: null });
  await suite.request(null);
  assert.deepEqual(await call('calmind', 'signin_suite_take', {}, {}), { ok: false, error: 'unavailable' }, 'a subframe gets nothing');
  const got = await call('mealmind', 'signin_suite_take');
  assert.equal(got.ok, true);
  assert.equal(got.value.username, 'alex', 'MealMind gets MealMind\'s');
  assert.deepEqual(await call('mealmind', 'signin_suite_take'), { ok: true, value: null });
  assert.deepEqual(await call('calmind', 'nope'), { ok: false, error: 'unavailable' });
  const waiting = call('calmind', 'signin_signout_wait');
  await suite.signOutAll();
  assert.deepEqual(await waiting, { ok: true, value: 'signout' });
});

test('a CalMind that is signed in is left out of the trip, so its own Log out stays out (and Sign In to MindSuite… replaces nothing)', async () => {
  const signedIn = { planmind: true };
  const { suite, site, calls } = setup({ signedIn });
  void suite.signoutWait('calmind'); // CalMind's pane is open and signed in (a session from before this update)
  assert.equal(await suite.request(null), 'done', 'Sign In to MindSuite…');
  assert.deepEqual(site.trips[0].apps, ['mealmind', 'taskmind'], 'neither the signed-in CalMind nor the signed-in PlanMind');
  assert.deepEqual(calls.native, ['taskmind'], 'PlanMind\'s cookie is not replaced');
  assert.equal(suite.take('calmind'), null, 'CalMind\'s own Log out lands on its card with nothing held');
});

test('a session held for a pane that turns out to be signed in is revoked, never handed to it later', async () => {
  const { suite, calls } = setup();
  assert.equal(await suite.request(null), 'done');
  void suite.signoutWait('calmind'); // CalMind opens: it was signed in all along
  await new Promise(setImmediate);
  assert.deepEqual(calls.revoked, ['calmind'], 'the extra session ends at the API');
  assert.equal(suite.take('calmind'), null, 'its later Log out does not sign it back in');
  assert.ok(suite.take('mealmind'), 'MealMind, opened at its card, still takes its session');
});

test('Sign Out of MindSuite reaches a CalMind whose pane is not open, whatever this MindSuite remembered', async () => {
  // Signed in before this update: no hints at all, and the pane not opened this run.
  const fresh = setup();
  await fresh.suite.signOutAll();
  const next = setup({ saved: fresh.memory() });
  assert.equal(await next.suite.signoutWait('calmind'), 'signout', 'it signs out when it next opens');
  // Opened signed in once, then its pane went away: a later run's Sign Out still reaches it.
  const first = setup();
  void first.suite.signoutWait('mealmind');
  first.suite.dispose();
  const second = setup({ saved: first.memory() });
  await second.suite.signOutAll();
  const third = setup({ saved: second.memory() });
  assert.equal(await third.suite.signoutWait('mealmind'), 'signout');
  // A card that is up owes nothing: a later password sign-in stays in.
  const gate = setup();
  assert.equal(gate.suite.take('calmind'), null);
  await gate.suite.signOutAll();
  assert.equal(gate.memory().signOut.includes('calmind'), false);
});

test('the app that asks is never left out: a stale PlanMind cookie still gets a real sign-in', async () => {
  const signedIn = { planmind: true, taskmind: true, calmind: true };
  const { suite, site, calls } = setup({ signedIn });
  assert.equal(await suite.request('planmind'), 'done');
  assert.ok(site.trips[0].apps.includes('planmind'), 'the trip names PlanMind');
  assert.ok(calls.native.includes('planmind'), 'and its code is redeemed');
  // A trip a page launched without PlanMind (its cookie looked live then): PlanMind's Sign in runs its own trip after it.
  const late = setup({ signedIn: { planmind: true } });
  const cal = await pageSignIn(late.suite, 'calmind');
  const plan = late.suite.request('planmind');
  assert.match(await cal.answer, /^code=/);
  assert.equal(await plan, 'done');
  assert.equal(late.site.trips.length, 2);
  assert.equal(late.site.trips[0].apps.includes('planmind'), false);
  assert.ok(late.site.trips[1].apps.includes('planmind'));
  assert.ok(late.calls.native.includes('planmind'));
});

test('a second Sign in from PlanMind ends its trip and opens the browser again', async () => {
  let n = 0;
  const site = fakeSite();
  const lazy = { ...site, openExternal: async url => { n += 1; if (n > 1) await site.openExternal(url); } };
  const { suite } = setup({ site: lazy });
  const first = suite.request('planmind');
  await new Promise(r => setTimeout(r, 20));
  const second = suite.request('planmind');
  assert.equal(await first, 'cancelled', 'the first wait ends');
  assert.equal(await second, 'done');
  assert.equal(n, 2, 'a second browser trip');
  // So does a second Sign In to MindSuite…
  let m = 0;
  const lazy2 = { ...fakeSite(), openExternal: async url => { m += 1; if (m > 1) await site.openExternal(url); } };
  const again = setup({ site: lazy2 });
  const a = again.suite.request(null);
  await new Promise(r => setTimeout(r, 20));
  const b = again.suite.request(null);
  assert.equal(await a, 'cancelled');
  assert.equal(await b, 'done');
  assert.equal(m, 2);
});

test('a held session MindSuite will not hand over ends with the API\'s logout for that token', async () => {
  const sent = [];
  const post = async (url, body, opts) => { sent.push([url, JSON.parse(body), opts.headers]); return { status: 200, body: '{"ok":true}' }; };
  assert.equal(await revokeAtApi(ORIGIN, 'mealmind', 'c'.repeat(64), { post }), true);
  assert.deepEqual(sent[0], [`${ORIGIN}/calmind/api/index.php`, { action: 'logout', space: 'chef' }, { Authorization: `Bearer ${'c'.repeat(64)}` }]);
  assert.equal(await revokeAtApi(ORIGIN, 'planmind', 'c'.repeat(64), { post }), false);
  assert.equal(await revokeAtApi(ORIGIN, 'calmind', 'x', { post }), false);
  assert.equal(sent.length, 1);
});
