import { expect, test, type Page } from '@playwright/test';
import { LONG_REMINDERS, REM_CARD_IDS, cardBoxes, comingUp, paneOf, seedReminders, settle, signup } from './panehelpers';

/**
 * The Reminders tab at desktop width gets the Calendar's right pane (the owner,
 * 2026-11-28: "add the sidebar from calendar to reminders"): a column of cards
 * on the recessed well beside the list. Quick add moves out of the main column
 * into the Add card (a reminder by default), Today (late, then due today)
 * stands under it, and an open reminder is the editor card under Today (the
 * owner, 2026-12-27, who also dropped Coming up).
 * Below 1180 px nothing changes: quick add under the top bar, and an open
 * reminder over the list. The budget itself is panecards.ts, pinned by
 * apps/app/test/panecards.test.ts and, on the Calendar, e2e/panecards.spec.ts.
 */
const WIDE = { width: 1280, height: 820 };
const NARROW_WIDE = { width: 1100, height: 900 };
const PANE_GAP = 12;

async function toReminders(page: Page) {
  await page.getByTestId('tab-reminders').click();
  await expect(page.getByTestId('rem-pane-cards')).toBeVisible();
}

test('at 1280×820 Reminders has the card column: Add, Today, and the open reminder under them', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize(WIDE);
  await signup(page);
  await toReminders(page);

  // Quick add is the Add card in the pane, set to a reminder; the main column has none.
  const rest = page.getByTestId('wide-rest');
  await expect(rest.getByTestId('rem-pane-add').getByTestId('quick-add')).toBeVisible();
  await expect(page.getByTestId('wide-main').getByTestId('quick-add')).toHaveCount(0);
  await expect(page.getByTestId('quick-kind-reminder')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('rem-pane-add-head')).toHaveText('Add reminder');
  // Nothing dated yet: no resting card to show.
  await expect(page.getByTestId('rem-pane-today')).toHaveCount(0);

  await seedReminders(page);
  await settle(page, REM_CARD_IDS);

  // Today: the two late ones under OVERDUE (oldest first), then today's two.
  const todayCard = page.getByTestId('rem-pane-today');
  await expect(todayCard).toBeVisible();
  await expect(todayCard.getByTestId('rem-today-head-late')).toHaveText('OVERDUE');
  await expect(todayCard.getByTestId('rem-today-head-due')).toHaveText('DUE TODAY');
  await expect(todayCard.getByTestId('rem-today-row')).toHaveCount(4);
  await expect(todayCard.getByTestId('rem-today-row').first()).toContainText(LONG_REMINDERS[0]!);
  await expect(page.getByTestId('rem-pane-today-head')).toContainText('4');
  // A late row's date reads as the list's chip does ("Sat, Nov 28 · 9am"), not a shorter form of its own.
  const lateChip = todayCard.getByTestId('rem-today-row').filter({ hasText: 'Pay the water bill' }).getByTestId('rem-pane-due');
  const listChip = page.getByTestId('rem-row').filter({ hasText: 'Pay the water bill' }).getByTestId('rem-due');
  await expect(lateChip).toHaveText(/^\S+, .+ · 9am$/);
  expect(await lateChip.textContent()).toBe(await listChip.textContent());
  // Under DUE TODAY the day is the heading's, so a row carries its time alone.
  await expect(todayCard.getByTestId('rem-today-row').filter({ hasText: 'Water the plants' }).getByTestId('rem-pane-due')).toHaveCount(0);
  // What is due later is the list's business.
  await expect(todayCard.getByText('Dentist follow-up')).toHaveCount(0);
  await expect(comingUp(page)).toHaveCount(0);

  // The cards stack in order, a gap apart, inside the well.
  const b = await cardBoxes(page, REM_CARD_IDS);
  const well = (await page.getByTestId('rem-pane-cards').boundingBox())!;
  expect(Math.round(b['rem-pane-today']!.y - (b['rem-pane-add']!.y + b['rem-pane-add']!.height))).toBe(PANE_GAP);
  expect(b['rem-pane-today']!.y + b['rem-pane-today']!.height).toBeLessThanOrEqual(well.y + well.height);

  // A row of the list opens its reminder in the editor card, under Today, which has not moved.
  await page.getByTestId('rem-body').filter({ hasText: 'Dentist follow-up' }).click();
  const detail = page.getByTestId('wide-detail');
  await expect(detail.getByTestId('rem-pane-editor')).toBeVisible();
  await expect(page.getByTestId('rem-pane-editor-head')).toHaveText('Editing');
  await expect(detail.getByPlaceholder(/What\?/)).toHaveValue('Dentist follow-up');
  await expect(detail.getByTestId('rem-pane-add')).toBeVisible();
  await settle(page, REM_CARD_IDS);
  await expect(page.getByTestId('rem-pane-today'), 'Today stays beside the form').toBeVisible();
  const e = await cardBoxes(page, REM_CARD_IDS);
  expect(e['rem-pane-today']!.y).toBe(b['rem-pane-today']!.y);
  expect(Math.round(e['rem-pane-editor']!.y - (e['rem-pane-today']!.y + e['rem-pane-today']!.height))).toBe(PANE_GAP);
  await expect(detail.getByText('Save', { exact: true })).toBeVisible();

  // Save lands the edit, closes the card, and the list follows.
  await detail.getByPlaceholder(/What\?/).fill('Dentist follow-up and cleaning');
  await detail.getByText('Save', { exact: true }).click();
  await expect(page.getByTestId('rem-pane-editor')).toHaveCount(0);
  await expect(page.getByTestId('rem-body').filter({ hasText: 'Dentist follow-up and cleaning' })).toBeVisible();

  // A Today row opens too, and Esc closes it.
  await todayCard.getByTestId('rem-today-row').filter({ hasText: 'Water the plants' }).click();
  await expect(detail.getByPlaceholder(/What\?/)).toHaveValue('Water the plants');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('rem-pane-editor')).toHaveCount(0);

  // A row in the list opens into the same card.
  await page.getByTestId('rem-body').filter({ hasText: 'Book the flights' }).click();
  await expect(detail.getByTestId('rem-pane-editor')).toBeVisible();
  await expect(detail.getByPlaceholder(/What\?/)).toHaveValue('Book the flights for the holidays');
  await page.keyboard.press('Escape');

  // Ticking a late one in the list takes it off Today once its grace is over.
  await page.getByTestId('rem-row').filter({ hasText: 'Pay the water bill' }).getByTestId('tick').click();
  await expect(todayCard.getByTestId('rem-today-row')).toHaveCount(3, { timeout: 8_000 });

  // A reminder for today from the Add card lands in Today; a later one only in the list.
  await page.getByTestId('quick-add').fill('Collect the parcel tomorrow');
  await page.getByTestId('quick-add').press('Enter');
  await expect(page.getByTestId('rem-body').filter({ hasText: 'Collect the parcel' })).toBeVisible();
  await expect(todayCard.getByTestId('rem-today-row')).toHaveCount(3);
  await page.getByTestId('quick-add').fill('Post the letters today');
  await page.getByTestId('quick-add').press('Enter');
  await expect(todayCard.getByTestId('rem-today-row').filter({ hasText: 'Post the letters' })).toBeVisible();

  // Calendar keeps its own cards; back on Reminders, its own again.
  await page.getByTestId('tab-calendar').click();
  await expect(page.getByTestId('cal-pane-cards')).toBeVisible();
  await expect(page.getByTestId('rem-pane-cards')).toHaveCount(0);
  // Event picked on the Calendar's Add card stays the Calendar's: Reminders' is still a reminder.
  await page.getByTestId('quick-kind-event').click();
  await expect(page.getByTestId('cal-pane-add-head')).toHaveText('Add event');
  await toReminders(page);
  await expect(page.getByTestId('cal-pane-day')).toHaveCount(0);
  await expect(page.getByTestId('rem-pane-today')).toBeVisible();
  await expect(page.getByTestId('rem-pane-add-head')).toHaveText('Add reminder');
  await expect(page.getByTestId('quick-kind-reminder')).toHaveAttribute('aria-checked', 'true');
  // And a kind picked here is kept here, as the field moves panes.
  await page.getByTestId('quick-kind-note').click();
  await expect(page.getByTestId('rem-pane-add-head')).toHaveText('Add note');
  await page.setViewportSize(NARROW_WIDE);
  await expect(page.getByTestId('quick-kind-note')).toHaveAttribute('aria-checked', 'true');
  await page.setViewportSize(WIDE);
  await expect(page.getByTestId('rem-pane-add-head')).toHaveText('Add note');
  expect(errors).toEqual([]);
});

