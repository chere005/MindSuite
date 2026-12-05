'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, mkdir, readdir, readFile, readlink, realpath, rm, stat, writeFile } = require('node:fs/promises');
const { hostname, tmpdir } = require('node:os');
const { join, resolve, sep } = require('node:path');

// The hidden integration smoke, on macOS, Windows and Linux (CI runs it on the packaged Windows and Linux builds):
//   node test/smoke.cjs [<packaged MindSuite executable>]
// The focused lost-lease regression uses the POSIX singleton symlink:
//   node test/smoke.cjs --scroll-lease-quit [<packaged MindSuite executable>]

const directory = resolve(__dirname, '..');
const options = process.argv.slice(2);
const leaseQuitOnly = options.includes('--scroll-lease-quit');
const supplied = options.find(argument => argument !== '--scroll-lease-quit');
const electron = supplied ? resolve(supplied) : require('electron');
const appArgs = supplied ? [] : [directory];
// Hosted runners are slower than a developer's Mac; there every wait gets three times as long.
const patience = process.env.CI ? 3 : 1;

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
    env: { ...process.env, MINDSUITE_SMOKE_ROOT: root }, stdio: ['ignore', 'ignore', 'pipe'],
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
    return { child, page, log: () => log };
  } catch (error) { child.kill(); throw error; }
}

