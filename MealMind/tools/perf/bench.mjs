#!/usr/bin/env node
/**
 * Interaction benchmark for the MealMind web build (not part of the normal
 * suite; run by hand). Loads a busy fixture (hundreds of shopping rows, pantry
 * rows and recipes), then measures from an input event to the last painted
 * frame of its response for: ticking a select circle on and off, and a drag
 * (pointer down, 20 moves, up) of every draggable thing. Several runs, desktop
 * and phone viewports, CPU throttled 4x to mimic a phone.
 *
 *   npm run export:web with EXPO_PUBLIC_API_URL=http://127.0.0.1:<port>/calmind/api/index.php
 *   node tools/patch-web-html.mjs app/dist/index.html
 *   node tools/perf/bench.mjs [--port 8920] [--runs 5] [--throttle 4] [--only shopping,recipes] [--json out.json]
 *   MIND_PANE_SHOTS=/some/dir node tools/perf/bench.mjs --only detail --runs 1 --size 24 --throttle 1
 *
 * Needs `playwright-core` (or @playwright/test) and a browser: resolved from this
 * checkout, else from $PERF_PLAYWRIGHT (a node_modules dir), else a sibling
 * CalMind checkout. Serves app/dist with tools/perf/router.php (e2e-router.php
 * plus CalMind/e2e/router.php) on its own scratch data dirs, and signs in through
 * the suite's shared sign-in: the site's real /account/ page, from the site lib
 * at $CALMIND_SITE_LIB_TEST (else where CalMind/e2e/serve.cjs looks). Never
 * touches a real server.
 *
 * The desktop viewport (1280) is the wide layout (sidebar, no drag grips): there
 * each scenario measures what that layout has (the select circles, the recipe
 * editor's drags) and names the rest as not in the layout. A scenario that
 * throws is reported FAILED and the run exits 1.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const PORT = Number(arg('port', '8920'));
const RUNS = Number(arg('runs', '5'));
const THROTTLE = Number(arg('throttle', '4'));
const ONLY = (arg('only', '') || '').split(',').filter(Boolean);
const JSON_OUT = arg('json', '');
const PROFILE = arg('profile', ''); // dir: write a .cpuprofile of each drag (use with --runs 1)
const SIZE = Number(arg('size', '400'));
const BASE = `http://127.0.0.1:${PORT}`;
const API = `${BASE}/calmind/api/index.php`;

function loadPlaywright() {
  const cands = [root, process.env.PERF_PLAYWRIGHT ? dirname(process.env.PERF_PLAYWRIGHT) : null, resolve(root, '../CalMind')].filter(Boolean);
  for (const c of cands) {
    for (const name of ['playwright-core', '@playwright/test']) {
      try { return createRequire(join(c, 'x.js'))(name); } catch { /* next */ }
    }
  }
  throw new Error('playwright-core not found; set PERF_PLAYWRIGHT to a node_modules path');
}
const { chromium } = loadPlaywright();

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN; };
const p95 = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)] : NaN; };

