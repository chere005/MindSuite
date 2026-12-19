import { expect, test, type Page } from '@playwright/test';
import { browserStorage, login } from './helpers';

// The divider between the Day's two columns on a desktop: dragged or arrowed it sets the right column's width, a double-click or
// Enter puts the equal split back, this browser keeps it (planmind.dayRightWidth), and there is none in the stacked 761-900px layout.
const KEY = 'planmind.dayRightWidth';
const grip = (page: Page) => page.getByTestId('day-cols-grip');
const right = async (page: Page) => Math.round((await page.locator('.day-col').nth(1).boundingBox())!.width);
const left = async (page: Page) => Math.round((await page.locator('.day-col').first().boundingBox())!.width);

test.describe('the Day columns divider', () => {
  test('drag widens and narrows the right column, arrows step it, Enter and double-click reset, a reload keeps it', async ({ page }) => {
    await login(page);
    await expect(grip(page)).toBeVisible();
    await expect(grip(page)).toHaveAttribute('role', 'separator');
    await expect(grip(page)).toHaveAccessibleName('Resize right column');
    const start = await right(page), l0 = await left(page);
    expect(Math.abs(start - l0), 'equal split').toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
    const g = (await grip(page).boundingBox())!;
    const x = g.x + g.width / 2, y = g.y + 200;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 60, y, { steps: 5 });
    await expect.poll(() => right(page), 'follows the pointer live').toBe(start + 60);
    await page.mouse.up();
    expect(await page.evaluate(() => String(window.getSelection()))).toBe('');
    expect(await page.evaluate(k => localStorage.getItem(k), KEY)).toBe(String(start + 60));
    // Back narrower than the default.
    const g2 = (await grip(page).boundingBox())!;
    await page.mouse.move(g2.x + 4, y);
    await page.mouse.down();
    await page.mouse.move(g2.x + 4 + 100, y, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => right(page)).toBe(start - 40);
    // Never below 280 in either column.
    const g3 = (await grip(page).boundingBox())!;
    await page.mouse.move(g3.x + 4, y);
    await page.mouse.down();
    await page.mouse.move(g3.x + 4 + 900, y, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => right(page)).toBe(280);
    await page.mouse.move((await grip(page).boundingBox())!.x + 4, y);
    await page.mouse.down();
    await page.mouse.move(0, y, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => left(page)).toBeGreaterThanOrEqual(280);
    // Keys.
    await grip(page).press('Enter');
    await expect.poll(async () => Math.abs((await right(page)) - (await left(page)))).toBeLessThanOrEqual(1);
    expect(await page.evaluate(k => localStorage.getItem(k), KEY)).toBeNull();
    await grip(page).press('ArrowLeft');
    await expect.poll(() => right(page)).toBe(start + 16);
    await grip(page).press('ArrowRight');
    await grip(page).press('ArrowRight');
    await expect.poll(() => right(page)).toBe(start - 16);
    await page.reload();
    await expect(grip(page)).toBeVisible();
    await expect.poll(() => right(page)).toBe(start - 16);
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([KEY]);
    await grip(page).dblclick();
    await expect.poll(async () => Math.abs((await right(page)) - (await left(page)))).toBeLessThanOrEqual(1);
    expect(await browserStorage(page)).toEqual({ local: 0, session: 0, indexedDB: 0, caches: 0 });
  });

  test('a stored width too wide for a smaller window is capped without being overwritten', async ({ page }) => {
    await login(page);
    await page.evaluate(k => localStorage.setItem(k, '900'), KEY);
    await page.reload();
    await expect.poll(() => left(page)).toBeGreaterThanOrEqual(280);
    expect(await page.evaluate(k => localStorage.getItem(k), KEY)).toBe('900');
    await page.evaluate(k => localStorage.removeItem(k), KEY);
  });

  test('there is no divider in the stacked layout (761 to 900px)', async ({ page }) => {
    await login(page);
    await expect(grip(page)).toBeVisible();
    for (const width of [761, 900]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(grip(page)).toHaveCount(0);
    }
    await page.setViewportSize({ width: 1000, height: 900 });
    await expect(grip(page)).toBeVisible();
  });
});
