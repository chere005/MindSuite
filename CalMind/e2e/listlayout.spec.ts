import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { bearer, enroll, uniqueUser } from './account';
import { API, BASE } from './port';

/**
 * The list pages' indents, measured as drawn (the owner, 2026-12-23): from the folder arrow's center, the section arrow 9
 * to its right, the section's name 12 past that, an item's words 6 past the name, and an item's circle under the section
 * arrow, level with the middle of the capitals. At a phone's and a computer's width, at the usual text setting, at 1.2 and
 * at the largest. LISTLAYOUT_SHOTS=<dir> keeps pictures (dark and light); LISTLAYOUT_LOOK=1 takes them without measuring.
 *
 * A browser has no text setting of its own, so it is stood in for as a phone applies it: useWindowDimensions says it (the
 * bundle's fontScale) and every drawn size and line is multiplied by it.
 */
const SHOTS = process.env.LISTLAYOUT_SHOTS || '';
const LOOK = !!process.env.LISTLAYOUT_LOOK;
const SCALES = [1, 1.2, 3.1];

const pad = (n: number) => String(n).padStart(2, '0');
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

let made = 0;
const rid = (p: string) => `${p}ll${String(++made).padStart(8, '0')}`;

type Rec = { id: string; type: string; updated: number; payload: Record<string, unknown> };

async function sync(page: Page, token: string, changes: Rec[]) {
  const res = await page.request.post(API, { headers: { Authorization: `Bearer ${token}` }, data: { action: 'sync', cursor: 0, changes } });
  const body = await res.json() as { ok?: boolean; changes?: Rec[] };
  expect(body.ok, JSON.stringify(body).slice(0, 200)).toBeTruthy();
  return body.changes ?? [];
}

/** Long names, a second folder, a nested reminder, an event, notes and habits, on top of what the app seeds. */
async function fill(page: Page, user: string) {
  const token = await bearer(page.request, user);
  let have: Rec[] = [];
  await expect.poll(async () => {
    have = await sync(page, token, []);
    return ['folder', 'section', 'calendar', 'habitsection'].every((t) => have.some((r) => r.type === t));
  }, { timeout: 20_000 }).toBe(true);
  const now = Date.now();
  const recs: Rec[] = [];
  const add = (type: string, payload: Record<string, unknown>) => { const r = { id: rid(type.slice(0, 2)), type, updated: now, payload }; recs.push(r); return r.id; };
  const folder = (app: string, name: string, color: string) => add('folder', { name, color, ord: 'b1', app });
  const section = (folderId: string, name: string, ord: string) => add('section', { name, folderId, ord });

  const home = folder('reminders', 'Household chores and everything about the garden', '#7dc2ed');
  const week = section(home, 'Every week without fail, including the holidays and the long weekends', 'a0');
  const rem = (text: string, i: number, more: Record<string, unknown> = {}) => add('reminder', {
    text, due: null, time: null, done: false, repeat: null, folderId: home, sectionId: week, indent: 0, ord: `a${i}`, ...more });
  section(home, 'Now and then', 'a1');
  rem('Water plants', 1);
  rem('Call the contractor about the kitchen permit and the revised quote for the porch', 2, { due: day(0), time: '15:00' });
  rem('Buy potting soil', 3, { indent: 1 });
  rem('Hem the curtains', 4);

  const cal = have.find((r) => r.type === 'calendar')!;
  add('event', { text: 'Quarterly planning review with the whole regional leadership team', date: day(0), time: '09:00', repeat: null, calendarId: cal.id, ord: 'a0' });
  add('event', { text: 'Dentist', date: day(0), time: '11:00', repeat: null, calendarId: cal.id, ord: 'a1' });

  const notes = folder('notes', 'Projects for the house that will take more than a weekend', '#f0b429');
  const ideas = section(notes, 'Ideas worth keeping for later, when there is time', 'a0');
  for (const [i, title] of ['Paint colors', 'Sourdough starter and the weekend baking schedule for guests', 'Garage'].entries()) {
    add('note', { title, body: 'words', date: null, folderId: notes, sectionId: ideas, ord: `a${i}` });
  }

  section(notes, 'Finished', 'a1');

  const habits = have.find((r) => r.type === 'habitsection')!;
  for (const [i, name] of ['Stretch', 'Read twenty pages before bed'].entries()) add('habit', { name, sectionId: habits.id, ord: `a${i}` });
  await sync(page, token, recs);
}

