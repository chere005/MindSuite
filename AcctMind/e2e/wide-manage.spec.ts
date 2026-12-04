import { expect, test, type Page } from '@playwright/test';
import { stored, withStore } from './helpers';
import { wideLedger } from './wide-data';

type Ledger = {
  categories: { id: string; name: string; color: string; deleted?: true }[];
  lines: { id: string; category: string; deleted?: true }[];
  txns: { id: string; category: string | null; amount: number }[];
};

const current = async (page: Page) => await stored(page) as Ledger;

test.use({ viewport: { width: 1280, height: 820 } });
test.beforeEach(({ browserName }) => { test.skip(browserName !== 'chromium'); });

test('desktop category drafts save only on Create or Save', async ({ page }) => {
  await withStore(page, wideLedger());
  await page.getByTestId('wide-more-categories').click();
  const dialog = page.getByTestId('wide-manage');
  await expect(dialog).toBeVisible();
  expect((await dialog.boundingBox())!.width).toBeLessThanOrEqual(680);
  await expect(page.getByTestId('manage-row-c-food')).toContainText('2 budget lines');
  await expect(page.getByTestId('manage-row-c-home')).toContainText('1 budget line');

  await page.getByTestId('manage-add').click();
  const name = page.getByTestId('manage-name-new');
  await expect(page.getByTestId('manage-save-new')).toBeDisabled();
  await name.fill('Canceled category');
  await page.getByTestId('manage-rules').click();
  await page.getByTestId('auto-category-done').click();
  await expect(name).toHaveValue('Canceled category');
  await page.getByTestId('manage-cancel-new').click();
  expect((await current(page)).categories).toHaveLength(4);

  await page.getByTestId('manage-add').click();
  await name.fill('  Household subscriptions and neighborhood services  ');
  const red = page.getByTestId('manage-swatch-ea5853');
  await red.press('Enter');
  await expect(red).toHaveAccessibleName('Red, selected');
  await page.getByTestId('manage-save-new').click();
  const longName = 'Household subscriptions and neighborhood services';
  await expect.poll(async () => (await current(page)).categories.find((c) => c.name === longName)?.color).toBe('#ea5853');
  await expect(dialog.getByText(longName, { exact: true })).toBeVisible();

  await page.getByTestId('manage-edit-c-food').click();
  const rename = page.getByTestId('manage-name-c-food');
  await rename.fill('Food and groceries');
  expect((await current(page)).categories.find((c) => c.id === 'c-food')?.name).toBe('Food');
  await rename.press('Enter');
  await expect.poll(async () => (await current(page)).categories.find((c) => c.id === 'c-food')?.name).toBe('Food and groceries');
  await page.getByTestId('manage-done').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('wide-group-c-food')).toContainText('Food and groceries');
});

test('desktop category deletion confirms and keeps affected transactions', async ({ page }) => {
  await withStore(page, wideLedger());
  const before = await current(page);
  const affected = before.txns.filter((txn) => txn.category === 'l-groc' || txn.category === 'l-dine');
  expect(affected.length).toBeGreaterThan(0);
  await page.getByTestId('wide-more-categories').click();
  await page.getByTestId('manage-edit-c-food').click();
  await page.getByTestId('manage-delete-c-food').click();
  const row = page.getByTestId('manage-row-c-food');
  await expect(row).toContainText('Transactions filed there will become uncategorized.');
  expect((await current(page)).categories.find((c) => c.id === 'c-food')?.deleted).toBeUndefined();
  await page.getByTestId('manage-confirm-delete-c-food').click();
  await expect(row).toBeHidden();
  await expect.poll(async () => (await current(page)).categories.find((c) => c.id === 'c-food')?.deleted).toBe(true);
  const after = await current(page);
  expect(after.lines.filter((line) => line.category === 'c-food').map((line) => line.deleted)).toEqual([true, true]);
  for (const { id, amount } of affected) {
    expect(after.txns.find((txn) => txn.id === id)).toMatchObject({ category: null, amount });
  }
});
