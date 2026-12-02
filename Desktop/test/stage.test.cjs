'use strict';

// stage-local.cjs from pinned checkouts: the path Windows and Linux builds take.
// Disposable Git repositories stand in for NoteMind and ScrollMind; only `git rev-parse HEAD` is answered with the pin.

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { stage, isScrollMindRuntimeFile, inspectCheckout } = require('../stage-local.cjs');
const pins = require('../runtime-pins.json');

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
  const calmind = join(root, 'calmind');
  write(join(calmind, 'index.html'), '<script src="/calmind/_expo/a.js"></script>');
  write(join(calmind, '_expo/a.js'), '1');
  write(join(calmind, 'sw.js'), 'left out');
  const mealmind = join(root, 'mealmind');
  write(join(mealmind, 'index.html'), '<script src="/MealMind/_expo/m.js"></script>');
  write(join(mealmind, '_expo/m.js'), '2');
  write(join(mealmind, '.sources.json'), 'left out');
  const acctmind = join(root, 'acctmind');
  write(join(acctmind, 'index.html'), '<script>x()</script><script src="/AcctMind/_expo/c.js"></script>');
  write(join(acctmind, '_expo/c.js'), '3');
  const scroll = repo(join(root, 'ScrollMind'), {
    'package.json': JSON.stringify({ name: 'scrollmind', version: pins.scrollmind.version }),
    'src/renderer/index.html': '<html></html>', 'src/renderer/app.mjs': 'export {}', 'src/core/model.mjs': 'export {}',
    'src/main/preload.cjs': '', 'src/main/documents.cjs': '', 'src/main/main.cjs': 'not hosted', 'src/renderer/notes.txt': 'not hosted',
  });
  write(join(scroll, 'src/renderer/untracked.mjs'), 'not committed');
  const note = repo(join(root, 'NoteMind'), { 'package.json': '{}', 'src/main.cjs': '' });
  const app = join(note, 'dist/NoteMind/resources/app');
  write(join(app, 'package.json'), JSON.stringify({ name: 'notemind', version: pins.notemind.version, main: 'src/main.cjs' }));
  for (const file of ['src/main.cjs', 'src/index.html', 'node_modules/koffi/index.js', 'LICENSE', 'THIRD-PARTY-NOTICES.txt']) write(join(app, file), file);
  const env = { MINDSUITE_CALMIND_DIST: calmind, MINDSUITE_MEALMIND_DIST: mealmind, MINDSUITE_ACCTMIND_DIST: acctmind, MINDSUITE_SCROLLMIND_SOURCE: scroll, MINDSUITE_NOTEMIND_SOURCE: note };
  return { root, scroll, note, env, target: join(root, 'out', 'runtime') };
}

// the real git, except that HEAD is the pinned commit of whichever checkout is asked
const pinned = ({ scroll, note }) => async (dir, args) => {
  if (args[0] === 'rev-parse') return `${dir === scroll ? pins.scrollmind.commit : dir === note ? pins.notemind.commit : 'f'.repeat(40)}\n`;
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
};

test('Windows and Linux stage the pinned checkouts into the same runtime layout as the Mac', async () => {
  const f = fixture();
  fs.mkdirSync(join(f.root, 'out'));
  try {
    for (const platform of ['win32', 'linux']) {
      const manifest = await stage({ platform, env: f.env, argv: ['--release', '--for', platform], run: pinned(f), target: f.target });
      assert.equal(manifest.source, 'git');
      assert.equal(manifest.platform, platform);
      assert.equal(manifest.release, true);
      assert.equal(manifest.notemind.commit, pins.notemind.commit);
      assert.equal(manifest.scrollmind.tag, pins.scrollmind.tag);
      assert.match(manifest.scrollmind.sha256, /^[0-9a-f]{64}$/);
      for (const key of ['calmind', 'mealmind', 'acctmind']) assert.match(manifest[key].files, /^[0-9a-f]{64}$/, key);
      assert.equal(manifest.team, undefined, 'no Developer ID off the Mac');
      const has = file => fs.existsSync(join(f.target, file));
      for (const file of ['calmind/index.html', 'calmind/_expo/a.js', 'mealmind/_expo/m.js', 'acctmind/index.html', 'acctmind/_expo/c.js', 'scrollmind/src/renderer/index.html', 'scrollmind/src/renderer/app.mjs',
        'scrollmind/src/core/model.mjs', 'scrollmind/src/main/preload.cjs', 'scrollmind/src/main/documents.cjs', 'scrollmind/version.json',
        'notemind/src/index.html', 'notemind/node_modules/koffi/index.js', 'notemind/package.json', 'MANIFEST.json']) assert.ok(has(file), file);
      for (const file of ['calmind/sw.js', 'mealmind/.sources.json', 'scrollmind/src/main/main.cjs', 'scrollmind/src/renderer/notes.txt', 'scrollmind/src/renderer/untracked.mjs', 'scrollmind/scroll-pen']) {
        assert.equal(has(file), false, file);
      }
      assert.deepEqual(JSON.parse(fs.readFileSync(join(f.target, 'scrollmind/version.json'), 'utf8')), { version: pins.scrollmind.version });
    }
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('a checkout that is not exactly the pinned commit, or lacks the NoteMind build, is refused', async () => {
  const f = fixture();
  fs.mkdirSync(join(f.root, 'out'));
  try {
    const real = async (dir, args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    await assert.rejects(stage({ platform: 'linux', env: f.env, argv: [], run: real, target: f.target }), new RegExp('not the pinned v' + pins.scrollmind.version.replace(/\./g, '\\.')));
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
    await assert.rejects(stage({ platform: 'win32', env: f.env, argv: [], run: pinned(f), target: f.target }), /npm run build in the NoteMind checkout/);
    await assert.rejects(stage({ platform: 'win32', env: { ...f.env, MINDSUITE_NOTEMIND_SOURCE: '' }, argv: [], run: pinned(f), target: f.target }), /MINDSUITE_NOTEMIND_SOURCE/);
    // the hosted apps' native parts are the host's: a Windows or Linux stage on another system is refused before anything is read
    await assert.rejects(stage({ platform: 'darwin', env: f.env, argv: ['--for', 'linux'], run: pinned(f), target: f.target }), /a linux build is staged on linux, not on darwin/);
    await assert.rejects(stage({ platform: 'linux', env: f.env, argv: ['--for', 'win32'], run: pinned(f), target: f.target }), /a win32 build is staged on win32/);
    assert.equal(fs.existsSync(f.target), false, 'nothing half-staged is left');
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('the hosted ScrollMind files are the renderer, the core and the backend modules MindSuite loads', () => {
  for (const file of ['src/renderer/index.html', 'src/renderer/a/b.css', 'src/core/model.mjs', 'src/main/preload.cjs', 'src/main/icloud-copy.cjs']) assert.ok(isScrollMindRuntimeFile(file), file);
  for (const file of ['src/main/main.cjs', 'src/main/updater.cjs', 'src/renderer/.DS_Store.css', 'src/renderer/x.js', 'package.json', 'node_modules/a/index.mjs']) assert.equal(isScrollMindRuntimeFile(file), false, file);
  for (const pin of Object.values(pins)) {
    assert.match(pin.commit, /^[0-9a-f]{40}$/);
    assert.equal(pin.tag, `v${pin.version}`);
  }
});
