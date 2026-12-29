'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

// The hidden integration smoke, on macOS, Windows and Linux (CI runs it on the packaged Windows and Linux builds):
//   node test/smoke.cjs [<packaged MindSuite executable>]
// The CalMind tab is the installed CalMind app: a packaged MindSuite looks for it where CalMind's installer puts it, as it
// does for a person. MINDSUITE_SMOKE_CALMIND names another (an app.asar or a staged CalMind/apps/desktop, the default from
// source). MINDSUITE_SMOKE_MEALMIND names a MealMind export; without one a stand-in page is used, since the pane is the live
// site and this reaches no network.

const directory = resolve(__dirname, '..');
const options = process.argv.slice(2);
const supplied = options[0];
const electron = supplied ? resolve(supplied) : require('electron');
const appArgs = supplied ? [] : [directory];
// Hosted runners are slower than a developer's Mac; there every wait gets three times as long.
const patience = process.env.CI ? 3 : 1;
const calmind = process.env.MINDSUITE_SMOKE_CALMIND || (supplied ? null : resolve(directory, '../CalMind/apps/desktop'));

/** The page the CalMind app at hand opens with, read from the app itself. */
async function calmindPage() {
  const archive = calmind || require('../calmind-host.cjs').location().archive;
  if ((await stat(archive)).isDirectory()) return readFile(join(archive, 'web', 'index.html'), 'utf8');
  return require('@electron/asar').extractFile(archive, join('web', 'index.html')).toString('utf8');
}

async function waitFor(fn, description) {
  for (let attempt = 0; attempt < 100 * patience; attempt++) {
    const value = await fn();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for ' + description);
}

async function evaluate(target, expression) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await once(ws, 'open', { signal: AbortSignal.timeout(5000) });
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP evaluation timed out: ' + expression)), 10000 * patience);
      ws.addEventListener('close', () => {
        clearTimeout(timer);
        reject(new Error('CDP target closed: ' + expression));
      }, { once: true });
      ws.addEventListener('message', event => {
        const response = JSON.parse(event.data);
        if (response.id !== 1) return;
        clearTimeout(timer);
        const error = response.error || response.result.exceptionDetails;
        if (error) reject(new Error(JSON.stringify(error)));
        else resolve(response.result.result.value);
      });
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
        expression, awaitPromise: true, returnByValue: true,
      } }));
    });
  } finally { ws.close(); }
}

async function launch(root) {
  const args = [...appArgs, '--remote-debugging-port=0', '--user-data-dir=' + join(root, 'profile')];
  const child = spawn(electron, args, {
    env: { ...process.env, MINDSUITE_SMOKE_ROOT: root, MINDSUITE_CLOSE_ANSWERS: '0,1', ...(calmind && { MINDSUITE_SMOKE_CALMIND: calmind }) }, stdio: ['ignore', 'ignore', 'pipe'],
  });
  let log = '';
  child.stderr.on('data', chunk => { log += chunk; });
  try {
    const port = await waitFor(() => {
      if (child.exitCode !== null) throw new Error('MindSuite exited early: ' + log);
      return log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//)?.[1];
    }, 'the hidden window');
    const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) })).json();
    // A page that never opens says why: the open targets, what the shell's panes show (an app's open error lands there), stderr.
    const page = async name => {
      try { return await waitFor(async () => (await targets()).find(target => target.url.endsWith(name)), name); } catch (error) {
        const open = await targets().catch(() => []);
        const shell = open.find(target => target.url.endsWith('/shell.html'));
        const panes = shell ? await evaluate(shell, 'JSON.stringify([...document.querySelectorAll("#left, #right")].map(pane => pane.id + ": " + pane.textContent.trim()))').catch(e => String(e)) : 'no shell';
        throw new Error(`${error.message}\ntargets: ${open.map(target => target.url).join(', ')}\npanes: ${panes}\nstderr: ${log.slice(-3000)}`);
      }
    };
    // Quit the way the menu does. The shell's own window.close() is no substitute: Electron then destroys the window with no `close` event,
    // so nothing main.cjs does before closing would run.
    const quit = async () => {
      const ws = new WebSocket(log.match(/DevTools listening on (ws:\S+)/)[1]);
      await once(ws, 'open', { signal: AbortSignal.timeout(5000) });
      ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
      ws.addEventListener('error', () => {});
    };
    return { child, page, quit, log: () => log };
  } catch (error) { child.kill(); throw error; }
}

/** Quit and wait for the app to flush and exit. */
async function closeAndCheck(running) {
  const exited = once(running.child, 'exit', { signal: AbortSignal.timeout(15000) });
  const [, result] = await Promise.all([running.quit(), exited]);
  assert.equal(result[0], 0, 'the app closed cleanly');
}

async function cleanup(root, running) {
  if (running && running.child.exitCode === null && running.child.signalCode === null) {
    const exited = once(running.child, 'exit');
    running.child.kill('SIGKILL');
    await exited;
  }
  // Windows holds a dead app's files a moment longer: retry, and never let cleanup hide the smoke's own result.
  await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }).catch(error => console.error('cleanup:', error.message));
}

