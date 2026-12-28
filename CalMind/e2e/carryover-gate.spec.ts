/**
 * CARRY-OVER GATE on the exported bundle — CalMind's most critical feature:
 * reminders are on the calendar beside the day's events, and an open reminder
 * from an earlier day is MOVED to today, painted overdue, until ticked: on
 * today only, not on the day it was due (the owner, 2026-12-18).
 *
 * Run before every web deploy and Mac desktop build by
 * `sh tools/carryover-gate.sh --dist [DIR]` (DIR: a staged bundle, e.g. the
 * one MindSuite Desktop ships). Two tests, fake clock (as midnight.spec.ts),
 * long-stable testids only, so a pinned older bundle can be driven too.
 * Never weaken it to pass: fix the bundle.
 */
import { expect, test, type Page } from '@playwright/test';
import { enroll } from './account';

// The browser runs in America/Chicago, and the clock instants below are Chicago
// wall times, so the midnight test means the same on a runner set to UTC.
test.use({ timezoneId: 'America/Chicago' });
const chicagoParts = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
});
/** The instant that reads y-m-d h:mi on a clock in America/Chicago (m from 0, as Date). */
const chicago = (y: number, m: number, d: number, h: number, mi = 0): Date => {
  const wall = Date.UTC(y, m, d, h, mi);
  let t = wall;
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(chicagoParts.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    t += wall - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  }
  return new Date(t);
};

const title = (y: number, m: number, d: number) =>
  new Date(y, m, d, 12).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
/** The overdue chip a carried row wears: its due date (Calendar.tsx dueLabel). */
const chip = (y: number, m: number, d: number) =>
  new Date(y, m, d, 12).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

async function signup(page: Page, tag: string): Promise<void> {
  await enroll(page, `co${tag}${String(Date.now()).slice(-6)}`);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('tab-calendar').click();
}

async function add(page: Page, kind: 'event' | 'reminder', line: string): Promise<void> {
  await page.getByTestId('tab-add').click();
  await page.getByTestId(`add-kind-${kind}`).click();
  await page.getByTestId('add-text').fill(line);
  // Until a new account's first sync has answered there is no list to file into: the app says so and keeps the line
  // (quickaddload.spec.ts). So press Done as a person would, until the line is taken; one that never is fails here.
  await expect(async () => {
    if (await page.getByTestId('add-text').count()) await page.getByText('Done', { exact: true }).click({ timeout: 1000 });
    await expect(page.getByTestId('add-text'), `"${line}" is filed and the Add screen closes`).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await page.getByTestId('tab-calendar').click();
}

const reminderRow = (page: Page, text: string) => page.getByTestId('dp-rem-body').filter({ hasText: text }).locator('..');
const cell = (page: Page, d: number) => page.getByTestId('cal-cell').filter({ hasText: new RegExp(`^${d}$`) }).first();

test('carry-over: today lists its event, its reminder and yesterday\'s open reminder (overdue); other days do not', async ({ page }) => {
  test.setTimeout(60_000);
  await page.clock.install({ time: chicago(2026, 5, 15, 10) });
  await signup(page, 'a');
  await add(page, 'event', 'standup 9am');
  await add(page, 'reminder', 'call the bank');
  await add(page, 'reminder', 'pay the rent yesterday');

  await expect(page.getByTestId('cal-day-title').first()).toHaveText(title(2026, 5, 15));
  await expect(page.getByTestId('dp-ev-body').filter({ hasText: 'standup' }), 'the event is on today').toBeVisible({ timeout: 10_000 });
  await expect(reminderRow(page, 'call the bank'), 'today\'s reminder is on today').toBeVisible();
  await expect(reminderRow(page, 'pay the rent'), 'yesterday\'s open reminder is carried onto today').toBeVisible();
  await expect(reminderRow(page, 'pay the rent'), 'painted overdue with its due date').toContainText(chip(2026, 5, 14));
  await expect(reminderRow(page, 'call the bank'), 'today\'s own is not overdue').not.toContainText(chip(2026, 5, 14));
  await expect(page.getByTestId('day-tick'), 'exactly the two reminders').toHaveCount(2);
  await expect(cell(page, 15).locator('[data-testid="cal-mark-well"] rect[rx="3"]'), 'today\'s cell has a reminder mark').not.toHaveCount(0);

  // Tomorrow: carried onto today only.
  await cell(page, 16).click();
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(title(2026, 5, 16));
  await expect(page.getByTestId('day-tick'), 'nothing carried onto tomorrow').toHaveCount(0);

  // Yesterday: not on yesterday. A move, not a copy: its due date neither lists nor marks it.
  await expect(cell(page, 14).locator('[data-testid="cal-mark-well"] rect[rx="3"]'), 'no reminder mark on its due date').toHaveCount(0);
  await cell(page, 14).click();
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(title(2026, 5, 14));
  await expect(reminderRow(page, 'pay the rent'), 'not on its due date: moved to today').toHaveCount(0);
  await expect(page.getByTestId('day-tick'), 'nothing left on yesterday').toHaveCount(0);
});

test('carry-over at midnight: today\'s open reminder is on the new today, overdue, with no reload', async ({ page }) => {
  test.setTimeout(60_000);
  await page.clock.install({ time: chicago(2026, 5, 15, 23, 50) });
  await signup(page, 'b');
  await add(page, 'reminder', 'water the plants');
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(title(2026, 5, 15));
  await expect(reminderRow(page, 'water the plants')).toBeVisible({ timeout: 10_000 });
  await expect(reminderRow(page, 'water the plants'), 'due today: not overdue yet').not.toContainText(chip(2026, 5, 15));

  await page.clock.pauseAt(chicago(2026, 5, 15, 23, 58));
  await page.clock.runFor(3 * 60_000);
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(title(2026, 5, 16));
  await expect(reminderRow(page, 'water the plants'), 'carried onto the new today').toBeVisible();
  await expect(reminderRow(page, 'water the plants'), 'and overdue').toContainText(chip(2026, 5, 15));
  // Moved, not copied: the day it was due no longer lists it.
  await cell(page, 15).click();
  await expect(page.getByTestId('cal-day-title').first()).toHaveText(title(2026, 5, 15));
  await expect(reminderRow(page, 'water the plants'), 'gone from the day it was due').toHaveCount(0);
  await expect(page.getByTestId('day-tick')).toHaveCount(0);
});
