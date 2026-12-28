import { expect, test, type Page } from '@playwright/test';
import { bearer, sessionBearer } from './account';
import { pageWait } from './clock';
import { LONG_FOLDER, LONG_NOTE, LONG_SECTION, enlarge, navCurrent, navRow, seedNavigator } from './navhelpers';
import { partnerOf, sync } from './partner';
import { API } from './port';

/**
 * The sidebar's navigator on Reminders and Notes (the owner, 2026-12-27: "that space gets used as a navigator that shows
 * folders/sections in reminders ... also mockup notes"). What it lists and which section counts as in view are core's
 * (packages/core/test/navigator.test.ts); this drives the drawn one beside a list long enough to scroll.
 */
const WIDE = { width: 1440, height: 900 };

/** How far a section's or a folder's head stands under the top of the page's list. */
const headAt = (page: Page, id: string) => page.getByTestId(id).evaluate((el) => {
  let p = el.parentElement!;
  while (!['auto', 'scroll'].includes(getComputedStyle(p).overflowY)) p = p.parentElement!;
  return Math.round(el.getBoundingClientRect().top - p.getBoundingClientRect().top);
});
/** At rest, a jump leaves its target 10 under the edge; a section's head stands 6 further in on Reminders, 4 on Notes. */
const landed = (page: Page, id: string, y: number) => expect.poll(() => headAt(page, id), { message: `${id} under the list's top` }).toBe(y);
const wheelList = async (page: Page, dy: number) => {
  const box = (await page.getByTestId('wide-main').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, dy);
};
const whole = async (page: Page) => {
  const nav = (await page.getByTestId('wide-navigator').boundingBox())!;
  const row = (await navCurrent(page).boundingBox())!;
  return row.y >= nav.y && row.y + row.height <= nav.y + nav.height;
};

