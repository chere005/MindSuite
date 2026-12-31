'use strict';

// The workspace window in real Electron, hidden, with stub local apps (no staged runtime needed):
//   node test/layout-e2e.cjs        (npm run test:layout; on Linux under xvfb-run)
// It copies the shell to a scratch folder beside a stub runtime, runs main.cjs there under MINDSUITE_SMOKE_ROOT, and
// checks what the window does with its panes: they fill the content view when the menu bar comes or goes (as entering and
// leaving full screen does on Windows and Linux), the keyboard never stays in a hidden pane, the narrow tab strip keeps
// the selected tab whole, hidden apps leave one spacer, and the menus. It never shows a window or reaches the network.

const assert = require('node:assert/strict');
const { cpSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

// This process makes the scratch folder and removes it once Electron (which holds files in it until it exits) is gone.
if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process');
  const scratch = mkdtempSync(join(tmpdir(), 'mindsuite-layout-'));
  const r = spawnSync(require('electron'), [__filename], { stdio: 'inherit', env: { ...process.env, ELECTRON_ENABLE_LOGGING: '', MINDSUITE_LAYOUT_ROOT: scratch } });
  rmSync(scratch, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  process.exit(r.status ?? 1);
}

const { app, BrowserWindow, Menu } = require('electron');
// An uncaught error ends the test with its message. Electron's own answer is an error box, with a ding, that waits for a click.
process.on('uncaughtException', error => { console.error(error); app.exit(1); });
const { paneBounds } = require('../workspace.cjs');
const platform = require('../platform.cjs');

const desktop = join(__dirname, '..');
const root = process.env.MINDSUITE_LAYOUT_ROOT;
const copy = join(root, 'app');
mkdirSync(copy);
for (const name of readdirSync(desktop)) {
  if (/\.(cjs|js|html|css)$/.test(name) || name === 'package.json' || name === 'apps.json') cpSync(join(desktop, name), join(copy, name));
}
cpSync(join(desktop, 'assets'), join(copy, 'assets'), { recursive: true });
const installed = join(root, 'installed-calmind');
for (const [key, dir] of [['calmind', join(installed, 'web')], ['mealmind', join(root, 'fixture', 'mealmind')], ['acctmind', join(copy, 'runtime', 'acctmind')]]) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), `<!doctype html><title>${key}</title><input><p>${key}</p>`);
}
const calmind = join(desktop, '../CalMind/apps/desktop');
cpSync(join(calmind, 'shell'), join(installed, 'shell'), { recursive: true });
cpSync(join(calmind, 'package.json'), join(installed, 'package.json'));
renameSync(installed, installed + '-later');
process.env.MINDSUITE_SMOKE_CALMIND = installed;
process.env.MINDSUITE_SMOKE_ROOT = join(root, 'fixture');

// The window is never shown, so the system gives no pane the keyboard: stand in for it. focus() moves it (and says so,
// as the system does), isFocused() reports it; main.cjs uses nothing else.
let focused = null;
app.on('web-contents-created', (_, contents) => {
  contents.focus = () => { if (focused !== contents) { focused = contents; contents.emit('focus'); } };
  contents.isFocused = () => focused === contents;
});

