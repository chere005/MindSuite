'use strict';

// CalMind's and MealMind's four sign-in commands (appsignin.cjs) and the pane rules of web-contents.cjs, with a fake IPC,
// a fake system browser (it drives the real loopback listener) and fake web contents. Nothing leaves 127.0.0.1.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const { CHANNEL, installAppSignin } = require('../appsignin.cjs');
const wc = require('../web-contents.cjs');

const ORIGIN = 'https://seancheren.com';
const STATE = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ';
const CODE = '0123456789abcdef'.repeat(4);

function fakeIpc() {
  const handlers = new Map();
  return { handlers, handle: (channel, fn) => handlers.set(channel, fn) };
}

function setup({ limitMs = 5000 } = {}) {
  const ipc = fakeIpc();
  const views = { calmind: { mainFrame: {} }, mealmind: { mainFrame: {} } };
  const opened = [], focused = [];
  const signin = installAppSignin(ipc, {
    origin: ORIGIN, view: key => views[key] ?? null, openExternal: async url => { opened.push(url); }, focus: key => focused.push(key), limitMs,
  });
  const call = (key, cmd, args) => ipc.handlers.get(CHANNEL)({ sender: views[key], senderFrame: views[key].mainFrame }, cmd, args);
  return { ipc, views, opened, focused, signin, call };
}

const hit = (port, query) => new Promise(resolve => {
  http.get(`http://127.0.0.1:${port}/signin?${query}`, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); })
    .on('error', () => resolve(0));
});

test('listen, open, wait: the return\'s query reaches the view, the view is brought back, and a second hit reaches nothing', async () => {
  const { call, opened, focused } = setup();
  const listen = await call('calmind', 'signin_listen', { state: STATE });
  assert.equal(listen.ok, true);
  const port = listen.value;
  const authorize = `${ORIGIN}/account/app/?app=calmind&redirect_uri=http%3A%2F%2F127.0.0.1%3A${port}%2Fsignin&state=${STATE}&code_challenge=x&code_challenge_method=S256`;
  assert.deepEqual(await call('calmind', 'open_in_browser', { url: authorize }), { ok: true, value: null });
  assert.deepEqual(opened, [authorize]);
  const waiting = call('calmind', 'signin_wait');
  assert.equal(await hit(port, `code=${CODE}&state=wrong`), 400);
  assert.equal(await hit(port, `code=${CODE}&state=${STATE}`), 200);
  assert.deepEqual(await waiting, { ok: true, value: `code=${CODE}&state=${STATE}` });
  assert.deepEqual(focused, ['calmind']);
  assert.equal(await hit(port, `code=${CODE}&state=${STATE}`), 0);
  assert.deepEqual(await call('calmind', 'signin_wait'), { ok: false, error: 'no sign-in is waiting' });
});

test('cancel answers null; a new listen cancels the old wait; the limit answers "timeout"', async () => {
  const { call, signin } = setup({ limitMs: 300 });
  await call('mealmind', 'signin_listen', { state: STATE });
  const waiting = call('mealmind', 'signin_wait');
  await call('mealmind', 'signin_cancel');
  assert.deepEqual(await waiting, { ok: true, value: null });
  await call('mealmind', 'signin_listen', { state: STATE });
  const first = call('mealmind', 'signin_wait');
  await call('mealmind', 'signin_listen', { state: STATE });
  assert.deepEqual(await first, { ok: true, value: null });
  assert.deepEqual(await call('mealmind', 'signin_wait'), { ok: false, error: 'timeout' });
  signin.dispose();
});

test('a bad state, an address that is not an account page, another sender or an unknown command are refused', async () => {
  const { call, ipc, opened, views } = setup();
  assert.deepEqual(await call('calmind', 'signin_listen', { state: 'short' }), { ok: false, error: 'invalid state' });
  for (const url of ['https://evil.example/account/', 'http://seancheren.com/account/', 'https://seancheren.com/calmind/', 'file:///etc/passwd', 42]) {
    assert.deepEqual(await call('calmind', 'open_in_browser', { url }), { ok: false, error: 'not an account page' });
  }
  assert.deepEqual(opened, []);
  assert.deepEqual(await call('calmind', 'eval', {}), { ok: false, error: 'unavailable' });
  const handler = ipc.handlers.get(CHANNEL);
  assert.deepEqual(await handler({ sender: {}, senderFrame: {} }, 'signin_listen', { state: STATE }), { ok: false, error: 'unavailable' });
  assert.deepEqual(await handler({ sender: views.calmind, senderFrame: {} }, 'signin_listen', { state: STATE }), { ok: false, error: 'unavailable' });
});

// ---- web-contents.cjs ----

function fakeContents() {
  const c = new EventEmitter();
  c.openHandler = null;
  c.url = '';
  c.stopped = 0;
  c.closed = 0;
  c.setWindowOpenHandler = fn => { c.openHandler = fn; };
  c.getURL = () => c.url;
  c.stop = () => { c.stopped++; };
  c.close = () => { c.closed++; };
  c.isDestroyed = () => false;
  return c;
}

function navigate(contents, url, { name = 'will-frame-navigate', isMainFrame = true } = {}) {
  let prevented = false;
  contents.emit(name, { url, isMainFrame, preventDefault: () => { prevented = true; } });
  return prevented;
}

