'use strict';

// MindSuite is a viewer of the CalMind app: its CalMind pane runs the staged CalMind app's own shell and export
// (calmind-host.cjs, stage-local.cjs), and Desktop/ grows no CalMind logic of its own.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chooseCalMind, installedCalMind, loadCalMind } = require('../calmind-host.cjs');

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

test('the pane is the installed CalMind unless that is older, broken or absent', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'calmind-choice-')));
  try {
    const make = (name, version, shell = {}) => {
      const at = join(dir, name);
      for (const part of ['shell', 'web']) fs.mkdirSync(join(at, part), { recursive: true });
      for (const file of ['shell/calmind.cjs', 'shell/preload.cjs', 'web/index.html']) fs.writeFileSync(join(at, file), '');
      shells.set(join(at, 'shell/calmind.cjs'), { installPage() {}, installSignin() {}, preload: join(at, 'shell/preload.cjs'), version: () => version, ...shell });
      return at;
    };
    const shells = new Map(), options = { load: entry => shells.get(entry) };
    const staged = make('staged', '3.10.0');
    const web = installed => chooseCalMind(staged, installed, options).web;
    assert.equal(web(null), join(staged, 'web'));
    assert.equal(web(join(dir, 'none')), join(staged, 'web'));
    assert.equal(web(make('older', '3.9.0')), join(staged, 'web'));
    assert.equal(web(make('odd', 'nightly')), join(staged, 'web'));
    assert.equal(web(make('broken', '3.12.0', { installPage: null })), join(staged, 'web'));
    for (const [name, version] of [['same', '3.10.0'], ['newer', '3.11.0']]) {
      const chosen = chooseCalMind(staged, make(name, version), options);
      assert.deepEqual([chosen.web, chosen.version, chosen.installed], [join(dir, name, 'web'), version, true]);
    }
    assert.equal(chooseCalMind(join(dir, 'none'), join(dir, 'older'), options).version, '3.9.0', 'any CalMind beats none');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('only an intact CalMind app from MindSuite\'s own Developer ID team is run from its bundle', () => {
  const bundle = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'calmind-app-')));
  try {
    const signed = 'Authority=Developer ID Application: Somebody (ABCDE12345)\nTeamIdentifier=ABCDE12345\n';
    const run = (own, status, calls = []) => installedCalMind('/self.app', { bundle, spawn: (_, args) => {
      calls.push(args);
      return args[0] === '-dvv' ? { stderr: own } : { status };
    } });
    assert.equal(run(signed, 0), null, 'no archive');
    const archive = join(bundle, 'Contents/Resources/app.asar');
    fs.mkdirSync(join(archive, '..'), { recursive: true });
    fs.writeFileSync(archive, '');
    const calls = [];
    assert.equal(run(signed, 0, calls), archive);
    assert.deepEqual(calls[0], ['-dvv', '/self.app']);
    assert.equal(calls[1].at(-1), bundle);
    assert.match(calls[1].join(' '), /--verify --strict -R =anchor apple generic and identifier "com\.seancheren\.calmind\.desktop" and certificate leaf\[subject\.OU\] = "ABCDE12345"/);
    assert.equal(run(signed, 1), null, 'altered, or another team\'s');
    assert.equal(run(signed, null), null, 'codesign did not finish');
    assert.equal(run('Signature=adhoc\nTeamIdentifier=not set\n', 0), null, 'a development MindSuite');
    assert.equal(installedCalMind('/self.app', { bundle, spawn: () => { throw new Error('no codesign'); } }), null);
  } finally { fs.rmSync(bundle, { recursive: true, force: true }); }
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