/* ---------- fixture ---------- */
const ITEMS = ['2 cups flour', 'milk', '3 eggs', 'butter, softened', '1 lb chicken thighs', 'olive oil', 'yellow onion', 'garlic', 'canned tomatoes', 'basmati rice', 'cheddar', 'spinach', 'bananas', 'dish soap', 'black pepper', 'lemons', 'pasta', 'ground beef', 'yogurt', 'carrots'];
let idn = 0;
const rid = (p) => `${p}${String(++idn).padStart(10, '0')}`;
// Structured cards for the recipe reader and Cook panels. The benchmark's
// other notes are plain text so the editor scenario can import them.
function recipeFixture(file) {
  const [title, ...lines] = readFileSync(join(root, 'app/test/fixtures/ocr', file), 'utf8')
    .trim().split(/\r?\n/).filter((line) => line !== 'Ingredients' && line !== 'Method');
  const start = lines.findIndex((line) => /^1\./.test(line));
  const body = ['**Ingredients**', ...lines.slice(0, start).map((l) => `- ${l}`), '', '**Directions**', ...lines.slice(start)].join('\n');
  return { title, recipe: true, body };
}
const card = recipeFixture('recipe-hand-marker.txt');
const otherCard = recipeFixture('recipe-hand-noteworthy.txt');
function fixture(snapshot) {
  const now = Date.now();
  const recs = [];
  for (const kind of ['shopping', 'pantry']) {
    // The app seeds exactly one of each flagged folder on first load; fill those.
    const f = snapshot.find((r) => r.type === 'folder' && r.payload[kind]);
    let sec = snapshot.find((r) => r.type === 'section' && r.payload.folderId === f.id);
    if (!sec) { sec = { id: rid('ls'), type: 'section', updated: now, payload: { name: kind, folderId: f.id, ord: 'V' } }; recs.push(sec); }
    for (let i = 0; i < SIZE; i++) {
      recs.push({ id: rid('lr'), type: 'reminder', updated: now, payload: {
        text: `${ITEMS[i % ITEMS.length]} ${kind} ${i}`, due: null, time: null, done: false, repeat: null,
        folderId: f.id, sectionId: sec.id, indent: 0, ord: 'a' + String(i).padStart(5, '0') } });
    }
  }
  const body = ['Ingredients', ...Array.from({ length: 30 }, (_, i) => `- ${i + 1} cup ${ITEMS[i % ITEMS.length]}`), 'Instructions', ...Array.from({ length: 20 }, (_, i) => `${i + 1}. Stir the pot for ${i + 1} minutes.`)].join('\n');
  const perSec = Math.ceil(SIZE / 8);
  for (let fi = 0; fi < 2; fi++) {
    const folder = { id: rid('nf'), type: 'folder', updated: now, payload: { name: `Cookbook ${fi}`, color: '#7dc2ed', ord: 'a' + fi, app: 'notes' } };
    recs.push(folder);
    for (let si = 0; si < 4; si++) {
      const sec = { id: rid('ns'), type: 'section', updated: now, payload: { name: `Course ${fi}${si}`, folderId: folder.id, ord: 'a' + si } };
      recs.push(sec);
      if (fi === 0 && si === 0) {
        for (const [i, recipe] of [card, otherCard].entries()) {
          recs.push({ id: rid('nn'), type: 'note', updated: now, payload: {
            ...recipe, date: null, folderId: folder.id, sectionId: sec.id, ord: 'Z' + i } });
        }
      }
      for (let ni = 0; ni < perSec; ni++) {
        recs.push({ id: rid('nn'), type: 'note', updated: now, payload: {
          title: `Dish ${fi}-${si}-${ni}`, body, date: null, folderId: folder.id, sectionId: sec.id, ord: 'a' + String(ni).padStart(4, '0') } });
      }
    }
  }
  return recs;
}

/* ---------- in-page instrumentation ---------- */
const INIT = () => {
  const P = (window.__perf = { t0: 0, lt: [], mut: 0, lastMutFrame: 0 });
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) P.lt.push(e.duration); }).observe({ type: 'longtask', buffered: true }); } catch {}
  for (const t of ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mouseup', 'click']) {
    window.addEventListener(t, (e) => { if (t.startsWith('pointer')) P.t0 = e.timeStamp; }, true);
  }
  const start = () => new MutationObserver(() => { P.mut++; }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start);
  // Resolve with the time of the LAST frame that carried DOM changes since t0
  // (a quiet frame ends it; a frame with changes means the response was still landing).
  P.settle = () => new Promise((done) => {
    let last = P.mut, lastPainted = performance.now(), quiet = 0, guard = 0;
    const frame = () => {
      requestAnimationFrame(() => setTimeout(() => {
        const now = performance.now();
        if (P.mut !== last) { last = P.mut; lastPainted = now; quiet = 0; } else quiet++;
        if (quiet >= 2 || ++guard > 90) done(lastPainted - P.t0);
        else frame();
      }, 0));
    };
    frame();
  });
  P.takeLong = () => { const r = P.lt.slice(); P.lt.length = 0; return r; };
};

/* ---------- server ---------- */
/**
 * The site lib the shared sign-in (the app's only one) is read from: CalMind's e2e harness owns the lookup
 * (CALMIND_SITE_LIB_TEST, else a seancheren-site checkout beside the monorepo's). Requiring serve.cjs only defines
 * functions; its server starts only when it is run as the main module.
 */
