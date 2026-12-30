import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { SESSION_KEY, snapshotKey } from './port';
import { enroll, expectSignedOut, plantAccount, uniqueUser } from './account';

/**
 * Storage keys carry an INSTANCE TAG since 2026-08-20 — prod, test and dev
 * share one origin on seancheren.com, and an untagged `calmind.session` was
 * read by all three. A spec that writes the bare name is writing a key the
 * app no longer reads, which makes it a test of nothing.
 */

/**
 * Damaged storage must cost you a login, never the app.
 *
 * The boot effect reads the session and its snapshot and then calls
 * setReady(true). Unguarded, ANY failure in between — storage refusing, a
 * session that will not parse, a snapshot that will not parse — threw out of
 * the effect, setReady never ran, and the app sat on its loading screen
 * forever. Not an error, not a login page: a permanent blank that survived
 * every relaunch, because the bad bytes are still there to be read again.
 *
 * Proven before writing this: with the guard removed the login screen is
 * never reached; with it, the app boots. That is what makes this a test
 * rather than decoration.
 *
 * The snapshot is what the server holds PLUS every edit it has not been sent,
 * so a damaged one costs a resync and its bytes are kept (the tests further
 * down). The session is a token; losing it costs a sign-in. Neither is worth
 * an app that will not start.
 */
test('a session and snapshot that will not parse still let the app start', async ({ page }) => {
  // The shared store exists on every real instance; on a fresh scratch server it exists only once an account does, and a
  // missing store answers 503 (fail closed). Plant one so this spec does not depend on running after another.
  await plantAccount(page.request, uniqueUser('cb'));
  // Storage is per origin: set it from /account/ (no app code runs there), so no redirect of the app's races the next goto.
  await page.goto('/account/');
  await page.evaluate(([session, snapshot]) => {
    localStorage.setItem(session, '{"token":"abc",BROKEN');
    localStorage.setItem(snapshot, '{{{not json');
  }, [SESSION_KEY, snapshotKey('someone')]);
  // The app again (a signed-out browser was sent on to /account/, which shares the origin and so the storage).
  await page.goto('.');

  // Signed out (on to /account/), not a blank screen and not a spinner that never ends.
  await expectSignedOut(page, 15_000);

  // And the unparseable session is GONE, so the next launch is clean rather
  // than meeting the same bytes again.
  const left = await page.evaluate((k) => localStorage.getItem(k), SESSION_KEY);
  expect(left).toBeNull();
});

test('a good session with a corrupt snapshot signs in and resyncs', async ({ page }) => {
  // Sign up for real so the session is genuine, then damage only the cache.
  const u = `boot${Date.now()}`;
  await enroll(page, u);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 15_000 });

  // The app's own snapshot, under exactly the name about to be damaged, on
  // THIS spec's port. Without it a wrong key is a test of nothing: the app
  // never reads it, boots clean and this passes. portguard proves the same
  // derivation, but on whichever shard's port it lands, not on this one's.
  // The snapshot is written when the first sync comes back, so it is waited for.
  await expect
    .poll(() => page.evaluate((k) => localStorage.getItem(k) !== null, snapshotKey(u)), {
      message: `the app writes its snapshot as ${snapshotKey(u)}`,
      timeout: 10_000,
    })
    .toBe(true);

  await page.evaluate((key) => {
    localStorage.setItem(key, 'not json at all');
  }, snapshotKey(u));
  await page.reload();

  // Still signed in: the sync refills it.
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 15_000 });
});

/** Signs $u in with one edit the server never got, and hands back that snapshot's bytes. */
async function unsentEdit(page: Page, u: string): Promise<string> {
  await enroll(page, u);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  const raw = () => page.evaluate((k) => localStorage.getItem(k), snapshotKey(u));
  // The starters are on the server before the network goes: the edit alone is owed.
  await expect.poll(async () => { const s = JSON.parse((await raw()) ?? '{}'); return s.cursor > 0 && s.dirty.length === 0; }, { timeout: 20_000 }).toBe(true);
  await page.route('**/api/index.php', (route) => ((route.request().postDataJSON() as { action?: string } | null)?.action === 'sync' ? route.abort() : route.fallback()));
  await page.getByTestId('tab-reminders').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('rem-add-field').fill('never sent');
  await page.getByTestId('rem-add-field').press('Enter');
  await expect.poll(async () => (await raw())?.includes('never sent') ?? false, { timeout: 10_000 }).toBe(true);
  return (await raw())!;
}

