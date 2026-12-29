import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { apiLogin, farDate, field, login, resetPrefs, unique } from './helpers';
import { OWNER, OWNER_NAME, PARTNER } from './people';

// Words typed and not saved outlive the page (2026-12-28: nothing typed may be lost to a quit, an update or a crash). Every page here ends as a crash
// ends it: closed with no question asked and no write made.
const PREFIX = 'planmind.unsent.';
const blobs = (page: Page) => page.evaluate(p => Object.keys(localStorage).filter(k => k.startsWith(p)).map(k => localStorage.getItem(k)!), PREFIX);
const openDay = async (page: Page, date: string) => {
  await page.locator('#jump-date').fill(date);
  await expect(page.locator('#sidebar .date-row.selected')).toHaveAttribute('data-date', date);
};
/** The page ends after `words` were typed into it and kept; another opens in the same browser. */
async function crash(context: BrowserContext, page: Page, words: string): Promise<Page> {
  const before = (await blobs(page)).join();
  await expect.poll(async () => (await blobs(page)).join(), { timeout: 5000 }).not.toBe('');
  await page.waitForTimeout(1500); // what was typed last is down too
  const kept = (await blobs(page)).join();
  expect(kept, 'sealed').not.toContain(words);
  expect(kept.length).toBeGreaterThanOrEqual(before.length);
  await page.close({ runBeforeUnload: false });
  return context.newPage();
}
test.afterEach(async ({ baseURL }) => { await resetPrefs(baseURL!); });

test('a new to-do, a note and an edit on the Day come back after the page is gone, and nothing is kept once they are saved', async ({ context, page: first, baseURL }) => {
  const owner = await apiLogin(baseURL!, OWNER), date = farDate(910), title = unique('Milk'), words = unique('Half a thought'), id = crypto.randomUUID();
  expect((await owner.post({ action: 'add', id, kind: 'todo', scope: 'day', date, owners: [OWNER], title })).status()).toBe(200);
  let page = first;
  try {
    await login(page); await openDay(page, date);
    await page.getByLabel(`Notes for ${OWNER_NAME}`, { exact: true }).fill(`note ${words}`);
    await page.getByLabel('New task', { exact: true }).fill(`new ${words}`);
    await page.getByRole('button', { name: `Edit ${title}`, exact: true }).click();
    await field(page, `Edit task: ${title}`).fill(`edit ${words}`);
    page = await crash(context, page, words);
    await login(page);
    await expect(page.locator('#error-message')).toContainText('Not saved yet:');
    await openDay(page, date);
    await expect(page.getByLabel(`Notes for ${OWNER_NAME}`, { exact: true })).toHaveValue(`note ${words}`);
    await expect(page.getByLabel('New task', { exact: true })).toHaveValue(`new ${words}`);
    await page.getByRole('button', { name: `Edit ${title}`, exact: true }).click();
    await expect(field(page, `Edit task: ${title}`)).toHaveValue(`edit ${words}`);
    // Saved, all three: nothing stays in the browser.
    await field(page, `Edit task: ${title}`).press('Enter');
    await expect(page.getByRole('button', { name: `Edit edit ${words}`, exact: true })).toBeVisible();
    await page.getByLabel('New task', { exact: true }).press('Enter');
    await expect(page.getByRole('button', { name: `Edit new ${words}`, exact: true })).toBeVisible();
    await page.locator('.day-note', { has: page.getByLabel(`Notes for ${OWNER_NAME}`, { exact: true }) }).getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => blobs(page), { timeout: 5000 }).toEqual([]);
  } finally {
    const s = await owner.snapshot();
    for (const t of s.tasks.filter((t: { date: string }) => t.date === date)) { await owner.post({ action: 'delete', id: t.id, revision: t.revision, confirm: true }); }
    const n = s.notes.find((n: { key: string }) => n.key.includes(date));
    if (n) { await owner.post({ action: 'saveNote', scope: 'day', period: date, listId: OWNER, field: 'notes', text: '', revision: n.revision }); }
  }
});