const { siteLib } = createRequire(import.meta.url)(resolve(root, '../CalMind/e2e/serve.cjs'));
/**
 * One scratch world, as CalMind/e2e/serve.cjs builds it: CalMind's data, the site's data (the shared store lives under
 * it) and a scratch site config on the `test` instance with the fixture switch on. tools/perf/router.php serves MealMind
 * plus CalMind's e2e router (API, the real /account/ pages, POST /__e2e/account). Nothing reads a real config or store.
 * The scratch folder is a direct child of the real OS temp dir, and only that exact folder is ever removed.
 */
async function startServer() {
  const lib = siteLib();
  // Something already answering on the port would take the plant and the seed in place of our scratch server.
  const taken = await fetch(`${BASE}/`).then(() => true, () => false);
  if (taken) throw new Error(`port ${PORT} already answers: stop that server or pass --port`);
  const tmp = realpathSync(tmpdir());
  const prefix = 'mealmind-perf-';
  const data = mkdtempSync(join(tmp, prefix));
  mkdirSync(join(data, 'calmind'), { mode: 0o700 });
  mkdirSync(join(data, 'site'), { mode: 0o700 });
  writeFileSync(join(data, 'site-config.php'), "<?php return ['base' => 'test', 'mindsuite_auth_hold' => []];");
  const env = {
    ...process.env,
    CALMIND_DATA_DIR: join(data, 'calmind'),
    CALMIND_SITE_LIB: lib,
    CALMIND_SITE_CONFIG: join(data, 'site-config.php'),
    SUITE_CONFIG_FILE: join(data, 'site-config.php'),
    SUITE_DATA_DIR: join(data, 'site'),
    SUITE_MINDSUITE_AUTH_TEST: '1',
    SUITE_MINDSUITE_RESET_OUTBOX: join(data, 'site', 'reset-outbox.jsonl'),
  };
  delete env.PHP_CLI_SERVER_WORKERS;
  const php = spawn('php', ['-S', `127.0.0.1:${PORT}`, 'tools/perf/router.php'], { cwd: root, env, stdio: ['ignore', process.env.PERF_DEBUG ? 'inherit' : 'ignore', 'pipe'] });
  let err = '';
  php.stderr.on('data', (d) => { if (process.env.PERF_DEBUG) process.stderr.write(d); err = (err + d).slice(-2000); });
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (php.exitCode === null && php.signalCode === null) php.kill();
    // Only the exact direct child made above may be removed; a swapped-in symlink must never redirect it.
    const target = resolve(data);
    if (dirname(target) !== tmp || !basename(target).startsWith(prefix) || !existsSync(target) || realpathSync(target) !== target) {
      console.error(`refusing to remove an unexpected scratch folder: ${target}`);
      return;
    }
    rmSync(target, { recursive: true, force: true, maxRetries: 5 });
  };
  return { php, data, stop, stderr: () => err };
}
async function waitUp(srv) {
  for (let i = 0; i < 50; i++) {
    if (srv.php.exitCode !== null) break;
    try { const r = await fetch(`${BASE}/MealMind/`); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  // Ours, not a stranger: php still running, and the fixture route answers the way only the scratch world does.
  if (srv.php.exitCode !== null) throw new Error(`php exited (${srv.php.exitCode}): ${srv.stderr().trim().split('\n').pop()}`);
  const probe = await fetch(`${BASE}/__e2e/account`).catch(() => null);
  if (!probe || probe.status === 404 || probe.status >= 500) throw new Error(`server did not come up on ${PORT} (/__e2e/account ${probe?.status ?? 'unreachable'})`);
}

/* ---------- driving ---------- */
const PASSWORD = 'e2epassword';
/**
 * A fresh account through the suite's shared sign-in, the way CalMind/e2e/account.ts does it: plant it in the scratch
 * shared store (POST /__e2e/account), open the app, which sends a browser with no session to /account/, sign in on that
 * real page, and come back to the app signed in (the context keeps the suite cookie for every later page). Then seed the
 * fixture through the API with a bearer token from the API's own login, as a native client would (a browser session is
 * the suite cookie; its stored token is only a stand-in).
 */
async function signupAndSeed(ctx) {
  const user = `perf${Date.now()}`;
  const planted = await fetch(`${BASE}/__e2e/account`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user, password: PASSWORD }) });
  if (planted.status !== 200) throw new Error(`could not plant ${user}: ${planted.status} ${await planted.text()}`);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/MealMind/`);
  const account = `${BASE}/account/`;
  // Signed in: the phone tab bar, or the wide layout's sidebar (the sign-in context is 1280 wide, so wide).
  const tab = page.getByTestId('tab-shopping').or(page.getByTestId('side-shopping'));
  const card = page.getByTestId('shared-signin');
  for (let i = 0; !(page.url().startsWith(account) || (await tab.first().isVisible()) || (await card.isVisible())); i++) {
    if (i > 200) throw new Error(`neither the app nor /account/ opened (at ${page.url()})`);
    await page.waitForTimeout(100);
  }
  // Just sent there and back, the app shows its "Sign in on the account page" card instead of redirecting again.
  if (!page.url().startsWith(account) && (await card.isVisible())) {
    await card.click();
    await page.waitForURL((u) => u.href.startsWith(account), { timeout: 20000 });
  }
  if (page.url().startsWith(account)) {
    const form = page.locator('form', { has: page.getByRole('button', { name: 'Sign in', exact: true }) });
    await form.getByLabel('Username').fill(user);
    await form.getByLabel('Password').fill(PASSWORD);
    await form.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL((u) => !u.href.startsWith(account), { timeout: 20000 });
  }
  await tab.first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);
  const login = await (await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'login', username: user, password: PASSWORD }) })).json();
  if (!login.token) throw new Error(`API login for ${user} failed: ${login.error ?? JSON.stringify(login).slice(0, 200)}`);
  const tok = login.token;
  const post = async (changes) => (await (await fetch(API, { method: 'POST', headers: { Authorization: `Bearer ${tok}` }, body: JSON.stringify({ action: 'sync', space: 'chef', cursor: 0, changes }) })).json());
  let snap = (await post([])).changes;
  for (let i = 0; i < 30 && !(snap.some((r) => r.type === 'folder' && r.payload.pantry) && snap.some((r) => r.type === 'folder' && r.payload.shopping)); i++) { await page.waitForTimeout(1000); snap = (await post([])).changes; }
  if (process.env.PERF_DEBUG) console.log('snapshot:\n  ' + snap.map((r) => `${r.type}:${JSON.stringify(r.payload).slice(0, 90)}`).join('\n  '));
  const recs = fixture(snap);
  for (let i = 0; i < recs.length; i += 500) { const r = await post(recs.slice(i, i + 500)); if (!r.ok) throw new Error('seed failed ' + JSON.stringify(r).slice(0, 200)); }
  await page.close();
  return recs.length;
}

async function center(loc) { const b = await loc.boundingBox(); if (!b) throw new Error('no box'); return { x: b.x + b.width / 2, y: b.y + b.height / 2, b }; }

/** The wide layout's sidebar names the recipes tab `side-recipes`; the phone tab bar calls it `tab-notes`. */
const SIDE = { notes: 'recipes', planning: 'planning', shopping: 'shopping', pantry: 'pantry' };
/** Open the app on a tab through whichever layout the viewport gets: the phone tab bar or the wide sidebar. */
async function openPage(ctx, tab, vp) {
  const page = await ctx.newPage();
  await page.setViewportSize(vp);
  await page.goto(`${BASE}/MealMind/`);
  const side = page.getByTestId(`side-${SIDE[tab]}`);
  const nav = page.getByTestId(`tab-${tab}`).or(side).first();
  await nav.waitFor({ timeout: 30000 });
  const wide = await side.isVisible();
  await nav.click();
  await page.waitForTimeout(600);
  if (process.env.PERF_SHOT) await page.screenshot({ path: `${process.env.PERF_SHOT}-${wide ? 'wide' : 'phone'}-${tab}.png` });
  const cdp = await ctx.newCDPSession(page);
  if (THROTTLE > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
  return { page, cdp, wide };
}

/** One click on a locator, returning ms from the pointerup to the last painted frame. */
async function timedClick(page, loc) {
  const { x, y } = await center(loc);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.evaluate(() => window.__perf.settle());
  await page.evaluate(() => window.__perf.takeLong());
  await page.mouse.up();
  const lat = await page.evaluate(() => window.__perf.settle());
  const long = await page.evaluate(() => window.__perf.takeLong());
  return { lat, long };
}

/** pointer down on a grip, 20 moves of `step` px, up. Returns per-move latencies, the drop latency and long tasks. */
async function timedDrag(page, grip, step, label = 'drag', axis = 'y') {
  const { x, y } = await center(grip);
  const cdp = PROFILE ? await page.context().newCDPSession(page) : null;
  if (cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); }
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.evaluate(() => window.__perf.settle());
  await page.evaluate(() => window.__perf.takeLong());
  if (cdp) await cdp.send('Profiler.start');
  const moves = [];
  for (let i = 1; i <= 20; i++) {
    if (axis === 'x') await page.mouse.move(x + i * step, y);
    else await page.mouse.move(x, y + i * step);
    moves.push(await page.evaluate(() => window.__perf.settle()));
  }
  await page.mouse.up();
  const drop = await page.evaluate(() => window.__perf.settle());
  const long = await page.evaluate(() => window.__perf.takeLong());
  if (cdp) { const { profile } = await cdp.send('Profiler.stop'); writeFileSync(join(PROFILE, `${label}-${Date.now()}.cpuprofile`), JSON.stringify(profile)); await cdp.detach(); }
  return { moves, drop, long };
}

async function longPress(page, loc) {
  const { x, y } = await center(loc);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(600 * (THROTTLE > 1 ? 1.5 : 1));
  await page.mouse.up();
  await page.waitForTimeout(500);
}

/** The fixture's recipe titles in order (`Dish <folder>-<section>-<n>`), one per editor run. */
let editorRuns = 0;
function nextEditorTitle() {
  const perSec = Math.ceil(SIZE / 8);
  const k = editorRuns++;
  if (k >= perSec * 8) throw new Error(`editor: every fixture recipe is already imported (raise --size)`);
  const ni = k % perSec, si = Math.floor(k / perSec) % 4, fi = Math.floor(k / (perSec * 4));
  return new RegExp(`Dish ${fi}-${si}-${ni}(?!\\d)`);
}

const SCENARIOS = {
  async detail(ctx, vp, rec, skip) {
    if (vp.width < 900) return skip('detail.drag', 'no detail pane on phones');
    const { page, cdp } = await openPage(ctx, 'notes', vp);
    const byId = (id) => page.getByTestId(id);
    const grip = byId('wide-detail-grip');
    const check = async (id, width) => {
      await page.evaluate(() => window.__perf.settle());
      const actual = (await byId(id).boundingBox())?.width;
      if (actual !== width) throw new Error(`${id}: expected width ${width}, got ${actual}`);
    };
    const shots = process.env.MIND_PANE_SHOTS;
    const switchTheme = async (theme) => {
      await byId('topbar-sync').click();
      await page.getByText('Settings', { exact: true }).click();
      const choice = byId(`theme-${theme}`);
      await choice.click();
      await choice.waitFor({ state: 'hidden' });
      await byId('side-recipes').click();
    };
    try {
      for (const theme of shots ? ['midnight', 'sage'] : ['midnight']) {
        if (theme === 'sage') await switchTheme(theme);
        const shot = async (name) => {
          if (shots) await page.screenshot({ path: join(shots, `mealmind-${name}-${theme}.png`) });
        };
        await byId('recipe-row').filter({ hasText: card.title }).click();
        await grip.waitFor();
        await check('wide-detail', 380);
        rec('detail.drag', await timedDrag(page, grip, -4, 'detail.drag', 'x'));
        await check('wide-detail', 460);
        if ((await byId('detail-title').innerText()) !== card.title) throw new Error('recipe selection changed during drag');
        await shot('recipe');
        await byId('detail-cook').click();
        await byId('cook-add-open').click();
        await check('cook-add-panel', 460);
        await byId('cook-add-search').fill(otherCard.title);
        await grip.press('ArrowLeft');
        await check('cook-add-panel', 476);
        if (await byId('cook-add-search').inputValue() !== otherCard.title) throw new Error('recipe search lost during resize');
        await byId(`cook-add-${otherCard.title}`).waitFor();
        await shot('cook-add');
        await byId('cook-add-close').click();
        await byId('cook-finish-open').click();
        await check('cook-finish-panel', 476);
        await shot('cook-finish');
        await grip.press('Enter');
        await check('cook-finish-panel', 380);
        await byId('cook-finish-cancel').click();
        await byId('cook-close').click();
        await page.keyboard.press('Escape');
      }
      if (shots) await switchTheme('midnight');
    } finally { await cdp.detach(); await page.close(); }
  },
  async shopping(ctx, vp, rec, skip) { await listScenario('shopping', ctx, vp, rec, skip); },
  async pantry(ctx, vp, rec, skip) { await listScenario('pantry', ctx, vp, rec, skip); },
  async recipes(ctx, vp, rec, skip) {
    const { page, cdp, wide } = await openPage(ctx, 'planning', vp);
    // The wide recipe table ticks with its own circle per row; it has no hold-to-edit and no grips.
    const picks = page.locator(wide ? '[data-testid^="wide-pick-"]' : '[data-testid^="recipe-pick-"]');
    await picks.first().waitFor();
    const counts = page.getByTestId(wide ? 'recipe-cell-buy' : 'note-tobuy');
    await counts.first().waitFor();
    const n = 12;
    const tgt = picks.nth(n);
    await tgt.scrollIntoViewIfNeeded();
    for (let k = 0; k < 2; k++) {
      const a = await timedClick(page, picks.nth(n)); rec('recipes.check', a);
      await expectTick(picks.nth(n), true, 'recipes tick on');
      const b = await timedClick(page, picks.nth(n)); rec('recipes.uncheck', b);
      await expectTick(picks.nth(n), false, 'recipes tick off');
    }
    await page.getByTestId(wide ? 'side-recipes' : 'tab-notes').click();
    await page.getByTestId('recipes-import-photo').waitFor();
    if (await picks.count() || await counts.count()) throw new Error('Planning controls leaked into Recipes');
    if (wide) {
      skip('recipes.drag', 'wide layout has no recipe grips');
      skip('recipes.sectiondrag', 'wide layout has no section grips');
      await cdp.detach(); await page.close();
      return;
    }
    await page.getByTestId('note-row').nth(n).scrollIntoViewIfNeeded();
    await longPress(page, page.getByTestId('note-row').nth(n));
    const grips = page.getByTestId('note-grip');
    await grips.nth(n).scrollIntoViewIfNeeded();
    const before = await page.getByTestId('note-row').allInnerTexts();
    const g = await timedDrag(page, grips.nth(n), 14, 'recipes.drag');
    rec('recipes.drag', { moves: g.moves, drop: g.drop, long: g.long });
    await page.waitForTimeout(300);
    const after = await page.getByTestId('note-row').allInnerTexts();
    if (after.join('|') === before.join('|')) throw new Error('recipes: drag did not move the recipe');
    const sg = page.locator('[data-testid^="nsec-grip-"]').first();
    await sg.scrollIntoViewIfNeeded();
    const sd = await timedDrag(page, sg, 14, 'recipes.sectiondrag');
    rec('recipes.sectiondrag', { moves: sd.moves, drop: sd.drop, long: sd.long });
    await cdp.detach(); await page.close();
  },
  async editor(ctx, vp, rec) {
    const { page, cdp, wide } = await openPage(ctx, 'notes', vp);
    // Each run imports a recipe that has not been imported yet: an imported one has no Import button any more.
    const title = nextEditorTitle();
    if (wide) {
      // The wide layout opens the same editor from the recipe's detail pane: More, then Edit recipe.
      await page.getByTestId('recipe-row').filter({ hasText: title }).first().click();
      await page.getByTestId('detail-more').click();
      await page.getByTestId('detail-edit').click();
    } else {
      // A phone recipe opens reading; More, then Edit, opens the editor.
      await page.getByTestId('note-row').filter({ hasText: title }).first().click();
      await page.getByTestId('note-more').click();
      await page.getByTestId('note-edit').click();
    }
    await page.waitForTimeout(800);
    if (process.env.PERF_SHOT) await page.screenshot({ path: `${process.env.PERF_SHOT}-editor.png` });
    await page.getByTestId('recipe-import').click();
    await page.getByTestId('ing-grip').first().waitFor({ timeout: 10000 });
    const ing = page.getByTestId('ing-grip');
    await ing.nth(3).scrollIntoViewIfNeeded();
    const a = await timedDrag(page, ing.nth(3), 12);
    rec('editor.ingdrag', { moves: a.moves, drop: a.drop, long: a.long });
    const st = page.getByTestId('step-grip');
    await st.nth(3).scrollIntoViewIfNeeded();
    const b = await timedDrag(page, st.nth(3), 12);
    rec('editor.stepdrag', { moves: b.moves, drop: b.drop, long: b.long });
    await cdp.detach(); await page.close();
  },
};

async function listScenario(kind, ctx, vp, rec, skip) {
  const { page, cdp, wide } = await openPage(ctx, kind, vp);
  const n = 12;
  // The select circles show only in select mode: the wide list's Select button, or on the phone holding a row (edit
  // mode, which also shows the grips the drag below needs).
  if (wide) await page.getByTestId(`${kind}-select`).click();
  else {
    const row = page.getByTestId(`${kind}-row`).nth(n);
    await row.waitFor();
    await row.scrollIntoViewIfNeeded();
    await longPress(page, row);
  }
  const picks = page.getByTestId(`${kind}-pick`);
  await picks.first().waitFor();
  await picks.nth(n).scrollIntoViewIfNeeded();
  if (!wide) {
    // The list eats the first tap after a hold (its `justHeld` flag waits for a press the hold never delivers), so
    // spend that tap untimed and put the circle back off before measuring.
    await picks.nth(n).click();
    await page.waitForTimeout(300);
    if ((await picks.nth(n).innerText()).includes('✓')) { await picks.nth(n).click(); await expectTick(picks.nth(n), false, `${kind} reset`); }
  }
  for (let k = 0; k < 2; k++) {
    rec(`${kind}.check`, await timedClick(page, picks.nth(n)));
    await expectTick(picks.nth(n), true, `${kind} tick on`);
    rec(`${kind}.uncheck`, await timedClick(page, picks.nth(n)));
    await expectTick(picks.nth(n), false, `${kind} tick off`);
  }
  if (wide) {
    skip(`${kind}.drag`, 'wide layout has no list grips');
    await cdp.detach(); await page.close();
    return;
  }
  const grips = page.getByTestId(`${kind}-grip`);
  await grips.nth(n).scrollIntoViewIfNeeded();
  const before = await page.getByTestId(`${kind}-row`).allInnerTexts();
  const g = await timedDrag(page, grips.nth(n), 12, `${kind}.drag`);
  rec(`${kind}.drag`, { moves: g.moves, drop: g.drop, long: g.long });
  // Behaviour check: the drop really reordered the list (the lists sort by aisle, so only within an aisle).
  await page.waitForTimeout(300);
  const after = await page.getByTestId(`${kind}-row`).allInnerTexts();
  if (after.join('|') === before.join('|')) throw new Error(`${kind}: drag did not reorder the list`);
  if ([...after].sort().join('|') !== [...before].sort().join('|')) throw new Error(`${kind}: drag changed the set of rows`);
  await cdp.detach(); await page.close();
}

/** The select circle shows a ✓ glyph when picked (RN-web emits no aria-checked for it). */
async function expectTick(loc, want, what) {
  for (let i = 0; i < 20; i++) { if ((await loc.innerText()).includes('✓') === want) return; await loc.page().waitForTimeout(50); }
  throw new Error(`${what}: tick never became ${want ? 'visible' : 'hidden'}`);
}

let srv = null;
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { srv?.stop(); process.exit(130); });

(async () => {
  if (!existsSync(join(root, 'app/dist/index.html'))) throw new Error('app/dist missing: export the web build first');
  const viewports = { desktop: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } };
  const names = Object.keys(SCENARIOS).filter((n) => !ONLY.length || ONLY.includes(n));
  const unknown = ONLY.filter((n) => !SCENARIOS[n]);
  if (unknown.length) throw new Error(`unknown scenario(s): ${unknown.join(', ')} (have ${Object.keys(SCENARIOS).join(', ')})`);
  srv = await startServer();
  const results = {};
  const skipped = {}; // viewport -> key -> why the layout cannot measure it
  const failures = []; // { viewport, scenario, run, message }
  try {
    await waitUp(srv);
    const browser = await chromium.launch(process.env.PERF_CHROMIUM ? { executablePath: process.env.PERF_CHROMIUM } : {});
    // A fixed viewport for the sign-in page; each scenario sets its own.
    const ctx = await browser.newContext({ viewport: viewports.desktop });
    await ctx.addInitScript(INIT);
    const total = await signupAndSeed(ctx);
    console.log(`fixture: ${total} records seeded, throttle ${THROTTLE}x, ${RUNS} runs, port ${PORT}`);
    for (const [vname, vp] of Object.entries(viewports)) {
      for (let run = 0; run < RUNS; run++) {
        for (const name of names) {
          const rec = (key, m) => {
            const r = ((results[vname] ??= {})[key] ??= { lat: [], moves: [], drops: [], longCount: [], longMs: [] });
            if (m.lat !== undefined) r.lat.push(m.lat);
            if (m.moves) { r.moves.push(...m.moves); r.drops.push(m.drop); }
            r.longCount.push(m.long.length); r.longMs.push(m.long.reduce((a, b) => a + b, 0));
          };
          const skip = (key, why) => { (skipped[vname] ??= {})[key] = why; };
          try {
            // PERF_FORCE_FAIL=<scenario> makes that scenario throw, to prove the exit status.
            if (process.env.PERF_FORCE_FAIL === name) throw new Error('forced failure (PERF_FORCE_FAIL)');
            await SCENARIOS[name](ctx, vp, rec, skip);
          } catch (e) {
            const message = String(e.message).split('\n')[0];
            failures.push({ viewport: vname, scenario: name, run, message });
            console.error(`  ! ${vname} ${name} run ${run}: ${message}`);
          }
        }
      }
    }
    await browser.close();
  } finally { srv.stop(); }

  const f = (x) => (Number.isFinite(x) ? x.toFixed(1) : 'n/a');
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const out = {};
  console.log('\nscenario                 viewport  n     median   p95    | drop med  p95 | longtasks/op  longms/op');
  for (const v of Object.keys(viewports)) {
    for (const [k, r] of Object.entries(results[v] ?? {})) {
      const main = r.lat.length ? r.lat : r.moves;
      const row = { n: main.length, median: median(main), p95: p95(main), dropMedian: median(r.drops), dropP95: p95(r.drops), longPerOp: sum(r.longCount) / r.longCount.length, longMsPerOp: sum(r.longMs) / r.longMs.length };
      (out[v] ??= {})[k] = row;
      console.log(`${k.padEnd(24)} ${v.padEnd(8)} ${String(row.n).padEnd(5)} ${f(row.median).padStart(7)} ${f(row.p95).padStart(7)}  | ${f(row.dropMedian).padStart(7)} ${f(row.dropP95).padStart(7)} | ${f(row.longPerOp).padStart(6)}  ${f(row.longMsPerOp).padStart(8)}`);
    }
    for (const [k, why] of Object.entries(skipped[v] ?? {})) {
      if (results[v]?.[k]) continue;
      (out[v] ??= {})[k] = { skipped: why };
      console.log(`${k.padEnd(24)} ${v.padEnd(8)} not in this layout (${why})`);
    }
    for (const name of names) {
      const failed = failures.filter((x) => x.viewport === v && x.scenario === name);
      if (!failed.length) continue;
      (out[v] ??= {})[`${name} FAILED`] = { failedRuns: failed.length, of: RUNS, message: failed[0].message };
      console.log(`${name.padEnd(24)} ${v.padEnd(8)} FAILED in ${failed.length}/${RUNS} runs: ${failed[0].message}`);
    }
  }
  if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ results: out, failures }, null, 2));
  if (failures.length) {
    console.error(`\n${failures.length} scenario run(s) failed`);
    process.exitCode = 1;
  }
})().catch((e) => { console.error(e); srv?.stop(); process.exit(1); });