test('Reminders: the folders and sections of the list, a click scrolls to one, and the one in view is marked', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize(WIDE);
  await seedNavigator(page);
  const navigator = page.getByTestId('wide-navigator');

  // Counts of what is open; none for an empty section; a folder the list hides is not here.
  await expect(navRow(page, 'nav-folder', LONG_FOLDER)).toHaveText(`${LONG_FOLDER}23`);
  await expect(navRow(page, 'nav-section', LONG_SECTION)).toHaveText(`${LONG_SECTION}14`);
  await expect(navRow(page, 'nav-section', 'Someday')).toHaveText('Someday');
  await expect(navigator.getByText('Put away')).toHaveCount(0);
  await expect(navigator.getByText('Old things')).toHaveCount(0);
  await expect(navigator.getByTestId('nav-section-fold'), 'a section of reminders has nothing to open').toHaveCount(0);
  const looks = await navigator.evaluate((el) => {
    const one = (id: string) => { const r = [...el.querySelectorAll(`[data-testid="${id}"]`)].find((x) => /\d$/.test(x.textContent!))!; const t = [...r.querySelectorAll('div[dir]')]; return { h: r.getBoundingClientRect().height, sizes: [t[0]!, t.at(-1)!].map((x) => getComputedStyle(x).fontSize), weight: getComputedStyle(t[0]!).fontWeight, ring: getComputedStyle(r).outlineOffset }; };
    return [one('nav-folder'), one('nav-section')];
  });
  expect(looks[0]).toEqual({ h: 34, sizes: ['17px', '14px'], weight: '600', ring: '-2px' });
  // Its button, and so its ring, runs the whole row: starting at the words it would cut them.
  const [heading, square] = await navRow(page, 'nav-folder', 'Work').evaluate((el) => [el, el.firstElementChild!].map((x) => x.getBoundingClientRect().x));
  expect(square! - heading!).toBe(20);
  expect(looks[1]!.sizes).toEqual(['16px', '14px']);
  // Long names end in an ellipsis inside the sidebar.
  expect(await navigator.evaluate((el) => [...el.querySelectorAll('*')].filter((x) => x.getBoundingClientRect().right > el.getBoundingClientRect().right + 0.5).length)).toBe(0);

  // The first section is in view until the list moves.
  await expect(navCurrent(page)).toHaveCount(1);
  const first = await navCurrent(page).textContent();
  await navRow(page, 'nav-section', 'This sprint').click();
  await expect(navCurrent(page), 'marked at once').toHaveText('This sprint12');
  await landed(page, 'head-sec-This sprint', 16);
  await expect(navCurrent(page)).toHaveText('This sprint12');
  await expect(navRow(page, 'nav-section', 'This sprint')).toBeFocused();
  await expect(navCurrent(page).locator('div[dir]').first()).toHaveCSS('font-weight', '600');

  // An empty section is short: the next one stands close under it and must not take the mark.
  await navRow(page, 'nav-section', 'Someday').click();
  await landed(page, 'head-sec-Someday', 16);
  await page.waitForTimeout(1200);
  await expect(navCurrent(page)).toHaveText('Someday');

  // Scrolling moves the mark, there and back, and draws nothing in the list again.
  // The app's own sync draws the list too, every 30 s: a go that met one is followed by a second, which cannot.
  for (let go = 1; go <= 2; go++) {
    await page.evaluate(() => {
      const w = window as unknown as { __drawn: number };
      w.__drawn = 0;
      // React hands an element new props each time the screen that made it renders, whether or not they come out the same.
      const props = () => [...document.querySelectorAll('[data-testid="wide-main"] [data-testid^="head-sec-"]')].map((el) => (el as unknown as Record<string, unknown>)[Object.keys(el).find((k) => k.startsWith('__reactProps$'))!]);
      const before = props();
      Object.assign(window, { __same: () => before.length > 8 && before.every(Boolean) && props().every((x, i) => x === before[i]) });
      new MutationObserver((all) => { w.__drawn += all.length; }).observe(document.querySelector('[data-testid="wide-main"]')!, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) { await wheelList(page, 120); await pageWait(page, 60); seen.add((await navCurrent(page).textContent())!); }
    expect(seen.size, 'the mark passed through sections on the way').toBeGreaterThan(1);
    await wheelList(page, -20_000);
    await expect(navCurrent(page)).toHaveText(first!);
    const { drawn, same } = await page.evaluate(() => { const w = window as unknown as { __drawn: number; __same: () => boolean }; return { drawn: w.__drawn, same: w.__same() }; });
    if (go === 1 && (drawn > 0 || !same)) continue;
    expect(drawn, 'changes to the list while it scrolled').toBe(0);
    expect(same, 'the list was never rendered again').toBe(true);
    break;
  }
  // And that check can tell: a tick does render it.
  await page.getByTestId('rem-row').first().getByTestId('tick').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __same: () => boolean }).__same())).toBe(false);

  // The last section cannot come to the top; it is marked all the same, and stays so until the list is scrolled.
  await navRow(page, 'nav-section', 'Bookings').click();
  await expect(page.getByTestId('head-sec-Bookings')).toBeInViewport({ ratio: 1 });
  await page.waitForTimeout(1300);
  await expect(navCurrent(page)).toHaveText('Bookings2');
  // A row ticked away moves the list's end, and not the mark.
  await page.getByTestId('rem-row').filter({ hasText: 'Before item 11' }).getByTestId('tick').click();
  await expect(navRow(page, 'nav-section', 'Before the trip')).toHaveText('Before the trip10');
  await expect(page.getByTestId('rem-row').filter({ hasText: 'Before item 11' })).toHaveCount(0, { timeout: 10_000 });
  await page.waitForTimeout(300);
  await expect(navCurrent(page)).toHaveText('Bookings2');
  await wheelList(page, -300);
  await expect(navCurrent(page)).not.toHaveText('Bookings2');

  // The same when the scroll takes long, as on a busy machine.
  await page.evaluate(() => {
    const node = document.querySelector('[data-testid="head-sec-Bookings"]')!;
    let list = node.parentElement!;
    while (!['auto', 'scroll'].includes(getComputedStyle(list).overflowY)) list = list.parentElement!;
    const slow = (to: ScrollToOptions) => {
      const from = list.scrollTop; const end = Math.min(to.top!, list.scrollHeight - list.clientHeight); const start = performance.now();
      const step = () => { const part = Math.min(1, (performance.now() - start) / 2500); list.scrollTop = from + (end - from) * part; if (part < 1) setTimeout(step, 16); else list.dataset.over = '1'; };
      step();
    };
    list.scrollTop = 0;
    Object.assign(list, { scroll: slow });
  });
  await expect(navCurrent(page)).toHaveText(first!);
  await navRow(page, 'nav-section', 'Bookings').click();
  await expect(page.locator('[data-over="1"]')).toHaveCount(1, { timeout: 15_000 });
  await page.waitForTimeout(1300);
  await expect(navCurrent(page)).toHaveText('Bookings2');
  await page.evaluate(() => { const list = document.querySelector('[data-over="1"]') as unknown as Record<string, unknown>; delete list.scroll; });

  // Once it has landed the list is the reader's again, with no wait. (During its own smooth scroll the browser takes no wheel.)
  await navRow(page, 'nav-section', 'This sprint').click();
  await landed(page, 'head-sec-This sprint', 16);
  await wheelList(page, -20_000);
  await expect(navCurrent(page)).toHaveText(first!);
  expect(errors).toEqual([]);
});

