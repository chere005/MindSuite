'use strict';

// The loopback listener (signin-loopback.cjs), mirroring the retired Rust listener's tests (tauri-plugin-mind-signin
// src/loopback.rs). Everything stays on 127.0.0.1.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { checkUrl, listen, queryParam, validState } = require('../shell/signin-loopback.cjs');
const { quiet } = require('../../../tools/quiet-time.cjs');

const STATE = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ-_';
const ORIGIN = 'https://seancheren.com';

/** One raw request; the whole answer as text ('' when the connection was refused or reset). */
function raw(port, text) {
  return new Promise(resolve => {
    let out = '';
    const s = net.connect(port, '127.0.0.1', () => s.write(text));
    s.setEncoding('utf8');
    s.on('data', d => { out += d; });
    s.on('end', () => resolve(out));
    s.on('error', () => resolve(out));
    s.setTimeout(5000, () => { s.destroy(); resolve(out); });
  });
}
const get = (port, target) => raw(port, `GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`);

/** `run` resolves to the ms it took: judged in quiet time, or run unjudged and reported as skipped on a machine too busy to judge. */
async function takesUnder(t, ms, run) {
  const { skip } = await quiet(t.name, async () => { const took = await run(); assert.ok(took < ms, `took ${took} ms`); });
  if (skip) { await run(); t.skip(skip); }
}

test('the state bounds', () => {
  assert.ok(validState(STATE));
  assert.ok(validState('a'.repeat(43)));
  assert.ok(validState('a'.repeat(128)));
  for (const bad of ['a'.repeat(42), 'a'.repeat(129), 'a'.repeat(43) + '+', 'a'.repeat(43) + '/', 'a'.repeat(43) + ' ', '', null, 7]) {
    assert.ok(!validState(bad), String(bad));
  }
});

test('the first value of a query parameter, as written', () => {
  assert.equal(queryParam('code=a&state=b', 'state'), 'b');
  assert.equal(queryParam('code=a&state=b&state=c', 'state'), 'b');
  assert.equal(queryParam('code=a', 'state'), null);
  assert.equal(queryParam('flag&state=', 'state'), '');
  assert.equal(queryParam('xstate=a', 'state'), null);
});

test('it binds 127.0.0.1 only and refuses a bad state', async () => {
  await assert.rejects(listen('short'), /invalid state/);
  const p = await listen(STATE);
  assert.ok(p.port >= 1024);
  // Nothing answers on another address of this machine at that port (the wildcard is never bound).
  const other = await new Promise(resolve => {
    const s = net.connect({ port: p.port, host: '::1' }, () => { s.destroy(); resolve('connected'); });
    s.on('error', () => resolve('refused'));
  });
  assert.equal(other, 'refused');
  p.cancel();
  assert.equal(await p.wait(), null);
});

test('a wrong state gets 400, anything else 404, then the right one gets 200 and the query; then it is closed', async () => {
  const p = await listen(STATE, { appName: 'CalMind <&>', limitMs: 10_000 });
  const code = 'c0de'.repeat(16);
  const q = `code=${code}&state=${STATE}`;
  const wrong = await get(p.port, `/signin?code=${'0'.repeat(64)}&state=wrong`);
  const none = await get(p.port, '/signin');
  const favicon = await get(p.port, '/favicon.ico');
  const post = await raw(p.port, `POST /signin?state=${STATE} HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\n\r\n`);
  const right = await get(p.port, `/signin?${q}`);
  assert.equal(await p.wait(), q);
  assert.match(wrong, /^HTTP\/1\.1 400/);
  assert.match(none, /^HTTP\/1\.1 400/);
  assert.match(favicon, /^HTTP\/1\.1 404/);
  assert.match(post, /^HTTP\/1\.1 404/);
  assert.match(right, /^HTTP\/1\.1 200/);
  assert.ok(right.includes('CalMind &lt;&amp;&gt; has your sign-in. You can close this tab and go back to CalMind &lt;&amp;&gt;.'));
  assert.ok(!right.includes(code), 'the answer page must not hold the code');
  assert.ok(!right.includes(STATE), 'the answer page must not hold the state');
  assert.ok(!wrong.includes('wrong'), 'nothing is reflected');
  assert.match(right, /Referrer-Policy: no-referrer/i);
  assert.match(right, /Cache-Control: no-store/i);
  // One attempt: a second hit with the same state reaches nothing.
  await new Promise(r => setTimeout(r, 50));
  assert.equal(await get(p.port, `/signin?${q}`), '');
});

