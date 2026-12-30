#!/usr/bin/env node
/**
 * No rounded corner in MealMind may look pixelated, at any display scale or window size.
 *
 *   npm run export:web
 *   node tools/round-check.mjs [--quick] [--only <project,...>] [--jobs <scales at once>] [--out <dir for crops of what failed>]
 *                              [--shots <dir for a picture of every stop>] [--playwright <dir that has Playwright>]
 *
 * The owner kept finding stair-stepped pills on Windows at 125% (2026-12-22): an outline one device pixel wide is solid
 * on its straight edges and broken on its curves. Outlines take their width from app/src/ring.ts, and this walks the
 * exported app (app/dist, as `npm run export:web` leaves it) in a dark and a light theme and measures every rounded box
 * on screen in screenshots taken at true device pixels, with AgentSuite's round-check (rounded.md there has the rule).
 * A new kind of control or state gets a stop in the walk in the same change.
 *
 * Once per display scale and window size, the list CalMind's playwright.round.config.ts runs. "os" is how Windows,
 * Linux and macOS scale a display and how a browser zooms: layout is in device pixels, and Chromium takes that scale
 * at launch. "device" is how phones and tablets scale. 1280 and 1000 wide draw the wide layout, 420 the phone layout.
 * --quick keeps the three that catch a thin outline; a release runs them all.
 *
 * The server is the bench's (tools/perf/router.php: this export under /MealMind, CalMind's API and its fixture route
 * for planting an account) on a scratch data folder; nothing reaches a real server. An export served from a loopback
 * address aims at the dev API's port (config.ts), so the browser's requests for it are answered from this server
 * instead, and the page signs in through the app's own form, as a phone does.
 *
 * AGENTSUITE_DIR names the AgentSuite checkout (default ~/GIT/AgentSuite), MEALMIND_ROUND_PORT the port (default 8800),
 * CALMIND_REPO the CalMind checkout (default the sibling ../CalMind).
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { yieldToQuiet } from '../../tools/quiet-time.cjs';

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = dirname(HERE);
const args = process.argv.slice(2), arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const PORT = Number(process.env.MEALMIND_ROUND_PORT || 8800), BASE = `http://127.0.0.1:${PORT}`;
export const APP = `${BASE}/MealMind/`, API = `${BASE}/calmind/api/index.php`, DEV_API = 'http://127.0.0.1:8788/**';
const CALMIND = process.env.CALMIND_REPO || resolve(ROOT, '../CalMind');
const TOOL = join(process.env.AGENTSUITE_DIR || join(homedir(), 'GIT/AgentSuite'), 'tools/round-check/web.mjs');
const OUT = arg('--out') || '', SHOTS = arg('--shots') || '';
const JOBS = Math.max(1, Math.floor(Number(arg('--jobs')) || 1)); // scales walked at once, each in its own browser and account
const PASSWORD = 'roundcheck-password';
const LIMIT_MIN = 15; // a scale takes two to four; a browser that hangs must fail the check, not hold a release for ever
const THEMES = ['midnight', 'sage']; // a dark one and the light one (theme.ts)

const os = (scale, width, height) => ({ name: `os-${scale}x-${width}`, mode: 'os', scale, width, height });
const device = (scale, width, height) => ({ name: `device-${scale}x-${width}`, mode: 'device', scale, width, height });
const ALL = [
  ...[1, 1.1, 1.25, 1.5, 1.75, 2, 2.5].map((s) => os(s, 1280, 820)),
  ...[1, 1.25, 1.5].map((s) => os(s, 1000, 760)),
  ...[1.5, 2, 3].map((s) => device(s, 420, 900)),
  device(1.25, 1280, 820),
];
const QUICK = [os(1.25, 1280, 820), os(1, 1000, 760), device(1.5, 420, 900)];

/** A folder Playwright can be loaded from: the one named, else this app, the suite root or an app beside it that has it. */
export function loadPlaywright() {
  const named = arg('--playwright') || process.env.ROUND_CHECK_PLAYWRIGHT;
  const tries = named ? [named] : [ROOT, dirname(ROOT), ...['CalMind', 'PlanMind', 'TaskMind', 'AcctMind'].map((d) => join(dirname(ROOT), d))];
  for (const dir of tries) for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
    try { return createRequire(join(resolve(dir), 'x.js'))(name); } catch { /* the next one */ }
  }
  throw new Error(`Playwright was not found in ${tries.join(', ')}. Pass --playwright <a folder that has it installed>.`);
}

