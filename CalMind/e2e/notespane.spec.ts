import { expect, test, type Page } from '@playwright/test';
import { bearer, enroll, uniqueUser } from './account';
import { pageWait } from './clock';
import { cardBoxes, comingUp, enterQuick, settle, signup } from './panehelpers';
import { API } from './port';

/**
 * Notes at desktop width has the right pane the Calendar and Reminders have
 * (the owner, 2026-12-27: "lets add the right sidebar too and make sure that
 * works with everythign"): the Add card, set to a note, and Recently edited,
 * the five notes of the list written last. It stays while a note is open. The
 * rule for which notes those are is core's (packages/core/test/recentnotes.test.ts).
 */
const WIDE = { width: 1440, height: 900 };
const IDS = ['notes-pane-add', 'notes-pane-recent'];
const DAY = 86_400_000;
const LONG = 'A long note title about everything we talked over at the kitchen table last week and mean to do';

type Change = { id: string; type: string; updated: number; payload: Record<string, unknown> };

/** Seven notes in two folders, written over the last weeks, straight into the account. */
async function seed(page: Page) {
  const user = uniqueUser('np');
  await enroll(page, user);
  const token = await bearer(page.request, user);
  const sync = async (changes: unknown[]) => {
    const r = await (await page.request.post(API, { headers: { Authorization: `Bearer ${token}` }, data: { action: 'sync', cursor: 0, changes } })).json();
    expect(r.ok).toBeTruthy();
    return (r.changes ?? []) as Change[];
  };
  let have: Change[] = [];
  const folder = () => have.find((r) => r.type === 'folder' && r.payload.app === 'notes');
  await expect.poll(async () => { have = await sync([]); return have.some((r) => r.type === 'section' && r.payload.folderId === folder()?.id); }, { timeout: 20_000 }).toBe(true);
  const f1 = folder()!.id;
  const s1 = have.find((r) => r.type === 'section' && r.payload.folderId === f1)!.id;
  // Noon, so a day back is always the calendar day before.
  const noon = new Date(); noon.setHours(12, 0, 0, 0);
  const at = (days: number) => (days === 0 ? Date.now() - 1000 : noon.getTime() - days * DAY);
  const note = (id: string, title: string, days: number, folderId: string, sectionId: string) =>
    ({ id, type: 'note', updated: at(days), deleted: false, payload: { title, body: `Body of ${title}`, date: null, folderId, sectionId, ord: id } });
  await sync([
    { id: 'npfolder0002', type: 'folder', updated: at(30), deleted: false, payload: { name: 'Recipes', color: '#e08a3c', ord: 'zz', app: 'notes' } },
    { id: 'npsection002', type: 'section', updated: at(30), deleted: false, payload: { name: 'Soups', folderId: 'npfolder0002', ord: 'a' } },
    note('npnote000001', 'Packing list', 0, f1, s1),
    note('npnote000002', LONG, 1, f1, s1),
    note('npnote000003', 'Onion soup', 2, 'npfolder0002', 'npsection002'),
    note('npnote000004', 'Gift ideas', 3, f1, s1),
    note('npnote000005', 'Paint colours', 4, f1, s1),
    note('npnote000006', 'Book club', 5, f1, s1),
    note('npnote000007', 'Old plans', 400, f1, s1),
  ]);
  await page.reload();
  await page.getByTestId('tab-notes').click();
  await expect(page.getByTestId('note-row')).toHaveCount(7, { timeout: 20_000 });
}

const rows = (page: Page) => page.getByTestId('notes-pane-recent').getByTestId('notes-pane-row');
const titles = (page: Page) => rows(page).evaluateAll((els) => els.map((el) => el.children[1]!.textContent));

