'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
  isLocalHost, isPrivateAddress, hostToResolve, readerUrl, mayLoad, mayRequest, limits, nextStep, windowOptions, configureSession, lockContents,
  createPageReader, installPageReader, PARTITION, MAX_SNAPSHOT,
} = require('../pagereader.cjs');

test('the reader opens http(s) links to public hosts only', () => {
  for (const ok of ['https://example.com/r', ' http://example.com/ ', 'https://1.1.1.1/x', 'https://[2606:4700::1111]/']) {
    assert(readerUrl(ok), ok);
  }
  for (const no of ['file:///etc/hosts', 'javascript:alert(1)', 'tel:123', 'itms-apps://x', 'mailto:a@example.com', 'example.com/x', '',
    'data:text/html,x', 'https://user:pw@example.com/', 'http://localhost:8080/', 'http://a.localhost/', 'http://127.0.0.1/',
    'http://10.0.0.1/', 'http://192.168.1.1/', 'http://172.20.0.1/', 'http://169.254.169.254/latest/', 'http://0.0.0.0/',
    'http://[::1]/', 'http://[fd00::1]/', 'http://[fe80::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:10.1.2.3]/',
    'http://2130706433/', 'http://0x7f.1/', 'http://100.64.0.1/', 'chrome://settings', 'devtools://x']) {
    assert.equal(readerUrl(no), null, no);
  }
  assert.equal(readerUrl(42), null);
  assert(readerUrl('http://127.0.0.1:9/', { allowLocal: true }), 'tests may read a loopback server');
  assert.equal(isLocalHost('[::ffff:808:808]'), false, 'a mapped public address is public');
});

test('names that only mean the person\'s own network are refused by name, before any look-up', () => {
  for (const no of ['http://router.lan/', 'http://nas.local/admin', 'http://printer/', 'http://printer.:631/', 'http://hub.home.arpa/',
    'http://metadata.google.internal/', 'http://box.localdomain/', 'http://wiki.corp/x', 'http://gw.home/', 'http://ROUTER.LAN/']) {
    assert.equal(readerUrl(no), null, no);
    assert(!mayLoad(no), no);
    assert(!mayRequest(no), no);
  }
  for (const ok of ['https://www.allrecipes.com/r', 'https://192.168.1.1.nip.io/', 'https://example.co.uk/']) assert(readerUrl(ok), ok);
});