test('a new priority on its own day, and the Week\'s and Month\'s add boxes, come back too', async ({ context, page: first }) => {
  const date = farDate(931), words = unique('First');
  const line = (p: Page) => field(p, /^New priority 1 for /);
  const add = (p: Page) => p.getByLabel('New to-do', { exact: true });
  let page = first;
  await login(page); await openDay(page, date);
  await page.getByRole('button', { name: /^Add priority 1 for / }).first().click();
  await line(page).fill(words);
  page = await crash(context, page, words);
  await login(page); await openDay(page, date);
  await expect(line(page)).toHaveValue(words);
  await line(page).press('Escape');
  await expect.poll(() => blobs(page), { timeout: 5000 }).toEqual([]);
  for (const view of ['Week', 'Month']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await add(page).fill(`${view} ${words}`);
  }
  page = await crash(context, page, words);
  await login(page); await openDay(page, date);
  for (const view of ['Week', 'Month']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await expect(add(page)).toHaveValue(`${view} ${words}`);
    await add(page).fill('');
  }
  await expect.poll(() => blobs(page), { timeout: 5000 }).toEqual([]);
});

test('another account on this browser is not given them and does not remove them; another open tab keeps its own', async ({ context, page }) => {
  const words = unique('Private');
  await login(page);
  await page.getByLabel('New task', { exact: true }).fill(words);
  await expect.poll(async () => (await blobs(page)).length, { timeout: 5000 }).toBe(1);
  // A second tab of the same person, while the first is open.
  const tab = await context.newPage();
  await login(tab);
  await expect(tab.getByLabel('New task', { exact: true })).toHaveValue('');
  await tab.waitForTimeout(3500); // past its second look
  await expect(tab.getByLabel('New task', { exact: true })).toHaveValue('');
  await tab.close();
  let next = await crash(context, page, words);
  await context.clearCookies();
  await login(next, PARTNER);
  await next.waitForTimeout(3500);
  await expect(next.getByLabel('New task', { exact: true })).toHaveValue('');
  expect(await blobs(next)).toHaveLength(1);
  await next.close();
  await context.clearCookies();
  next = await context.newPage();
  await login(next, OWNER);
  await expect(next.getByLabel('New task', { exact: true })).toHaveValue(words);
  await next.getByLabel('New task', { exact: true }).fill('');
  await expect.poll(() => blobs(next), { timeout: 5000 }).toEqual([]);
});

test('words typed into an item or a note that someone deletes are not thrown away', async ({ context, page: first, baseURL }) => {
  test.setTimeout(90_000);
  const owner = await apiLogin(baseURL!, OWNER), date = farDate(917), words = unique('Oat milk, the good one');
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const gone = async (id: string) => { const t = (await owner.snapshot()).tasks.find((x: { id: string }) => x.id === id); expect((await owner.post({ action: 'delete', id, revision: t.revision, confirm: true })).status()).toBe(200); };
  for (const [i, id] of ids.entries()) { expect((await owner.post({ action: 'add', id, kind: 'todo', scope: 'day', date, owners: [OWNER], title: `Milk ${i}` })).status()).toBe(200); }
  const edit = async (p: Page, title: string) => { await p.getByRole('button', { name: `Edit ${title}`, exact: true }).click(); await field(p, `Edit task: ${title}`).fill(words); };
  const fresh = (p: Page) => p.locator('.day-todo [data-editing] [data-ip=text]');
  let page = first;
  try {
    // While it is open: the next save finds the to-do gone.
    await login(page); await openDay(page, date);
    await edit(page, 'Milk 0');
    await gone(ids[0]!);
    await field(page, 'Edit task: Milk 0').press('Enter');
    await expect(page.getByRole('button', { name: 'Edit Milk 0', exact: true })).toHaveCount(0);
    await expect(fresh(page)).toHaveValue(words);
    await fresh(page).press('Escape');
    // While the app was gone.
    await edit(page, 'Milk 1');
    page = await crash(context, page, words);
    await gone(ids[1]!);
    await login(page); await openDay(page, date);
    await expect(fresh(page)).toHaveValue(words);
    await fresh(page).press('Enter');
    await expect(page.getByRole('button', { name: `Edit ${words}`, exact: true })).toBeVisible();
    await expect.poll(() => blobs(page), { timeout: 5000 }).toEqual([]);
  } finally {
    for (const t of (await owner.snapshot()).tasks.filter((t: { date: string }) => t.date === date)) { await owner.post({ action: 'delete', id: t.id, revision: t.revision, confirm: true }); }
  }
});

