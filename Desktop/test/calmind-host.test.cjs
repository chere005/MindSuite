'use strict';

// calmind-host.cjs: the CalMind tab is the installed CalMind app, followed as it changes, and nothing else, ever.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { MINIMUM, CALMIND_BUNDLE_ID, location, signedAsCalMind, loadCalMind, createCalMind } = require('../calmind-host.cjs');

const desktop = join(__dirname, '..');
const read = file => fs.readFileSync(join(desktop, file), 'utf8');
const shellSource = version => `module.exports = { installPage() {}, installSignin() {}, CHANNEL: 'x', preload: require('path').join(__dirname, 'preload.cjs'), version: () => ${JSON.stringify(version)} };`;

function rig(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'calmind-host-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const app = join(root, 'installed'), scratch = join(root, 'scratch');
  const install = (version, page = version, source = shellSource(version)) => {
    fs.rmSync(app, { recursive: true, force: true });
    fs.mkdirSync(join(app, 'shell'), { recursive: true });
    fs.mkdirSync(join(app, 'web'));
    fs.writeFileSync(join(app, 'shell/calmind.cjs'), source);
    fs.writeFileSync(join(app, 'shell/preload.cjs'), '');
    fs.writeFileSync(join(app, 'web/index.html'), String(page));
  };
  return { root, app, scratch, install, open: options => createCalMind({ place: { app, archive: app }, scratch, platform: 'linux', ...options }) };
}
const page = state => fs.readFileSync(join(state.web, 'index.html'), 'utf8');

test('the tab is the installed CalMind, and an update to CalMind is an update to the tab', t => {
  const r = rig(t);
  r.install('4.0.0');
  const calmind = r.open();
  assert.equal(calmind.state().version, '4.0.0');
  assert.equal(page(calmind.state()), '4.0.0');
  assert.equal(calmind.follow(), false, 'nothing changed');
  r.install('4.1.0');
  assert.equal(calmind.follow(), true);
  assert.equal(calmind.state().version, '4.1.0');
  assert.equal(page(calmind.state()), '4.1.0');
  // The same version built again is still followed, and so is an older one that MindSuite can open: it is what is installed.
  r.install('4.1.0', 'rebuilt');
  assert.equal(calmind.follow(), true);
  assert.equal(page(calmind.state()), 'rebuilt');
  r.install('4.0.0');
  assert.equal(calmind.follow(), true);
  assert.equal(calmind.state().version, '4.0.0');
});

test('without a CalMind it can open, the tab says what to do and shows no other CalMind', t => {
  const r = rig(t);
  const calmind = r.open();
  assert.deepEqual(calmind.state(), { ok: false, offer: 'get', why: 'Install CalMind’s .deb package to use it here.' });
  r.install('3.9.0');
  assert.equal(calmind.follow(), true);
  assert.deepEqual(calmind.state(), { ok: false, offer: 'open', why: `This CalMind is 3.9.0. Update it to ${MINIMUM} or newer.` });
  for (const version of [null, 'x', '']) {
    r.install(version);
    calmind.follow();
    assert.equal(calmind.state().ok, false, String(version));
  }
  r.install('4.0.0', 'x', 'throw new Error("broken")');
  calmind.follow();
  assert.deepEqual(calmind.state(), { ok: false, offer: 'get', why: 'The installed CalMind could not be opened. Install it again.' });
  // Installing or updating it is enough: no restart.
  r.install('4.0.0');
  assert.equal(calmind.follow(), true);
  assert.equal(calmind.state().ok, true);
});

test('a CalMind that is being replaced, broken or removed never takes away the one showing', t => {
  const r = rig(t);
  r.install('4.0.0');
  const calmind = r.open();
  fs.rmSync(r.app, { recursive: true });
  assert.equal(calmind.follow(), false);
  r.install('4.1.0', 'x', 'throw new Error("half written")');
  assert.equal(calmind.follow(), false);
  assert.equal(calmind.state().version, '4.0.0');
  assert.equal(page(calmind.state()), '4.0.0', 'its files are still there');
  r.install('4.1.0');
  assert.equal(calmind.follow(), true);
  assert.equal(calmind.state().version, '4.1.0');
});

