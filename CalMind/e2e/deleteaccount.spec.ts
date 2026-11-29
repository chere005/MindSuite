/**
 * Delete account on the suite's shared sign-in (#81).
 *
 * The account is the suite's, not CalMind's: a CalMind delete that removed only CalMind's files would leave a working
 * sign-in behind a button that said "deleted". So with the shared sign-in (the app's only one) Settings offers no Delete
 * account, the API refuses delete_account, and the account still signs in afterwards. Accounts are deleted at /account/.
 * (The legacy in-app delete, its username guard and its export-first box went with the legacy sign-in; the export itself is
 * still in Settings, exportdata.spec.ts.)
 */
import { test, expect } from '@playwright/test';
import { API } from './port';
import { bearer, signup } from './account';

test('delete account: not offered in the app, refused by the API, and the account still signs in', async ({ page }) => {
  const user = await signup(page, 'del');
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  await expect(page.getByTestId('export-data'), 'the Settings card is open').toBeVisible();
  await expect(page.getByTestId('delete-account-start')).toHaveCount(0);

  const token = await bearer(page.request, user);
  const res = await page.request.post(API, {
    data: { action: 'delete_account' },
    headers: { Authorization: `Bearer ${token}` },
    failOnStatusCode: false,
  });
  expect(res.status()).toBe(403);
  expect(await res.json()).toMatchObject({ ok: false, shared: true });
  // Nothing was deleted: the same login still works.
  expect(await bearer(page.request, user)).toMatch(/\S/);
});