test('Add note and Recently edited stand beside the list, and stay beside an open note', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize(WIDE);
  await seed(page);

  const rest = page.getByTestId('wide-rest');
  await expect(rest.getByTestId('notes-pane-add').getByTestId('quick-add')).toBeVisible();
  await expect(page.getByTestId('wide-main').getByTestId('quick-add')).toHaveCount(0);
  await expect(page.getByTestId('notes-pane-add-head')).toHaveText('Add note');
  await expect(page.getByTestId('quick-kind-note')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('quick-dest')).toContainText(' · ');
  await expect(comingUp(page)).toHaveCount(0);
  await expect(page.getByTestId('notes-pane-recent-head')).toHaveText('Recently edited');

  // Five, newest first, with when each was written.
  expect(await titles(page)).toEqual(['Packing list', LONG, 'Onion soup', 'Gift ideas', 'Paint colours']);
  await expect(rows(page).nth(0)).toContainText('Today');
  await expect(rows(page).nth(1)).toContainText('Yesterday');
  const two = new Date(Date.now() - 2 * DAY).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  await expect(rows(page).nth(2)).toContainText(two);
  // The cards stack 12 apart, and no row runs past its card.
  await settle(page, IDS);
  const resting = await cardBoxes(page, IDS);
  expect(Math.round(resting['notes-pane-recent']!.y - resting['notes-pane-add']!.y - resting['notes-pane-add']!.height)).toBe(12);
  for (const box of await rows(page).evaluateAll((els) => els.map((el) => [el.scrollWidth - el.clientWidth, el.getBoundingClientRect().height]))) {
    expect(box[0]).toBeLessThanOrEqual(0);
    expect(box[1]).toBeGreaterThanOrEqual(34);
  }

  // A click opens the note to read, not to type in; the pane has not moved, and the row is marked.
  const current = page.getByTestId('notes-pane-recent').locator('[aria-current="true"]');
  await expect(current).toHaveCount(0);
  await rows(page).nth(1).click();
  await expect(page.getByTestId('note-title')).toHaveValue(LONG);
  await expect(page.getByTestId('note-body-edit')).toHaveCount(0);
  await expect(current).toHaveCount(1);
  await expect(current).toContainText(LONG);
  expect(await cardBoxes(page, IDS)).toEqual(resting);
  expect(await titles(page), 'opening is not editing').toEqual(['Packing list', LONG, 'Onion soup', 'Gift ideas', 'Paint colours']);
  await expect(rows(page).nth(1), 'the row keeps the focus').toBeFocused();

  // Straight on to another, by keyboard; then Back is the list.
  await rows(page).nth(2).press('Enter');
  await expect(page.getByTestId('note-title')).toHaveValue('Onion soup');
  await expect(current).toContainText('Onion soup');
  // Typing in it brings it to the top, title and all.
  await page.getByTestId('note-title').fill('Onion soup for six');
  await expect.poll(() => titles(page)).toEqual(['Onion soup for six', 'Packing list', LONG, 'Gift ideas', 'Paint colours']);
  await expect(rows(page).first()).toContainText('Today');
  await page.getByTestId('note-back').click();
  await expect(page.getByTestId('note-row')).toHaveCount(7);
  await expect(current).toHaveCount(0);

  // A folder the list does not show is not in the card either.
  await page.getByTestId('pick-notes').click();
  await page.locator('[aria-modal="true"]').getByText('Recipes', { exact: true }).click();
  await expect.poll(() => titles(page)).toEqual(['Onion soup for six']);
  expect(errors).toEqual([]);
});

