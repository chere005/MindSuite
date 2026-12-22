'use strict';

// stage-local.cjs and tools/check-no-copies.cjs: MindSuite carries AcctMind and no other app.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { stage } = require('../stage-local.cjs');
const { checkNoCopies, checkArchive } = require('../tools/check-no-copies.cjs');

function write(file, text) { fs.mkdirSync(join(file, '..'), { recursive: true }); fs.writeFileSync(file, text); }

function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'stage-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const suite = join(root, 'suite'), dist = join(suite, 'AcctMind/apps/app/dist');
  write(join(suite, 'AcctMind/package.json'), '{"version":"3.0.0"}');
  write(join(dist, 'index.html'), '<script>x()</script><script src="/AcctMind/_expo/c.js"></script>');
  write(join(dist, '_expo/c.js'), '3');
  write(join(dist, '.sources.json'), 'left out');
  fs.mkdirSync(join(root, 'out'));
  return { suite, dist, target: join(root, 'out', 'runtime'), out: join(root, 'out') };
}

test('every platform stages the same thing: AcctMind, and what it is', async t => {
  const f = fixture(t);
  for (const platform of ['darwin', 'win32', 'linux']) {
    const manifest = await stage({ platform, env: {}, argv: ['--release', '--for', platform], target: f.target, suite: f.suite });
    assert.deepEqual([manifest.release, manifest.platform, manifest.acctmind.version], [true, platform, '3.0.0']);
    assert.match(manifest.acctmind.files, /^[0-9a-f]{64}$/);
    assert.deepEqual(fs.readdirSync(f.target).sort(), ['MANIFEST.json', 'acctmind']);
    assert.equal(fs.existsSync(join(f.target, 'acctmind/.sources.json')), false);
  }
});

test('a wrong platform, a missing or broken export, or a release of another build stages nothing', async t => {
  const f = fixture(t);
  const go = options => stage({ platform: 'linux', env: {}, argv: [], target: f.target, suite: f.suite, ...options });
  await assert.rejects(go({ argv: ['--for', 'win32'] }), /a win32 build is staged on win32/);
  await assert.rejects(go({ argv: ['--release'], env: { MINDSUITE_ACCTMIND_DIST: f.dist } }), /is for development/);
  fs.rmSync(join(f.dist, '_expo/c.js'));
  await assert.rejects(go(), /lacks _expo\/c\.js/);
  fs.rmSync(f.dist, { recursive: true });
  await assert.rejects(go(), /Export AcctMind for web first/);
  assert.deepEqual(fs.readdirSync(f.out), [], 'nothing half-staged is left');
});

test('a build that holds any other app is refused', () => {
  checkNoCopies(['MANIFEST.json', 'acctmind/index.html', 'acctmind/_expo/a.js']);
  for (const file of ['calmind/web/index.html', 'mealmind/index.html', 'web/index.html', 'CalMind.asar']) {
    assert.throws(() => checkNoCopies(['MANIFEST.json', 'acctmind/index.html', file]), /carries only AcctMind/, file);
  }
  assert.throws(() => checkNoCopies(['MANIFEST.json']), /holds no AcctMind/);
  const desktop = join(__dirname, '..');
  checkArchive([...fs.readdirSync(desktop).filter(name => /\.(cjs|js|html|css|json)$/.test(name)), 'assets/apps/calmind.svg', 'node_modules/electron-updater/out/main.js']);
  for (const file of ['calmind/shell/calmind.cjs', 'shell/preload.cjs', 'web/index.html', 'calmind.cjs', 'runtime/MANIFEST.json', 'x/_expo/a.js']) {
    assert.throws(() => checkArchive(['main.cjs', file]), /another app's files/, file);
  }
});

test('both release tools check the packaged app for copies before anything is signed or assembled, with no way around it', () => {
  const read = file => fs.readFileSync(join(__dirname, '..', file), 'utf8');
  const mac = read('tools/release-mac.cjs'), ci = read('tools/release-ci.cjs');
  assert.ok(mac.indexOf('checkResources(resources)') > mac.indexOf('electron-builder --mac') && mac.indexOf('checkResources(resources)') < mac.indexOf("'--no-install'"));
  assert.ok(ci.indexOf('copies(unpacked)') > 0 && ci.indexOf('copies(unpacked)') < ci.indexOf('fs.copyFileSync'));
  assert.match(mac, /run\('node', \[path\.join\(suite, 'tools\/check-hosted\.mjs'\), '--building'\]\)/);
  assert.match(fs.readFileSync(join(__dirname, '../../AcctMind/tools/dtp.sh'), 'utf8'), /^node \.\.\/tools\/check-hosted\.mjs --published \|\| \{$/m);
  assert.doesNotMatch(read('tools/check-no-copies.cjs'), /process\.(env|argv)/);
});