/** A partner whose reminders folder is shared with `page`'s account: the handshake the app makes. */
async function partnerOf(browser: Browser, page: Page, user: string) {
  const context = await browser.newContext();
  const other = await context.newPage();
  const otherUser = uniqueUser('llb');
  await enroll(other, otherUser);
  const token = await bearer(other.request, otherUser);
  let have: Rec[] = [];
  await expect.poll(async () => { have = await sync(other, token, []); return have.some((r) => r.type === 'section') && have.some((r) => r.type === 'folder' && r.payload.name === 'Reminders'); }, { timeout: 20_000 }).toBe(true);
  const mine = have.find((r) => r.type === 'folder' && r.payload.name === 'Reminders')!;
  const general = have.find((r) => r.type === 'section' && r.payload.folderId === mine.id)!;
  await sync(other, token, [{ id: rid('pr'), type: 'reminder', updated: Date.now(), payload: {
    text: 'Peel the garlic', due: day(0), time: null, done: false, repeat: null, folderId: mine.id, sectionId: general.id, indent: 0, ord: 'a0' } }]);
  const share = async (p: Page, partner: string, folders: boolean) => {
    await p.getByTestId('topbar-sync').click();
    await p.getByText('Settings', { exact: true }).click();
    await p.getByTestId('open-share').click();
    await p.getByTestId('share-add-partner').fill(partner);
    await p.getByTestId('share-add-partner').press('Enter');
    if (folders) await p.getByTestId('share-folders-Reminders').click();
    else await expect(p.getByText('sharing', { exact: true })).toBeVisible({ timeout: 15_000 });
    await p.getByText('Done', { exact: true }).click();
  };
  const long = { id: rid('ps'), type: 'section', updated: Date.now(), payload: { name: 'Everything the two of us still have to sort out before the holidays', folderId: mine.id, ord: 'a5' } };
  await sync(other, token, [long]);
  await other.reload();
  await share(other, user, true);
  await share(page, otherUser, false);
  // Their notes folder too, ticked on the share record the app just wrote.
  const all = await sync(other, token, []);
  const theirs = all.find((r) => r.type === 'folder' && r.payload.app === 'notes')!;
  const record = all.find((r) => r.type === 'share')!;
  const sel = (record.payload.sel ?? {}) as Record<string, Record<string, string[]>>;
  const noted = { id: rid('pn'), type: 'section', updated: Date.now(), payload: { name: 'Letters and lists we keep meaning to finish writing together', folderId: theirs.id, ord: 'a5' } };
  await sync(other, token, [noted, { ...record, updated: Date.now(), payload: { ...record.payload, notefolders: [theirs.id],
    sel: Object.fromEntries(Object.entries(sel).map(([who, one]) => [who, { ...one, notefolders: [theirs.id] }])) } }]);
  await context.close();
}

/** Draw the text as a phone's setting would: each element that holds words of its own. */
const enlarge = (page: Page, scale: number) => scale === 1 ? Promise.resolve() : page.evaluate((scale) => {
  const own = [...document.querySelectorAll<HTMLElement>('div[dir], span, input')].filter((el) => el.tagName === 'INPUT' || [...el.childNodes].some((n) => n.nodeType === 3));
  const sizes = own.map((el) => { const s = getComputedStyle(el); return [parseFloat(s.fontSize), parseFloat(s.lineHeight)] as const; });
  own.forEach((el, i) => {
    el.style.fontSize = `${sizes[i]![0] * scale}px`;
    if (sizes[i]![1]) el.style.lineHeight = `${sizes[i]![1] * scale}px`;
  });
}, scale);

