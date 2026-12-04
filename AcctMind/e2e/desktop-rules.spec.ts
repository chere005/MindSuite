import { expect, test } from '@playwright/test';
import { stored, storedTxns, withStore } from './helpers';
import { wideLedger } from './wide-data';

test.use({ viewport: { width: 1050, height: 740 } });
test.beforeEach(({ browserName }) => { test.skip(browserName !== 'chromium'); });

test('desktop rules can be added, updated, and removed within Categories', async ({ page }) => {
  await withStore(page, wideLedger());
  await page.getByTestId('wide-more-categories').click();
  await page.getByTestId('manage-rules').click();

  const dialog = page.getByTestId('wide-category-rules');
  const match = dialog.getByTestId('auto-category-match');
  const save = dialog.getByTestId('auto-category-save');
  const rule = dialog.getByTestId('wide-category-rule');
  const settings = async () => {
    const ledger = await stored(page) as { settings?: { id: string; value: string }[] };
    return ledger.settings?.find(({ id }) => id === 'categoryMatch:bookshop')?.value;
  };
  const bookshop = async () => {
    const txns = await storedTxns(page) as { name: string; category: string | null; categoryNeedsReview?: boolean }[];
    return txns.find(({ name }) => name === 'Bookshop');
  };

  await expect(dialog.getByText('No saved rules.')).toBeVisible();
  await expect(save).toBeDisabled();
  await match.fill(' Bookshop ');
  const picker = dialog.getByTestId('category-button');
  const filter = dialog.getByTestId('category-filter');
  await picker.click();
  await filter.fill('Food');
  await page.keyboard.press('Escape');
  await expect(filter).toBeHidden();
  await expect(picker).toBeFocused();
  await expect(match).toHaveValue(' Bookshop ');
  await picker.click();
  await filter.fill('Food');
  await expect(dialog.getByTestId('category-opt-l-rent')).toHaveCount(0);
  await dialog.getByTestId('category-opt-l-groc').click();
  await save.click();
  await expect(rule).toContainText('Food / Groceries');
  await expect(dialog.getByTestId('auto-category-status')).toHaveText('Rule added.');
  await expect.poll(settings).toBe('l-groc');
  await expect.poll(bookshop).toMatchObject({ category: 'l-groc', categoryNeedsReview: true });

  await match.fill(' BOOKSHOP ');
  await expect(save).toHaveText('Update rule');
  await expect(save).toBeDisabled();
  await rule.getByRole('button', { name: 'Edit rule for bookshop' }).click();
  await expect(match).toHaveValue('bookshop');
  await expect(match).not.toBeEditable();
  await dialog.getByTestId('category-button').click();
  await dialog.getByTestId('category-filter').fill('Dining');
  await dialog.getByTestId('category-filter').press('Enter');
  await expect(save).toHaveText('Update rule');
  await save.click();
  await expect(rule).toContainText('Food / Dining');
  await expect.poll(settings).toBe('l-dine');

  await rule.getByRole('button', { name: 'Remove rule for bookshop' }).click();
  await expect(rule).toBeVisible();
  await rule.getByRole('button', { name: 'Confirm removal of rule for bookshop' }).click();
  await expect(dialog.getByText('No saved rules.')).toBeVisible();
  await expect.poll(settings).toBe('');
  await expect.poll(bookshop).toMatchObject({ category: 'l-groc', categoryNeedsReview: true });
  await dialog.getByTestId('auto-category-done').click();
  await expect(page.getByTestId('manage-title')).toHaveText('Categories');
});

test('the transaction editor follows live filing until the category is edited locally', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await withStore(page, wideLedger());
  await page.getByTestId('wide-nav-transactions').click();
  const row = page.getByTestId('wide-row').filter({ hasText: 'Bookshop' });
  await row.getByTestId('wide-row-name').click();
  const editor = page.getByTestId('txn-detail');
  await expect(editor.getByTestId('category-value')).toHaveText('No Category');
  await editor.getByTestId('name-input').fill('Bookshop draft');

  await editor.getByTestId('make-category-rule').click();
  const rules = page.getByTestId('wide-category-rules');
  await rules.getByTestId('category-button').click();
  await rules.getByTestId('category-opt-l-groc').click();
  await rules.getByTestId('auto-category-save').click();
  await rules.getByTestId('auto-category-done').click();
  await expect(editor.getByTestId('category-value')).toHaveText('Groceries');
  await expect(editor.getByTestId('name-input')).toHaveValue('Bookshop draft');

  await editor.getByTestId('category-button').click();
  await page.getByTestId('category-opt-l-dine').click();
  await row.getByTestId('wide-row-category-pick').click();
  await page.getByTestId('category-opt-l-elec').click();
  await expect(row.getByTestId('wide-row-category')).toHaveText('Electric');
  await expect(editor.getByTestId('category-value')).toHaveText('Dining');
  await editor.getByTestId('save-button').click();
  await expect.poll(async () => (await storedTxns(page)).find((txn) => (txn as { name: string }).name === 'Bookshop draft'))
    .toMatchObject({ category: 'l-dine' });
});
