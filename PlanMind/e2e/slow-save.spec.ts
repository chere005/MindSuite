import { expect, test, type Page } from '@playwright/test';
import { apiLogin, farDate, field, login, pickList, resetPrefs, showHalf, unique } from './helpers';
import { OWNER, OWNER_NAME } from './people';

// The server's answer can take a while (a phone on a poor line). Whoever goes on to something else meanwhile keeps the keyboard there: the
// draw that follows a save used to take it back, which shut a menu just opened. Desktop project. Each test owns a far-away date.
test.afterEach(async ({ baseURL }) => { await resetPrefs(baseURL!); });

/** Holds the page's adds back until `answer`. */
async function slowAdds(page: Page) {
  const held: Array<() => void> = [];
  await page.route(/api\.php/, async route => {
    if (route.request().method() === 'POST' && (route.request().postData() ?? '').includes('"add"')) { await new Promise<void>(done => { held.push(done); }); }
    await route.continue();
  });
  return { sent: () => expect.poll(() => held.length).toBe(1), answer: () => held[0]!() };
}
const saved = (page: Page, text: string) => page.getByRole('button', { name: `Edit ${text}`, exact: true });
const ways = [
  { what: 'a to-do on a blank line', view: 'day', saved,
    start: async (page: Page, text: string) => { await page.locator('.day-tasks > li[data-slot="3"]').click(); await field(page, `New to-do for ${OWNER_NAME}`).fill(text); } },
  { what: 'a to-do in the add field', view: 'day', saved,
    start: async (page: Page, text: string) => { await page.locator('.day-add-title').fill(text); } },
  { what: 'a schedule entry', view: 'day', saved: (page: Page, text: string) => page.locator('.day-ev:not(.day-editing)', { hasText: text }),
    start: async (page: Page, text: string) => { await showHalf(page, 'am'); await page.getByRole('button', { name: 'Add schedule entry', exact: true }).press('Enter'); await field(page, 'New entry').fill(text); } },
  { what: "a week's to-do in the add field", view: 'week', saved,
    start: async (page: Page, text: string) => { await page.locator('.wm-add-title').fill(text); } },
];
ways.forEach(({ what, view, start, saved: done }, i) => test(`the keyboard stays where the person went while the save was on its way: ${what}`, async ({ page, baseURL }) => {
  const owner = await apiLogin(baseURL!, OWNER), date = farDate(740 + 14 * i), text = unique('Slow');
  try {
    await login(page); await pickList(page, OWNER_NAME);
    await page.locator('#jump-date').fill(date);
    await expect(page.locator('#sidebar .date-row.selected')).toHaveAttribute('data-date', date);
    if (view !== 'day') { await page.locator(`#sidebar [data-view="${view}"]`).click(); }
    const adds = await slowAdds(page);
    await start(page, text);
    await page.keyboard.press('Enter');
    await adds.sent();
    await page.getByRole('button', { name: /^Lists: / }).click();
    const menu = page.getByRole('group', { name: 'Lists', exact: true });
    await expect(menu.locator(':focus')).toHaveCount(1);
    adds.answer();
    await expect(done(page, text)).toBeVisible();
    await page.waitForTimeout(100); // a late focus move comes with the draw that follows the answer
    await expect(menu.locator(':focus')).toHaveCount(1);
  } finally {
    const all = await owner.snapshot();
    for (const item of [...all.tasks, ...all.events].filter((x: { title?: string; text?: string }) => (x.title ?? x.text) === text)) {
      await owner.post({ action: 'delete', id: item.id, revision: item.revision, confirm: true });
    }
    await owner.dispose();
  }
}));
