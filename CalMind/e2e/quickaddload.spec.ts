import { expect, test } from '@playwright/test';
import { enroll } from './account';

/**
 * Quick add before the account's first sync has answered.
 *
 * The starter calendar and lists are made only after that sync (store.tsx), so for a moment after sign-in there is
 * nowhere to file a line. Enter then threw inside its handler: the line stayed in the field, nothing was filed and
 * nothing said why (the wide layout under load, 2 Enters in 12). The sync is held here, so it is not a race: the
 * field must say why and keep the line, and the same Enter once the sync answers files it.
 */
test('a line entered before the first sync answers says why and keeps the line; once it answers it files', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 1100 });
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/index.php*', async (route) => {
    if ((route.request().postData() ?? '').includes('"action":"sync"')) await held;
    await route.continue().catch(() => {});
  });
  try {
    await enroll(page, `ql${Date.now()}`);
    await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 10_000 });
    const field = page.getByTestId('quick-add');
    for (const kind of ['event', 'reminder'] as const) {
      await page.getByTestId(`quick-kind-${kind}`).click();
      await field.fill(`Early ${kind} 9am`);
      await field.press('Enter');
      await expect(page.getByText(/still loading\. Try again in a moment\./)).toBeVisible();
      await expect(field).toHaveValue(`Early ${kind} 9am`);
    }
    expect(errors, 'nothing threw').toEqual([]);
    const answered = page.waitForResponse((r) => (r.request().postData() ?? '').includes('"action":"sync"') && r.status() === 200);
    release();
    await answered;
    // The same line, entered again once the starters are made (a moment after the sync's answer): filed.
    await expect(async () => {
      await field.press('Enter');
      await expect(field).toHaveValue('', { timeout: 500 });
    }).toPass({ timeout: 15_000 });
    await expect(page.getByText(/still loading/)).toHaveCount(0);
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

/**
 * The same moment, a step later: the account's own sync has answered, MealMind's has not. The starters used to wait for
 * both, so the app said it was loaded, offered no list, and told a new account "There is no list to file this into."
 * MealMind's sync is held here, so it is not a race: the first line files on its first Enter.
 */
test("the starter lists are there once the account's own sync answers, however slow MealMind's is", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let waiting = false;
  await page.route('**/api/index.php*', async (route) => {
    if ((route.request().postData() ?? '').includes('"space":"chef"')) { waiting = true; await held; }
    await route.continue().catch(() => {});
  });
  try {
    await enroll(page, `qc${Date.now()}`);
    await expect.poll(() => waiting, { timeout: 10_000 }).toBe(true);
    const field = page.getByTestId('quick-add');
    for (const kind of ['event', 'reminder'] as const) {
      await page.getByTestId(`quick-kind-${kind}`).click();
      await field.fill(`First ${kind} 9am`);
      await field.press('Enter');
      await expect(field, `the first ${kind} is filed`).toHaveValue('');
    }
    await expect(page.getByText(/to file this into/)).toHaveCount(0);
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
});
