'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { restore, select, toggle, paneBounds } = require('../workspace.cjs');
const { assetPath, contentSecurityPolicy, localApps } = require('../local-apps.cjs');
const { visible, shownSpacers } = require('../picker.js');
const layout = ({ picker, ...state }) => state;

test('a split opens two stable slots and replaces the focused one', () => {
  const split = select(toggle(restore()), 'scrollmind');
  assert.deepEqual(layout(split), { left: 'calmind', right: 'scrollmind', split: true, active: 'scrollmind', ratio: .5 });
  const after = select(select(split, 'calmind'), 'planmind');
  assert.deepEqual(layout(after), { left: 'planmind', right: 'scrollmind', split: true, active: 'planmind', ratio: .5 });
  assert.deepEqual(layout(toggle(after)), { left: 'planmind', right: null, split: false, active: 'planmind', ratio: .5 });
  assert.equal(select(split, 'scrollmind', 'left').right, 'calmind', 'per-pane selection swaps already-open apps');
  assert.strictEqual(select(split, 'calmind', 'right'), split, 'the right picker preserves both panes and focus when the app is open on the left');
  const emptyRight = toggle(restore());
  assert.strictEqual(select(emptyRight, 'calmind', 'right'), emptyRight, 'the right pane stays empty when the app already occupies the left');
});

test('a saved split restores, including the focused side, and invalid tabs are ignored', () => {
  const state = { left: 'scrollmind', right: 'calmind', split: true, active: 'calmind', ratio: .6 };
  assert.deepEqual(layout(restore(state)), state);
  assert.equal(restore({ ...state, right: 'scrollmind' }).right, null);
  assert.equal(select(state, 'unknown'), state);
  assert.equal(restore({ ...state, ratio: 1 }).ratio, .75);
  assert.equal(visible(restore({ picker: { order: ['scrollmind', '|', 'calmind'], hidden: ['calmind'] } }).picker)[0], 'scrollmind');
});

test('hidden apps take no room in the bars: never two spacers in a row, nor one left at an end by hidden apps', () => {
  const drawn = (order, hidden = []) => {
    const spacers = shownSpacers({ order, hidden });
    return order.filter((key, index) => key === '|' ? spacers.has(index) : !hidden.includes(key)).join(' ');
  };
  assert.equal(drawn(['a', '|', 'b', '|', 'c']), 'a | b | c');
  assert.equal(drawn(['a', '|', 'b', '|', 'c'], ['b']), 'a | c', 'the apps between two spacers are hidden');
  assert.equal(drawn(['a', '|', 'b', 'x', '|', 'c'], ['b', 'x']), 'a | c');
  assert.equal(drawn(['a', '|', 'b', '|', 'c'], ['c']), 'a | b', 'the apps after the last spacer are hidden');
  assert.equal(drawn(['a', '|', 'b', '|', 'c'], ['a']), 'b | c', 'the apps before the first spacer are hidden');
  assert.equal(drawn(['a', '|', 'x', '|', 'y'], ['x', 'y']), 'a');
  assert.equal(drawn(['|', 'a', '|']), '| a |', 'spacers the order itself puts at the ends stay');
  assert.equal(drawn(['a', '|', '|', 'b']), 'a | b');
  const defaults = restore().picker;
  assert.equal(drawn(defaults.order, defaults.hidden), 'calmind mealmind planmind taskmind acctmind | notemind scrollmind');
  assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '../shell.js'), 'utf8'), /picker\.shownSpacers\(config\)/);
});

test('the app table is apps.json, the suite table the site reads too, and is packaged', () => {
  const { apps } = require('../workspace.cjs');
  const table = require('../apps.json');
  assert.equal(table.version, 1);
  assert.deepEqual(apps, table.apps);
  assert.deepEqual(apps.map(app => app.key), ['calmind', 'mealmind', 'planmind', 'taskmind', 'acctmind', 'notemind', 'scrollmind']);
  assert.ok(require('../package.json').build.files.includes('apps.json'), 'electron-builder ships apps.json beside workspace.cjs');
});

test('wide panes share the width and narrow panes stack below the toolbar', () => {
  assert.deepEqual(paneBounds(1201, 900, true), [
    { x: 0, y: 46, width: 596, height: 854 }, { x: 604, y: 46, width: 597, height: 854 },
  ]);
  assert.deepEqual(paneBounds(700, 901, true), [
    { x: 0, y: 46, width: 700, height: 423 }, { x: 0, y: 477, width: 700, height: 424 },
  ]);
});

