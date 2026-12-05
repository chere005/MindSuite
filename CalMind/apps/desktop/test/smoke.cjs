'use strict';

// The hidden integration smoke of the CalMind desktop app, on macOS, Windows and Linux (CI runs it on the packaged
// Windows and Linux builds):
//
//   node test/smoke.cjs [<packaged CalMind executable>]
//
// The app runs hidden with disposable data (CALMIND_SMOKE_ROOT) and no network: its bundled export opens offline, the
// site's API goes to a loopback stand-in (CALMIND_SMOKE_API) started here, the system browser is a note in the fixture,
// and the sign-in's return is played on the app's real loopback listener.

const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const http = require('node:http');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');

const directory = resolve(__dirname, '..');
const supplied = process.argv[2];
const electron = supplied ? resolve(supplied) : require('electron');
const appArgs = supplied ? [] : [directory];
const patience = process.env.CI ? 3 : 1;
const STATE = 'smokesmokesmokesmokesmokesmokesmokesmokesmoke';

async function waitFor(fn, description) {
  for (let attempt = 0; attempt < 150 * patience; attempt++) {
    const value = await fn().catch(() => null);
    if (value) return value;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('Timed out waiting for ' + description);
}

async function evaluate(target, expression) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await once(ws, 'open', { signal: AbortSignal.timeout(5000) });
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP evaluation timed out: ' + expression)), 10000 * patience);
      ws.addEventListener('message', event => {
        const response = JSON.parse(event.data);
        if (response.id !== 1) return;
        clearTimeout(timer);
        const error = response.error || response.result.exceptionDetails;
        if (error) reject(new Error(JSON.stringify(error)));
        else resolve(response.result.result.value);
      });
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
  } finally { ws.close(); }
}