test('an open reminder keeps what was typed across 1180 px, and below it opens over the list', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await signup(page);
  await toReminders(page);
  await seedReminders(page);
  await page.getByTestId('rem-body').filter({ hasText: 'Book the flights' }).click();
  const field = page.getByTestId('wide-detail').getByPlaceholder(/What\?/);
  await field.fill('Book the flights, aisle seats');

  // 1100 wide: the item over the list with a backdrop, no card column, and quick add back under the top bar.
  await page.setViewportSize(NARROW_WIDE);
  await expect(page.getByTestId('wide-detail-backdrop')).toBeVisible();
  await expect(page.getByTestId('wide-item')).toBeVisible();
  await expect(page.getByTestId('rem-pane-cards')).toHaveCount(0);
  await expect(field).toHaveValue('Book the flights, aisle seats');
  await page.getByTestId('wide-detail-backdrop').click({ position: { x: 20, y: 300 } });
  await expect(page.getByTestId('wide-detail')).toHaveCount(0);
  await expect(page.getByTestId('wide-rest')).toHaveCount(0);
  const bar = (await page.getByTestId('wide-main').getByTestId('suite-topbar').first().boundingBox())!;
  const add = (await page.getByTestId('wide-main').getByTestId('quick-add').boundingBox())!;
  expect(add.y, 'quick add under the top bar').toBeGreaterThan(bar.y + bar.height);
  await page.getByTestId('rem-body').filter({ hasText: 'Water the plants' }).click();
  await expect(page.getByTestId('wide-item')).toBeVisible();
  await page.keyboard.press('Escape');

  // Back past 1180: the column again, at rest.
  await page.setViewportSize(WIDE);
  await expect(paneOf(page).getByTestId('rem-pane-today')).toBeVisible();
  await expect(page.getByTestId('wide-main').getByTestId('quick-add')).toHaveCount(0);
});

