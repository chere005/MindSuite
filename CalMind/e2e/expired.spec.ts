import { expect, test } from '@playwright/test';
import { enroll } from './account';

/**
 * A session that dies is the same ending as pressing Sign out.
 *
 * Both roads land on the sign-in (on the shared sign-in, /account/ and then the
 * app's own card), and only one of them used to tidy up: a 401 dropped the session and left the records, the partner and the THEME
 * behind. The comment beside sign-out says the login page always renders
 * midnight; on the other road it did not, and rendered in the departed user's
 * colours instead.
 */
test('a revoked token lands on a login page that looks like the login page', async ({ page }) => {
  test.setTimeout(90_000);
  const user = `exp${String(Date.now()).slice(-6)}`;
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });

  // Sage, so "still wearing the last user's colours" is visible rather than
  // theoretical — it is nearly white where midnight is nearly black.
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  await page.getByTestId('theme-sage').click();
  // Bounded: a click() on a control that is not there does not fail fast, it
  // waits out the whole test budget and reads as a hang. Settings may close on
  // its backdrop rather than a Done, and either is fine here.
  await page.getByText('Done', { exact: true }).click({ timeout: 1_500 }).catch(() => {});
  await page.keyboard.press('Escape').catch(() => {});
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor))
    .toBe('rgb(254, 250, 224)');

  // Kill the session the way the shared sign-in does: every later call answers 401 shared, which sends the browser to
  // /account/ (stubbed here: the site's page wears the site's theme, not the app's).
  await page.route('**/api/index.php', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, shared: true, error: 'auth required' }) }));
  await page.route('**/account/**', (route) => route.fulfill({ contentType: 'text/html', body: '<main>Shared sign-in</main>' }));
  await page.evaluate(() => window.localStorage.removeItem('calmind.tab'));
  await page.getByTestId('tab-notes').click();
  await expect(page, 'the session is gone').toHaveURL(/\/account\/\?next=/, { timeout: 30_000 });

  // Back at the app, which will not bounce twice in a row: its own sign-in card, in the login page's colours.
  await page.goto('.');
  await expect(page.getByTestId('shared-signin'), 'the app\'s sign-in card').toBeVisible({ timeout: 20_000 });
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor), { timeout: 15_000 })
    .toBe('rgb(17, 17, 17)');
});
