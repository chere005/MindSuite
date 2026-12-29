/** Another device on the wifi with a newer or older AcctMind: said on screen, on the Devices screen too, and gone once a ledger reads. */
import { expect, test, type Page } from '@playwright/test';
import { STORE_VERSION } from '@acctmind/core';
import { addTransaction, stored, withStore } from './helpers';
import { NEWER_LEDGER, connects, heard, leaves, says, withNearby } from './nearby';

const ACCT = { id: 'a1', name: 'Checking', color: '#4c8bf0', order: 0, created: 1, updated: 1 };
const txn = (id: string, name: string) => ({
  id, name, description: '', amount: -500, date: '2026-08-20', account: 'a1', category: null, order: 0, created: 10, updated: 10,
});
const ledger = (...txns: unknown[]) =>
  JSON.stringify({ v: STORE_VERSION, txns, accounts: [ACCT], categories: [], lines: [], budgets: [], settings: [] });
const names = async (page: Page) => ((await stored(page)) as { txns: { name: string }[] }).txns.map((t) => t.name).sort();

test.beforeEach(async ({ page }) => {
  await withNearby(page);
  await withStore(page, ledger(txn('here', 'Here')));
  await connects(page);
});

test('a newer one: said, nothing taken or sent, and cleared by a ledger that reads', async ({ page }) => {
  const banner = page.getByTestId('peer-banner');
  await expect(banner).toBeHidden();
  await says(page, NEWER_LEDGER);
  await expect(banner).toContainText('newer AcctMind');
  await expect(banner).toContainText('Update AcctMind here');
  const before = (await heard(page)).length;
  await addTransaction(page, { name: 'Mine', amount: '2' });
  await expect.poll(() => names(page)).toEqual(['Here', 'Mine']);
  expect(await heard(page)).toHaveLength(before);

  await page.getByTestId('devices-button').click();
  await expect(page.getByTestId('devices-status')).toContainText('newer AcctMind');
  await expect(page.getByTestId('devices-status')).not.toContainText('within a second');
  await page.getByTestId('devices-close').click();
  await leaves(page);
  await expect(banner).toBeVisible();

  await connects(page, 'updated');
  await says(page, ledger(txn('there', 'There')), 'updated');
  await expect(banner).toBeHidden();
  await expect.poll(() => names(page)).toEqual(['Here', 'Mine', 'There']);
});

test('an older one that refused this ledger is said too', async ({ page }) => {
  await says(page, '{"acctmind":"refused"}');
  await expect(page.getByTestId('peer-banner')).toContainText('Update AcctMind there');
});