test('the local handler serves CalMind assets and leaves account and API routes to the server', () => {
  const asset = url => assetPath(new URL(url, 'https://seancheren.com'));
  assert.equal(asset('/calmind/?view=notes'), 'index.html');
  assert.equal(asset('/calmind/_expo/a.js'), '_expo/a.js');
  assert.equal(asset('/calmind/api/index.php'), null);
  assert.equal(asset('/account/'), null);
  assert.equal(asset('/calmind/a%2f..%2foutside'), '');
  assert.equal(asset('/calmind/a%5cb.js'), '');
  assert.equal(asset('https://example.test/calmind/'), null);
});

test('MealMind and AcctMind are served from their own paths and each local page runs under the Tauri shells\' policy', () => {
  const asset = (url, key) => assetPath(new URL(url, 'https://seancheren.com'), localApps[key].prefix);
  assert.equal(asset('/MealMind/', 'mealmind'), 'index.html');
  assert.equal(asset('/MealMind/_expo/b.js', 'mealmind'), '_expo/b.js');
  assert.equal(asset('/calmind/api/index.php', 'mealmind'), null, 'MealMind syncs through CalMind\'s API on the network');
  assert.equal(asset('/AcctMind/_expo/c.js', 'acctmind'), '_expo/c.js');
  assert.equal(asset('/AcctMind/%E0%A4%A', 'acctmind'), '', 'a malformed escape is refused, not thrown');
  assert.equal(localApps.acctmind.network, false, 'AcctMind never reaches a network');
  assert.deepEqual(Object.values(localApps).map(app => app.partition).length, new Set(Object.values(localApps).map(app => app.partition)).size);
  const csp = contentSecurityPolicy('<script id="x">boot()</script><script src="/a.js"></script>');
  assert.match(csp, /script-src 'self' 'sha256-[A-Za-z0-9+/]+=*'(;|$)/);
  assert.equal((csp.match(/sha256-/g) || []).length, 1, 'only the inline script is hashed');
  for (const directive of ["object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-src 'none'", "connect-src 'self'"]) assert(csp.includes(directive), directive);
  assert(!csp.includes('wasm-unsafe-eval') && !/connect-src[^;]*blob:/.test(csp), 'no app gets the photo reader\'s additions by default');
  // MealMind's photo reader: onnxruntime-web compiles wasm and reads the picked photo from its blob: URL.
  const meal = contentSecurityPolicy('<script>boot()</script>', localApps.mealmind.csp);
  assert.match(meal, /script-src 'self' 'wasm-unsafe-eval' 'sha256-[A-Za-z0-9+/]+=*'(;|$)/);
  assert(meal.includes("connect-src 'self' blob:;"), meal);
  assert.equal(localApps.calmind.csp, undefined);
  assert.equal(localApps.acctmind.csp, undefined);
});

test('AcctMind\'s bridge touches one fixed iCloud file, never creates the container, and takes the standalone ledger once', () => {
  const { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync } = require('node:fs');
  const { join } = require('node:path');
  const { tmpdir } = require('node:os');
  const { commands, handoff, storePath, CONTAINER } = require('../acctmind.cjs');
  const home = mkdtempSync(join(tmpdir(), 'acct-'));
  assert.equal(storePath({ platform: 'win32', home }), null);
  const off = commands(null);
  assert.equal(off.icloud_status(), 'not macOS');
  assert.equal(off.icloud_write('x'), false);
  const run = commands(storePath({ platform: 'darwin', home }));
  assert.equal(run.icloud_available(), false);
  assert.equal(run.icloud_write('{"a":1}'), false, 'no container, no write');
  assert.match(run.icloud_status(), /^container unavailable/);
  const container = join(home, 'Library/Mobile Documents', CONTAINER);
  mkdirSync(container, { recursive: true });
  assert.equal(run.icloud_available(), true);
  assert.equal(run.icloud_read(), null);
  assert.equal(run.icloud_write('{"a":1}'), true);
  assert.equal(run.icloud_read(), '{"a":1}');
  assert.equal(run.icloud_status(), 'container readable; file present');
  assert.deepEqual(readdirSync(join(container, 'Documents')), ['store.json']);
  const waiting = handoff(home);
  assert.equal(waiting.read(), null);
  mkdirSync(join(home, 'handoff'));
  writeFileSync(waiting.file, JSON.stringify({ key: 'other', value: 'x' }));
  assert.equal(waiting.read(), null, 'only the ledger key is taken');
  writeFileSync(waiting.file, JSON.stringify({ key: 'acctmind.store.v1', value: '{"v":1}' }));
  assert.equal(waiting.read(), '{"v":1}');
  waiting.done();
  assert.equal(waiting.read(), null);
  const kept = readdirSync(join(home, 'handoff'));
  assert.equal(kept.length, 1);
  assert.match(kept[0], /^acctmind\.\d+\.imported$/);
  assert.equal(JSON.parse(readFileSync(join(home, 'handoff', kept[0]), 'utf8')).value, '{"v":1}');
});
