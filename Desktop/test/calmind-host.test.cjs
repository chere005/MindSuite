'use strict';

// MindSuite is a viewer of the CalMind app: its CalMind pane runs the staged CalMind app's own shell and export
// (calmind-host.cjs, stage-local.cjs), and Desktop/ grows no CalMind logic of its own.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { loadCalMind } = require('../calmind-host.cjs');

const root = join(__dirname, '..');
const read = file => fs.readFileSync(join(root, file), 'utf8');

test('the staged CalMind app loads as the CalMind source tree it was staged from, and a missing or foreign one only fails its pane', () => {
  // The real shell, as stage-local.cjs lays it out (runtime/calmind/{shell,web,package.json}).
  const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'calmind-host-')));
  try {
    assert.deepEqual(loadCalMind(dir), { ok: false, why: 'The bundled CalMind app is missing.' });
    fs.cpSync(join(root, '../CalMind/apps/desktop/shell'), join(dir, 'shell'), { recursive: true });
    fs.copyFileSync(join(root, '../CalMind/apps/desktop/package.json'), join(dir, 'package.json'));
    fs.mkdirSync(join(dir, 'web'));
    fs.writeFileSync(join(dir, 'web/index.html'), '<script src="/calmind/a.js"></script>');
    const loaded = loadCalMind(dir);
    assert.equal(loaded.ok, true, loaded.why);
    assert.equal(loaded.web, join(dir, 'web'));
    assert.equal(loaded.shell.preload, join(dir, 'shell/preload.cjs'));
    assert.equal(loaded.shell.startUrl, 'https://seancheren.com/calmind/');
    assert.match(loaded.version, /^\d+\.\d+\.\d+$/);
    assert.equal(loadCalMind(dir, { load: () => { throw new Error('boom\nstack'); } }).why, 'The bundled CalMind app did not load: boom');
    assert.equal(loadCalMind(dir, { load: () => ({ installPage() {} }) }).ok, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Desktop owns no CalMind logic: its pane, session and one sign-in only', () => {
  for (const gone of ['calmind-preload.cjs', 'appsignin.cjs', 'test/appsignin.test.cjs', 'test/signin-loopback.test.cjs']) {
    assert.equal(fs.existsSync(join(root, gone)), false, `${gone} is the CalMind app's (CalMind/apps/desktop)`);
  }
  const sources = fs.readdirSync(root).filter(name => /\.(cjs|js)$/.test(name));
  for (const name of sources) {
    const text = read(name);
    assert.doesNotMatch(text, /prefix:\s*['"]\/calmind\//, `${name} defines CalMind's page`);
    assert.doesNotMatch(text, /require\(['"][^'"]*appsignin\.cjs['"]\)/, `${name} loads a sign-in of its own`);
    assert.doesNotMatch(text, /require\(['"][^'"]*CalMind\/apps\//, `${name} loads CalMind's source instead of the staged app`);
  }
  const main = read('main.cjs');
  assert.match(main, /preload: calmind\.shell\.preload/, 'the pane\'s preload is the CalMind app\'s');
  assert.match(main, /calmind\.shell\.installPage\(calmindSession, calmind\.web/, 'the pane\'s page handler is the CalMind app\'s');
  assert.match(main, /calmind\.shell\.installSignin\(ipcMain,[^]*suite: suiteSignin/, 'the sign-in commands are the CalMind app\'s, answered by the one sign-in');
  assert.match(read('local-apps.cjs'), /CALMIND_PARTITION = 'persist:calmind-local'/, 'MindSuite users keep their CalMind session');
  assert.match(read('stage-local.cjs'), /\/Applications\/CalMind\.app/);
});
