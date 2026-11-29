/**
 * The watch tick, round-tripped through a DEPLOYED test instance, on the suite's shared sign-in.
 *
 * The wrist's whole loop is: the phone pushes `watchFeed` JSON over WatchConnectivity, the wrist shows rows, a tap sends one
 * id back, the phone applies `reminderToggle` and syncs, and every other device learns of it. The only link a test cannot
 * drive is WatchConnectivity itself (native, and covered by the swift seam checkers); everything else is exercised here
 * with the REAL code at every step: the feed a wrist would receive is built by core's `watchFeed`, the tick is applied
 * exactly as store.tsx's onWatchTick handler applies it, and the sync rides core's own SyncEngine against the target's
 * API with a bearer from the API's login, the way a native client holds one.
 *
 * The browser side signs in the real way: the app sends it to the target's /account/ and back (e2e/account.ts).
 *
 * Opt-in (e2e/live.ts has the rules; nothing runs against production, and there is no default target):
 *
 *   CALMIND_LIVE_URL=https://test.<domain>/calmind/ CALMIND_LIVE_USER=… CALMIND_LIVE_PASSWORD=… npx playwright test live-watchtick
 *   CALMIND_LIVE_URL=http://127.0.0.1:PORT/calmind/ npx playwright test live-watchtick   # the harness standing in
 *
 * A named account keeps the one reminder this adds, ticked done (a unique text, so reruns never collide); the API token
 * the spec mints is revoked at the end.
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import { SyncEngine, reminderToggle, todayStr, watchFeed, type Rec, type Transport } from '@calmind/core';
import { bearer, signIn } from './account';
import { LIVE, SKIP_NO_ACCOUNT, SKIP_NO_TARGET, accountAvailable, liveAccount } from './live';

test.skip(!LIVE, SKIP_NO_TARGET);
test.skip(!accountAvailable(LIVE), SKIP_NO_ACCOUNT);

const transport =
  (request: APIRequestContext, api: string, token: string): Transport =>
  async (req) => {
    const res = await request.post(api, {
      headers: { Authorization: `Bearer ${token}` },
      data: { action: 'sync', cursor: req.cursor, changes: req.changes },
    });
    if (!res.ok()) throw new Error(`sync → ${res.status()}`);
    return (await res.json()) as Awaited<ReturnType<Transport>>;
  };

test('a tick from the wrist reaches the server and the phone hides the done row', async ({ page, request }) => {
  test.setTimeout(180_000);
  const t = LIVE!;
  const { user, password } = await liveAccount(request, t, 'livewt');
  const text = `wrist errand ${Date.now()}`;

  // Device A, the phone's UI: a real browser against the target, signed in through /account/.
  await signIn(page, user, { at: t.base, password, timeout: 30_000 });
  await page.getByTestId('tab-reminders').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('rem-add-field').fill(text);
  await page.getByTestId('rem-add-field').press('Enter');
  await expect(page.getByTestId('rem-row').filter({ hasText: text })).toBeVisible();

  // The phone's sync side, as core runs it, on a bearer of its own.
  const token = await bearer(request, user, password, t.api);
  try {
    const sync = transport(request, t.api, token);
    // The row is on screen; give its write the round trip to the server.
    await expect
      .poll(
        async () => {
          const probe = new SyncEngine();
          await probe.sync(sync);
          return probe.all().some((r) => r.type === 'reminder' && !r.deleted && (r as Rec<'reminder'>).payload.text === text);
        },
        { timeout: 30_000 },
      )
      .toBe(true);

    // Pull the account and build the very JSON the wrist would be pushed.
    const phone = new SyncEngine();
    await phone.sync(sync);
    const feed = watchFeed(phone.all(), todayStr());
    const row = feed.items.find((i) => i.text === text);
    expect(row, 'the feed the wrist receives lists the new reminder').toBeTruthy();

    // The wrist answers with the id; the phone applies it exactly as store.tsx's onWatchTick does (same lookup, same
    // toggle) and syncs.
    const rec = phone.all().find((r) => r.id === row!.id && r.type === 'reminder' && !r.deleted) as Rec<'reminder'> | undefined;
    expect(rec).toBeTruthy();
    phone.put({ ...rec!, payload: reminderToggle(rec!.payload, todayStr()) });
    await phone.sync(sync);

    // The next feed push would drop the row: a done reminder leaves the wrist.
    const after = new SyncEngine();
    await after.sync(sync);
    expect(watchFeed(after.all(), todayStr()).items.some((i) => i.id === row!.id)).toBe(false);

    // And the phone's own screen: reload re-syncs from the server, and the done row hides from the list, which is how a
    // person sees the tick land.
    await page.reload();
    await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('tab-reminders').click();
    await expect(page.getByTestId('rem-row').filter({ hasText: text })).toHaveCount(0, { timeout: 30_000 });
  } finally {
    // Revoke the bearer this run minted, so runs do not pile live tokens on a named account.
    const out = await request
      .post(t.api, { headers: { Authorization: `Bearer ${token}` }, data: { action: 'logout' } })
      .then((res) => (res.ok() ? null : `${res.status()}`), (e: Error) => e.message);
    if (out) console.error(`\n  ${t.base}: could not revoke the run's API token: ${out}\n`);
  }
});