/* ---------- the scratch server ---------- */

/**
 * A path as the site library takes it, as CalMind/e2e/serve.cjs gives it: POSIX absolute. On Windows that is no drive
 * letter and forward slashes, which PHP resolves against the drive of its working directory. Unchanged elsewhere.
 */
function phpRooted(p) {
  const drive = process.platform === 'win32' ? /^([A-Za-z]):[\\/]/.exec(p) : null;
  if (!drive) return p;
  if (!ROOT.toUpperCase().startsWith(drive[1].toUpperCase() + ':')) throw new Error(`PHP reads ${p} from the drive of ${ROOT}: put TEMP on that drive`);
  return p.slice(2).replaceAll('\\', '/');
}

/**
 * One scratch world, as tools/perf/bench.mjs and CalMind/e2e/serve.cjs build it: CalMind's data, the site's data and a
 * scratch site config on the `test` instance with the fixture switch on. The folder is a direct child of the real OS
 * temp dir, and only that exact folder is ever removed.
 */
export async function startServer() {
  if (!existsSync(join(ROOT, 'app/dist/index.html'))) throw new Error('There is no app/dist: run `npm run export:web` first.');
  const { siteLib } = createRequire(import.meta.url)(join(CALMIND, 'e2e/serve.cjs'));
  if (await fetch(`${BASE}/`).then(() => true, () => false)) throw new Error(`Port ${PORT} already answers (an earlier run?). Set MEALMIND_ROUND_PORT to a free one.`);
  const tmp = realpathSync(tmpdir()), prefix = 'mealmind-round-';
  const data = mkdtempSync(join(tmp, prefix));
  mkdirSync(join(data, 'calmind'), { mode: 0o700 });
  mkdirSync(join(data, 'site'), { mode: 0o700 });
  writeFileSync(join(data, 'site-config.php'), "<?php return ['base' => 'test', 'mindsuite_auth_hold' => []];");
  const env = {
    ...process.env,
    CALMIND_REPO: CALMIND,
    CALMIND_DATA_DIR: join(data, 'calmind'),
    CALMIND_SITE_LIB: phpRooted(siteLib()),
    CALMIND_SITE_CONFIG: join(data, 'site-config.php'),
    SUITE_CONFIG_FILE: join(data, 'site-config.php'),
    SUITE_DATA_DIR: phpRooted(join(data, 'site')),
    SUITE_MINDSUITE_AUTH_TEST: '1',
    SUITE_MINDSUITE_RESET_OUTBOX: join(data, 'site', 'reset-outbox.jsonl'),
  };
  delete env.PHP_CLI_SERVER_WORKERS;
  const php = spawn('php', ['-S', `127.0.0.1:${PORT}`, 'tools/perf/router.php'], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  php.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (php.exitCode === null && php.signalCode === null) php.kill();
    const target = resolve(data);
    if (dirname(target) !== tmp || !basename(target).startsWith(prefix) || !existsSync(target) || realpathSync(target) !== target) {
      console.error(`refusing to remove an unexpected scratch folder: ${target}`);
      return;
    }
    rmSync(target, { recursive: true, force: true, maxRetries: 5 });
  };
  for (let i = 0; i < 75 && php.exitCode === null; i++) {
    if (await fetch(APP).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  // Ours, not a stranger's: php still running, and the fixture route answers the way only the scratch world does.
  const probe = php.exitCode === null ? await fetch(`${BASE}/__e2e/account`).catch(() => null) : null;
  if (!probe || probe.status === 404 || probe.status >= 500) {
    stop();
    throw new Error(`The scratch server did not come up on ${PORT}: ${err.trim().split('\n').pop() || 'is php installed?'}`);
  }
  return stop;
}

/* ---------- an account with something in every list ---------- */

let made = 0;
const rid = (p) => `${p}rc${String(++made).padStart(8, '0')}`;

/** A recipe card from the photo reader's fixtures: a title, ingredients, numbered directions. */
function card(file) {
  const [title, ...lines] = readFileSync(join(ROOT, 'app/test/fixtures/ocr', file), 'utf8').trim().split(/\r?\n/).filter((l) => l !== 'Ingredients' && l !== 'Method');
  const start = lines.findIndex((l) => /^1\./.test(l));
  return { title, recipe: true, body: ['**Ingredients**', ...lines.slice(0, start).map((l) => `- ${l}`), '', '**Directions**', ...lines.slice(start)].join('\n') };
}

/** Recipes in two folders (one with a long name), shopping rows (one ticked) and pantry rows, into the lists the app seeded. */
function fixture(snapshot) {
  const now = Date.now(), recs = [];
  const rows = {
    shopping: ['2 cups flour', 'milk', '3 eggs', 'butter, softened', '1 lb chicken thighs', 'a very long line for the list that has to wrap on a phone: yellow onions, the small ones'],
    pantry: ['olive oil', 'garlic', 'basmati rice', 'black pepper', 'canned tomatoes'],
  };
  for (const kind of ['shopping', 'pantry']) {
    const f = snapshot.find((r) => r.type === 'folder' && r.payload[kind]);
    let sec = snapshot.find((r) => r.type === 'section' && r.payload.folderId === f.id);
    if (!sec) { sec = { id: rid('ls'), type: 'section', updated: now, payload: { name: kind, folderId: f.id, ord: 'V' } }; recs.push(sec); }
    rows[kind].forEach((text, i) => recs.push({ id: rid('lr'), type: 'reminder', updated: now, payload: {
      text, due: null, time: null, done: kind === 'shopping' && i === 1, repeat: null, folderId: f.id, sectionId: sec.id, indent: 0, ord: `a${i}` } }));
  }
  const cards = [card('recipe-hand-marker.txt'), card('recipe-hand-noteworthy.txt')];
  const plain = { title: 'Weeknight soup with a name long enough to be cut short in a narrow column', body: 'Ingredients\n- 1 cup basmati rice\n- 2 carrots\n- 1 yellow onion\nInstructions\n1. Simmer everything for 20 minutes.\n2. Season and serve.' };
  [['Baking', '#7dc2ed', ['Breads', 'Cakes']], ['Dinners for the middle of the week', '#f0b429', ['Soups']]].forEach(([name, color, sections], fi) => {
    const folder = { id: rid('nf'), type: 'folder', updated: now, payload: { name, color, ord: `a${fi}`, app: 'notes' } };
    recs.push(folder);
    sections.forEach((sname, si) => {
      const sec = { id: rid('ns'), type: 'section', updated: now, payload: { name: sname, folderId: folder.id, ord: `a${si}` } };
      recs.push(sec);
      const notes = fi === 0 ? (si === 0 ? [cards[0]] : [cards[1]]) : [plain];
      notes.forEach((n, ni) => recs.push({ id: rid('nn'), type: 'note', updated: now, payload: { ...n, date: null, folderId: folder.id, sectionId: sec.id, ord: `a${ni}` } }));
    });
  });
  return recs;
}

/** Answer the page's calls to the dev API's port from this server. */
export async function routeApi(context) {
  await context.route(DEV_API, async (route) => {
    const headers = { ...route.request().headers() };
    delete headers['sec-fetch-site'];
    const response = await route.fetch({ url: API, headers });
    await route.fulfill({ response, headers: { ...response.headers(), 'access-control-allow-origin': BASE } });
  });
}

export const signedIn = (page) => page.getByTestId('tab-shopping').or(page.getByTestId('side-shopping')).first();

/** Plant an account, look at the sign-in card, sign in through it, and fill the account's lists through the API. */
export async function signup(page, check) {
  const user = `rc${Date.now() % 1e9}${made++}`;
  const planted = await fetch(`${BASE}/__e2e/account`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user, password: PASSWORD }) });
  if (planted.status !== 200) throw new Error(`could not plant ${user}: ${planted.status} ${await planted.text()}`);
  await page.goto(APP);
  await page.getByPlaceholder('Username').fill(user);
  await page.getByPlaceholder('Password', { exact: true }).fill(PASSWORD);
  await check('sign in');
  await page.keyboard.press('Enter');
  await signedIn(page).waitFor({ timeout: 30_000 });
  const login = await (await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'login', username: user, password: PASSWORD }) })).json();
  if (!login.token) throw new Error(`API login for ${user} failed: ${login.error ?? JSON.stringify(login).slice(0, 200)}`);
  const post = async (changes) => (await fetch(API, { method: 'POST', headers: { Authorization: `Bearer ${login.token}` }, body: JSON.stringify({ action: 'sync', space: 'chef', cursor: 0, changes }) })).json();
  // The app seeds exactly one shopping and one pantry list on its first load; wait for its push.
  let snap = (await post([])).changes ?? [];
  for (let i = 0; i < 30 && !['pantry', 'shopping'].every((k) => snap.some((r) => r.type === 'folder' && r.payload[k])); i++) { await page.waitForTimeout(1000); snap = (await post([])).changes ?? []; }
  const seeded = await post(fixture(snap));
  if (!seeded.ok) throw new Error(`seeding failed: ${JSON.stringify(seeded).slice(0, 200)}`);
  return { user, post };
}

