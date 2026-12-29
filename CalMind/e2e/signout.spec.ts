/**
 * Sign out has to survive a storage that will not delete.
 *
 * store.tsx treats removing the stored session as allowed to fail, and it is
 * right to: clearing memory is what signs you out, and a refusing store must
 * never take the sign-out with it. A throw there once left you signed in with
 * no error at all.
 *
 * That leaves the token sitting on disk, which is normally harmless because
 * the server revokes it — and that is worth testing rather than believing,
 * so the first test drives exactly that: removeItem throws, the token stays,
 * and the next launch still lands on the sign-in (/account/) because the
 * server says no. It passes with and without the fix below; it is here to pin the reason
 * the leftover is usually fine.
 *
 * OFFLINE there is no server to say no. That is the second test, and it is
 * the one that failed: the launch path restored the session and showed the
 * account's cached snapshot on a device where Sign out had been pressed.
 *
 * Both need storage to refuse, which is rare — a full quota, a browser wiping
 * site data, a store under pressure. Rare is the point. The failures this
 * project keeps finding are the ones nothing announces.
 */
import { test, expect, type Page } from '@playwright/test';
import { SESSION_KEY, snapshotKey } from './port';
import { enroll, expectSignedOut } from './account';

/**
 * Storage keys carry an INSTANCE TAG since 2026-08-20 — prod, test and dev
 * share one origin on seancheren.com, and an untagged `calmind.session` was
 * read by all three. A spec that writes the bare name is writing a key the
 * app no longer reads, which makes it a test of nothing.
 */

let seq = 0;
async function signup(page: Page): Promise<string> {
  const user = `so${Date.now()}${seq++}`;
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 10_000 });
  return user;
}

/** Storage refuses to delete ONLY the session key: the narrow failure, not a
 *  dead store. Everything else — the snapshot, the fold state — still writes,
 *  which is what makes the account's data still be there to be shown. */
async function refuseToDeleteTheSession(page: Page) {
  await page.evaluate(() => {
    const real = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (k: string) {
      if (String(k).includes('calmind.session')) throw new Error('storage refuses');
      return real.call(this, k);
    };
  });
}

async function logOut(page: Page, user: string) {
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Sign out', { exact: true }).click();
  // This run is signed out either way — memory is cleared regardless (and the browser is sent to /account/).
  await expectSignedOut(page);
}

test('online, the server refuses the leftover token', async ({ page }) => {
  const user = await signup(page);
  await refuseToDeleteTheSession(page);
  await logOut(page, user);

  // The token really is still there — otherwise the rest proves nothing.
  const onDisk = await page.evaluate((k) => localStorage.getItem(k), SESSION_KEY);
  expect(onDisk, 'the session should still be on disk; the removal was refused').not.toBeNull();

  // The next launch: the app again (Sign out left this browser on /account/).
  await page.goto('.');
  await expectSignedOut(page);
});

test('offline, a refused delete must still not sign you back in', async ({ page }) => {
  const user = await signup(page);
  await refuseToDeleteTheSession(page);
  await logOut(page, user);

  // No server to revoke anything. The device is the only authority left.
  await page.route('**/api/**', (r) => r.abort());
  await page.goto('.');

  // Before the fix this showed the account: tab bar visible, snapshot loaded.
  await expectSignedOut(page);
  await expect(page.getByTestId('tab-reminders')).toBeHidden();
});

test('Sign out names the edits it would lose, and goes on the second press', async ({ page }) => {
  test.setTimeout(90_000);
  const user = await signup(page);
  // The account's own lists first; after that nothing can be sent, and this device cannot save them.
  await expect.poll(() => page.evaluate((k) => { const v = JSON.parse(localStorage.getItem(k) ?? '{}'); return v.cursor > 0 && v.dirty.length === 0; }, snapshotKey(user)), { timeout: 20_000 }).toBe(true);
  await page.route('**/api/index.php', (route) => ((route.request().postDataJSON() as { action?: string } | null)?.action === 'sync' ? route.abort() : route.fallback()));
  await page.evaluate((key) => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
      if (k === key) throw new Error('e2e: storage is full');
      return real.call(this, k, v);
    };
  }, snapshotKey(user));
  await page.getByTestId('tab-reminders').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('rem-add-field').fill('only in this window');
  await page.getByTestId('rem-add-field').press('Enter');

  await page.getByTestId('topbar-sync').click();
  await page.getByText('Sign out', { exact: true }).click();
  await expect(page.getByTestId('toast')).toHaveText(/not saved or sent\. Sign out again to lose/, { timeout: 20_000 });
  await expect(page.getByTestId('rem-row').filter({ hasText: 'only in this window' }), 'still signed in, the edit still here').toBeVisible();

  // Another edit since: the second press would lose one nobody was told of, so it says so again.
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('rem-add-field').fill('and this one');
  await page.getByTestId('rem-add-field').press('Enter');
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Sign out', { exact: true }).click();
  await expect(page.getByTestId('toast').filter({ hasText: /^2 changes are not saved or sent/ })).toBeVisible({ timeout: 20_000 });
  await logOut(page, user);
});

test('a session the server ends during Sign out leaves the saved edits as they are', async ({ page }) => {
  test.setTimeout(90_000);
  const user = await signup(page);
  const key = snapshotKey(user);
  await expect.poll(() => page.evaluate((k) => { const v = JSON.parse(localStorage.getItem(k) ?? '{}'); return v.cursor > 0 && v.dirty.length === 0; }, key), { timeout: 20_000 }).toBe(true);
  let ended = false;
  await page.route('**/api/index.php', async (route) => {
    if ((route.request().postDataJSON() as { action?: string } | null)?.action !== 'sync') return route.fallback();
    if (!ended) return route.abort();
    // Storage takes writes again as the server says no: the rescue save lands, and nothing may be written after it.
    await page.evaluate(() => { (window as unknown as { full: boolean }).full = false; });
    return route.fulfill({ status: 401, contentType: 'application/json', body: '{"ok":false,"error":"not signed in"}' });
  });
  await page.evaluate((k0) => {
    const w = window as unknown as { full: boolean };
    w.full = true;
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
      if (k === k0 && w.full) throw new Error('e2e: storage is full');
      return real.call(this, k, v);
    };
  }, key);
  await page.getByTestId('tab-reminders').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('rem-add-field').fill('rescued');
  await page.getByTestId('rem-add-field').press('Enter');
  await expect(page.getByTestId('topbar-sync')).toHaveAccessibleName(/cannot save its copy/, { timeout: 10_000 });
  ended = true;
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Sign out', { exact: true }).click();
  await expectSignedOut(page);
  await page.waitForTimeout(1_000);
  const left = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '{}') as { dirty?: string[]; recs?: unknown[] }, key);
  expect(JSON.stringify(left.recs ?? []), 'the edit is in the saved copy').toContain('rescued');
  expect(left.dirty?.length).toBe(1);
});