test('Reminders: folding is the navigator\'s own, a jump unfolds the list, and a tick is counted', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize(WIDE);
  await seedNavigator(page);
  const fold = (name: string) => page.getByRole('button', { name, exact: true });

  // Folding here leaves the list alone, and is remembered.
  await fold('Fold Work').click();
  await expect(navRow(page, 'nav-section', 'This sprint')).toHaveCount(0);
  await expect(page.getByTestId('head-sec-This sprint')).toHaveCount(1);
  await expect(fold('Unfold Work')).toBeFocused();
  await page.reload();
  await expect(navRow(page, 'nav-folder', 'Travel')).toBeVisible({ timeout: 20_000 });
  await expect(navRow(page, 'nav-section', 'This sprint')).toHaveCount(0);
  await fold('Unfold Work').press('Enter');
  await expect(navRow(page, 'nav-section', 'This sprint')).toHaveCount(1);

  // Folding in the list leaves the navigator alone. A folder's name goes to it as it is; a section inside unfolds it.
  await page.getByTestId('foldfold-Travel').click();
  await expect(page.getByTestId('head-sec-Bookings')).toHaveCount(0);
  await expect(navRow(page, 'nav-section', 'Bookings')).toHaveCount(1);
  await navRow(page, 'nav-folder', 'Work').click();
  await landed(page, 'head-fold-Work', 10);
  await expect(navCurrent(page)).toHaveText('This sprint12');
  await navRow(page, 'nav-folder', 'Travel').click();
  await expect(navCurrent(page)).toHaveText('Before the trip11');
  await expect(page.getByTestId('head-sec-Bookings')).toHaveCount(0);
  await navRow(page, 'nav-section', 'Before the trip').click();
  await expect(page.getByTestId('head-sec-Before the trip')).toBeInViewport({ ratio: 1 });
  await expect(navCurrent(page)).toHaveText('Before the trip11');

  await navRow(page, 'nav-section', 'This sprint').click();
  await landed(page, 'head-sec-This sprint', 16);
  await page.getByTestId('rem-row').filter({ hasText: 'This item 1' }).first().getByTestId('tick').click();
  await expect(navRow(page, 'nav-section', 'This sprint')).toHaveText('This sprint11');
  await expect(navRow(page, 'nav-folder', 'Work')).toHaveText('Work22');

  // The rainbow menu decides what is listed.
  await page.getByTestId('pick-reminders').click();
  await page.locator('[aria-modal="true"]').getByText('Work', { exact: true }).click();
  await expect(page.getByTestId('nav-folder')).toHaveCount(1);
  await expect(page.getByTestId('nav-section')).toHaveCount(3);
});

