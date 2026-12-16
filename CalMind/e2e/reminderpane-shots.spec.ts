import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { REM_CARD_IDS, paneOf, seedReminders, settle, signup, useTheme } from './panehelpers';

/**
 * Screenshots of the Reminders tab's right pane, for looking at.
 *
 * Not a check: it only runs when CALMIND_PANE_SHOTS names a directory, and
 * writes there. Per theme (Midnight dark, Sage light) and window size, with
 * many long-titled reminders: the window and the pane at rest, and with a
 * reminder open in its card. 1100x900 is below 1180 px, where the reminder
 * opens over the list and quick add stays under the top bar.
 *
 *   npm run export:web
 *   CALMIND_PANE_SHOTS=/some/dir npx playwright test e2e/reminderpane-shots.spec.ts
 */
const dir = process.env.CALMIND_PANE_SHOTS;
const SIZES = [{ width: 1280, height: 820 }, { width: 1440, height: 1000 }, { width: 1100, height: 900 }];

test('reminders pane screenshots, both themes, three sizes, resting and editing', async ({ page }) => {
  test.skip(!dir, 'set CALMIND_PANE_SHOTS=<dir> to write the screenshots');
  test.setTimeout(240_000);
  mkdirSync(dir!, { recursive: true });
  await page.setViewportSize(SIZES[1]!);
  await signup(page);
  await page.getByTestId('tab-reminders').click();
  await seedReminders(page, true);
  // Let the last "Added reminder" toast go before the first picture.
  await page.waitForTimeout(3_000);

  for (const theme of ['midnight', 'sage'] as const) {
    if (theme === 'sage') {
      await useTheme(page, 'sage');
      await page.getByTestId('tab-reminders').click();
    }
    for (const size of SIZES) {
      await page.setViewportSize(size);
      const tag = `reminders-${size.width}x${size.height}-${theme}`;
      const beside = size.width >= 1180;
      await page.waitForTimeout(300);
      if (beside) {
        await settle(page, REM_CARD_IDS);
        await paneOf(page).screenshot({ path: join(dir!, `pane-${tag}-resting.png`) });
      }
      await page.screenshot({ path: join(dir!, `window-${tag}-resting.png`) });
      await page.getByTestId('rem-body').filter({ hasText: 'Call the insurance company' }).click();
      await expect(page.getByTestId('wide-detail')).toBeVisible();
      if (beside) {
        await settle(page, REM_CARD_IDS);
        await paneOf(page).screenshot({ path: join(dir!, `pane-${tag}-editing.png`) });
      } else {
        await page.waitForTimeout(300);
      }
      await page.screenshot({ path: join(dir!, `window-${tag}-editing.png`) });
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('wide-detail')).toHaveCount(0);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    }
  }
});
