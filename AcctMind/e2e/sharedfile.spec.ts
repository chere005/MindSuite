/**
 * The shared iCloud file, as MindSuite's Mac window reads and writes it
 * (`window.__TAURI__`, Desktop/acctmind.cjs): what this device cannot read in
 * full it never writes over, and every edit builds on what the file holds.
 */
import { expect, test, type Page } from '@playwright/test';
import { STORE_VERSION } from '@acctmind/core';
import { addTransaction, rows, stored, withStore } from './helpers';

const ACCT = { id: 'a1', name: 'Checking', color: '#4c8bf0', order: 0, created: 1, updated: 1 };
const txn = (id: string, name: string) => ({
  id, name, description: '', amount: -500, date: '2026-08-20', account: 'a1', category: null, order: 0, created: 10, updated: 10,
});
const ledger = (...txns: unknown[]) =>
  JSON.stringify({ v: STORE_VERSION, txns, accounts: [ACCT], categories: [], lines: [], budgets: [], settings: [] });

type Shared = {
  text: string | null;
  /** How a read goes wrong: a thrown error (this shell), or the null an older shell answered. */
  fail: 'throws' | 'null' | null;
  /** How long a read and a write take, ms. */
  slow: number;
  writes: number;
  /** What another device puts there just before this page's next write. */
  race: string | null;
};

async function open(page: Page, text: string | null, more: Partial<Shared> = {}): Promise<void> {
  await page.addInitScript((shared) => {
    const w = window as unknown as Record<string, unknown>;
    w.__shared = shared;
    const wait = () => new Promise((r) => setTimeout(r, shared.slow));
    const commands: Record<string, (args?: { value?: string; base?: string | null }) => Promise<unknown>> = {
      icloud_available: async () => true,
      icloud_status: async () => `container readable; file ${shared.text === null ? 'absent' : 'present'}`,
      icloud_read: async () => {
        await wait();
        if (shared.fail === 'throws') throw new Error('the shared file could not be read (EIO)');
        return shared.fail === 'null' ? null : shared.text;
      },
      icloud_write: async (args) => {
        await wait();
        if (shared.race !== null) { shared.text = shared.race; shared.race = null; }
        if (args!.base !== undefined && args!.base !== shared.text) return 'moved';
        shared.text = args!.value!;
        shared.writes++;
        return true;
      },
    };
    w.__TAURI__ = { core: { invoke: (cmd: string, args?: { value?: string }) => commands[cmd]!(args) } };
  }, { text, fail: null, slow: 0, writes: 0, race: null, ...more } as Shared);
  await withStore(page, ledger(txn('here', 'Here')));
}

const shared = (page: Page): Promise<Shared> =>
  page.evaluate(() => ({ ...(window as unknown as { __shared: Shared }).__shared }));
const setShared = (page: Page, next: Partial<Shared>): Promise<void> =>
  page.evaluate((n) => { Object.assign((window as unknown as { __shared: Shared }).__shared, n); }, next);
const names = (text: string | null): string[] =>
  (JSON.parse(text!) as { txns: { name: string }[] }).txns.map((t) => t.name).sort();
const fileNames = async (page: Page) => names((await shared(page)).text);
const savedNames = async (page: Page) => names(JSON.stringify(await stored(page)));

test('a file that reads: both ledgers meet, nothing is said', async ({ page }) => {
  await open(page, ledger(txn('there', 'There')));
  await expect.poll(() => fileNames(page)).toEqual(['Here', 'There']);
  await expect.poll(() => savedNames(page)).toEqual(['Here', 'There']);
  await expect(page.getByTestId('shared-banner')).toBeHidden();
});

test('no file yet: this ledger starts it', async ({ page }) => {
  await open(page, null);
  await expect.poll(async () => (await shared(page)).writes).toBe(1);
  expect(await fileNames(page)).toEqual(['Here']);
});

test('a file from a newer AcctMind is never written over, and the banner says to update', async ({ page }) => {
  const newer = JSON.stringify({ v: STORE_VERSION + 1, txns: [], ledger: { kept: 'yes' } });
  await open(page, newer);
  await expect(page.getByTestId('shared-banner')).toContainText('newer AcctMind');
  await addTransaction(page, { name: 'Mine', amount: '2' });
  await expect.poll(() => savedNames(page)).toEqual(['Here', 'Mine']);
  await page.waitForTimeout(300);
  expect((await shared(page)).text).toBe(newer);
  await expect(page.getByTestId('shared-replace')).toHaveCount(0);
});

test('nor is one of the same version holding a field this build does not know', async ({ page }) => {
  const newer = ledger({ ...txn('there', 'There'), payee: 'A shop' });
  await open(page, newer);
  await expect(page.getByTestId('shared-banner')).toContainText('newer AcctMind');
  await addTransaction(page, { name: 'Mine', amount: '2' });
  await expect.poll(() => savedNames(page)).toEqual(['Here', 'Mine']);
  await page.waitForTimeout(300);
  expect((await shared(page)).text).toBe(newer);
  await expect(page.getByTestId('shared-replace')).toHaveCount(0);
});

