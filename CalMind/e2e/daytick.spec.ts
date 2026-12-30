/**
 * The day panel's reminder circle: the suite's small scale, sitting level.
 *
 * The owner, 2026-08-20, twice in one day: "the circle for the reminder got too
 * big and is off on the calendar app", then — after the first fix took it
 * from 22 to 18 — "is now huge". The suite draws the day panel's check at
 * 17px OUTER (.dp-check, calendar/index.php — a native checkbox whose glyph
 * sits inside that box) against the main list's 18: the panel is the SMALL
 * scale. Since 2026-12-30 every list's circle is the suite's one size
 * (packages/mind-core/src/checkcircle.json, read here, never typed).
 *
 * "Off" is the other half: the circle must sit centred on its row's text,
 * measured as two independent boxes — an offset from the circle's own edge
 * would land inside it whatever its size (CLAUDE.md's rule).
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { enroll } from './account';

/** The suite's check circle: its one definition, which the app draws from too. */
const CIRCLE = JSON.parse(readFileSync('../packages/mind-core/src/checkcircle.json', 'utf8')) as { size: number };

async function signup(page: Page) {
  const user = `dt${Date.now()}${Math.floor(Math.random() * 999)}`;
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
}

async function checkStroke(tick: Locator) {
  await expect(tick).not.toBeChecked();
  await tick.scrollIntoViewIfNeeded();
  await expect(tick).toHaveCSS('border-top-width', '2px');
  // The check keeps its size and its place beside the words. Not its page
  // position: ticking the last open reminder folds the legend above the day
  // panel away, and the whole panel moves up with it.
  const before = (await tick.boundingBox())!;
  await tick.click();
  await expect(tick).toBeChecked();
  await expect(tick.locator('svg path')).toBeVisible();
  const after = (await tick.boundingBox())!;
  expect({ w: after.width, h: after.height, x: after.x }).toEqual({ w: before.width, h: before.height, x: before.x });
  const ink = await tick.evaluate((el) => {
    const face = el.getBoundingClientRect();
    const path = el.querySelector('path')!.getBoundingClientRect();
    return {
      dx: (path.left + path.right - face.left - face.right) / 2,
      dy: (path.top + path.bottom - face.top - face.bottom) / 2,
      span: path.width / face.width,
      fill: getComputedStyle(el).backgroundColor,
      edge: getComputedStyle(el).borderTopColor,
      stroke: getComputedStyle(el.querySelector('path')!).stroke,
    };
  });
  expect(ink.fill).toBe(ink.edge);
  expect(ink.stroke).not.toBe(ink.fill);
  expect(Math.abs(ink.dx)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(ink.dy)).toBeLessThanOrEqual(0.5);
  expect(ink.span).toBeGreaterThan(0.4);
  expect(ink.span).toBeLessThan(0.6);
  await tick.press('Space');
  await expect(tick).not.toBeChecked();
  await expect(tick.locator('svg')).toHaveCount(0);
}

test('the day-panel tick is the small scale, and level with its words', async ({ page }) => {
  test.setTimeout(120_000);
  await signup(page);

  await page.getByTestId('tab-calendar').click();
  await page.getByTestId('tab-add').click();
  await page.getByTestId('add-kind-reminder').click();
  await page.getByTestId('add-text').fill('water the plants');
  await page.getByText('Done', { exact: true }).click();

  const tick = page.getByTestId('day-tick').first();
  await expect(tick).toBeVisible({ timeout: 10_000 });
  const t = (await tick.boundingBox())!;
  expect(Math.round(t.width), "the suite's circle").toBe(CIRCLE.size);
  expect(Math.round(t.height)).toBe(CIRCLE.size);

  // Level: the circle's centre and the row text's centre agree within a
  // pixel of rounding — two boxes, compared to each other.
  const text = (await page.getByText('water the plants', { exact: true }).boundingBox())!;
  const tickMid = t.y + t.height / 2;
  const textMid = text.y + text.height / 2;
  expect(Math.abs(tickMid - textMid), `circle mid ${tickMid} vs text mid ${textMid}`)
    .toBeLessThanOrEqual(1.5);

  await checkStroke(tick);

  // The main reminders list.
  await page.getByTestId('tab-reminders').click();
  const listTick = page.getByTestId('tick').first();
  expect(Math.round((await listTick.boundingBox())!.width)).toBe(CIRCLE.size);
  await checkStroke(listTick);
});
