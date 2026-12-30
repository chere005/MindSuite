import { expect, test, type Page } from '@playwright/test';
import { apiLogin, farDate, field, login, overlayList, resetPrefs, unique, type Api } from './helpers';
import { OWNER, PARTNER, OWNER_NAME, PARTNER_NAME } from './people';

// With a third list on top of Both, the line between the two people still makes one thing for both of us (the owner, 2026-12-30): on the
// schedule, in the priorities and on a blank to-do line. The middle third of the two people's columns is that line; the hover covers those
// two columns, never the list's.
test.afterEach(async ({ baseURL }) => { await resetPrefs(baseURL!); });
const PAIR = `${OWNER_NAME} and ${PARTNER_NAME}`, LINE = 1 / 3;   // the line between lanes 1 and 2 of three

async function withList(page: Page, baseURL: string, days: number, run: (owner: Api, date: string, listId: string) => Promise<void>) {
  const owner = await apiLogin(baseURL, OWNER), date = farDate(days), name = unique('Camp'), id = crypto.randomUUID();
  expect((await owner.post({ action: 'saveList', id, name, color: 'blue', revision: 0 })).status()).toBe(200);
  try {
    await login(page);
    await page.locator('#jump-date').fill(date);
    await expect(page.locator('#sidebar .date-row.selected')).toHaveAttribute('data-date', date);
    await overlayList(page, name);
    await expect(page.getByRole('button', { name: `Lists: Both + ${name}`, exact: true })).toBeVisible();
    await run(owner, date, id);
  } finally {
    await owner.post({ action: 'savePrefs', selection: { base: 'both', overlays: [] } });
    const all = await owner.snapshot();
    for (const item of [...all.tasks, ...all.priorities, ...all.events].filter((i: { date: string }) => i.date === date)) { await owner.post({ action: 'delete', id: item.id, revision: item.revision, confirm: true }); }
    const list = (await owner.snapshot()).lists.find((l: { id: string }) => l.id === id);
    if (list) { await owner.post({ action: 'deleteList', id, revision: list.revision, confirm: true }); }
    await owner.dispose();
  }
}
/** The drawn cell lies over the first two of the three columns of `box`. */
async function overPair(page: Page, selector: string, box: { x: number; width: number }) {
  const g = (await page.locator(selector).boundingBox())!;
  expect(Math.abs(g.x - box.x)).toBeLessThanOrEqual(4);
  expect(Math.abs(g.x + g.width - (box.x + box.width * 2 / 3))).toBeLessThanOrEqual(5);
}

test('the schedule: the line between the two of us is an entry for both, over our two lanes; each lane is still its own', async ({ page, baseURL }) => {
  await withList(page, baseURL!, 402, async (owner, date, listId) => {
    const slot = (lane: number) => page.locator(`.day-slot[data-lane="${lane}"][data-hour="3"]`).first();
    const a = (await slot(0).boundingBox())!, c = (await slot(2).boundingBox())!;
    const box = { x: a.x, width: c.x + c.width - a.x }, y = a.y + a.height * 0.25;
    for (const [across, color] of [[0.08, 'green'], [LINE, 'purple'], [0.6, 'yellow'], [0.9, 'blue']] as const) {
      await page.mouse.move(box.x + box.width * across, y);
      await expect(page.locator('.day-preview')).toHaveAttribute('data-c', color);
    }
    await page.mouse.move(box.x + box.width * LINE, y);
    await expect(page.locator('.day-preview')).toHaveAttribute('data-c', 'purple');
    await overPair(page, '.day-preview', box);
    await page.mouse.click(box.x + box.width * LINE, y);
    await expect(page.locator('.day-ev.day-editing')).toBeVisible();
    await page.keyboard.type('Dinner out');
    await page.keyboard.press('Enter');
    await expect(page.locator('.day-ev:not(.day-editing)', { hasText: 'Dinner out' })).toHaveAttribute('data-c', 'purple');
    await overPair(page, '.day-ev:not(.day-editing):has-text("Dinner out")', box);
    await page.screenshot({ path: test.info().outputPath('between.png') });
    await expect.poll(async () => (await owner.snapshot()).events.filter((e: { date: string }) => e.date === date).map((e: { owners: string[] }) => [...e.owners].sort())).toEqual([[OWNER, PARTNER].sort()]);
    // A click well inside a lane is still that lane's alone.
    const later = (await page.locator('.day-slot[data-lane="0"][data-hour="7"]').first().boundingBox())!, y7 = later.y + later.height * 0.25;
    for (const [across, text] of [[0.6, 'Hers'], [0.9, 'The list']] as const) {
      await page.mouse.click(box.x + box.width * across, y7);
      await expect(page.locator('.day-ev.day-editing')).toBeVisible();
      await page.keyboard.type(text);
      await page.keyboard.press('Enter');
      await expect(page.locator('.day-ev:not(.day-editing)', { hasText: text })).toBeVisible();
    }
    const of = async (text: string) => (await owner.snapshot()).events.find((e: { text: string; date: string }) => e.date === date && e.text === text)?.owners;
    await expect.poll(() => of('Hers')).toEqual([PARTNER]);
    await expect.poll(() => of('The list')).toEqual([listId]);
  });
});

