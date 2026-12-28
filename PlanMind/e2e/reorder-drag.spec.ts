import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';
import { periodStart } from '../packages/core/src/planner';
import { apiLogin, farDate, isPhone, login, pageWait, pickList, resetPrefs, showTodos, type Api } from './helpers';
import { OWNER, OWNER_NAME, PARTNER } from './people';

// Drag to reorder (#135, the owner 2026-11-29): Day to-dos, Day priorities, Week to-dos. A mouse presses and moves; a finger presses, holds
// 0.4 s, then drags. The row rides the pointer, one line shows where it lands, the release writes the order (moveTodo, movePriorities) and the
// list shows it at once; a click that does not move still edits. Runs on the desktop project (mouse) and the phone project (real touch events).
test.afterEach(async ({ baseURL }) => { await resetPrefs(baseURL!); });

const ok = async (api: Api, body: Record<string, unknown>) => {
  const response = await api.post(body);
  expect(response.status(), JSON.stringify(await response.json())).toBe(200);
};
async function clearDay(api: Api, date: string, scope = 'day') {
  const snapshot = await api.snapshot();
  for (const item of [...snapshot.tasks, ...snapshot.priorities].filter((i: { date: string; scope?: string }) => i.date === date && (i.scope ?? 'day') === scope)) {
    await api.post({ action: 'delete', id: item.id, revision: item.revision, confirm: true });
  }
}
const openDay = async (page: Page, date: string, phone: boolean) => {
  await page.locator(phone ? '#pill-date' : '#jump-date').fill(date);
  await expect(page.locator('#sidebar .date-row.selected')).toHaveAttribute('data-date', date);
  if (phone) { await showTodos(page); }
};
const storedOrder = async (api: Api, date: string, scope = 'day') => ((await api.snapshot()).tasks as { scope: string; date: string; pos: number; title: string }[])
  .filter(t => t.scope === scope && t.date === date).sort((a, b) => a.pos - b.pos).map(t => t.title);
const storedLines = async (api: Api, date: string, list: string) => Object.fromEntries(((await api.snapshot()).priorities as { date: string; text: string; slots: Record<string, number> }[])
  .filter(p => p.date === date && p.slots[list]).map(p => [p.text, p.slots[list]]));

