/**
 * The phone budget's look, and snoozing by its name (the owner, 2026-12-23): sections are soft blocks, the four column
 * marks stand over their amounts, no amount is cut, and a tap on a line's name snoozes it where a tap used to open the
 * menu that a hold opens now.
 */
import { expect, test, type Page } from '@playwright/test';
import { monthBudget, pageWait, stored, thisMonthSet, withStore } from './helpers';

const rec = { created: 1, updated: 1 };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const line = (id: string, name: string, needs: number, order: number) =>
  ({ id, name, category: 'c1', budget: 0, needs, snoozed: false, order, ...rec });
const spend = (id: string, category: string | null, amount: number) =>
  ({ id, name: id, amount, date: today(), account: 'a1', category, order: 1, ...rec });

/** Rent has seven-digit amounts, Food six-digit ones, and there is unfiled spending for the No Category row. */
const STORE = () => JSON.stringify({
  v: 4,
  accounts: [{ id: 'a1', name: 'Account', color: '#4c8bf0', order: 0, ...rec }],
  categories: [{ id: 'c1', name: 'Housing', color: '#4c8bf0', order: 0, ...rec }],
  lines: [line('l1', 'Rent', 123456789, 1), line('l2', 'Food', 12345678, 2), line('l3', 'Internet', 6500, 3)],
  txns: [
    { ...spend('pay', 'income', 987654321) }, spend('t1', 'l1', -135000000), spend('t2', 'l2', -9412000), spend('t3', null, -5000),
  ],
  budgets: [monthBudget('l1', 123456789), monthBudget('l2', 22345678), monthBudget('l3', 6500)],
});

const AMOUNTS = ['needs', 'budgeted', 'spent', 'available'] as const;
const MARKS = ['col-needs', 'col-budgeted', 'col-spent', 'col-available'];
const MUTED = 'rgb(180, 180, 186)';
const ASLEEP = 'rgb(110, 110, 116)';

const colour = (page: Page, id: string) => page.getByTestId(id).evaluate((el) => getComputedStyle(el).color);
const nameColour = (page: Page, id: string) =>
  page.getByTestId(`line-name-${id}`).locator('div[dir]').first().evaluate((el) => getComputedStyle(el).color);
const snoozes = async (page: Page) =>
  (await stored(page) as { settings?: { id: string; value: string; deleted?: true }[] }).settings
    ?.filter((s) => s.id.startsWith('snooze:') && s.value === '1' && s.deleted !== true).map((s) => s.id) ?? [];

async function open(page: Page, width = 390) {
  await page.setViewportSize({ width, height: 844 });
  await withStore(page, STORE());
  await page.getByTestId('tab-budget').click();
  await expect(page.getByTestId('line-row-l1')).toBeVisible();
}

test('a tap on a name snoozes the line, gray all through, and another wakes it', async ({ page }) => {
  await open(page);
  const name = page.getByTestId('line-name-l1');
  await expect(name).toHaveAccessibleName('Snooze Rent');
  await expect(name).toHaveAttribute('aria-pressed', 'false');
  for (const col of AMOUNTS.slice(0, 3)) expect(await colour(page, `line-${col}-l1`), col).toBe(MUTED);
  const before = await colour(page, 'line-available-l1');

  await page.getByTestId('line-snooze-l1').click();
  await expect(name).toHaveAccessibleName('Wake Rent');
  await expect(name).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('assignment-menu')).toBeHidden();
  expect(await snoozes(page)).toEqual([`snooze:${thisMonthSet()}|l1`]);
  expect(await nameColour(page, 'l1')).toBe(ASLEEP);
  for (const col of AMOUNTS) expect(await colour(page, `line-${col}-l1`), col).toBe(ASLEEP);
  // Only that line.
  expect(await colour(page, 'line-budgeted-l2')).toBe(MUTED);

  await name.click();
  await expect(name).toHaveAccessibleName('Snooze Rent');
  expect(await snoozes(page)).toEqual([]);
  expect(await colour(page, 'line-available-l1')).toBe(before);
});