test('an edit kept while someone else changed the same to-do says so before it is saved over theirs', async ({ context, page: first, baseURL }) => {
  const owner = await apiLogin(baseURL!, OWNER), date = farDate(918), mine = unique('Mine'), theirs = unique('Theirs'), id = crypto.randomUUID();
  const title = async () => (await owner.snapshot()).tasks.find((t: { id: string }) => t.id === id)?.title;
  expect((await owner.post({ action: 'add', id, kind: 'todo', scope: 'day', date, owners: [OWNER], title: 'Milk' })).status()).toBe(200);
  let page = first;
  try {
    await login(page); await openDay(page, date);
    await page.getByRole('button', { name: 'Edit Milk', exact: true }).click();
    await field(page, 'Edit task: Milk').fill(mine);
    page = await crash(context, page, mine);
    expect((await owner.post({ action: 'edit', kind: 'todo', id, revision: 1, date, owners: [OWNER], title: theirs })).status()).toBe(200);
    await login(page); await openDay(page, date);
    await page.getByRole('button', { name: `Edit ${theirs}`, exact: true }).click();
    await expect(field(page, `Edit task: ${theirs}`)).toHaveValue(mine);
    await expect(page.locator('.day-todo [data-ip=error]').filter({ hasText: 'changed on another device' })).toBeVisible();
    expect(await title()).toBe(theirs);
    await field(page, `Edit task: ${theirs}`).press('Enter');
    await expect.poll(title).toBe(mine);
  } finally {
    const t = (await owner.snapshot()).tasks.find((t: { id: string }) => t.id === id);
    if (t) { await owner.post({ action: 'delete', id, revision: t.revision, confirm: true }); }
  }
});

test('a new list\'s name typed and not added is there again, after the panel closed and after the page is gone', async ({ context, page: first }) => {
  const words = unique('Garden');
  let page = first;
  const open = async (p: Page) => {
    if (!await p.locator('#manager-new-name').isVisible()) {
      await p.getByRole('button', { name: /^Lists: / }).click();
      await p.getByRole('button', { name: 'Manage lists…', exact: true }).click();
    }
  };
  await login(page); await open(page);
  await page.locator('#manager-new-name').fill(words);
  await page.getByRole('button', { name: 'Close lists', exact: true }).click();
  await open(page);
  await expect(page.locator('#manager-new-name')).toHaveValue(words);
  page = await crash(context, page, words);
  await login(page); await open(page);
  await expect(page.locator('#manager-new-name')).toHaveValue(words);
  await page.locator('#manager-new-name').fill('');
  await expect.poll(() => blobs(page), { timeout: 5000 }).toEqual([]);
});