async function proveExclusive(root, profile = 'documents/ScrollMind/App') {
  const child = spawn(electron, [...appArgs, '--mindsuite-scroll-lease'], {
    env: { ...process.env, MINDSUITE_SCROLL_PROFILE: join(root, profile) },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  try {
    // The first "locked"/"busy" line is the answer; Windows prints a blank line before it.
    let output = '';
    const answer = await new Promise((resolve, reject) => {
      child.stdout.on('data', chunk => {
        output += chunk;
        const line = output.split(/\r?\n/).slice(0, -1).map(text => text.trim()).find(text => text === 'busy' || text === 'locked');
        if (line) resolve(line);
      });
      child.once('exit', code => reject(new Error(`the second lease exited (${code}) without answering: ${JSON.stringify(output)}`)));
    });
    assert.equal(answer, 'busy', 'a second editor uses the same exclusive lock');
  } finally { child.stdin.end(); }
}

async function closeAndCheck(running, scroll) {
  const exited = once(running.child, 'exit', { signal: AbortSignal.timeout(15000) });
  const [, result] = await Promise.all([evaluate(scroll, 'setTimeout(() => window.scrollmind.quit(), 150); true'), exited]);
  assert.equal(result[0], 0, 'the bundled app closed after flushing ScrollMind');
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

async function stopFixtureLease(root, running) {
  const lock = await readlink(join(root, 'documents', 'ScrollMind', 'App', 'SingletonLock'));
  const prefix = hostname() + '-';
  assert(lock.startsWith(prefix), 'the fixture lease belongs to this host');
  const pid = Number(lock.slice(prefix.length));
  assert(Number.isSafeInteger(pid) && pid > 1, 'the fixture lock identifies a process');
  const owner = execFileSync('ps', ['-p', String(pid), '-o', 'ppid=', '-o', 'args='], { encoding: 'utf8', timeout: 3000 }).trim();
  const [, parent, args] = owner.match(/^(\d+)\s+(.+)$/) ?? [];
  assert.equal(Number(parent), running.child.pid, 'the fixture app started this process');
  assert.match(args, /(?:^|\s)--mindsuite-scroll-lease(?:\s|$)/, 'the fixture process is a ScrollMind lease helper');
  process.kill(pid, 'SIGKILL');
  await waitFor(() => running.log().includes('the ScrollMind lease ended on its own'), 'the app to observe its lost lease');
}

async function closeAfterLeaseLoss(running, scroll, expectedCode) {
  const closed = once(running.child, 'close', { signal: AbortSignal.timeout(15000) });
  const [, [code, signal]] = await Promise.all([evaluate(scroll, 'setTimeout(() => window.scrollmind.quit(), 150); true'), closed]);
  assert.equal(signal, null, running.log());
  assert.equal(code, expectedCode, running.log());
  assert.doesNotMatch(running.log(), /ScrollMind is still saving/);
}

async function checkLostLeaseQuit() {
  assert.notEqual(process.platform, 'win32', 'the focused quit smoke requires a POSIX SingletonLock');
  const root = await mkdtemp(join(tmpdir(), 'mindsuite-lease-quit-'));
  let running;
  try {
    async function reopen() {
      running = await launch(root);
      const shell = await running.page('/shell.html');
      await evaluate(shell, 'window.suite.select("scrollmind", "left")');
      const scroll = await running.page('/scrollmind/src/renderer/index.html');
      await waitFor(() => evaluate(scroll, 'window.scrollmindDebug && document.querySelector("#status").textContent === "Saved"'), 'the saved ScrollMind workspace');
      return scroll;
    }

    const setRuling = value => `(() => {
      const ruling = document.querySelector('#paper-pattern');
      ruling.value = ${JSON.stringify(value)};
      ruling.dispatchEvent(new Event('change', { bubbles: true }));
      return window.scrollmindDebug.getSnapshot().settings.paper;
    })()`;
    const savedRuling = 'window.scrollmindDebug.getSnapshot().settings.paper';
    const acceptsSave = 'document.querySelector("#status").textContent === "Saved"';

    let scroll = await reopen();
    assert.equal(await evaluate(scroll, setRuling('dots')), 'dots');
    await waitFor(() => evaluate(scroll, acceptsSave), 'the fixture ruling to save');
    await stopFixtureLease(root, running);
    await assert.rejects(evaluate(scroll, 'window.scrollmind.saveChanges({})'), /its lease ended/);
    await closeAfterLeaseLoss(running, scroll, 0);

    scroll = await reopen();
    assert.equal(await evaluate(scroll, savedRuling), 'dots', 'closing without the lease preserved the saved document');
    await stopFixtureLease(root, running);
    assert.equal(await evaluate(scroll, setRuling('grid')), 'grid', 'the renderer has unsaved changes');
    await closeAfterLeaseLoss(running, scroll, 1);
    assert.match(running.log(), /^Error: .*scroll:save-changes.*its lease ended/m, 'the host received the renderer’s real save error');

    scroll = await reopen();
    assert.equal(await evaluate(scroll, savedRuling), 'dots', 'the rejected edit never replaced the saved document');
    await closeAndCheck(running, scroll);
    console.log('ScrollMind closed after losing its lease with saved work and reported the actual save error with pending edits.');
  } catch (error) {
    if (running) console.error(running.log());
    throw error;
  } finally {
    await cleanup(root, running);
  }
}

// MealMind and AcctMind run their own local exports in sessions of their own; AcctMind has its Tauri shell's iCloud bridge; CalMind and MealMind only the browser sign-in's.
async function localApps(shell, running) {
  await evaluate(shell, 'window.suite.select("mealmind", "left")');
  const meal = await running.page('/MealMind/');
  const mealUi = await waitFor(() => evaluate(meal, 'document.querySelector("#root")?.textContent?.trim()'), 'the local MealMind page');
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
  console.log('MealMind and AcctMind opened locally; AcctMind took over the standalone ledger and has its iCloud bridge.');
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
    running = await launch(root);
    const shell = await running.page('/shell.html');
    const cal = await running.page('/calmind/');
    const ui = await waitFor(() => evaluate(cal, 'document.querySelector("#root")?.textContent?.trim()'), 'the local CalMind title');
    assert.match(ui, /CalMind|Reminders|Calendar/i);
    // MindSuite only shows the CalMind app: the page it serves is the staged copy of the CalMind app's own export.
    const calmindRuntime = supplied
      ? join(process.platform === 'darwin' ? resolve(electron, '../../Resources') : resolve(electron, '..', 'resources'), 'mindsuite-local', 'calmind')
      : join(directory, 'runtime', 'calmind');
    const staged = await readFile(join(calmindRuntime, 'web', 'index.html'), 'utf8');
    assert.equal(await evaluate(cal, 'fetch("/calmind/index.html").then(r => r.text())'), staged, 'the CalMind pane serves the CalMind app\'s staged export');
    await stat(join(calmindRuntime, 'shell', 'calmind.cjs'));
    assert.equal(await evaluate(cal, 'typeof window.scrollmind'), 'undefined');
    // CalMind's bridge is the browser sign-in's four commands only (the CalMind app's shell/appsignin.cjs): nothing else gets through.
    assert.equal(await evaluate(cal, 'typeof window.__TAURI__?.core?.invoke'), 'function', 'CalMind signs in through the browser');
    await assert.rejects(evaluate(cal, 'window.__TAURI__.core.invoke("plugin:fs|read", {})'));
    const policy = 'fetch(location.href).then(r => r.headers.get("content-security-policy"))';
    assert.match(await evaluate(cal, policy), /script-src 'self' 'sha256-/);
    await localApps(shell, running);
    await evaluate(shell, 'window.suite.split()');
    await waitFor(() => evaluate(shell, '!document.querySelector("header .pane-tools").hidden'), 'the pane icon row');
    await evaluate(shell, 'document.querySelector("header .pane-tools button[data-app=scrollmind]").click()');
    const scroll = await running.page('/scrollmind/src/renderer/index.html');
    await waitFor(() => evaluate(scroll, 'window.scrollmind?.workspaceState().then(s => s.scrolls?.length)'), 'the local ScrollMind workspace');
    assert(await evaluate(scroll, 'document.querySelector("#canvas") instanceof HTMLCanvasElement'));
    await proveExclusive(root);
    assert.equal(await evaluate(shell, 'document.querySelectorAll("header nav [aria-selected=true]").length'), 1);
    await evaluate(shell, 'window.suite.picker({order: ["calmind", "|", "scrollmind"], hidden: ["acctmind"]})');
    await waitFor(() => evaluate(shell, 'document.getElementById("app-acctmind").hidden'), 'the hidden picker entry');
    const alignment = 'Math.abs(document.querySelector("header .pane-tools").getBoundingClientRect().left - document.querySelector("#divider").getBoundingClientRect().right) <= 1';
    assert.equal(await evaluate(shell, alignment), true);
    const { bounds } = await evaluate(shell, 'window.suite.state()');
    assert(Math.abs(bounds.calmind.width - bounds.scrollmind.width) <= 1);
    assert(bounds.calmind.width > 300 && bounds.scrollmind.x > bounds.calmind.x);
    await evaluate(shell, 'window.suite.resize(.65)');
    const resized = await evaluate(shell, 'window.suite.state()');
    assert.equal(resized.ratio, .65);
    await waitFor(() => evaluate(shell, alignment), 'the icon row following the divider');
    assert(resized.bounds.calmind.width > resized.bounds.scrollmind.width, JSON.stringify(resized.bounds));
    await evaluate(shell, 'document.getElementById("divider").dispatchEvent(new MouseEvent("dblclick"))');
    await waitFor(async () => (await evaluate(shell, 'window.suite.state()')).ratio === .5, 'a double-click reset');
    assert.equal(await evaluate(shell, alignment), true);
    await evaluate(shell, 'window.suite.resize(.6)');
    await evaluate(scroll, 'document.getElementById("new-scroll").click()');
    await waitFor(() => evaluate(scroll, 'window.scrollmind.workspaceState().then(s => s.scrolls.length === 2)'), 'a saved second scroll');
    const info = await evaluate(scroll, 'window.scrollmind.getAppInfo()');
    assert(info.dataPath.startsWith(join(root, 'documents', 'ScrollMind') + sep), info.dataPath);
    await stat(info.dataPath);
    console.log('The bundled panes share a split view and the ScrollMind editor wrote a local document.');
    await evaluate(shell, 'window.suite.select("notemind", "right")');
    const note = await running.page('/notemind/src/index.html');
    await waitFor(() => evaluate(note, 'window.notemind?.start.info().then(info => info.version)'), 'the local NoteMind editor');
    await waitFor(() => evaluate(note, 'localStorage.getItem("notemind.inputSource")'), 'the drawing workspace to finish loading');
    // MindSuite's own update item is in the menu bar of the active tab: the suite menu, and NoteMind's Help menu in place of its own.
    const suiteMenu = await waitFor(async () => (await evaluate(shell, 'window.suite.state()')).menu, 'the menu bar');
    const labelsIn = (menu, title) => (menu.find(([name]) => name === title)?.[1] ?? []);
    await waitFor(async () => {
      const { menu } = await evaluate(shell, 'window.suite.state()');
      return labelsIn(menu, 'Help').includes('Check for Updates…');
    }, 'MindSuite\'s update item in NoteMind\'s Help menu');
    const { menu: noteMenu } = await evaluate(shell, 'window.suite.state()');
    assert.deepEqual(labelsIn(noteMenu, 'Help').filter(label => /Check for Updates/.test(label)), ['Check for Updates…']);
    assert.equal(noteMenu.some(([, labels]) => labels.includes('Check for Updates Automatically')), false);
    assert(Array.isArray(suiteMenu));
    await evaluate(shell, 'window.suite.select("scrollmind", "right")');
    await waitFor(async () => (await evaluate(shell, 'window.suite.state()')).menu?.some(([, labels]) => labels.includes('Check for Updates…') && !labels.includes('Split View')), 'the suite menu with its update item');
    // One sign-in for every account app, and one sign-out (suite-signin.cjs), in the suite menu.
    assert.ok((await evaluate(shell, 'window.suite.state()')).menu.some(([, items]) => items.includes('Sign In to MindSuite…') && items.includes('Sign Out of MindSuite')),
      'the MindSuite account items');
    await evaluate(shell, 'window.suite.select("notemind", "right")');
    await waitFor(() => evaluate(note, 'window.notemind?.start.info().then(info => info.version)'), 'NoteMind again');
    const catalog = await evaluate(note, 'window.notemind.listSheets()');
    assert(Array.isArray(catalog.pages));
    await proveExclusive(root, 'notes-profile');
    const file = join(root, 'documents', 'Fixture.nm');
    const doc = { path: file, text: '# Local NoteMind fixture', title: 'Fixture', assets: {} };
    const saved = await evaluate(note, 'window.notemind.save(' + JSON.stringify(doc) + ')');
    assert.equal(saved.path, await realpath(file));
    assert.equal(saved.recoverySaved, true);
    await stat(file);
    assert.equal(await evaluate(note, 'typeof window.scrollmind'), 'undefined');
    assert.equal(await evaluate(note, 'typeof window.suite'), 'undefined');
    assert.match(await evaluate(note, 'typeof window.wm?.pen?.buttons'), /^function$/);
    assert.equal(await evaluate(shell, 'typeof window.notemind'), 'undefined');
    console.log('The bundled note editor wrote a local notepad.');
    await evaluate(shell, 'window.suite.select("scrollmind", "right")');
    await closeAndCheck(running, scroll);
    console.log('The first window saved and closed.');
    running = await launch(root);
    const restored = await running.page('/shell.html');
    await waitFor(async () => {
      const state = await evaluate(restored, 'window.suite?.state()');
      return state?.right === 'scrollmind' && state?.ratio === .6 && state.picker.hidden.includes('acctmind');
    }, 'both restored panes and their saved size');
    await running.page('/calmind/');
    const reopened = await running.page('/scrollmind/src/renderer/index.html');
    await waitFor(() => evaluate(reopened, 'window.scrollmind?.workspaceState().then(s => s.scrolls?.length === 2)'), 'the reopened scroll');
    console.log('The second window restored the saved split proportions and the local scroll.');
    await evaluate(restored, 'window.suite.select("notemind", "right")');
    const reopenedNote = await running.page('/notemind/src/index.html');
    await waitFor(() => evaluate(reopenedNote, 'Boolean(window.notemind)'), 'the restarted NoteMind bridge');
    await waitFor(() => evaluate(reopenedNote, 'document.querySelector(".sheet-tabs") !== null && localStorage.getItem("notemind.inputSource")'), 'the restarted drawing workspace');
    const reopenedDocument = await evaluate(reopenedNote, 'window.notemind.openPath(' + JSON.stringify(file) + ')');
    assert.match(reopenedDocument.text, /Local NoteMind fixture/);
    await closeAndCheck(running, reopened);
    console.log(`Hidden ${process.platform} smoke passed: five local apps, exclusive workspaces, split layout and restart.`);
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
(leaseQuitOnly ? checkLostLeaseQuit() : main()).then(() => process.exit(process.exitCode ?? 0), error => { console.error(error); process.exit(1); });