test('the name answers the keyboard, is 44 high, and there is no snooze box', async ({ page }) => {
  await open(page);
  expect((await page.getByTestId('line-name-l1').boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.getByTestId('line-name-l1').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('line-name-l1')).toHaveAttribute('aria-pressed', 'true');
  // The selector is the line's one checkbox.
  await expect(page.getByTestId('line-row-l1').getByRole('checkbox')).toHaveCount(1);
});

test('holding a name opens the budget actions and snoozes nothing', async ({ page }) => {
  await open(page);
  await page.getByTestId('line-name-l1').click({ delay: 900 });
  await expect(page.getByTestId('assignment-menu').getByRole('heading')).toHaveText('Rent');
  await page.getByTestId('assignment-backdrop').click({ position: { x: 5, y: 5 } });
  await expect(page.getByTestId('assignment-menu')).toBeHidden();
  await expect(page.getByTestId('line-name-l1')).toHaveAttribute('aria-pressed', 'false');
  expect(await snoozes(page)).toEqual([]);
});

test('holding a finger on a name does the same', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium', 'a real touch stream is CDP');
  await open(page);
  const box = (await page.getByTestId('line-name-l1').boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 10, y: box.y + box.height - 12 }] });
  await pageWait(page, 900);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByTestId('assignment-menu').getByRole('heading')).toHaveText('Rent');
  expect(await snoozes(page)).toEqual([]);
});

test('a right click on a name opens the actions and snoozes nothing', async ({ page }) => {
  await open(page);
  await page.getByTestId('line-name-l1').click({ button: 'right' });
  await expect(page.getByTestId('assignment-menu').getByRole('heading')).toHaveText('Rent');
  expect(await snoozes(page)).toEqual([]);
});

test('in edit mode a tap on the name renames and does not snooze', async ({ page }) => {
  await open(page);
  await page.getByTestId('budget-edit-toggle').click();
  await expect(page.getByTestId('line-delete-l1')).toBeVisible();
  await page.getByTestId('line-name-l1').click();
  await expect(page.getByTestId('line-name-input-l1')).toBeVisible();
  await page.getByTestId('line-name-input-l1').fill('Mortgage');
  await page.getByTestId('line-name-input-l1').press('Enter');
  await expect(page.getByTestId('line-name-l1')).toHaveText('Mortgage');
  expect(await snoozes(page)).toEqual([]);
});

test('a section heading still opens its menu, and No Category does not snooze', async ({ page }) => {
  await open(page);
  await page.getByTestId('category-action-c1').click();
  await expect(page.getByTestId('assignment-menu').getByRole('heading')).toHaveText('Housing');
  await page.getByTestId('assignment-backdrop').click({ position: { x: 5, y: 5 } });
  await expect(page.getByTestId('assignment-menu')).toBeHidden();
  await expect(page.getByTestId('line-name-none')).not.toHaveAttribute('role', 'button');
  await expect(page.getByTestId('line-snooze-none')).toHaveCount(0);
  await page.getByTestId('line-name-none').click();
  expect(await snoozes(page)).toEqual([]);
});

test('a section is one soft block with no lines in it', async ({ page }) => {
  await open(page);
  const block = page.getByTestId('category-section');
  await expect(block).toHaveCSS('background-color', 'rgb(26, 26, 28)');
  await expect(block).toHaveCSS('border-top-left-radius', '14px');
  const box = (await block.boundingBox())!;
  expect(box.x).toBe(8);
  expect(box.width).toBe(390 - 16);
  const lines = await block.evaluate((el) => [...el.querySelectorAll('*')].filter((e) => {
    const s = getComputedStyle(e);
    // A line is a border on one side or two; the circles are bordered all round.
    const sides = [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth].filter((w) => parseFloat(w) > 0).length;
    return sides > 0 && sides < 4;
  }).length);
  expect(lines).toBe(0);
});

