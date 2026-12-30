import { expect, test } from '@playwright/test';
import { apiLogin, login, resetPrefs, unique } from './helpers';
import { OWNER, PARTNER } from './people';

// The phone's half of line-between.spec.ts: a finger has no hover, so a tap on the line between the two people, with a list on top, is the whole of it.
test.afterEach(async ({ baseURL }) => { await resetPrefs(baseURL!); });
test('a tap on the line between the two of us is an entry for both, with a third planner showing', async ({ page, baseURL }) => {
  const owner = await apiLogin(baseURL!, OWNER), id = crypto.randomUUID();
  expect((await owner.post({ action: 'saveList', id, name: unique('Camp'), color: 'blue', revision: 0 })).status()).toBe(200);
  await owner.post({ action: 'savePrefs', selection: { base: 'both', overlays: [id] } });
  try {
    await login(page);
    const slot = (lane: number) => page.locator(`.day-slot[data-lane="${lane}"][data-hour="3"]`).first();
    const a = (await slot(0).boundingBox())!, c = (await slot(2).boundingBox())!, width = c.x + c.width - a.x;
    await page.touchscreen.tap(a.x + width / 3 - 2, a.y + a.height * 0.25);
    await expect(page.locator('.day-ev.day-editing').first()).toBeVisible();
    await page.keyboard.type('Dinner');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await owner.snapshot()).events.filter((e: { text: string }) => e.text === 'Dinner').map((e: { owners: string[] }) => [...e.owners].sort())).toEqual([[OWNER, PARTNER].sort()]);
  } finally {
    await owner.post({ action: 'savePrefs', selection: { base: 'both', overlays: [] } });
    for (const e of (await owner.snapshot()).events.filter((x: { text: string }) => x.text === 'Dinner')) { await owner.post({ action: 'delete', id: e.id, revision: e.revision, confirm: true }); }
    const list = (await owner.snapshot()).lists.find((l: { id: string }) => l.id === id);
    if (list) { await owner.post({ action: 'deleteList', id, revision: list.revision, confirm: true }); }
    await owner.dispose();
  }
});