test('Reminders: by keyboard, from a search, and in a sidebar too short for it', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1180, height: 560 });
  await seedNavigator(page);

  // Tab goes from the last section button into the navigator, row by row.
  await page.getByTestId('tab-habits').focus();
  const stops: string[] = [];
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); stops.push(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '')); }
  expect(stops.slice(0, 2)).toEqual(['nav-folder-fold', 'nav-folder']);
  expect(stops).toContain('nav-section');
  await navRow(page, 'nav-section', 'Waiting on others').focus();
  await page.keyboard.press('Enter');
  await landed(page, 'head-sec-Waiting on others', 16);
  await expect(navRow(page, 'nav-section', 'Waiting on others')).toBeFocused();
  await expect(navCurrent(page)).toHaveText('Waiting on others8');

  // The marked row is brought into view in the navigator, which the buttons above do not move for.
  const button = await page.getByTestId('tab-habits').boundingBox();
  await wheelList(page, 20_000);
  await expect(navCurrent(page)).toHaveText(/^(Before the trip|Bookings)/);
  await expect.poll(() => whole(page)).toBe(true);
  await wheelList(page, -20_000);
  await expect(navCurrent(page)).not.toHaveText(/^(Before the trip|Bookings)/);
  await expect.poll(() => whole(page)).toBe(true);
  expect(await page.getByTestId('tab-habits').boundingBox()).toEqual(button);

  // A search's results stand over the list; a jump puts them away.
  await page.getByTestId('wide-search').fill('sprint');
  await expect(page.getByTestId('wide-search-results')).toBeVisible();
  await navRow(page, 'nav-section', 'Later').click();
  await expect(page.getByTestId('wide-search-results')).toHaveCount(0);
  await landed(page, 'head-sec-Later', 16);
  await expect(navCurrent(page)).toHaveText('Later3');

  // Another section's navigator is its own; Habits has none, and its button is clear in a very short window.
  await page.getByTestId('tab-habits').click();
  await expect(page.getByTestId('nav-folder')).toHaveCount(0);
  await expect(page.getByTestId('tab-habits')).toBeFocused();
  await page.setViewportSize({ width: 1180, height: 300 });
  const last = (await page.getByTestId('tab-habits').boundingBox())!;
  const nav = (await page.getByTestId('wide-navigator').boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual(nav.y);
  await expect(page.getByTestId('tab-habits')).toBeInViewport({ ratio: 1 });
});