test('snoozed gray is at least 3 to 1 on a block and on a picked line', async ({ page }) => {
  await open(page);
  await page.getByTestId('line-pick-l1').click();
  await page.getByTestId('line-name-l1').click();
  const grounds = await page.evaluate(() => [
    getComputedStyle(document.querySelector('[data-testid="category-section"]')!).backgroundColor,
    getComputedStyle(document.querySelector('[data-testid="line-row-l1"]')!.firstElementChild!).backgroundColor,
  ]);
  const light = (rgb: string) => {
    const [r, g, b] = rgb.match(/\d+/g)!.map(Number).map((v) => { const c = v! / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  for (const ground of grounds) expect((light(ASLEEP) + 0.05) / (light(ground) + 0.05), ground).toBeGreaterThanOrEqual(3);
});

for (const width of [320, 390, 430]) {
  test(`at ${width} wide no amount is cut or overlapping, and the columns stand under their marks`, async ({ page }) => {
    await open(page, width);
    const marks = [];
    for (const id of MARKS) marks.push((await page.getByTestId(id).locator('svg').boundingBox())!);
    const block = (await page.getByTestId('category-section').boundingBox())!;
    for (const id of ['l1', 'l2', 'l3']) {
      const boxes = [];
      for (const [i, col] of AMOUNTS.entries()) {
        const cell = page.getByTestId(`line-${col}-${id}`);
        // The text's own width against the width it is given: a one-line Text reports the two as equal when cut.
        const { drawn, wanted, x, right, y } = await cell.evaluate((el) => {
          const ghost = el.cloneNode(true) as HTMLElement;
          ghost.style.cssText += ';position:fixed;left:-9999px;width:auto;max-width:none;white-space:pre';
          el.parentElement!.appendChild(ghost);
          const w = ghost.getBoundingClientRect().width;
          ghost.remove();
          const r = el.getBoundingClientRect();
          return { drawn: r.width, wanted: w, x: r.right - w, right: r.right, y: r.y };
        });
        expect(drawn, `${col} ${id}`).toBeGreaterThanOrEqual(wanted - 0.5);
        expect(x, `${col} ${id} inside its block`).toBeGreaterThanOrEqual(block.x);
        expect(right, `${col} ${id} inside its block`).toBeLessThanOrEqual(block.x + block.width);
        for (const other of boxes) if (Math.abs(other.y - y) < 4) expect(x, `${col} ${id} 6 clear of the one before`).toBeGreaterThanOrEqual(other.right + 5.5);
        boxes.push({ right, y });
        // Four in a row: each amount ends where its mark does. Two by two at the narrowest is a row of its own.
        if (boxes.length === 4 && boxes.every((b) => Math.abs(b.y - boxes[0]!.y) < 4)) {
          for (let k = 0; k < 4; k++) expect(Math.abs(marks[k]!.x + marks[k]!.width - boxes[k]!.right), `mark ${k}`).toBeLessThanOrEqual(1.5);
        }
        void i;
      }
    }
    // The last column ends at the block's padding.
    const last = (await page.getByTestId('line-available-l1').boundingBox())!;
    expect(Math.abs(block.x + block.width - 12 - (last.x + last.width))).toBeLessThanOrEqual(1);
    for (const id of ['budget-available', 'budget-assigned', 'budget-account']) {
      const b = (await page.getByTestId(id).boundingBox())!;
      expect(b.x, id).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width, id).toBeLessThanOrEqual(width);
    }

    const pills = [];
    for (const id of ['all', 'clear']) pills.push((await page.getByTestId(`budget-picked-${id}`).locator(':scope > div').boundingBox())!);
    for (const id of ['zero', 'needs', 'spent', 'add-needs']) pills.push((await page.getByTestId(`budget-assign-${id}`).locator(':scope > div').boundingBox())!);
    for (const p of pills) {
      expect(p.height, 'equal heights').toBe(pills[0]!.height);
      expect(p.x + p.width).toBeLessThanOrEqual(width);
    }
    if (width >= 390) for (const p of pills) expect(p.y, 'one row').toBe(pills[0]!.y);
  });
}

test('where 15 does not fit, the amounts take a size in between, all of them the same', async ({ page }) => {
  // $1,850.00, $123,456.78 and two of -$987,4xx.07 overrun four columns at 390 by a point at 15, and fit at 14.5.
  await page.setViewportSize({ width: 390, height: 844 });
  await withStore(page, JSON.stringify({
    v: 4,
    accounts: [{ id: 'a1', name: 'Account', color: '#4c8bf0', order: 0, ...rec }],
    categories: [{ id: 'c1', name: 'Food', color: '#66d695', order: 0, ...rec }],
    lines: [line('l1', 'Rent', 185000, 1), line('l2', 'Groceries', 60000, 2)],
    txns: [spend('t2', 'l2', -98748107)],
    budgets: [monthBudget('l1', 12345678), monthBudget('l2', 1000)],
  }));
  await page.getByTestId('tab-budget').click();
  const found: { id: string; size: string; left: number; right: number }[] = [];
  for (const id of ['l1', 'l2']) for (const col of AMOUNTS) {
    found.push(await page.getByTestId(`line-${col}-${id}`).evaluate((el, key) => {
      const text = document.createRange();
      text.selectNodeContents(el);
      const r = text.getBoundingClientRect();
      return { id: key, size: getComputedStyle(el).fontSize, left: r.left, right: r.right };
    }, id));
    const whole = await page.getByTestId(`line-${col}-${id}`).evaluate((el) => el.scrollWidth <= el.clientWidth);
    expect(whole, `${col} ${id}`).toBe(true);
  }
  expect([...new Set(found.map((f) => f.size))]).toEqual(['14.5px']);
  for (let i = 1; i < found.length; i++) {
    if (found[i]!.id === found[i - 1]!.id) expect(found[i]!.left - found[i - 1]!.right, `${i}`).toBeGreaterThanOrEqual(6);
  }
});

test('the wide layout keeps its own budget and its Snooze box', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await withStore(page, STORE());
  await expect(page.getByTestId('wide-line-snooze').first()).toBeVisible();
  await expect(page.getByTestId('category-section')).toHaveCount(0);
});