test('an app that is not trusted is never loaded, and a new start forgets every older snapshot', t => {
  const r = rig(t);
  r.install('4.0.0', 'x', 'globalThis.untrustedRan = true;' + shellSource('4.0.0'));
  const refused = r.open({ trusted: () => false });
  assert.equal(refused.state().ok, false);
  assert.equal(refused.state().offer, 'get');
  assert.equal(globalThis.untrustedRan, undefined);
  fs.mkdirSync(join(r.scratch, '9/app.asar/web'), { recursive: true });
  r.open();
  assert.equal(fs.existsSync(join(r.scratch, '9')), false);
});

test('macOS: only an intact app signed as CalMind by MindSuite\'s own team counts', () => {
  const signature = team => ({ status: 0, stdout: '', stderr: `Authority=Developer ID Application: X (${team})\nTeamIdentifier=${team}\nflags=0x10000(runtime)\n` });
  const seen = [];
  const spawn = (verify, own = signature('ABCDE12345')) => (file, args) => { seen.push(args); return args.includes('--verify') ? { status: verify } : own; };
  assert.equal(signedAsCalMind('/Applications/CalMind.app', '/Applications/MindSuite.app', { spawn: spawn(0) }), true);
  const verify = seen.find(args => args.includes('--verify'));
  assert.ok(verify.includes('--strict') && verify.at(-1) === '/Applications/CalMind.app');
  assert.match(verify.join(' '), /identifier "com\.seancheren\.calmind\.desktop" and certificate leaf\[subject\.OU\] = "ABCDE12345"/);
  assert.equal(signedAsCalMind('/a', '/b', { spawn: spawn(3) }), false);
  assert.equal(signedAsCalMind('/a', '/b', { spawn: spawn(0, { status: 0, stdout: '', stderr: 'Signature=adhoc\nTeamIdentifier=not set\n' }) }), false);
  assert.equal(signedAsCalMind('/a', '/b', { spawn: () => { throw new Error('no codesign'); } }), false);
});

test('it looks where CalMind\'s own installers put the app', () => {
  assert.equal(location('darwin').archive, '/Applications/CalMind.app/Contents/Resources/app.asar');
  assert.equal(location('win32', { LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' }).archive, 'C:\\Users\\x\\AppData\\Local\\Programs\\calmind-desktop\\resources\\app.asar');
  assert.equal(location('win32', {}), null);
  assert.equal(location('linux').archive, '/opt/CalMind/resources/app.asar');
  const pkg = JSON.parse(read('../CalMind/apps/desktop/package.json'));
  assert.equal(pkg.name, 'calmind-desktop', 'the per-user NSIS folder is the package name');
  assert.equal(pkg.productName, 'CalMind', 'the .app and the /opt folder are the product name');
  assert.equal(pkg.build.appId, CALMIND_BUNDLE_ID);
  assert.deepEqual([pkg.build.nsis.oneClick, pkg.build.nsis.perMachine], [true, false]);
});

test('this repository\'s CalMind app is one MindSuite can open: a change to its shell that breaks the tab fails here', () => {
  const app = join(desktop, '../CalMind/apps/desktop');
  const found = loadCalMind(app, { minimum: '0.0.0', exists: file => file.endsWith(join('web', 'index.html')) || fs.existsSync(file) });
  assert.equal(found.ok, true, found.why);
  assert.equal(found.version, JSON.parse(fs.readFileSync(join(app, 'package.json'), 'utf8')).version);
  assert.equal(found.shell.CHANNEL, require('../appsignin.cjs').CHANNEL, 'one channel, whoever answers it');
});

test('MindSuite has no CalMind to fall back to, and MealMind, PlanMind and TaskMind are the live site', () => {
  const main = read('main.cjs'), host = read('calmind-host.cjs');
  assert.doesNotMatch(main + host, /runtime\/calmind|join\(runtime, 'calmind'|staged copy|runtime-pins/);
  assert.equal(fs.existsSync(join(desktop, 'runtime-pins.json')), false);
  assert.deepEqual(Object.keys(require('../local-apps.cjs').localApps), ['acctmind']);
  assert.deepEqual(Object.keys(require('../stage-local.cjs').WEB_EXPORTS), ['acctmind']);
  assert.match(main, /if \(testing\) installLocalApp\(mealmindSession/, 'MealMind has local files in a test only');
  // Desktop's own code requires no file of CalMind's.
  for (const name of fs.readdirSync(desktop).filter(file => /\.(cjs|js)$/.test(file))) {
    assert.doesNotMatch(read(name), /require\([^)]*CalMind\/|from ['"][^'"]*CalMind\//, name);
  }
});