/* ---------- the walk ---------- */

const ROWS = `[...document.querySelectorAll('body *')].filter((el) => {
  if (el.scrollWidth <= el.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(el).overflowX)) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.bottom > 0 && r.top < innerHeight && getComputedStyle(el).visibility === 'visible';
})`;
/** The test ids of what the edge of a sideways-scrolling row cuts through, as it is scrolled now. */
const cutByRowEdge = (page) => page.evaluate(`(() => {
  const ids = new Set();
  for (const row of ${ROWS}) {
    const edge = row.getBoundingClientRect();
    for (const el of row.querySelectorAll('[data-testid]')) {
      const r = el.getBoundingClientRect();
      if (r.width && r.right > edge.left && r.left < edge.right && (r.left < edge.left - 0.5 || r.right > edge.right + 0.5)) ids.add(el.getAttribute('data-testid'));
    }
  }
  return [...ids];
})()`);
/** Scroll every sideways-scrolling row on by most of its width. False once none has further to go. */
const scrollRows = (page) => page.evaluate(`(() => {
  let moved = false;
  for (const row of ${ROWS}) {
    const before = row.scrollLeft;
    row.scrollLeft = before + Math.max(40, Math.floor(row.clientWidth * 0.6));
    if (row.scrollLeft > before + 0.5) moved = true;
  }
  return moved;
})()`);

