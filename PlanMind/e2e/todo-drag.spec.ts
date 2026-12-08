import { expect, test, type Page } from '@playwright/test';
import { apiLogin, farDate, field, isPhone, login, resetPrefs, showHalf, type Api } from './helpers';
import { OWNER, OWNER_NAME, PARTNER } from './people';

// Dragging a to-do onto the Day's schedule time-blocks it (the owner, 2026-12-08: "add dragging from todos in planmind to the daily schedule
// (default 30 mins)"): a real mouse on the desktop project. The drop adds one entry with the to-do's words and owners, half an hour at the
// slot under the pointer (core todoEntry), and the to-do stays on the list, open. Dragging inside the list still reorders (reorder-drag.spec.ts).
// The phone's finger, which carries the to-do to the Schedule tab, is todo-drag-phone.spec.ts.
const add = async (api: Api, body: Record<string, unknown>) => {
  const data = { id: crypto.randomUUID(), ...body };
  const response = await api.post(data);
  expect(response.status(), JSON.stringify(await response.json())).toBe(200);
  return data.id as string;
};
const todo = (date: string, title: string, owners: string[] = [OWNER]) => ({ action: 'add', kind: 'todo', scope: 'day', date, owners, title });
const event = (date: string, over: Record<string, unknown> = {}) => ({ action: 'add', kind: 'event', date, owners: [OWNER], text: 'Dentist', start: 540, length: 60, ...over });
const openDay = async (page: Page, date: string) => {
  await page.locator('#jump-date').fill(date);
  await expect(page.locator('#sidebar .date-row.selected')).toHaveAttribute('data-date', date);
};
async function clearDay(api: Api, date: string) {
  const snapshot = await api.snapshot();
  for (const item of [...snapshot.tasks, ...snapshot.priorities, ...snapshot.events].filter((i: { date: string }) => i.date === date)) {
    await api.post({ action: 'delete', id: item.id, revision: item.revision, confirm: true });
  }
}
const events = async (api: Api, date: string) => (await api.snapshot()).events.filter((e: { date: string }) => e.date === date);
const row = (page: Page, title: string) => page.getByRole('button', { name: `Edit ${title}`, exact: true });
const lifted = (page: Page) => page.locator('.day-todo [data-row=todo][data-lifting]');
const drop = (page: Page) => page.locator('.day-preview.day-todrop');
/** A point on the schedule: `minute` of the day (on the page shown) and `across` the lanes' width. */
async function spot(page: Page, minute: number, across = 0.25) {
  const lanes = page.locator('.day-lanes');
  const [box, from, span] = [(await lanes.boundingBox())!, ...(await lanes.evaluate(el => [Number((el as HTMLElement).dataset.from), Number((el as HTMLElement).dataset.span)]))];
  return { x: box.x + box.width * across, y: box.y + ((minute - from) / span) * box.height };
}
/** A mouse press on the to-do's words, moved in small steps to `to`, the button left down. */
async function carry(page: Page, title: string, to: { x: number; y: number }, steps = 20) {
  const box = (await row(page, title).boundingBox())!, from = { x: box.x + 20, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) { await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps); }
}
async function moveTo(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 10) {
  for (let i = 1; i <= steps; i++) { await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps); }
}
function recordPosts(page: Page) {
  const posts: Array<Record<string, unknown>> = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('api.php')) { const body = request.postDataJSON(); if (!['savePrefs', 'setCalmind', 'setBothColor'].includes(body.action)) { posts.push(body); } }
  });
  return posts;
}
const settled = (page: Page) => page.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)));

test.afterEach(async ({ baseURL }) => { await resetPrefs(baseURL!); });

