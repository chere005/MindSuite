/**
 * Every screen and sheet of the phone layout, one stop each: walked by the rounded-corner check
 * (roundcorners.round.ts) and by the phone text check (phonetext.spec.ts).
 */
import { expect, type Page } from '@playwright/test';
import { NEWER_LEDGER, connects, says, withNearby } from './nearby';

export type Stop = (label: string, open?: () => Promise<void>) => Promise<void>;

/** A bank export read into the import sheet, as import.spec.ts does it. */
export async function chooseFile(page: Page) {
  await page.setInputFiles('[data-testid="import-file"]', {
    name: 'export.csv', mimeType: 'text/csv',
    buffer: Buffer.from('"Date","Description","Amount","Status"\n"09/16/2026","PURCHASE DINNER","-41.20","Posted"\n"09/15/2026","PURCHASE APPLE.COM","-8.93","Posted"\n'),
  });
  await expect(page.getByTestId('import-count')).toBeVisible();
}

/** A newer device on the wifi. Last in a walk: the page has the fake from here on. */
export async function meetNewer(page: Page) {
  await withNearby(page);
  await page.goto('./');
  await expect(page.getByTestId(/^(tab-budget|wide-sidebar)$/)).toBeVisible({ timeout: 20_000 });
  await connects(page);
  await says(page, NEWER_LEDGER);
  await expect(page.getByTestId('peer-banner')).toBeVisible();
}

/** The phone layout: three tabs, sheets over them. */
export async function walkPhone(page: Page, stop: Stop) {
  const tid = (id: string) => page.getByTestId(id);
  const txns = async () => { await tid('tab-transactions').click(); await expect(tid('txn-row').first()).toBeVisible(); };

  // Budget: the month, the category cards, lines and their amounts.
  await stop('budget');
  await stop('budget, editing with lines picked', async () => {
    await tid('budget-edit-toggle').click();
    await tid('line-pick-l-rent').click();
    await tid('line-pick-l-groc').click();
  });
  await stop('budget, a line being renamed', async () => {
    await tid('budget-edit-toggle').click();
    await expect(tid('line-delete-l-rent')).toBeVisible();
    await tid('line-name-l-rent').click();
    await expect(tid('line-name-input-l-rent')).toBeVisible();
  });
  await stop('budget, a line snoozed', async () => { await tid('line-name-l-rent').click(); });
  await stop('budget, a line\'s actions', async () => { await tid('line-name-l-rent').click({ delay: 900 }); await expect(tid('assignment-menu')).toBeVisible(); });
  await stop('budget, the amount pad', async () => { await tid('line-budgeted-tap-l-rent').click(); await expect(tid('pad-amount')).toBeVisible(); });
  await stop('budget, a line\'s spending', async () => { await tid('line-spent-tap-l-groc').click(); await expect(tid('spent-preview-title')).toBeVisible(); });
  await stop('budget, the section menu', async () => { await tid('section-pick').click(); await expect(tid('section-manage')).toBeVisible(); });
  await stop('categories', async () => { await tid('section-pick').click(); await tid('section-manage').click(); await expect(tid('manage-title')).toBeVisible(); });
  await stop('categories, the colour tray', async () => {
    await tid('section-pick').click();
    await tid('section-manage').click();
    await tid('manage-color-c-home').click();
  });
  await stop('auto-categorize rules', async () => {
    await tid('section-pick').click();
    await tid('section-manage').click();
    await tid('manage-rules').click();
    await tid('auto-category-match').fill('coffee');
  });

  // Transactions: the bar's pills, account cards, rows, and what opens over them.
  await stop('transactions', txns);
  await stop('transactions, the sort menu', async () => { await txns(); await tid('sort-pick').click(); });
  await stop('transactions, the section menu', async () => { await txns(); await tid('section-pick').click(); });
  await stop('accounts', async () => { await txns(); await tid('section-pick').click(); await tid('section-manage').click(); await expect(tid('manage-title')).toBeVisible(); });
  await stop('transactions, searched', async () => { await txns(); await tid('txn-search').fill('coffee'); });
  await stop('transactions, the filters', async () => {
    await txns();
    await tid('txn-filters').click();
    await expect(tid('txn-filters-title')).toBeVisible();
    await tid('txn-filter-status-cleared').click();
  });
  await stop('transactions, editing with rows picked', async () => {
    await txns();
    await tid('edit-toggle').click();
    await tid('txn-pick-t23').click();
    await tid('txn-pick-t22').click();
  });
  await stop('transactions, one being reconciled', async () => { await txns(); await tid('account-reconcile-a-chk').click(); });
  await stop('the add form', async () => { await tid('add-button').click(); await expect(tid('save-button')).toBeVisible(); });
  await stop('the add form, filled and split', async () => {
    await tid('add-button').click();
    await tid('name-input').fill('Market');
    await tid('amount-input').fill('10000');
    await tid('split-button').click();
    await tid('description-input').focus();
  });
  await stop('the add form, the category list', async () => { await tid('add-button').click(); await tid('category-button').click(); });
  await stop('the add form, the day picker', async () => { await tid('add-button').click(); await tid('date-button').click(); await expect(tid('pick-today')).toBeVisible(); });

  // Reports.
  for (const tab of ['spending', 'trends', 'flow']) {
    await stop(`reports, ${tab}`, async () => { await tid('tab-reports').click(); await tid(`report-tab-${tab}`).click(); });
  }
  await stop('reports, the category list', async () => { await tid('tab-reports').click(); await tid('report-tab-trends').click(); await tid('report-category').click(); });

  // The cog.
  await stop('the cog menu', async () => { await tid('app-menu-button').click(); await expect(tid('menu-whole')).toBeVisible(); });
  // The keyboard's ring: on the menu's first, second and last rows, and on the first controls of the page.
  for (const key of ['Home', 'Tab', 'End']) await stop(`the cog menu, a row reached with ${key}`, async () => { await tid('app-menu-button').click(); await expect(tid('menu-whole')).toBeVisible(); await page.keyboard.press(key); });
  for (const tabs of [1, 2, 3, 4]) await stop(`the page, ${tabs} along by keyboard`, async () => { for (let i = 0; i < tabs; i++) await page.keyboard.press('Tab'); });
  await stop('the cog menu, whole dollars on', async () => { await tid('app-menu-button').click(); await tid('menu-whole').click(); });
  await stop('import', async () => {
    await tid('app-menu-button').click();
    await tid('menu-import').click();
    await expect(tid('import-title')).toBeVisible();
    await chooseFile(page);
  });
  await stop('software licenses', async () => { await tid('app-menu-button').click(); await page.getByText('Software licenses', { exact: true }).click(); });

  await stop('a newer device nearby', () => meetNewer(page));
  await stop('devices, a newer one nearby', async () => {
    await meetNewer(page);
    await txns();
    await tid('devices-button').click();
    await tid('devices-show-code').click();
    await expect(tid('devices-code')).toBeVisible();
  });
}