test('an error return with our state is handed over too', async () => {
  const p = await listen(STATE);
  const q = `error=access_denied&state=${STATE}`;
  assert.match(await get(p.port, `/signin?${q}`), /^HTTP\/1\.1 200/);
  assert.equal(await p.wait(), q);
});

test('cancel ends the wait quickly', t => takesUnder(t, 500, async () => {
  const p = await listen(STATE, { limitMs: 30_000 });
  const started = Date.now();
  setTimeout(() => p.cancel(), 150);
  assert.equal(await p.wait(), null);
  return Date.now() - started;
}));

test('the limit is a timeout', async () => {
  const p = await listen(STATE, { limitMs: 300 });
  await assert.rejects(p.wait(), { message: 'timeout' });
});

for (const cancel of [false, true]) {
  test(`an idle connection cannot delay ${cancel ? 'cancel' : 'the overall timeout'}`, t => takesUnder(t, 700, async () => {
    const p = await listen(STATE, { limitMs: 300 });
    const idle = net.connect(p.port, '127.0.0.1', () => idle.write('GET /signin?state='));
    idle.on('error', () => {});
    if (cancel) setTimeout(() => p.cancel(), 150);
    const started = Date.now();
    if (cancel) assert.equal(await p.wait(), null);
    else await assert.rejects(p.wait(), { message: 'timeout' });
    const took = Date.now() - started;
    idle.destroy();
    return took;
  }));
}

test('a connection that says nothing, or junk, does not end the wait', async () => {
  const p = await listen(STATE, { limitMs: 15_000 });
  const q = `code=${'ab'.repeat(32)}&state=${STATE}`;
  await new Promise(resolve => { const s = net.connect(p.port, '127.0.0.1', () => { s.destroy(); resolve(); }); });
  await raw(p.port, '\x00\x01garbage\r\n\r\n');
  assert.match(await get(p.port, `/signin?${q}`), /^HTTP\/1\.1 200/);
  assert.equal(await p.wait(), q);
});

test('only the suite\'s account pages may be opened in the browser', () => {
  for (const u of [
    'https://seancheren.com/account/',
    'https://seancheren.com/account/app/?app=calmind&redirect_uri=http%3A%2F%2F127.0.0.1%3A5000%2Fsignin&state=a-b_c&code_challenge=x&code_challenge_method=S256',
    'https://seancheren.com/account/?view=recover&next=%2Faccount%2Fapp%2F%3Fapp%3Dcalmind',
    'https://test.seancheren.com/account/app/',
    'https://seancheren.com/test/account/',
    'https://seancheren.com/dev/account/app/?a=b',
  ]) assert.ok(checkUrl(u, ORIGIN), u);
  for (const u of [
    'javascript:alert(1)', 'file:///etc/passwd', 'https://seancheren.com/account/x', 'https://seancheren.com/account',
    'https://seancheren.com/other/', 'https://seancheren.com/calmind/', 'https://seancheren.com/test/test/account/',
    'https://seancheren.com/account/#frag', 'https://seancheren.com/account/?a="b', 'https://seancheren.com/account/?a=b c',
    "https://seancheren.com/account/?a=b'c", 'https://user@seancheren.com/account/', 'https://seancheren.com:443/account/',
    'https://Seancheren.com/account/', 'https:///account/', 'http://seancheren.com/account/', 'http://127.0.0.1:8905/account/',
    'https://evil.example/account/', 'https://seancheren.com.evil.example/account/', 'https://staging.seancheren.com/account/',
    'ftp://seancheren.com/account/', '', null, `https://seancheren.com/account/?${'a'.repeat(2049)}`,
  ]) assert.ok(!checkUrl(u, ORIGIN), String(u));
});
