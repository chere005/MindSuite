'use strict';

// The page reader in real Electron, hidden, against a loopback server (allowLocal is for this test only):
//   node test/pagereader-e2e.cjs        (npm run test:pagereader; on Linux under xvfb-run)
// It never shows a window and never reaches the network.

const assert = require('node:assert/strict');

if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process');
  const r = spawnSync(require('electron'), [__filename], { stdio: 'inherit', env: { ...process.env, ELECTRON_ENABLE_LOGGING: '' } });
  process.exit(r.status ?? 1);
}

const { app, BrowserWindow, session, powerSaveBlocker, shell } = require('electron');
// An uncaught error ends the test with its message. Electron's own answer is an error box, with a ding, that waits for a click.
process.on('uncaughtException', error => { console.error(error); app.exit(1); });
const http = require('node:http');
const { quiet } = require('../../tools/quiet-time.cjs');

// A public-looking name that resolves to this computer: what a link to a home-network device looks like.
app.commandLine.appendSwitch('host-resolver-rules', 'MAP recipes.example.com 127.0.0.1');
const { createPageReader } = require('../pagereader.cjs');

// The same shape as MealMind's scripts (MealMind/app/src/pagereader.ts), trimmed to what these pages need.
const STATE = `(function(){
  if (document.readyState === 'loading') return 'loading';
  var ld = document.querySelectorAll('script[type*="ld+json" i]');
  for (var i = 0; i < ld.length; i++) if (/Recipe/.test(ld[i].textContent || '')) return 'recipe';
  if (/^\\s*just a moment/i.test(document.title || '')) return 'challenge';
  return 'page';
})()`;
const SNAP = `(function(){
  var d = document.documentElement.cloneNode(true);
  var drop = d.querySelectorAll('script:not([type*="ld+json" i]),style,iframe,audio,video');
  for (var i = 0; i < drop.length; i++) drop[i].parentNode.removeChild(drop[i]);
  return '<!doctype html>' + d.outerHTML;
})()`;
const SCRIPTS = { stateJs: STATE, snapshotJs: SNAP, timeoutMs: 8_000, settleMs: 500 };

const RECIPE = `<!doctype html><title>Soup</title>
<script type="application/ld+json">{"@type":"Recipe","name":"Soup","recipeIngredient":["1 cup water"]}</script>
<audio autoplay src="/tone.wav"></audio>
<script>
  document.cookie = 'seen=1; max-age=3600';
  try { localStorage.setItem('k', 'v'); } catch (e) {}
  try { window.open('https://example.invalid/popup'); } catch (e) {}
  setTimeout(function(){ location.href = 'tel:123'; }, 10);
  setTimeout(function(){ var f = document.createElement('iframe'); f.src = 'itms-apps://x'; document.body.appendChild(f); }, 20);
  try { alert('blocked'); } catch (e) {}
</script><p id="r">Recipe page</p>`;
const CHECK = `<!doctype html><title>Just a moment...</title><p>Checking</p>
<script>setTimeout(function(){ location.replace('/recipe'); }, 700);</script>`;
const PLAIN = '<!doctype html><title>Plain</title><p>No recipe here</p>';

async function main() {
  app.dock?.hide();
  await app.whenReady();
  const server = http.createServer((req, res) => {
    if (req.url === '/recipe') return res.end(RECIPE);
    if (req.url === '/check') return res.end(CHECK);
    if (req.url === '/plain') return res.end(PLAIN);
    if (req.url === '/to-file') { res.writeHead(302, { Location: 'file:///etc/hosts' }); return res.end(); }
    res.writeHead(404); res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const opened = [];
  shell.openExternal = async url => { opened.push(url); };
  let created = 0;
  app.on('browser-window-created', () => { created++; });
  const reader = createPageReader({ BrowserWindow, session, powerSaveBlocker }, { allowLocal: true });
  const ses = session.fromPartition('mindsuite-pagereader');

  const results = [];
  const check = async (name, fn) => {
    try { const skip = await fn(); results.push(skip ? `skip ${name}: ${skip}` : `ok   ${name}`); } catch (error) { results.push(`FAIL ${name}: ${error.stack || error}`); }
  };

  await check('a recipe page is read; its scripts are removed, JSON-LD kept', async () => {
    let muted = null;
    const watch = (_e, w) => { setTimeout(() => { if (!w.isDestroyed()) muted = w.webContents.isAudioMuted(); }, 50); };
    app.once('browser-window-created', watch);
    const html = await reader.read(base + '/recipe', SCRIPTS);
    assert.match(html, /"@type":"Recipe"/);
    assert.match(html, /Recipe page/);
    assert.doesNotMatch(html, /document\.cookie/);
    assert.equal(muted, true, 'the window was muted');
  });
  await check('nothing was handed to the OS and no popup opened', async () => {
    assert.deepEqual(opened, []);
    assert.equal(created, 1, 'one window per read, no popup');
    assert.equal(BrowserWindow.getAllWindows().length, 0, 'the reader window is gone');
  });
  await check('the session keeps no cookies or storage after a read', async () => {
    assert.deepEqual(await ses.cookies.get({}), []);
  });
  await check('a check page that clears itself is waited out and read', async () => {
    const took = async () => { const t = Date.now(); assert.match(await reader.read(base + '/check', SCRIPTS), /"@type":"Recipe"/); return Date.now() - t; };
    const { skip } = await quiet('pagereader: a check page is not waited out to the time limit', async () => assert(await took() < 6_000));
    if (skip) await took();
    return skip;
  });
  await check('a plain page is read once it settles', async () => {
    assert.match(await reader.read(base + '/plain', SCRIPTS), /No recipe here/);
  });
  await check('a redirect to file: is refused; no local file comes back', async () => {
    let html = '';
    try { html = await reader.read(base + '/to-file', { ...SCRIPTS, timeoutMs: 3_000 }); } catch { /* refused outright is fine too */ }
    assert.doesNotMatch(html, /localhost|broadcasthost/);
  });
  await check('a dead address fails with a reason', async () => {
    await assert.rejects(reader.read('http://127.0.0.1:9/', { ...SCRIPTS, timeoutMs: 5_000 }), /did not open|too long/);
  });
  await check('no window is left', async () => { assert.equal(BrowserWindow.getAllWindows().length, 0); });
  // Last: the real reader's rules (allowLocal off) replace the test reader's on the shared session.
  await check('a public-looking name that resolves to a private address is refused before its request goes', async () => {
    let served = 0;
    const count = () => { served++; };
    server.on('request', count);
    const strict = createPageReader({ BrowserWindow, session, powerSaveBlocker });
    const port = server.address().port;
    await assert.rejects(strict.read(`http://recipes.example.com:${port}/recipe`, { ...SCRIPTS, timeoutMs: 5_000 }), /did not open|too long/);
    await assert.rejects(strict.read(`http://router.lan:${port}/recipe`, SCRIPTS), /web link/);
    server.off('request', count);
    assert.equal(served, 0, 'the local server was never asked');
    assert.equal(BrowserWindow.getAllWindows().length, 0);
  });

  server.close();
  console.log(results.join('\n'));
  app.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
}

app.on('window-all-closed', () => { /* the test decides when to quit */ });
main().catch(error => { console.error(error); app.exit(1); });