const touch = (cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
const centre = async (target: Locator) => { const b = (await target.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };

/** Presses `from` and lets go at the height of `to` (`dy` px past its centre): a mouse moves in steps; a finger holds first. `check` runs while it is held. */
async function drag(page: Page, phone: boolean, from: Locator, to: Locator, dy = 0, check?: () => Promise<void>) {
  const a = await centre(from), b = await centre(to);
  const steps = 10;
  if (phone) {
    const cdp = await page.context().newCDPSession(page);
    await touch(cdp, 'touchStart', a.x, a.y);
    await pageWait(page, 520);
    for (let i = 1; i <= steps; i++) { await touch(cdp, 'touchMove', a.x, a.y + ((b.y + dy - a.y) * i) / steps); await page.waitForTimeout(16); }
    await check?.();
    await touch(cdp, 'touchEnd');
    await cdp.detach();
  } else {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= steps; i++) { await page.mouse.move(a.x, a.y + ((b.y + dy - a.y) * i) / steps); }
    await check?.();
    await page.mouse.up();
  }
}

/** The client asks the server again now (a page coming back to the screen polls), and has the answer. */
async function pollNow(page: Page) {
  const answered = page.waitForResponse(r => r.url().includes('api.php') && r.request().method() === 'GET');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await answered;
}
const addTodos = async (api: Api, scope: string, date: string, titles: string[], owners: string[] = [OWNER]) => {
  const ids: Record<string, string> = {};
  for (const title of titles) { ids[title] = crypto.randomUUID(); await ok(api, { action: 'add', kind: 'todo', id: ids[title], scope, date, owners, title }); }
  return ids;
};

const titles = (page: Page, list = '.day-tasks') => page.locator(`${list} li[data-drag]`).evaluateAll(rows => rows.map(r => r.querySelector('button')!.textContent));

test.describe('drag to reorder', () => {
  test('Day to-dos: a to-do dragged above another lands there, on screen at once and in the store; a press without a move still edits', async ({ page, baseURL }, info) => {
    const phone = isPhone(info.project.name), owner = await apiLogin(baseURL!, OWNER), date = farDate(phone ? 701 : 700);
    try {
      for (const title of ['Alpha', 'Bravo', 'Charlie', 'Delta']) { await ok(owner, { action: 'add', kind: 'todo', id: crypto.randomUUID(), scope: 'day', date, owners: [OWNER], title }); }
      await login(page); await openDay(page, date, phone);
      const row = (title: string) => page.locator('.day-tasks li[data-drag]', { has: page.getByRole('button', { name: `Edit ${title}`, exact: true }) });
      await expect.poll(() => titles(page)).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta']);

      // Delta to the top: while it is held, it rides the pointer and one line shows where it lands; the others stay put.
      const bravoY = (await row('Bravo').boundingBox())!.y;
      await drag(page, phone, row('Delta').locator('button'), row('Alpha'), -4, async () => {
        await expect(page.locator('[data-lifting]')).toHaveCount(1);
        await expect(page.locator('.row-drop')).toBeVisible();
        expect((await row('Bravo').boundingBox())!.y).toBeCloseTo(bravoY, 0);
      });
      await expect(page.locator('.row-drop')).toHaveCount(0);
      await expect.poll(() => titles(page)).toEqual(['Delta', 'Alpha', 'Bravo', 'Charlie']);
      await expect.poll(() => storedOrder(owner, date)).toEqual(['Delta', 'Alpha', 'Bravo', 'Charlie']);

      // Alpha down past Charlie: the end of the list.
      await drag(page, phone, row('Alpha').locator('button'), row('Charlie'), 6);
      await expect.poll(() => titles(page)).toEqual(['Delta', 'Bravo', 'Charlie', 'Alpha']);
      await expect.poll(() => storedOrder(owner, date)).toEqual(['Delta', 'Bravo', 'Charlie', 'Alpha']);

      // A short move that passes no centre writes nothing and opens nothing.
      await drag(page, phone, row('Bravo').locator('button'), row('Bravo'), 5);
      await expect(page.locator('.day-task.day-editing')).toHaveCount(0);
      expect(await storedOrder(owner, date)).toEqual(['Delta', 'Bravo', 'Charlie', 'Alpha']);

      // A tap or click that does not move edits where it stands, as before.
      await (phone ? row('Charlie').locator('button').tap() : row('Charlie').locator('button').click());
      await expect(page.locator('.day-task.day-editing input.day-task-title')).toBeFocused();
    } finally { await clearDay(owner, date); await owner.dispose(); }
  });

  test('Day priorities: a line dragged to another line shifts the lines between; a priority for both of us moves in the dragger\'s list only', async ({ page, baseURL }, info) => {
    const phone = isPhone(info.project.name), owner = await apiLogin(baseURL!, OWNER), date = farDate(phone ? 703 : 702);
    try {
      await ok(owner, { action: 'add', kind: 'priority', id: crypto.randomUUID(), date, owners: [OWNER], slots: { [OWNER]: 1 }, text: 'One' });
      await ok(owner, { action: 'add', kind: 'priority', id: crypto.randomUUID(), date, owners: [OWNER], slots: { [OWNER]: 2 }, text: 'Two' });
      await ok(owner, { action: 'add', kind: 'priority', id: crypto.randomUUID(), date, owners: [OWNER, PARTNER], slots: { [OWNER]: 3, [PARTNER]: 3 }, text: 'Ours' });
      await ok(owner, { action: 'add', kind: 'priority', id: crypto.randomUUID(), date, owners: [PARTNER], slots: { [PARTNER]: 1 }, text: 'Hers' });
      await login(page); await openDay(page, date, phone);
      const cell = (text: string) => page.locator('.day-prow button.day-cell:not(.day-blank)', { hasText: text });
      const line = (n: number) => page.locator(`.day-prow[data-line="${n}"]`);

      // Two to line 1 in the owner's list: One shifts down to 2.
      await drag(page, phone, cell('Two'), line(1), -2);
      await expect(line(1).locator('button.day-cell', { hasText: 'Two' })).toBeVisible();
      await expect.poll(() => storedLines(owner, date, OWNER)).toEqual({ Two: 1, One: 2, Ours: 3 });

      // The priority for both of us, one cell across both lanes on line 3, to line 1: it moves in the dragger's list only (the left lane, the
      // signed-in person's) and keeps the other person's line, so it becomes two half cells, as Move up and Move down do (UX-NOTES).
      await drag(page, phone, cell('Ours'), line(1), -2);
      await expect.poll(() => storedLines(owner, date, OWNER)).toEqual({ Ours: 1, Two: 2, One: 3 });
      await expect.poll(() => storedLines(owner, date, PARTNER)).toEqual({ Hers: 1, Ours: 3 });
      await expect(line(1).locator('button.day-cell[data-lane="0"]', { hasText: 'Ours' })).toBeVisible();
      await expect(line(3).locator('button.day-cell[data-lane="1"]', { hasText: 'Ours' })).toBeVisible();
    } finally { await clearDay(owner, date); await owner.dispose(); }
  });

  test('Week to-dos: the same drag reorders a week\'s list', async ({ page, baseURL }, info) => {
    const phone = isPhone(info.project.name), owner = await apiLogin(baseURL!, OWNER), monday = periodStart(farDate(phone ? 707 : 705), 'week');
    try {
      for (const title of ['Wash car', 'Taxes', 'Gutters']) { await ok(owner, { action: 'add', kind: 'todo', id: crypto.randomUUID(), scope: 'week', date: monday, owners: [OWNER], title }); }
      await login(page);
      if (phone) {
        await page.getByRole('button', { name: 'Open menu', exact: true }).click();
        await page.getByRole('button', { name: 'Week', exact: true }).click();
        await page.keyboard.press('Escape');
        await page.locator('#pill-date').fill(monday);
        const tab = page.getByRole('tab', { name: 'To-do', exact: true });
        if (await tab.isVisible()) { await tab.click(); }
      } else {
        await page.getByRole('button', { name: 'Week', exact: true }).click();
        await page.locator('#jump-date').fill(monday);
      }
      const list = 'ul.wm-todos[aria-label="To-do"]';
      const row = (title: string) => page.locator(`${list} li[data-drag]`, { hasText: title });
      await expect.poll(() => titles(page, list)).toEqual(['Wash car', 'Taxes', 'Gutters']);
      await drag(page, phone, row('Gutters').locator('button'), row('Wash car'), -4);
      await expect.poll(() => titles(page, list)).toEqual(['Gutters', 'Wash car', 'Taxes']);
      await expect.poll(() => storedOrder(owner, monday, 'week')).toEqual(['Gutters', 'Wash car', 'Taxes']);
    } finally { await clearDay(owner, monday, 'week'); await owner.dispose(); }
  });

  test('the keyboard: Alt+Down and Alt+Up in a to-do\'s field move it a place; Escape during a drag puts it back', async ({ page, baseURL }, info) => {
    test.skip(isPhone(info.project.name), 'a keyboard and a mouse');
    const owner = await apiLogin(baseURL!, OWNER), date = farDate(709);
    try {
      for (const title of ['First', 'Second', 'Third']) { await ok(owner, { action: 'add', kind: 'todo', id: crypto.randomUUID(), scope: 'day', date, owners: [OWNER], title }); }
      await login(page); await openDay(page, date, false);
      await page.getByRole('button', { name: 'Edit First', exact: true }).click();
      const field = page.locator('.day-task.day-editing input.day-task-title');
      await expect(field).toBeFocused();
      await field.press('Alt+ArrowDown');
      await expect.poll(() => storedOrder(owner, date)).toEqual(['Second', 'First', 'Third']);
      await expect(field).toBeFocused();
      await field.press('Alt+ArrowDown');
      await expect.poll(() => storedOrder(owner, date)).toEqual(['Second', 'Third', 'First']);
      await page.locator('.day-task.day-editing input.day-task-title').press('Alt+ArrowUp');
      await expect.poll(() => storedOrder(owner, date)).toEqual(['Second', 'First', 'Third']);
      await page.locator('.day-task.day-editing input.day-task-title').press('Escape');
      await expect(page.locator('.day-task.day-editing')).toHaveCount(0);

      // Escape while a row is held: it goes back, nothing is written.
      const row = (title: string) => page.locator('.day-tasks li[data-drag]', { has: page.getByRole('button', { name: `Edit ${title}`, exact: true }) });
      const a = await centre(row('Third').locator('button')), b = await centre(row('Second'));
      await page.mouse.move(a.x, a.y); await page.mouse.down();
      for (let i = 1; i <= 6; i++) { await page.mouse.move(a.x, a.y + ((b.y - 4 - a.y) * i) / 6); }
      await expect(page.locator('.row-drop')).toBeVisible();
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await expect(page.locator('.row-drop')).toHaveCount(0);
      await expect(page.locator('[data-lifting]')).toHaveCount(0);
      await expect(page.locator('.day-task.day-editing')).toHaveCount(0);
      expect(await storedOrder(owner, date)).toEqual(['Second', 'First', 'Third']);
    } finally { await clearDay(owner, date); await owner.dispose(); }
  });

  test('a to-do changed elsewhere while it is held is not overwritten: the drop is refused as stale and the order stays', async ({ page, baseURL }, info) => {
    const phone = isPhone(info.project.name), owner = await apiLogin(baseURL!, OWNER), partner = await apiLogin(baseURL!, PARTNER), date = farDate(phone ? 711 : 710);
    try {
      const ids = await addTodos(owner, 'day', date, ['Alpha', 'Bravo', 'Charlie']);
      await login(page); await openDay(page, date, phone);
      const row = (title: string) => page.locator('.day-tasks li[data-drag]', { has: page.getByRole('button', { name: `Edit ${title}`, exact: true }) });
      await expect.poll(() => titles(page)).toEqual(['Alpha', 'Bravo', 'Charlie']);
      // While Charlie is held, the other person renames it and this page takes that in (a poll): the drop still carries what was lifted.
      await drag(page, phone, row('Charlie').locator('button'), row('Alpha'), -4, async () => {
        await ok(partner, { action: 'edit', kind: 'todo', id: ids.Charlie, revision: 1, date, owners: [OWNER], title: 'Charlie, theirs' });
        await pollNow(page);
      });
      await expect(page.getByRole('alert')).toContainText('changed on another device');
      expect(await storedOrder(owner, date)).toEqual(['Alpha', 'Bravo', 'Charlie, theirs']);
      await expect.poll(() => titles(page)).toEqual(['Alpha', 'Bravo', 'Charlie, theirs']);
    } finally { await clearDay(owner, date); await owner.dispose(); await partner.dispose(); }
  });

  test('what does not move: done rows neither lift nor take a drop; the row being edited takes a drop but does not lift', async ({ page, baseURL }, info) => {
    test.skip(isPhone(info.project.name), 'the desktop rules; the phone shares them');
    const owner = await apiLogin(baseURL!, OWNER), date = farDate(712);
    try {
      const ids = await addTodos(owner, 'day', date, ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Finished']);
      await ok(owner, { action: 'complete', id: ids.Finished, revision: 1, done: true });
      await login(page); await openDay(page, date, false);
      const row = (title: string) => page.locator('.day-tasks li[data-row="todo"]', { has: page.getByRole('button', { name: `Edit ${title}`, exact: true }) });
      await expect.poll(() => titles(page)).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta']);
      await expect(page.locator('.day-tasks li.day-done')).toHaveCount(1);
      await expect(page.locator('.day-tasks li.day-done[data-drag]')).toHaveCount(0);

      // A press on a done row lifts nothing.
      const done = page.locator('.day-tasks li.day-done button').first(), top = await centre(row('Alpha'));
      const at = await centre(done);
      await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x, top.y, { steps: 8 });
      await expect(page.locator('[data-lifting]')).toHaveCount(0);
      await page.mouse.up();

      // Alpha dragged far below the last open row stops above the done row (the end of the open ones).
      await drag(page, false, row('Alpha').locator('button'), done, 20);
      await expect.poll(() => storedOrder(owner, date)).toEqual(['Bravo', 'Charlie', 'Delta', 'Alpha', 'Finished']);

      // Bravo is being edited: Delta can land right above it, and Bravo's own field is not a handle.
      await row('Bravo').locator('button').click();
      const field = page.locator('.day-task.day-editing input.day-task-title');
      await expect(field).toBeFocused();
      await expect(field).toHaveAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
      await drag(page, false, row('Delta').locator('button'), page.locator('.day-task.day-editing'), -6);
      await expect.poll(() => storedOrder(owner, date)).toEqual(['Delta', 'Bravo', 'Charlie', 'Alpha', 'Finished']);
      await expect(page.locator('#live')).toContainText('Delta moved above Bravo');
    } finally { await clearDay(owner, date); await owner.dispose(); }
  });

  test('a list showing one person only: rows it does not show keep their place in the whole day\'s order', async ({ page, baseURL }, info) => {
    test.skip(isPhone(info.project.name), 'the rule is the same on a phone');
    const owner = await apiLogin(baseURL!, OWNER), partner = await apiLogin(baseURL!, PARTNER), date = farDate(713);
    try {
      await addTodos(owner, 'day', date, ['Mine one']);
      await addTodos(partner, 'day', date, ['Hers'], [PARTNER]);
      await addTodos(owner, 'day', date, ['Mine two', 'Mine three']);
      await login(page); await openDay(page, date, false);
      await pickList(page, OWNER_NAME);
      const row = (title: string) => page.locator('.day-tasks li[data-drag]', { has: page.getByRole('button', { name: `Edit ${title}`, exact: true }) });
      await expect.poll(() => titles(page)).toEqual(['Mine one', 'Mine two', 'Mine three']);
      // Mine one to the end of what is shown: it goes after Mine three, and Hers stays between Mine one's old neighbours, before Mine two.
      await drag(page, false, row('Mine one').locator('button'), row('Mine three'), 6);
      await expect.poll(() => titles(page)).toEqual(['Mine two', 'Mine three', 'Mine one']);
      await expect.poll(() => storedOrder(owner, date)).toEqual(['Hers', 'Mine two', 'Mine three', 'Mine one']);
      // Mine three to the top of what is shown: before Mine two, so after Hers.
      await drag(page, false, row('Mine three').locator('button'), row('Mine two'), -6);
      await expect.poll(() => storedOrder(owner, date)).toEqual(['Hers', 'Mine three', 'Mine two', 'Mine one']);
    } finally { await clearDay(owner, date); await owner.dispose(); await partner.dispose(); }
  });

  test('Month to-dos drag; in a Week to-do\'s field quick Alt+Down presses step one at a time and the save after them is not stale', async ({ page, baseURL }, info) => {
    test.skip(isPhone(info.project.name), 'a keyboard and a mouse');
    const owner = await apiLogin(baseURL!, OWNER), month = periodStart(farDate(720), 'month'), monday = periodStart(farDate(730), 'week');
    try {
      await addTodos(owner, 'month', month, ['Paint', 'Plan', 'Prune']);
      await addTodos(owner, 'week', monday, ['One', 'Two', 'Three', 'Four']);
      await login(page);
      const list = 'ul.wm-todos[aria-label="To-do"]';
      const row = (title: string) => page.locator(`${list} li[data-drag]`, { hasText: title });

      await page.getByRole('button', { name: 'Month', exact: true }).click();
      await page.locator('#jump-date').fill(month);
      await expect.poll(() => titles(page, list)).toEqual(['Paint', 'Plan', 'Prune']);
      await drag(page, false, row('Prune').locator('button'), row('Paint'), -4);
      await expect.poll(() => titles(page, list)).toEqual(['Prune', 'Paint', 'Plan']);
      await expect.poll(() => storedOrder(owner, month, 'month')).toEqual(['Prune', 'Paint', 'Plan']);

      await page.getByRole('button', { name: 'Week', exact: true }).click();
      await page.locator('#jump-date').fill(monday);
      await expect.poll(() => titles(page, list)).toEqual(['One', 'Two', 'Three', 'Four']);
      await page.getByRole('button', { name: 'Edit One', exact: true }).click();
      const field = page.locator('.wm-todo.wm-editing input.wm-todo-title');
      await expect(field).toBeFocused();
      // Three presses as fast as a repeating key: they wait in line, each a step from where the last landed.
      await field.press('Alt+ArrowDown'); await field.press('Alt+ArrowDown'); await field.press('Alt+ArrowDown');
      await expect.poll(() => storedOrder(owner, monday, 'week')).toEqual(['Two', 'Three', 'Four', 'One']);
      await expect(page.locator('#live')).toContainText('One moved below Four');
      await page.locator('.wm-todo.wm-editing input.wm-todo-title').press('Alt+ArrowUp');
      await expect.poll(() => storedOrder(owner, monday, 'week')).toEqual(['Two', 'Three', 'One', 'Four']);
      // Then the title, saved with Enter: no "changed on another device".
      await page.locator('.wm-todo.wm-editing input.wm-todo-title').fill('One, renamed');
      await page.locator('.wm-todo.wm-editing input.wm-todo-title').press('Enter');
      await expect(page.locator('.wm-todo.wm-editing')).toHaveCount(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expect.poll(() => storedOrder(owner, monday, 'week')).toEqual(['Two', 'Three', 'One, renamed', 'Four']);
    } finally { await clearDay(owner, month, 'month'); await clearDay(owner, monday, 'week'); await owner.dispose(); }
  });
});