export async function useTheme(page, theme) {
  await page.goto(APP);
  await signedIn(page).waitFor({ timeout: 30_000 });
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  await page.getByTestId(`theme-${theme}`).click();
  await page.waitForTimeout(300);
}

/** The wide layout: sidebar, tables, the detail pane beside them. */
export async function walkWide(page, stop) {
  const tid = (id) => page.getByTestId(id);
  const recipes = async () => { await tid('side-recipes').click(); await tid('recipe-row').first().waitFor(); };
  const open = async (name = 'Banana Bread') => { await recipes(); await tid('recipe-row').filter({ hasText: name }).first().click(); await tid('recipe-detail').waitFor(); };
  const edit = async (name) => { await open(name); await tid('detail-more').click(); await tid('detail-edit').click(); await tid('recipe-import').waitFor(); };
  const form = async () => { await edit(); await tid('recipe-import').click(); await tid('ing-row').first().waitFor(); };
  const pick = async () => { await tid('side-planning').click(); await tid('wide-pick-Banana Bread').click(); await tid('tray-shop').waitFor(); };
  const shopping = async () => { await tid('side-shopping').click(); await tid('wide-shopping').waitFor(); };
  const pantry = async () => { await tid('side-pantry').click(); await tid('wide-pantry').waitFor(); };

  // Recipes: the search field, the table, a recipe beside it and what opens from it.
  await stop('recipes', recipes);
  await stop('recipes, one open', open);
  await stop('recipes, its menu', async () => { await open(); await tid('detail-more').click(); await tid('detail-more-menu').waitFor(); });
  await stop('recipes, being edited', edit);
  await stop('recipes, the recipe form', form);
  await stop('recipes, a note that is no recipe yet', async () => { await edit('Weeknight soup'); await tid('recipe-import').click(); await tid('recipe-make').waitFor(); });
  await stop('recipes, an ingredient being edited', async () => { await form(); await tid('ing-row').first().click(); await tid('ing-edit').waitFor(); });
  await stop('recipes, a link being imported', async () => { await form(); await tid('recipe-link').click(); await tid('recipe-url').fill('https://example.com/recipe'); });
  await stop('recipes, text being pasted', async () => { await form(); await tid('recipe-paste').click(); await tid('recipe-paste-text').fill('Toast\n1 slice bread'); });
  await stop('recipes, being cooked', async () => { await open(); await tid('detail-cook').click(); await tid('cook').waitFor(); });
  await stop('recipes, from a photo', async () => { await recipes(); await tid('recipes-import-photo').click(); await tid('recipe-import-sheet').waitFor(); });
  await stop('recipes, searched', async () => { await recipes(); await tid('wide-search-field').fill('bread'); });
  await stop('recipes, the folder list', async () => { await recipes(); await tid('pick-notes').click(); await tid('wide-folder-manage').waitFor(); });
  await stop('recipes, folders being managed', async () => { await recipes(); await tid('pick-notes').click(); await tid('wide-folder-manage').click(); });

  // Meal planning: recipes picked, the review of what to buy, the picked recipes beside it.
  await stop('planning', async () => { await tid('side-planning').click(); await tid('wide-planning').waitFor(); });
  await stop('planning, recipes picked', pick);
  await stop('planning, the shopping review', async () => { await pick(); await tid('tray-shop').click(); await tid('wide-review').waitFor(); });

  // The lists.
  await stop('shopping', shopping);
  await stop('shopping, a line typed', async () => { await shopping(); await tid('shopping-add').fill('2 lemons'); });
  await stop('shopping, rows picked', async () => { await shopping(); await tid('shopping-select').click(); await tid('shopping-pick').first().click(); await tid('shopping-pick').nth(2).click(); });
  await stop('shopping, a row open', async () => { await shopping(); await tid('shopping-row').first().click(); await tid('shopping-row-name').click(); });
  await stop('pantry', pantry);
  await stop('pantry, a line typed', async () => { await pantry(); await tid('pantry-add').fill('sea salt'); });
  await stop('pantry, being searched', async () => { await pantry(); await tid('pantry-find').fill('oil'); });
  await stop('pantry, rows picked', async () => { await pantry(); await tid('pantry-select').click(); await tid('pantry-pick').first().click(); });
  await stop('pantry, an item open', async () => { await pantry(); await tid('pantry-row').first().click(); await tid('pantry-item').waitFor(); });

  await common(page, stop);
}

