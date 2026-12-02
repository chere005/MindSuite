'use strict';

// The four sign-in commands (shell/appsignin.cjs) as the standalone app and MindSuite install them, with a fake IPC, a fake
// system browser (it drives the real loopback listener) and fake web contents. Nothing leaves 127.0.0.1.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { CHANNEL, installAppSignin } = require('../shell/appsignin.cjs');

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
    apps: { calmind: 'CalMind', mealmind: 'MealMind' }, origin: ORIGIN, view: key => views[key] ?? null, openExternal: async url => { opened.push(url); }, focus: key => focused.push(key), limitMs,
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


test('the standalone app signs in CalMind alone: no other view and no MindSuite command', async () => {
  const ipc = fakeIpc();
  const views = { calmind: { mainFrame: {} }, mealmind: { mainFrame: {} } };
  const { installSignin } = require('../shell/calmind.cjs');
  installSignin(ipc, { view: key => views[key] ?? null, openExternal: async () => {} });
  const handler = ipc.handlers.get(CHANNEL);
  const call = (key, cmd, args) => handler({ sender: views[key], senderFrame: views[key].mainFrame }, cmd, args);
  assert.equal((await call('calmind', 'signin_listen', { state: STATE })).ok, true);
  await call('calmind', 'signin_cancel');
  assert.deepEqual(await call('mealmind', 'signin_listen', { state: STATE }), { ok: false, error: 'unavailable' });
  for (const cmd of ['signin_suite_take', 'signin_signout_wait']) assert.deepEqual(await call('calmind', cmd), { ok: false, error: 'unavailable' });
  assert.throws(() => installAppSignin(fakeIpc(), { origin: ORIGIN, view: () => null, openExternal: async () => {} }), /needs the apps/);
});

test('in MindSuite (`suite` given) every command goes to the one sign-in, for the views it names', async () => {
  const ipc = fakeIpc();
  const views = { calmind: { mainFrame: {} }, mealmind: { mainFrame: {} } };
  const asked = [];
  const suite = {
    page: { listen: async (key, state) => { asked.push(['listen', key, state]); return 4242; }, open: async () => true,
      wait: async key => { asked.push(['wait', key]); return 'code=x&state=y'; }, cancel: async key => { asked.push(['cancel', key]); } },
    take: key => ({ token: `t-${key}`, username: 'alex' }), signoutWait: async () => 'signout',
  };
  installAppSignin(ipc, { apps: { calmind: 'CalMind', mealmind: 'MealMind' }, origin: ORIGIN, view: key => views[key], openExternal: async () => {}, suite });
  const call = (key, cmd, args) => ipc.handlers.get(CHANNEL)({ sender: views[key], senderFrame: views[key].mainFrame }, cmd, args);
  assert.deepEqual(await call('mealmind', 'signin_listen', { state: STATE }), { ok: true, value: 4242 });
  assert.deepEqual(await call('mealmind', 'signin_wait'), { ok: true, value: 'code=x&state=y' });
  assert.deepEqual(await call('calmind', 'signin_suite_take'), { ok: true, value: { token: 't-calmind', username: 'alex' } });
  assert.deepEqual(await call('calmind', 'signin_signout_wait'), { ok: true, value: 'signout' });
  assert.deepEqual(await call('calmind', 'open_in_browser', { url: 'https://evil.example/account/' }), { ok: false, error: 'not an account page' });
  assert.deepEqual(asked, [['listen', 'mealmind', STATE], ['wait', 'mealmind']]);
});