type Drawn = {
  left: number; center: number; top: number; right: number; bottom: number; middle: number;
  /** For words: their left edge, size, line, and the height of the middle of their capitals. */
  text: number; size: number; line: number; caps: number; weight: string;
};

/** Every match of a selector, as drawn. */
const measure = (page: Page, selector: string) => page.evaluate((selector) => [...document.querySelectorAll<HTMLElement>(selector)]
  .filter((el) => el.getClientRects().length > 0)
  .map((el) => {
    const box = el.getBoundingClientRect(), style = getComputedStyle(el);
    const size = parseFloat(style.fontSize);
    const probe = document.createElement('span');
    probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    el.insertBefore(probe, el.firstChild);
    const baseline = probe.getBoundingClientRect().top;
    probe.remove();
    const pen = document.createElement('canvas').getContext('2d')!;
    pen.font = `${style.fontWeight} 200px "Source Sans 3"`;
    const cap = pen.measureText('H').actualBoundingBoxAscent / 200;
    return {
      left: box.left, center: box.left + box.width / 2, top: box.top, right: box.right, bottom: box.bottom, middle: box.top + box.height / 2,
      text: box.left + parseFloat(style.paddingLeft), size, line: parseFloat(style.lineHeight), caps: baseline - (cap * size) / 2, weight: style.fontWeight,
    };
  }), selector) as Promise<Drawn[]>;

const near = (actual: number, wanted: number, what: string, within = 0.5) =>
  expect.soft(Math.abs(actual - wanted), `${what}: ${actual.toFixed(2)}, wanted ${wanted.toFixed(2)}`).toBeLessThanOrEqual(within);

async function one(page: Page, selector: string) {
  const found = await measure(page, selector);
  expect(found.length, selector).toBeGreaterThan(0);
  return found[0]!;
}

/** A circle and the words beside it, row by row. */
async function circles(page: Page, ticks: string, words: string, arrow: number, name: number, diameter: number, size: number, step = 0) {
  const circle = await measure(page, ticks), text = await measure(page, words);
  expect(circle.length, ticks).toBeGreaterThan(0);
  expect(text.length, words).toBe(circle.length);
  circle.forEach((c, i) => {
    const t = text[i]!;
    // A subtask steps in by 28, circle and words together.
    const indent = Math.round((c.center - arrow) / 28) * 28;
    expect([0, step], `row ${i}'s step in`).toContain(indent);
    near(c.center - indent, arrow, `circle ${i} under the section arrow`);
    near(t.text - indent, name + 6, `words ${i} 6 right of the section name`);
    near(c.middle, t.caps, `circle ${i} level with the capitals`);
    near(c.right - c.left, diameter, `circle ${i}'s size`, 0.6);
    near(t.size, size, `words ${i}'s size`, 0.05);
    expect.soft(t.line, `words ${i}'s line`).toBeGreaterThanOrEqual(Math.floor(t.size * 1.26));
  });
  return circle;
}

/** What a phone's text setting does to a size (Typography's fittedSize, then the setting). */
const drawn = (wide: number, onPhone: number, phone: boolean, scale: number) => {
  if (!phone) return wide * scale;
  return scale <= 1.2 ? onPhone * scale : Math.max(onPhone * 1.2, wide * scale);
};
/** A circle: as tall as the capitals beside it, never so wide that it reaches the words. */
const across = (base: number, text: number, baseText: number, room: number) => Math.min(Math.round(base * text / baseText), 2 * room);

