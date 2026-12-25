'use strict';

// The standalone CalMind app's identity, its page handler and window rules, its feed, and its independence: it builds from
// CalMind/ alone and owns its shell (MindSuite Desktop only stages it).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { assetPath, contentSecurityPolicy } = require('../shell/local-app.cjs');
const calmind = require('../shell/calmind.cjs');
const { classify } = require('../shell/window.cjs');
const { menuTemplate, updaterKind } = require('../platform.cjs');
const updater = require('../updater.cjs');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const pkg = JSON.parse(read('package.json'));

test('the app is CalMind: the old desktop id (an install replaces a retired Tauri copy), not the phone\'s, and CalMind\'s version', () => {
  assert.equal(pkg.productName, 'CalMind');
  assert.equal(pkg.build.appId, 'com.seancheren.calmind.desktop');
  assert.notEqual(pkg.build.appId, 'com.seancheren.calmind', 'never the iOS/Android id');
  const appJson = JSON.parse(fs.readFileSync(path.join(root, '../app/app.json'), 'utf8'));
  assert.equal(pkg.version, appJson.expo.version, 'the desktop version IS CalMind\'s (the lane bumps both)');
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.deepEqual(pkg.build.files.filter(f => /web|shell/.test(f)), ['shell/*.cjs', 'shell/fonts/*.woff2', 'web/**']);
  assert.equal(pkg.build.icon, 'assets/icon.png');
  assert.ok(fs.statSync(path.join(root, 'assets/icon.png')).size > 10_000, 'the icon from tools/make-app-icons.mjs');
  // Windows: the .ico with every size Windows asks for, in the exe and packed for the window.
  assert.equal(pkg.build.win.icon, 'assets/icon.ico');
  assert.ok(pkg.build.files.includes('assets/icon.ico') && fs.existsSync(path.join(root, 'assets/icon.ico')));
  assert.match(read('main.cjs'), /process\.platform === 'win32' \? 'assets\/icon\.ico'/);
  // Electron is pinned exactly (no range) on major 44 and the lock installs that pin; patch bumps need no test edit.
  assert.match(pkg.devDependencies.electron, /^44\.\d+\.\d+$/, 'an exact Electron 44 pin');
  assert.equal(lock.packages['node_modules/electron'].version, pkg.devDependencies.electron, 'the lock installs the pinned Electron');
  assert.equal(pkg.dependencies['electron-updater'], '6.8.12', 'updater.cjs hooks a method of exactly this version');
});

test('the update feed is CalMind\'s own, never the retired Tauri feed', () => {
  const feed = /^url:\s*(\S+)$/m.exec(read('app-update.yml'))[1];
  assert.equal(feed, 'https://github.com/chere005/MindSuite/releases/download/CalMindDesktop-updates');
  assert.match(read('main.cjs'), new RegExp(`const FEED = '${feed.replace(/[./]/g, '\\$&')}'`));
  assert.doesNotThrow(() => updater.checkFeedFile(read('app-update.yml'), feed));
  assert.throws(() => updater.checkFeedFile(read('app-update.yml').replace('CalMindDesktop-updates', 'CalMind-updates'), feed));
  assert.match(read('app-update.yml'), /^updaterCacheDirName: calmind-desktop-updater$/m);
  assert.equal(updater.updateEligibility({ platform: 'darwin', packaged: true, testing: false, hasFeedFile: true, bundle: '/Volumes/x/CalMind.app', name: 'CalMind', signature: null }).why,
    'Move CalMind to the Applications folder to update it.');
});

