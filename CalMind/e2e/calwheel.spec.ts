/**
 * A mouse wheel or trackpad moves the calendar on desktop: Month view by a
 * week a notch (the owner, 2026-12-27: "scrolling scrolls by week not by
 * month"), going on while the wheel does; Week view by one week a gesture,
 * however many wheel events it arrives as (the owner, 2026-12-21). The
 * counting is components/wheelstep.ts, the rolled grid core's monthplace.ts.
 * The list view and the day pane keep their own scrolling: only the grid
 * listens.
 *
 * Run in Midnight (dark) and Sage (light) at the desktop shell's 1280×820 and
 * a smaller 1000×800 window, with a screenshot of each.
 */
import { test, expect, type Page } from '@playwright/test';
import { enroll } from './account';
import { pageWait } from './clock';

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
  // The pick redraws the app in its colours, which may close Settings with it.
  const pick = page.getByTestId(`theme-${name}`);
  await expect(async () => {
    if (await pick.count()) await page.getByRole('button', { name: 'Done', exact: true }).last().click({ timeout: 1_500 });
    await expect(pick).toHaveCount(0, { timeout: 1_500 });
  }).toPass();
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
  await pageWait(page, 300);
}

/** A trackpad flick: many small events in a row, as a momentum scroll sends them, `gap` ms apart by their own stamps. */
async function flick(page: Page, dy: number, n = 25, gap = 0) {
  await page.getByTestId('cal-wheel').hover({ position: { x: 200, y: 200 } });
  // Sent from inside the page: the app ends a gesture 150 ms after its last event, which a busy runner can fall behind.
  await page.getByTestId('cal-wheel').evaluate(async (el, [deltaY, n, gap]) => {
    const from = new Event('wheel').timeStamp;
    for (let i = 0; i < n!; i++) {
      const ev = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true });
      el.dispatchEvent(Object.defineProperty(ev, 'timeStamp', { value: from + i * gap! }));
      if (gap) await new Promise((next) => setTimeout(next, gap));
    }
  }, [dy, n, gap]);
  await pageWait(page, 300);
}

async function calendar(page: Page, view: 'month' | 'week' | 'list') {
  await page.getByTestId('tab-calendar').click();
  await page.getByTestId(`cal-view-${view}`).click();
  await expect(page.getByTestId(`cal-view-${view}`)).toHaveAttribute('aria-pressed', 'true');
}

/** Month view's tests stand on Wednesday Dec 16, 2026, whose month is Nov 29 to Jan 2: five rows. */
const NOW = new Date(2026, 11, 16, 10, 0, 0);
const DEC = [2026, 11, 29] as const;
/** What a grid of `rows` weeks from this Sunday, `weeks` further on, draws. */
const gridFrom = ([y, m, d]: readonly [number, number, number], weeks = 0, rows = 5) =>
  Array.from({ length: rows * 7 }, (_, i) => new Date(y, m - 1, d + 7 * weeks + i).getDate()).join(',');
/** How many weeks the December grid has rolled on. */
const weeksOn = async (page: Page) => {
  const now = await gridDates(page);
  return Array.from({ length: 40 }, (_, n) => n).find((n) => gridFrom(DEC, n) === now) ?? -1;
};
const rowHeight = (page: Page) => page.getByTestId('cal-cell').first().evaluate((c) => c.getBoundingClientRect().height);
/** Mouse-wheel notches on the heels of one another. */
async function spin(page: Page, n: number, dy: number) {
  await page.getByTestId('cal-wheel').hover({ position: { x: 200, y: 200 } });
  for (let i = 0; i < n; i++) await page.mouse.wheel(0, dy);
  await pageWait(page, 300);
}
/** The day cell of a date by its place on the grid now showing, pressed clear of its lines. */
const press = (page: Page, i: number) => page.getByTestId('cal-cell').nth(i).click({ position: { x: 60, y: 10 } });
async function file(page: Page, line: string) {
  const add = page.getByTestId('quick-add');
  await add.fill(line);
  // As below: until the first sync has answered, press again.
  await expect(async () => {
    if ((await add.inputValue()) !== '') await add.press('Enter');
    await expect(add).toHaveValue('', { timeout: 500 });
  }).toPass({ timeout: 15_000 });
}

