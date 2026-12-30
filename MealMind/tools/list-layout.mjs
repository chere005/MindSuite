#!/usr/bin/env node
/**
 * The list pages' indents, measured as drawn (the owner, 2026-12-23): from the folder arrow's center, the section arrow 9
 * to its right, the section's name 12 past that, a recipe's words 6 past the name, and a recipe's circle under the
 * section arrow, level with the middle of the capitals. Shopping is a 15px box and the words 26 from its left edge. At a
 * phone's and a computer's width, at the usual text setting, at 1.2 and at the largest.
 *
 *   npm run export:web
 *   node tools/list-layout.mjs [--shots <dir for pictures, dark and light>] [--look (pictures only)] [--playwright <dir>]
 *
 * A browser has no text setting of its own, so it is stood in for as a phone applies it: useWindowDimensions says it (the
 * bundle's fontScale) and every drawn size and line is multiplied by it. The server and the account are round-check.mjs's
 * (MEALMIND_ROUND_PORT, CALMIND_REPO); nothing reaches a real server.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { API, APP, loadPlaywright, routeApi, signup, startServer, useTheme } from './round-check.mjs';
import { yieldToQuiet } from '../../tools/quiet-time.cjs';

const args = process.argv.slice(2), arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const SHOTS = arg('--shots') || '', LOOK = args.includes('--look');
const SCALES = [1, 1.2, 3.1];
const failures = [];
let checked = 0, where = '';

const near = (actual, wanted, what, within = 0.5) => {
  checked++;
  if (!(Math.abs(actual - wanted) <= within)) failures.push(`${where} ${what}: ${actual.toFixed(2)}, wanted ${wanted.toFixed(2)}`);
};

/** Every match of a selector, as drawn: its box and, for words, their left edge, size, line and the middle of the capitals. */
const measure = (page, selector) => page.evaluate((selector) => [...document.querySelectorAll(selector)]
  .filter((el) => el.getClientRects().length > 0)
  .map((el) => {
    const box = el.getBoundingClientRect(), style = getComputedStyle(el), size = parseFloat(style.fontSize);
    const probe = document.createElement('span');
    probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    el.insertBefore(probe, el.firstChild);
    const baseline = probe.getBoundingClientRect().top;
    probe.remove();
    const pen = document.createElement('canvas').getContext('2d');
    pen.font = `${style.fontWeight} 200px "Source Sans 3"`;
    const cap = pen.measureText('H').actualBoundingBoxAscent / 200;
    return {
      left: box.left, center: box.left + box.width / 2, width: box.width, middle: box.top + box.height / 2,
      wrapped: box.height > 1.6 * parseFloat(style.lineHeight),
      text: box.left + parseFloat(style.paddingLeft), size, line: parseFloat(style.lineHeight), caps: baseline - (cap * size) / 2, weight: style.fontWeight,
    };
  }), selector);

async function all(page, selector) {
  const found = await measure(page, selector);
  checked++;
  if (!found.length) failures.push(`${where} nothing matches ${selector}`);
  return found;
}

/** The suite's check circle: its one definition, which the app draws from too. */
const CIRCLE = JSON.parse(readFileSync('../packages/mind-core/src/checkcircle.json', 'utf8'));
/** What a phone's text setting does to a size (Typography's fittedSize, then the setting). */
const drawn = (wide, onPhone, phone, scale) => {
  if (!phone) return wide * scale;
  return scale <= 1.2 ? onPhone * scale : Math.max(onPhone * 1.2, wide * scale);
};

/** Words: their left edge, size and line. */
async function words(page, selector, left, size, what, step = 1) {
  const found = await all(page, selector);
  for (const t of found) {
    near(t.text, left, `${what}'s left edge`, step);
    near(t.size, size, `${what}'s size`, 0.05);
    if (!Number.isNaN(t.line)) near(Math.min(t.line, t.size * 1.26), t.size * 1.26, `${what}'s line`, 1); // NaN: the font's own line
  }
  return found;
}

/** A circle or box beside words, row by row. */
async function marks(page, markSel, wordSel, at, diameter, what, edge = 16) {
  const mark = await all(page, markSel), text = await all(page, wordSel);
  checked++;
  if (mark.length !== text.length) failures.push(`${where} ${what}: ${mark.length} marks beside ${text.length} rows`);
  mark.forEach((m, i) => {
    near(at === null ? m.left : m.center, at ?? edge, `${what} ${i}'s place`);
    near(m.width, diameter, `${what} ${i}'s size`, 0.6);
    // Beside a line that wraps, the box stays at the middle of the lines, as it did.
    if (text[i] && !text[i].wrapped) near(m.middle, text[i].caps, `${what} ${i} level with the capitals`);
  });
  return mark;
}

