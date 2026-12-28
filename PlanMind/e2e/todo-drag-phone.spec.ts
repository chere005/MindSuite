import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { apiLogin, farDate, field, freeze, login, pageWait, resetPrefs, showTodos, type Api } from './helpers';
import { OWNER, OWNER_NAME } from './people';

// A to-do dragged onto the schedule with a finger (phone project, real CDP touches). The schedule is another tab on a phone: the finger
// holds the to-do (0.4 s, as for any drag), rests on the Schedule tab until it turns (the To-do tab stays mounted, hidden, so the held row
// keeps its pointer), and lets go on a slot there. A swipe that does not rest first still scrolls, and a tap still opens the to-do to edit.
// todo-drag.spec.ts is the mouse on a desktop.
const add = async (api: Api, body: Record<string, unknown>) => {
  const data = { id: crypto.randomUUID(), ...body };
  const response = await api.post(data);
  expect(response.status(), JSON.stringify(await response.json())).toBe(200);
  return data.id as string;
};
const todo = (date: string, title: string, owners: string[] = [OWNER]) => ({ action: 'add', kind: 'todo', scope: 'day', date, owners, title });
const openDay = async (page: Page, date: string) => {
  await page.locator('#pill-date').fill(date);
  await expect(page.locator('#sidebar .date-row.selected')).toHaveAttribute('data-date', date);
};
async function clearDay(api: Api, date: string) {
  const snapshot = await api.snapshot();
  for (const item of [...snapshot.tasks, ...snapshot.priorities, ...snapshot.events].filter((i: { date: string }) => i.date === date)) {
    await api.post({ action: 'delete', id: item.id, revision: item.revision, confirm: true });
  }
}
const touch = (cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
async function slide(page: Page, cdp: CDPSession, from: { x: number; y: number }, to: { x: number; y: number }, steps = 12) {
  for (let i = 1; i <= steps; i++) { await touch(cdp, 'touchMove', from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps); await page.waitForTimeout(16); }
}
const middle = async (page: Page, selector: string) => { const b = (await page.locator(selector).first().boundingBox())!; return { x: b.x + Math.min(30, b.width / 2), y: b.y + b.height / 2 }; };
async function spot(page: Page, minute: number, across = 0.25) {
  const lanes = page.locator('.day-lanes');
  const [box, from, span] = [(await lanes.boundingBox())!, ...(await lanes.evaluate(el => [Number((el as HTMLElement).dataset.from), Number((el as HTMLElement).dataset.span)]))];
  return { x: box.x + box.width * across, y: box.y + ((minute - from) / span) * box.height };
}
function recordPosts(page: Page) {
  const posts: Array<Record<string, unknown>> = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('api.php')) { const body = request.postDataJSON(); if (!['savePrefs', 'setCalmind', 'setBothColor'].includes(body.action)) { posts.push(body); } }
  });
  return posts;
}

test.afterEach(async ({ baseURL }) => { await resetPrefs(baseURL!); });

