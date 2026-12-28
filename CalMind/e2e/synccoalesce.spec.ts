import { expect, test, type Page } from '@playwright/test';
import { enroll } from './account';
import { inQuiet } from './quiet';

/**
 * An edit made DURING a slow sync still goes out promptly.
 *
 * The in-flight guard that stops a stalled sync stacking another every thirty
 * seconds has a cost if it merely drops the request: a running sync carries
 * only what was dirty when it STARTED, so an edit made while it is in flight
 * is not in it, and its own debounced push is thrown away. The next chance is
 * the thirty-second poll — on a slow link, half a minute of a reminder living
 * on one device while the app says nothing is wrong.
 *
 * So the request is remembered and one more pass runs when the current one
 * finishes. This asserts the SECOND sync happens, within seconds rather than
 * within the poll.
 */
async function signup(page: Page): Promise<string> {
  const user = `sc${String(Date.now()).slice(-7)}`;
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  return user;
}

test('an edit during a slow sync is not left waiting for the poll', async ({ page }) => {
  test.setTimeout(90_000);
  await signup(page);

  // Every sync takes two seconds — long enough that the debounced push for an
  // edit made during one lands while it is still in flight.
  let syncs = 0;
  await page.route('**/api/index.php*', async (route) => {
    if ((route.request().postData() ?? '').includes('"sync"')) {
      syncs += 1;
      await new Promise((r) => setTimeout(r, 2_000));
    }
    await route.continue();
  });

  await page.getByTestId('tab-reminders').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('rem-add-field').fill('first');
  await page.getByTestId('rem-add-field').press('Enter');

  // Wait for that sync to be under way, then edit again on top of it.
  await page.waitForTimeout(1_200);
  const before = syncs;
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('rem-add-field').fill('second, mid-flight');
  await page.getByTestId('rem-add-field').press('Enter');

  // Well short of the 30s poll: anything that happens here is the coalesced
  // pass, not the interval.
  await page.waitForTimeout(9_000);
  expect(
    syncs,
    `no sync followed the mid-flight edit (${before} before, ${syncs} after) — it is waiting for the poll`,
  ).toBeGreaterThan(before);
});

/**
 * The same rule, timed: the coalesced pass runs the moment the in-flight sync ENDS.
 *
 * The test above stopped pinning it when core's freshness loop arrived (2026-12-18): the loop retries an owed edit at
 * its next probe (4 s focused), so a dropped request still went out inside its nine seconds. Removing syncNow's
 * syncAgain then cost up to a probe interval and failed nothing. So this one measures the gap between the in-flight
 * syncNow finishing (its last sync request answered, the chef space's) and the next own-store sync starting: about
 * nothing with syncAgain, a whole probe interval without it.
 */
test('the mid-flight edit goes out as soon as the running sync ends, not at the next probe', async ({ page }) => {
  test.setTimeout(90_000);
  await signup(page);
  await inQuiet((judged) => followsTheRunningSync(page, judged));
});

async function followsTheRunningSync(page: Page, judged: boolean) {
  type Req = { space: string; start: number; end: number };
  const reqs: Req[] = [];
  await page.route('**/api/index.php*', async (route) => {
    const body = route.request().postData() ?? '';
    if (!body.includes('"action":"sync"')) return route.continue();
    const r: Req = { space: /"space":"([^"]*)"/.exec(body)?.[1] ?? '', start: Date.now(), end: Infinity };
    reqs.push(r);
    await new Promise((res) => setTimeout(res, 2_000));
    await route.continue();
    r.end = Date.now();
  });

  await page.getByTestId('tab-reminders').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('rem-add-field').fill('first');
  await page.getByTestId('rem-add-field').press('Enter');
  // The first edit's own-store sync is under way (it is held 2 s; the chef space's follows it, also held).
  await expect.poll(() => reqs.filter((r) => r.space === '').length, { timeout: 10_000 }).toBeGreaterThan(0);
  const first = reqs.filter((r) => r.space === '').length;

  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('rem-add-field').fill('second, mid-flight');
  await page.getByTestId('rem-add-field').press('Enter');

  await expect.poll(() => reqs.filter((r) => r.space === '').length, { timeout: 15_000 }).toBeGreaterThan(first);
  const next = reqs.filter((r) => r.space === '')[first]!;
  // The in-flight syncNow ended about when the last request that started before `next` was handed on (`end` is when
  // the route let it go, not when the server answered). Measured 2026-12-18: ~1.2 s with syncAgain (the server's
  // answer, then the note-documents check), 4.0 s with it removed (the focused probe interval).
  const ended = Math.max(...reqs.filter((r) => r.start < next.start).map((r) => r.end));
  expect(Number.isFinite(ended), 'the mid-flight edit must arrive while a sync was running').toBe(true);
  if (judged) expect(
    next.start - ended,
    'the coalesced pass waited for the freshness loop instead of following the running sync (syncNow syncAgain)',
  ).toBeLessThan(2_500);
}