// MealMind (the live site's page) and AcctMind (the one local export) run in sessions of their own; AcctMind has its Tauri shell's iCloud bridge; CalMind and MealMind only the browser sign-in's.
async function localApps(shell, running) {
  await evaluate(shell, 'window.suite.select("mealmind", "left")');
  const meal = await running.page('/MealMind/');
  const mealUi = await waitFor(() => evaluate(meal, 'document.querySelector("#root")?.textContent?.trim()'), 'the MealMind page');
  assert.match(mealUi, /MealMind|Sign in|Recipe|Meal|Pantry/i, mealUi);
  // MealMind's bridge is the browser sign-in's four commands only (the CalMind app's shell/appsignin.cjs): nothing else gets through.
  assert.equal(await evaluate(meal, 'typeof window.__TAURI__?.core?.invoke'), 'function', 'MealMind signs in through the browser');
  await assert.rejects(evaluate(meal, 'window.__TAURI__.core.invoke("plugin:fs|read", {})'));
  assert.match(await evaluate(meal, 'fetch(location.href).then(r => r.headers.get("content-security-policy"))'), /form-action 'none'/);
  await evaluate(shell, 'window.suite.select("acctmind", "left")');
  const acct = await running.page('/AcctMind/');
  await waitFor(() => evaluate(acct, 'document.querySelector("#root")?.textContent?.trim()'), 'the local AcctMind page');
  assert(await evaluate(acct, 'localStorage.getItem("acctmind.store.v1")'), 'the standalone ledger was taken over');
  const handoff = await readdir(join(process.env.MINDSUITE_SMOKE_ROOT_DIR, 'profile', 'handoff'));
  assert.equal(handoff.length, 1);
  assert.match(handoff[0], /^acctmind\.\d+\.imported$/);
  const invoke = (command, args) => evaluate(acct, `window.__TAURI__.core.invoke(${JSON.stringify(command)}${args ? ', ' + JSON.stringify(args) : ''})`);
  await assert.rejects(invoke('plugin:fs|read', {}), /not available/);
  assert.equal(await evaluate(acct, 'fetch("https://seancheren.com/calmind/api/index.php").then(r => r.status, () => 0)'), 503, 'AcctMind reaches no server');
  if (process.platform === 'darwin') {
    assert.equal(await invoke('icloud_available'), true);
    assert.equal(await invoke('icloud_write', { value: '{"v":1,"txns":[]}' }), true);
    assert.equal(await invoke('icloud_read'), '{"v":1,"txns":[]}');
    await stat(join(process.env.MINDSUITE_SMOKE_ROOT_DIR, 'Library/Mobile Documents/iCloud~com~seancheren~acctmind/Documents/store.json'));
  } else {
    assert.equal(await invoke('icloud_status'), 'not macOS');
    assert.equal(await invoke('icloud_write', { value: 'x' }), false);
  }
  await evaluate(shell, 'window.suite.select("calmind", "left")');
  console.log('MealMind and AcctMind opened; AcctMind took over the standalone ledger and has its iCloud bridge.');
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'mindsuite-smoke-'));
  process.env.MINDSUITE_SMOKE_ROOT_DIR = root;
  let running;
  try {
    await mkdir(join(root, 'profile', 'handoff'), { recursive: true });
    // The standalone AcctMind's final release leaves its ledger here; MindSuite's AcctMind takes it over once.
    await writeFile(join(root, 'profile', 'handoff', 'acctmind.json'), JSON.stringify({ key: 'acctmind.store.v1', value: '{"v":1,"txns":[]}' }));
    if (process.platform === 'darwin') await mkdir(join(root, 'Library/Mobile Documents/iCloud~com~seancheren~acctmind'), { recursive: true });
    if (!process.env.MINDSUITE_SMOKE_MEALMIND) {
      await mkdir(join(root, 'mealmind'));
      await writeFile(join(root, 'mealmind', 'index.html'), '<!doctype html><title>MealMind</title><div id="root">MealMind</div>');
    }
    running = await launch(root);
    const shell = await running.page('/shell.html');
    const cal = await running.page('/calmind/');
    const ui = await waitFor(() => evaluate(cal, 'document.querySelector("#root")?.textContent?.trim()'), 'the local CalMind title');
    assert.match(ui, /CalMind|Reminders|Calendar/i);
    // The CalMind tab is the installed CalMind app: byte for byte its page, and nothing of CalMind's is in MindSuite.
    assert.equal(await evaluate(cal, 'fetch("/calmind/index.html").then(r => r.text())'), await calmindPage(), 'the CalMind tab is the installed CalMind');
    if (supplied) {
      require('../tools/check-no-copies.cjs').checkResources(process.platform === 'darwin' ? resolve(electron, '../../Resources') : resolve(electron, '..', 'resources'));
    }
    // CalMind's bridge is the browser sign-in's four commands only (the CalMind app's shell/appsignin.cjs): nothing else gets through.
    assert.equal(await evaluate(cal, 'typeof window.__TAURI__?.core?.invoke'), 'function', 'CalMind signs in through the browser');
    await assert.rejects(evaluate(cal, 'window.__TAURI__.core.invoke("plugin:fs|read", {})'));
    const policy = 'fetch(location.href).then(r => r.headers.get("content-security-policy"))';
    assert.match(await evaluate(cal, policy), /script-src 'self' 'sha256-/);
    await localApps(shell, running);
    await evaluate(shell, 'window.suite.split()');
    await waitFor(() => evaluate(shell, '!document.querySelector("header .pane-tools").hidden'), 'the pane icon row');
    await evaluate(shell, 'document.querySelector("header .pane-tools button[data-app=mealmind]").click()');
    await running.page('/MealMind/');
    assert.equal(await evaluate(shell, 'document.querySelectorAll("header nav [aria-selected=true]").length'), 1);
    await evaluate(shell, 'window.suite.picker({order: ["calmind", "|", "mealmind"], hidden: ["acctmind"]})');
    await waitFor(() => evaluate(shell, 'document.getElementById("app-acctmind").hidden'), 'the hidden picker entry');
    const alignment = 'Math.abs(document.querySelector("header .pane-tools").getBoundingClientRect().left - document.querySelector("#divider").getBoundingClientRect().right) <= 1';
    assert.equal(await evaluate(shell, alignment), true);
    const { bounds } = await evaluate(shell, 'window.suite.state()');
    assert(Math.abs(bounds.calmind.width - bounds.mealmind.width) <= 1);
    assert(bounds.calmind.width > 300 && bounds.mealmind.x > bounds.calmind.x);
    await evaluate(shell, 'window.suite.resize(.65)');
    const resized = await evaluate(shell, 'window.suite.state()');
    assert.equal(resized.ratio, .65);
    await waitFor(() => evaluate(shell, alignment), 'the icon row following the divider');
    assert(resized.bounds.calmind.width > resized.bounds.mealmind.width, JSON.stringify(resized.bounds));
    await evaluate(shell, 'document.getElementById("divider").dispatchEvent(new MouseEvent("dblclick"))');
    await waitFor(async () => (await evaluate(shell, 'window.suite.state()')).ratio === .5, 'a double-click reset');
    assert.equal(await evaluate(shell, alignment), true);
    await evaluate(shell, 'window.suite.resize(.6)');
    // The suite menu holds MindSuite's update item and the one sign-in and sign-out for every account app (suite-signin.cjs).
    await waitFor(async () => (await evaluate(shell, 'window.suite.state()')).menu?.some(([, labels]) => labels.includes('Check for Updates…')), 'the suite menu with its update item');
    assert.ok((await evaluate(shell, 'window.suite.state()')).menu.some(([, items]) => items.includes('Sign In to MindSuite…') && items.includes('Sign Out of MindSuite')),
      'the MindSuite account items');
    // Words that are not saved: the person is asked before anything closes, and Keep Writing leaves every page as it was (closing.cjs).
    const meal = await running.page('/MealMind/');
    await evaluate(meal, 'window.words = "half a recipe"; window.addEventListener("beforeunload", event => { if (window.words) event.preventDefault(); }); true');
    await running.quit();
    await waitFor(() => /asked before closing: MealMind has words/.test(running.log()), 'the question before closing');
    assert.equal(running.child.exitCode, null, 'Keep Writing keeps MindSuite open');
    assert.equal(await evaluate(await running.page('/MealMind/'), 'window.words'), 'half a recipe', 'the page and its words are still there');
    assert.ok((await evaluate(shell, 'window.suite.state()')).bounds.mealmind, 'the pane is still shown');
    await closeAndCheck(running); // Close Anyway, the second answer
    console.log('Unsaved words were asked about; the first window saved and closed.');
    running = await launch(root);
    const restored = await running.page('/shell.html');
    await waitFor(async () => {
      const state = await evaluate(restored, 'window.suite?.state()');
      return state?.right === 'mealmind' && state?.ratio === .6 && state.picker.hidden.includes('acctmind');
    }, 'both restored panes and their saved size');
    await running.page('/calmind/');
    await running.page('/MealMind/');
    console.log('The second window restored the saved split proportions.');
    await closeAndCheck(running);
    console.log(`Hidden ${process.platform} smoke passed: the installed CalMind, MealMind, AcctMind, split layout and restart.`);
  } catch (error) {
    if (running) console.error(running.log());
    throw error;
  } finally {
    await cleanup(root, running);
  }
}

// A smoke that cannot finish fails instead of hanging the job (a leftover child can keep this process alive).
const watchdog = setTimeout(() => { console.error('smoke: gave up after 10 minutes'); process.exit(1); }, 10 * 60 * 1000 * patience);
watchdog.unref();
main().then(() => process.exit(process.exitCode ?? 0), error => { console.error(error); process.exit(1); });