test('Reminders: a folded folder is marked for its section, and the focus outlives the row it is on', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize(WIDE);
  const user = await seedNavigator(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });

  // Folded, the folder stands for the section in view; unfolded, the section has the mark back.
  await navRow(page, 'nav-section', 'Waiting on others').click();
  await landed(page, 'head-sec-Waiting on others', 16);
  const fill = await navCurrent(page).evaluate((el) => getComputedStyle(el).backgroundColor);
  await button('Fold Work').click();
  await expect(navCurrent(page)).toHaveCount(1);
  await expect(navCurrent(page)).toHaveText('Work23');
  await expect(navCurrent(page)).toHaveCSS('background-color', fill);
  await wheelList(page, -20_000);
  await expect(navCurrent(page), 'and gives it up as the list scrolls on').toHaveAttribute('data-testid', 'nav-section');
  await navRow(page, 'nav-folder', 'Work').click();
  await expect(navCurrent(page)).toHaveText('Work23');
  await button('Unfold Work').click();
  await expect(navCurrent(page)).toHaveText('This sprint12');

  // Another device deletes the focused section: the next row takes the focus. Then its folder: a row that is left.
  const token = await bearer(page.request, user);
  const have = await sync(page, token, []);
  const gone = async (id: string) => { const r = have.find((x) => x.id === id)!; await sync(page, token, [{ ...r, updated: Date.now(), deleted: true }]); };
  await navRow(page, 'nav-section', 'Waiting on others').focus();
  await gone('navrsec11');
  await expect(navRow(page, 'nav-section', 'Waiting on others')).toHaveCount(0, { timeout: 40_000 });
  await expect(navRow(page, 'nav-section', 'Later')).toBeFocused();
  // One that goes while the focus is elsewhere takes nothing with it.
  await page.getByTestId('wide-search').focus();
  await gone('navrsec02');
  await expect(navRow(page, 'nav-section', 'Someday')).toHaveCount(0, { timeout: 40_000 });
  await expect(page.getByTestId('wide-search')).toBeFocused();
  // Nothing left to list: the section's own button.
  await navRow(page, 'nav-section', 'Later').focus();
  const prefs = (await sync(page, token, [])).find((r) => r.id === 'prefs_reminders')!;
  await sync(page, token, [{ ...prefs, updated: Date.now(), payload: { ...prefs.payload, lastView: 'all', hidden: have.filter((r) => r.type === 'folder').map((r) => r.id) } }]);
  await expect(page.getByTestId('nav-folder')).toHaveCount(0, { timeout: 40_000 });
  await expect(page.getByTestId('tab-reminders')).toBeFocused();
});

test('the navigator\'s arrows stand beside their names at a larger text', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize(WIDE);
  await seedNavigator(page);
  await page.getByTestId('tab-notes').click();
  await expect(page.getByTestId('nav-section-fold').first()).toBeVisible();
  for (const scale of [1, 2]) {
    await enlarge(page, scale);
    const rows = await page.getByTestId('wide-navigator').evaluate((el) => [...el.querySelectorAll('[data-testid$="-fold"]')].map((arrow) => {
      const mid = (x: Element) => { const r = x.getBoundingClientRect(); return r.y + r.height / 2; };
      const name = arrow.nextElementSibling!.querySelector('div[dir]')!;
      return { tall: arrow.parentElement!.getBoundingClientRect().height, off: Math.abs(mid(arrow.querySelector('svg')!) - mid(name)) };
    }));
    expect(rows.length).toBeGreaterThan(6);
    expect(Math.max(...rows.map((r) => r.off)), `arrow and name at ${scale}x`).toBeLessThanOrEqual(0.5);
    expect(rows[0]!.tall).toBe(scale === 1 ? 34 : 48);
  }
});

