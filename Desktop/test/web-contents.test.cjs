'use strict';

// The pane rules of web-contents.cjs, with fake web contents. (CalMind's sign-in commands, appsignin.cjs, are tested in
// CalMind/apps/desktop/test/appsignin.test.cjs, where they live.)

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const wc = require('../web-contents.cjs');

const ORIGIN = 'https://seancheren.com';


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

test('main.cjs refuses Apple ID sign-in in every window', () => {
  // NoteMind and ScrollMind sign in to iCloud in the system browser (the site's /account/apple/ page), so no window may
  // render Apple's sign-in.
  const main = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'main.cjs'), 'utf8');
  assert.match(main, /\.on\(\s*['"]web-contents-created['"][\s\S]{0,400}refuseAppleSignIn\(contents/);
});
