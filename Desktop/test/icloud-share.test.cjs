'use strict';

// One Apple ID for NoteMind and ScrollMind (icloud-share.cjs), with fake cookie stores that announce changes as Electron's
// do ('changed' with the cookie, the cause and whether it was removed). The writes are what each pinned app's
// cookieTokenStore does: set the container cookie on its page path, or remove it.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { CONTAINER, STORES, shareICloudToken } = require('../icloud-share.cjs');

function fakeCookies() {
  const jar = [];
  const e = new EventEmitter();
  const host = url => new URL(url).hostname;
  return Object.assign(e, {
    jar,
    async get({ url, name }) { const u = new URL(url); return jar.filter(c => c.domain === u.hostname && u.pathname.startsWith(c.path) && (!name || c.name === name)); },
    async set(c) {
      const i = jar.findIndex(x => x.name === c.name && x.domain === host(c.url) && x.path === c.path);
      if (i >= 0) { const [old] = jar.splice(i, 1); e.emit('changed', {}, old, 'overwrite', true); }
      const cookie = { name: c.name, value: c.value, domain: host(c.url), path: c.path, expirationDate: c.expirationDate, httpOnly: c.httpOnly, secure: c.secure, sameSite: c.sameSite };
      jar.push(cookie);
      e.emit('changed', {}, cookie, 'explicit', false);
    },
    async remove(url, name) {
      const u = new URL(url);
      const i = jar.findIndex(x => x.name === name && x.domain === u.hostname && u.pathname.startsWith(x.path));
      if (i >= 0) { const [old] = jar.splice(i, 1); e.emit('changed', {}, old, 'explicit', true); }
    },
    expire(name) { const i = jar.findIndex(x => x.name === name); const [old] = jar.splice(i, 1); e.emit('changed', {}, old, 'expired', true); },
    async flushStore() {},
  });
}

const settle = () => new Promise(r => setTimeout(r, 20));
/** What a bridge's cookieTokenStore.set does. */
const bridgeSet = (store, token, host = 'seancheren.com') => (token
  ? store.cookies.set({ url: `https://${host}${store.path}/`, name: CONTAINER, value: token, path: store.path, secure: true, httpOnly: true, sameSite: 'strict', expirationDate: 2e9 })
  : store.cookies.remove(`https://${host}${store.path}/`, CONTAINER));
const valueIn = store => store.cookies.jar.find(c => c.name === CONTAINER)?.value ?? null;

function setup(prefill = {}) {
  const [note, scroll] = STORES.map(s => ({ ...s, cookies: fakeCookies() }));
  return { note, scroll, prefill };
}

test('the two stores are the pinned bridges\' own', () => {
  assert.deepEqual(STORES.map(s => [s.partition, s.path]), [['persist:notemind-icloud-web', '/NoteMind/icloud'], ['persist:scrollmind-icloud-web', '/ScrollMind/icloud']]);
});

test('a sign-in in either app signs the other in; a sign-out in either signs both out', async () => {
  const { note, scroll } = setup();
  const share = shareICloudToken([note, scroll]);
  await share.ready;
  await bridgeSet(note, 'token-one');
  await settle();
  assert.equal(valueIn(scroll), 'token-one', 'ScrollMind has NoteMind\'s sign-in');
  const copied = scroll.cookies.jar[0];
  assert.deepEqual([copied.path, copied.domain, copied.httpOnly, copied.secure, copied.sameSite, copied.expirationDate], ['/ScrollMind/icloud', 'seancheren.com', true, true, 'strict', 2e9]);
  await bridgeSet(scroll, 'token-two');
  await settle();
  assert.equal(valueIn(note), 'token-two', 'a newer sign-in in ScrollMind reaches NoteMind');
  await bridgeSet(scroll, null);
  await settle();
  assert.equal(valueIn(note), null, 'Sign Out of iCloud in ScrollMind signs NoteMind out');
  assert.equal(valueIn(scroll), null);
  await bridgeSet(note, 'token-three');
  await settle();
  note.cookies.expire(CONTAINER);
  await settle();
  assert.equal(valueIn(scroll), 'token-three', 'an expiry is not a sign-out');
  share.dispose();
  await bridgeSet(scroll, null);
  await settle();
  assert.equal(note.cookies.jar.length, 0);
});

test('at start a signed-in app shares with one that is not, never over a different sign-in; other hosts and names are left alone', async () => {
  const { note, scroll } = setup();
  await bridgeSet(scroll, 'kept');
  let share = shareICloudToken([note, scroll]);
  await share.ready;
  assert.equal(valueIn(note), 'kept');
  share.dispose();
  await note.cookies.set({ url: 'https://seancheren.com/NoteMind/icloud/', name: CONTAINER, value: 'different', path: '/NoteMind/icloud' });
  share = shareICloudToken([note, scroll]);
  await share.ready;
  assert.deepEqual([valueIn(note), valueIn(scroll)], ['different', 'kept'], 'two different sign-ins stay as they are');
  await note.cookies.set({ url: 'https://evil.example/NoteMind/icloud/', name: CONTAINER, value: 'x', path: '/NoteMind/icloud' });
  await note.cookies.set({ url: 'https://seancheren.com/NoteMind/icloud/', name: 'other', value: 'x', path: '/NoteMind/icloud' });
  await settle();
  assert.equal(scroll.cookies.jar.length, 1, 'nothing else is copied');
  await bridgeSet(note, 'test-token', 'test.seancheren.com');
  await settle();
  assert.equal(scroll.cookies.jar.find(c => c.domain === 'test.seancheren.com')?.value, 'test-token', 'the test instance\'s token stays on the test instance');
  share.dispose();
});
