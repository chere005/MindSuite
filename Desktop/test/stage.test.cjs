'use strict';

// stage-local.cjs from pinned checkouts: the path Windows and Linux builds take.
// Disposable Git repositories stand in for MindSuite (its CalMind app), NoteMind and ScrollMind; only `git rev-parse HEAD`
// is answered with the pin. CalMind's pin is released here (a test's pins), as it is once CalMind's desktop app ships.

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, sep } = require('node:path');
const { stage, isScrollMindRuntimeFile, isCalMindRuntimeFile, inspectCheckout } = require('../stage-local.cjs');
const filePins = require('../runtime-pins.json');
const pins = { ...filePins, calmind: { ...filePins.calmind, commit: filePins.calmind.commit ?? 'c'.repeat(40) } };

function write(file, text) { fs.mkdirSync(join(file, '..'), { recursive: true }); fs.writeFileSync(file, text); }
function repo(folder, files) {
  for (const [name, text] of Object.entries(files)) write(join(folder, name), text);
  const git = (...args) => execFileSync('git', ['-C', folder, ...args], { stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'fixture');
  return folder;
}

function fixture() {
  const root = fs.mkdtempSync(join(tmpdir(), 'stage-test-'));
  // A MindSuite checkout whose CalMind desktop app has its export staged (untracked web/), as the CalMind lane leaves it.
  const suite = repo(join(root, 'MindSuite'), {
    'CalMind/apps/desktop/package.json': JSON.stringify({ name: 'calmind-desktop', productName: 'CalMind', version: pins.calmind.version }),
    'CalMind/apps/desktop/shell/calmind.cjs': 'module.exports = {}', 'CalMind/apps/desktop/shell/preload.cjs': '',
    'CalMind/apps/desktop/shell/appsignin.cjs': '', 'CalMind/apps/desktop/shell/local-app.cjs': '',
    'CalMind/apps/desktop/main.cjs': 'not hosted', 'Desktop/main.cjs': 'not hosted',
  });
  const calWeb = join(suite, 'CalMind/apps/desktop/web');
  write(join(calWeb, 'index.html'), '<script src="/calmind/_expo/a.js"></script>');
  write(join(calWeb, '_expo/a.js'), '1');
  write(join(calWeb, '.staged.json'), 'left out');
  const mealmind = join(root, 'mealmind');
  write(join(mealmind, 'index.html'), '<script src="/MealMind/_expo/m.js"></script>');
  write(join(mealmind, '_expo/m.js'), '2');
  write(join(mealmind, '.sources.json'), 'left out');
  const acctmind = join(root, 'acctmind');
  write(join(acctmind, 'index.html'), '<script>x()</script><script src="/AcctMind/_expo/c.js"></script>');
  write(join(acctmind, '_expo/c.js'), '3');
  const scroll = repo(join(root, 'ScrollMind'), {
    'package.json': JSON.stringify({ name: 'scrollmind', version: pins.scrollmind.version }),
    'COPYRIGHT.txt': 'ScrollMind copyright', 'LICENSE': 'ScrollMind source license', 'THIRD-PARTY-NOTICES.txt': 'ScrollMind notices',
    'src/renderer/index.html': '<html></html>', 'src/renderer/app.mjs': 'export {}', 'src/core/model.mjs': 'export {}',
    'src/main/preload.cjs': '', 'src/main/documents.cjs': '', 'src/main/main.cjs': 'not hosted', 'src/renderer/notes.txt': 'not hosted',
  });
  write(join(scroll, 'src/renderer/untracked.mjs'), 'not committed');
  const note = repo(join(root, 'NoteMind'), { 'package.json': '{}', 'src/main.cjs': '' });
  const app = join(note, 'dist/NoteMind/resources/app');
  write(join(app, 'package.json'), JSON.stringify({ name: 'notemind', version: pins.notemind.version, main: 'src/main.cjs' }));
  for (const file of ['src/main.cjs', 'src/index.html', 'node_modules/koffi/index.js', 'LICENSE', 'THIRD-PARTY-NOTICES.txt']) write(join(app, file), file);
  const env = { MINDSUITE_CALMIND_SOURCE: suite, MINDSUITE_MEALMIND_DIST: mealmind, MINDSUITE_ACCTMIND_DIST: acctmind, MINDSUITE_SCROLLMIND_SOURCE: scroll, MINDSUITE_NOTEMIND_SOURCE: note };
  return { root, suite, scroll, note, env, target: join(root, 'out', 'runtime') };
}

// the real git, except that HEAD is the pinned commit of whichever checkout is asked
const pinned = ({ suite, scroll, note }) => async (dir, args) => {
  if (args[0] === 'rev-parse') return `${dir === scroll ? pins.scrollmind.commit : dir === note ? pins.notemind.commit : dir === suite ? pins.calmind.commit : 'f'.repeat(40)}\n`;
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
};

test('Windows and Linux stage the pinned checkouts into the same runtime layout as the Mac', async () => {
  const f = fixture();
  fs.mkdirSync(join(f.root, 'out'));
  try {
    for (const platform of ['win32', 'linux']) {
      const manifest = await stage({ platform, env: f.env, argv: ['--release', '--for', platform], run: pinned(f), target: f.target, pins });
      assert.equal(manifest.source, 'git');
      assert.equal(manifest.platform, platform);
      assert.equal(manifest.release, true);
      assert.equal(manifest.notemind.commit, pins.notemind.commit);
      assert.equal(manifest.scrollmind.tag, pins.scrollmind.tag);
      assert.match(manifest.scrollmind.sha256, /^[0-9a-f]{64}$/);
      for (const key of ['mealmind', 'acctmind']) assert.match(manifest[key].files, /^[0-9a-f]{64}$/, key);
      assert.deepEqual({ ...manifest.calmind, sha256: 'x' }, { source: 'git', version: pins.calmind.version, commit: pins.calmind.commit, tag: pins.calmind.tag, sha256: 'x' });
      assert.equal(manifest.team, undefined, 'no Developer ID off the Mac');
      const has = file => fs.existsSync(join(f.target, file));
      for (const file of ['calmind/web/index.html', 'calmind/web/_expo/a.js', 'calmind/shell/calmind.cjs', 'calmind/shell/preload.cjs', 'calmind/package.json', 'mealmind/_expo/m.js', 'acctmind/index.html', 'acctmind/_expo/c.js', 'scrollmind/src/renderer/index.html', 'scrollmind/src/renderer/app.mjs',
        'scrollmind/src/core/model.mjs', 'scrollmind/src/main/preload.cjs', 'scrollmind/src/main/documents.cjs', 'scrollmind/version.json',
        'notemind/src/index.html', 'notemind/node_modules/koffi/index.js', 'notemind/package.json', 'MANIFEST.json']) assert.ok(has(file), file);
      for (const file of ['calmind/web/.staged.json', 'calmind/main.cjs', 'calmind/index.html', 'mealmind/.sources.json', 'scrollmind/src/main/main.cjs', 'scrollmind/src/renderer/notes.txt', 'scrollmind/src/renderer/untracked.mjs', 'scrollmind/scroll-pen']) {
        assert.equal(has(file), false, file);
      }
      assert.deepEqual(JSON.parse(fs.readFileSync(join(f.target, 'scrollmind/version.json'), 'utf8')), { version: pins.scrollmind.version });
      assert.equal(fs.readFileSync(join(f.target, 'scrollmind/COPYRIGHT.txt'), 'utf8'), 'ScrollMind copyright');
      assert.equal(fs.readFileSync(join(f.target, 'scrollmind/LICENSE'), 'utf8'), 'ScrollMind source license');
      assert.equal(fs.readFileSync(join(f.target, 'scrollmind/THIRD-PARTY-NOTICES.txt'), 'utf8'), 'ScrollMind notices');
    }
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('a checkout that is not exactly the pinned commit, or lacks the NoteMind build, is refused', async () => {
  const f = fixture();
  fs.mkdirSync(join(f.root, 'out'));
  try {
    const real = async (dir, args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    await assert.rejects(stage({ platform: 'linux', env: f.env, argv: [], run: real, target: f.target, pins }), new RegExp('not the pinned CalMind/' + pins.calmind.version.replace(/\./g, '\\.')));
    fs.appendFileSync(join(f.scroll, 'src/renderer/app.mjs'), '// changed');
    await assert.rejects(inspectCheckout(f.scroll, 'scrollmind', { run: pinned(f) }), /changed tracked files \(src\/renderer\/app\.mjs\)/);
    execFileSync('git', ['-C', f.scroll, 'checkout', '-q', '--', '.']);
    // NoteMind's build rewrites tracked files (icons, bundles): its checkout is held to the pinned commit only.
    const noteTracked = execFileSync('git', ['-C', f.note, 'ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean)[0];
    fs.appendFileSync(join(f.note, noteTracked), '\n');
    assert.deepEqual(await inspectCheckout(f.note, 'notemind', { run: pinned(f), built: true }), { commit: pins.notemind.commit, tag: pins.notemind.tag });
    await assert.rejects(inspectCheckout(f.note, 'notemind', { run: pinned(f) }), /changed tracked files/);
    execFileSync('git', ['-C', f.note, 'checkout', '-q', '--', '.']);
    fs.rmSync(join(f.note, 'dist'), { recursive: true });
    await assert.rejects(stage({ platform: 'win32', env: f.env, argv: [], run: pinned(f), target: f.target, pins }), /npm run build in the NoteMind checkout/);
    await assert.rejects(stage({ platform: 'win32', env: { ...f.env, MINDSUITE_NOTEMIND_SOURCE: '' }, argv: [], run: pinned(f), target: f.target, pins }), /MINDSUITE_NOTEMIND_SOURCE/);
    // the hosted apps' native parts are the host's: a Windows or Linux stage on another system is refused before anything is read
    await assert.rejects(stage({ platform: 'darwin', env: f.env, argv: ['--for', 'linux'], run: pinned(f), target: f.target, pins }), /a linux build is staged on linux, not on darwin/);
    await assert.rejects(stage({ platform: 'linux', env: f.env, argv: ['--for', 'win32'], run: pinned(f), target: f.target, pins }), /a win32 build is staged on win32/);
    assert.equal(fs.existsSync(f.target), false, 'nothing half-staged is left');
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('the hosted ScrollMind files are the renderer, the core and the backend modules MindSuite loads', () => {
  for (const file of ['src/renderer/index.html', 'src/renderer/a/b.css', 'src/core/model.mjs', 'src/main/preload.cjs', 'src/main/icloud-copy.cjs']) assert.ok(isScrollMindRuntimeFile(file), file);
  for (const file of ['src/main/main.cjs', 'src/main/updater.cjs', 'src/renderer/.DS_Store.css', 'src/renderer/x.js', 'package.json', 'node_modules/a/index.mjs']) assert.equal(isScrollMindRuntimeFile(file), false, file);
  for (const [name, pin] of Object.entries(filePins)) {
    if (name === 'calmind') continue; // below
    assert.match(pin.commit, /^[0-9a-f]{40}$/);
    assert.equal(pin.tag, `v${pin.version}`);
  }
});

test('MindSuite takes only the CalMind app\'s shell and export, and never a CalMind that is not released', async () => {
  for (const file of ['package.json', 'shell/calmind.cjs', 'shell/appsignin.cjs', 'web/index.html', 'web/_expo/static/js/a.js']) assert.ok(isCalMindRuntimeFile(file), file);
  for (const file of ['main.cjs', 'updater.cjs', 'tools/release-mac.cjs', 'web/.staged.json', 'shell/x/y.cjs', 'node_modules/electron/index.js', 'test/smoke.cjs']) assert.equal(isCalMindRuntimeFile(file), false, file);
  // The pin: the CalMind desktop app's id and its CalMind/<version> tag; a commit once that version is released.
  assert.equal(filePins.calmind.bundleId, 'com.seancheren.calmind.desktop');
  assert.equal(filePins.calmind.tag, `CalMind/${filePins.calmind.version}`);
  assert.ok(filePins.calmind.commit === null || /^[0-9a-f]{40}$/.test(filePins.calmind.commit));
  const f = fixture();
  fs.mkdirSync(join(f.root, 'out'));
  try {
    const unreleased = { ...pins, calmind: { ...pins.calmind, commit: null } };
    await assert.rejects(stage({ platform: 'linux', env: f.env, argv: [], run: pinned(f), target: f.target, pins: unreleased }), /not released yet/);
    await assert.rejects(stage({ platform: 'linux', env: f.env, argv: ['--release'], run: pinned(f), target: f.target, pins: unreleased }), /not released yet/);
    // Another app's package in the CalMind folder, or another version, is refused.
    const pkgFile = join(f.suite, 'CalMind/apps/desktop/package.json');
    fs.writeFileSync(pkgFile, JSON.stringify({ name: 'calmind-desktop', productName: 'CalMind', version: '0.0.1' }));
    await assert.rejects(stage({ platform: 'linux', env: f.env, argv: [], run: pinned(f), target: f.target, pins }), /requires 2\.|requires \d/);
    execFileSync('git', ['-C', f.suite, 'checkout', '-q', '--', '.']);
    // Development: a staged CalMind/apps/desktop in place of the pinned app, never in a release.
    const dev = join(f.suite, 'CalMind/apps/desktop');
    const env = { ...f.env, MINDSUITE_CALMIND_DEV: dev, MINDSUITE_CALMIND_SOURCE: '' };
    const manifest = await stage({ platform: 'linux', env, argv: [], run: pinned(f), target: f.target, pins: unreleased });
    assert.equal(manifest.calmind.source, 'dev');
    assert.ok(fs.existsSync(join(f.target, 'calmind/shell/calmind.cjs')));
    await assert.rejects(stage({ platform: 'linux', env, argv: ['--release'], run: pinned(f), target: f.target, pins }), /MINDSUITE_CALMIND_DEV is for development/);
    fs.rmSync(join(dev, 'web'), { recursive: true });
    await assert.rejects(stage({ platform: 'linux', env, argv: [], run: pinned(f), target: f.target, pins }), /lacks web\/index\.html/);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('an installed app archive is read as files only: its listing names folders too, and a folder cannot be extracted', async () => {
  const asar = await import('@electron/asar');
  const { archiveFiles } = require('../stage-local.cjs');
  const dir = fs.mkdtempSync(join(tmpdir(), 'stage-asar-'));
  try {
    const src = join(dir, 'src');
    fs.mkdirSync(join(src, 'web', '_expo', 'static'), { recursive: true });
    fs.mkdirSync(join(src, 'shell'));
    fs.writeFileSync(join(src, 'package.json'), '{}');
    fs.writeFileSync(join(src, 'shell', 'calmind.cjs'), '');
    fs.writeFileSync(join(src, 'web', '_expo', 'static', 'app.js'), '');
    const archive = join(dir, 'app.asar');
    await asar.createPackage(src, archive);
    const files = archiveFiles(asar, archive).sort();
    assert.deepEqual(files, ['package.json', 'shell/calmind.cjs', 'web/_expo/static/app.js']);
    for (const file of files) asar.extractFile(archive, file.split('/').join(sep));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
