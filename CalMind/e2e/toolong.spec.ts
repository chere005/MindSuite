import { expect, test } from '@playwright/test';
import { enroll } from './account';
import { olderServer } from './olderserver';

// A controlled WebKit page bypasses Playwright routing for the capability probe.
// Let the old-server fixture see it so this note is actually sent inline.
test.use({ serviceWorkers: 'block' });

/**
 * A note too long to save.
 *
 * The server has always refused payloads over 64KB. What it used to do is the
 * problem: it dropped the row, answered ok with a fresh cursor, and the client
 * cleared the record from its dirty set — so the note existed on exactly one
 * device while the app showed "Online — synced". That is the worst shape a
 * sync failure can take, because nothing anywhere is wrong until the device is.
 *
 * 64KB is about ten thousand words. Rare, not impossible.
 */
test('an over-long note says so instead of quietly living on one device', async ({ page }) => {
  test.setTimeout(90_000);
  const user = `big${Date.now()}`;
  await olderServer(page); // the 64KB limit is an inline note's (e2e/olderserver.ts)
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });

  await page.getByTestId('tab-notes').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('note-title').fill('War and Peace');
  // The title touch collapsed the body to its view (deterministic since
  // the title-tap rule, 2026-08-18) — reopen it the way a hand would.
  await page.getByTestId('note-body-view').click();
  const body = page.getByTestId('note-body-edit');
  await expect(body).toBeFocused();
  await body.fill('x'.repeat(70_000));
  await page.getByTestId('note-back').click();

  const sync = page.getByTestId('topbar-sync');
  await expect(sync).toHaveAttribute('aria-label', /too long to save/, { timeout: 20_000 });
  await sync.click();
  await page.getByText('Settings', { exact: true }).click();
  await expect(
    page.getByText(/too long to save/),
    'the app says which way it failed rather than claiming to be synced',
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Online — synced')).toHaveCount(0);
});