test.describe('dragging a to-do onto the schedule with a mouse', () => {
  test.beforeEach(async ({}, info) => { test.skip(isPhone(info.project.name), 'a mouse: the desktop project'); });

  test('the drop shows where it goes, then adds a half-hour entry with the to-do\'s words and owner; the to-do stays open on the list', async ({ page, baseURL }) => {
    const owner = await apiLogin(baseURL!, OWNER), date = farDate(940);
    const id = await add(owner, todo(date, 'Call the bank'));
    const posts = recordPosts(page);
    try {
      await login(page); await openDay(page, date);
      await carry(page, 'Call the bank', await spot(page, 10 * 60 + 20));
      await expect(lifted(page)).toHaveCount(1);
      await expect(page.locator('.day-bubble')).toHaveText('10a – 10:30a');
      await expect(drop(page)).toBeVisible();
      await expect(drop(page)).toHaveText('10a – 10:30a');
      expect(posts, 'nothing is written while it is held').toHaveLength(0);
      await page.mouse.up();
      await expect(page.getByRole('button', { name: `Call the bank, 10a to 10:30a, ${OWNER_NAME}`, exact: true })).toBeVisible();
      await expect(page.locator('.day-bubble, .day-todrop, .day-todo [data-lifting]')).toHaveCount(0);
      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatchObject({ action: 'add', kind: 'event', date, owners: [OWNER], text: 'Call the bank', start: 600, length: 30 });
      // Not moved and not done: the to-do is time-blocked, still open on its day, and the release opened nothing.
      await expect(row(page, 'Call the bank')).toBeVisible();
      await expect(page.locator('.day-editing')).toHaveCount(0);
      const task = (await owner.snapshot()).tasks.find((t: { id: string }) => t.id === id);
      expect(task).toMatchObject({ date, done: false, title: 'Call the bank', revision: 1 });
    } finally { await clearDay(owner, date); await owner.dispose(); }
  });

  test('a linked to-do for both makes a linked entry; on a taken time it goes to the nearest free half hour', async ({ page, baseURL }) => {
    const owner = await apiLogin(baseURL!, OWNER), date = farDate(941);
    await add(owner, todo(date, 'Plan trip', [OWNER, PARTNER]));
    await add(owner, event(date, { owners: [PARTNER], start: 540, length: 60, text: 'Gym' }));
    try {
      await login(page); await openDay(page, date);
      // Dropped at 9:20a on the partner's 9a entry: a linked entry needs both lanes, so it takes the nearest free start (8:30a, the earlier of two as near).
      await carry(page, 'Plan trip', await spot(page, 9 * 60 + 20));
      await expect(drop(page)).toHaveText('8:30a – 9a');
      await page.mouse.up();
      await expect(page.getByRole('button', { name: 'Plan trip, 8:30a to 9a, Both', exact: true })).toBeVisible();
      const stored = (await events(owner, date)).find((e: { text: string }) => e.text === 'Plan trip');
      expect(stored).toMatchObject({ start: 510, length: 30 });
      expect([...stored.owners].sort()).toEqual([OWNER, PARTNER].sort());
    } finally { await clearDay(owner, date); await owner.dispose(); }
  });

  test('dragging inside the list still reorders; a click still edits, the circle still ticks; off the schedule or Escape writes nothing', async ({ page, baseURL }) => {
    const owner = await apiLogin(baseURL!, OWNER), date = farDate(942);
    await add(owner, todo(date, 'Water plants'));
    await add(owner, todo(date, 'Feed cat'));
    const posts = recordPosts(page);
    try {
      await login(page); await openDay(page, date);
      await row(page, 'Water plants').click();
      await expect(field(page, 'Edit task: Water plants')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(row(page, 'Water plants')).toBeVisible();
      // Released over the notes, below the list: no entry (the list's own reorder takes it to the bottom, as before).
      const notes = (await page.getByRole('region', { name: 'Schedule', exact: true }).boundingBox())!;
      await carry(page, 'Water plants', { x: notes.x + notes.width / 2, y: notes.y + notes.height + 30 });
      await expect(drop(page)).toHaveCount(0);
      await page.mouse.up();
      // Escape while it is over the schedule: nothing.
      await carry(page, 'Water plants', await spot(page, 11 * 60));
      await expect(drop(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('.day-preview.day-todrop, .day-bubble')).toHaveCount(0);
      await page.mouse.up();
      await expect(page.locator('.day-editing')).toHaveCount(0);
      await expect.poll(() => posts.map(p => p.action)).toEqual(['moveTodo']);
      // Within the list, a drag is the reorder it always was: Water plants back above Feed cat, no entry.
      const feed = (await row(page, 'Feed cat').boundingBox())!;
      await carry(page, 'Water plants', { x: feed.x + 20, y: feed.y + 2 }, 10);
      await expect(drop(page)).toHaveCount(0);
      await expect(page.locator('.day-tasks .row-drop')).toHaveCount(1);
      await page.mouse.up();
      await expect.poll(() => posts.map(p => p.action)).toEqual(['moveTodo', 'moveTodo']);
      await expect.poll(async () => (await owner.snapshot()).tasks.filter((t: { date: string }) => t.date === date).sort((a: { pos: number }, b: { pos: number }) => a.pos - b.pos).map((t: { title: string }) => t.title)).toEqual(['Water plants', 'Feed cat']);
      await page.getByRole('checkbox', { name: 'Complete Water plants', exact: true }).click();
      await expect.poll(() => posts.map(p => p.action)).toEqual(['moveTodo', 'moveTodo', 'complete']);
      await settled(page);
      // A done to-do is not time-blocked: pressing it and moving lifts nothing.
      const done = (await row(page, 'Water plants').boundingBox())!;
      await page.mouse.move(done.x + 10, done.y + 5); await page.mouse.down();
      await moveTo(page, { x: done.x + 10, y: done.y + 5 }, await spot(page, 12 * 60));
      await expect(page.locator('.day-bubble, .day-todrop')).toHaveCount(0);
      await page.mouse.up();
      await settled(page);
      expect(posts.map(p => p.action)).toEqual(['moveTodo', 'moveTodo', 'complete']);
      expect(await events(owner, date)).toHaveLength(0);
    } finally { await clearDay(owner, date); await owner.dispose(); }
  });

  test('the drop lands on the half shown; resting on the other half\'s button turns the schedule; with no room it says so and writes nothing', async ({ page, baseURL }) => {
    const owner = await apiLogin(baseURL!, OWNER), date = farDate(943);
    await add(owner, todo(date, 'Night run'));
    await add(owner, event(date, { start: 420, length: 840, text: 'Busy' }));
    const posts = recordPosts(page);
    try {
      await login(page); await openDay(page, date);
      await showHalf(page, 'am');
      // The whole AM page is taken for the owner.
      await carry(page, 'Night run', await spot(page, 15 * 60));
      await expect(page.locator('.day-bubble')).toHaveText('No room');
      await expect(drop(page)).toHaveCount(0);
      await page.mouse.up();
      await expect(page.locator('#error-message')).toContainText(`${OWNER_NAME} has no room left before 9p.`);
      expect(posts).toHaveLength(0);
      // Held over PM, the page turns; dropped at 10:40p it is 10:30p.
      const pmButton = page.locator('.day-half [data-half=pm]');
      const pm = (await pmButton.boundingBox())!, at = { x: pm.x + pm.width / 2, y: pm.y + pm.height / 2 };
      await carry(page, 'Night run', at);
      await expect(pmButton).toHaveAttribute('aria-pressed', 'true');
      await expect(lifted(page)).toHaveCount(1);
      await moveTo(page, at, await spot(page, 22 * 60 + 40));
      await expect(drop(page)).toHaveText('10:30p – 11p');
      await page.mouse.up();
      await expect(page.getByRole('button', { name: `Night run, 10:30p to 11p, ${OWNER_NAME}`, exact: true })).toBeVisible();
      expect(posts.filter(p => p.action === 'add')).toEqual([expect.objectContaining({ kind: 'event', text: 'Night run', start: 22 * 60 + 30, length: 30, owners: [OWNER] })]);
    } finally { await clearDay(owner, date); await owner.dispose(); }
  });
});