/** The phone layout: four tabs, sheets over them. */
export async function walkPhone(page, stop) {
  const tid = (id) => page.getByTestId(id);
  const recipes = async () => { await tid('tab-notes').click(); await tid('note-row').first().waitFor(); };
  const open = async (name = 'Banana Bread') => { await recipes(); await tid('note-row').filter({ hasText: name }).first().click(); await tid('note-title-read').waitFor(); };
  const edit = async (name) => { await open(name); await tid('note-more').click(); await tid('note-edit').click(); await tid('recipe-import').waitFor(); };
  const form = async () => { await edit(); await tid('recipe-import').click(); await tid('ing-row').first().waitFor(); };
  const pick = async () => { await tid('tab-planning').click(); await tid('recipe-pick-Banana Bread').click(); await tid('recipes-to-shopping').waitFor(); };
  const shopping = async () => { await tid('tab-shopping').click(); await tid('shopping-row').first().waitFor(); };
  const pantry = async () => { await tid('tab-pantry').click(); await tid('pantry-row').first().waitFor(); };

  // Recipes: folders and sections with their pills, a recipe and what opens from it.
  await stop('recipes', recipes);
  await stop('recipes, one open', open);
  await stop('recipes, its menu', async () => { await open(); await tid('note-more').click(); await tid('note-more-menu').waitFor(); });
  await stop('recipes, being edited', edit);
  await stop('recipes, the recipe form', form);
  await stop('recipes, a note that is no recipe yet', async () => { await edit('Weeknight soup'); await tid('recipe-import').click(); await tid('recipe-make').waitFor(); });
  await stop('recipes, an ingredient being edited', async () => { await form(); await tid('ing-row').first().click(); await tid('ing-edit').waitFor(); });
  await stop('recipes, a link being imported', async () => { await form(); await tid('recipe-link').click(); await tid('recipe-url').fill('https://example.com/recipe'); });
  await stop('recipes, text being pasted', async () => { await form(); await tid('recipe-paste').click(); await tid('recipe-paste-text').fill('Toast\n1 slice bread'); });
  await stop('recipes, being cooked', async () => { await open(); await tid('note-cook').click(); await tid('cook').waitFor(); });
  await stop('recipes, from a photo', async () => { await recipes(); await tid('recipes-import-photo').click(); await tid('recipe-import-sheet').waitFor(); });
  await stop('recipes, the folder list', async () => { await recipes(); await tid('pick-notes').click(); });

  await stop('planning', async () => { await tid('tab-planning').click(); await tid('recipe-pick-Banana Bread').waitFor(); });
  await stop('planning, recipes picked', pick);
  await stop('planning, the shopping review', async () => { await pick(); await tid('recipes-to-shopping').click(); await tid('review').waitFor(); });

  await stop('shopping', shopping);
  await stop('shopping, a line typed', async () => { await shopping(); await tid('shopping-add').fill('2 lemons'); });
  await stop('shopping, rows picked', async () => { await shopping(); await tid('shopping-all').click(); await tid('shopping-pick').first().waitFor(); });
  await stop('pantry', pantry);
  await stop('pantry, a line typed', async () => { await pantry(); await tid('pantry-add').fill('sea salt'); });
  await stop('pantry, rows picked', async () => { await pantry(); await tid('pantry-all').click(); await tid('pantry-pick').first().waitFor(); });
  await stop('pantry, an item open', async () => { await pantry(); await tid('pantry-row').first().click(); await tid('pantry-item').waitFor(); });

  await common(page, stop);
}