const copiesOf = (page: Page, u: string) => page.evaluate((k) => Object.keys(localStorage).filter((x) => x.startsWith(`${k}.damaged.`)).map((x) => localStorage.getItem(x)), snapshotKey(u));

/** Damages the snapshot with the app gone from the page, so nothing of its own is saved over the damage first. */
async function damage(page: Page, u: string, bytes: string) {
  await page.goto('/account/');
  await page.evaluate(([k, v]) => localStorage.setItem(k!, v!), [snapshotKey(u), bytes]);
}

test('a damaged snapshot is kept beside the new one, and an unsent edit still readable in it is sent', async ({ page }) => {
  test.setTimeout(90_000);
  const u = uniqueUser('cd');
  const bytes = `${await unsentEdit(page, u)}#`;
  await damage(page, u, bytes);
  await page.unroute('**/api/index.php');
  await page.goto('.');
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('toast').first()).toHaveText(/damaged\. A copy was kept\./, { timeout: 10_000 });
  await page.getByTestId('tab-reminders').click();
  await expect(page.getByTestId('rem-row').filter({ hasText: 'never sent' })).toBeVisible({ timeout: 20_000 });
  // Sent: the saved snapshot owes nothing any more.
  await expect.poll(() => page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)!); return s.dirty.length === 0 && JSON.stringify(s.recs).includes('never sent'); }, snapshotKey(u)), { timeout: 20_000 }).toBe(true);
  // And then the copy has nothing in it that is not on the server: it gives its room back.
  await expect.poll(() => copiesOf(page, u), { timeout: 20_000 }).toEqual([]);
});

test('a copy that may hold an unsent edit nobody could read stays, exactly', async ({ page }) => {
  test.setTimeout(90_000);
  const u = uniqueUser('ck');
  const whole = await unsentEdit(page, u);
  // The edit's own words are broken, and it is on the list of what was owed.
  const bytes = whole.replace('"never sent"', '"never sent');
  expect(bytes).not.toBe(whole);
  await damage(page, u, bytes);
  await page.unroute('**/api/index.php');
  await page.goto('.');
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(5_000); // the boot's sync, and the look at the copies after it
  expect(await copiesOf(page, u)).toEqual([bytes]);
});

test('a kept copy says what could not be read out of it, is saved as a file, and goes only at a second press', async ({ page }) => {
  test.setTimeout(90_000);
  const u = uniqueUser('cv');
  const bytes = (await unsentEdit(page, u)).replace('"never sent"', '"never sent');
  await damage(page, u, bytes);
  await page.unroute('**/api/index.php');
  await page.goto('.');
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  await page.getByTestId('open-kept-here').click();
  const copy = page.getByTestId('kept-copy');
  await expect(copy).toHaveCount(1);
  await expect(copy).toContainText(/1 unsent change could not be read/);
  await expect(copy, 'what could be: the starters').toContainText(/Could be read: .*section/);
  const file = page.waitForEvent('download');
  await copy.getByTestId('kept-raw').click();
  const saved = JSON.parse(readFileSync(await (await file).path(), 'utf8')) as { bytes: string };
  expect(saved.bytes).toBe(bytes);
  await copy.getByTestId('kept-delete').click();
  expect(await copiesOf(page, u), 'one press deletes nothing').toEqual([bytes]);
  await copy.getByTestId('kept-delete').click();
  await expect.poll(() => copiesOf(page, u)).toEqual([]);
  await expect(copy).toHaveCount(0);
  await page.getByTestId('kept-done').click();
  await expect(page.getByText('Software licenses')).toBeVisible();
  await expect(page.getByTestId('open-kept-here'), 'nothing kept, no way in').toHaveCount(0);
});

