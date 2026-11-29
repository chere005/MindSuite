import { expect, test, type Page } from '@playwright/test';
import { enroll, expectSignedOut, signIn, signInAtAccount } from './account';

/**
 * A session that dies underneath you.
 *
 * Changing your password (at /account/, the suite's) ends every session of
 * the account — that is the site's rule, with its own test. What no
 * test had ever exercised is the other
 * end of it: what the app on the OTHER device does when its next sync comes
 * back 401. The store has a branch for exactly this (drop the session, land
 * on the login), and it had never once run.
 *
 * The failure it guards against is the quiet one: a client that treats a dead
 * token as "offline", shows a yellow dot forever, keeps accepting edits and
 * never tells anyone they are going nowhere.
 */
let seq = 0;
async function signup(page: Page): Promise<string> {
  const user = `rev${Date.now()}${seq++}`;
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 10_000 });
  return user;
}

test('a token revoked elsewhere lands this device back on the login, not in a silent limbo', async ({ page, context }) => {
  test.setTimeout(90_000);
  const user = await signup(page);
  const url = page.url().split('?')[0]!;

  // A second device on the same account.
  const other = await context.browser()!.newContext();
  const p2 = await other.newPage();
  await signIn(p2, user, { at: url });
  await expect(p2.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });

  // Device one changes the password where the suite's password lives, the account page. That ends every session of the
  // account, this browser's too ("Password changed. Sign in again.").
  await page.goto(new URL('/account/?next=/calmind/', url).href);
  await page.getByText('Change password', { exact: true }).click();
  const form = page.locator('form', { has: page.getByRole('button', { name: 'Save password' }) });
  await form.getByLabel('Current password').fill('e2epassword');
  await form.getByLabel('New password').fill('e2epassword2');
  await form.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByText('Password changed. Sign in again.')).toBeVisible({ timeout: 10_000 });

  // Device two now holds a dead session. Its next call is a 401, and the app
  // must say so by returning to the sign-in rather than pretending to be
  // offline while quietly accepting edits that can never land.
  await p2.reload();
  await expectSignedOut(p2, 30_000);

  // And the new password is the one that works there now.
  await signIn(p2, user, { password: 'e2epassword2' });

  // Device one, which made the change, signs in with it too and is back in the app.
  await signInAtAccount(page, user, 'e2epassword2');
  await page.waitForURL(url, { timeout: 20_000 });
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });

  await other.close();
});
