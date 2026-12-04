import { expect, test } from '@playwright/test';
import { storedTxns, withStore } from './helpers';
import { wideLedger } from './wide-data';

test.use({ viewport: { width: 1280, height: 820 } });
test.beforeEach(({ browserName }) => { test.skip(browserName !== 'chromium'); });

test('files and clears a transaction from its desktop category cell', async ({ page }) => {
  await withStore(page, wideLedger());
  await page.getByTestId('wide-account-all').click();
  const row = page.getByTestId('wide-row').filter({ hasText: 'Bookshop' });
  const category = row.getByTestId('wide-row-category');
  const trigger = row.getByTestId('wide-row-category-pick');
  const entry = async () => (await storedTxns(page) as { name: string; category: string | null }[])
    .find((txn) => txn.name === 'Bookshop');

  await expect(category).toHaveText('Uncategorized');
  await trigger.press('Enter');
  const search = page.getByRole('textbox', { name: 'Filter categories' });
  await expect(search).toBeFocused();
  await search.fill('dini');
  await expect(page.getByTestId('category-opt-l-groc')).toHaveCount(0);
  await page.getByTestId('category-opt-l-dine').press('Space');
  await expect(search).toBeHidden();
  await expect(category).toHaveText('Dining');
  await expect(page.getByTestId('txn-detail')).toHaveCount(0);
  await expect.poll(async () => (await entry())?.category).toBe('l-dine');

  await trigger.click();
  await page.getByTestId('category-none').click();
  await expect(category).toHaveText('Uncategorized');
  await expect.poll(async () => (await entry())?.category).toBe(null);

  await row.getByTestId('wide-row-amount').click();
  await expect(page.getByTestId('name-input')).toHaveValue('Bookshop');
});