/** What both layouts reach the same way: the account menu and the screens behind it. */
async function common(page, stop) {
  const tid = (id) => page.getByTestId(id);
  const settings = async () => { await tid('topbar-sync').click(); await page.getByText('Settings', { exact: true }).click(); await tid('theme-midnight').waitFor(); };
  await stop('the account menu', async () => { await tid('topbar-sync').click(); await page.getByText('Settings', { exact: true }).waitFor(); });
  // The keyboard's ring: on the menu's first, second and last rows, and on the first controls of the page.
  // The Account row joins the menu once the app is online, above the others: wait for it, or Home lands on what is second a moment later.
  for (const key of ['Home', 'Tab', 'End']) await stop(`the account menu, a row reached with ${key}`, async () => { await tid('topbar-sync').click(); await page.getByText('Account', { exact: true }).waitFor(); await page.keyboard.press(key); });
  for (const tabs of [1, 2, 3, 4]) await stop(`the page, ${tabs} along by keyboard`, async () => { for (let i = 0; i < tabs; i++) await page.keyboard.press('Tab'); });
  await stop('settings', settings);
  await stop('settings, a field focused', async () => { await settings(); await page.getByPlaceholder('Current password').focus(); });
  await stop('settings, software licenses', async () => { await settings(); await page.getByText('Software licenses', { exact: true }).click(); });
  // What is kept on this device, planted for these stops: an edit a partner's list did not take, and a damaged copy.
  const kept = async () => { await plantKept(page); await page.goto(APP); await signedIn(page).waitFor({ timeout: 30_000 }); await settings(); await tid('open-kept-here').click(); await tid('kept-copy').waitFor(); };
  await stop('kept on this device', kept);
  await stop('kept on this device, a delete pressed once', async () => { await kept(); await tid('kept-delete').first().click(); });
  await stop('kept on this device, the damaged copy', async () => { await kept(); await tid('kept-all').first().click(); await tid('kept-copy').scrollIntoViewIfNeeded(); });
  await stop('settings, with the line about it', async () => { await kept(); await tid('kept-done').click(); });
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/#plantkept/.test(k) || k.endsWith('.damaged.1798400000000')) localStorage.removeItem(k); });
}