test('a damaged file is left alone until its replacement is pressed twice', async ({ page }) => {
  const damaged = ledger(txn('there', 'There')).slice(0, -40);
  await open(page, damaged);
  await expect(page.getByTestId('shared-banner')).toContainText('damaged');
  await addTransaction(page, { name: 'Mine', amount: '2' });
  await expect.poll(() => savedNames(page)).toEqual(['Here', 'Mine']);
  await page.waitForTimeout(300);
  expect((await shared(page)).text).toBe(damaged);

  await page.getByTestId('shared-replace').click();
  await expect(page.getByTestId('shared-replace')).toContainText('Press again');
  await page.waitForTimeout(300);
  expect((await shared(page)).text).toBe(damaged);
  await page.getByTestId('shared-replace').click();
  await expect(page.getByTestId('shared-banner')).toBeHidden();
  expect(await fileNames(page)).toEqual(['Here', 'Mine']);
});

test('a partly damaged file: its readable rows arrive, and it is left alone', async ({ page }) => {
  const partial = ledger(txn('there', 'There'), { id: 'odd', name: 'Odd', amount: 4.5 });
  await open(page, partial);
  await expect(page.getByTestId('shared-banner')).toContainText('1 row');
  await expect.poll(() => savedNames(page)).toEqual(['Here', 'There']);
  await addTransaction(page, { name: 'Mine', amount: '2' });
  await page.waitForTimeout(300);
  expect((await shared(page)).text).toBe(partial);
  await page.getByTestId('shared-replace').click();
  await page.getByTestId('shared-replace').click();
  await expect(page.getByTestId('shared-banner')).toBeHidden();
  expect(await fileNames(page)).toEqual(['Here', 'Mine', 'There']);
});

for (const fail of ['throws', 'null'] as const) {
  test(`a read that fails (${fail === 'null' ? 'an older MindSuite' : 'this MindSuite'}) is not an absent file`, async ({ page }) => {
    const text = ledger(txn('there', 'There'));
    await open(page, text, { fail });
    await expect(page.getByTestId('shared-banner')).toContainText('could not be read');
    await expect(page.getByTestId('shared-replace')).toHaveCount(0);
    await addTransaction(page, { name: 'Mine', amount: '2' });
    await expect.poll(() => savedNames(page)).toEqual(['Here', 'Mine']);
    await page.waitForTimeout(300);
    expect((await shared(page)).text).toBe(text);

    await setShared(page, { fail: null });
    await page.getByTestId('shared-retry').click();
    await expect(page.getByTestId('shared-banner')).toBeHidden();
    expect(await fileNames(page)).toEqual(['Here', 'Mine', 'There']);
    await expect.poll(() => savedNames(page)).toEqual(['Here', 'Mine', 'There']);
  });
}

test("an edit keeps what another device has written since the last read", async ({ page }) => {
  await open(page, ledger(txn('here', 'Here')));
  await expect(page.getByTestId('txn-row')).toHaveCount(1);
  await page.waitForTimeout(300);
  await setShared(page, { text: ledger(txn('here', 'Here'), txn('phone', 'Phone')) });
  await addTransaction(page, { name: 'Mine', amount: '2' });
  await expect.poll(() => fileNames(page)).toEqual(['Here', 'Mine', 'Phone']);
  await expect.poll(async () => (await rows(page)).map((r) => r.name).sort()).toEqual(['Here', 'Mine', 'Phone']);
});

test('nor does one that lands on top of what another device writes at that moment', async ({ page }) => {
  await open(page, ledger(txn('here', 'Here')));
  await expect(page.getByTestId('txn-row')).toHaveCount(1);
  await page.waitForTimeout(300);
  await setShared(page, { race: ledger(txn('here', 'Here'), txn('phone', 'Phone')) });
  await addTransaction(page, { name: 'Mine', amount: '2' });
  await expect.poll(() => fileNames(page)).toEqual(['Here', 'Mine', 'Phone']);
  await expect.poll(() => savedNames(page)).toEqual(['Here', 'Mine', 'Phone']);
  await expect(page.getByTestId('shared-banner')).toBeHidden();
});

test('two quick edits over a slow disk both land, and saving here waits for neither', async ({ page }) => {
  await open(page, ledger(txn('here', 'Here')), { slow: 1500 });
  await addTransaction(page, { name: 'One', amount: '1' });
  await addTransaction(page, { name: 'Two', amount: '2' });
  expect(await savedNames(page)).toEqual(['Here', 'One', 'Two']);
  await expect.poll(() => fileNames(page), { timeout: 15_000 }).toEqual(['Here', 'One', 'Two']);
});
