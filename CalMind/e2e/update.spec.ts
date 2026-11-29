import { expect, test, type Page } from '@playwright/test';
import { signup } from './account';

/**
 * Taking a newer build without being asked, and — much more importantly —
 * not taking one over and over.
 *
 * An installed home-screen app is resumed rather than reloaded, so it can sit
 * on an old page indefinitely while every deploy passes it by. That was
 * measured on the simulator: a read-out confirmed present in the SERVED
 * bundle never appeared in the installed app across several relaunches.
 *
 * The failure mode of the fix is far worse than the bug, which is why the
 * second test here is the one that matters: a version check that answers
 * wrongly, or a reload that lands on the same page it started from, is an app
 * that reloads for ever and can never be used at all.
 */
const NEW_BUNDLE = 'index-00000000000000000000000000000000.js';

// The updater is GATED, not gone. Installing the build that carried it
// unconditionally gave a blank screen on a home-screen web app,
// reproducibly, while the same bundle rendered correctly in Chromium, in
// headless WebKit and in Safari on the same simulator — so store.tsx now
// runs it only for `?autoupdate=1`.
//
// These used to be skipped outright, and the comment here said the wiring was
// 'commented out', which stopped being true when it became a flag. That left
// SHIPPING code with no browser-side coverage at all: anyone on that URL runs
// the updater, and the failure mode is an app that reloads for ever and can
// never be used. So they run against the flag instead — the same code path,
// asked for explicitly, which is exactly what the flag is for.
test.describe.configure({ mode: 'serial' });

/** The app with the updater switched on — what these tests are about. */
const WITH_UPDATER = '.?autoupdate=1';

// Each case signs in first, before it starts counting navigations: a signed-out browser is sent on to the site's
// /account/, and the updater is the app's. And waits for the first sync: a fresh account's defaults are unsent work until
// then, and unsent work holds every update back (store.tsx), which is a different guard from the one under test.
async function settledAccount(page: Page): Promise<void> {
  await signup(page, 'upd');
  // The STORED snapshot, not the bar: the updater's check on open reads the unsent work the load restored, and a page
  // can be gone before it stores the snapshot its first sync cleaned. So: load, let it sync, look; again if need be.
  const stored = () => page.evaluate(() => {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith('calmind.snapshot.'));
    const dirty = keys.map((k) => (JSON.parse(localStorage.getItem(k) ?? '{}') as { dirty?: unknown[] }).dirty?.length ?? 0);
    return keys.length > 0 ? dirty.reduce((a, b) => a + b, 0) : -1;
  });
  for (let i = 0; i < 4 && (await stored()) !== 0; i++) {
    await page.goto('.');
    await expect(page.getByTestId('topbar-sync').first()).toHaveAttribute('aria-label', /synced/, { timeout: 20_000 });
    await expect.poll(stored, { timeout: 3_000 }).toBe(0).catch(() => {});
  }
  expect(await stored(), 'the first sync is stored').toBe(0);
}

// No service worker: signing in loads the app, which installs tools/sw.js, and the updater's index.html fetch from a page
// the worker controls goes through the worker, where page.route() cannot see it. (Signed out, as these cases used to
// start, no worker controlled the page yet.) offlineboot.spec.ts is the worker's own spec.
test.use({ serviceWorkers: 'block' });

test('a build the server no longer serves is replaced, once', async ({ page }) => {
  test.setTimeout(60_000);
  await settledAccount(page);

  // The server is made to advertise a DIFFERENT entry bundle than the one the
  // page is running, which is exactly the shape of a deploy that has landed
  // while this page stayed open.
  let served = 0;
  await page.route('**/index.html?**', async (route) => {
    served++;
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!DOCTYPE html><html><body><script src="/calmind/_expo/static/js/web/${NEW_BUNDLE}"></script></body></html>`,
    });
  });

  const navigations: string[] = [];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigations.push(f.url()); });

  await page.goto(WITH_UPDATER);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });

  // It noticed and moved to a fresh URL, which is what forces a real fetch
  // rather than whatever the cache still has.
  await expect.poll(() => page.url(), { timeout: 10_000 }).toContain('b=');
  expect(served, 'it asked the server what it is serving').toBeGreaterThan(0);

  // And then it settles. Give it long enough to have gone round several times
  // if it were going to: the check runs on open and on every return to
  // visibility, so a wrong answer here is an app that can never be used.
  const after = navigations.length;
  await page.waitForTimeout(3_000);
  expect(navigations.length, `it reloaded and stopped; urls: ${JSON.stringify(navigations.slice(-4))}`)
    .toBe(after);
});

test('the ordinary case is no reload at all', async ({ page }) => {
  test.setTimeout(60_000);
  await settledAccount(page);
  const navigations: string[] = [];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigations.push(f.url()); });

  await page.goto(WITH_UPDATER);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(3_000);

  // One navigation: the one this test asked for. The page is running exactly
  // what the server is serving, so there is nothing to do and it must do
  // nothing — including on the check that runs at open.
  expect(navigations.length, `a current page must sit still; urls: ${JSON.stringify(navigations)}`).toBe(1);
  expect(page.url()).not.toContain('b=');
});

test('a half-typed field stops the update, however stale the page is', async ({ page }) => {
  test.setTimeout(60_000);
  await settledAccount(page);

  // Server advertising something else, so the ONLY thing standing between
  // this page and a reload is the text in the field.
  await page.route('**/index.html?**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!DOCTYPE html><html><body><script src="/calmind/_expo/static/js/web/${NEW_BUNDLE}"></script></body></html>`,
    });
  });

  const navigations: string[] = [];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigations.push(f.url()); });

  await page.goto(WITH_UPDATER);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  // The open-time check has run by now and, with every field empty, has taken
  // the new build. Get back to a settled page before the real assertion.
  await expect.poll(() => page.url(), { timeout: 10_000 }).toContain('b=');
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  const settled = navigations.length;

  // Clear the "already tried this build" note first. Without this the page
  // would sit still because of THAT guard and the assertion below would pass
  // whether or not a half-typed field means anything — the check would be
  // testing nothing, which is the trap this suite keeps falling into.
  await page.evaluate(() => window.localStorage.removeItem('calmind.updateTried'));
  await page.getByTestId('tab-reminders').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('rem-add-field').fill('half-typed');
  // Returning to the app is what triggers a check, and it is exactly when a
  // field left mid-word is still sitting there.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(2_000);

  expect(navigations.length, 'the page stayed put while a field held text').toBe(settled);
  await expect(page.getByTestId('rem-add-field'), 'and the words are still there').toHaveValue('half-typed');
});
