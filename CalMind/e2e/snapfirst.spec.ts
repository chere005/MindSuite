import { expect, test, type Page, type Route } from '@playwright/test';
import { enroll, signIn } from './account';
import { snapshotKey } from './port';

/**
 * The offline snapshot and the first sync after a sign-in.
 *
 * Two ways the cache could lie right after a sign-in:
 *
 * 1. Saved BEFORE the first sync answers: a snapshot with no cursor and none of the account's records, which an offline
 *    reload would then draw as an empty account. The store writes the account snapshot when a sync comes back (or on an
 *    edit), never on the way in, so a sign-in whose first sync has not answered leaves no snapshot at all.
 *
 * 2. A snapshot that could not be READ taken for an empty one: the engine starts empty, the sync fills it from the
 *    server, and the save after that sync writes over the bytes it never read, taking every unsent edit in them.
 *    A failed read is not empty data; the unread snapshot is kept, and the device says it is not saving.
 */
type Sync = { action?: string; space?: string };
const isSync = (route: Route) => {
  try {
    const b = route.request().postDataJSON() as Sync | null;
    return b?.action === 'sync';
  } catch {
    return false;
  }
};

async function snapOf(page: Page, user: string): Promise<{ cursor: number; recs: number; texts: string } | null> {
  return page.evaluate((k) => {
    // Past the refusal the second test installs: the spec reads the disk, not what the app can.
    const read = (window as unknown as { e2eRealGetItem?: Storage['getItem'] }).e2eRealGetItem ?? Storage.prototype.getItem;
    const raw = read.call(localStorage, k);
    if (raw === null) return null;
    const s = JSON.parse(raw) as { cursor: number; recs: unknown[] };
    return { cursor: s.cursor, recs: s.recs.length, texts: raw };
  }, snapshotKey(user));
}

async function addReminder(page: Page, text: string) {
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('rem-add-field').fill(text);
  await page.getByTestId('rem-add-field').press('Enter');
}

test('a fresh sign-in saves no snapshot until its first sync has answered', async ({ page }) => {
  test.setTimeout(60_000);
  // Every sync waits here until the spec lets it go.
  const held: Route[] = [];
  await page.route('**/api/index.php', async (route) => {
    if (isSync(route)) held.push(route);
    else await route.fallback();
  });
  const user = `sf${String(Date.now()).slice(-8)}`;
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => held.length, { message: 'the first sync is on its way', timeout: 10_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1_500);
  expect(await snapOf(page, user), 'nothing is saved for the account before its first sync answers').toBeNull();

  // Let it answer: only then is the account's snapshot saved, holding what the answered sync made of it (a new
  // account's starters, seeded once the server has spoken; its cursor stays 0 until they are pushed).
  await page.unroute('**/api/index.php');
  for (const r of held.splice(0)) await r.fallback();
  await expect
    .poll(async () => (await snapOf(page, user))?.recs ?? -1, { message: 'the saved snapshot is the synced one', timeout: 15_000 })
    .toBeGreaterThan(0);
});

test('a snapshot that cannot be read is not written over by the next sync', async ({ page, context }) => {
  test.setTimeout(90_000);
  const user = `sr${String(Date.now()).slice(-8)}`;
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => (await snapOf(page, user))?.recs ?? -1, { timeout: 15_000 }).toBeGreaterThan(0);

  // An edit the server never receives: it lives only in this device's snapshot.
  await page.route('**/api/index.php', (route) => (isSync(route) ? route.abort() : route.fallback()));
  await page.getByTestId('tab-reminders').click();
  await addReminder(page, 'only on this device');
  await expect(page.getByTestId('rem-row').filter({ hasText: 'only on this device' })).toBeVisible();
  await expect
    .poll(async () => (await snapOf(page, user))?.texts.includes('only on this device') ?? false, { timeout: 10_000 })
    .toBe(true);

  // The next launch cannot read that snapshot (storage refusing, as AsyncStorage can), and the server is reachable again.
  // The marker is per tab and read on each load, so the refusal can be switched off again below.
  await context.addInitScript((key) => {
    if (sessionStorage.getItem('e2e.failsnap') !== '1') return;
    const real = Storage.prototype.getItem;
    (window as unknown as { e2eRealGetItem: Storage['getItem'] }).e2eRealGetItem = real;
    Storage.prototype.getItem = function (this: Storage, k: string) {
      if (this === window.localStorage && k === key) throw new Error('e2e: storage refused the read');
      return real.call(this, k);
    };
  }, snapshotKey(user));
  await page.evaluate(() => sessionStorage.setItem('e2e.failsnap', '1'));
  await page.unroute('**/api/index.php');
  await page.reload();
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  // Long enough for the boot's sync, and the save after it, to have happened.
  await page.waitForTimeout(4_000);

  // Storage reads again: the unsent edit is still on disk, and the next launch sends it.
  await page.evaluate(() => sessionStorage.removeItem('e2e.failsnap'));
  expect((await snapOf(page, user))?.texts.includes('only on this device'), 'the unread snapshot was not written over').toBe(true);
  await page.reload();
  await page.getByTestId('tab-reminders').click();
  await expect(page.getByTestId('rem-row').filter({ hasText: 'only on this device' })).toBeVisible({ timeout: 20_000 });

  // And it reached the server: a browser that never saw this device's storage finds it.
  const fresh = await context.browser()!.newContext();
  const p2 = await fresh.newPage();
  await signIn(p2, user);
  await p2.getByTestId('tab-reminders').click();
  await expect(p2.getByTestId('rem-row').filter({ hasText: 'only on this device' })).toBeVisible({ timeout: 20_000 });
  await fresh.close();
});
