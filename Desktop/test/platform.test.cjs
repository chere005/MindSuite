'use strict';

// The platform-specific choices of the shell, checked for macOS, Windows and Linux on any machine.

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const platform = require('../platform.cjs');

const item = label => ({ label });
const options = { appName: 'MindSuite', splitMenuItem: item('Split View'), updateMenuItem: item('Check for Updates…'), reloadItem: item('Reload App'), licenseItems: [item('Software Licenses')] };
const labels = menu => menu.map(entry => [entry.label ?? entry.role, (entry.submenu ?? []).map(sub => sub.label ?? sub.role ?? sub.type)]);
const read = file => readFileSync(join(__dirname, '..', file), 'utf8');

test('every platform gets Check for Updates, Quit and Split View in its own menu places', () => {
  for (const name of platform.PLATFORMS) {
    const menu = labels(platform.menuTemplate(name, options));
    const holding = label => menu.filter(([, items]) => items.includes(label)).map(([title]) => title);
    assert.equal(holding('Check for Updates…').length, 1, name);
    assert.deepEqual(holding('Software Licenses'), [name === 'darwin' ? 'MindSuite' : 'Help']);
    assert.deepEqual(holding('Split View'), ['View'], name);
    assert.ok(menu.some(([, items]) => items.includes('quit') || items.includes('Exit')), name);
    // the smoke test finds the update item in a menu that is not the View menu
    assert.notDeepEqual(holding('Check for Updates…'), ['View']);
  }
  assert.deepEqual(labels(platform.menuTemplate('darwin', options)).map(([title]) => title), ['MindSuite', 'editMenu', 'View', 'windowMenu']);
  for (const name of ['win32', 'linux']) {
    const menu = labels(platform.menuTemplate(name, options));
    assert.deepEqual(menu.map(([title]) => title), ['File', 'editMenu', 'View', 'Window', 'Help']);
    // the windowMenu role's Zoom does nothing off the Mac: Minimize, Maximize, Restore and Close instead
    assert.deepEqual(menu[3][1], ['minimize', 'Maximize', 'Restore', 'separator', 'close']);
    assert.deepEqual(menu.at(-1)[1], ['Check for Updates…', 'separator', 'About MindSuite', 'Software Licenses']);
    assert.equal(JSON.stringify(menu).includes('services'), false, 'no macOS-only roles off the Mac');
  }
});

test('Sign In to MindSuite and Sign Out of MindSuite sit in the app menu on the Mac and in File elsewhere', () => {
  const accountItems = [item('Sign In to MindSuite…'), item('Sign Out of MindSuite')];
  const mac = labels(platform.menuTemplate('darwin', { ...options, accountItems }));
  assert.deepEqual(mac[0][1].slice(0, 7), ['about', 'Software Licenses', 'Check for Updates…', 'separator', 'Sign In to MindSuite…', 'Sign Out of MindSuite', 'separator']);
  for (const name of ['win32', 'linux']) {
    assert.deepEqual(labels(platform.menuTemplate(name, { ...options, accountItems }))[0], ['File', ['Sign In to MindSuite…', 'Sign Out of MindSuite', 'separator', 'Exit']]);
  }
  assert.match(read('main.cjs'), /accountItems/);
});

test('Windows and Linux maximize and restore from the Window menu; macOS keeps its own Window menu', () => {
  for (const name of ['win32', 'linux']) {
    const window = platform.menuTemplate(name, options).find(entry => entry.label === 'Window').submenu;
    const byId = id => window.find(entry => entry.id === id);
    const calls = [];
    const target = { maximize: () => calls.push('maximize'), unmaximize: () => calls.push('unmaximize') };
    byId(platform.MAXIMIZE_ID).click(null, target);
    byId(platform.RESTORE_ID).click(null, target);
    byId(platform.MAXIMIZE_ID).click(null, undefined);
    assert.deepEqual(calls, ['maximize', 'unmaximize'], name);
    assert.equal(byId(platform.RESTORE_ID).enabled, false, 'a new window is not maximized');
    assert.equal(JSON.stringify(window).includes('zoom'), false);
  }
  assert.deepEqual(platform.menuTemplate('darwin', options).at(-1), { role: 'windowMenu' });
  const main = read('main.cjs');
  assert.match(main, /getMenuItemById\(platform\.MAXIMIZE_ID\)/);
  assert.match(main, /for \(const event of \['maximize', 'unmaximize', 'restore'\]\) window\.on\(event, maximized\)/);
});

test('Split View is Option+Command+S on the Mac and Ctrl+\\ elsewhere, where Ctrl+Alt is AltGr', () => {
  assert.equal(platform.splitAccelerator('darwin'), 'CmdOrCtrl+Alt+S');
  for (const name of ['win32', 'linux']) {
    assert.equal(platform.splitAccelerator(name), 'Ctrl+\\');
    assert.doesNotMatch(platform.splitAccelerator(name), /Alt/);
  }
  assert.match(read('main.cjs'), /label: 'Split View', accelerator: platform\.splitAccelerator\(process\.platform\)/);
  assert.match(read('README.md'), /`Ctrl\+\\` on Windows and Linux/);
});

