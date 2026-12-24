/**
 * The phone lists' steps (the owner, 2026-12-23): a heading's dot 16 and its name 29 right of its arrow, an item's name 6
 * in from that, and the selector (18 in Budget, 16 in Transactions) under the arrow on the middle of its whole row. Measured on the drawn page.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { monthBudget, pickSort, withStore } from './helpers';

const rec = { created: 1, updated: 1 };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const LONG = 'A name long enough that it cannot possibly fit on one line of a phone';
const txn = (id: string, name: string, amount: number, category: string | null) =>
  ({ id, name, amount, date: today(), account: 'a1', category, order: 1, ...rec });

const STORE = JSON.stringify({
  v: 4,
  accounts: [{ id: 'a1', name: LONG, color: '#4c8bf0', order: 0, ...rec }],
  categories: [{ id: 'c1', name: LONG, color: '#4c8bf0', order: 0, ...rec }],
  lines: [{ id: 'l1', name: LONG, category: 'c1', budget: 0, needs: 123456789, snoozed: false, order: 1, ...rec }],
  txns: [txn('t1', LONG, -123456789, 'l1'), txn('t2', 'Coffee', -500, null)],
  budgets: [monthBudget('l1', 123456789)],
});

const box = async (l: Locator) => (await l.boundingBox())!;
const centre = (b: { x: number; y: number; width: number; height: number }) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const near = (got: number, want: number, what: string) => expect(Math.abs(got - want), `${what}: ${got}, wanted ${want}`).toBeLessThanOrEqual(0.5);
const text = (l: Locator, name: string) => l.getByText(name, { exact: true }).first();

/** The heading's arrow, dot and name; returns the arrow's centre and where the name starts. */
async function heading(head: Locator) {
  const arrow = centre(await box(head.locator('svg').first())).x;
  const dot = await box(head.locator('svg').nth(1));
  const name = text(head, LONG);
  near(centre(dot).x - arrow, 16, 'the dot');
  near(dot.width, 11, 'the dot is whole');
  near((await box(name)).x - arrow, 29, 'the heading name');
  await expect(name).toHaveCSS('font-size', '19px');
  return { arrow, left: (await box(name)).x };
}

async function open(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await withStore(page, STORE);
}

test('a budget line steps in from its category, its selector on the middle of the whole row', async ({ page }) => {
  await open(page);
  await page.getByTestId('tab-budget').click();
  const row = page.getByTestId('line-row-l1');
  await expect(row).toBeVisible();
  const head = await heading(page.getByTestId('category-head-c1').locator('..'));
  const name = text(row, LONG);
  near((await box(name)).x - head.left, 6, 'the line name');
  await expect(name).toHaveCSS('font-size', '18px');
  const circle = await box(page.getByTestId('line-pick-l1').locator(':scope > div'));
  near(circle.width, 18, 'the selector');
  near(circle.height, 18, 'the selector');
  near(centre(circle).x, head.arrow, 'under the arrow');
  // The row as drawn: from the name's line to the foot of its amounts, which the picked tint is centred on too.
  const top = (await box(name)).y;
  const last = await box(page.getByTestId('line-available-l1'));
  near(centre(circle).y, (top + last.y + last.height) / 2, 'the middle of the row');
});

test('a transaction steps in from its account, and a shown grip covers nothing', async ({ page }) => {
  await open(page);
  const row = page.getByTestId('txn-row-body').filter({ hasText: 'Coffee' });
  await expect(row).toBeVisible();
  const head = await heading(page.getByTestId('account-head-a1'));
  const pick = page.getByTestId('txn-pick-t2');
  const place = async () => {
    const circle = await box(pick.locator(':scope > div'));
    near(circle.width, 16, 'the selector');
    near(circle.height, 16, 'the selector');
    near(centre(circle).x, head.arrow, 'under the arrow');
    near(centre(circle).y, centre(await box(row)).y, 'the middle of the row');
    near((await box(text(row, 'Coffee'))).x - head.left, 6, 'the name');
    return circle;
  };
  await place();
  await pickSort(page, 'custom');
  // A grip shows in edit mode, in custom order only.
  await page.getByTestId('edit-toggle').click();
  const grip = row.getByTestId('row-grip');
  await expect(grip).toHaveCSS('opacity', '1');
  const circle = await place();
  const g = await box(grip);
  expect(g.x).toBeGreaterThanOrEqual(0);
  expect(g.x + g.width).toBeLessThanOrEqual(circle.x);
  // And can be taken hold of, in the margin it stands in.
  expect(await grip.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })).toBe(true);
});