test('the priorities: the line between is one priority for both, the list\'s cell stays beside it', async ({ page, baseURL }) => {
  await withList(page, baseURL!, 403, async (owner, date) => {
    const row = page.locator('.day-prow[data-line="2"] .day-pcells'), box = (await row.boundingBox())!, y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * LINE, y);
    await expect(page.locator('.day-pcells .day-newcell')).toHaveAttribute('data-c', 'purple');
    await overPair(page, '.day-pcells .day-newcell', box);
    await page.mouse.click(box.x + box.width * LINE, y);
    await expect(field(page, `New priority 2 for ${PAIR}`)).toBeFocused();
    await page.keyboard.type('Book the trip');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Priority 2: Book the trip, Both', exact: true })).toBeVisible();
    await overPair(page, '.day-prow[data-line="2"] .day-cell[data-id]', box);
    await expect(page.locator('.day-prow[data-line="2"] .day-blank')).toHaveCount(1);
    expect((await owner.snapshot()).priorities.filter((p: { date: string }) => p.date === date).map((p: { owners: string[] }) => p.owners.length)).toEqual([2]);
    // A line with the list's priority on it still has the line between the two of us.
    const next = page.locator('.day-prow[data-line="3"] .day-pcells'), b3 = (await next.boundingBox())!;
    await page.mouse.click(b3.x + b3.width * 0.9, b3.y + b3.height / 2);
    await page.keyboard.type('Pack');
    await page.keyboard.press('Enter');
    await expect(page.locator('.day-prow[data-line="3"] .day-cell[data-id]')).toHaveCount(1);
    await page.mouse.move(b3.x + b3.width * LINE, b3.y + b3.height / 2);
    await expect(page.locator('.day-pcells .day-newcell')).toHaveAttribute('data-c', 'purple');
    // Where one of us already has a priority on the line, the other's blank is theirs alone.
    const last = page.locator('.day-prow[data-line="4"] .day-pcells'), b4 = (await last.boundingBox())!;
    await page.mouse.click(b4.x + b4.width * 0.08, b4.y + b4.height / 2);
    await page.keyboard.type('Mine');
    await page.keyboard.press('Enter');
    await expect(page.locator('.day-prow[data-line="4"] .day-cell[data-id]')).toHaveCount(1);
    await page.mouse.move(b4.x + b4.width * 0.4, b4.y + b4.height / 2);
    await expect(page.locator('.day-pcells .day-newcell')).toHaveAttribute('data-c', 'yellow');
  });
});

test('a blank to-do line: the line between is one to-do for both, and so is Shift on either of our columns', async ({ page, baseURL }) => {
  await withList(page, baseURL!, 404, async (owner, date) => {
    const line = page.locator('.day-free[data-slot="3"]').first(), box = (await line.boundingBox())!, y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * LINE, y);
    await expect(page.locator('.todo-newcell')).toHaveAttribute('data-side', 'both');
    await expect(page.locator('.todo-newcell')).toHaveAttribute('data-c', 'purple');
    await overPair(page, '.todo-newcell', box);
    await page.keyboard.down('Shift');
    await page.mouse.move(box.x + box.width * 0.6, y);
    await expect(page.locator('.todo-newcell')).toHaveAttribute('data-side', 'both');
    await page.mouse.move(box.x + box.width * 0.9, y);
    await expect(page.locator('.todo-newcell')).toHaveAttribute('data-c', 'blue');
    await page.keyboard.up('Shift');
    await page.mouse.click(box.x + box.width * LINE, y);
    await expect(field(page, `New to-do for ${PAIR}`)).toBeFocused();
    await page.keyboard.type('Water the plants');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('checkbox', { name: 'Complete Water the plants', exact: true })).toHaveAttribute('data-c', 'purple');
    expect((await owner.snapshot()).tasks.filter((t: { date: string }) => t.date === date).map((t: { owners: string[] }) => t.owners.length)).toEqual([2]);
  });
});