for (const look of ['dark', 'light'] as const) {
  for (const size of SIZES) {
    test(`month view, ${look}, ${size.width}×${size.height}: a notch rolls one week each way, and a held scroll keeps rolling`, async ({ page }) => {
      await page.clock.setFixedTime(NOW);
      await page.setViewportSize(size);
      await signup(page);
      if (look === 'light') await theme(page, 'sage');
      await calendar(page, 'month');
      await file(page, 'Dentist 1/20');
      const start = gridFrom(DEC);
      expect(await gridDates(page)).toBe(start);
      const tall = await rowHeight(page);

      await notch(page, 100);
      expect(await gridDates(page), 'down is one week on').toBe(gridFrom(DEC, 1));
      expect(await heading(page), 'still mostly December').toBe('Dec 2026');
      expect(await rowHeight(page), 'the rows stay as tall').toBe(tall);
      await page.screenshot({ path: test.info().outputPath(`calwheel-month-${look}-${size.width}.png`) });
      await notch(page, -100);
      expect(await gridDates(page), 'up comes back').toBe(start);
      await notch(page, -100);
      expect(await gridDates(page), 'and goes behind it').toBe(gridFrom(DEC, -1));
      await notch(page, 100);

      // Three quick notches are three weeks: Dec 20 to Jan 23, January by then.
      await expect(page.getByTestId('cell-line').filter({ hasText: 'Dentist' })).toHaveCount(0);
      await spin(page, 3, 100);
      expect(await gridDates(page), 'a notch each').toBe(gridFrom(DEC, 3));
      expect(await heading(page), 'the title follows').toBe('Jan 2027');
      expect(await rowHeight(page)).toBe(tall);
      // What the cells hold is theirs, and the days dimmed are those outside January.
      await expect(page.getByTestId('cal-cell').nth(31).getByTestId('cell-line'), 'Jan 20').toHaveText(/Dentist/);
      const dimmed = await page.getByTestId('cal-cell').evaluateAll((cells) => cells.flatMap((c, i) =>
        [...c.querySelectorAll('[dir]')].some((n) => /^\d+$/.test(n.textContent ?? '') && getComputedStyle(n).opacity === '0.75') ? [i] : []));
      expect(dimmed, 'Dec 20 to 31').toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
      await spin(page, 3, -100);
      expect(await gridDates(page)).toBe(start);
      expect(await heading(page)).toBe('Dec 2026');

      // One gesture of small events goes as far as it would scroll a list: a flick of 300 px, a held scroll of 900.
      await flick(page, 12);
      const flicked = await weeksOn(page);
      expect(flicked, 'a flick goes on past its first week').toBeGreaterThan(1);
      expect(flicked, 'and no further than its travel').toBeLessThanOrEqual(1 + Math.ceil(300 / tall));
      await page.getByRole('button', { name: 'Today', exact: true }).click();
      await expect.poll(() => gridDates(page)).toBe(start);
      await flick(page, 12, 75, 16);
      const held = await weeksOn(page);
      expect(held, 'a held scroll keeps rolling').toBeGreaterThan(flicked);
      expect(held).toBeLessThanOrEqual(1 + Math.ceil(900 / tall));
      await page.getByRole('button', { name: 'Today', exact: true }).click();

      // A sideways trackpad swipe pages by month, right forward, onto the month's own grid.
      await notch(page, 100);
      await notch(page, 0, 80);
      expect(await heading(page)).toBe('Jan 2027');
      expect(await gridDates(page), 'January is six rows from Dec 27').toBe(gridFrom([2026, 12, 27], 0, 6));
      await notch(page, 0, -80);
      expect(await heading(page)).toBe('Dec 2026');
      expect(await gridDates(page)).toBe(start);

      // Ctrl+wheel is zoom: the grid stays.
      await page.getByTestId('cal-wheel').hover({ position: { x: 200, y: 200 } });
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, 100);
      await page.keyboard.up('Control');
      await page.waitForTimeout(300);
      expect(await gridDates(page)).toBe(start);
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
    await expect.poll(() => gridDates(page), { message: 'down is the next week' }).not.toBe(start);
    const next = await gridDates(page);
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

test('a rolled grid holds for a day it shows; the arrows, Today and a swipe go to a month of its own', async ({ page }) => {
  test.setTimeout(60_000);
  await page.clock.setFixedTime(NOW);
  await page.setViewportSize(SIZES[0]!);
  await signup(page);
  await calendar(page, 'month');
  await file(page, 'Dentist 1/14');
  const day = page.getByTestId('cal-day-title');
  const JAN = gridFrom([2026, 12, 27], 0, 6);

  // Dec 13 to Jan 16, still December's. Rolling selects nothing.
  await spin(page, 2, 100);
  const rolled = gridFrom(DEC, 2);
  expect(await gridDates(page)).toBe(rolled);
  await expect(day).toHaveText('Wednesday, Dec 16');
  await press(page, 30);
  await expect(day).toHaveText('Tuesday, Jan 12');
  expect(await gridDates(page), 'a click on a day of the other month').toBe(rolled);
  await page.getByTestId('cell-line').filter({ hasText: 'Dentist' }).click();
  await expect(day).toHaveText('Thursday, Jan 14');
  await expect(page.getByTestId('cal-pane-editor')).toBeVisible();
  expect(await gridDates(page), 'opening an event').toBe(rolled);
  await notch(page, 100);
  await expect(page.getByTestId('cal-pane-editor'), 'and rolling closes nothing').toBeVisible();
  await expect(day).toHaveText('Thursday, Jan 14');
  await page.keyboard.press('Escape');
  await notch(page, -100);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // By month, from the month in the title, onto that month's own rows.
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => gridDates(page), { message: 'the right arrow key' }).toBe(JAN);
  expect(await heading(page)).toBe('Jan 2027');
  await notch(page, 100);
  expect(await gridDates(page), 'six rows roll as six').toBe(gridFrom([2027, 1, 3], 0, 6));
  await page.getByTestId('cal-prev').click();
  await expect.poll(() => gridDates(page), { message: 'the button' }).toBe(gridFrom(DEC));
  await spin(page, 3, 100);
  expect(await heading(page)).toBe('Jan 2027');
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect.poll(() => gridDates(page), { message: 'Today' }).toBe(gridFrom(DEC));
  await expect(day).toHaveText('Wednesday, Dec 16');
  await notch(page, 100);
  const box = (await page.getByTestId('cal-grid').boundingBox())!;
  await page.mouse.move(box.x + 600, box.y + 215);
  await page.mouse.down();
  // Paced, or it does not drive the PanResponder (legendswipe.spec.ts).
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(box.x + 600 - i * 25, box.y + 215);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await expect.poll(() => gridDates(page), { message: 'a sideways drag' }).toBe(JAN);
  await expect(day, 'which selects nothing').toHaveText('Wednesday, Dec 16');
});

test('from a rolled grid: Week view, a narrow window, a reload and midnight', async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install({ time: new Date(2026, 11, 16, 20, 0, 0) });
  await page.setViewportSize(SIZES[0]!);
  await signup(page);
  await calendar(page, 'month');
  const day = page.getByTestId('cal-day-title');
  const start = gridFrom(DEC);

  // Week view lands on the selected day where it shows.
  await spin(page, 2, 100);
  await press(page, 30);
  await expect(day).toHaveText('Tuesday, Jan 12');
  await page.getByTestId('cal-view-week').click();
  await expect.poll(() => gridDates(page)).toBe(gridFrom([2027, 1, 10], 0, 2));
  expect(await heading(page)).toBe('Jan 2027');
  await page.getByTestId('cal-view-month').click();
  await expect.poll(() => gridDates(page), { message: "the month's own grid after Week view" }).toBe(gridFrom([2026, 12, 27], 0, 6));

  // And on the first row where it does not.
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await press(page, 2);
  await expect(day).toHaveText('Tuesday, Dec 1');
  await spin(page, 2, 100);
  await page.getByTestId('cal-view-week').click();
  await expect.poll(() => gridDates(page)).toBe(gridFrom(DEC, 2, 2));
  expect(await heading(page)).toBe('Dec 2026');
  await page.getByTestId('cal-view-month').click();
  await expect.poll(() => gridDates(page)).toBe(start);

  // A phone's width has the title's month, and so has the wide window after it.
  await spin(page, 3, 100);
  await page.setViewportSize({ width: 600, height: 820 });
  await expect(page.getByTestId('cal-wheel')).toHaveCount(0);
  await expect(page.getByTestId('cal-cell')).toHaveCount(42);
  expect(await heading(page)).toBe('Jan 2027');
  await page.setViewportSize(SIZES[0]!);
  await expect.poll(() => gridDates(page)).toBe(gridFrom([2026, 12, 27], 0, 6));

  // Not remembered.
  await notch(page, 100);
  await page.reload();
  await expect(page.getByTestId('cal-wheel')).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => gridDates(page)).toBe(start);

  // Midnight leaves a day picked on purpose, and the grid, alone; resting on today goes to the new day's month.
  await press(page, 20);
  await expect(day).toHaveText('Saturday, Dec 19');
  await notch(page, 100);
  await page.clock.pauseAt(new Date(2026, 11, 16, 23, 59, 0));
  await page.clock.runFor(3 * 60_000);
  await expect(day).toHaveText('Saturday, Dec 19');
  expect(await gridDates(page)).toBe(gridFrom(DEC, 1));
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(day).toHaveText('Thursday, Dec 17');
  await page.clock.resume();
  await notch(page, 100);
  await page.clock.pauseAt(new Date(2026, 11, 17, 23, 59, 0));
  await page.clock.runFor(3 * 60_000);
  await expect(day).toHaveText('Friday, Dec 18');
  expect(await gridDates(page)).toBe(start);
});

test('the list view and the day pane keep their own scrolling', async ({ page }) => {
  // The same steps as desktop.spec.ts's pinned quick add: a busy day in a
  // window short enough for its card to scroll.
  await page.setViewportSize(SIZES[0]!);
  await signup(page);
  const add = page.getByTestId('wide-rest').getByTestId('cal-pane-add').getByTestId('quick-add');
  for (let i = 1; i <= 12; i++) {
    await add.fill(`Appointment ${i} at 2pm`);
    // Until the first sync has answered, the field says so and keeps the line (quickaddload.spec.ts): press again.
    await expect(async () => {
      await add.press('Enter');
      await expect(add).toHaveValue('', { timeout: 500 });
    }).toPass({ timeout: 15_000 });
  }
  await page.setViewportSize({ width: 1280, height: 480 });
  const start = await heading(page);
  const agenda = page.getByTestId('cal-day-scroll');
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