test('Notes: a section opens to its notes, a note opens from there and is marked, and a section goes back to the list', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize(WIDE);
  await seedNavigator(page);
  await page.getByTestId('tab-notes').click();
  const navigator = page.getByTestId('wide-navigator');
  const show = (name: string) => page.getByRole('button', { name: `Show notes in ${name}`, exact: true });
  const hide = (name: string) => page.getByRole('button', { name: `Hide notes in ${name}`, exact: true });

  await expect(navRow(page, 'nav-folder', 'Work')).toHaveText('Work23');
  await expect(navigator.getByText('Put away')).toHaveCount(0);
  await expect(page.getByTestId('nav-note'), 'sections start closed').toHaveCount(0);
  await expect(show('Someday'), 'nothing to show in an empty one').toHaveCount(0);

  // Its name goes to it, its arrow opens it.
  await navRow(page, 'nav-section', 'Waiting on others').click();
  await landed(page, 'head-sec-Waiting on others', 14);
  await expect(page.getByTestId('nav-note')).toHaveCount(0);
  await show('Waiting on others').click();
  await expect(page.getByTestId('nav-note')).toHaveCount(8);
  await expect(navCurrent(page)).toHaveText('Waiting on others8');

  // A note opens to read, the focus stays on its row, and it alone is marked.
  await navRow(page, 'nav-note', 'Waiting item 3').click();
  await expect(page.getByTestId('note-title')).toHaveValue('Waiting item 3');
  await expect(page.getByTestId('note-body-edit')).toHaveCount(0);
  await expect(navCurrent(page)).toHaveCount(1);
  await expect(navCurrent(page)).toHaveText('Waiting item 3');
  const fill = await navCurrent(page).evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect(navRow(page, 'nav-note', 'Waiting item 3')).toBeFocused();
  // On to the next by keyboard.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('note-title')).toHaveValue('Waiting item 4');
  await expect(navRow(page, 'nav-note', 'Waiting item 4')).toBeFocused();
  // A new title is the row's.
  await page.getByTestId('note-title').fill('Waiting for the plumber');
  await expect(navCurrent(page)).toHaveText('Waiting for the plumber');
  // Its folder folded, the heading wears the mark, and gives it back.
  await page.getByRole('button', { name: 'Fold Work', exact: true }).click();
  await expect(navCurrent(page)).toHaveCount(1);
  await expect(navCurrent(page)).toHaveText('Work23');
  await expect(navCurrent(page)).toHaveAttribute('data-testid', 'nav-folder');
  expect(await navCurrent(page).evaluate((el) => getComputedStyle(el).backgroundColor), 'the fill of a marked row').toBe(fill);
  await page.getByRole('button', { name: 'Unfold Work', exact: true }).click();
  await expect(navCurrent(page)).toHaveCount(1);
  await expect(navCurrent(page)).toHaveText('Waiting for the plumber');
  // Folded away by hand, it stays away while the note is open.
  await hide('Waiting on others').click();
  await expect(page.getByTestId('nav-note')).toHaveCount(0);

  // A section from an open note: back on the list, at that section, the navigator where it was.
  await navRow(page, 'nav-section', 'Before the trip').click();
  await expect(page.getByTestId('note-title')).toHaveCount(0);
  await expect(page.getByTestId('head-sec-Before the trip')).toBeInViewport({ ratio: 1 });
  await expect(navCurrent(page)).toHaveText('Before the trip11');
  await expect(navRow(page, 'nav-section', 'Before the trip')).toBeFocused();
  await page.waitForTimeout(1200);
  await expect(navCurrent(page)).toHaveText('Before the trip11');

  // Opened from the list, a note opens its folder and section here and comes into view.
  await page.getByRole('button', { name: `Fold ${LONG_FOLDER}`, exact: true }).click();
  await wheelList(page, -20_000);
  await page.getByTestId('note-row').filter({ hasText: `${LONG_NOTE} 00` }).click();
  await expect(navCurrent(page)).toHaveText(`${LONG_NOTE} 00`);
  await expect.poll(() => whole(page)).toBe(true);
  await page.getByTestId('note-back').click();
  await expect(page.getByTestId('note-row').first()).toBeVisible();
  await expect(navCurrent(page), 'the list is back at its top').toHaveCount(1);
  await expect(navCurrent(page)).toHaveAttribute('data-testid', 'nav-section');
  expect(errors).toEqual([]);
});

