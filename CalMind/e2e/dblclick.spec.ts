import { expect, test, type Locator, type Page } from '@playwright/test';
import { enroll } from './account';

/**
 * A real double click, whose second press is held as long as a hand holds it.
 *
 * The second press selects the word under it, and react-native-web cancels a press whose text is selected before the button
 * comes up. So a double click on a habit's name, or on a section's, did nothing, while `dblclick()` passed: it lets go in
 * the same instant, ahead of the selection. Every name that is double-clicked is pressed the slow way here.
 */
async function heldDoubleClick(page: Page, name: Locator, hold: number): Promise<void> {
  await expect(name).toBeVisible();
  const box = (await name.boundingBox())!;
  await page.mouse.move(box.x + 14, box.y + box.height / 2);
  // The app's double tap is two presses within 300 ms of Date.now: it stands still, so a slow machine cannot part them.
  await page.evaluate(() => { const now = Date.now(); Object.assign(window, { realNow: Date.now }); Date.now = () => now; });
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.down({ clickCount: 2 });
  await page.evaluate((ms) => new Promise((done) => { setTimeout(done, ms); }), hold);
  await page.mouse.up({ clickCount: 2 });
  await page.evaluate(() => { Date.now = (window as unknown as { realNow: () => number }).realNow; });
}

async function signup(page: Page): Promise<void> {
  await enroll(page, `dc${String(Date.now()).slice(-8)}`);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
}

for (const [size, viewport] of [['wide', { width: 1160, height: 800 }], ['phone-width', { width: 420, height: 900 }]] as const) {
  test(`a held double click opens a habit's name for editing, ${size}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    await signup(page);
    await page.getByTestId('tab-habits').click();
    await page.getByTestId(/^habit-add-/).first().click();
    await page.getByTestId('habit-name-field').fill('stretch');
    await page.getByTestId('habit-save').click();
    const name = page.getByTestId('habit-name').first();
    await expect(name).toHaveText('stretch');

    // One click is not a way in.
    await name.click();
    await expect(page.getByTestId('habit-edit')).toHaveCount(0);
    await page.waitForTimeout(400);
    for (const hold of [40, 80, 120]) {
      await heldDoubleClick(page, name, hold);
      await expect(page.getByTestId('habit-edit').first(), `second press held ${hold} ms`).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('habit-edit')).toHaveCount(0);
    }
  });
}

for (const [tab, name, field] of [['tab-reminders', 'sec-name-General', 'sec-rename'], ['tab-notes', 'nsec-name-General', 'nsec-rename']] as const) {
  test(`a held double click renames a section, ${tab.slice(4)}`, async ({ page }) => {
    await signup(page);
    await page.getByTestId(tab).click();
    await heldDoubleClick(page, page.getByTestId(name).first(), 80);
    await expect(page.getByTestId(field)).toBeVisible();
  });
}