test('the panes follow the content view, which full screen changes without a resize off the Mac', () => {
  const main = read('main.cjs');
  assert.doesNotMatch(main, /window\.getContentSize\(/);
  assert.match(main, /const \{ width, height \} = window\.contentView\.getBounds\(\);/);
  assert.match(main, /window\.contentView\.on\('bounds-changed', queueLayout\)/);
  assert.match(main, /for \(const event of \['enter-full-screen', 'leave-full-screen'\]\) window\.on\(event, queueLayout\)/);
});

test('the hosted NoteMind opens project windows in the standalone app where one is installed', () => {
  assert.equal(platform.noteMindExecutable('darwin', {}), '/Applications/NoteMind.app/Contents/MacOS/NoteMind');
  assert.equal(platform.noteMindExecutable('win32', { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }), 'C:\\Users\\u\\AppData\\Local\\Programs\\NoteMind\\NoteMind.exe');
  assert.equal(platform.noteMindExecutable('win32', {}), null);
  assert.equal(platform.noteMindExecutable('linux', { LOCALAPPDATA: 'x' }), null);
  assert.doesNotMatch(read('notemind.cjs'), /'\/Applications\/NoteMind\.app/, 'the Mac path lives in platform.cjs only');
});

test('the pen helper and its Input Monitoring setting exist on macOS only', () => {
  assert.equal(platform.scrollPenHelper('darwin', '/r'), join('/r', 'scroll-pen'));
  assert.equal(platform.scrollPenHelper('win32', '/r'), null);
  assert.equal(platform.scrollPenHelper('linux', '/r'), null);
  assert.match(platform.inputMonitoringSettings('darwin'), /^x-apple\.systempreferences:/);
  assert.equal(platform.inputMonitoringSettings('win32'), null);
  assert.equal(platform.inputMonitoringSettings('linux'), null);
  assert.doesNotMatch(read('scrollmind.cjs'), /x-apple\.systempreferences|'scroll-pen'/);
});

test('each platform reads its own feed document and picks its own updater', () => {
  assert.deepEqual(platform.PLATFORMS.map(platform.feedFile), ['latest-mac.yml', 'latest.yml', 'latest-linux.yml']);
  assert.equal(platform.feedFile('freebsd'), null);
  assert.equal(platform.updaterKind('darwin'), 'mac');
  const installed = 'C:\\Users\\u\\AppData\\Local\\Programs\\mindsuite-desktop';
  const nsis = file => file === `${installed}\\${platform.NSIS_UNINSTALLER}`;
  assert.equal(platform.updaterKind('win32', { env: {}, execPath: `${installed}\\MindSuite.exe`, exists: nsis }), 'nsis');
  assert.equal(platform.updaterKind('win32', { env: {}, execPath: 'C:\\build\\win-unpacked\\MindSuite.exe', exists: nsis }), null, 'a win-unpacked or copied folder does not update');
  assert.equal(platform.NSIS_UNINSTALLER, `Uninstall ${JSON.parse(read('package.json')).productName}.exe`, 'electron-builder names it Uninstall <productName>.exe');
  assert.equal(platform.updaterKind('linux', { env: { APPIMAGE: '/home/u/MindSuite.AppImage' } }), 'appimage');
  const dpkg = file => file === '/var/lib/dpkg/info/mindsuite-desktop.list';
  assert.equal(platform.updaterKind('linux', { env: {}, execPath: '/opt/MindSuite/mindsuite', exists: dpkg }), 'deb');
  assert.equal(platform.updaterKind('linux', { env: {}, execPath: '/opt/MindSuite/mindsuite', exists: () => false }), null, 'not installed by dpkg');
  assert.equal(platform.updaterKind('linux', { env: {}, execPath: '/home/u/linux-unpacked/mindsuite', exists: dpkg }), null, 'an unpacked folder does not update');
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.name, platform.DEB_PACKAGE, 'the deb package is named after package.json');
  assert.equal(platform.DEB_ROOT, `/opt/${pkg.productName}/`, 'electron-builder installs the deb under /opt/<productName>');
});

test('an AppImage started with --no-sandbox keeps it across the updater\'s relaunch', () => {
  const env = {};
  assert.equal(platform.keepNoSandbox('linux', { argv: ['/tmp/.mount/mindsuite', '--no-sandbox'], env }), true);
  assert.equal(env.ELECTRON_DISABLE_SANDBOX, '1');
  for (const [name, argv] of [['linux', ['x']], ['win32', ['x', '--no-sandbox']], ['darwin', ['x', '--no-sandbox']]]) {
    const other = {};
    assert.equal(platform.keepNoSandbox(name, { argv, env: other }), false);
    assert.deepEqual(other, {});
  }
  assert.match(read('main.cjs'), /platform\.keepNoSandbox\(process\.platform\);\s*try \{ updates\.quitAndInstall/);
});

test('the shell opens the local apps on every platform, not only on macOS', () => {
  const main = read('main.cjs');
  assert.doesNotMatch(main, /isMac && key ===/);
  assert.doesNotMatch(main, /if \(isMac\) \{\s*calmindSession/);
  assert.match(main, /platform\.menuTemplate\(process\.platform/);
  assert.match(main, /platform\.updaterKind\(process\.platform/);
  const shell = read('shell.js');
  assert.match(shell, /const tabModifier = \/\^Mac\/\.test\(navigator\.platform\) \? 'Option' : 'Alt';/);
  assert.doesNotMatch(shell, /\(Option\+/, 'tab tooltips name Alt off the Mac');
});
