'use strict';

// PlanMind and TaskMind panes' system-browser sign-in (native-signin.cjs): the Rust protocol tests of the
// retired Tauri sign-in plugin (tauri-plugin-mind-signin's protocol.rs) and the retired shells' navigation tables (lib.rs; both
// in git history), case for case, then a whole sign-in with a fake browser (it drives the real loopback listener), a fake session.php and a
// fake cookie store. Nothing reaches the network beyond 127.0.0.1.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const ns = require('../native-signin.cjs');
const { checkUrl } = require('../signin-loopback.cjs');

const { Nav } = ns;
const STATE = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ';
const REDIRECT = 'com.seancheren.planmind:/signin';

test('s256 matches RFC 7636 appendix B', () => {
  assert.equal(ns.s256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('PKCE values are 43 characters of base64url and fresh', () => {
  const a = ns.newPkce(), b = ns.newPkce();
  for (const v of [a.verifier, a.challenge, a.state]) assert.match(v, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(a.challenge, ns.s256(a.verifier));
  assert.notEqual(a.verifier, b.verifier);
  assert.notEqual(a.state, b.state);
  assert.notEqual(a.verifier, a.state);
});

test('the authorize address carries the five parameters encoded, and the browser check allows it', () => {
  const u = ns.authorizeUrl('https://seancheren.com', 'planmind', REDIRECT, STATE, 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  assert.equal(u, 'https://seancheren.com/account/app/?app=planmind&redirect_uri=com.seancheren.planmind%3A%2Fsignin&state=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256');
  assert.equal(new URL(u).searchParams.get('redirect_uri'), REDIRECT);
  const desktop = ns.authorizeUrl('https://seancheren.com', 'taskmind', ns.loopbackRedirect(51234), STATE, STATE);
  assert.ok(checkUrl(desktop, 'https://seancheren.com'), desktop);
});

test('origins and returns', () => {
  assert.equal(ns.originOf('https://seancheren.com/PlanMind/'), 'https://seancheren.com');
  assert.equal(ns.originOf('http://127.0.0.1:5187/PlanMind/'), 'http://127.0.0.1:5187');
  assert.equal(ns.loopbackRedirect(40001), 'http://127.0.0.1:40001/signin');
  assert.equal(ns.statusPage('https://x.example', 'planmind', 'waiting'), 'https://x.example/account/app/native.php?app=planmind&status=waiting');
});

test('a good callback gives the code', () => {
  const code = '0123456789abcdef'.repeat(4);
  assert.deepEqual(ns.parseCallback(`${REDIRECT}?code=${code}&state=${STATE}`, REDIRECT, STATE), { kind: 'code', code });
  assert.deepEqual(ns.parseCallback(`${REDIRECT}?state=${STATE}&code=${code}`, REDIRECT, STATE), { kind: 'code', code });
  const lb = ns.loopbackRedirect(40001);
  assert.deepEqual(ns.parseCallback(`${lb}?code=${code}&state=${STATE}`, lb, STATE), { kind: 'code', code });
  assert.deepEqual(ns.parseCallback(`${REDIRECT}?error=access_denied&state=${STATE}`, REDIRECT, STATE), { kind: 'denied' });
});

test('every other callback is invalid', () => {
  const code = '0123456789abcdef'.repeat(4);
  const ok = `code=${code}&state=${STATE}`;
  for (const bad of [
    `com.seancheren.taskmind:/signin?${ok}`, `com.seancheren.planmind://signin?${ok}`, `com.seancheren.planmind:/signin/?${ok}`,
    `com.seancheren.planmind:/signinx?${ok}`, `${REDIRECT}?${ok}#frag`, `${REDIRECT}#?${ok}`,
    `${REDIRECT}?code=${code}&state=${'x'.repeat(43)}`, `${REDIRECT}?code=${code}&state=${STATE}x`, `${REDIRECT}?code=${code}`,
    `${REDIRECT}?code=${code.slice(0, 63)}&state=${STATE}`, `${REDIRECT}?code=${code.toUpperCase()}&state=${STATE}`,
    `${REDIRECT}?code=${code}&code=${code}&state=${STATE}`, `${REDIRECT}?code=${code}&state=${STATE}&state=${STATE}`,
    `${REDIRECT}?code=${code}&error=x&state=${STATE}`, `${REDIRECT}?code=${code}&state=${STATE}&extra=1`,
    `${REDIRECT}?code=${code}&state=${STATE}&flag`, `${REDIRECT}?error=&state=${STATE}`, REDIRECT, `${REDIRECT}?`,
    `http://127.0.0.1:40002/signin?${ok}`, '',
  ]) assert.deepEqual(ns.parseCallback(bad, REDIRECT, STATE), { kind: 'invalid' }, bad);
  assert.deepEqual(ns.parseCallback(`http://127.0.0.1:40002/signin?${ok}`, ns.loopbackRedirect(40001), STATE), { kind: 'invalid' });
});

test('the redemption body is the three fields', () => {
  assert.deepEqual(JSON.parse(ns.redemptionBody('c', 'v', REDIRECT)), { code: 'c', verifier: 'v', redirect_uri: REDIRECT });
});

const reply = (app, cookie, path, token) => JSON.stringify({ ok: true, app, cookie, path, token });

test('only this pane\'s credential is accepted', () => {
  const token = 'ab'.repeat(32);
  assert.deepEqual(ns.checkReply(reply('planmind', 'MSSESS_APP_planmind', '/PlanMind/', token), 'planmind', '/PlanMind/'),
    { cookie: 'MSSESS_APP_planmind', token, path: '/PlanMind/' });
  assert.ok(ns.checkReply(reply('taskmind', 'MSSESS_TEST_APP_taskmind', '/TaskMind/', token), 'taskmind', '/TaskMind/'));
  for (const [body, app, path] of [
    [reply('taskmind', 'MSSESS_APP_taskmind', '/PlanMind/', token), 'planmind', '/PlanMind/'],
    [reply('planmind', 'MSSESS_APP_taskmind', '/PlanMind/', token), 'planmind', '/PlanMind/'],
    [reply('planmind', 'MSSESS', '/PlanMind/', token), 'planmind', '/PlanMind/'],
    [reply('planmind', '_APP_planmind', '/PlanMind/', token), 'planmind', '/PlanMind/'],
    [reply('planmind', 'MS-SESS_APP_planmind', '/PlanMind/', token), 'planmind', '/PlanMind/'],
    [reply('planmind', 'MSSESS_APP_planmind', '/', token), 'planmind', '/PlanMind/'],
    [reply('taskmind', 'MSSESS_APP_taskmind', '/TaskMind/', token), 'taskmind', '/taskmind/'],
    [reply('taskmind', 'MSSESS_APP_taskmind', '/taskmind/', token), 'taskmind', '/TaskMind/'],
    [reply('planmind', 'MSSESS_APP_planmind', '/PlanMind/', 'AB'.repeat(32)), 'planmind', '/PlanMind/'],
    [reply('planmind', 'MSSESS_APP_planmind', '/PlanMind/', 'ab'.repeat(31)), 'planmind', '/PlanMind/'],
    [reply('planmind', 'MSSESS_APP_planmind', '/PlanMind/', 'ab;Path=/'), 'planmind', '/PlanMind/'],
    ['{"ok":false,"error":"x"}', 'planmind', '/PlanMind/'],
    ['not json', 'planmind', '/PlanMind/'],
    [JSON.stringify({ ok: 'true', app: 'planmind', cookie: 'MSSESS_APP_planmind', path: '/PlanMind/', token }), 'planmind', '/PlanMind/'],
  ]) assert.throws(() => ns.checkReply(body, app, path), /unusable/, `${body} for ${app} at ${path}`);
  for (const name of ns.LEGACY_COOKIES) assert.ok(!name.includes('_APP_'));
});

test('the navigation table (protocol::classify)', () => {
  for (const [startText, app] of [['https://seancheren.com/PlanMind/', 'planmind'], ['https://test.seancheren.com/taskmind/', 'taskmind']]) {
    const start = new URL(startText);
    const host = start.hostname, base = start.pathname, o = `https://${host}`;
    const cases = [
      [`${o}${base}`, Nav.Allow], [`${o}${base}?day=2026-10-30`, Nav.Allow], [`${o}${base}api.php`, Nav.Allow],
      [`${o}${base.replace(/\/+$/, '')}`, Nav.Allow],
      [`${o}/account/app/native.php?app=${app}`, Nav.Allow],
      [`${o}/account/app/native.php?app=${app}&status=waiting`, Nav.Allow],
      [`${o}/account/app/native.php?app=${app}&status=error`, Nav.Allow],
      [`${o}/account/app/native.php?app=calmind`, Nav.Deny],
      [`${o}/account/app/native.php?app=${app}&status=other`, Nav.Deny],
      [`${o}/account/app/native.php`, Nav.Deny],
      [`${o}/account/app/native.php?app=${app}#x`, Nav.Deny],
      [`${o}/account/app/session.php`, Nav.Deny],
      [`${o}/account/app/?app=${app}`, Nav.Deny],
      [`${o}/account/?native_signin=${app}`, Nav.StartSignin],
      [`${o}/account/?native_signin=calmind`, Nav.Deny],
      [`${o}/account/?native_signed_out=${app}`, Nav.ShowSignin],
      [`${o}/account/?native_signed_out=calmind`, Nav.Deny],
      [`${o}/account/?next=%2FPlanMind%2F`, Nav.ShowSignin],
      [`${o}/account/`, Nav.OpenExternal],
      [`${o}/account/?`, Nav.OpenExternal],
      [`${o}/account/?view=passkeys`, Nav.OpenExternal],
      [`${o}/account/#x`, Nav.Deny],
      [`${o}/account/?next=x#y`, Nav.Deny],
    ];
    for (const [input, want] of cases) assert.equal(ns.classify(start, app, input), want, input);
    for (const path of ['/account', '/accounts/', '/account/evil', '/account/evil/', '/account/../x', '/account/%2e%2e/x', '/account/..%2fx',
      '/account%2f', '/account%2F', '/%2faccount/', '//account/', '///account/', '/Account/', '/account//', '/account/?a=1#x', '/x/account/', '/', '/todo/']) {
      const input = `${o}${path}`;
      assert.ok(![Nav.Allow, Nav.OpenExternal, Nav.StartSignin].includes(ns.classify(start, app, input)), input);
    }
    for (const input of [
      `http://${host}/account/?native_signin=${app}`, `https://${host}:8443/account/`, `https://user@${host}/account/?native_signin=${app}`,
      `https://user:pw@${host}${base}`, `https://${host}@evil.example/account/`, `https://evil.example@${host}/account/`,
      `https://${host}.evil.example${base}`, `https://evil.example/account/?native_signin=${app}`, `https://evil.example/account/?h=${host}`,
      `http://${host}${base}`, 'not a url',
    ]) assert.equal(ns.classify(start, app, input), Nav.Deny, input);
  }
  // The other deployment's host is never reachable, nor the reverse.
  assert.equal(ns.classify('https://test.seancheren.com/PlanMind/', 'planmind', 'https://seancheren.com/PlanMind/'), Nav.Deny);
  assert.equal(ns.classify('https://seancheren.com/PlanMind/', 'planmind', 'https://test.seancheren.com/account/'), Nav.Deny);
  assert.equal(ns.classify('https://seancheren.com/taskmind/', 'taskmind', 'https://test.seancheren.com/account/'), Nav.Deny);
  // The TaskMind pane stays within the existing workspace path.
  assert.equal(ns.classify('https://seancheren.com/taskmind/', 'taskmind', 'https://seancheren.com/TaskMind/'), Nav.Deny);
  assert.equal(ns.classify('https://seancheren.com/taskmind/', 'taskmind', 'https://seancheren.com/taskmindx/'), Nav.Deny);
  // PlanMind's own table (its shell's tests): only the private https app, and the account pages never in the pane.
  const plan = 'https://seancheren.com/PlanMind/';
  for (const input of ['http://seancheren.com/PlanMind/', 'https://seancheren.com/', 'https://evil.example/PlanMind/',
    'https://seancheren.com.evil.example/PlanMind/', 'https://seancheren.com:8443/PlanMind/', 'https://user@seancheren.com/PlanMind/',
    'https://seancheren.com/PlanMind/../status/', 'https://test.seancheren.com/PlanMind/']) {
    assert.notEqual(ns.classify(plan, 'planmind', input), Nav.Allow, input);
  }
  assert.equal(ns.classify(plan, 'planmind', 'https://seancheren.com/account/?native_signin=taskmind'), Nav.Deny);
  assert.equal(ns.classify(plan, 'planmind', 'https://seancheren.com/account/app/native.php?app=taskmind'), Nav.Deny);
  assert.equal(ns.classify('https://seancheren.com/taskmind/', 'taskmind', 'https://seancheren.com/account/app/native.php?app=planmind'), Nav.Deny);
  // A local preview keeps its own port.
  assert.equal(ns.classify('http://127.0.0.1:5187/PlanMind/', 'planmind', 'http://127.0.0.1:5187/account/?native_signin=planmind'), Nav.StartSignin);
  assert.equal(ns.classify('http://127.0.0.1:5187/PlanMind/', 'planmind', 'http://127.0.0.1:5188/account/?native_signin=planmind'), Nav.Deny);
  assert.equal(ns.classify('http://127.0.0.1:5187/PlanMind/', 'planmind', 'https://127.0.0.1:5187/account/'), Nav.Deny);
});

// ---- a whole sign-in, with fakes ----

function fakeCookies(initial = []) {
  const jar = initial.map(c => ({ ...c }));
  return {
    jar, fail: false,
    async get({ domain, url }) {
      if (this.fail) throw new Error('cookies');
      if (url) { const u = new URL(url); return jar.filter(c => c.domain.replace(/^\./, '') === u.hostname && u.pathname.startsWith(c.path || '/')); }
      return jar.filter(c => c.domain.replace(/^\./, '').endsWith(domain));
    },
    async remove(url, name) {
      if (this.fail) throw new Error('cookies');
      const u = new URL(url);
      const i = jar.findIndex(c => c.name === name && c.domain.replace(/^\./, '') === u.hostname && u.pathname.startsWith(c.path || '/'));
      if (i >= 0) jar.splice(i, 1);
    },
    async set(c) { if (this.fail) throw new Error('cookies'); jar.push({ ...c, domain: new URL(c.url).hostname, hostOnly: !('domain' in c) }); },
    async flushStore() {},
  };
}

function fakePane() {
  const loads = [];
  return { loads, isDestroyed: () => false, loadURL: async url => { loads.push(url); } };
}

/** The system browser: it reads the authorize address and goes to the return the way the site would. */
function fakeBrowser(answer) {
  const opened = [];
  const open = async url => {
    opened.push(url);
    const u = new URL(url);
    if (u.pathname !== '/account/app/') return;
    const back = new URL(u.searchParams.get('redirect_uri'));
    const query = answer(u.searchParams);
    if (query === null) return;
    setTimeout(() => http.get(`${back.href}?${query}`, res => res.resume()).on('error', () => {}), 20);
  };
  return { opened, open };
}

const TOKEN = 'cd'.repeat(32);
const CODE = '0123456789abcdef'.repeat(4);

function setup({ app = 'planmind', path = '/PlanMind/', answer, redeem, cookies = fakeCookies(), limitMs = 5000 } = {}) {
  const pane = fakePane();
  const browser = fakeBrowser(answer ?? (p => `code=${CODE}&state=${p.get('state')}`));
  const redeemed = [];
  let focused = 0;
  const signin = ns.createNativeSignin({
    app, name: app === 'planmind' ? 'PlanMind' : 'TaskMind', start: `https://seancheren.com${path}`,
    contents: () => pane, cookies, openExternal: browser.open, focus: () => { focused++; }, limitMs, defer: fn => fn(),
    redeem: async (endpoint, body) => {
      redeemed.push({ endpoint, body: JSON.parse(body) });
      return redeem ? redeem(JSON.parse(body)) : { status: 200, body: reply(app, `MSSESS_APP_${app}`, ns.NATIVE_APP_PATHS[app], TOKEN) };
    },
  });
  return { signin, pane, browser, redeemed, cookies, focused: () => focused };
}

test('the first address purges the old full-account cookie, then opens the app; a failed purge shows the status page', async () => {
  const cookies = fakeCookies([
    { name: 'MSSESS', value: 'old', domain: 'seancheren.com', path: '/', hostOnly: true },
    { name: 'MSSESS_APP_planmind', value: TOKEN, domain: 'seancheren.com', path: '/PlanMind/', hostOnly: true },
    { name: 'MSSESS', value: 'other', domain: 'example.com', path: '/', hostOnly: true },
  ]);
  const { signin } = setup({ cookies });
  assert.equal(await signin.firstUrl(), 'https://seancheren.com/PlanMind/');
  assert.deepEqual(cookies.jar.map(c => `${c.domain} ${c.name}`), ['seancheren.com MSSESS_APP_planmind', 'example.com MSSESS']);
  cookies.fail = true;
  assert.equal(await signin.firstUrl(), 'https://seancheren.com/account/app/native.php?app=planmind');
});

test('the pane\'s judge: the app loads, the gate shows the status page, "Sign in" opens the browser, other account pages too', async () => {
  const { signin, pane, browser } = setup({ answer: () => null });
  assert.equal(signin.judge('https://seancheren.com/PlanMind/?day=1'), true);
  assert.equal(signin.judge('https://seancheren.com/account/?next=%2FPlanMind%2F'), false);
  assert.deepEqual(pane.loads, ['https://seancheren.com/account/app/native.php?app=planmind']);
  assert.equal(signin.judge('https://seancheren.com/account/?view=passkeys'), false);
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(browser.opened, ['https://seancheren.com/account/?view=passkeys']);
  // A subframe is refused and nothing runs.
  assert.equal(signin.judge('https://seancheren.com/account/?native_signin=planmind', { isMainFrame: false }), false);
  assert.equal(browser.opened.length, 1);
  signin.dispose();
});

test('a signed-out pane opens on the status page: the gate\'s 303 aborts the first load, and the pane stays', async () => {
  // Electron: will-redirect to /account/?next= runs the judge, which refuses it and queues the status page; the first
  // loadURL then rejects (ERR_ABORTED -3, or ERR_FAILED -2 for the refused redirect, as Electron 44 gives it). That is the
  // pane opening, not failing (main.cjs createView keeps the view).
  const { signin, pane } = setup();
  const aborted = Object.assign(new Error("ERR_ABORTED (-3) loading 'https://seancheren.com/PlanMind/'"), { errno: -3, code: 'ERR_ABORTED' });
  const first = [];
  await signin.open(async url => {
    first.push(url);
    assert.equal(signin.judge('https://seancheren.com/account/?next=%2FPlanMind%2F'), false);
    throw aborted;
  });
  assert.deepEqual(first, ['https://seancheren.com/PlanMind/']);
  assert.deepEqual(pane.loads, ['https://seancheren.com/account/app/native.php?app=planmind']);
  await signin.open(async () => {
    signin.judge('https://seancheren.com/account/?next=%2FPlanMind%2F');
    throw Object.assign(new Error("ERR_FAILED (-2) loading 'https://seancheren.com/PlanMind/'"), { errno: -2, code: 'ERR_FAILED' });
  });
  assert.equal(pane.loads.length, 2);
  // A signed-in pane just loads, and the app's own pages are no redirect.
  await signin.open(async url => { first.push(url); assert.equal(signin.judge('https://seancheren.com/PlanMind/?day=1'), true); });
  assert.equal(first.length, 2);
  // A failure the judge did not answer by moving the pane is still the pane failing to open.
  await assert.rejects(signin.open(async () => { throw aborted; }), /ERR_ABORTED/);
  await assert.rejects(signin.open(async () => {
    signin.judge('https://seancheren.com/PlanMind/');
    throw Object.assign(new Error('ERR_NAME_NOT_RESOLVED (-105)'), { errno: -105, code: 'ERR_NAME_NOT_RESOLVED' });
  }), /ERR_NAME_NOT_RESOLVED/);
});

test('a whole sign-in: browser, loopback return, redemption, the app cookie in the pane\'s store, back to the app', async () => {
  const cookies = fakeCookies([{ name: 'MSSESS', value: 'old', domain: 'seancheren.com', path: '/', hostOnly: true }]);
  const { signin, pane, browser, redeemed, focused } = setup({ cookies });
  assert.equal(await signin.signIn(), 'done');
  assert.equal(browser.opened.length, 1);
  const authorize = new URL(browser.opened[0]);
  assert.equal(authorize.origin + authorize.pathname, 'https://seancheren.com/account/app/');
  assert.equal(authorize.searchParams.get('app'), 'planmind');
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  assert.match(authorize.searchParams.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/signin$/);
  assert.equal(redeemed.length, 1);
  assert.equal(redeemed[0].endpoint, 'https://seancheren.com/account/app/session.php');
  assert.equal(redeemed[0].body.code, CODE);
  assert.equal(ns.s256(redeemed[0].body.verifier), authorize.searchParams.get('code_challenge'));
  assert.equal(redeemed[0].body.redirect_uri, authorize.searchParams.get('redirect_uri'));
  const cred = cookies.jar.find(c => c.name === 'MSSESS_APP_planmind');
  assert.equal(cred.value, TOKEN);
  assert.equal(cred.path, '/PlanMind/');
  assert.equal(cred.secure, true);
  assert.equal(cred.httpOnly, true);
  assert.equal(cred.sameSite, 'lax');
  assert.equal(cred.domain, 'seancheren.com');
  assert.equal(cred.hostOnly, true, 'host-only: no Domain attribute');
  assert.ok(!cookies.jar.some(c => c.name === 'MSSESS'), 'the full-account cookie is gone');
  assert.deepEqual(pane.loads, ['https://seancheren.com/account/app/native.php?app=planmind&status=waiting', 'https://seancheren.com/PlanMind/']);
  assert.equal(focused(), 1);
});

test('a refusal in the browser is a cancel; a bad code, a bad reply or a refused redemption is an error', async () => {
  let s = setup({ answer: p => `error=access_denied&state=${p.get('state')}` });
  assert.equal(await s.signin.signIn(), 'cancelled');
  assert.equal(s.pane.loads.at(-1), 'https://seancheren.com/account/app/native.php?app=planmind');
  assert.equal(s.redeemed.length, 0);
  s = setup({ answer: p => `code=${CODE.toUpperCase()}&state=${p.get('state')}` });
  assert.equal(await s.signin.signIn(), 'failed');
  assert.equal(s.pane.loads.at(-1), 'https://seancheren.com/account/app/native.php?app=planmind&status=error');
  for (const redeem of [() => ({ status: 400, body: '{"ok":false}' }), () => ({ status: 200, body: reply('taskmind', 'MSSESS_APP_taskmind', '/PlanMind/', TOKEN) }),
    () => { throw new Error('network'); }]) {
    s = setup({ redeem });
    assert.equal(await s.signin.signIn(), 'failed');
    assert.ok(!s.cookies.jar.some(c => c.name.includes('_APP_')));
  }
  // The cookie store fails closed.
  const cookies = fakeCookies();
  s = setup({ cookies, redeem: () => { cookies.fail = true; return { status: 200, body: reply('planmind', 'MSSESS_APP_planmind', '/PlanMind/', TOKEN) }; } });
  assert.equal(await s.signin.signIn(), 'failed');
});

test('a return with another state never reaches the redemption, and the browser that never comes back times out', async () => {
  const s = setup({ answer: () => `code=${CODE}&state=${'x'.repeat(43)}`, limitMs: 400 });
  assert.equal(await s.signin.signIn(), 'failed');
  assert.equal(s.redeemed.length, 0);
  assert.equal(s.pane.loads.at(-1), 'https://seancheren.com/account/app/native.php?app=planmind&status=error');
});

test('a second "Sign in" ends the first one\'s wait, and only the newer one moves the pane', async () => {
  let n = 0;
  const s = setup({ answer: p => (++n === 1 ? null : `code=${CODE}&state=${p.get('state')}`) });
  const first = s.signin.signIn();
  await new Promise(r => setTimeout(r, 30));
  const second = s.signin.signIn();
  assert.equal(await first, 'cancelled');
  assert.equal(await second, 'done');
  assert.equal(s.pane.loads.at(-1), 'https://seancheren.com/PlanMind/');
  assert.equal(s.pane.loads.filter(u => u === 'https://seancheren.com/account/app/native.php?app=planmind').length, 0);
});

test('TaskMind validates the canonical reply and signs in to the existing workspace', async () => {
  const task = setup({ app: 'taskmind', path: '/taskmind/' });
  assert.equal(await task.signin.signIn(), 'done');
  assert.equal(task.pane.loads.at(-1), 'https://seancheren.com/taskmind/');
  assert.deepEqual(task.cookies.jar.map(c => [c.name, c.path, c.secure, c.httpOnly, c.hostOnly, c.sameSite]),
    [['MSSESS_APP_taskmind', '/taskmind/', true, true, true, 'lax']]);
  const legacyReply = setup({
    app: 'taskmind', path: '/taskmind/', redeem: () => ({ status: 200, body: reply('taskmind', 'MSSESS_APP_taskmind', '/taskmind/', TOKEN) }),
  });
  assert.equal(await legacyReply.signin.signIn(), 'failed');
  assert.deepEqual(legacyReply.cookies.jar, []);
  const other = setup({ app: 'taskmind', path: '/TaskMind/' });
  assert.equal(await other.signin.signIn(), 'failed');
  assert.deepEqual(other.browser.opened, []);
  assert.deepEqual(other.redeemed, []);
});

test('the redemption POST: JSON, no Origin, no cookies, no redirect followed, a size cap', async t => {
  const { execFileSync } = require('node:child_process');
  const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
  const { join } = require('node:path');
  const { tmpdir } = require('node:os');
  const https = require('node:https');
  const dir = mkdtempSync(join(tmpdir(), 'mindsuite-redeem-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
      '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
  } catch { t.skip('no openssl'); return; }
  const cert = readFileSync(join(dir, 'cert.pem')), key = readFileSync(join(dir, 'key.pem'));
  const seen = [];
  const server = https.createServer({ cert, key }, (req, res) => {
    let body = '';
    req.on('data', d => { body += d; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (req.url === '/redirect') { res.writeHead(303, { Location: '/account/app/session.php' }); res.end(); return; }
      if (req.url === '/big') { res.end('x'.repeat(70000)); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `https://127.0.0.1:${server.address().port}`;
  const body = ns.redemptionBody(CODE, 'v'.repeat(43), 'http://127.0.0.1:5000/signin');
  assert.deepEqual(await ns.redeemOverHttps(`${base}/account/app/session.php`, body, { ca: cert }), { status: 200, body: '{"ok":true}' });
  const first = seen[0];
  assert.equal(first.method, 'POST');
  assert.equal(first.headers['content-type'], 'application/json');
  assert.equal(first.headers.origin, undefined);
  assert.equal(first.headers.cookie, undefined);
  assert.equal(first.headers['sec-fetch-site'], undefined);
  assert.deepEqual(JSON.parse(first.body), JSON.parse(body));
  assert.equal((await ns.redeemOverHttps(`${base}/redirect`, body, { ca: cert })).status, 303);
  assert.equal(seen.length, 2, 'the redirect is not followed');
  await assert.rejects(ns.redeemOverHttps(`${base}/big`, body, { ca: cert }), /network/);
  // An untrusted certificate is refused.
  await assert.rejects(ns.redeemOverHttps(`${base}/account/app/session.php`, body), /network/);
});

test('in MindSuite the pane\'s Sign in is the one sign-in: the broker runs it, the pane shows the outcome', async () => {
  const asked = [];
  const pane = fakePane();
  const signin = ns.createNativeSignin({
    app: 'taskmind', name: 'TaskMind', start: 'https://seancheren.com/taskmind/',
    contents: () => pane, cookies: fakeCookies(), openExternal: async () => { throw new Error('the pane opens no browser itself'); },
    defer: fn => fn(), broker: { request: async app => { asked.push(app); return asked.length === 1 ? 'done' : 'cancelled'; } },
  });
  assert.equal(await signin.signIn(), 'done');
  assert.equal(await signin.signIn(), 'cancelled');
  assert.deepEqual(asked, ['taskmind', 'taskmind']);
  assert.deepEqual(pane.loads, [
    'https://seancheren.com/account/app/native.php?app=taskmind&status=waiting', 'https://seancheren.com/taskmind/',
    'https://seancheren.com/account/app/native.php?app=taskmind&status=waiting', 'https://seancheren.com/account/app/native.php?app=taskmind',
  ]);
  signin.show(true);
  signin.show(false);
  assert.deepEqual(pane.loads.slice(-2), ['https://seancheren.com/taskmind/', 'https://seancheren.com/account/app/native.php?app=taskmind']);
});

test('a code from the one sign-in is redeemed as the pane\'s own; Sign Out of MindSuite ends the credential at the site and drops the cookie', async () => {
  const cookies = fakeCookies();
  const posts = [];
  const redeem = async (endpoint, body) => {
    posts.push([endpoint, JSON.parse(body)]);
    return posts.length === 1 ? { status: 200, body: reply('planmind', 'MSSESS_APP_planmind', '/PlanMind/', TOKEN) } : { status: 200, body: '{"ok":true}' };
  };
  const args = { origin: 'https://seancheren.com', app: 'planmind', startPath: '/PlanMind/', cookies, redeem };
  assert.equal(await ns.redeemNativeCode({ ...args, code: CODE, verifier: 'v'.repeat(43), redirect: 'http://127.0.0.1:5000/signin' }), 'done');
  assert.deepEqual(posts[0][1], { code: CODE, verifier: 'v'.repeat(43), redirect_uri: 'http://127.0.0.1:5000/signin' });
  assert.equal((await ns.nativeCookie(cookies, 'https://seancheren.com', 'planmind', '/PlanMind/')).value, TOKEN);
  assert.equal(await ns.redeemNativeCode({ ...args, code: 'nope', verifier: 'v', redirect: 'r' }), 'failed', 'a malformed code is never sent');
  assert.equal(posts.length, 1);
  assert.equal(await ns.signOutNative({ origin: 'https://seancheren.com', app: 'planmind', path: '/PlanMind/', cookies, redeem }), true);
  assert.deepEqual(posts[1], ['https://seancheren.com/account/app/session.php', { signout: TOKEN, app: 'planmind' }]);
  assert.equal(await ns.nativeCookie(cookies, 'https://seancheren.com', 'planmind', '/PlanMind/'), null, 'the cookie is gone');
  assert.equal(await ns.signOutNative({ origin: 'https://seancheren.com', app: 'planmind', path: '/PlanMind/', cookies, redeem }), true, 'nothing to end');
  assert.equal(posts.length, 2);
});

test('each native pane has its own persistent session', () => {
  assert.deepEqual(ns.NATIVE_APP_PARTITIONS, { planmind: 'persist:planmind', taskmind: 'persist:taskmind' });
  assert.deepEqual(Object.keys(ns.NATIVE_APP_PARTITIONS), Object.keys(ns.NATIVE_PANE_PATHS));
  const { localApps, CALMIND_PARTITION } = require('../local-apps.cjs');
  for (const partition of [CALMIND_PARTITION, ...Object.values(localApps).map(entry => entry.partition)]) assert.ok(!Object.values(ns.NATIVE_APP_PARTITIONS).includes(partition), partition);
});

test('a signed-in pane stays signed in: its credential moves from the default session into its own, at the path it is for now', async () => {
  const origin = 'https://seancheren.com';
  const OTHER = 'ef'.repeat(32);
  const from = fakeCookies([
    // MindSuite 0.13: TaskMind's pane opened the interim /taskmind/; PlanMind's /PlanMind/.
    { name: 'MSSESS_APP_taskmind', value: TOKEN, domain: 'seancheren.com', path: '/taskmind/', hostOnly: true, secure: true, httpOnly: true, expirationDate: 2000000000 },
    { name: 'MSSESS_APP_planmind', value: OTHER, domain: 'seancheren.com', path: '/PlanMind/', hostOnly: true },
    { name: 'MSSESS', value: 'account', domain: 'seancheren.com', path: '/', hostOnly: true },
    { name: 'MSSESS_APP_taskmind', value: 'not-a-token', domain: 'seancheren.com', path: '/taskmind/', hostOnly: true },
  ]);
  const task = fakeCookies(), plan = fakeCookies();
  assert.equal(await ns.moveNativeCredential({ from, to: task, origin, app: 'taskmind' }), 'moved');
  assert.equal((await ns.nativeCookie(task, origin, 'taskmind', '/taskmind/')).value, TOKEN);
  assert.deepEqual(task.jar.map(c => [c.name, c.path, c.httpOnly, c.secure, c.sameSite, c.expirationDate, c.hostOnly]),
    [['MSSESS_APP_taskmind', '/taskmind/', true, true, 'lax', 2000000000, true]]);
  assert.equal(await ns.moveNativeCredential({ from, to: plan, origin, app: 'planmind' }), 'moved');
  assert.equal((await ns.nativeCookie(plan, origin, 'planmind', '/PlanMind/')).value, OTHER);
  assert.ok(plan.jar[0].expirationDate > Date.now() / 1000, 'a session cookie gets the credential\'s own lifetime');
  assert.deepEqual(from.jar.map(c => [c.name, c.value]), [['MSSESS', 'account'], ['MSSESS_APP_taskmind', 'not-a-token']],
    'the moved credentials leave the default session; nothing else is touched');
  // Again (the marker was not written): nothing left to move, the pane's own credential stays.
  assert.equal(await ns.moveNativeCredential({ from, to: task, origin, app: 'taskmind' }), 'present');
  assert.equal(await ns.moveNativeCredential({ from: fakeCookies(), to: fakeCookies(), origin, app: 'planmind' }), 'none');
  // A pane that signed in on its own already keeps its credential; a stale copy in the default session is dropped.
  const stale = fakeCookies([{ name: 'MSSESS_APP_planmind', value: OTHER, domain: 'seancheren.com', path: '/PlanMind/', hostOnly: true }]);
  const own = fakeCookies([{ name: 'MSSESS_APP_planmind', value: TOKEN, domain: 'seancheren.com', path: '/PlanMind/', hostOnly: true }]);
  assert.equal(await ns.moveNativeCredential({ from: stale, to: own, origin, app: 'planmind' }), 'present');
  assert.deepEqual(own.jar.map(c => c.value), [TOKEN]);
  assert.deepEqual(stale.jar, []);
  // A failed write keeps the old copy, so the next start tries again.
  const keep = fakeCookies([{ name: 'MSSESS_APP_planmind', value: OTHER, domain: 'seancheren.com', path: '/PlanMind/', hostOnly: true }]);
  const broken = fakeCookies(); broken.set = async () => { throw new Error('cookies'); };
  await assert.rejects(ns.moveNativeCredential({ from: keep, to: broken, origin, app: 'planmind' }));
  assert.equal(keep.jar.length, 1);
  await assert.rejects(ns.moveNativeCredential({ from: keep, to: fakeCookies(), origin, app: 'calmind' }), /no native app/);
});

const TASK_COOKIE = {
  name: 'MSSESS_APP_taskmind', value: TOKEN, domain: 'seancheren.com', path: '/TaskMind/',
  hostOnly: true, secure: true, httpOnly: true, sameSite: 'lax', expirationDate: 2000000000,
};

test('move the existing TaskMind pane credential to the workspace path, with its expiration and flags', async () => {
  const origin = 'https://seancheren.com';
  const unrelated = [
    { ...TASK_COOKIE, name: 'MSSESS_APP_planmind' },
    { ...TASK_COOKIE, value: 'bad' },
    { ...TASK_COOKIE, domain: '.seancheren.com', hostOnly: false },
    { ...TASK_COOKIE, domain: 'test.seancheren.com' },
    { ...TASK_COOKIE, path: '/' },
    { ...TASK_COOKIE, name: 'MSSESS_DEV_APP_taskmind', secure: false },
    { ...TASK_COOKIE, name: 'MSSESS_TEST_APP_taskmind', httpOnly: false },
  ];
  const cookies = fakeCookies([TASK_COOKIE, ...unrelated]);
  const set = cookies.set.bind(cookies);
  cookies.set = async () => { throw new Error('write failed'); };
  await assert.rejects(ns.moveTaskMindPaneCredential(cookies, origin), /write failed/);
  assert.deepEqual(cookies.jar, [TASK_COOKIE, ...unrelated]);
  cookies.set = set;
  await ns.moveTaskMindPaneCredential(cookies, origin);
  const scoped = { ...TASK_COOKIE, url: origin + '/taskmind/', path: '/taskmind/' };
  assert.deepEqual(cookies.jar, [...unrelated, scoped]);
  await ns.moveTaskMindPaneCredential(cookies, origin);
  assert.deepEqual(cookies.jar, [...unrelated, scoped]);
});

test('TaskMind keeps an already scoped session and signs out across both paths after an interrupted migration', async () => {
  const origin = 'https://seancheren.com', path = '/taskmind/';
  const current = { ...TASK_COOKIE, path, value: 'ef'.repeat(32) };
  const cookies = fakeCookies([TASK_COOKIE, current]);
  await ns.moveTaskMindPaneCredential(cookies, origin);
  assert.deepEqual(cookies.jar, [current]);

  // If removal has not finished, sign-out still revokes both distinct credentials and removes local copies even offline.
  cookies.jar.push(TASK_COOKIE);
  const posts = [];
  const redeem = async (endpoint, body) => {
    posts.push([endpoint, JSON.parse(body)]);
    throw new Error('offline');
  };
  assert.equal(await ns.signOutNative({ origin, app: 'taskmind', path, cookies, redeem }), false);
  assert.deepEqual(posts, [current.value, TOKEN].map(signout => [origin + '/account/app/session.php', { signout, app: 'taskmind' }]));
  assert.deepEqual(cookies.jar, []);
});

test('pane paths are accepted by the site and redemption still requires the canonical issuance path', () => {
  const { readFileSync } = require('node:fs');
  const { join } = require('node:path');
  // The canon, not a site checkout: a change to the sign-in library cannot pass on a stale copy.
  const php = readFileSync(join(__dirname, '../../packages/mind-server/lib/mindsuite-app-signin.php'), 'utf8');
  const table = php.match(/const MSA_NATIVE_WEB_PATHS = \[([^\]]*)\]/);
  assert.ok(table, 'MSA_NATIVE_WEB_PATHS is in the sign-in library');
  const site = Object.fromEntries([...table[1].matchAll(/'(\w+)' => '([^']+)'/g)].map(m => [m[1], m[2]]));
  assert.deepEqual(ns.NATIVE_APP_PATHS, { planmind: site.planmind, taskmind: site.taskmind });
  assert.deepEqual(ns.NATIVE_PANE_PATHS, { planmind: site.planmind, taskmind: '/taskmind/' });
  assert.match(php, /const MSA_NATIVE_WEB_LEGACY_PATHS = \['taskmind' => \['\/taskmind\/'\]\];/);
  assert.ok(Object.isFrozen(ns.NATIVE_APP_PATHS));
});