test('a damaged copy gives way when it is what fills the storage', async ({ page, context }) => {
  test.setTimeout(90_000);
  const u = uniqueUser('cf');
  const bytes = `${await unsentEdit(page, u)}#`;
  await damage(page, u, bytes);
  // Room for the damaged copy, or for the lists once it is gone, not for both. Nothing can be sent.
  await context.addInitScript((key) => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
      if (k === key && Object.keys(localStorage).some((x) => x.startsWith(`${key}.damaged.`))) throw new Error('e2e: storage is full');
      return real.call(this, k, v);
    };
  }, snapshotKey(u));
  await page.goto('.');
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('tab-reminders').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('rem-add-field').fill('typed after');
  await page.getByTestId('rem-add-field').press('Enter');
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k) ?? '', snapshotKey(u)), { timeout: 10_000 }).toContain('typed after');
  const saved = await page.evaluate((k) => localStorage.getItem(k)!, snapshotKey(u));
  expect(saved, 'with the edit read out of the damaged bytes').toContain('never sent');
  expect((JSON.parse(saved) as { dirty: string[] }).dirty.length).toBe(2);
  expect(await copiesOf(page, u)).toEqual([]);
});

test('damaged bytes that cannot be moved aside are not written over until all they owed is sent, and what is readable in them opens', async ({ page, context }) => {
  test.setTimeout(90_000);
  const u = uniqueUser('ch');
  const bytes = `${await unsentEdit(page, u)}#`;
  await damage(page, u, bytes);
  await context.addInitScript(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
      if (k.includes('.damaged.')) throw new Error('e2e: storage is full');
      return real.call(this, k, v);
    };
  });
  // Nothing can be sent yet.
  await page.goto('.');
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(4_000); // the boot's sync and the save after it
  expect(await page.evaluate((k) => localStorage.getItem(k), snapshotKey(u))).toBe(bytes);
  await expect(page.getByTestId('topbar-sync')).toHaveAccessibleName(/cannot save its copy/);
  await page.getByTestId('tab-reminders').click();
  await expect(page.getByTestId('rem-row').filter({ hasText: 'never sent' })).toHaveCount(1);
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  await expect(page.getByTestId('damaged-note')).toHaveText(/were damaged\. They could not be copied/);
  await expect(page.getByText(/A copy was kept/)).toHaveCount(0);
  // Sent: nothing in the damaged bytes is only there, so the lists are saved over them and open clean.
  await page.unroute('**/api/index.php');
  const saved = () => page.evaluate((k) => localStorage.getItem(k) ?? '', snapshotKey(u));
  await expect.poll(async () => { try { return (JSON.parse(await saved()) as { dirty: string[] }).dirty.length; } catch { return 'damaged'; } }, { timeout: 45_000 }).toBe(0);
  expect(await saved()).toContain('never sent');
  await expect(page.getByTestId('damaged-note')).toHaveText(/Every unsent change in them was sent/);
  await page.reload();
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(2_000);
  await expect(page.getByTestId('topbar-sync')).not.toHaveAccessibleName(/cannot save its copy/);
});

test('a snapshot that is JSON of another shape still lets the app start', async ({ page }) => {
  test.setTimeout(60_000);
  const u = uniqueUser('cs');
  await enroll(page, u);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await page.goto('/account/');
  await page.evaluate(([mine, chef]) => { localStorage.setItem(mine!, '{"cursor":3}'); localStorage.setItem(chef!, '{}'); }, [snapshotKey(u), snapshotKey(`chef.${u}`)]);
  await page.goto('.');
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  expect(await copiesOf(page, u)).toEqual(['{"cursor":3}']);
});

test('the snapshot from before keys were per instance never replaces a newer one', async ({ page }) => {
  test.setTimeout(90_000);
  const u = uniqueUser('cl');
  await unsentEdit(page, u);
  await page.goto('/account/');
  // As after a sign-out on an old install: no session of this instance's, the old session and its old copy still there.
  await page.evaluate(([session, user]) => {
    localStorage.setItem('calmind.session', localStorage.getItem(session!)!);
    localStorage.setItem(`calmind.snapshot.${user}`, '{"cursor":1,"recs":[],"dirty":[]}');
    localStorage.removeItem(session!);
  }, [SESSION_KEY, u]);
  await page.unroute('**/api/index.php');
  await page.goto('.');
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('tab-reminders').click();
  await expect(page.getByTestId('rem-row').filter({ hasText: 'never sent' })).toBeVisible({ timeout: 20_000 });
});