test('the handler serves CalMind\'s files at /calmind/ and leaves its API and the account pages to the server', () => {
  const asset = url => assetPath(new URL(url, 'https://seancheren.com'), calmind.app.prefix);
  assert.equal(asset('/calmind/?view=notes'), 'index.html');
  assert.equal(asset('/calmind/_expo/a.js'), '_expo/a.js');
  assert.equal(asset('/calmind/api/index.php'), null);
  assert.equal(asset('/account/'), null);
  assert.equal(asset('/calmind/a%2f..%2foutside'), '');
  assert.equal(asset('/calmind/a%5cb.js'), '');
  assert.equal(asset('/calmind/.staged.json'), '');
  assert.equal(asset('https://example.test/calmind/'), null);
  assert.throws(() => assetPath(new URL('https://seancheren.com/calmind/'), undefined), /needs the app's path/);
  assert.equal(calmind.startUrl, 'https://seancheren.com/calmind/');
  assert.equal(calmind.app.network, true);
  assert.equal(calmind.app.csp, undefined, 'CalMind needs nothing beyond the shells\' policy');
  const csp = contentSecurityPolicy('<script id="x">boot()</script><script src="/a.js"></script>');
  assert.match(csp, /script-src 'self' 'sha256-[A-Za-z0-9+/]+=*'(;|$)/);
  for (const d of ["object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-src 'none'", "connect-src 'self'", "frame-ancestors 'none'"]) assert(csp.includes(d), d);
  assert.ok(fs.existsSync(calmind.preload));
});

test('the window keeps CalMind; account pages and other sites go to the browser, the gate redirect nowhere', () => {
  const o = 'https://seancheren.com';
  for (const url of [`${o}/calmind/`, `${o}/calmind/?x=1#y`]) assert.equal(classify(url), 'app', url);
  for (const url of [`${o}/account/`, `${o}/account/app/?app=calmind`, `${o}/test/account/`, `${o}//account/`, `${o}/Account/x`]) assert.equal(classify(url), 'account', url);
  assert.equal(classify(`${o}/account/?next=%2Fcalmind%2F`), 'gate');
  for (const url of ['https://example.com/', `${o}/PlanMind/`, 'http://seancheren.com/calmind/', 'https://appleid.apple.com/']) assert.equal(classify(url), 'external', url);
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'https://u:p@seancheren.com/calmind/', 'not a url']) assert.equal(classify(url), 'refuse', url);
});

test('menus and updater kinds per platform', () => {
  const items = { appName: 'CalMind', updateMenuItem: { label: 'Check for Updates…' }, reloadItem: { label: 'Reload' } };
  const mac = menuTemplate('darwin', items);
  assert.equal(mac[0].label, 'CalMind');
  assert.ok(mac[0].submenu.includes(items.updateMenuItem));
  const win = menuTemplate('win32', items);
  assert.ok(win.find(m => m.label === 'Help').submenu.includes(items.updateMenuItem));
  assert.equal(updaterKind('darwin'), 'mac');
  assert.equal(updaterKind('win32', { execPath: 'C:\\x\\CalMind.exe', exists: f => f === 'C:\\x\\Uninstall CalMind.exe' }), 'nsis');
  assert.equal(updaterKind('win32', { execPath: 'C:\\x\\CalMind.exe' }), null);
  assert.equal(updaterKind('linux', { env: { APPIMAGE: '/a' } }), 'appimage');
  assert.equal(updaterKind('linux', { env: {}, execPath: '/opt/CalMind/calmind', exists: f => f === '/var/lib/dpkg/info/calmind-desktop.list' }), 'deb');
});

/** Every tracked-style source file of the desktop app (not its installs, stage or builds). */
function sources(dir = root, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'web', 'dist'].includes(entry.name)) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) sources(file, out);
    else if (/\.(cjs|js|mjs|json|sh|yml)$/.test(entry.name) && entry.name !== 'package-lock.json') out.push(file);
  }
  return out;
}

test('the app builds from CalMind alone: nothing reaches MindSuite Desktop or outside CalMind/', () => {
  const calmindRoot = path.resolve(root, '../..');
  for (const file of sources()) {
    const text = fs.readFileSync(file, 'utf8');
    const rel = path.relative(root, file);
    // A require, a path or a script that names MindSuite Desktop's folder would make CalMind's build depend on it.
    if (rel !== path.join('test', 'desktop.test.cjs')) {
      assert.doesNotMatch(text, /(?:\.\.\/)+Desktop\/|['"`]Desktop\//, `${rel} reaches into Desktop/`);
    }
    for (const match of text.matchAll(/require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
      const target = path.resolve(path.dirname(file), match[1]);
      assert.ok(target.startsWith(calmindRoot + path.sep), `${rel} requires ${match[1]}, outside CalMind/`);
    }
  }
  for (const script of Object.values(pkg.scripts)) assert.doesNotMatch(script, /\.\.\/\.\.\/\.\.|Desktop/, script);
  assert.ok(!('workspaces' in pkg), 'its own install, never part of CalMind\'s web workspaces');
  const workspaces = JSON.parse(fs.readFileSync(path.join(calmindRoot, 'package.json'), 'utf8')).workspaces;
  assert.ok(!workspaces.some(w => w.includes('desktop')), 'the web deploy\'s npm ci never installs Electron');
});
