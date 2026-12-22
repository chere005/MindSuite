'use strict';

// stage-local.cjs from pinned checkouts: the path Windows and Linux builds take.
// Disposable Git repositories stand in for MindSuite (its CalMind app); only `git rev-parse HEAD`
// is answered with the pin. CalMind's pin is released here (a test's pins), as it is once CalMind's desktop app ships.

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, sep } = require('node:path');
const { stage, isCalMindRuntimeFile, inspectCheckout } = require('../stage-local.cjs');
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
  const env = { MINDSUITE_CALMIND_SOURCE: suite, MINDSUITE_MEALMIND_DIST: mealmind, MINDSUITE_ACCTMIND_DIST: acctmind };
  return { root, suite, env, target: join(root, 'out', 'runtime') };
}

// the real git, except that HEAD is the pinned commit of whichever checkout is asked
const pinned = ({ suite }) => async (dir, args) => {
  if (args[0] === 'rev-parse') return `${dir === suite ? pins.calmind.commit : 'f'.repeat(40)}\n`;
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
      for (const key of ['mealmind', 'acctmind']) assert.match(manifest[key].files, /^[0-9a-f]{64}$/, key);
      assert.deepEqual({ ...manifest.calmind, sha256: 'x' }, { source: 'git', version: pins.calmind.version, commit: pins.calmind.commit, tag: pins.calmind.tag, sha256: 'x',
        index: createHash('sha256').update(fs.readFileSync(join(f.target, 'calmind/web/index.html'))).digest('hex') });
      assert.equal(manifest.team, undefined, 'no Developer ID off the Mac');
      const has = file => fs.existsSync(join(f.target, file));
      for (const file of ['calmind/web/index.html', 'calmind/web/_expo/a.js', 'calmind/shell/calmind.cjs', 'calmind/shell/preload.cjs', 'calmind/package.json', 'mealmind/_expo/m.js', 'acctmind/index.html', 'acctmind/_expo/c.js', 'MANIFEST.json']) assert.ok(has(file), file);
      for (const file of ['calmind/web/.staged.json', 'calmind/main.cjs', 'calmind/index.html', 'mealmind/.sources.json']) {
        assert.equal(has(file), false, file);
      }
    }
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('a checkout that is not exactly the pinned commit is refused', async () => {
  const f = fixture();
  fs.mkdirSync(join(f.root, 'out'));
  try {
    const real = async (dir, args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    await assert.rejects(stage({ platform: 'linux', env: f.env, argv: [], run: real, target: f.target, pins }), new RegExp('not the pinned CalMind/' + pins.calmind.version.replace(/\./g, '\\.')));
    // the hosted apps' native parts are the host's: a Windows or Linux stage on another system is refused before anything is read
    await assert.rejects(stage({ platform: 'darwin', env: f.env, argv: ['--for', 'linux'], run: pinned(f), target: f.target, pins }), /a linux build is staged on linux, not on darwin/);
    await assert.rejects(stage({ platform: 'linux', env: f.env, argv: ['--for', 'win32'], run: pinned(f), target: f.target, pins }), /a win32 build is staged on win32/);
    assert.equal(fs.existsSync(f.target), false, 'nothing half-staged is left');
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('MindSuite takes only the CalMind app\'s shell and export, and never a CalMind that is not released', async () => {
  for (const file of ['package.json', 'shell/calmind.cjs', 'shell/appsignin.cjs', 'shell/fonts/source-sans-3.woff2', 'web/index.html', 'web/_expo/static/js/a.js']) assert.ok(isCalMindRuntimeFile(file), file);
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
    await assert.rejects(stage({ platform: 'darwin', env: { ...env, MINDSUITE_STAGE_RELEASE: '1' }, argv: [], target: f.target, pins }), /MINDSUITE_CALMIND_DEV is for development/);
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
