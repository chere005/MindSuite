import { expect, test, type Page } from '@playwright/test';
import { browserStorage, login } from './helpers';

// The divider between the Week's two columns (Priorities, To-do) on a desktop: dragged or arrowed it sets the To-do column's
// width, a double-click or Enter puts the equal split back, this browser keeps it (planmind.weekRightWidth), apart from the Day's.
const KEY = 'planmind.weekRightWidth';
const grip = (page: Page) => page.getByTestId('week-cols-grip');
const col = async (page: Page, sec: string) => Math.round((await page.locator(`.wm-week [data-sec="${sec}"]`).boundingBox())!.width);
const right = (page: Page) => col(page, 'todo');
const left = (page: Page) => col(page, 'priorities');

async function openWeek(page: Page) {
  await page.locator('.view-switch button[data-view=week]').evaluate(el => (el as HTMLButtonElement).click());
  await expect(page.locator('.wm-week')).toBeVisible();
}

test.describe('the Week columns divider', () => {
  test('drag widens and narrows the To-do column, arrows step it, Enter and double-click reset, a reload keeps it', async ({ page }) => {
    await login(page);
    await openWeek(page);
    await expect(grip(page)).toBeVisible();
    await expect(grip(page)).toHaveAttribute('role', 'separator');
    await expect(grip(page)).toHaveAccessibleName('Resize right column');
    await expect(page.getByTestId('day-cols-grip')).toHaveCount(0);
    const start = await right(page), l0 = await left(page);
    expect(Math.abs(start - l0), 'equal split').toBeLessThanOrEqual(1);
    const g = (await grip(page).boundingBox())!;
    const x = g.x + g.width / 2, y = g.y + 100;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 60, y, { steps: 5 });
    await expect.poll(() => right(page), 'follows the pointer live').toBe(start + 60);
    await page.mouse.up();
    expect(await page.evaluate(() => String(window.getSelection()))).toBe('');
    expect(await page.evaluate(k => localStorage.getItem(k), KEY)).toBe(String(start + 60));
    expect(await page.evaluate(() => localStorage.getItem('planmind.dayRightWidth'))).toBeNull();
    // Never below 280 in either column.
    const g2 = (await grip(page).boundingBox())!;
    await page.mouse.move(g2.x + 4, y);
    await page.mouse.down();
    await page.mouse.move(g2.x + 4 + 900, y, { steps: 5 });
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
    await page.reload();
    await openWeek(page);
    await expect(grip(page)).toBeVisible();
    await expect.poll(() => right(page)).toBe(start + 16);
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([KEY]);
    await grip(page).dblclick();
    await expect.poll(async () => Math.abs((await right(page)) - (await left(page)))).toBeLessThanOrEqual(1);
    expect(await browserStorage(page)).toEqual({ local: 0, session: 0, indexedDB: 0, caches: 0 });
  });
});