test('a note added from the pane opens, and its Back is the list; a search gives way to a recent note', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize(WIDE);
  await seed(page);
  await page.getByTestId('quick-add').fill('Garden plan');
  await enterQuick(page.getByTestId('quick-add'));
  await expect(page.getByTestId('note-title')).toHaveValue('Garden plan');
  await expect.poll(async () => (await titles(page))[0]).toBe('Garden plan');
  // Back used to leave for the tab open before Notes.
  await page.getByTestId('note-back').click();
  await expect(page.getByTestId('note-row')).toHaveCount(8);

  await page.getByTestId('wide-search').fill('club');
  await expect(page.getByTestId('wide-search-results')).toBeVisible();
  await rows(page).filter({ hasText: 'Gift ideas' }).click();
  await expect(page.getByTestId('wide-search-results')).toHaveCount(0);
  await expect(page.getByTestId('wide-search')).toHaveValue('');
  await expect(page.getByTestId('note-title')).toHaveValue('Gift ideas');

  // An event from here files and leaves the note open.
  await page.getByTestId('quick-kind-event').click();
  await expect(page.getByTestId('notes-pane-add-head')).toHaveText('Add event');
  await page.getByTestId('quick-add').fill('Dentist 2pm');
  await enterQuick(page.getByTestId('quick-add'));
  await expect(page.getByTestId('note-title')).toHaveValue('Gift ideas');
});

test('leaving edit mode, narrow windows and an account with no notes', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize(WIDE);
  await seed(page);
  // A recent note opened from the list's edit mode ends it.
  const row = (await page.getByTestId('note-row').first().boundingBox())!;
  await page.mouse.move(row.x + 60, row.y + row.height / 2);
  await page.mouse.down();
  await pageWait(page, 650);
  await page.mouse.up();
  const grip = page.getByTestId('note-grip').first(); // always drawn, clear outside edit mode
  await expect(grip).not.toHaveCSS('opacity', '0');
  await rows(page).first().click();
  await page.getByTestId('note-back').click();
  await expect(page.getByTestId('note-row')).toHaveCount(7);
  await expect(grip).toHaveCSS('opacity', '0');

  // No room beside the main pane: no card column, quick add under the top bar.
  await page.setViewportSize({ width: 1179, height: 820 });
  await expect(page.getByTestId('notes-pane-cards')).toHaveCount(0);
  await expect(page.getByTestId('wide-main').getByTestId('quick-add')).toBeVisible();
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(page.getByTestId('wide-rest').getByTestId('quick-add')).toBeVisible();
  await expect(rows(page)).toHaveCount(5);

  // A window too short for five rows: the card scrolls inside itself.
  await page.setViewportSize({ width: 1180, height: 320 });
  await settle(page, IDS);
  const card = (await cardBoxes(page, IDS))['notes-pane-recent']!;
  expect(card.y + card.height).toBeLessThanOrEqual(320 - 12 + 1);
  await rows(page).last().scrollIntoViewIfNeeded();
  await expect(rows(page).last()).toBeInViewport({ ratio: 1 });

  // Nothing written yet: the Add card alone.
  const empty = await page.context().browser()!.newContext({ viewport: WIDE });
  const other = await empty.newPage();
  await enroll(other, uniqueUser('ne'));
  await other.getByTestId('tab-notes').click();
  await expect(other.getByTestId('notes-pane-add')).toBeVisible();
  await expect(other.getByTestId('head-fold-General')).toBeVisible();
  await expect(other.getByTestId('note-row')).toHaveCount(0);
  await expect(other.getByTestId('notes-pane-recent')).toHaveCount(0);
  await empty.close();
});

test('on a phone, Back from a note searched for on Notes still goes to the tab before Notes', async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 900 });
  await signup(page);
  await page.getByTestId('tab-notes').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('note-title').fill('Garden plan');
  await page.getByTestId('note-all').click();
  await page.getByTestId('tab-reminders').click();
  await page.getByTestId('tab-notes').click();
  await expect(page.getByTestId('note-row')).toHaveCount(1);
  await page.getByTestId('topbar-sync').click();
  await page.getByTestId('menu-search').click();
  await page.getByTestId('search-field').fill('garden');
  await page.getByTestId('search-row').click();
  await expect(page.getByTestId('note-title')).toHaveValue('Garden plan');
  await page.getByTestId('note-back').click();
  await expect(page.getByTestId('note-title')).toHaveCount(0);
  await expect(page.getByTestId('pick-reminders'), 'back on Reminders').toBeVisible();
});
