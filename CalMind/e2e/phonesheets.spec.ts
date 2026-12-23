/**
 * A sheet that outgrows the screen scrolls (the owner's iPhone at a large text setting, 2026-12-23). A browser cannot enlarge the
 * app's text, so a short window stands in for it: the Settings sheet stays inside the window and Done can still be reached.
 */
import { test, expect } from '@playwright/test';
import { signup } from './account';

test('in a short window Settings stays on the screen, scrolls, and Done is reachable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 500 });
  await signup(page);
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  const title = page.getByText('Settings', { exact: true }).last();
  await expect(title).toBeVisible();
  expect((await title.boundingBox())!.y).toBeGreaterThanOrEqual(24);
  const done = page.getByLabel('Done', { exact: true }).last();
  await done.scrollIntoViewIfNeeded();
  const box = (await done.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(500 - 24);
  await done.click();
  await expect(title).toBeHidden();
  // A press inside the card keeps it; a press outside closes it.
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  await title.click();
  await expect(title).toBeVisible();
  await page.mouse.click(5, 250);
  await expect(title).toBeHidden();
});