/** The words of CalMind's e2e/plantkept.ts, under MealMind's keys. */
const plantKept = (page) => page.evaluate(() => {
  const own = Object.keys(localStorage).map((k) => /^mealmind\.snapshot\.([^.~]+)@(.+)$/.exec(k)).find((m) => m && !m[2].includes('.damaged.'));
  const long = 'A line somebody wrote for both of them, about the stock, the lentils and who brings what on the day itself. ';
  const note = (id, title, body) => ({ id, type: 'note', updated: 1, payload: { title, body, date: null, folderId: 'pf', sectionId: 'ps', ord: 'a' } });
  localStorage.setItem(`mealmind.kept.${own[1]}@${own[2]}#plantkeptone`, JSON.stringify({ v: 1, id: 'plantkeptone', partner: 'sam', at: 1_798_500_000_000,
    rec: note('pn1', 'Soups and stews we keep meaning to finish writing down together before the holidays', `${long.repeat(3)}\n`.repeat(12)), list: 'Recipes, Everything for the long table' }));
  localStorage.setItem(`mealmind.snapshot.${own[1]}@${own[2]}.damaged.1798400000000`,
    `{"cursor":4,"dirty":["pd1","lost1"],"recs":[${JSON.stringify(note('pd1', 'A recipe not sent when the lists were damaged', long.repeat(8)))},{"id":"lost1","type":"no`);
});

/* ---------- one project ---------- */

