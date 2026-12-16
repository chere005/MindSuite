import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from '@playwright/test';
import { openFirstEvent, paneOf, seedDays, settle, signup, subscribeTeamSync, useTheme } from './panehelpers';

/**
 * Screenshots of the Calendar's right pane, for looking at.
 *
 * Not a check: it only runs when CALMIND_PANE_SHOTS names a directory, and
 * writes there. Per theme (Midnight is the dark one, Sage the light one) and
 * window size: the pane with nothing open, and with an event open in its card
 * on a day of four long-titled events. Each is the pane alone (`pane-…`) and
 * the whole window (`window-…`). Then, at the end: a read-only imported
 * event open in the card, and at 1280x820 in both themes the short items (that
 * read-only event, a reminder) with the cards they leave room for.
 *
 *   npm run export:web
 *   CALMIND_PANE_SHOTS=/some/dir npx playwright test e2e/panecards-shots.spec.ts
 */
const dir = process.env.CALMIND_PANE_SHOTS;
const SIZES = [{ width: 1280, height: 820 }, { width: 1440, height: 1200 }, { width: 1600, height: 1300 }];

test('pane screenshots, both themes, three sizes, resting and editing, and a read-only event', async ({ page }) => {
  test.skip(!dir, 'set CALMIND_PANE_SHOTS=<dir> to write the screenshots');
  test.setTimeout(240_000);
  mkdirSync(dir!, { recursive: true });
  await page.setViewportSize(SIZES[1]!);
  await signup(page);
  await seedDays(page);

  for (const theme of ['midnight', 'sage'] as const) {
    if (theme === 'sage') await useTheme(page, 'sage');
    for (const size of SIZES) {
      await page.setViewportSize(size);
      const tag = `${size.width}x${size.height}-${theme}`;
      await settle(page);
      await paneOf(page).screenshot({ path: join(dir!, `pane-${tag}-resting.png`) });
      await page.screenshot({ path: join(dir!, `window-${tag}-resting.png`) });
      await openFirstEvent(page);
      await settle(page);
      await paneOf(page).screenshot({ path: join(dir!, `pane-${tag}-editing.png`) });
      await page.screenshot({ path: join(dir!, `window-${tag}-editing.png`) });
      if (size.width === 1280) {
        const divider = page.getByTestId('wide-detail-grip');
        for (let i = 0; i < 6; i++) await divider.press('ArrowLeft');
        await settle(page);
        await page.screenshot({ path: join(dir!, `window-${tag}-widened.png`) });
        await divider.press('Enter');
      }
      await page.keyboard.press('Escape');
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await settle(page);
    }
    await page.setViewportSize(SIZES[0]!);
    await page.getByTestId('tab-notes').click();
    await page.getByTestId('quick-dest').waitFor();
    await page.getByTestId('quick-add').fill('Quarterly planning review with the whole regional leadership team');
    await page.screenshot({ path: join(dir!, `notes-${theme}.png`) });
    await page.getByTestId('quick-add').fill('');
    await page.getByTestId('tab-calendar').click();
  }

  // A read-only event: subscribe to a stubbed feed, and open its event.
  await useTheme(page, 'midnight');
  await page.setViewportSize(SIZES[1]!);
  await subscribeTeamSync(page);
  await page.getByTestId('dp-sub-body').filter({ hasText: 'Team sync' }).click();
  await settle(page);
  await paneOf(page).screenshot({ path: join(dir!, 'pane-1440x1200-midnight-readonly.png') });
  await page.keyboard.press('Escape');

  // The short items at the default window: a read-only event and a reminder each keep the day beside them.
  for (const theme of ['midnight', 'sage'] as const) {
    await useTheme(page, theme);
    await page.setViewportSize(SIZES[0]!);
    for (const [name, open] of [
      ['readonly', page.getByTestId('dp-sub-body').filter({ hasText: 'Team sync' })],
      ['reminder', page.getByTestId('dp-rem-body').filter({ hasText: 'Renew the parking permit' })],
    ] as const) {
      await open.click();
      await settle(page);
      await page.screenshot({ path: join(dir!, `window-1280x820-${theme}-${name}.png`) });
      await page.keyboard.press('Escape');
      await settle(page);
    }
  }
});