/** Section heads: the name keeps to two lines and to the left of the + and ×, which stay on the screen. */
const heads = (page: Page, selector: string) => page.evaluate((sel) => {
  const found: any[] = [];
  for (const head of document.querySelectorAll<HTMLElement>(sel)) {
    if (!head.getClientRects().length) continue;
    const name = [...head.querySelectorAll<HTMLElement>('div[dir]')].find((el) => el.getBoundingClientRect().width > 0 && !el.closest('[data-testid*="grip"], [data-testid*="add-"], [data-testid*="del-"]'))!;
    const box = name.getBoundingClientRect();
    const buttons = [...head.querySelectorAll<HTMLElement>('[data-testid*="add-"], [data-testid*="del-"]')].map((b) => b.getBoundingClientRect());
    found.push({
      name: (name.textContent ?? '').slice(0, 20), lines: box.height / parseFloat(getComputedStyle(name).lineHeight), right: box.right, edge: head.getBoundingClientRect().right,
      first: buttons.length ? Math.min(...buttons.map((b) => b.left)) : null, last: buttons.length ? Math.max(...buttons.map((b) => b.right)) : null, buttons: buttons.length,
    });
  }
  return found;
}, selector);

/** Folder pills: a pill of one line is fully round, and no line of a taller one has its letters cut by a corner. */
const pills = (page: Page, selector: string) => page.evaluate((sel) => {
  const found: any[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(sel)) {
    if (!el.getClientRects().length) continue;
    const box = el.getBoundingClientRect(), style = getComputedStyle(el);
    const size = parseFloat(style.fontSize), line = parseFloat(style.lineHeight);
    const one = line + 2 * parseFloat(style.paddingTop);
    const radius = Math.min(parseFloat(style.borderTopLeftRadius), box.height / 2, box.width / 2);
    // The ink of the first and last letter on each drawn line (those are the ones by a corner), as the font measures it.
    const pen = document.createElement('canvas').getContext('2d')!;
    pen.font = `${style.fontWeight} ${size}px "Source Sans 3"`;
    const lines = new Map<number, { ch: string; r: DOMRect }[]>();
    const node = el.firstChild!, text = node.textContent ?? '';
    const range = document.createRange();
    for (let i = 0; i < text.length; i++) {
      if (/\s/.test(text[i]!)) continue;
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const r = range.getBoundingClientRect();
      if (r.width < 1 || r.bottom > box.bottom + 1) continue;
      const key = Math.round(r.top);
      lines.set(key, [...(lines.get(key) ?? []), { ch: text[i]!, r }]);
    }
    const inks = [...lines.values()].flatMap((l) => [l[0]!, l[l.length - 1]!]).flatMap(({ ch, r }) => {
      const m = pen.measureText(ch), base = r.top + (r.height - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxAscent;
      const left = r.left - m.actualBoundingBoxLeft, right = r.left + m.actualBoundingBoxRight;
      return [[left, base - m.actualBoundingBoxAscent], [right, base - m.actualBoundingBoxAscent], [left, base + m.actualBoundingBoxDescent], [right, base + m.actualBoundingBoxDescent]];
    });
    const cut = inks.filter(([x, y]) => {
      const dx = Math.max(box.left + radius - x!, x! - (box.right - radius), 0), dy = Math.max(box.top + radius - y!, y! - (box.bottom - radius), 0);
      return Math.hypot(dx, dy) > radius + 0.5;
    }).length;
    found.push({ name: (el.textContent ?? '').slice(0, 20), cut, radius, one, height: box.height, right: box.right });
  }
  return found;
}, selector);

const FOLDERS = '[data-testid^="head-fold-"] > div[dir], [data-testid^="foldfold-"] + div[dir]';

async function namesAndPills(page: Page, head: string, what: string, wantButtons: number) {
  const rows = await heads(page, head);
  expect(rows.length, head).toBeGreaterThan(0);
  expect.soft(Math.max(...rows.map((r) => r.buttons)), `${what}: + and × in a head`).toBeGreaterThanOrEqual(wantButtons);
  for (const r of rows) {
    expect.soft(r.lines, `${what}: "${r.name}" lines`).toBeLessThanOrEqual(2.1);
    expect.soft(r.right, `${what}: "${r.name}" inside the row`).toBeLessThanOrEqual(r.edge + 0.5);
    if (r.first !== null) {
      expect.soft(r.right, `${what}: "${r.name}" stops before its +`).toBeLessThanOrEqual(r.first + 0.5);
      expect.soft(r.last, `${what}: "${r.name}" + and × on the screen`).toBeLessThanOrEqual(r.edge + 0.5);
    }
  }
  const folders = await pills(page, FOLDERS);
  expect(folders.length, `${what}: folder pills`).toBeGreaterThan(0);
  for (const f of folders) {
    expect.soft(f.cut, `${what}: "${f.name}" letters cut by the pill's corners`).toBe(0);
    if (f.height <= f.one + 1) expect.soft(f.radius, `${what}: "${f.name}" is fully round`).toBeGreaterThanOrEqual(f.height / 2 - 0.5);
    else expect.soft(f.radius, `${what}: "${f.name}" corners of one line's pill`).toBeLessThanOrEqual(f.one / 2 + 2);
  }
}

async function pages(page: Page, phone: boolean, scale: number, stop: (name: string) => Promise<void>) {
  const folderSize = drawn(19, 20, phone, scale), sectionSize = drawn(18, 19, phone, scale), itemSize = drawn(phone ? 17 : 16, 18, phone, scale);
  const listCircle = across(phone ? 13 : 11, itemSize, phone ? 18 : 16, 14);
  const headings = async (fold: string, sec: string, secName: string) => {
    const folder = await one(page, `[data-testid^="${fold}"] svg`);
    const arrows = await measure(page, sec), names = await measure(page, secName);
    expect(arrows.length, sec).toBeGreaterThan(0);
    arrows.forEach((a, i) => {
      near(a.center, folder.center + 9, `section arrow ${i}`);
      near(names[i]!.text, a.center + 12, `section name ${i}`);
      near(names[i]!.size, sectionSize, `section name ${i}'s size`, 0.05);
    });
    return { folder: folder.center, arrow: arrows[0]!.center, name: names[0]!.text };
  };
  const open = async (tab: string, wait: string, larger = true) => {
    await page.goto(BASE);
    await page.getByTestId(`tab-${tab}`).click({ timeout: 20_000 });
    await expect(page.getByTestId(wait).first()).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    if (larger) await enlarge(page, scale);
  };

  // Reminders.
  await open('reminders', 'all-shared-tick');
  await stop('reminders');
  if (!LOOK) {
    await namesAndPills(page, '[data-testid^="head-sec-"], [data-testid^="shared-secfold-"]', 'reminders', 1);
    const at = await headings('foldfold-', '[data-testid^="secfold-"] svg', '[data-testid^="sec-name-"] div[dir]');
    near((await one(page, '[data-testid^="foldfold-"] + div[dir]')).size, folderSize, "folder name's size", 0.05);
    await circles(page, '[data-testid="tick"]', '[data-testid="rem-body"] div[dir]', at.arrow, at.name, listCircle, itemSize, 28);
    await circles(page, '[data-testid="all-shared-tick"]', '[data-testid="all-shared-row"] div[dir]', at.arrow, at.name, listCircle, itemSize);
    near((await one(page, '[data-testid^="shared-secfold-"] svg')).center, at.arrow, "the partner's section arrow");
    near((await one(page, '[data-testid^="shared-secfold-"] > div[dir]')).text, at.name, "the partner's section name");
    // The tap reaches as far as it did (36 by 36 on the web, 18 each way) and stops where the words begin.
    const tick = (await measure(page, '[data-testid="tick"]'))[0]!;
    const hits = await page.evaluate(({ x, y }) => [[-17, 0], [14, 0], [0, -17], [0, 17], [21, 0]].map(([dx, dy]) =>
      document.elementFromPoint(x + dx!, y + dy!)?.closest('[data-testid]')?.getAttribute('data-testid') ?? ''), { x: tick.center, y: tick.middle });
    if (scale === 1) expect.soft(hits).toEqual(['tick', 'tick', 'tick', 'tick', 'rem-body']);
  }

  // At a larger text, edit mode's + and × beside the long names (entered before the text is enlarged).
  if (scale !== 1) {
    await open('reminders', 'all-shared-tick', false);
    const row = (await page.getByTestId('rem-body').first().boundingBox())!;
    await page.mouse.move(row.x + 10, row.y + row.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(800);
    await page.mouse.up();
    await expect(page.getByTestId('rem-pencil').first()).toBeVisible();
    await enlarge(page, scale);
    await stop('reminders-edit');
    if (!LOOK) await namesAndPills(page, '[data-testid^="head-sec-"]', 'reminders, edit mode', 2);
  }

  // Edit mode: the grips show and take no room, clear of arrows, circles and words.
  if (scale === 1) {
    const before = await measure(page, '[data-testid="tick"], [data-testid="rem-body"] div[dir], [data-testid^="secfold-"] svg');
    const row = (await page.getByTestId('rem-body').first().boundingBox())!;
    await page.mouse.move(row.x + 10, row.y + row.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(800);
    await page.mouse.up();
    await expect(page.getByTestId('rem-pencil').first()).toBeVisible();
    await page.keyboard.press('Escape').catch(() => {});
    if (!(await page.getByTestId('rem-pencil').first().isVisible())) {
      await page.mouse.move(row.x + 10, row.y + row.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(800);
      await page.mouse.up();
    }
    await stop('reminders-edit');
    if (!LOOK) {
      await namesAndPills(page, '[data-testid^="head-sec-"]', 'reminders, edit mode', 2);
      const after = await measure(page, '[data-testid="tick"], [data-testid="rem-body"] div[dir], [data-testid^="secfold-"] svg');
      expect.soft(after.map((b) => [b.left, b.top]), 'edit mode moves nothing').toEqual(before.map((b) => [b.left, b.top]));
      const grips = await measure(page, '[data-testid="row-grip"] div[dir], [data-testid^="sec-grip-"] div[dir]');
      expect(grips.length).toBeGreaterThan(0);
      for (const g of grips) for (const b of after) {
        expect.soft(g.right <= b.left || g.left >= b.right || g.bottom <= b.top || g.top >= b.bottom, `a grip at ${g.left} covers something at ${b.left}`).toBe(true);
      }
    }
  }

  // The partner's folder alone: no arrow there, the same indents.
  if (scale === 1) {
    await open('reminders', 'all-shared-tick');
    await page.getByTestId('pick-reminders').click();
    await page.getByTestId('pick-shared-Reminders').click();
    await expect(page.getByTestId('shared-tick')).toBeVisible();
    await page.waitForTimeout(300);
    await stop('reminders-partner');
    const name = !LOOK && await page.evaluate(() => {
      const row = document.querySelector('[data-testid="shared-tick"]')!.getBoundingClientRect();
      const words = document.querySelector('[data-testid="shared-row"] div[dir]')!.getBoundingClientRect();
      return { circle: row.left + row.width / 2, words: words.left };
    });
    if (name) near(name.words - name.circle, 18, 'circle to words in the partner folder');
    await page.getByTestId('pick-reminders').click();
    await page.getByText('All', { exact: true }).click();
  }

  // Notes.
  await open('notes', 'note-row');
  await stop('notes');
  if (!LOOK) {
    await namesAndPills(page, '[data-testid^="head-sec-"], [data-testid^="shared-secfold-"]', 'notes', 1);
    const at = await headings('foldfold-', '[data-testid^="secfold-"] svg', '[data-testid^="nsec-name-"] div[dir]');
    const titles = await measure(page, '[data-testid="note-row"] > div[dir]:first-of-type');
    expect(titles.length).toBeGreaterThan(0);
    for (const t of titles) { near(t.text, at.name + 6, 'note title'); near(t.size, itemSize, "note title's size", 0.05); }
  }

  // Habits: a section's arrow is the outermost here, with the color's dot between it and the name.
  await open('habits', 'habit-name');
  await stop('habits');
  if (!LOOK) {
    const arrow = await one(page, '[data-testid^="hsec-fold-"] svg');
    const dot = await one(page, '[data-testid^="hsec-dot-"]');
    const name = await one(page, '[data-testid^="hsec-name-"] div[dir]');
    near(dot.center, arrow.center + 15, 'habit dot');
    near(name.text, arrow.center + 26, 'habit section name');
    near(name.size, sectionSize, "habit section's size", 0.05);
    const narrow = (page.viewportSize()?.width ?? 0) < 360;
    for (const h of await measure(page, '[data-testid="habit-name"]')) {
      if (narrow) break;
      near(h.text, name.text + 6, 'habit name');
      // Its own limit of 1.2 is applied by React Native on a phone; the stand-in for the setting here does not know it.
      if (scale === 1) near(h.size, drawn(17, 18, phone, 1), "habit name's size", 0.05);
      expect.soft(h.weight).toBe('400');
    }
  }

  // The calendar's day list.
  await open('calendar', 'day-tick');
  await stop('calendar');
  if (!LOOK) {
    const arrow = await one(page, '[data-testid="dp-group-head"] svg');
    const name = await one(page, '[data-testid="dp-group-head"] div[dir]');
    near(name.text, arrow.center + 10, 'day heading');
    near(name.size, drawn(17, 19, phone, scale), "day heading's size", 0.05);
    const itemText = drawn(16, 18, phone, scale);
    const events = await measure(page, '[data-testid="dp-ev-body"] div[dir]');
    const dots = await measure(page, '[data-testid="dp-ev-body"]');
    expect(events.length).toBe(2);
    events.forEach((e) => { near(e.text, name.text + 6, 'event words'); near(e.size, itemText, "event's size", 0.05); });
    const marks = await page.evaluate(() => [...document.querySelectorAll('[data-testid="dp-ev-body"]')].map((body) => {
      const b = body.previousElementSibling!.firstElementChild!.getBoundingClientRect();
      return { center: b.left + b.width / 2, width: b.width };
    }));
    expect(dots.length).toBe(marks.length);
    for (const m of marks) { near(m.center, arrow.center, 'event dot under the arrow'); near(m.width, 8, "event dot's size", 0.1); }
    const circle = await measure(page, '[data-testid="day-tick"], [data-testid="shared-day-tick"]');
    const words = await measure(page, '[data-testid="dp-rem-body"] div[dir], [data-testid="shared-reminder-row"] div[dir]');
    expect(circle.length).toBeGreaterThan(1);
    expect(words.length).toBe(circle.length);
    circle.forEach((c, i) => {
      near(c.center, arrow.center, 'day circle under the arrow');
      near(words[i]!.text, name.text + 6, 'day reminder words');
      near(c.middle, words[i]!.caps, 'day circle level with the capitals');
      near(c.right - c.left, across(phone ? 13 : 11, itemText, phone ? 18 : 16, 13), "day circle's size", 0.6);
    });
  }
}

async function theme(page: Page, id: 'midnight' | 'sage') {
  await page.goto(BASE);
  await page.getByTestId('tab-reminders').click();
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  await page.getByTestId(`theme-${id}`).click();
  await page.waitForTimeout(1_500); // the debounced save
}

for (const width of [390, 1280]) {
  test(`list pages at ${width} wide: indents, circles and sizes`, async ({ browser }) => {
    test.setTimeout(420_000);
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 420, height: 900 }, baseURL: BASE });
    await context.route('**/*.js', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replaceAll('fontScale:1', 'fontScale:(window.__fontScale||1)') });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const user = uniqueUser('ll');
    await enroll(page, user);
    await fill(page, user);
    await partnerOf(browser, page, user);
    await page.setViewportSize({ width, height: width < 900 ? 844 : 820 });
    for (const colors of SHOTS ? (['midnight', 'sage'] as const) : (['midnight'] as const)) {
      if (SHOTS) await theme(page, colors);
      for (const scale of colors === 'midnight' && !LOOK ? SCALES : [1]) {
        await page.addInitScript((s) => { (window as unknown as { __fontScale: number }).__fontScale = s; }, scale);
        await pages(page, width < 900, scale, async (name) => {
          if (!SHOTS) return;
          const dir = join(SHOTS, `${width}-${colors}`);
          mkdirSync(dir, { recursive: true });
          await page.screenshot({ path: join(dir, `${name}${scale === 1 ? '' : `-x${scale}`}.png`) });
        });
      }
    }
    await context.close();
  });
}