test('an address is public only when it is a public IPv4 or IPv6 address', () => {
  for (const pub of ['8.8.8.8', '2606:4700::1111', '[2606:4700::1111]', '::ffff:8.8.8.8']) assert.equal(isPrivateAddress(pub), false, pub);
  for (const priv of ['192.168.1.1', '10.0.0.5', '127.0.0.1', '169.254.169.254', '100.64.0.1', '::1', '[::1]', 'fe80::1', 'fe80::1%en0',
    'fd12::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '0.0.0.0', '', undefined, 'not an address']) assert.equal(isPrivateAddress(priv), true, String(priv));
  assert.equal(hostToResolve('https://a.example/x'), 'a.example');
  for (const none of ['https://1.1.1.1/', 'https://[2606:4700::1111]/', 'data:text/plain,x', 'blob:https://a.example/1', 'about:blank']) {
    assert.equal(hostToResolve(none), null, none);
  }
});

test('frames navigate to http(s) and the blank page only; requests may also carry the page\'s inline data', () => {
  for (const ok of ['https://a.example/', 'http://a.example/x', 'about:blank']) assert(mayLoad(ok), ok);
  for (const no of ['about:srcdoc', 'file:///x', 'intent://x#Intent;end', 'sms:1', 'blob:https://a.example/1', 'http://127.0.0.1/']) assert(!mayLoad(no), no);
  assert(mayRequest('data:image/png;base64,AA'));
  assert(mayRequest('blob:https://a.example/1'));
  assert(!mayRequest('ws://127.0.0.1:1/'));
  assert(!mayRequest('file:///etc/passwd'));
});

test('limits are clamped, and a page is read on a recipe at once or once it has settled', () => {
  assert.deepEqual(limits(0, 99_000), { timeoutMs: 1_000, settleMs: 20_000 });
  assert.deepEqual(limits(25_000, 5_000), { timeoutMs: 25_000, settleMs: 5_000 });
  assert.deepEqual(limits(Infinity, -1), { timeoutMs: 25_000, settleMs: 0 });
  assert.deepEqual(limits(10 ** 9, undefined), { timeoutMs: 60_000, settleMs: 5_000 });
  assert.equal(nextStep('recipe', null, 0, 5000).read, true);
  let s = nextStep('page', null, 0, 5000);
  assert.equal(s.read, false);
  s = nextStep('page', s.pageSince, 4999, 5000);
  assert.equal(s.read, false);
  assert.equal(nextStep('page', s.pageSince, 5000, 5000).read, true);
  // A check page (or a new document loading) starts the settling over.
  assert.deepEqual(nextStep('challenge', 0, 9000, 5000), { read: false, pageSince: null });
  assert.deepEqual(nextStep(null, 0, 9000, 5000), { read: false, pageSince: null });
});

test('the hidden window is sandboxed, isolated, preload-free, Node-free, never shown and never focusable', () => {
  const ses = {};
  const o = windowOptions(ses);
  assert.equal(o.show, false);
  assert.equal(o.focusable, false);
  assert.equal(o.skipTaskbar, true);
  const w = o.webPreferences;
  assert.equal(w.session, ses);
  assert.equal(w.preload, undefined);
  for (const [k, v] of Object.entries({ sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
    webSecurity: true, webviewTag: false, disableDialogs: true, devTools: false })) assert.equal(w[k], v, k);
  assert.equal(w.autoplayPolicy, 'document-user-activation-required');
  assert(!PARTITION.startsWith('persist:'), 'the reader session lives in memory only');
});

function fakeSession({ resolve } = {}) {
  const s = new EventEmitter();
  s.cleared = 0;
  s.log = [];
  s.webRequest = { onBeforeRequest: fn => { s.before = fn; }, onHeadersReceived: fn => { s.headers = fn; } };
  s.setProxy = async config => { s.proxy = config; };
  if (resolve) s.resolveHost = async host => { s.resolved = [...(s.resolved ?? []), host]; return resolve(host); };
  s.setPermissionRequestHandler = fn => { s.request = fn; };
  s.setPermissionCheckHandler = fn => { s.check = fn; };
  s.setDevicePermissionHandler = fn => { s.device = fn; };
  s.setSpellCheckerEnabled = () => {};
  s.clearStorageData = async () => { s.cleared++; s.log.push('clear'); };
  s.clearCache = async () => {};
  return s;
}

test('the reader session grants nothing, downloads nothing and cancels every request that is not http(s) to a public host', () => {
  const s = fakeSession();
  configureSession(s, {});
  for (const p of ['media', 'geolocation', 'notifications', 'clipboard-read', 'openExternal', 'fullscreen']) {
    let granted;
    s.request(null, p, v => { granted = v; });
    assert.equal(granted, false, p);
    assert.equal(s.check(null, p, 'https://a.example'), false, p);
  }
  assert.equal(s.device({}), false);
  let prevented = false;
  s.emit('will-download', { preventDefault: () => { prevented = true; } }, {});
  assert(prevented, 'downloads are cancelled');
  const verdict = url => { let r; s.before({ url }, v => { r = v; }); return r.cancel; };
  assert.equal(verdict('https://a.example/r'), false);
  assert.equal(verdict('http://192.168.0.1/admin'), true);
  assert.equal(verdict('file:///etc/passwd'), true);
  assert.equal(verdict('tel:1'), true);
});

test('every name is looked up before its request goes: one private answer, or none, and it is refused', async () => {
  const answers = {
    'a.example': ['93.184.215.14', '2606:2800:21f:cb07:6820:80da:af6b:8b2c'],
    '192.168.1.1.nip.io': ['192.168.1.1'],
    'split.example': ['93.184.215.14', '127.0.0.1'],
    'v6home.example': ['fd00::5'],
  };
  const s = fakeSession({ resolve: host => {
    if (!answers[host]) throw new Error('net::ERR_NAME_NOT_RESOLVED');
    return { endpoints: answers[host].map(address => ({ address, family: address.includes(':') ? 'ipv6' : 'ipv4' })) };
  } });
  const privateAnswers = [];
  await configureSession(s, {}, { onPrivateAnswer: d => privateAnswers.push(d.url) });
  assert.deepEqual(s.proxy, { mode: 'direct' }, 'no proxy: straight to the site');
  const verdict = url => new Promise(resolve => s.before({ url }, v => resolve(v.cancel)));
  assert.equal(await verdict('https://a.example/r'), false);
  assert.equal(await verdict('http://192.168.1.1.nip.io/'), true, 'a public-looking name for a router');
  assert.equal(await verdict('https://split.example/'), true, 'one private answer among public ones');
  assert.equal(await verdict('https://v6home.example/'), true);
  assert.equal(await verdict('https://gone.example/'), true, 'a name that does not resolve');
  s.resolved = [];
  assert.equal(await verdict('https://1.1.1.1/'), false);
  assert.equal(await verdict('data:image/png;base64,AA'), false);
  assert.deepEqual(s.resolved, [], 'a literal or inline data is not looked up');
  // The connection's own address, checked before the page sees the response (DNS rebinding).
  const headers = details => new Promise(resolve => s.headers(details, v => resolve(v)));
  assert.deepEqual(await headers({ url: 'https://a.example/r', ip: '93.184.215.14' }), {});
  assert.deepEqual(await headers({ url: 'https://a.example/r', ip: '' }), {}, 'a cached answer has no address');
  assert.deepEqual(await headers({ url: 'https://rebind.example/', ip: '192.168.1.1' }), { cancel: true });
  assert.deepEqual(privateAnswers, ['https://rebind.example/']);
  // Tests against a loopback server look nothing up and let a loopback response through.
  const local = fakeSession({ resolve: () => { throw new Error('no look-up'); } });
  await configureSession(local, { allowLocal: true });
  assert.equal(await new Promise(r => local.before({ url: 'http://reader.test/' }, v => r(v.cancel))), false);
  assert.deepEqual(await new Promise(r => local.headers({ url: 'http://reader.test/', ip: '127.0.0.1' }, r)), {});
});

function fakeContents({ answers = () => null, onLoad = () => {} } = {}) {
  const c = new EventEmitter();
  c.destroyed = false;
  c.muted = false;
  c.isDestroyed = () => c.destroyed;
  c.setAudioMuted = m => { c.muted = m; };
  c.setWindowOpenHandler = fn => { c.openHandler = fn; };
  c.setWebRTCIPHandlingPolicy = p => { c.webrtc = p; };
  c.scripts = [];
  c.executeJavaScript = async js => { c.scripts.push(js); return answers(js, c); };
  c.loadURL = async url => { c.loaded = url; onLoad(c); };
  return c;
}

test('a reader window refuses non-http(s) navigation in every frame, new windows, prompts and webviews, and is muted', () => {
  const c = fakeContents();
  lockContents(c, {});
  assert.equal(c.muted, true);
  assert.equal(c.webrtc, 'disable_non_proxied_udp', 'WebRTC sends no UDP around the request filter');
  assert.deepEqual(c.openHandler({ url: 'https://a.example/' }), { action: 'deny' });
  for (const ev of ['will-navigate', 'will-frame-navigate', 'will-redirect']) {
    for (const [url, blocked] of [['tel:123', true], ['itms-apps://x', true], ['intent://x', true], ['http://127.0.0.1/', true], ['https://b.example/', false]]) {
      let prevented = false;
      c.emit(ev, { url, preventDefault: () => { prevented = true; } });
      assert.equal(prevented, blocked, `${ev} ${url}`);
    }
  }
  // Older Electron passed the URL as the second argument.
  let prevented = false;
  c.emit('will-navigate', { preventDefault: () => { prevented = true; } }, 'sms:1');
  assert(prevented);
  let cert = 'unset';
  c.emit('select-client-certificate', { preventDefault() {} }, 'https://a.example', [{}], v => { cert = v; });
  assert.equal(cert, undefined, 'no client certificate is offered');
  let login = 'unset';
  c.emit('login', { preventDefault() {} }, {}, {}, (...a) => { login = a.length; });
  assert.equal(login, 0, 'an HTTP sign-in is cancelled');
  prevented = false;
  c.emit('will-attach-webview', { preventDefault: () => { prevented = true; } });
  assert(prevented);
});

function harness(contentsOptions, sessionOptions) {
  const ses = fakeSession(sessionOptions);
  const windows = [];
  const blockers = { started: 0, stopped: 0 };
  class BrowserWindow {
    constructor(options) {
      this.options = options;
      this.webContents = fakeContents(contentsOptions);
      this.destroyedFlag = false;
      windows.push(this);
      ses.log.push(`open ${windows.length}`);
    }
    isDestroyed() { return this.destroyedFlag; }
    destroy() { this.destroyedFlag = true; this.webContents.destroyed = true; }
  }
  const electron = {
    BrowserWindow,
    session: { fromPartition: (name, opts) => { ses.partition = name; ses.partitionOptions = opts; return ses; } },
    powerSaveBlocker: { start: () => ++blockers.started, stop: () => { blockers.stopped++; } },
  };
  return { ses, windows, blockers, reader: createPageReader(electron, { allowLocal: false, tickMs: 5 }) };
}

const SCRIPTS = { stateJs: 'STATE', snapshotJs: 'SNAP', timeoutMs: 1_000, settleMs: 0 };
const RECIPE = '<script type="application/ld+json">{"@type":"Recipe"}</script>';

test('a read returns the snapshot as soon as the page has a recipe, and leaves no window, session data or blocker behind', async () => {
  const { ses, windows, blockers, reader } = harness({ answers: js => (js.includes('STATE') ? 'recipe' : js.includes('SNAP') ? RECIPE : null) });
  const html = await reader.read('https://a.example/r', SCRIPTS);
  assert.equal(html, RECIPE);
  assert.equal(windows.length, 1);
  assert.equal(windows[0].webContents.loaded, 'https://a.example/r');
  assert.equal(windows[0].isDestroyed(), true, 'the window goes with the read');
  assert.equal(windows[0].webContents.muted, true);
  assert.equal(ses.partition, PARTITION);
  assert.equal(ses.cleared, 2, 'storage cleared before and after');
  assert.deepEqual(blockers, { started: 1, stopped: 1 });
  assert.equal(reader.busy, false);
  assert(windows[0].webContents.scripts.every(s => s.startsWith('(function(){try{return ')), 'scripts run wrapped');
});

test('a check page is waited out until time is up, then what is there is handed back for MealMind to judge', async () => {
  const { reader } = harness({ answers: js => (js.includes('STATE') ? 'challenge' : '<title>Just a moment</title>') });
  const t = Date.now();
  assert.equal(await reader.read('https://a.example/r', SCRIPTS), '<title>Just a moment</title>');
  assert(Date.now() - t >= 1_000, 'waited for the whole time limit');
});

test('a main-frame load failure, a crashed page or no answer at all fails with a reason', async () => {
  const failing = harness({ onLoad: c => setImmediate(() => c.emit('did-fail-load', {}, -105, 'NAME_NOT_RESOLVED', 'https://a.example/', true)) });
  await assert.rejects(failing.reader.read('https://a.example/r', SCRIPTS), /did not open/);
  const aborted = harness({ onLoad: c => setImmediate(() => c.emit('did-fail-load', {}, -3, 'ABORTED', 'https://a.example/', true)),
    answers: js => (js.includes('STATE') ? 'recipe' : RECIPE) });
  assert.equal(await aborted.reader.read('https://a.example/r', SCRIPTS), RECIPE, 'an aborted (refused) navigation is not a failure');
  const crashed = harness({ onLoad: c => setImmediate(() => c.emit('render-process-gone', {}, { reason: 'crashed' })) });
  await assert.rejects(crashed.reader.read('https://a.example/r', SCRIPTS), /stopped loading/);
  const silent = harness({ answers: () => 42 });
  await assert.rejects(silent.reader.read('https://a.example/r', SCRIPTS), /took too long/);
});

test('an oversized snapshot is refused; bad links and scripts never open a window', async () => {
  const big = harness({ answers: js => (js.includes('STATE') ? 'recipe' : 'x'.repeat(MAX_SNAPSHOT + 1)) });
  await assert.rejects(big.reader.read('https://a.example/r', SCRIPTS), /too large/);
  const h = harness();
  await assert.rejects(h.reader.read('tel:123', SCRIPTS), /web link/);
  await assert.rejects(h.reader.read('http://192.168.1.1/', SCRIPTS), /web link/);
  await assert.rejects(h.reader.read('https://a.example/', { ...SCRIPTS, stateJs: 'x'.repeat(20_000) }), /script/);
  await assert.rejects(h.reader.read('https://a.example/', { snapshotJs: 'SNAP' }), /script/);
  assert.equal(h.windows.length, 0);
});

test('a second read cancels the first; cancel ends a read at once', async () => {
  const { windows, reader } = harness({ answers: js => (js.includes('STATE') ? 'loading' : null) });
  const first = reader.read('https://a.example/1', { ...SCRIPTS, timeoutMs: 30_000 });
  await new Promise(r => setTimeout(r, 30));
  const second = reader.read('https://a.example/2', { ...SCRIPTS, timeoutMs: 30_000 });
  await assert.rejects(first, /another page was opened/);
  assert.equal(windows[0].isDestroyed(), true);
  await new Promise(r => setTimeout(r, 30));
  reader.cancel();
  await assert.rejects(second, /closed/);
  assert.equal(windows.every(w => w.isDestroyed()), true);
  assert.equal(reader.busy, false);
});

test('only the MealMind view\'s own main frame on MealMind\'s address is answered, and closing it ends the read', async () => {
  const handlers = {};
  const ipcMain = { handle: (name, fn) => { handlers[name] = fn; } };
  const view = new EventEmitter();
  view.isDestroyed = () => false;
  view.mainFrame = { url: 'https://seancheren.com/MealMind/recipes' };
  const calls = [];
  let cancelled = null;
  const reader = {
    read: (url, req) => { calls.push([url, req]); return new Promise((_, reject) => { reader.reject = reject; }); },
    cancel: why => { cancelled = why; reader.reject(new Error(why)); },
  };
  installPageReader(ipcMain, { view: () => view, reader });
  const handle = handlers['mealmind:read-page'];
  const other = new EventEmitter();
  await assert.rejects(handle({ sender: other, senderFrame: view.mainFrame }, { url: 'https://a.example/' }), /unavailable/);
  await assert.rejects(handle({ sender: view, senderFrame: { url: view.mainFrame.url } }, { url: 'https://a.example/' }), /unavailable/, 'a subframe');
  const calmind = { url: 'https://seancheren.com/calmind/' };
  await assert.rejects(handle({ sender: view, senderFrame: calmind }, {}), /unavailable/);
  assert.equal(calls.length, 0);
  const pending = handle({ sender: view, senderFrame: view.mainFrame }, { url: 'https://a.example/', stateJs: 'S', snapshotJs: 'P', timeoutMs: 5, settleMs: 1, extra: 'dropped' });
  assert.deepEqual(calls[0], ['https://a.example/', { stateJs: 'S', snapshotJs: 'P', timeoutMs: 5, settleMs: 1 }]);
  view.emit('destroyed');
  await assert.rejects(pending, /closed/);
  assert.equal(cancelled, 'the page reader was closed');
});

test('a window that answers nothing at all is replaced once, and the replacement is read', async () => {
  let made = 0;
  const { windows, reader } = harness({ answers: (js, c) => {
    if (c.n === undefined) c.n = ++made;
    if (c.n === 1) return null; // the first window stays silent
    return js.includes('STATE') ? 'recipe' : RECIPE;
  } });
  assert.equal(await reader.read('https://a.example/r', { ...SCRIPTS, timeoutMs: 2_000 }), RECIPE);
  assert.equal(windows.length, 2, 'one replacement, no more');
  assert(windows.every(w => w.isDestroyed()));
  const silent = harness({ answers: () => null });
  await assert.rejects(silent.reader.read('https://a.example/r', { ...SCRIPTS, timeoutMs: 2_000 }), /took too long/);
  assert.equal(silent.windows.length, 2, 'replaced once, then the time limit');
});

test('a window that answers and then goes silent is replaced once too', async () => {
  let made = 0;
  const { windows, reader } = harness({ answers: (js, c) => {
    if (c.n === undefined) { c.n = ++made; c.asked = 0; }
    if (c.n === 1) return js.includes('STATE') && c.asked++ === 0 ? 'loading' : null; // one answer, then nothing
    return js.includes('STATE') ? 'recipe' : RECIPE;
  } });
  assert.equal(await reader.read('https://a.example/r', { ...SCRIPTS, timeoutMs: 2_000 }), RECIPE);
  assert.equal(windows.length, 2);
});

test('a response from a private address after all (a rebinding name) ends the read with its reason', async () => {
  let h;
  h = harness({
    onLoad: () => setImmediate(() => h.ses.headers({ url: 'https://rebind.example/', ip: '10.0.0.5' }, () => {})),
    answers: js => (js.includes('STATE') ? 'loading' : RECIPE),
  }, { resolve: () => ({ endpoints: [{ address: '93.184.215.14', family: 'ipv4' }] }) });
  await assert.rejects(h.reader.read('https://rebind.example/', { ...SCRIPTS, timeoutMs: 5_000 }), /private network/);
  assert.equal(h.windows[0].isDestroyed(), true);
  assert.equal(h.reader.busy, false);
});

test('a cancelled read finishes its clean-up before the next read starts, so it never clears the new read\'s session', async () => {
  let h;
  const during = [];
  h = harness({ answers: async (js, c) => {
    if (c.n === undefined) c.n = h.windows.findIndex(w => w.webContents === c) + 1;
    if (c.n === 1) { await new Promise(r => setTimeout(r, 150)); return 'loading'; } // a slow evaluation in flight when cancelled
    during.push(h.ses.cleared);
    if (js.includes('STATE')) return during.length < 4 ? 'loading' : 'recipe';
    return RECIPE;
  } });
  const first = h.reader.read('https://a.example/1', { ...SCRIPTS, timeoutMs: 30_000 });
  await new Promise(r => setTimeout(r, 30));
  const second = h.reader.read('https://a.example/2', SCRIPTS);
  await assert.rejects(first, /another page was opened/);
  assert.equal(await second, RECIPE);
  const opened = h.ses.log.indexOf('open 2');
  assert(opened > 0);
  assert.deepEqual(h.ses.log.slice(opened + 1), ['clear'], 'after the second window opened, only its own clean-up cleared');
  assert(during.length >= 4 && during.every(n => n === during[0]), 'nothing cleared while the second read ran');
});

test('the MealMind view can cancel its read; nothing else can', async () => {
  const handlers = {};
  const ipcMain = { handle: (name, fn) => { handlers[name] = fn; } };
  const view = new EventEmitter();
  view.isDestroyed = () => false;
  view.mainFrame = { url: 'https://seancheren.com/MealMind/recipes' };
  const cancels = [];
  installPageReader(ipcMain, { view: () => view, reader: { read: async () => '', cancel: why => cancels.push(why) } });
  const cancel = handlers['mealmind:cancel-read'];
  assert.throws(() => cancel({ sender: new EventEmitter(), senderFrame: view.mainFrame }), /unavailable/);
  assert.throws(() => cancel({ sender: view, senderFrame: { url: 'https://seancheren.com/calmind/' } }), /unavailable/);
  assert.deepEqual(cancels, []);
  cancel({ sender: view, senderFrame: view.mainFrame });
  assert.deepEqual(cancels, ['the page reader was closed']);
});