const across = (base, text, baseText, most) => Math.min(Math.round(base * text / baseText), most);

/** Section heads: the name keeps to two lines and to the left of the + and ×, which stay on the screen. */
const heads = (page, selector) => page.evaluate((sel) => {
  const found = [];
  for (const head of document.querySelectorAll(sel)) {
    if (!head.getClientRects().length) continue;
    const name = [...head.querySelectorAll('div[dir]')].find((el) => el.getBoundingClientRect().width > 0 && !el.closest('[data-testid*="grip"], [data-testid*="add-"], [data-testid*="del-"]'));
    const box = name.getBoundingClientRect();
    const buttons = [...head.querySelectorAll('[data-testid*="add-"], [data-testid*="del-"]')].map((b) => b.getBoundingClientRect());
    found.push({
      name: (name.textContent ?? '').slice(0, 20), lines: box.height / parseFloat(getComputedStyle(name).lineHeight), right: box.right, edge: head.getBoundingClientRect().right,
      first: buttons.length ? Math.min(...buttons.map((b) => b.left)) : null, last: buttons.length ? Math.max(...buttons.map((b) => b.right)) : null, buttons: buttons.length,
    });
  }
  return found;
}, selector);

/** Folder pills: a pill of one line is fully round, and no line of a taller one has its letters cut by a corner. */
const pills = (page, selector) => page.evaluate((sel) => {
  const found = [];
  for (const el of document.querySelectorAll(sel)) {
    if (!el.getClientRects().length) continue;
    const box = el.getBoundingClientRect(), style = getComputedStyle(el);
    const size = parseFloat(style.fontSize), line = parseFloat(style.lineHeight);
    const one = line + 2 * parseFloat(style.paddingTop);
    const radius = Math.min(parseFloat(style.borderTopLeftRadius), box.height / 2, box.width / 2);
    // The ink of the first and last letter on each drawn line (those are the ones by a corner), as the font measures it.
    const pen = document.createElement('canvas').getContext('2d');
    pen.font = `${style.fontWeight} ${size}px "Source Sans 3"`;
    const lines = new Map();
    const node = el.firstChild, text = node.textContent ?? '';
    const range = document.createRange();
    for (let i = 0; i < text.length; i++) {
      if (/\s/.test(text[i])) continue;
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const r = range.getBoundingClientRect();
      if (r.width < 1 || r.bottom > box.bottom + 1) continue;
      const key = Math.round(r.top);
      lines.set(key, [...(lines.get(key) ?? []), { ch: text[i], r }]);
    }
    const inks = [...lines.values()].flatMap((l) => [l[0], l[l.length - 1]]).flatMap(({ ch, r }) => {
      const m = pen.measureText(ch), base = r.top + (r.height - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxAscent;
      const left = r.left - m.actualBoundingBoxLeft, right = r.left + m.actualBoundingBoxRight;
      return [[left, base - m.actualBoundingBoxAscent], [right, base - m.actualBoundingBoxAscent], [left, base + m.actualBoundingBoxDescent], [right, base + m.actualBoundingBoxDescent]];
    });
    const cut = inks.filter(([x, y]) => {
      const dx = Math.max(box.left + radius - x, x - (box.right - radius), 0), dy = Math.max(box.top + radius - y, y - (box.bottom - radius), 0);
      return Math.hypot(dx, dy) > radius + 0.5;
    }).length;
    found.push({ name: (el.textContent ?? '').slice(0, 20), cut, radius, one, height: box.height, right: box.right });
  }
  return found;
}, selector);

const FOLDERS = '[data-testid^="head-fold-"] > div[dir], [data-testid^="foldfold-"] + div[dir]';

async function namesAndPills(page, head, what, wantButtons) {
  const ok = (good, message) => { checked++; if (!good) failures.push(`${where} ${what}: ${message}`); };
  const rows = await heads(page, head);
  ok(rows.length > 0, `no heads match ${head}`);
  ok(Math.max(0, ...rows.map((r) => r.buttons)) >= wantButtons, '+ and × missing from the heads');
  for (const r of rows) {
    ok(r.lines <= 2.1, `"${r.name}" takes ${r.lines} lines`);
    ok(r.right <= r.edge + 0.5, `"${r.name}" runs out of its row`);
    if (r.first !== null) ok(r.right <= r.first + 0.5 && r.last <= r.edge + 0.5, `"${r.name}" pushes its + or ×`);
  }
  const folders = await pills(page, FOLDERS);
  ok(folders.length > 0, 'no folder pills');
  for (const f of folders) {
    ok(f.cut === 0, `"${f.name}" has letters cut by the pill's corners`);
    ok(f.height <= f.one + 1 ? f.radius >= f.height / 2 - 0.5 : f.radius <= f.one / 2 + 2, `"${f.name}" corners are ${f.radius} on a pill ${f.height} high`);
  }
}

async function phonePages(page, scale, stop) {
  const folder = drawn(19, 20, true, scale), section = drawn(18, 19, true, scale), item = drawn(17, 18, true, scale);
  const headings = async (nameSel) => {
    const F = (await all(page, '[data-testid^="foldfold-"] svg'))[0]?.center ?? NaN;
    for (const a of await all(page, '[data-testid^="secfold-"] svg')) near(a.center, F + 9, 'section arrow');
    await words(page, nameSel, F + 21, section, 'section name', 0.5);
    return F;
  };
  await open(page, 'tab-notes', 'note-row', scale);
  await stop('recipes');
  if (!LOOK) {
    await namesAndPills(page, '[data-testid^="head-sec-"], [data-testid^="shared-secfold-"]', 'recipes', 0);
    const F = await headings('[data-testid^="nsec-name-"] div[dir]');
    near(F, 26, "the folder arrow's place");
    for (const f of await all(page, '[data-testid^="head-fold-"] > div[dir]')) near(f.size, folder, "folder name's size", 0.05);
    await words(page, '[data-testid="note-row"] > div > div[dir]:first-child', F + 27, item, 'recipe name', 0.5);
    for (const a of await all(page, '[data-testid^="shared-secfold-"] svg')) near(a.center, F + 9, "partner's section arrow");
    await words(page, '[data-testid^="shared-secfold-"] > div[dir]', F + 21, section, "partner's section name", 0.5);
    await words(page, '[data-testid="all-shared-note"] > div[dir]:first-child', F + 27, item, "partner's recipe name", 0.5);
  }
  if (scale === 1) {
    // Edit mode: the grips show and take no room.
    const sel = '[data-testid="note-row"] > div > div[dir]:first-child, [data-testid^="secfold-"] svg';
    const before = await measure(page, sel);
    const row = await page.getByTestId('note-row').first().boundingBox();
    await page.mouse.move(row.x + 20, row.y + row.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(800);
    await page.mouse.up();
    await page.getByTestId('note-dup').first().waitFor();
    await stop('recipes-edit');
    if (!LOOK) {
      await namesAndPills(page, '[data-testid^="head-sec-"]', 'recipes, edit mode', 2);
      const after = await measure(page, sel);
      checked++;
      if (JSON.stringify(after.map((b) => b.left)) !== JSON.stringify(before.map((b) => b.left))) failures.push(`${where} edit mode moves the rows sideways`);
      const grips = await all(page, '[data-testid="note-grip"] div[dir], [data-testid^="nsec-grip-"] div[dir]');
      for (const g of grips) for (const b of after) {
        checked++;
        if (g.left < b.left + b.width && g.left + g.width > b.left && Math.abs(g.middle - b.middle) < 12) failures.push(`${where} a grip at ${g.left} covers something at ${b.left}`);
      }
    }
  }

  // At a larger text, edit mode's + and × beside the long names (entered before the text is enlarged).
  if (scale !== 1) {
    await open(page, 'tab-notes', 'note-row', 1);
    const row = await page.getByTestId('note-row').first().boundingBox();
    await page.mouse.move(row.x + 20, row.y + row.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(800);
    await page.mouse.up();
    await page.getByTestId('note-dup').first().waitFor();
    await enlarge(page, scale);
    await stop('recipes-edit');
    if (!LOOK) await namesAndPills(page, '[data-testid^="head-sec-"]', 'recipes, edit mode', 2);
  }

  await open(page, 'tab-planning', 'note-row', scale);
  await stop('planning');
  if (!LOOK) {
    await namesAndPills(page, '[data-testid^="head-sec-"]', 'planning', 0);
    const F = await headings('[data-testid^="head-sec-"] > div[dir]');
    const picks = '[data-testid^="recipe-pick-"] > div:last-child';
    await marks(page, picks, '[data-testid="note-row"] > div > div[dir]:first-child', F + 9, across(CIRCLE.size, item, 18, 28), 'circle');
    await words(page, '[data-testid="note-row"] > div > div[dir]:first-child', F + 27, item, 'recipe name', 0.5);
  }

  await open(page, 'tab-shopping', 'shopping-row', scale);
  await stop('shopping');
  if (!LOOK) {
    const text = drawn(16, 18, true, scale), side = across(15, text, 18, 34);
    for (const a of await all(page, '[data-testid^="shopping-aisle-"]')) near(a.size, drawn(12, 16, true, scale), "aisle heading's size", 0.05);
    await marks(page, '[data-testid="shopping-cart"] > div:last-child', '[data-testid="shopping-row"] > div[dir]', null, side, 'box');
    await words(page, '[data-testid="shopping-row"] > div[dir]', 16 + side + 11, text, 'shopping line', 0.5);
  }
  if (scale === 1) {
    await page.getByTestId('shopping-all').click();
    await page.getByTestId('shopping-pick').first().waitFor();
    await stop('shopping-picking');
    if (!LOOK) await marks(page, '[data-testid="shopping-pick"] > div:last-child', '[data-testid="shopping-row"] > div[dir]', null, CIRCLE.size, 'selection circle', 38 - (CIRCLE.size - 15) / 2); // edit mode: the grip's 22 first, as before
  }
}

async function widePages(page, scale, stop) {
  const folder = 19 * scale, section = 18 * scale, item = 17 * scale;
  const table = async (planning) => {
    const F = (await all(page, '[data-testid^="wide-fold-"] svg'))[0]?.center ?? NaN;
    for (const d of await all(page, '[data-testid^="wide-fold-"] > div:nth-child(2)')) { near(d.center, F + 15, "folder's dot"); near(d.width, 9, "dot's size", 0.1); }
    await words(page, '[data-testid^="wide-fold-"] > div[dir]:nth-child(3)', F + 30, folder, 'folder name', 0.5);
    for (const a of await all(page, '[data-testid^="wide-secfold-"] svg')) near(a.center, F + 9, 'section arrow');
    await words(page, '[data-testid^="wide-secfold-"] > div[dir]:nth-child(2)', F + 21, section, 'section name', 0.5);
    for (const r of await words(page, '[data-testid="recipe-cell-name"]', F + 27, item, 'recipe name', 0.5)) { checked++; if (r.weight !== '400') failures.push(`${where} recipe name is weight ${r.weight}`); }
    return F;
  };
  await open(page, 'side-recipes', 'recipe-row', scale);
  await stop('recipes');
  if (!LOOK) {
    // The sidebar's sizes, the same in every MindSuite app (Sean, 2026-12-29): a row 17, a section under its folder 16, a count 14.
    for (const [what, sel, size] of [['section', '[data-testid="side-recipes"], [data-testid="side-shopping"], [data-testid^="side-folder-"]', 17], ['folder section', '[data-testid^="side-section-"]', 16]]) {
      const texts = `:is(${sel}) > div[dir]`;
      for (const t of await all(page, `${texts}:first-of-type, :is(${sel}) > div:not([dir]) + div[dir]`)) near(t.size, size * scale, `sidebar ${what}'s size`, 0.05);
      for (const t of await all(page, `${texts} + div[dir]`)) near(t.size, 14 * scale, `sidebar ${what}'s count`, 0.05);
    }
    const F = await table(false);
    await words(page, '[data-testid="recipe-col-name"] > div[dir]', F - 6, 13 * scale, 'the column label', 0.5);
  }
  await open(page, 'side-planning', 'recipe-row', scale);
  await stop('planning');
  if (!LOOK) {
    const F = await table(true);
    await marks(page, '[data-testid^="wide-pick-"] > div:last-child', '[data-testid="recipe-cell-name"]', F + 9, across(CIRCLE.size, item, 17, 28), 'circle');
  }
  await open(page, 'side-shopping', 'shopping-row', scale);
  await stop('shopping');
  if (!LOOK) {
    const side = across(15, 16 * scale, 16, 34);
    const boxes = await all(page, '[data-testid="shopping-cart"] > div:last-child');
    const lines = await all(page, '[data-testid="shopping-row"] > div[dir]');
    boxes.forEach((b, i) => {
      near(b.width, side, `box ${i}'s size`, 0.6);
      if (!lines[i].wrapped) near(b.middle, lines[i].caps, `box ${i} level with the capitals`);
      near(lines[i].text - b.left, side + 11, `line ${i} past its box`);
      near(lines[i].size, 16 * scale, `line ${i}'s size`, 0.05);
    });
    for (const a of await all(page, '[data-testid^="shopping-aisle-"]')) near(a.size, 12 * scale, "aisle heading's size", 0.05);
  }
}

async function open(page, tab, row, scale) {
  await page.goto(APP);
  await page.getByTestId(tab).click({ timeout: 30_000 });
  await page.getByTestId(row).first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await enlarge(page, scale);
}

/** Draw the text as a phone's setting would: each element that holds words of its own. */
async function enlarge(page, scale) {
  if (scale === 1) return;
  await page.evaluate((scale) => {
    const own = [...document.querySelectorAll('div[dir], span, input')].filter((el) => el.tagName === 'INPUT' || [...el.childNodes].some((n) => n.nodeType === 3));
    const sizes = own.map((el) => { const s = getComputedStyle(el); return [parseFloat(s.fontSize), parseFloat(s.lineHeight)]; });
    own.forEach((el, i) => { el.style.fontSize = `${sizes[i][0] * scale}px`; if (sizes[i][1]) el.style.lineHeight = `${sizes[i][1] * scale}px`; });
  }, scale);
  await page.waitForTimeout(200);
}

/** A long section of my own, and a partner whose recipes are shared with me (the two share records name each other). */
async function fill(page, mine) {
  const now = Date.now();
  const folders = (await mine.post([])).changes.filter((r) => r.type === 'folder' && r.payload.app === 'notes');
  const long = folders.find((r) => r.payload.name.startsWith('Dinners'));
  const other = await signup(await page.context().browser().newPage().then(async (p) => { await routeApi(p.context()); return p; }), async () => {});
  const note = (folderId, sectionId, title) => ({ id: `nnll${sectionId.slice(-8)}`, type: 'note', updated: now, payload: { title, body: 'words', date: null, folderId, sectionId, ord: 'a0' } });
  await mine.post([
    { id: 'nsll00000001', type: 'section', updated: now, payload: { name: 'Slow weekend things that take the whole afternoon and then some', folderId: long.id, ord: 'a1' } },
    note(long.id, 'nsll00000001', 'Braise'),
    { id: 'share', type: 'share', updated: now, payload: { partners: [other.user], calendars: [], folders: [], notefolders: [] } },
  ]);
  const theirs = 'nfll00000009';
  await other.post([
    { id: theirs, type: 'folder', updated: now, payload: { name: 'Family favourites', color: '#c77dff', ord: 'a9', app: 'notes' } },
    { id: 'nsll00000009', type: 'section', updated: now, payload: { name: 'Sundays', folderId: theirs, ord: 'a0' } },
    note(theirs, 'nsll00000009', 'Dumplings the way the whole table likes them, with the dipping sauce'),
    { id: 'share', type: 'share', updated: now, payload: { partners: [mine.user], calendars: [], folders: [], notefolders: [theirs] } },
  ]);
}

async function main() {
  const { chromium } = loadPlaywright();
  const stopServer = await startServer();
  process.once('exit', stopServer);
  const browser = await chromium.launch();
  try {
    for (const width of [390, 1280]) {
      const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } });
      context.setDefaultTimeout(15_000);
      await routeApi(context);
      await context.route('**/*.js', async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replaceAll('fontScale:1', 'fontScale:(window.__fontScale||1)') });
      });
      const page = await context.newPage();
      const mine = await signup(page, async () => {});
      await fill(page, mine);
      await page.setViewportSize({ width, height: width < 900 ? 844 : 820 });
      for (const theme of SHOTS ? ['midnight', 'sage'] : ['midnight']) {
        if (SHOTS) { await useTheme(page, theme); await page.waitForTimeout(1500); }
        for (const scale of theme === 'midnight' && !LOOK ? SCALES : [1]) {
          await yieldToQuiet('list layout');
          await page.addInitScript((s) => { window.__fontScale = s; }, scale);
          where = `${width} x${scale}`;
          await (width < 900 ? phonePages : widePages)(page, scale, async (name) => {
            where = `${width} x${scale} ${name}`;
            if (!SHOTS) return;
            const dir = join(SHOTS, `${width}-${theme}`);
            mkdirSync(dir, { recursive: true });
            await page.screenshot({ path: join(dir, `${name}${scale === 1 ? '' : `-x${scale}`}.png`) });
          });
        }
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
  for (const f of failures) console.log(`     ${f}`);
  console.log(`${failures.length ? 'FAILED' : 'ok'}: ${checked} measurements, ${failures.length} off${LOOK ? ' (pictures only)' : ''}.`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
