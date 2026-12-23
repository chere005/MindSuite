/**
 * CARRY-OVER, the regression set (the gate is carryover-gate.spec.ts): an open
 * reminder from an earlier day is on today on every calendar surface — the
 * day panel, the wide month's cell lines, the list view's first day, the
 * Reminders pane's OVERDUE card — and only on today, never on the day it was
 * due (a move; the owner, 2026-12-18); ticking it ends that;
 * Completed never shows a done-late row on today; the roll at midnight holds
 * across DST nights and month and year ends.
 *
 * Fake clocks, as midnight.spec.ts. Rules: packages/mind-core/src/day.ts header.
 */
import { expect, test, type Page } from '@playwright/test';
import { enroll } from './account';

const WIDE = { width: 1280, height: 820 };
const title = (dt: Date) => dt.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
const chip = (dt: Date) => dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

let seq = 0;
async function signup(page: Page): Promise<void> {
  await enroll(page, `cr${String(Date.now()).slice(-6)}${seq++}`);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('tab-calendar').click();
}

async function addReminder(page: Page, line: string): Promise<void> {
  await page.getByTestId('tab-add').click();
  await page.getByTestId('add-kind-reminder').click();
  await page.getByTestId('add-text').fill(line);
  await page.getByText('Done', { exact: true }).click();
  await page.getByTestId('tab-calendar').click();
}

const reminderRow = (page: Page, text: string) => page.getByTestId('dp-rem-body').filter({ hasText: text }).locator('..');
const cell = (page: Page, d: number) => page.getByTestId('cal-cell').filter({ hasText: new RegExp(`^${d}$`) }).first();

async function swipeUp(page: Page) {
  const box = (await page.getByTestId('cal-grid').or(page.getByTestId('cal-list')).first().boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x, y - i * 12);
  await page.mouse.up();
  await page.waitForTimeout(400);
}

test('ticking a carried reminder ends the carry: gone from today after the grace, back on its own day as done', async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install({ time: new Date(2026, 5, 15, 10, 0, 0) });
  await signup(page);
  await addReminder(page, 'renew the permit yesterday');
  await expect(reminderRow(page, 'renew the permit')).toContainText(chip(new Date(2026, 5, 14, 12)), { timeout: 10_000 });
  // While open it has moved: its own day does not list it.
  await cell(page, 14).click();
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(title(new Date(2026, 5, 14, 12)));
  await expect(reminderRow(page, 'renew the permit'), 'open: not on its own day').toHaveCount(0);
  await cell(page, 15).click();
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(title(new Date(2026, 5, 15, 12)));

  await reminderRow(page, 'renew the permit').getByTestId('day-tick').click();
  // The grace holds it for its two seconds so the tap can be taken back…
  await expect(reminderRow(page, 'renew the permit'), 'held by the grace').toBeVisible();
  await page.clock.runFor(5_000);
  // …then a done-late row is not today's.
  await expect(reminderRow(page, 'renew the permit'), 'gone from today once done').toHaveCount(0);

  // Completed on: still not on today (it is only here because it was late)…
  await page.getByTestId('topbar-sync').click();
  await page.getByTestId('menu-completed').click();
  await expect(reminderRow(page, 'renew the permit'), 'Completed never puts a done-late row on today').toHaveCount(0);
  // …and today's cell carries no done mark from it.
  await expect(cell(page, 15).locator('[data-testid="cal-mark-well"] rect[rx="3"]'), 'no mark on today from a done-late row').toHaveCount(0);
  // On its own day it is there, done.
  await cell(page, 14).click();
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(title(new Date(2026, 5, 14, 12)));
  await expect(reminderRow(page, 'renew the permit'), 'on its own day under Completed').toBeVisible();
});