test('habits on a 375 phone: a long section name takes two lines beside its +, and habit names stay whole', async ({ browser }) => {
  test.setTimeout(180_000);
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 420, height: 900 }, baseURL: BASE });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const user = uniqueUser('llh');
  await enroll(page, user);
  const token = await bearer(page.request, user);
  let have: Rec[] = [];
  await expect.poll(async () => { have = await sync(page, token, []); return have.some((r) => r.type === 'habitsection'); }, { timeout: 20_000 }).toBe(true);
  const short = have.find((r) => r.type === 'habitsection')!;
  const long = 'Mind, body and everything in between, every single day';
  const rec = (type: string, payload: Record<string, unknown>) => ({ id: rid(type.slice(0, 2)), type, updated: Date.now(), payload });
  const section = rec('habitsection', { ...short.payload, name: long, ord: 'z1' });
  await sync(page, token, [section,
    rec('habit', { name: 'Stretching', sectionId: short.id, ord: 'a0' }),
    rec('habit', { name: 'Journaling', sectionId: section.id, ord: 'a0' })]);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(BASE);
  await page.getByTestId('tab-habits').click({ timeout: 20_000 });
  await expect(page.getByTestId(`hsec-name-${long}`)).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);

  const name = page.getByTestId(`hsec-name-${long}`).locator('div[dir]');
  const line = await name.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
  expect((await name.boundingBox())!.height / line, 'lines of the long name').toBeCloseTo(2, 0);
  const add = (await page.getByTestId(`habit-add-${long}`).boundingBox())!;
  expect(add.x + add.width, 'the + on the screen').toBeLessThanOrEqual(375);
  expect((await name.boundingBox())!.x + (await name.boundingBox())!.width, 'the name stops before its +').toBeLessThanOrEqual(add.x);
  // The taller pill keeps the corner radius of the one-line pill beside it.
  const radius = (n: string) => page.getByTestId(`hsec-wash-${n}`).evaluate((el) => ({
    radius: parseFloat(getComputedStyle(el).borderTopLeftRadius), height: el.getBoundingClientRect().height }));
  const two = await radius(long), one = await radius(String(short.payload.name));
  expect(two.radius).toBe(one.radius);
  expect(one.radius, 'one line is fully round').toBeGreaterThanOrEqual(one.height / 2 - 0.5);

  // No habit word is broken between two lines.
  const broken = await page.getByTestId('habit-name').evaluateAll((els) => els.flatMap((el) => {
    const node = el.firstChild!, range = document.createRange(), found: string[] = [];
    for (const word of (node.textContent ?? '').matchAll(/\S+/g)) {
      range.setStart(node, word.index!);
      range.setEnd(node, word.index! + word[0].length);
      if (range.getClientRects().length > 1) found.push(word[0]);
    }
    return found;
  }));
  expect(broken).toEqual([]);
  await context.close();
});
