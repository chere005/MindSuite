import { expect, test, type Page } from '@playwright/test';
import { LONG_REMINDERS, REM_CARD_IDS, cardBoxes, paneOf, seedReminders, settle, signup } from './panehelpers';

/**
 * The Reminders tab at desktop width gets the Calendar's right pane (the owner,
 * 2026-11-28: "add the sidebar from calendar to reminders"): a column of cards
 * on the recessed well beside the list. Quick add moves out of the main column
 * into the Add card (a reminder by default), an open reminder is the editor
 * card, and at rest Today (late, then due today) and Coming up (the next dated
 * reminders) stand under them; a row in either opens that reminder.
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

test('at 1280×820 Reminders has the card column: Add, Today, Coming up, and the open reminder', async ({ page }) => {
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
  // Nothing dated yet: no resting cards to show.
  await expect(page.getByTestId('rem-pane-today')).toHaveCount(0);
  await expect(page.getByTestId('rem-pane-upcoming')).toHaveCount(0);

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
  // Coming up: two dates, three rows; untimed first within a day.
  const up = page.getByTestId('rem-pane-upcoming');
  await expect(up.getByTestId('rem-up-day')).toHaveCount(2);
  await expect(up.getByTestId('rem-up-row')).toHaveCount(3);
  await expect(up.getByTestId('rem-up-day').first().getByTestId('rem-up-row').first()).toContainText(LONG_REMINDERS[2]!);

  // The cards stack in order, a gap apart, inside the well.
  const b = await cardBoxes(page, REM_CARD_IDS);
  const well = (await page.getByTestId('rem-pane-cards').boundingBox())!;
  expect(Math.round(b['rem-pane-today']!.y - (b['rem-pane-add']!.y + b['rem-pane-add']!.height))).toBe(PANE_GAP);
  expect(Math.round(b['rem-pane-upcoming']!.y - (b['rem-pane-today']!.y + b['rem-pane-today']!.height))).toBe(PANE_GAP);
  expect(b['rem-pane-upcoming']!.y + b['rem-pane-upcoming']!.height).toBeLessThanOrEqual(well.y + well.height);

  // A Coming up row opens its reminder in the editor card, under Add; Today stays beside it.
  await up.getByTestId('rem-up-row').filter({ hasText: 'Dentist follow-up' }).click();
  const detail = page.getByTestId('wide-detail');
  await expect(detail.getByTestId('rem-pane-editor')).toBeVisible();
  await expect(page.getByTestId('rem-pane-editor-head')).toHaveText('Editing');
  await expect(detail.getByPlaceholder(/What\?/)).toHaveValue('Dentist follow-up');
  await expect(detail.getByTestId('rem-pane-add')).toBeVisible();
  await settle(page, REM_CARD_IDS);
  await expect(page.getByTestId('rem-pane-today'), 'a reminder form leaves room for Today').toBeVisible();
  const e = await cardBoxes(page, REM_CARD_IDS);
  expect(e['rem-pane-editor']!.y).toBeGreaterThan(e['rem-pane-add']!.y + e['rem-pane-add']!.height);
  expect(e['rem-pane-today']!.y).toBeGreaterThan(e['rem-pane-editor']!.y + e['rem-pane-editor']!.height);
  await expect(detail.getByText('Save', { exact: true })).toBeVisible();

  // Save lands the edit, closes the card, and Coming up follows.
  await detail.getByPlaceholder(/What\?/).fill('Dentist follow-up and cleaning');
  await detail.getByText('Save', { exact: true }).click();
  await expect(page.getByTestId('rem-pane-editor')).toHaveCount(0);
  await expect(up.getByTestId('rem-up-row').filter({ hasText: 'Dentist follow-up and cleaning' })).toBeVisible();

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

  // A new dated reminder from the Add card lands in Coming up.
  await page.getByTestId('quick-add').fill('Collect the parcel tomorrow');
  await page.getByTestId('quick-add').press('Enter');
  await expect(up.getByTestId('rem-up-row').filter({ hasText: 'Collect the parcel' })).toBeVisible();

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
  await page.getByTestId('rem-pane-upcoming').getByTestId('rem-up-row').filter({ hasText: 'Book the flights' }).click();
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

test('a short window keeps the editor and drops Coming up, then Today', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await signup(page);
  await toReminders(page);
  await seedReminders(page);
  await page.getByTestId('rem-pane-today').getByTestId('rem-today-row').first().click();
  await settle(page, REM_CARD_IDS);
  await expect(page.getByTestId('rem-pane-upcoming')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 700 });
  await settle(page, REM_CARD_IDS);
  await expect(page.getByTestId('rem-pane-editor')).toBeVisible();
  await expect(page.getByTestId('rem-pane-upcoming')).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 560 });
  await settle(page, REM_CARD_IDS);
  await expect(page.getByTestId('rem-pane-editor')).toBeVisible();
  await expect(page.getByTestId('rem-pane-today')).toHaveCount(0);
  await expect(page.getByTestId('wide-detail').getByText('Save', { exact: true })).toBeVisible();
});
