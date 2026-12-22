/**
 * A mouse wheel or trackpad pages the calendar on desktop (the owner,
 * 2026-12-21): a month in month view, a week in week view, the same step as
 * the arrows. One notch or one flick is ONE step, however many wheel events
 * it arrives as (components/wheelstep.ts). The list view and the day pane
 * keep their own scrolling: only the grid listens.
 *
 * Run in Midnight (dark) and Sage (light) at the desktop shell's 1280×820 and
 * a smaller 1000×800 window, with a screenshot of each.
 */
import { test, expect, type Page } from '@playwright/test';
import { enroll } from './account';

const SIZES = [{ width: 1280, height: 820 }, { width: 1000, height: 800 }];

let seq = 0;
async function signup(page: Page) {
  await enroll(page, `wh${Date.now()}${seq++}`);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 10_000 });
}

async function theme(page: Page, name: 'midnight' | 'sage') {
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  await page.getByTestId(`theme-${name}`).click();
  await page.getByRole('button', { name: 'Done', exact: true }).last().click({ timeout: 1_500 }).catch(() => {});
}

const heading = (page: Page) => page.getByTestId('cal-ym').textContent().then((t) => (t ?? '').trim());
/** The dates the grid is drawing, as text: changes whenever a week or month pages. */
const gridDates = (page: Page) =>
  page.getByTestId('cal-grid').getByTestId('cal-cell').evaluateAll((cells) =>
    cells.map((c) => (c.textContent ?? '').match(/^\D*(\d+)/)?.[1] ?? '').join(','));

/** One mouse-wheel notch over the grid, then a pause long enough to end the gesture. */
async function notch(page: Page, dy: number, dx = 0) {
  await page.getByTestId('cal-wheel').hover({ position: { x: 200, y: 200 } });
  await page.mouse.wheel(dx, dy);
  await page.waitForTimeout(300);
}

/** A trackpad flick: many small events in a row, as a momentum scroll sends them. */
async function flick(page: Page, dy: number) {
  await page.getByTestId('cal-wheel').hover({ position: { x: 200, y: 200 } });
  for (let i = 0; i < 25; i++) await page.mouse.wheel(0, dy);
  await page.waitForTimeout(300);
}

async function calendar(page: Page, view: 'month' | 'week' | 'list') {
  await page.getByTestId('tab-calendar').click();
  await page.getByTestId(`cal-view-${view}`).click();
  await expect(page.getByTestId(`cal-view-${view}`)).toHaveAttribute('aria-pressed', 'true');
}

for (const look of ['dark', 'light'] as const) {
  for (const size of SIZES) {
    test(`month view, ${look}, ${size.width}×${size.height}: a notch pages one month each way, a flick only one`, async ({ page }) => {
      await page.setViewportSize(size);
      await signup(page);
      if (look === 'light') await theme(page, 'sage');
      await calendar(page, 'month');
      const start = await heading(page);

      await notch(page, 100);
      const next = await heading(page);
      expect(next, 'down is the next month').not.toBe(start);
      await page.screenshot({ path: test.info().outputPath(`calwheel-month-${look}-${size.width}.png`) });

      await notch(page, -100);
      await expect.poll(() => heading(page), { message: 'up comes back' }).toBe(start);

      // Twenty-five events in one gesture: still exactly one month.
      await flick(page, 12);
      await expect.poll(() => heading(page), { message: 'a flick is one step' }).toBe(next);
      await flick(page, -12);
      await expect.poll(() => heading(page)).toBe(start);

      // A sideways trackpad swipe pages too, right forward.
      await notch(page, 0, 80);
      await expect.poll(() => heading(page)).toBe(next);
      await notch(page, 0, -80);
      await expect.poll(() => heading(page)).toBe(start);

      // Ctrl+wheel is zoom: the month stays.
      await page.getByTestId('cal-wheel').hover({ position: { x: 200, y: 200 } });
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, 100);
      await page.keyboard.up('Control');
      await page.waitForTimeout(300);
      expect(await heading(page)).toBe(start);
    });
  }

  test(`week view, ${look}: a notch pages one week, a flick only one`, async ({ page }) => {
    await page.setViewportSize(SIZES[0]!);
    await signup(page);
    if (look === 'light') await theme(page, 'sage');
    await calendar(page, 'week');
    const start = await gridDates(page);
    const days = start.split(',');
    expect(days.length % 7, 'whole weeks on the grid').toBe(0);

    await notch(page, 100);
    const next = await gridDates(page);
    expect(next, 'down is the next week').not.toBe(start);
    // Exactly one week on: the grid now starts where its second week did,
    // or (a single-week grid) on the day after the last one shown.
    if (days.length > 7) expect(next.split(',')[0], 'one week, not more').toBe(days[7]);
    await page.screenshot({ path: test.info().outputPath(`calwheel-week-${look}.png`) });
    await notch(page, -100);
    await expect.poll(() => gridDates(page)).toBe(start);

    await flick(page, 12);
    await expect.poll(() => gridDates(page), { message: 'a flick is one week' }).toBe(next);
  });
}

test('the list view and the day pane keep their own scrolling', async ({ page }) => {
  // The same steps as desktop.spec.ts's pinned quick add: fill the pane's
  // Coming up list at full height, then shorten the window so it scrolls.
  await page.setViewportSize(SIZES[0]!);
  await signup(page);
  const add = page.getByTestId('wide-rest').getByTestId('cal-pane-add').getByTestId('quick-add');
  for (let i = 1; i <= 12; i++) {
    await add.fill(`Appointment ${i} tomorrow at 2pm`);
    // Until the first sync has answered, the field says so and keeps the line (quickaddload.spec.ts): press again.
    await expect(async () => {
      await add.press('Enter');
      await expect(add).toHaveValue('', { timeout: 500 });
    }).toPass({ timeout: 15_000 });
  }
  await page.setViewportSize({ width: 1280, height: 480 });
  const start = await heading(page);
  const agenda = page.getByTestId('cal-up-scroll');
  await agenda.hover();
  await page.mouse.wheel(0, 250);
  await expect.poll(() => agenda.evaluate((n) => n.scrollTop)).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  expect(await heading(page), 'the pane scrolled, the month did not move').toBe(start);

  await calendar(page, 'list');
  await expect(page.getByTestId('cal-wheel')).toHaveCount(0);
  await page.getByTestId('cal-list').hover();
  await page.mouse.wheel(0, 250);
  await page.waitForTimeout(300);
  expect(await heading(page), 'the list does not page').toBe(start);
});