/** The site's API, as far as this smoke needs it: every request is noted, and answered with a fixed JSON body. */
function fakeApi() {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, body });
      res.writeHead(req.url.startsWith('/calmind/api/') ? 200 : 404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, smoke: true, error: 'the smoke API answers nothing real' }));
    });
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, seen, origin: `http://127.0.0.1:${server.address().port}` })));
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'calmind-smoke-'));
  const api = await fakeApi();
  let child, log = '';
  try {
    child = spawn(electron, [...appArgs, '--remote-debugging-port=0'], {
      env: { ...process.env, CALMIND_SMOKE_ROOT: root, CALMIND_SMOKE_API: api.origin }, stdio: ['ignore', 'ignore', 'pipe'],
    });
    child.stderr.on('data', chunk => { log += chunk; });
    const port = await waitFor(async () => {
      if (child.exitCode !== null) throw new Error('CalMind exited early: ' + log);
      return log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//)?.[1];
    }, 'the hidden window');
    const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) })).json();
    const page = await waitFor(async () => (await targets()).find(target => target.url === 'https://seancheren.com/calmind/'), 'the CalMind page');

    // 1. The bundled export opens offline, under the shell's policy, with no service worker.
    const ui = await waitFor(() => evaluate(page, 'document.querySelector("#root")?.textContent?.trim()'), 'CalMind to draw');
    assert.match(ui, /CalMind|Sign in|Reminders|Calendar/i, ui);
    assert.match(await evaluate(page, 'fetch(location.href).then(r => r.headers.get("content-security-policy"))'), /script-src 'self'[^;]*; [^]*form-action 'none'/);
    assert.equal(await evaluate(page, 'fetch("/calmind/sw.js").then(r => r.status)'), 404, 'no service worker is served');
    assert.equal(await evaluate(page, 'fetch("/calmind/.staged.json").then(r => r.status)'), 404, 'no dot file is served');
    assert.equal(await evaluate(page, 'typeof require'), 'undefined', 'no Node in the page');

    // 2. The API passes through (to the stand-in), and nothing else reaches a network.
    const answer = await evaluate(page, 'fetch("/calmind/api/index.php?probe=1", { method: "POST", body: "{\\"action\\":\\"probe\\"}" }).then(r => r.json())');
    assert.equal(answer.smoke, true);
    assert.ok(api.seen.some(r => r.method === 'POST' && r.url === '/calmind/api/index.php?probe=1' && r.body === '{"action":"probe"}'), JSON.stringify(api.seen));
    assert.equal(await evaluate(page, 'fetch("https://example.com/").then(r => r.status, () => 0)'), 0, 'another site is unreachable');

    // 3. The window stays CalMind's: another site, an account page and a popup never load in it.
    await evaluate(page, 'location.href = "https://example.com/"; true').catch(() => {});
    await evaluate(page, 'location.href = "https://seancheren.com/account/?view=passkeys"; true').catch(() => {});
    await evaluate(page, 'window.open("https://example.org/"); true');
    await new Promise(r => setTimeout(r, 500));
    const still = await waitFor(async () => (await targets()).find(target => target.type === 'page'), 'the page after navigations');
    assert.equal(still.url, 'https://seancheren.com/calmind/', 'the window did not leave CalMind');
    assert.equal((await targets()).filter(target => target.type === 'page').length, 1, 'no popup window');

    // 4. Sign-in through the system browser: the sign-in commands, the browser half noted, the return played on the loopback.
    const invoke = (cmd, args) => evaluate(page, `window.__TAURI__.core.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args ?? {})}).then(v => ({ ok: true, v }), e => ({ ok: false, e: e.message }))`);
    const listen = await invoke('signin_listen', { state: STATE });
    assert.equal(listen.ok, true, JSON.stringify(listen));
    const authorize = `https://seancheren.com/account/app/?app=calmind&redirect_uri=${encodeURIComponent(`http://127.0.0.1:${listen.v}/signin`)}&state=${STATE}&code_challenge=x&code_challenge_method=S256`;
    assert.deepEqual(await invoke('open_in_browser', { url: authorize }), { ok: true, v: null });
    const opened = JSON.parse(await readFile(join(root, 'opened.json'), 'utf8'));
    assert.ok(opened.includes(authorize), 'the account page went to the system browser');
    assert.ok(opened.some(url => url.includes('view=passkeys')), 'the account page the page navigated to went to the system browser');
    const waiting = invoke('signin_wait');
    const code = 'c0de'.repeat(16);
    const status = await fetch(`http://127.0.0.1:${listen.v}/signin?code=${code}&state=${STATE}`).then(r => r.status);
    assert.equal(status, 200);
    assert.deepEqual(await waiting, { ok: true, v: `code=${code}&state=${STATE}` });
    // MindSuite's one-sign-in commands are not the standalone app's: the page reads that as "no suite".
    assert.deepEqual(await invoke('signin_suite_take'), { ok: false, e: 'unavailable' });
    assert.deepEqual(await invoke('plugin:fs|read'), { ok: false, e: 'unavailable' });

    // 5. The menu has the app's own update item; updates are off while testing.
    const menu = JSON.parse(await readFile(join(root, 'menu.json'), 'utf8'));
    assert.ok(menu.some(([, items]) => items.includes('Check for Updates…')), JSON.stringify(menu));
    assert.ok(!menu.some(([, items]) => items.some(item => /MindSuite/.test(item ?? ''))), 'nothing of MindSuite in the menu');
    if (process.platform === 'darwin') {
      const dock = await waitFor(async () => {
        const png = await readFile(join(root, 'dock.png'));
        return png.length > 24 ? png : null;
      }, 'the live Dock icon');
      assert.equal(dock.toString('hex', 0, 8), '89504e470d0a1a0a');
      assert.equal(dock.readUInt32BE(16), 256, 'the Dock icon width');
      assert.equal(dock.readUInt32BE(20), 256, 'the Dock icon height');
      assert.doesNotMatch(log, /CalMind Dock icon:/);
      if (supplied) {
        // Load the shipped extension in a windowless host without pinning a test app in the user's Dock.
        const probe = join(root, 'dock-tile');
        const plugIn = resolve(dirname(electron), '../PlugIns/CalMindDockTile.docktileplugin');
        const options = { stdio: 'inherit', timeout: 30_000 };
        execFileSync('/usr/bin/xcrun', ['--sdk', 'macosx', 'clang', '-fobjc-arc', '-Wall', '-Wextra', '-Werror', '-framework', 'AppKit',
          join(__dirname, 'dock-tile.m'), '-o', probe], options);
        execFileSync(probe, [plugIn], options);
      }
    }
    console.log(`Hidden ${process.platform} smoke passed: the bundled CalMind opened offline, kept its window, reached only the stand-in API and signed in over the loopback.`);
  } catch (error) {
    console.error(log.slice(-4000));
    throw error;
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGKILL');
      await exited;
    }
    api.server.close();
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }).catch(error => console.error('cleanup:', error.message));
  }
}

const watchdog = setTimeout(() => { console.error('smoke: gave up after 5 minutes'); process.exit(1); }, 5 * 60 * 1000 * patience);
watchdog.unref();
main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