test('the account pages never render in a pane; the app and its API do', () => {
  const contents = fakeContents();
  wc.lockWebContents(contents, { testing: true });
  for (const url of [`${ORIGIN}/account/`, `${ORIGIN}/account/?next=%2Fcalmind%2F`, `${ORIGIN}/account/app/?app=calmind`, `${ORIGIN}/account`,
    `${ORIGIN}/test/account/`, `${ORIGIN}/Account/`, `${ORIGIN}//account/`, `${ORIGIN}//account/?next=%2Fcalmind%2F`,
    `${ORIGIN}/test//account/`, `${ORIGIN}///dev///account`]) {
    assert.equal(navigate(contents, url), true, url);
    assert.equal(navigate(contents, url, { name: 'will-redirect' }), true, url);
    assert.equal(contents.openHandler({ url }).action, 'deny', url);
  }
  for (const url of [`${ORIGIN}/calmind/`, `${ORIGIN}/calmind/api/index.php`, `${ORIGIN}/accounts-help/`, `${ORIGIN}//calmind/account/`]) {
    assert.equal(navigate(contents, url), false, url);
  }
  assert.ok(wc.isGateRedirect(`${ORIGIN}/account/?next=%2Fcalmind%2F`));
  assert.ok(!wc.isGateRedirect(`${ORIGIN}/account/?view=passkeys`));
});

test('a judge decides a pane\'s suite navigations', () => {
  const contents = fakeContents();
  const seen = [];
  wc.lockWebContents(contents, { testing: true, judge: (url, d) => { seen.push([url, d.isMainFrame]); return url.endsWith('/PlanMind/'); } });
  assert.equal(navigate(contents, `${ORIGIN}/PlanMind/`), false);
  assert.equal(navigate(contents, `${ORIGIN}/account/?native_signin=planmind`), true);
  assert.equal(navigate(contents, `${ORIGIN}/account/app/native.php?app=planmind`, { isMainFrame: false }), true);
  assert.equal(contents.openHandler({ url: `${ORIGIN}/account/` }).action, 'deny');
  assert.deepEqual(seen.map(([, main]) => main), [true, true, false, true]);
});

test('Apple ID sign-in never renders: refused in every frame and window, sent to the system browser once', async () => {
  const appleSignIn = ['https://appleid.apple.com/auth/authorize?x=1', 'https://idmsa.apple.com/appleauth/auth/signin',
    'https://www.idmsa.apple.com/x', 'http://appleid.apple.com/'];
  for (const url of appleSignIn) assert.ok(wc.isAppleSignIn(url), url);
  for (const url of ['https://www.icloud.com/', 'https://api.apple-cloudkit.com/database', 'https://apple.com/', 'https://appleid.apple.com.evil.example/', 'not a url']) {
    assert.ok(!wc.isAppleSignIn(url), url);
  }
  // A CloudKit pane (apple: true) still refuses the sign-in hosts, while CloudKit's own pages load.
  const contents = fakeContents();
  wc.lockWebContents(contents, { apple: true, testing: true });
  for (const url of appleSignIn) {
    assert.equal(navigate(contents, url), true, url);
    assert.equal(navigate(contents, url, { name: 'will-redirect' }), true, url);
    assert.equal(navigate(contents, url, { isMainFrame: false }), true, url);
    assert.equal(contents.openHandler({ url }).action, 'deny', url);
  }
  assert.equal(navigate(contents, 'https://api.apple-cloudkit.com/database'), false);
  // Any other window refuseAppleSignIn guards (a locked pane's popup): the browser opens it instead, once per navigation.
  const opened = [];
  const bridge = fakeContents();
  wc.refuseAppleSignIn(bridge, { open: url => opened.push(url) });
  wc.refuseAppleSignIn(bridge, { open: url => opened.push(url) }); // installed once
  assert.equal(navigate(bridge, appleSignIn[1]), true);
  assert.deepEqual(opened, [appleSignIn[1]]);
  assert.equal(navigate(bridge, 'https://seancheren.com/NoteMind/icloud/'), false);
  // A window opened straight at it: its first load is stopped and the empty window closed.
  const popup = fakeContents();
  wc.refuseAppleSignIn(popup, { open: url => opened.push(url) });
  popup.emit('did-start-navigation', { url: appleSignIn[0], isMainFrame: true, isSameDocument: false });
  assert.equal(popup.stopped, 1);
  await new Promise(r => setImmediate(r));
  assert.equal(popup.closed, 1);
  assert.deepEqual(opened, [appleSignIn[1], appleSignIn[0]]);
  // A subframe start is left to will-frame-navigate; testing opens nothing.
  const quiet = fakeContents();
  wc.refuseAppleSignIn(quiet, { testing: true, open: url => opened.push(url) });
  assert.equal(navigate(quiet, appleSignIn[0]), true);
  assert.equal(opened.length, 2);
});

test('main.cjs refuses Apple ID sign-in only in the locked panes until the site hands NoteMind and ScrollMind a token', () => {
  // NoteMind's and ScrollMind's iCloud bridges sign in with CloudKit JS's in-window Apple popup: an app-wide guard
  // (web-contents-created) would strand them. It ships with the site's /account/apple/ page and loopback hand-off.
  const main = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'main.cjs'), 'utf8');
  assert.doesNotMatch(main, /refuseAppleSignIn\s*[(,}]/);
  assert.doesNotMatch(main, /\.on\(\s*['"]web-contents-created/);
});
