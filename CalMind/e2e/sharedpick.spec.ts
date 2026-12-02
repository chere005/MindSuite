import { expect, test, type Page } from '@playwright/test';
import { enroll } from './account';

/**
 * The folder picker opened while the partner's folders are still loading.
 *
 * A reload that lands on a shared folder draws the own-folders screen first and swaps to the shared one once `shared_pull`
 * answers. Each screen had its own picker with its own open/closed state, so a tap on the picker in between opened a menu
 * the swap then threw away: the menu vanished under the finger and the shared rows never showed (sharedfail.spec.ts lost
 * its `pick-shared-Reminders` that way whenever the pull came back after its tap). The pull is held here, so it is not a race.
 */
let seq = 0;
async function signup(page: Page): Promise<string> {
  const user = `sp${Date.now()}${seq++}`;
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 10_000 });
  return user;
}

test('a picker opened before the shared folders arrive stays open and shows them', async ({ browser }) => {
  test.setTimeout(90_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  try {
    const userB = await signup(pageB);
    const userA = await signup(pageA);

    await pageA.getByTestId('tab-reminders').click();
    await pageA.getByTestId('secadd-General').first().click();
    await pageA.getByTestId('rem-add-field').fill('fold towels');
    await pageA.getByTestId('rem-add-field').press('Enter');
    await pageA.getByTestId('topbar-sync').click();
    await pageA.getByText('Settings', { exact: true }).click();
    await pageA.getByTestId('open-share').click();
    await pageA.getByTestId('share-add-partner').fill(userB);
    await pageA.getByTestId('share-add-partner').press('Enter');
    await pageA.getByTestId('share-folders-Reminders').click();
    await pageA.getByText('Done', { exact: true }).click();

    await pageB.getByTestId('topbar-sync').click();
    await pageB.getByText('Settings', { exact: true }).click();
    await pageB.getByTestId('open-share').click();
    await pageB.getByTestId('share-add-partner').fill(userA);
    await pageB.getByTestId('share-add-partner').press('Enter');
    await expect(pageB.getByText('sharing', { exact: true })).toBeVisible({ timeout: 10_000 });
    await pageB.getByText('Done', { exact: true }).click();
    await pageB.getByTestId('tab-reminders').click();
    await pageB.getByTestId('pick-reminders').click();
    await pageB.getByTestId('pick-shared-Reminders').click();
    await expect(pageB.getByText('fold towels')).toBeVisible({ timeout: 10_000 });

    // Hold the partner's folders back across a reload, open the picker on the screen drawn meanwhile, then let them in.
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let pulls = 0;
    await pageB.route('**/api/index.php*', async (route) => {
      if ((route.request().postData() ?? '').includes('"shared_pull"')) { pulls++; await held; }
      await route.continue().catch(() => {});
    });
    await pageB.reload();
    await expect.poll(() => pulls, { timeout: 15_000 }).toBeGreaterThan(0);
    await pageB.getByTestId('pick-reminders').click();
    await expect(pageB.getByTestId('pick-all')).toBeVisible();
    await expect(pageB.getByTestId('pick-shared-Reminders')).toHaveCount(0);
    release();
    await expect(pageB.getByTestId('pick-shared-Reminders')).toBeVisible({ timeout: 10_000 });
    await pageB.getByTestId('pick-shared-Reminders').click();
    await expect(pageB.getByText('fold towels')).toBeVisible({ timeout: 10_000 });
    await pageB.unrouteAll({ behavior: 'wait' });
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});