test("Notes: MealMind's recipes are listed under their hat, open their reader, and unfold the group they are in", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize(WIDE);
  await seedNavigator(page);
  const updated = Date.now();
  const folder = { name: 'Recipes', color: '#7dc2ed', ord: 'V', app: 'notes' };
  const res = await page.request.post(API, {
    headers: { Authorization: `Bearer ${await sessionBearer(page)}` },
    data: { action: 'sync', space: 'chef', cursor: 0, changes: [
      { id: 'cf0000000001', type: 'folder', updated, payload: folder },
      { id: 'cs0000000001', type: 'section', updated, payload: { name: 'Pasta', folderId: 'cf0000000001', ord: 'V' } },
      { id: 'cn0000000001', type: 'note', updated, payload: { title: 'Cacio e Pepe', body: 'Pecorino.', date: null, folderId: 'cf0000000001', sectionId: 'cs0000000001', ord: 'V' } },
    ] },
  });
  expect((await res.json()).ok).toBe(true);
  await page.reload();
  await page.getByTestId('tab-notes').click();
  await expect(navRow(page, 'nav-folder', 'Recipes')).toBeVisible({ timeout: 20_000 });
  await expect(navRow(page, 'nav-folder', 'Recipes').getByLabel('From MealMind')).toBeVisible();
  await page.getByTestId('foldfold-chef-Recipes').click();
  await page.getByTestId('chef-group-fold').click();
  await expect(page.getByTestId('head-sec-chef-Pasta')).toHaveCount(0);
  await navRow(page, 'nav-section', 'Pasta').click();
  await expect(page.getByTestId('head-sec-chef-Pasta')).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Show notes in Pasta' }).click();
  await navRow(page, 'nav-note', 'Cacio e Pepe').click();
  await expect(page.getByTestId('chef-note-view')).toBeVisible();
  await expect(navCurrent(page)).toHaveText('Cacio e Pepe');
  await navRow(page, 'nav-section', 'Pasta').click();
  await expect(page.getByTestId('chef-note-view')).toHaveCount(0);
  await expect(page.getByTestId('head-sec-chef-Pasta')).toBeInViewport({ ratio: 1 });
});

test("a partner's folders are listed when the list shows them, and alone on their own page", async ({ page, browser }) => {
  test.setTimeout(150_000);
  await page.setViewportSize(WIDE);
  const user = await seedNavigator(page);
  await partnerOf(browser, page, user);
  await page.getByTestId('tab-reminders').click();
  const theirs = 'Everything the two of us still have to sort out before the holidays';
  await expect(navRow(page, 'nav-section', theirs)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('nav-folder').filter({ hasText: /^Reminders@?llb/ }), 'whose it is').toHaveCount(1);
  await navRow(page, 'nav-section', theirs).click();
  await expect(page.getByTestId(`shared-secfold-${theirs}`)).toBeInViewport({ ratio: 1 });
  await expect(navCurrent(page)).toHaveText(theirs);

  await page.getByTestId('pick-reminders').click();
  await page.getByTestId('pick-shared-Reminders').click();
  await expect(page.getByTestId('nav-folder')).toHaveCount(1);
  await expect(page.getByTestId('nav-section')).toHaveCount(2);
  await navRow(page, 'nav-section', theirs).click();
  await expect(navCurrent(page)).toHaveText(theirs);

  // Their notes: a title opens it in its folder's page, and a section leaves it.
  await page.getByTestId('tab-notes').click();
  const letters = 'Letters and lists we keep meaning to finish writing together';
  await expect(navRow(page, 'nav-section', letters)).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('pick-notes').click();
  await page.locator('[aria-modal="true"]').getByTestId(/^pick-shared-/).click();
  await page.getByTestId(`shared-secadd-${letters}`).click();
  await page.getByTestId('shared-note-title').fill('Holiday letter');
  await page.getByTestId('shared-note-title').press('Enter');
  await expect(navCurrent(page)).toHaveText('Holiday letter', { timeout: 15_000 });
  await navRow(page, 'nav-section', letters).click();
  await expect(page.getByTestId('shared-note-title')).toHaveCount(0);
  await page.getByTestId('pick-notes').click();
  await page.getByTestId('pick-all').click();
  await expect(navRow(page, 'nav-folder', 'Travel')).toBeVisible();
  await navRow(page, 'nav-note', 'Holiday letter').click();
  await expect(page.getByTestId('shared-note-title')).toHaveValue('Holiday letter');
  await expect(navCurrent(page)).toHaveText('Holiday letter');
});
