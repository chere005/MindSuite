import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';
import { periodStart } from '../packages/core/src/planner';
import { apiLogin, farDate, isPhone, login, resetPrefs, showTodos, type Api } from './helpers';
import { OWNER, PARTNER } from './people';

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
    await page.waitForTimeout(520);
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
});
