import { expect, test, type Page } from '@playwright/test';
import { enroll } from './account';
import { doubleClick, pageWait } from './clock';

/**
 * A real double click, whose second press is held as long as a hand holds it.
 *
 * The second press selects the word under it, and react-native-web cancels a press whose text is selected before the button
 * comes up. So a double click on a habit's name, or on a section's, did nothing, while `dblclick()` passed: it lets go in
 * the same instant, ahead of the selection. Every name that is double-clicked is pressed the slow way here.
 */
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
    await pageWait(page, 400);
    for (const hold of [40, 80, 120]) {
      await doubleClick(name, { hold, position: { x: 14, y: 10 } });   // on the word: its box is wider at phone width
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
    await doubleClick(page.getByTestId(name).first());
    await expect(page.getByTestId(field)).toBeVisible();
  });
}