test('deleting one\'s own list leaves nothing unsaved, and a name too long to save keeps its row', async ({ page }) => {
  const [one, two] = [unique('Tent'), unique('Boat')];
  const manager = page.getByRole('region', { name: 'Manage lists' });
  const asks = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
  const remove = async (name: string) => {
    await manager.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
    await manager.getByRole('button', { name: `Delete list: ${name}`, exact: true }).click();
    await manager.getByRole('button', { name: 'Confirm delete', exact: true }).click();
    await expect(manager.getByRole('button', { name: `Edit ${name}`, exact: true })).toHaveCount(0);
  };
  await login(page);
  await page.getByRole('button', { name: /^Lists: / }).click();
  await page.getByRole('button', { name: 'Manage lists…', exact: true }).click();
  for (const name of [one, two]) {
    await page.locator('#manager-new-name').fill(name);
    await page.locator('#manager-new-name').press('Enter');
    await expect(manager.getByRole('button', { name: `Edit ${name}`, exact: true })).toBeVisible();
  }
  const long = `${one} and every last thing in it`;
  await manager.getByRole('button', { name: `Edit ${one}`, exact: true }).click();
  await page.locator('#manager-edit-name').fill(long);
  await manager.getByRole('button', { name: `Edit ${two}`, exact: true }).click();
  await expect(page.locator('#manager-edit-name')).toHaveValue(long);
  await expect(manager.locator('.manager-row-message')).toContainText('Keep it to');
  await page.locator('#manager-edit-name').press('Escape');
  await remove(one); await remove(two);
  await expect(page.locator('#manager-new-name')).toHaveValue('');
  await expect.poll(asks).toBe(false);
  await expect.poll(() => blobs(page), { timeout: 5000 }).toEqual([]);
});

test('a priority whose add landed without its answer takes the words typed after it', async ({ page, baseURL }) => {
  const owner = await apiLogin(baseURL!, OWNER), date = farDate(919), words = unique('Run');
  const mine = async () => (await owner.snapshot()).priorities.filter((p: { date: string }) => p.date === date);
  let lose = true;
  try {
    await login(page); await openDay(page, date);
    await page.route(url => url.pathname.endsWith('/api.php'), async route => {
      if (lose && route.request().method() === 'POST' && route.request().postDataJSON().action === 'add') { lose = false; await route.fetch(); return route.abort('failed'); }
      return route.continue();
    });
    await page.getByRole('button', { name: /^Add priority 1 for / }).first().click();
    const box = page.locator('.day-cell.day-editing [data-ip=text]');
    await box.fill(words); await box.press('Enter');
    await expect.poll(async () => (await mine()).length).toBe(1);
    await expect(page.locator('.day-cell.day-editing')).not.toHaveAttribute('data-saving', '');
    await expect(box).toHaveValue(words);
    await box.fill(`${words} far`); await box.press('Enter');
    await expect(page.locator('[data-editing]')).toHaveCount(0);
    expect((await mine()).map((p: { text: string }) => p.text)).toEqual([`${words} far`]);
    await expect.poll(() => blobs(page), { timeout: 5000 }).toEqual([]);
  } finally {
    for (const p of await mine()) { await owner.post({ action: 'delete', id: p.id, revision: p.revision, confirm: true }); }
  }
});

test('a row opened and not typed in does not undo what the other person changed in it', async ({ page, baseURL }) => {
  const owner = await apiLogin(baseURL!, OWNER), partner = await apiLogin(baseURL!, PARTNER), date = farDate(921);
  const [mine, theirs] = [unique('Milk'), unique('Oats')];
  const todo = async () => (await owner.snapshot()).tasks.find((t: { date: string }) => t.date === date);
  try {
    await owner.post({ action: 'add', kind: 'todo', id: crypto.randomUUID(), date, owners: [OWNER, PARTNER], scope: 'day', title: mine });
    await login(page); await openDay(page, date);
    await page.getByRole('button', { name: `Edit ${mine}`, exact: true }).click();
    await expect(page.locator('[data-editing] [data-ip=text]')).toHaveValue(mine);
    const t = await todo();
    await partner.post({ action: 'edit', kind: 'todo', id: t.id, revision: t.revision, date, owners: t.owners, title: theirs });
    await Promise.all([page.waitForResponse(r => r.url().includes('api.php?since=')), page.evaluate(() => window.dispatchEvent(new Event('online')))]);
    await page.waitForTimeout(300); // the answer is drawn
    await page.locator('[data-editing] [data-ip=text]').press('Enter');
    await expect(page.locator('[data-editing]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: `Edit ${theirs}`, exact: true })).toBeVisible();
    expect((await todo()).title).toBe(theirs);
  } finally {
    const t = await todo();
    if (t) { await owner.post({ action: 'delete', id: t.id, revision: t.revision, confirm: true }); }
  }
});
