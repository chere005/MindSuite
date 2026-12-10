/**
 * The app left open across midnight must roll to the new day.
 *
 * Reported by the owner: an open reminder due yesterday did not appear on
 * today on his phone. Screens read todayStr() only while rendering and nothing
 * re-rendered at midnight, so the calendar kept yesterday as "today" — the
 * selected day stayed on yesterday and overdue reminders were drawn there.
 *
 * Fake clock (as synchang.spec.ts): sign up, file a reminder due yesterday, run
 * the clock through midnight, and the day panel must move to the new day with
 * the reminder on it. A day picked on purpose must NOT move.
 */
import { expect, test, type Page } from '@playwright/test';
import { enroll } from './account';

const label = (y: number, m: number, d: number) =>
  new Date(y, m, d, 12).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });

async function signup(page: Page): Promise<void> {
  const user = `mn${String(Date.now()).slice(-7)}`;
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
}

async function fileOverdue(page: Page): Promise<void> {
  await page.getByTestId('tab-add').click();
  await page.getByTestId('add-kind-reminder').click();
  await page.getByTestId('add-text').fill('pay the rent yesterday');
  await page.getByText('Done', { exact: true }).click();
  await page.getByTestId('tab-calendar').click();
}

test('the calendar rolls to the new day at midnight and the overdue reminder is on it', async ({ page }) => {
  test.setTimeout(120_000);
  // Local 23:50 on 15 June; runs on, so signup cannot reach midnight by accident.
  await page.clock.install({ time: new Date(2026, 5, 15, 23, 50, 0) });
  await signup(page);
  await page.getByTestId('tab-calendar').click();
  await fileOverdue(page);

  await expect(page.getByTestId('cal-day-title').first()).toHaveText(label(2026, 5, 15));
  await expect(page.getByTestId('day-tick').first()).toBeVisible({ timeout: 10_000 });

  await page.clock.pauseAt(new Date(2026, 5, 15, 23, 58, 0));
  await page.clock.runFor(60_000);
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(label(2026, 5, 15));

  // Past midnight: the timer fires, selection follows today.
  await page.clock.runFor(3 * 60_000);
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(label(2026, 5, 16));
  await expect(page.getByTestId('day-tick').first()).toBeVisible();
});

test('a day chosen on purpose stays put when midnight passes; returning to the app also rolls', async ({ page }) => {
  test.setTimeout(120_000);
  await page.clock.install({ time: new Date(2026, 5, 15, 23, 50, 0) });
  await signup(page);
  await page.getByTestId('tab-calendar').click();

  // Pick another day in the month grid (the 20th), not today.
  await page.getByTestId('cal-cell').filter({ hasText: /^20$/ }).first().click();
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(label(2026, 5, 20));

  await page.clock.pauseAt(new Date(2026, 5, 15, 23, 58, 0));
  await page.clock.runFor(4 * 60_000);
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(label(2026, 5, 20));

  // Jumping home to today (the month label at phone width) now means the 16th.
  await page.getByTestId('cal-ym').first().click();
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(label(2026, 5, 16));
});

test('a wake without a timer tick (tab shown again) re-reads the date', async ({ page }) => {
  test.setTimeout(120_000);
  await page.clock.install({ time: new Date(2026, 5, 15, 23, 50, 0) });
  await signup(page);
  await page.getByTestId('tab-calendar').click();
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(label(2026, 5, 15));

  // Time jumps while "suspended": no timers run, then the page becomes visible.
  await page.clock.pauseAt(new Date(2026, 5, 15, 23, 58, 0));
  await page.clock.setSystemTime(new Date(2026, 5, 16, 7, 30, 0));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(label(2026, 5, 16));
});
