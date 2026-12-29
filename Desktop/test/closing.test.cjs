'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { runInNewContext } = require('node:vm');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { unsaved, question, writeDown, CLOSE } = require('../closing.cjs');

// Closing MindSuite asks every open app first (closing.cjs). Pages are stand-ins that answer the very script a real one is sent.
const page = (listen, more = {}) => {
  const window = new EventTarget();
  if (listen) window.addEventListener('beforeunload', listen);
  let asked = 0;
  return { isDestroyed: () => false, executeJavaScript: async code => { asked++; return runInNewContext(code, { window, Event }); }, get asked() { return asked; }, ...more };
};
const stay = event => event.preventDefault();
const fast = { answerMs: 30, settleMs: 5 };

test('only the apps with unsaved words are named', async () => {
  assert.deepEqual(await unsaved([['calmind', page()], ['planmind', page(stay)], ['taskmind', page(() => {})]], fast), ['planmind']);
  assert.deepEqual(await unsaved([], fast), []);
});

test('a write that ends in a moment is not asked about', async () => {
  let writing = true;
  const contents = page(event => { if (writing) event.preventDefault(); });
  assert.deepEqual(await unsaved([['planmind', contents]], { ...fast, wait: async ms => { if (ms === fast.settleMs) writing = false; else await new Promise(done => setTimeout(done, ms)); } }), []);
  assert.equal(contents.asked, 2);
});

test('a page that hangs, crashed, is gone or fails never holds the close up, nor hides another app\'s words', async () => {
  const panes = [
    ['a', page(null, { executeJavaScript: () => new Promise(() => {}) })], ['b', page(stay, { isCrashed: () => true })], ['c', page(stay, { isDestroyed: () => true })],
    ['d', page(null, { executeJavaScript: async () => { throw new Error('no page'); } })], ['e', page(stay)],
  ];
  assert.deepEqual(await unsaved(panes, fast), ['e']);
});

test('the question names every app, and only its second button closes', () => {
  const one = question(['PlanMind']), all = question(['PlanMind', 'TaskMind', 'AcctMind'], { updating: true });
  assert.equal(one.message, 'PlanMind has words that are not saved.');
  assert.equal(all.message, 'PlanMind, TaskMind and AcctMind have words that are not saved.');
  assert.deepEqual([one.buttons, one.cancelId, one.defaultId], [['Keep Writing', 'Close Anyway'], 0, 0]);
  assert.equal(all.buttons[CLOSE], 'Restart Anyway');
});

test('each open app\'s storage is put on the disk once', () => {
  let one = 0, two = 0;
  const a = { flushStorageData: () => { one++; } }, b = { flushStorageData: () => { two++; } };
  const of = (session, gone = false) => ({ session, isDestroyed: () => gone });
  writeDown([of(a), of(a), of(b), of(null, true)]);
  assert.deepEqual([one, two], [1, 1]);
});

test('MindSuite asks before it closes and writes the pages\' storage down', () => {
  // The smoke test closes a real MindSuite; this holds the wiring where no Electron runs.
  const main = readFileSync(join(__dirname, '../main.cjs'), 'utf8');
  const close = main.slice(main.indexOf('async function finishClose()'), main.indexOf('views.clear();'));
  assert.ok(close.indexOf('await mayClose()') > 0 && close.indexOf('writeDown()') > close.indexOf('await mayClose()'));
  assert.match(main, /window\.on\('close', event => \{ if \(!cleanClose\) \{ event\.preventDefault\(\); void finishClose\(\); \} \}\);/);
});
