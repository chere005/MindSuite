import { expect, test } from '@playwright/test';
import { enroll } from './account';

/**
 * The month grid's vertical rhythm — the owner, 2026-08-19: "the date in each
 * calendar square should have the same amount of space between the top of
 * the calendar square and the top of the icons in the calendar square."
 *
 * The break was structural: an ordinary date is a bare <Text> whose box is
 * its font's natural line (~16px), while TODAY's date sits in an 18px
 * circle View — so the mark well below started lower in today's cell than
 * in every other, and the whole column of today read as pushed down. The
 * fix seats BOTH in one fixed-height slot; this spec measures the real
 * boxes and holds every cell to the same offset, today included.
 */
test('every cell starts its icons the same distance from its top', async ({ page }) => {
  test.setTimeout(90_000);
  const user = `cr${String(Date.now()).slice(-8)}`;
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('tab-calendar').click();
  await expect(page.getByTestId('cal-grid')).toBeVisible();

  // A CSS family name alone can silently fall back if a web server
  // sends the stylesheet or font file with the wrong content type.
  const loaded = await page.evaluate(async () => {
    const faces = await document.fonts.load('600 13px "Source Sans 3"', '21');
    return faces.some(face => face.status === 'loaded');
  });
  expect(loaded).toBeTruthy();

  const dateRing = page.getByTestId('cal-grid').getByTestId('cal-today').locator('circle');
  await expect(dateRing).toHaveCSS('stroke-width', '2px');
  await expect(dateRing).not.toHaveCSS('stroke', 'none');

  // Only the date badge should change when the selected day moves.
  const next = page.locator('[data-testid="cal-cell"]:not([aria-selected="true"])').nth(10);
  const label = await next.innerText();
  await next.click();
  const selected = page.locator('[data-testid="cal-cell"][aria-selected="true"]');
  await expect(selected).toHaveCount(1);
  await expect(selected).toHaveText(label);
  await expect(selected).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

  const offsets: { today: boolean; gap: number }[] = await page.evaluate(() => {
    const out: { today: boolean; gap: number }[] = [];
    for (const cell of document.querySelectorAll('[data-testid="cal-cell"]')) {
      const well = cell.querySelector('[data-testid="cal-mark-well"]');
      if (!well) continue;
      const gap = well.getBoundingClientRect().top - cell.getBoundingClientRect().top;
      const today = cell.querySelector('[data-testid="cal-today"]') !== null;
      out.push({ today, gap: Math.round(gap * 10) / 10 });
    }
    return out;
  });

  expect(offsets.length).toBeGreaterThan(20);
  const todayCell = offsets.find((o) => o.today);
  expect(todayCell, 'the grid holds a today circle').toBeTruthy();
  // Compare the painted outlines in screen coordinates, including any
  // baseline transforms. Centering the text element alone misses this.
  const centers = await page.getByTestId('cal-grid').getByTestId('cal-today').evaluate(badge => {
    const cell = badge.closest('[data-testid="cal-cell"]')!;
    const box = cell.getBoundingClientRect();
    const well = cell.querySelector('[data-testid="cal-mark-well"]')!.getBoundingClientRect();
    const ring = badge.querySelector('svg')!.getBoundingClientRect();
    const circle = badge.querySelector('circle')!.getBoundingClientRect();
    const bounds = Array.from(badge.querySelectorAll('path'), p => p.getBoundingClientRect());
    const left = Math.min(...bounds.map(b => b.left));
    const right = Math.max(...bounds.map(b => b.right));
    const top = Math.min(...bounds.map(b => b.top));
    const bottom = Math.max(...bounds.map(b => b.bottom));
    return {
      x: (left + right - circle.left - circle.right) / 2,
      y: (top + bottom - circle.top - circle.bottom) / 2,
      height: bottom - top,
      cellX: (ring.left + ring.right - box.left - box.right) / 2,
      clearance: well.top - ring.bottom,
    };
  });
  expect(Math.abs(centers.x)).toBeLessThan(0.1);
  expect(Math.abs(centers.y)).toBeLessThan(0.1);
  // Allow the slight overshoot of curved figures around the 10px target.
  expect(centers.height).toBeGreaterThan(9.75);
  expect(centers.height).toBeLessThan(10.25);
  expect(Math.abs(centers.cellX)).toBeLessThanOrEqual(0.5);
  expect(centers.clearance).toBeGreaterThanOrEqual(3);
  const gaps = [...new Set(offsets.map((o) => o.gap))];
  // One rhythm for the whole grid, half-pixel tolerance for rounding.
  const spread = Math.max(...offsets.map((o) => o.gap)) - Math.min(...offsets.map((o) => o.gap));
  expect(spread, `icon rows start at a single offset (saw ${JSON.stringify(gaps)})`).toBeLessThanOrEqual(0.5);
});
