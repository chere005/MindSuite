/**
 * Closing MindSuite asks each app whether it holds words that are not saved
 * (Desktop/closing.cjs). A form answers for as long as it holds something the
 * person changed and has not saved, and not for merely being open.
 */
import { expect, test, type Page } from '@playwright/test';
import { LEAVING } from '../../Desktop/closing.cjs';
import { addTransaction, fresh, withStore } from './helpers';
import { wideLedger } from './wide-data';

test.beforeEach(({ browserName }) => { test.skip(browserName !== 'chromium'); });

/** The very question MindSuite Desktop puts to the page. */
const holds = (page: Page, unsaved: boolean, why: string) =>
  expect.poll(() => page.evaluate(LEAVING), { message: why }).toBe(unsaved);

test('the transaction form, new and edited', async ({ page }) => {
  await fresh(page);
  await holds(page, false, 'nothing open');
  await page.getByTestId('add-button').click();
  await expect(page.getByTestId('name-input')).toBeVisible();
  await holds(page, false, 'a blank form');
  await page.getByTestId('name-input').fill('Coffee');
  await holds(page, true, 'a typed name');
  await page.getByTestId('cancel-button').click();
  await holds(page, false, 'canceled');

  await addTransaction(page, { name: 'Coffee', amount: '-4.50' });
  await holds(page, false, 'saved');
  await page.getByTestId('edit-toggle').click();
  await page.getByTestId('row-edit').first().click();
  await expect(page.getByTestId('amount-input')).toBeVisible();
  await holds(page, false, 'opened to edit');
  await page.getByTestId('amount-input').fill('5');
  await holds(page, true, 'another amount');
  await page.getByTestId('save-button').click();
  await holds(page, false, 'saved again');
});

test('a name and an amount edited in their row', async ({ page }) => {
  await fresh(page);
  await addTransaction(page, { name: 'Coffee', amount: '-4.50' });
  for (const [field, text] of [['name', 'Tea'], ['amount', '5']] as const) {
    await page.getByTestId(`txn-${field}-tap`).click();
    const input = page.getByTestId(`txn-${field}-input`);
    await expect(input).toBeFocused();
    await holds(page, false, `${field} opened`);
    await input.fill(text);
    await holds(page, true, `${field} typed`);
    await input.press('Enter');
    await holds(page, false, `${field} done`);
  }
});

test('a budget amount in the pad, and a line being named', async ({ page }) => {
  await withStore(page, wideLedger());
  await page.getByTestId('tab-budget').click();
  await page.getByTestId('line-budgeted-tap-l-groc').click();
  await expect(page.getByTestId('pad-amount')).toBeFocused();
  await holds(page, false, 'pad opened');
  await page.getByTestId('pad-amount').fill('12');
  await holds(page, true, 'pad typed');
  await page.getByTestId('pad-amount').press('Enter');
  await holds(page, false, 'pad done');

  await page.getByTestId('budget-edit-toggle').click();
  await page.getByTestId('line-name-l-groc').click();
  const name = page.getByTestId('line-name-input-l-groc');
  await expect(name).toBeFocused();
  await holds(page, false, 'name opened');
  await name.fill('Food shop');
  await holds(page, true, 'name typed');
  await name.press('Enter');
  await holds(page, false, 'name done');
});

test('a category rule on the phone', async ({ page }) => {
  await withStore(page, wideLedger());
  await page.getByTestId('tab-budget').click();
  await page.getByTestId('section-pick').click();
  await page.getByTestId('section-manage').click();
  await page.getByTestId('manage-rules').click();
  await expect(page.getByTestId('auto-category-match')).toBeVisible();
  await holds(page, false, 'opened');
  await page.getByTestId('auto-category-match').fill('coffee');
  await holds(page, true, 'typed');
  await page.getByTestId('auto-category-done').click();
  await holds(page, false, 'closed');
});

test('a ledger that could not be saved', async ({ page }) => {
  await fresh(page);
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('full'); }; });
  await addTransaction(page, { name: 'Coffee', amount: '-4.50' });
  await expect(page.getByTestId('save-error')).toBeVisible();
  await holds(page, true, 'only in the window');
});

test.describe('the desktop layout', () => {
  test.use({ viewport: { width: 1280, height: 820 } });

  test('the transaction pane and the quick row', async ({ page }) => {
    await withStore(page, wideLedger());
    await page.getByTestId('wide-nav-transactions').click();
    await page.getByTestId('wide-row-name').filter({ hasText: 'Pizza' }).click();
    const name = page.getByTestId('name-input');
    await expect(name).toHaveValue('Pizza');
    await holds(page, false, 'pane opened');
    await name.fill('Pizzeria');
    await holds(page, true, 'pane typed');
    await name.fill('Pizza');
    await holds(page, false, 'typed back');

    const quick = page.getByTestId('quick-name');
    await quick.fill('Bagel');
    await holds(page, true, 'quick row typed');
    await page.getByTestId('quick-amount').fill('3.50');
    await page.getByTestId('quick-amount').press('Enter');
    await expect(quick).toHaveValue('');
    await holds(page, false, 'quick row added');
  });

  test('the budget line pane', async ({ page }) => {
    await withStore(page, wideLedger());
    await page.getByTestId('wide-nav-budget').click();
    await page.getByTestId('wide-line').filter({ hasText: 'Groceries' }).click();
    await expect(page.getByTestId('line-detail')).toBeVisible();
    await holds(page, false, 'opened');
    for (const [id, text] of [['line-name-input', 'Food shop'], ['line-target-input', '12'], ['line-alloc', '34']] as const) {
      await page.getByTestId(id).fill(text);
      await holds(page, true, id);
      await page.getByTestId('line-cancel').click();
      await holds(page, false, 'canceled');
      await page.getByTestId('wide-line').filter({ hasText: 'Groceries' }).click();
    }
    await page.getByTestId('line-target-input').fill('12');
    await page.getByTestId('line-save').click();
    await holds(page, false, 'saved');
  });

  test('a category being made or renamed, and its rules', async ({ page }) => {
    await withStore(page, wideLedger());
    await page.getByTestId('wide-more-categories').click();
    await page.getByTestId('manage-add').click();
    await holds(page, false, 'new one opened');
    await page.getByTestId('manage-name-new').fill('Travel');
    await holds(page, true, 'new one named');
    await page.getByTestId('manage-save-new').click();
    await holds(page, false, 'new one saved');
    await page.getByTestId('manage-edit-c-food').click();
    await page.getByTestId('manage-swatch-ea5853').click();
    await holds(page, true, 'another color');
    await page.getByTestId('manage-cancel-c-food').click();
    await holds(page, false, 'color canceled');

    await page.getByTestId('manage-rules').click();
    const rules = page.getByTestId('wide-category-rules');
    await rules.getByTestId('auto-category-match').fill('bookshop');
    await holds(page, true, 'rule typed');
    await rules.getByTestId('category-button').click();
    await rules.getByTestId('category-opt-l-groc').click();
    await rules.getByTestId('auto-category-save').click();
    await holds(page, false, 'rule saved');
    await rules.getByRole('button', { name: 'Edit rule for bookshop' }).click();
    await holds(page, false, 'rule opened');
    await rules.getByTestId('category-button').click();
    await rules.getByTestId('category-opt-l-rent').click();
    await holds(page, true, 'another destination');
  });
});
