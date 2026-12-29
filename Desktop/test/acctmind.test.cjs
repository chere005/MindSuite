'use strict';

// The shared iCloud file through AcctMind's bridge: a file that is there but cannot be read is never "no file", and is
// never written over.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { commands, installAcctMind, storePath, CONTAINER } = require('../acctmind.cjs');

function shared(t) {
  const home = mkdtempSync(join(tmpdir(), 'acct-file-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const path = storePath({ platform: 'darwin', home });
  mkdirSync(dirname(path), { recursive: true });
  return { home, path, run: commands(path) };
}

test('no file reads as null and can be written', t => {
  const { path, run } = shared(t);
  assert.equal(run.icloud_read(), null);
  assert.equal(run.icloud_status(), 'container readable; file absent');
  assert.equal(run.icloud_write('{"v":4}'), true);
  assert.equal(readFileSync(path, 'utf8'), '{"v":4}');
  assert.equal(run.icloud_read(), '{"v":4}');
  assert.equal(run.icloud_write('{"v":4,"txns":[]}'), true, 'a file that reads is replaced');
});

test('a file that is there but cannot be read is an error, never null, and is not written over', t => {
  const { path, run } = shared(t);
  mkdirSync(path); // reads fail with EISDIR for any user, root included
  assert.throws(() => run.icloud_read(), /could not be read \(EISDIR\)/);
  assert.match(run.icloud_status(), /file present/);
  assert.equal(run.icloud_write('{"v":4}'), false);
  assert.equal(run.icloud_write('{"v":4}', true), false, 'nor by a confirmed replacement: nobody has seen what is in it');
  assert.deepEqual(readdirSync(dirname(path)), ['store.json'], 'nothing half-written is left beside it');
});

test('a file iCloud has not downloaded is not an absent file', t => {
  const { path, run } = shared(t);
  const placeholder = join(dirname(path), '.store.json.icloud');
  writeFileSync(placeholder, 'bplist');
  assert.throws(() => run.icloud_read(), /not downloaded/);
  assert.equal(run.icloud_status(), 'container readable; file not downloaded');
  assert.equal(run.icloud_write('{"v":4}'), false);
  assert.equal(run.icloud_write('{"v":4}', true), false);
  assert.equal(existsSync(path), false);
});

test('bytes that are not text are handed over as unreadable, and replaced only when asked', t => {
  const { path, run } = shared(t);
  const bytes = Buffer.concat([Buffer.from('{"v":4,"txns":[{"name":"'), Buffer.from([0xff, 0xc3]), Buffer.from('"}]}')]);
  writeFileSync(path, bytes);
  assert.throws(() => JSON.parse(run.icloud_read()), 'never a ledger with the damaged letters swapped');
  assert.equal(run.icloud_write('{"v":4}'), false);
  assert.deepEqual(readFileSync(path), bytes);
  assert.equal(run.icloud_write('{"v":4}', true), true);
  assert.equal(run.icloud_read(), '{"v":4}');
});

test('a write replaces only the text the page read; a page that sends none writes as before', t => {
  const { path, run } = shared(t);
  assert.equal(run.icloud_write('mine', false, null), true, 'there was no file, and there still is none');
  writeFileSync(path, 'theirs');
  assert.equal(run.icloud_write('mine 2', false, 'mine'), 'moved');
  assert.equal(run.icloud_write('mine 2', false, null), 'moved', 'a file has come since');
  assert.equal(run.icloud_write('mine 2', true, 'mine'), 'moved', 'nor by a confirmed replacement: that was of another text');
  assert.equal(run.icloud_read(), 'theirs');
  assert.deepEqual(readdirSync(dirname(path)), ['store.json'], 'nothing half-written is left beside it');
  assert.equal(run.icloud_write('both', false, 'theirs'), true);
  writeFileSync(path, Buffer.from([0xff]));
  assert.equal(run.icloud_write('mine 3', false, 'both'), 'moved');
  rmSync(path);
  assert.equal(run.icloud_write('mine 3', false, 'both'), 'moved', 'nor is one that has gone put back unread');
  assert.equal(run.icloud_write('old page'), true);
  assert.equal(run.icloud_read(), 'old page');
});

test('the bridge passes a confirmed replacement on, and only a real true', async t => {
  const { home, path } = shared(t);
  writeFileSync(path, Buffer.from([0xff]));
  const handlers = {};
  const contents = { isDestroyed: () => false, mainFrame: { url: 'https://seancheren.com/AcctMind/' } };
  installAcctMind({ handle: (name, fn) => { handlers[name] = fn; }, on() {} },
    { view: () => contents, home, userData: home, platform: 'darwin' });
  const event = { sender: contents, senderFrame: contents.mainFrame };
  assert.equal(await handlers['acctmind:icloud_write'](event, '{"v":4}'), false);
  assert.equal(await handlers['acctmind:icloud_write'](event, '{"v":4}', 'yes'), false);
  assert.equal(await handlers['acctmind:icloud_write'](event, '{"v":4}', true), true);
  assert.equal(await handlers['acctmind:icloud_write'](event, '{"v":5}', false, 'other'), 'moved');
  assert.throws(() => handlers['acctmind:icloud_write']({ sender: {}, senderFrame: null }, '{}', true), /unavailable/);
});
