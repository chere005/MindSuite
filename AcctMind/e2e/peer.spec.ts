/** Another device on the wifi with a newer or older AcctMind, or a ledger that cannot come or go whole: said on screen, on the Devices screen too, and gone once a ledger reads. */
import { expect, test, type Page } from '@playwright/test';
import { DESC_MAX, PEER_MAX_BYTES, STORE_VERSION } from '@acctmind/core';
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

test('rows that could not be read: the rest is taken in, and it is said until a ledger reads whole', async ({ page }) => {
  const banner = page.getByTestId('peer-banner');
  await says(page, ledger(txn('there', 'There'), { ...txn('bad', 'Bad'), amount: 'ten' }));
  await expect(banner).toContainText('could not be read');
  await expect.poll(() => names(page)).toEqual(['Here', 'There']);
  await says(page, ledger(txn('there', 'There')));
  await expect(banner).toBeHidden();
});

test('a ledger too large for the wifi: said here and to the other device, and the Devices screen says it', async ({ page }) => {
  const banner = page.getByTestId('peer-banner');
  await says(page, '{"acctmind":"too-large"}');
  await expect(banner).toContainText('Another device here has a ledger too large');
  // The bulk is in a deleted row, which nothing draws; "Here" and the frame around it take the last few hundred bytes.
  const bulk = (length: number) => ledger(txn('there', 'There'), { ...txn('gone', 'Gone'), deleted: true, updated: Date.now(), description: 'x'.repeat(length) });
  await says(page, bulk(PEER_MAX_BYTES - bulk(0).length - 400));
  await expect(banner).toBeHidden();
  await addTransaction(page, { name: 'Mine', description: 'y'.repeat(DESC_MAX), amount: '2' });
  await expect(banner).toContainText('This ledger is too large');
  expect((await heard(page)).at(-1)).toBe('{"acctmind":"too-large"}');
  await page.getByTestId('devices-button').click();
  await expect(page.getByTestId('devices-status')).toContainText('This ledger is too large');
});