const sleep = ms => new Promise(done => setTimeout(done, ms));
async function waitFor(fn, what) {
  for (let i = 0; i < 100; i++) {
    const value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('Timed out waiting for ' + what);
}

async function main() {
  require(join(copy, 'main.cjs'));
  await app.whenReady();
  const window = await waitFor(() => BrowserWindow.getAllWindows()[0], 'the workspace window');
  const shell = window.webContents;
  const run = code => shell.executeJavaScript(code);
  const state = () => run('window.suite.state()');
  // 0. Without CalMind the tab says how to get it, MealMind can still sign in, and installing it is enough.
  await waitFor(async () => (await run('Boolean(window.suite)').catch(() => false)) && (await state()).errors.calmind, 'the missing CalMind');
  assert.equal((await state()).offers.calmind, 'get');
  assert.match(await run('document.getElementById("left").textContent'), /^Install CalMind.*Get CalMindRetry$/);
  await run('window.suite.select("mealmind", "left")');
  await waitFor(async () => (await state()).ready.includes('mealmind'), 'MealMind');
  assert.ok(Number.isInteger(await window.contentView.children.find(child => child.webContents?.getURL().includes('/MealMind/')).webContents
    .executeJavaScript("window.__TAURI__.core.invoke('signin_listen', { state: 'a'.repeat(43) }).then(async port => { await window.__TAURI__.core.invoke('signin_cancel'); return port; })")));
  await run('window.suite.select("calmind", "left")');
  renameSync(installed + '-later', installed);
  window.emit('focus');
  await waitFor(async () => (await state()).ready.includes('calmind'), 'CalMind');
  assert.deepEqual((await state()).offers, {});
  console.log('Without CalMind the tab offers it, and opens it as soon as it is installed.');
  const view = key => window.contentView.children.find(child => child.webContents?.getURL().includes(key === 'calmind' ? '/calmind/' : key === 'mealmind' ? '/MealMind/' : '/AcctMind/'));

  // 1. The panes fill the content view, also when only the menu bar changes it (no resize).
  const fits = async () => {
    const { width, height } = window.contentView.getBounds();
    const s = await state();
    const expected = paneBounds(width, height, s.split, s.ratio);
    const open = [s.left, s.right].filter(key => s.ready.includes(key));
    return open.every((key, side) => JSON.stringify(s.bounds[key]) === JSON.stringify(expected[side])) && { width, height, bounds: s.bounds };
  };
  const height = () => window.contentView.getBounds().height;
  // The menu bar is attached a moment after the window opens (on Windows 26 px off the content view, with no resize):
  // wait for the content view to keep its height for a while.
  await waitFor(async () => { const was = height(); await sleep(400); return was === height(); }, 'the content view to settle');
  await waitFor(fits, 'the pane to fill the content view');
  const before = height();
  const menuBar = process.platform !== 'darwin';
  window.setMenuBarVisibility(false);
  if (menuBar) await waitFor(() => height() > before, 'the content view to take the menu bar\'s room');
  await waitFor(fits, 'the pane to follow the content view without the menu bar');
  window.setMenuBarVisibility(true);
  if (menuBar) await waitFor(() => height() === before, 'the menu bar back');
  const back = await waitFor(fits, 'the pane to follow the content view with the menu bar again');
  assert.equal(back.height, before);
  assert.equal(back.bounds.calmind.y + back.bounds.calmind.height, before, 'nothing is cut off below the window');
  console.log('The panes fill the content view as the menu bar comes and goes.');

  // A window resize can emit both notifications. It changes geometry without selecting or opening an app.
  const pane = view('calmind');
  const originalBounds = pane.setBounds;
  const originalVisibility = pane.setVisible;
  const originalSend = shell.send;
  const calls = { bounds: 0, visibility: 0, state: 0 };
  pane.setBounds = function (...args) { calls.bounds++; return originalBounds.apply(this, args); };
  pane.setVisible = function (...args) { calls.visibility++; return originalVisibility.apply(this, args); };
  const countState = function (channel, ...args) {
    if (channel === 'suite:state') calls.state++;
    return originalSend.call(this, channel, ...args);
  };
  shell.send = countState;
  const [width, oldHeight] = window.getSize();
  window.setSize(width - 40, oldHeight - 20);
  window.emit('resize');
  window.contentView.emit('bounds-changed');
  await waitFor(fits, 'the pane to follow the new window size');
  assert.deepEqual(calls, { bounds: 1, visibility: 0, state: 0 }, 'a resize burst only updates pane geometry');
  pane.setBounds = originalBounds;
  pane.setVisible = originalVisibility;
  shell.send = originalSend;
  console.log('A resize burst updates the pane once without redrawing the workspace controls.');

  // 2. A pane hidden while it has the keyboard hands it on, so Alt+1-7 and the menu's keys keep working.
  const alt = (contents, digit) => contents.sendInputEvent({ type: 'keyDown', keyCode: String(digit), modifiers: ['alt'] });
  view('calmind').webContents.focus();
  alt(view('calmind').webContents, 2);
  await waitFor(async () => (await state()).left === 'mealmind' && view('mealmind'), 'Alt+2 to open MealMind');
  await waitFor(() => focused === view('mealmind').webContents, 'the keyboard to follow to MealMind');
  alt(view('mealmind').webContents, 1);
  await waitFor(async () => (await state()).left === 'calmind', 'Alt+1 from MealMind');
  await waitFor(() => focused === view('calmind').webContents, 'the keyboard to follow back to CalMind');
  await run('window.suite.editing(true)');
  assert.equal(focused, shell, 'the app picker options take the keyboard from the hidden panes');
  await run('window.suite.editing(false)');
  await run('window.suite.select("mealmind", "left")');
  assert.equal(focused, shell, 'a tab chosen in the shell leaves the keyboard there');
  view('mealmind').webContents.focus();
  await waitFor(async () => (await state()).ready.includes('mealmind'), 'MealMind to be ready');
  await run('window.suite.split()');

  // Several pointer events before one paint only publish the last position. Releasing before that paint keeps it.
  await waitFor(() => run('document.querySelector("#right p")?.textContent === "Choose another tab for the second pane."'), 'the empty right pane');
  calls.state = 0;
  shell.send = countState;
  const lastRatio = await run(`(() => {
    const divider = document.getElementById('divider');
    const box = document.querySelector('main').getBoundingClientRect();
    window.rightPlaceholder = document.querySelector('#right p');
    divider.hasPointerCapture = () => true;
    let clientX;
    for (const ratio of [.55, .62, .68]) {
      clientX = Math.round(box.left + 4 + ratio * (box.width - 8));
      divider.dispatchEvent(new PointerEvent('pointermove', { clientX }));
    }
    divider.dispatchEvent(new PointerEvent('lostpointercapture'));
    delete divider.hasPointerCapture;
    return (clientX - box.left - 4) / (box.width - 8);
  })()`);
  await waitFor(async () => (await state()).ratio === lastRatio, 'the final divider position');
  await waitFor(() => run(`document.getElementById('divider').getAttribute('aria-valuenow') === '${Math.round(lastRatio * 100)}'`), 'the final divider position in the shell');
  assert.equal(calls.state, 1, 'only the final pointer position is published');
  assert(await run('document.querySelector("#right p") === window.rightPlaceholder'), 'the unchanged placeholder keeps its node');
  shell.send = originalSend;
  console.log('A divider drag publishes the latest pointer position and keeps the unchanged placeholder.');

  await run('window.suite.select("acctmind", "right")');
  await waitFor(() => view('acctmind'), 'AcctMind on the right');
  assert.equal(focused, view('mealmind').webContents, 'a pane that stays shown keeps the keyboard');
  console.log('The keyboard never stays in a hidden pane.');

  // 3. A narrow split keeps the selected tab whole in the scrolled strip; hidden apps leave one spacer.
  window.setSize(620, 700);
  await waitFor(fits, 'the narrow split');
  for (const key of ['acctmind', 'calmind', 'acctmind']) {
    await run(`window.suite.select(${JSON.stringify(key)}, 'left')`);
    const inside = `(() => { const nav = document.querySelector('nav[role=tablist]').getBoundingClientRect();
      const tab = document.getElementById('app-${key}').getBoundingClientRect();
      return tab.width > 0 && tab.left >= nav.left - 0.5 && tab.right <= nav.right + 0.5; })()`;
    await waitFor(() => run(inside), `the whole ${key} tab in the narrow strip`);
  }
  assert(await run('document.querySelector("nav[role=tablist]").scrollWidth > document.querySelector("nav[role=tablist]").clientWidth'), 'the strip does scroll at this width');
  await run('window.suite.picker({ order: ["calmind", "|", "planmind", "taskmind", "|", "mealmind", "acctmind"], hidden: ["planmind", "taskmind"] })');
  await waitFor(() => run('document.getElementById("app-planmind").hidden'), 'the hidden apps');
  assert.equal(await run('document.querySelectorAll("nav[role=tablist] .picker-spacer").length'), 1);
  assert.equal(await run('document.querySelectorAll(".pane-tools .picker-spacer").length'), 1);
  console.log('A narrow strip keeps the selected tab whole, and hidden apps leave one spacer.');

  // 4. The menus: Split View's shortcut and, off the Mac, a Window menu that maximizes and restores.
  const menu = Menu.getApplicationMenu();
  const items = menu.items.flatMap(item => item.submenu?.items ?? []);
  assert.equal(items.find(item => item.label === 'Split View').accelerator, platform.splitAccelerator(process.platform));
  if (process.platform !== 'darwin') {
    const windowMenu = menu.items.find(item => item.label === 'Window').submenu.items;
    assert.deepEqual(windowMenu.map(item => item.label || item.type), ['Minimize', 'Maximize', 'Restore', 'separator', 'Close']);
    assert.equal(menu.getMenuItemById(platform.MAXIMIZE_ID).enabled, true);
    assert.equal(menu.getMenuItemById(platform.RESTORE_ID).enabled, false);
  }
  // 4. CalMind and MealMind get the desktop shell's four sign-in commands through their preloads; AcctMind none of them.
  const inPane = (key, code) => view(key).webContents.executeJavaScript(code);
  for (const key of ['calmind', 'mealmind']) {
    assert.equal(await inPane(key, 'typeof window.__TAURI__?.core?.invoke'), 'function', key);
    const answer = await inPane(key, `(async () => {
      const invoke = window.__TAURI__.core.invoke, out = {};
      out.port = await invoke('signin_listen', { state: 'a'.repeat(43) });
      await invoke('signin_cancel');
      for (const [name, call] of [['wait', () => invoke('signin_wait')], ['open', () => invoke('open_in_browser', { url: 'https://evil.example/account/' })],
        ['state', () => invoke('signin_listen', { state: 'short' })], ['other', () => invoke('plugin:fs|read', {})]]) {
        try { await call(); out[name] = 'resolved'; } catch (e) { out[name] = e.message; }
      }
      return out;
    })()`);
    assert.ok(Number.isInteger(answer.port) && answer.port >= 1024, JSON.stringify(answer));
    assert.deepEqual({ ...answer, port: 0 }, { port: 0, wait: 'no sign-in is waiting', open: 'not an account page', state: 'invalid state', other: 'unavailable' });
  }
  // MindSuite's one sign-in: a signed-out card asks for the session the suite holds for it (none yet), through its own key only.
  for (const key of ['calmind', 'mealmind']) {
    assert.equal(await inPane(key, "window.__TAURI__.core.invoke('signin_suite_take').then(v => JSON.stringify(v), e => e.message)"), 'null', key);
  }
  assert.equal(await inPane('mealmind', 'typeof window.mindsuiteDesktop?.readPage'), 'function');
  // AcctMind's own bridge answers its iCloud commands only.
  assert.equal(await inPane('acctmind', "window.__TAURI__.core.invoke('signin_listen', { state: 'a'.repeat(43) }).then(() => 'resolved', e => e.message)"),
    'signin_listen is not available');
  console.log('CalMind and MealMind sign in through the system browser; AcctMind has no sign-in.');

  // 5. The CalMind tab follows the installed CalMind: an update shows without a restart (never while something is typed), and
  // a CalMind that goes away leaves the open one alone.
  const page = async () => (await waitFor(() => view('calmind'), 'the CalMind pane')).webContents;
  const text = async () => (await page()).executeJavaScript('document.querySelector("p")?.textContent').catch(() => null);
  const update = name => writeFileSync(join(installed, 'web', 'index.html'), `<!doctype html><title>calmind</title><input><p>${name}</p>`);
  const touch = () => { rmSync(join(installed, 'stamp'), { force: true }); writeFileSync(join(installed, 'stamp'), ''); };
  await run('window.suite.select("calmind", "left")');
  await (await page()).executeJavaScript('document.querySelector("input").value = "half a reminder"; localStorage.setItem("kept", "yes")');
  update('calmind updated'); touch();
  window.emit('focus');
  await sleep(500);
  assert.equal(await text(), 'calmind', 'not while something is typed');
  await (await page()).executeJavaScript('document.querySelector("input").value = ""');
  window.emit('focus');
  await waitFor(async () => await text() === 'calmind updated', 'the updated CalMind');
  assert.equal(await (await page()).executeJavaScript('localStorage.getItem("kept")'), 'yes', 'what the page saved is still there');
  assert.ok(Number.isInteger(await inPane('calmind', "window.__TAURI__.core.invoke('signin_listen', { state: 'a'.repeat(43) })")), 'and it still signs in');
  await inPane('calmind', "window.__TAURI__.core.invoke('signin_cancel')");
  const away = join(root, 'away');
  renameSync(installed, away);
  window.emit('focus');
  await sleep(300);
  assert.equal(await text(), 'calmind updated');
  assert.deepEqual((await state()).errors, {});
  renameSync(away, installed);
  console.log('The CalMind tab follows the installed CalMind.');

  console.log(`Hidden ${process.platform} layout test passed.`);
}

const watchdog = setTimeout(() => { console.error('layout: gave up after 2 minutes'); app.exit(1); }, 120_000);
main().then(() => 0, error => { console.error(error); return 1; }).then(code => {
  clearTimeout(watchdog);
  for (const window of BrowserWindow.getAllWindows()) window.destroy();
  app.exit(code);
});