async function runProject(chromium, project, checkPage) {
  const { mode, scale, width, height } = project;
  const browser = await chromium.launch(mode === 'os' ? { args: [`--force-device-scale-factor=${scale}`, `--window-size=${width},${height}`] } : {});
  const failures = [], seen = new Set(), broke = [];
  let corners = 0;
  try {
    // No service worker (deploy.sh checks an export that registers one): it would answer in place of routeApi, or with an older page.
    const context = await browser.newContext({ serviceWorkers: 'block', ...(mode === 'os' ? { viewport: null } : { viewport: { width, height }, deviceScaleFactor: scale }) });
    context.setDefaultTimeout(10_000);
    await routeApi(context);
    const page = await context.newPage();
    const measure = async (label, ignore) => {
      const r = await checkPage(page, { label: `${project.name} ${label}`, ignore, seen: new Set(), outDir: OUT ? join(OUT, project.name) : null });
      corners += r.counts.corners;
      for (const f of r.failures) {
        const key = f.name + f.problems.join();
        if (!seen.has(key)) { seen.add(key); failures.push(f); }
      }
    };
    let shot = 0;
    const check = async (label) => {
      await yieldToQuiet('round check');
      await page.waitForTimeout(350); // fades and slides have ended
      if (SHOTS) { mkdirSync(join(SHOTS, project.name), { recursive: true }); await page.screenshot({ path: join(SHOTS, project.name, `${String(++shot).padStart(2, '0')}-${label.replace(/[^\w.-]+/g, '_')}.png`) }); }
      // A pill cut off by the edge of a row that scrolls sideways has no whole corner to read. It is left out of that
      // look only, and the row is then scrolled along so that every pill in it is measured whole.
      for (let step = 0; step < 8; step++) {
        await measure(step ? `${label}, rows scrolled ${step}` : label, (await cutByRowEdge(page)).map((id) => ({ match: `#${id} `, reason: 'cut off by the edge of its row at this scroll position' })));
        if (!(await scrollRows(page))) break;
        await page.waitForTimeout(150);
      }
    };
    await signup(page, (label) => check(`midnight ${label}`));
    const wide = (await page.evaluate(() => window.innerWidth)) >= 900;
    for (const theme of THEMES) {
      try { if (theme !== THEMES[0]) await useTheme(page, theme); } catch (e) { broke.push(`${theme}: ${String(e).split('\n')[0]}`); continue; }
      // Each stop starts from the app as it opens, so one that breaks is reported and the rest still run.
      const stop = async (label, open) => {
        try {
          await page.goto(APP);
          await signedIn(page).waitFor({ timeout: 30_000 });
          if (open) await open();
          await check(`${theme} ${label}`);
        } catch (e) { broke.push(`${theme} ${label}: ${String(e).split('\n')[0]}`); }
      };
      await (wide ? walkWide : walkPhone)(page, stop);
    }
  } catch (e) {
    broke.push(String(e).split('\n')[0]);
  } finally {
    await browser.close();
  }
  return { failures, corners, broke };
}

/** runProject, or a failure once LIMIT_MIN is up. What still hangs then goes with this process. */
function withinLimit(run) {
  let timer;
  const late = new Promise((done) => { timer = setTimeout(() => done({ failures: [], corners: 0, broke: [`the start or a later stop: nothing came back within ${LIMIT_MIN} minutes`] }), LIMIT_MIN * 60_000); });
  return Promise.race([run, late]).finally(() => clearTimeout(timer));
}

async function main() {
  if (!existsSync(TOOL)) throw new Error(`AgentSuite's round-check is not at ${TOOL}. Set AGENTSUITE_DIR to the AgentSuite checkout.`);
  const { chromium } = loadPlaywright();
  const { checkPage } = await import(pathToFileURL(TOOL).href);
  const only = (arg('--only') || '').split(',').filter(Boolean);
  const projects = (args.includes('--quick') ? QUICK : ALL).filter((p) => !only.length || only.includes(p.name));
  if (!projects.length) throw new Error(`No project is named ${only.join(', ')}.`);
  const stopServer = await startServer();
  process.once('exit', stopServer);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(130));
  let failed = 0, total = 0;
  const queue = [...projects];
  const worker = async () => {
    for (let project; (project = queue.shift());) {
      const started = Date.now();
      const { failures, corners, broke } = await withinLimit(runProject(chromium, project, checkPage));
      total += corners;
      const bad = failures.length > 0 || broke.length > 0 || corners <= 50;
      if (bad) failed++;
      const lines = [`${bad ? 'FAIL' : 'ok  '} ${project.name}: ${corners} corners measured, ${failures.length} pixelated, ${broke.length} stops not reached (${Math.round((Date.now() - started) / 1000)}s)`];
      for (const b of broke) lines.push(`     the walk broke at ${b}`);
      for (const f of failures) {
        lines.push(`     ${f.name} [${f.label}${f.kind ? `, ${f.kind} ${f.widthPx} device px` : ''}]`);
        for (const p of f.problems) lines.push(`         ${p}`);
        if (f.crop) lines.push(`         see ${f.crop}`);
      }
      console.log(lines.join('\n'));
    }
  };
  await Promise.all(Array.from({ length: Math.min(JOBS, projects.length) }, worker));
  console.log(`${failed ? 'FAILED' : 'ok'}: ${projects.length - failed} of ${projects.length} scales passed; ${total} corners measured.`);
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(String(e.message || e)); process.exit(1); });
