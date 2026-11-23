import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from '@playwright/test';
import { openFirstEvent, paneOf, seedDays, settle, signup, useTheme } from './panehelpers';

/**
 * Screenshots of the Calendar's right pane, for looking at.
 *
 * Not a check: it only runs when CALMIND_PANE_SHOTS names a directory, and
 * writes there. Per theme (Midnight is the dark one, Sage the light one) and
 * window size: the pane with nothing open, and with an event open in its card
 * on a day of four long-titled events. Each is the pane alone (`pane-…`) and
 * the whole window (`window-…`). One more, at the end: a read-only imported
 * event open in the card.
 *
 *   npm run export:web
 *   CALMIND_PANE_SHOTS=/some/dir npx playwright test e2e/panecards-shots.spec.ts
 */
const dir = process.env.CALMIND_PANE_SHOTS;
const SIZES = [{ width: 1280, height: 820 }, { width: 1440, height: 1200 }, { width: 1600, height: 1300 }];

const pad2 = (n: number) => String(n).padStart(2, '0');
const now = new Date();
const ymd = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
const ICS = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:ts@feed', 'SUMMARY:Team sync', `DTSTART:${ymd}T140000`, `DTEND:${ymd}T150000`, 'LOCATION:Room 4', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');

test('pane screenshots, both themes, three sizes, resting and editing, and a read-only event', async ({ page }) => {
  test.skip(!dir, 'set CALMIND_PANE_SHOTS=<dir> to write the screenshots');
  test.setTimeout(240_000);
  mkdirSync(dir!, { recursive: true });
  // An imported calendar's feed, for the read-only shot at the end.
  await page.route('**/api/index.php', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown> | null;
    if (body?.action === 'calsub_fetch') { await route.fulfill({ json: { ok: true, ics: ICS, cached: false } }); return; }
    if (body?.action === 'calsub_discover') { await route.fulfill({ json: { ok: true, calendars: [] } }); return; }
    await route.fallback();
  });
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
      await page.keyboard.press('Escape');
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await settle(page);
    }
  }

  // A read-only event: subscribe to the feed above, and open its event.
  await useTheme(page, 'midnight');
  await page.setViewportSize(SIZES[1]!);
  await page.getByTestId('pick-calendar').click();
  await page.getByTestId('manage-calendars-row').click();
  await page.getByTestId('calsub-url').fill('webcal://feeds.example.com/team.ics');
  await page.getByTestId('calsub-add').click();
  await page.getByText('Done', { exact: true }).click();
  await page.getByTestId('dp-sub-body').filter({ hasText: 'Team sync' }).click();
  await settle(page);
  await paneOf(page).screenshot({ path: join(dir!, 'pane-1440x1200-midnight-readonly.png') });
});