test('a short window keeps Today in place, and the open reminder scrolls inside its card', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await signup(page);
  await toReminders(page);
  await seedReminders(page);
  const row = page.getByTestId('rem-pane-today').getByTestId('rem-today-row').first();
  const last = page.getByTestId('rem-pane-today').getByTestId('rem-today-row').last();
  // A row opens on a double-click as on one click, and no word of it is selected.
  const first = (await row.boundingBox())!;
  await page.mouse.dblclick(first.x + 60, first.y + first.height / 2);
  await expect(page.getByTestId('rem-pane-editor')).toBeVisible();
  expect(await page.evaluate(() => String(getSelection()))).toBe('');
  await page.keyboard.press('Escape');
  for (const height of [1000, 700, 560]) {
    await page.setViewportSize({ width: 1280, height });
    await settle(page, REM_CARD_IDS);
    const before = await cardBoxes(page, REM_CARD_IDS);
    await row.click();
    await expect(page.getByTestId('rem-pane-editor')).toBeVisible();
    await settle(page, REM_CARD_IDS);
    const open = await cardBoxes(page, REM_CARD_IDS);
    expect(open['rem-pane-today']!.y, `h${height}`).toBe(before['rem-pane-today']!.y);
    expect(open['rem-pane-today']!.height, `h${height}: Today's minimum`).toBeGreaterThanOrEqual(Math.min(149, before['rem-pane-today']!.height));
    await expect(row, `h${height}: the row clicked is still there`).toBeInViewport({ ratio: 1 });
    // The last row, which a short card cuts away, is scrolled into view when it is the one opened.
    const top = open['rem-pane-editor']!.y;
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('rem-pane-editor')).toHaveCount(0);
    await settle(page, REM_CARD_IDS);
    await last.click();
    await expect(page.getByTestId('rem-pane-editor')).toBeVisible();
    await expect(last, `h${height}: so is the last one`).toBeInViewport({ ratio: 0.95 });
    await settle(page, REM_CARD_IDS);
    expect((await cardBoxes(page, REM_CARD_IDS))['rem-pane-editor']!.y).toBe(top);
    const save = page.getByTestId('wide-detail').getByText('Save', { exact: true });
    await save.scrollIntoViewIfNeeded();
    await expect(save, `h${height}: Save is reached`).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('rem-pane-editor')).toHaveCount(0);
  }
});