test('unticking a done reminder on its past day: held there, open, for the grace (a second tap puts it back), then moved to today', async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install({ time: new Date(2026, 5, 15, 10, 0, 0) });
  await signup(page);
  await addReminder(page, 'pay rent yesterday');
  await expect(reminderRow(page, 'pay rent')).toContainText(chip(new Date(2026, 5, 14, 12)), { timeout: 10_000 });
  await reminderRow(page, 'pay rent').getByTestId('day-tick').click();
  await page.clock.runFor(5_000);
  await expect(reminderRow(page, 'pay rent')).toHaveCount(0);

  // Completed off: today and its own day draw no row, and each says so rather than standing blank.
  await expect(page.getByText('Nothing on this day', { exact: true }), 'today, its done-late row hidden').toBeVisible();
  await cell(page, 14).click();
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(title(new Date(2026, 5, 14, 12)));
  await expect(page.getByText('Nothing on this day', { exact: true }), 'its own day, only a hidden done row').toBeVisible();

  await page.getByTestId('topbar-sync').click();
  await page.getByTestId('menu-completed').click();
  const row = reminderRow(page, 'pay rent');
  await expect(row, 'done, on its own day under Completed').toBeVisible();
  await expect(page.getByText('Nothing on this day', { exact: true })).toHaveCount(0);

  // The untick: open now, which moves it to today — but the row stays here for the grace, unticked.
  await row.getByTestId('day-tick').click();
  await expect(row, 'held in place by the untick grace').toBeVisible();
  await expect(row.getByTestId('day-tick').locator('svg path'), 'drawn open').toHaveCount(0);
  await page.clock.runFor(1_000);
  await expect(row, 'still held at one second').toBeVisible();
  // A second tap inside the grace takes it back: done again, on its own day.
  await row.getByTestId('day-tick').click();
  await page.clock.runFor(5_000);
  await expect(row, 'back, done, on its own day').toBeVisible();
  await expect(row.getByTestId('day-tick').locator('svg path')).toHaveCount(1);

  // Untick again and let the grace run out: it leaves its past day and is on today, overdue.
  await row.getByTestId('day-tick').click();
  await expect(row).toBeVisible();
  await page.clock.runFor(5_000);
  await expect(row, 'moved off its past day once the grace ends').toHaveCount(0);
  await cell(page, 15).click();
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(title(new Date(2026, 5, 15, 12)));
  await expect(reminderRow(page, 'pay rent'), 'on today, overdue').toContainText(chip(new Date(2026, 5, 14, 12)));
});

test('the list view leads with today, carried reminders on it, and puts them on no other day', async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install({ time: new Date(2026, 5, 15, 10, 0, 0) });
  await signup(page);
  await addReminder(page, 'return the library book yesterday');
  await expect(page.getByTestId('cal-grid')).toBeVisible({ timeout: 10_000 });
  await swipeUp(page);
  await swipeUp(page);
  await expect(page.getByTestId('cal-list')).toBeVisible();
  const first = page.getByTestId('cal-list-day').first();
  await expect(first.getByTestId('cal-list-head')).toContainText('Today');
  await expect(first, 'the carried reminder is on today in the list').toContainText('return the library book');
  await expect(page.getByTestId('cal-list').getByText('return the library book'), 'and nowhere else').toHaveCount(1);
});

test('wide: the carried reminder is in today\'s month cell and in the Reminders pane\'s OVERDUE card', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize(WIDE);
  await page.clock.install({ time: new Date(2026, 5, 15, 10, 0, 0) });
  await signup(page);
  // At this width quick add is the pane's Add card; on the Reminders tab it files a reminder.
  await page.getByTestId('tab-reminders').click();
  await expect(page.getByTestId('quick-dest')).toBeVisible({ timeout: 15_000 });
  const field = page.getByTestId('quick-add');
  await field.fill('send the invoice 6/14/2026');
  await field.press('Enter');
  await expect(field).toHaveValue('');

  const todayCard = page.getByTestId('rem-pane-today');
  await expect(todayCard.getByTestId('rem-today-head-late')).toHaveText('OVERDUE', { timeout: 10_000 });
  await expect(todayCard.getByTestId('rem-today-row').filter({ hasText: 'send the invoice' })).toHaveCount(1);

  // One cell line on the wide month: today's. A second would be a copy left on its own day (the 14th) or a carry onto another day.
  await page.getByTestId('tab-calendar').click();
  await expect(page.getByTestId('cell-line').filter({ hasText: 'send the invoice' }), 'today\'s line only').toHaveCount(1, { timeout: 10_000 });
});

// The roll on the nights where the clock is most likely to be wrong.
const ROLLS: [string, Date, Date][] = [
  ['spring-forward night (23-hour day)', new Date(2026, 2, 7, 23, 50), new Date(2026, 2, 8, 12)],
  ['fall-back night (25-hour day)', new Date(2026, 9, 31, 23, 50), new Date(2026, 10, 1, 12)],
  ['year end', new Date(2026, 11, 31, 23, 50), new Date(2027, 0, 1, 12)],
  ['month end', new Date(2026, 0, 31, 23, 50), new Date(2026, 1, 1, 12)],
];
for (const [name, start, next] of ROLLS) {
  test(`midnight on the ${name}: today's open reminder is on the new today, overdue`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.clock.install({ time: start });
    await signup(page);
    await addReminder(page, 'feed the cat');
    await expect(page.getByTestId('cal-day-title').first()).toHaveText(title(new Date(start.getFullYear(), start.getMonth(), start.getDate(), 12)));
    await expect(reminderRow(page, 'feed the cat')).toBeVisible({ timeout: 10_000 });
    await page.clock.pauseAt(new Date(start.getTime() + 8 * 60_000));
    await page.clock.runFor(4 * 60_000);
    await expect(page.getByTestId('cal-day-title').first()).toHaveText(title(next));
    await expect(reminderRow(page, 'feed the cat'), 'carried onto the new day, overdue').toContainText(
      chip(new Date(start.getFullYear(), start.getMonth(), start.getDate(), 12)),
    );
  });
}