test('a held to-do carried to the Schedule tab and let go on a slot there is a half-hour entry; a swipe still scrolls and a tap still edits', async ({ page, baseURL }) => {
  const owner = await apiLogin(baseURL!, OWNER), date = farDate(944);
  const id = await add(owner, todo(date, 'Book flights'));
  const posts = recordPosts(page);
  try {
    await page.clock.install();
    await login(page); await openDay(page, date); await showTodos(page);
    const cdp = await page.context().newCDPSession(page);
    const title = page.getByRole('button', { name: 'Edit Book flights', exact: true });
    const words = '.day-todo [data-row=todo] .day-task-title';

    // A swipe that does not rest first is the list's scroll: nothing lifts.
    let from = await middle(page, words);
    await freeze(page);
    await touch(cdp, 'touchStart', from.x, from.y);
    await slide(page, cdp, from, { x: from.x, y: from.y - 60 }, 6);
    await page.clock.runFor(500);
    await expect(page.locator('.day-todo [data-lifting]')).toHaveCount(0);
    await touch(cdp, 'touchEnd');
    await page.clock.resume();

    // A tap still opens it to edit.
    await title.tap();
    await expect(field(page, 'Edit task: Book flights')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(title).toBeVisible();

    // Hold, carry it to the Schedule tab, rest there: the tab turns under the finger.
    from = await middle(page, words);
    await touch(cdp, 'touchStart', from.x, from.y);
    await pageWait(page, 550);
    await expect(page.locator('.day-todo [data-lifting]')).toHaveCount(1);
    const tab = await middle(page, '.day-tab[data-tab=schedule]');
    await slide(page, cdp, from, tab);
    await expect(page.getByRole('tab', { name: 'Schedule', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.day-lanes')).toBeVisible();
    // On to 10:20a: the box and the bubble show where it goes, on the AM page shown.
    const to = await spot(page, 10 * 60 + 20);
    await slide(page, cdp, tab, to, 16);
    await expect(page.locator('.day-preview.day-todrop')).toBeVisible();
    await expect(page.locator('.day-preview.day-todrop')).toHaveText('10a – 10:30a');
    await expect(page.locator('.day-bubble')).toHaveText('10a – 10:30a');
    await page.waitForTimeout(150);
    expect(posts, 'nothing is written while it is held').toHaveLength(0);
    await touch(cdp, 'touchEnd');
    await expect(page.getByRole('button', { name: `Book flights, 10a to 10:30a, ${OWNER_NAME}`, exact: true })).toBeVisible();
    await expect(page.locator('.day-bubble, .day-todrop, .day-todotab')).toHaveCount(0);
    expect(posts).toEqual([expect.objectContaining({ action: 'add', kind: 'event', date, owners: [OWNER], text: 'Book flights', start: 600, length: 30 })]);
    const task = (await owner.snapshot()).tasks.find((t: { id: string }) => t.id === id);
    expect(task, 'the to-do stays as it was').toMatchObject({ date, done: false, revision: 1 });
    // The To-do tab draws it as before.
    await showTodos(page);
    await expect(title).toBeVisible();
    await cdp.detach();
  } finally { await clearDay(owner, date); await owner.dispose(); }
});

test('a to-do carried to the Schedule tab and rested on PM turns the schedule, and lands on the night', async ({ page, baseURL }) => {
  const owner = await apiLogin(baseURL!, OWNER), date = farDate(946);
  await add(owner, todo(date, 'Night run'));
  const posts = recordPosts(page);
  try {
    await login(page); await openDay(page, date); await showTodos(page);
    const cdp = await page.context().newCDPSession(page);
    const from = await middle(page, '.day-todo [data-row=todo] .day-task-title');
    await touch(cdp, 'touchStart', from.x, from.y);
    await page.waitForTimeout(550);
    const tab = await middle(page, '.day-tab[data-tab=schedule]');
    await slide(page, cdp, from, tab);
    await expect(page.getByRole('tab', { name: 'Schedule', exact: true })).toHaveAttribute('aria-selected', 'true');
    const pm = await middle(page, '.phone-toolbar .day-half [data-half=pm]');
    await slide(page, cdp, tab, pm, 20);
    await expect(page.locator('.day-sched')).toHaveAttribute('data-half', 'pm');
    const to = await spot(page, 22 * 60 + 40);
    await slide(page, cdp, pm, to, 12);
    await expect(page.locator('.day-preview.day-todrop')).toHaveText('10:30p – 11p');
    await touch(cdp, 'touchEnd');
    await expect(page.getByRole('button', { name: `Night run, 10:30p to 11p, ${OWNER_NAME}`, exact: true })).toBeVisible();
    expect(posts).toEqual([expect.objectContaining({ action: 'add', kind: 'event', date, owners: [OWNER], text: 'Night run', start: 1350, length: 30 })]);
    await cdp.detach();
  } finally { await clearDay(owner, date); await owner.dispose(); }
});

test('a to-do held over the Schedule tab and let go off the schedule writes nothing', async ({ page, baseURL }) => {
  const owner = await apiLogin(baseURL!, OWNER), date = farDate(945);
  await add(owner, todo(date, 'Pay rent'));
  const posts = recordPosts(page);
  try {
    await login(page); await openDay(page, date); await showTodos(page);
    const cdp = await page.context().newCDPSession(page);
    const from = await middle(page, '.day-todo [data-row=todo] .day-task-title');
    await touch(cdp, 'touchStart', from.x, from.y);
    await pageWait(page, 550);
    const tab = await middle(page, '.day-tab[data-tab=schedule]');
    await slide(page, cdp, from, tab);
    await expect(page.getByRole('tab', { name: 'Schedule', exact: true })).toHaveAttribute('aria-selected', 'true');
    await page.waitForTimeout(100);
    await touch(cdp, 'touchEnd');
    await expect(page.locator('.day-bubble, .day-todrop, .day-todotab')).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(posts).toHaveLength(0);
    await cdp.detach();
  } finally { await clearDay(owner, date); await owner.dispose(); }
});
