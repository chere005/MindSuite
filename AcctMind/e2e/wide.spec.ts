/**
 * The wide (desktop-size) layout: sidebar left of the main pane, the table,
 * the detail pane, the Mac quick entry, and read-only mode.
 *
 * READ-ONLY IS FORCED by installing a stand-in CloudKit that is signed in and
 * holds the ledger: a signed-in plain browser is reading the phone's copy, which
 * is exactly the case core's `ledgerAccess` makes read-only. Without a
 * stand-in the harness is a plain browser on 127.0.0.1 with its own local
 * ledger, which stays editable (every older spec relies on that).
 */
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { CK_FIELD, CK_RECORD_NAME } from '@acctmind/core';
import { assignedIn, stored, storedTxns, thisMonthSet, withStore } from './helpers';
import { wideLedger } from './wide-data';

// Layout checks run once, at desktop size.
test.beforeEach(({ browserName }) => { test.skip(browserName !== 'chromium'); });

type Copy = { record?: string | Buffer; signedIn?: boolean };

/**
 * A stand-in CloudKit: signed in (or not) and holding `record` (a ledger's JSON, or
 * any text, deflated the way the phone packs it).
 */
async function asCopy(page: Page, ledger: string, o: Copy = {}): Promise<void> {
  const record = deflateRawSync(Buffer.from(o.record ?? ledger, 'utf8')).toString('base64');
  await page.route('**/cdn.apple-cloudkit.com/**', (r) => r.abort());
  await page.addInitScript(({ record, name, field, signedIn }) => {
    (window as unknown as Record<string, unknown>).CloudKit = {
      configure() {},
      getDefaultContainer() {
        return {
          async setUpAuth() {
            const slot = document.getElementById('acctmind-ck-sign-in');
            if (slot && !signedIn && slot.childElementCount === 0) {
              const b = document.createElement('div');
              b.className = 'apple-auth-button';
              b.onclick = () => { const w = window as unknown as { __signInClicks?: number }; w.__signInClicks = (w.__signInClicks ?? 0) + 1; };
              slot.appendChild(b);
            }
            return signedIn ? { userRecordName: '_me' } : null;
          },
          whenUserSignsIn() { return new Promise<void>(() => {}); },
          whenUserSignsOut() { return new Promise<void>(() => {}); },
          privateCloudDatabase: {
            async fetchRecords(names: string[]) {
              if (names[0] !== name) return { hasErrors: true, errors: [{ serverErrorCode: 'NOT_FOUND' }], records: [] };
              return { hasErrors: false, errors: [], records: [{ fields: { [field]: { value: record } }, modified: { timestamp: Date.now() - 3600_000 } }] };
            },
          },
        };
      },
    };
  }, { record, name: CK_RECORD_NAME, field: CK_FIELD, signedIn: o.signedIn !== false });
}

/** CloudKit cannot be reached at all: the script never loads. */
async function offline(page: Page): Promise<void> {
  await page.route('**/cdn.apple-cloudkit.com/**', (r) => r.abort());
}

/** The browser's own saved ledger, as an older session would have left it. */
async function oldBrowserData(page: Page, raw: string): Promise<void> {
  await page.addInitScript(([k, v]) => localStorage.setItem(k as string, v as string), ['acctmind.store.v1', raw] as const);
}

const oldLedger = (): string => {
  const l = JSON.parse(wideLedger()) as { accounts: unknown[]; txns: unknown[] };
  l.accounts.push({ id: 'a-old', name: 'Old browser account', color: '#4c8bf0', order: 9, created: 1, updated: 1 });
  l.txns.push({ id: 'told', name: 'Old browser coffee', description: '', amount: -100, date: '2026-11-01', account: 'a-old', category: null, order: 0, created: 1, updated: 1 });
  return JSON.stringify(l);
};

/** A host that is not local, so a plain browser there is always read-only. */
const REAL_HOST = { baseURL: `http://acct.example.com:${process.env.ACCTMIND_E2E_PORT || 8791}/AcctMind/` };   // mapped in playwright.config.ts

/** Remaining's tint per tone (WideBudget's REMAINING_TONE), as computed colours. */
const TINT = {
  funded: 'rgb(123, 227, 154)', short: 'rgb(240, 194, 90)', over: 'rgb(255, 138, 130)', snoozed: 'rgb(142, 142, 147)',
} as const;

/** The budget set `by` months after this one, as `thisMonthSet` spells it. */
const monthSetAfter = (by: number): string => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + by);
  return `m:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/** The `set|line` keys snoozed in the saved ledger. */
const snoozes = async (page: Page): Promise<string[]> =>
  (((await stored(page)) as { settings?: { id: string; value: string; deleted?: boolean }[] } | null)?.settings ?? [])
    .filter((x) => x.id.startsWith('snooze:') && x.value === '1' && x.deleted !== true)
    .map((x) => x.id.slice('snooze:'.length));

/** `a` and `b` share their left and right edges, to a pixel. */
const sameEdges = async (page: Page, a: string, b: string): Promise<void> => {
  const x = (await page.getByTestId(a).boundingBox())!;
  const y = (await page.getByTestId(b).boundingBox())!;
  expect(Math.abs(x.x - y.x), `${a} left vs ${b}`).toBeLessThanOrEqual(1);
  expect(Math.abs((x.x + x.width) - (y.x + y.width)), `${a} right vs ${b}`).toBeLessThanOrEqual(1);
};

async function dragGrip(page: Page, grip: Locator, offset: number) {
  const handle = (await grip.boundingBox())!;
  const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + offset, y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await grip.boundingBox())!.x).toBeCloseTo(handle.x + offset, 0);
}

const noOverflow = async (page: Page) => {
  const over = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth - window.innerWidth,
    main: (() => { const m = document.querySelector('[data-testid="wide-main"]') as HTMLElement | null; return m ? m.scrollWidth - m.clientWidth : 0; })(),
  }));
  expect(over.doc).toBeLessThanOrEqual(0);
  expect(over.main).toBeLessThanOrEqual(0);
};

test('the sidebar has the text sizes of every MindSuite sidebar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await withStore(page, wideLedger());
  const drawn = (id: string) => page.getByTestId(id).evaluate((el) => [...el.querySelectorAll('div[dir]')].map((t) => getComputedStyle(t).fontSize));
  for (const id of ['wide-nav-budget', 'wide-nav-transactions', 'wide-nav-reports', 'wide-more-export']) expect(await drawn(id), id).toEqual(['17px']);
  for (const id of ['wide-account-all', 'wide-account-a-cc']) {
    expect(await drawn(id), id).toEqual(['17px', '14px']);
    // The name is whole beside its balance.
    expect(await page.getByTestId(id).locator('div[dir]').first().evaluate((el) => el.scrollWidth <= el.clientWidth), `${id} is not cut`).toBe(true);
  }
  await expect(page.getByTestId('wide-sync')).toHaveCSS('font-size', '14px');
});

test('editable tables resize with the pane and fit beside their editors', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 820 });
  await withStore(page, wideLedger());
  for (const screen of ['budget', 'transactions'] as const) {
    await page.getByTestId(`wide-nav-${screen}`).click();
    const table = page.getByTestId('wide-table');
    const row = page.getByTestId(screen === 'budget' ? 'wide-line' : 'wide-row').first();
    await expect(row).toBeVisible();
    await sameEdges(page, 'wide-main', 'wide-table');
    const compact = (await table.boundingBox())!.width;

    await page.setViewportSize({ width: 2400, height: 820 });
    await expect.poll(async () => (await table.boundingBox())!.width).toBeGreaterThan(compact + 1400);
    await sameEdges(page, 'wide-main', 'wide-table');
    await sameEdges(page, 'wide-head', 'wide-table');
    await noOverflow(page);

    await page.setViewportSize({ width: 1180, height: 820 });
    const details = screen === 'budget' ? 'line-detail' : 'txn-detail';
    await (screen === 'budget' ? row.getByRole('button').first() : row.getByTestId('wide-row-name')).click();
    await expect(page.getByTestId(details)).toBeVisible();
    await expect.poll(async () => (await table.boundingBox())!.width).toBeLessThan(compact);
    await sameEdges(page, 'wide-main', 'wide-table');
    await noOverflow(page);
    if (screen === 'transactions') {
      expect((await page.getByTestId('quick-name').boundingBox())!.width).toBeGreaterThanOrEqual(88);
      await expect(page.getByTestId('wide-thead').getByText('Cleared')).toBeVisible();
    } else {
      await expect(page.getByTestId('wide-balance-spending')).toBeVisible();
      await expect(page.getByTestId('wide-th-remaining')).toBeVisible();
    }
    await page.setViewportSize({ width: 900, height: 820 });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId(details)).toBeHidden();
    await sameEdges(page, 'wide-main', 'wide-table');
  }
});

test.describe('1280x820, editable', () => {
  test.use({ viewport: { width: 1280, height: 820 } });

  test('auto-categorize rules are reached through Categories', async ({ page }) => {
    await withStore(page, wideLedger());
    const sidebar = page.getByTestId('wide-sidebar');
    await expect(sidebar.getByText('Auto-categorize rules', { exact: true })).toHaveCount(0);
    await sidebar.getByTestId('wide-more-categories').click();
    await page.getByTestId('manage-rules').click();
    await expect(page.getByTestId('auto-category-match')).toBeVisible();
  });

  test('sidebar left of the main pane, no overflow, balance only for one account', async ({ page }) => {
    await withStore(page, wideLedger());
    await expect(page.getByTestId('wide-frame')).toBeVisible();
    const side = (await page.getByTestId('wide-sidebar').boundingBox())!;
    const main = (await page.getByTestId('wide-main').boundingBox())!;
    expect(side.x + side.width).toBeLessThanOrEqual(main.x + 0.5);
    expect(side.y).toBeLessThanOrEqual(main.y + 0.5);
    await expect(page.getByTestId('wide-sync')).toContainText('This browser only');

    // Budget is first: one compact totals line, Snooze boxes and no Status column.
    await expect(page.getByTestId('wide-totals')).toContainText('Available to assign');
    await expect(page.getByTestId('wide-totals')).toContainText('Short of target');
    await expect(page.getByTestId('wide-line-snooze').first()).toBeVisible();
    await expect(page.getByTestId('wide-table')).not.toContainText('Status');
    await expect(page.getByTestId('wide-table')).not.toContainText('Funded');
    await noOverflow(page);

    await page.getByTestId('wide-account-all').click();
    await expect(page.getByTestId('col-account')).toBeVisible();
    await expect(page.getByTestId('col-balance')).toHaveCount(0);
    await expect(page.getByTestId('wide-foot')).toContainText('transactions');
    await noOverflow(page);

    await page.getByTestId('wide-account-a-chk').click();
    await expect(page.getByTestId('col-balance')).toBeVisible();
    await expect(page.getByTestId('col-account')).toHaveCount(0);
    await expect(page.getByTestId('wide-row-balance').first()).toBeVisible();
    await noOverflow(page);
  });

  // MindSuite's bridge as it answers on each system (Desktop/acctmind.cjs): off macOS every iCloud command says "none".
  const inMindSuite = (page: Page, platform: string) => page.addInitScript((platform) => {
    Object.defineProperty(Navigator.prototype, 'platform', { get: () => platform });
    const mac = platform.startsWith('Mac');
    const answers: Record<string, unknown> = {
      icloud_available: mac, icloud_read: null, icloud_write: false,
      icloud_status: mac ? 'container readable; file absent' : 'not macOS',
    };
    (window as unknown as Record<string, unknown>).__TAURI__ = { core: { invoke: (cmd: string) => Promise.resolve(answers[cmd]) } };
  }, platform);

  test('in MindSuite on Windows the ledger is on this computer, not in iCloud Drive', async ({ page }) => {
    await inMindSuite(page, 'Win32');
    await withStore(page, wideLedger());
    await expect(page.getByTestId('wide-sync')).toHaveText('On this computer · not synced');
    await expect(page.getByTestId('wide-sync')).not.toContainText('iCloud');
  });

  test('in MindSuite on the Mac the line still names iCloud Drive', async ({ page }) => {
    await inMindSuite(page, 'MacIntel');
    await withStore(page, wideLedger());
    await expect(page.getByTestId('wide-sync')).toContainText('iCloud Drive');
  });

  test('the page declares itself dark, so the browser draws dark scrollbars beside the dark table', async ({ page }) => {
    await withStore(page, wideLedger());
    // The meta tag sets the page's used scheme (scrollbars, form controls); it leaves the computed CSS property 'normal'.
    await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'dark');
  });

  test('a row opens in the detail pane, which saves and deletes', async ({ page }) => {
    await withStore(page, wideLedger());
    await page.getByTestId('wide-account-a-chk').click();
    await page.getByTestId('wide-row-name').filter({ hasText: 'Paycheck' }).first().click();
    await expect(page.getByTestId('txn-detail')).toBeVisible();
    const detail = (await page.getByTestId('wide-detail').boundingBox())!;
    const main = (await page.getByTestId('wide-main').boundingBox())!;
    expect(detail.x).toBeGreaterThanOrEqual(main.x + main.width - 1);
    await expect(page.getByTestId('name-input')).toHaveValue('Paycheck');
    await page.getByTestId('name-input').fill('Salary');
    await page.getByTestId('save-button').click();
    await expect(page.getByTestId('txn-detail')).toBeHidden();
    await expect(page.getByTestId('wide-row-name').filter({ hasText: 'Salary' })).toHaveCount(1);
    const before = (await storedTxns(page)).length;

    await page.getByTestId('wide-row-name').filter({ hasText: 'Salary' }).click();
    await page.getByTestId('delete-button').click();
    await page.getByTestId('delete-button').click();
    await expect(page.getByTestId('wide-row-name').filter({ hasText: 'Salary' })).toHaveCount(0);
    expect((await storedTxns(page)).length).toBe(before);   // tombstoned, not removed
  });

  test('resizing the detail pane keeps an unsaved transaction and fits the table beside it', async ({ page }) => {
    await offline(page);
    await withStore(page, wideLedger());
    await page.getByTestId('wide-account-a-chk').click();
    await page.getByTestId('wide-row-name').filter({ hasText: 'Riverside Community' }).click();
    const pane = page.getByTestId('wide-detail');
    const grip = pane.getByTestId('wide-detail-grip');
    const name = pane.getByTestId('name-input');
    await expect(grip).toHaveRole('separator');
    const draft = (await name.inputValue()) + ' (annual payment)';
    await name.fill(draft);
    const width = async () => (await pane.boundingBox())!.width;
    expect(await width()).toBe(380);
    await dragGrip(page, grip, -80);
    await expect.poll(width).toBe(460);
    await sameEdges(page, 'wide-main', 'wide-table');
    await noOverflow(page);
    await expect(name).toHaveValue(draft);
    const shots = process.env.MIND_PANE_SHOTS;
    if (shots) {
      // AcctMind uses the same dark palette under either system appearance.
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: join(shots, `acctmind-detail-${colorScheme}.png`) });
      }
    }
    await grip.press('ArrowRight');
    await expect.poll(width).toBe(444);
    await grip.press('Enter');
    await expect.poll(width).toBe(380);
    await expect(name).toHaveValue(draft);
    await pane.getByTestId('save-button').click();
    await expect(page.getByTestId('wide-row-name').filter({ hasText: draft })).toHaveCount(1);
  });

  test('make rule starts with the reusable transaction name and destination', async ({ page }) => {
    const ledger = JSON.parse(wideLedger());
    const source = ledger.txns.find((txn: { id: string }) => txn.id === 't8');
    const match = 'Coffee shop';
    source.name = 'SQ * Coffee shop #1234';
    ledger.txns.push({ ...source, id: 'unfiled', name: 'Coffee shop #7890', category: null });
    await withStore(page, JSON.stringify(ledger));
    await page.getByTestId('wide-nav-transactions').click();
    await page.getByTestId('wide-row-name').filter({ hasText: source.name }).click();
    const makeRule = page.getByTestId('make-category-rule');
    await makeRule.click();
    const rules = page.getByTestId('wide-category-rules');
    await expect(rules.getByTestId('auto-category-match')).toHaveValue(match);
    await expect(rules.getByTestId('category-value')).toHaveText('Food / Dining');
    await page.keyboard.press('Escape');
    await expect(rules).toBeHidden();
    await expect(page.getByTestId('name-input')).toHaveValue(source.name);

    await makeRule.click();
    await rules.getByTestId('auto-category-save').click();
    await expect(rules.getByTestId('auto-category-status')).toHaveText('Rule added.');
    await rules.getByTestId('auto-category-done').click();
    await expect.poll(async () => (await storedTxns(page)).find((txn) => (txn as { id: string }).id === 'unfiled'))
      .toMatchObject({ category: 'l-dine', categoryNeedsReview: true });
  });

  test('quick entry adds with Return and returns focus to the name', async ({ page }) => {
    await withStore(page, wideLedger());
    await page.getByTestId('wide-account-a-chk').click();
    await page.keyboard.press('Control+n');
    await expect(page.getByTestId('quick-name')).toBeFocused();
    await page.getByTestId('quick-name').fill('Bagel');
    await page.getByTestId('quick-category').fill('dining');
    await page.getByTestId('quick-amount').fill('3.50');
    await page.getByTestId('quick-amount').press('Enter');
    await expect(page.getByTestId('wide-row-name').filter({ hasText: 'Bagel' })).toHaveCount(1);
    await expect(page.getByTestId('quick-name')).toBeFocused();
    await expect(page.getByTestId('quick-name')).toHaveValue('');
    // An invalid row says why and adds nothing.
    await page.getByTestId('quick-amount').fill('x');
    await page.getByTestId('quick-amount').press('Enter');
    await expect(page.getByTestId('quick-error')).toBeVisible();
  });

  test('transaction column grips resize together with each cell and remember their widths', async ({ page }) => {
    await offline(page);
    await withStore(page, wideLedger());
    const all = page.getByTestId('wide-account-all');
    await all.click();

    const categoryGrip = page.getByTestId('wide-resize-category');
    const accountGrip = page.getByTestId('wide-resize-account');
    const amountGrip = page.getByTestId('wide-resize-amount');
    const balanceGrip = page.getByTestId('wide-resize-balance');
    const quickCategory = page.getByTestId('quick-category');
    const quickAccount = page.getByTestId('quick-account');
    const categoryWidth = async () => (await quickCategory.boundingBox())!.width;
    const accountWidth = async () => (await quickAccount.boundingBox())!.width;
    const amountWidth = async () => (await page.getByTestId('quick-amount').boundingBox())!.width;
    const balanceWidth = async () => (await page.getByTestId('quick-balance').boundingBox())!.width;
    await expect(categoryGrip).toHaveRole('separator');
    await expect(accountGrip).toHaveRole('separator');
    const defaultCategory = await categoryWidth();
    const defaultAccount = await accountWidth();
    const defaultAmount = await amountWidth();

    await dragGrip(page, categoryGrip, -48);
    await expect.poll(categoryWidth).toBeCloseTo(defaultCategory + 48, 0);
    expect(await accountWidth()).toBeCloseTo(defaultAccount, 0);

    await dragGrip(page, accountGrip, -40);
    await expect.poll(accountWidth).toBeCloseTo(defaultAccount + 40, 0);
    await accountGrip.press('ArrowLeft');
    await expect.poll(accountWidth).toBeGreaterThan(defaultAccount + 40);
    const category = await categoryWidth();
    const account = await accountWidth();
    expect(category).toBeCloseTo(defaultCategory + 48, 0);
    await dragGrip(page, amountGrip, -32);
    await expect.poll(amountWidth).toBeCloseTo(defaultAmount + 32, 0);

    await page.reload();
    await all.click();
    await expect.poll(categoryWidth).toBeCloseTo(category, 0);
    await expect.poll(accountWidth).toBeCloseTo(account, 0);
    await sameEdges(page, 'col-category', 'quick-category');
    await sameEdges(page, 'col-account', 'quick-account');
    await sameEdges(page, 'col-amount', 'quick-amount');
    await expect.poll(amountWidth).toBeCloseTo(defaultAmount + 32, 0);
    const row = page.getByTestId('wide-row').first();
    for (const [cell, input] of [[row.getByTestId('wide-row-category-pick'), quickCategory], [row.getByTestId('wide-row-account'), quickAccount]]) {
      const body = (await cell.boundingBox())!;
      const quick = (await input.boundingBox())!;
      expect(body.x).toBeCloseTo(quick.x, 0);
      expect(body.width).toBeCloseTo(quick.width, 0);
    }

    await page.getByTestId('wide-account-a-cc').click();
    await expect(accountGrip).toHaveCount(0);
    await expect(page.getByTestId('col-balance')).toBeVisible();
    await expect.poll(categoryWidth).toBeCloseTo(category, 0);
    const defaultBalance = await balanceWidth();
    await dragGrip(page, balanceGrip, -40);
    await expect.poll(balanceWidth).toBeCloseTo(defaultBalance + 40, 0);
    await sameEdges(page, 'col-balance', 'quick-balance');
    expect((await row.getByTestId('wide-row-balance').boundingBox())!.width).toBeCloseTo(defaultBalance + 40, 0);
    await all.click();
    await expect(balanceGrip).toHaveCount(0);

    await page.setViewportSize({ width: 1180, height: 820 });
    await row.getByTestId('wide-row-name').click();
    await expect(page.getByTestId('txn-detail')).toBeVisible();
    await expect.poll(categoryWidth).toBeLessThan(category);
    expect(await accountWidth()).toBeLessThan(account);
    expect((await page.getByTestId('quick-name').boundingBox())!.width).toBeGreaterThanOrEqual(88);
    await sameEdges(page, 'col-category', 'quick-category');
    await sameEdges(page, 'col-account', 'quick-account');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('txn-detail')).toBeHidden();
    await expect.poll(categoryWidth).toBeCloseTo(category, 0);
    await expect.poll(accountWidth).toBeCloseTo(account, 0);
    await page.setViewportSize({ width: 1280, height: 820 });

    await categoryGrip.press('ArrowRight');
    await expect.poll(categoryWidth).toBeLessThan(category);
    await categoryGrip.dblclick();
    await expect.poll(categoryWidth).toBeCloseTo(defaultCategory, 0);
    expect(await accountWidth()).toBeCloseTo(account, 0);
    await accountGrip.dblclick();
    await expect.poll(accountWidth).toBeCloseTo(defaultAccount, 0);
  });

  test('the date column resizes from its right edge and remembers its width', async ({ page }) => {
    await offline(page);
    await page.addInitScript(() => {
      const key = 'acctmind.prefs.v1';
      if (localStorage.getItem(key) === null) {
        localStorage.setItem(key, JSON.stringify({ transactionColumnWidths: { category: 156 } }));
      }
    });
    await withStore(page, wideLedger());
    const all = page.getByTestId('wide-account-all');
    await all.click();

    const grip = page.getByRole('separator', { name: 'Resize Date column' });
    const quickDate = page.getByTestId('quick-date');
    const dateWidth = async () => (await quickDate.boundingBox())!.width;
    const categoryWidth = async () => (await page.getByTestId('col-category').boundingBox())!.width;
    await expect(grip).toBeVisible();
    const defaultDate = await dateWidth();
    expect(defaultDate).toBeCloseTo(72, 0);
    expect(await categoryWidth()).toBeCloseTo(156, 0);

    await dragGrip(page, grip, 48);
    await grip.press('ArrowRight');
    const resizedDate = defaultDate + 64;
    await expect.poll(dateWidth).toBeCloseTo(resizedDate, 0);
    await sameEdges(page, 'col-date', 'quick-date');
    const rowDate = page.getByTestId('wide-row-date').first();
    const header = (await page.getByTestId('col-date').boundingBox())!;
    const body = (await rowDate.boundingBox())!;
    expect(body.x).toBeCloseTo(header.x, 0);
    expect(body.width).toBeCloseTo(header.width, 0);

    await page.reload();
    await all.click();
    await expect.poll(dateWidth).toBeCloseTo(resizedDate, 0);
    expect(await categoryWidth()).toBeCloseTo(156, 0);
    await page.getByTestId('wide-account-a-chk').click();
    await expect.poll(dateWidth).toBeCloseTo(resizedDate, 0);
    await grip.dblclick();
    await expect.poll(dateWidth).toBeCloseTo(defaultDate, 0);

    await page.setViewportSize({ width: 880, height: 820 });
    await page.getByTestId('tab-transactions').click();
    await expect(grip).toHaveCount(0);
    await expect(page.getByTestId('txn-row').first()).toBeVisible();
  });

  test('quick-entry rules ask for approval beside the category', async ({ page }) => {
    const ledger = JSON.parse(wideLedger());
    const dining = ledger.lines.find((line: { name: string }) => line.name === 'Dining');
    ledger.settings.push({ id: 'categoryMatch:bagel', value: dining.id, created: 1, updated: 1 });
    await withStore(page, JSON.stringify(ledger));
    await page.getByTestId('wide-account-a-chk').click();
    await page.getByTestId('quick-name').fill('Bagel');
    await page.getByTestId('quick-amount').fill('3.50');
    await page.getByTestId('quick-amount').press('Enter');
    const row = page.getByTestId('wide-row').filter({ hasText: 'Bagel' });
    await expect(row.getByTestId('wide-row-category')).toHaveText('Dining');
    await row.getByRole('button', { name: 'Accept Dining for Bagel' }).press('Enter');
    await expect(row.getByTestId('accept-category')).toHaveCount(0);
    await expect(page.getByTestId('txn-detail')).toHaveCount(0);
    await expect.poll(async () => (await storedTxns(page)).find((t) => (t as { name: string }).name === 'Bagel'))
      .not.toHaveProperty('categoryNeedsReview');
  });

  test('the Cleared checkbox in the table still flips and persists', async ({ page }) => {
    await withStore(page, wideLedger());
    await page.getByTestId('wide-account-a-chk').click();
    const first = page.getByTestId('wide-row-cleared').first();
    const cleared = async () => ((await storedTxns(page)) as { name: string; date: string; cleared?: true }[])
      .filter((t) => t.name === 'Paycheck').sort((a, b) => b.date.localeCompare(a.date))[0]!.cleared === true;
    expect(await cleared()).toBe(false);
    await first.click();
    await expect.poll(cleared).toBe(true);
    await first.click();
    await expect.poll(cleared).toBe(false);
  });

  test('saving the editor keeps a Cleared tick made in the table meanwhile', async ({ page }) => {
    await withStore(page, wideLedger());
    await page.getByTestId('wide-account-a-chk').click();
    const row = page.getByTestId('wide-row').filter({ hasText: 'Paycheck' }).first();
    await row.getByTestId('wide-row-name').click();
    await expect(page.getByTestId('txn-detail')).toBeVisible();
    const cleared = async () => ((await storedTxns(page)) as { name: string; date: string; cleared?: true }[])
      .filter((t) => t.name === 'Paycheck').sort((a, b) => b.date.localeCompare(a.date))[0]!.cleared === true;
    expect(await cleared()).toBe(false);
    await row.getByTestId('wide-row-cleared').click();     // beside the open editor
    await expect.poll(cleared).toBe(true);
    await page.getByTestId('name-input').fill('Salary');
    await page.getByTestId('save-button').click();
    await expect(page.getByTestId('wide-row-name').filter({ hasText: 'Salary' })).toHaveCount(1);
    expect(await cleared.call(null)).toBe(true);           // still ticked: only the name was written
    const t = ((await storedTxns(page)) as { name: string; cleared?: true }[]).find((x) => x.name === 'Salary');
    expect(t?.cleared).toBe(true);
  });

  test('quick entry reads amounts like the editor, and refuses an unknown category', async ({ page }) => {
    await withStore(page, wideLedger());
    await page.getByTestId('wide-account-a-chk').click();
    const add = async (name: string, amount: string, category = '') => {
      await page.getByTestId('quick-name').fill(name);
      await page.getByTestId('quick-category').fill(category);
      await page.getByTestId('quick-amount').fill(amount);
      await page.getByTestId('quick-amount').press('Enter');
    };
    const amountOf = (name: string) => page.getByTestId('wide-row').filter({ hasText: name }).getByTestId('wide-row-amount');
    await add('Cents', '350');
    await expect(amountOf('Cents')).toHaveText('-$3.50');
    await add('Brackets', '(12.34)');
    await expect(amountOf('Brackets')).toHaveText('-$12.34');
    await add('Plus', '+350');
    await expect(amountOf('Plus')).toHaveText('+$3.50');

    // An unknown or ambiguous category adds nothing, says why, and keeps what was typed.
    await add('Lunch', '5', 'zzz');
    await expect(page.getByTestId('quick-error')).toContainText('No category matches "zzz"');
    await expect(page.getByTestId('wide-row-name').filter({ hasText: 'Lunch' })).toHaveCount(0);
    await expect(page.getByTestId('quick-name')).toHaveValue('Lunch');
    await page.getByTestId('quick-category').fill('e');
    await page.getByTestId('quick-amount').press('Enter');
    await expect(page.getByTestId('quick-error')).toContainText('matches');
    await page.getByTestId('quick-category').fill('');
    await page.getByTestId('quick-amount').press('Enter');
    await expect(page.getByTestId('wide-row-name').filter({ hasText: 'Lunch' })).toHaveCount(1);

    // Whole dollars (the cog) changes what bare digits mean, here as in the editor.
    await page.getByTestId('app-menu-button').click();
    await page.getByTestId('menu-whole').click();
    await page.getByTestId('app-menu-backdrop').click({ position: { x: 5, y: 5 } });
    await add('Whole', '350');
    await expect(amountOf('Whole')).toHaveText('-$350.00');
  });

  test('a negative target is refused, not clamped', async ({ page }) => {
    await withStore(page, wideLedger());
    await page.getByTestId('wide-line').filter({ hasText: 'Groceries' }).click();
    await page.getByTestId('line-target-input').fill('-5');
    await expect(page.getByTestId('line-target-error')).toContainText('negative');
    await page.getByTestId('line-save').click();
    await expect(page.getByTestId('line-detail')).toBeVisible();
    await page.getByTestId('line-target-input').fill('700');
    await page.getByTestId('line-save').click();
    await expect(page.getByTestId('line-detail')).toBeHidden();
    await expect(page.getByTestId('wide-line').filter({ hasText: 'Groceries' })).toContainText('$700.00');
  });

  test('budget column grips resize without editing assigned amounts and follow the table viewport', async ({ page }) => {
    await offline(page);
    await page.setViewportSize({ width: 1700, height: 820 });
    const sample = JSON.parse(wideLedger()) as { lines: { id: string; name: string; order: number }[] };
    const first = sample.lines[0]!;
    sample.lines.push(...Array.from({ length: 40 }, (_, i) => ({
      ...first, id: `wide-budget-extra-${i}`, name: `Annual home maintenance allowance ${i + 1}`, order: first.order + i + 1,
    })));
    await withStore(page, JSON.stringify(sample));
    const keys = ['target', 'allocated', 'spent', 'remaining'] as const;
    const row = page.getByTestId('wide-line').first();
    const header = page.getByTestId('wide-budget-thead');
    const target = page.getByTestId('wide-budget-resize-target');
    const remaining = page.getByTestId('wide-budget-resize-remaining');
    for (const key of keys) await expect(page.getByTestId(`wide-budget-resize-${key}`)).toHaveRole('separator');
    const before = await stored(page);
    const width = async (key: typeof keys[number]) => (await page.getByTestId(`wide-budget-col-${key}`).boundingBox())!.width;
    const originalTarget = await width('target');
    const originalRemaining = await width('remaining');

    await dragGrip(page, target, -72);
    await remaining.press('ArrowLeft');
    await expect.poll(() => width('target')).toBeCloseTo(originalTarget + 72, 0);
    await expect.poll(() => width('remaining')).toBeCloseTo(originalRemaining + 16, 0);
    expect(await stored(page)).toEqual(before);

    await page.reload();
    await expect.poll(() => width('target')).toBeCloseTo(originalTarget + 72, 0);
    await expect.poll(() => width('remaining')).toBeCloseTo(originalRemaining + 16, 0);
    for (const key of keys) {
      const heading = (await page.getByTestId(`wide-budget-col-${key}`).boundingBox())!;
      const cell = (await row.getByTestId(`wide-line-${key}`).boundingBox())!;
      expect(cell.x).toBeCloseTo(heading.x, 0);
      expect(cell.width).toBeCloseTo(heading.width, 0);
    }

    await page.setViewportSize({ width: 1180, height: 820 });
    await row.getByTestId('wide-line-name').click();
    await expect(page.getByTestId('line-detail')).toBeVisible();
    await expect.poll(() => width('target')).toBeLessThan(originalTarget + 72);
    expect((await row.getByTestId('wide-line-name').boundingBox())!.width).toBeGreaterThanOrEqual(88);
    await noOverflow(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('line-detail')).toBeHidden();
    await page.setViewportSize({ width: 1700, height: 820 });
    await expect.poll(() => width('target')).toBeCloseTo(originalTarget + 72, 0);
    await target.dblclick();
    await expect.poll(() => width('target')).toBeCloseTo(originalTarget, 0);

    const headerTop = (await header.boundingBox())!.y;
    await row.hover();
    const rowTop = (await row.boundingBox())!.y;
    await page.mouse.wheel(0, 600);
    await expect.poll(async () => (await row.boundingBox())!.y).toBeLessThan(rowTop - 100);
    await expect.poll(async () => (await header.boundingBox())!.y).toBeCloseTo(headerTop, 0);
    expect(await stored(page)).toEqual(before);
  });

  test('the Snooze box snoozes a line for the month shown, and unticking wakes it', async ({ page }) => {
    await withStore(page, wideLedger());
    const row = page.getByTestId('wide-line').filter({ hasText: 'Vacation' });
    const box = row.getByTestId('wide-line-snooze');
    const left = row.getByTestId('wide-line-remaining');
    const short = page.getByTestId('wide-short');
    const month = await page.getByTestId('wide-month').innerText();
    await expect(box).toHaveAccessibleName(`Snooze Vacation for ${month}`);
    await expect(box).not.toBeChecked();
    // Vacation has a target and nothing allocated: short, and a zero still takes its tone.
    await expect(left).toHaveText('$0.00');
    await expect(left).toHaveCSS('color', TINT.short);
    await expect(short).toHaveText('$150.00');
    await expect(page.getByTestId('wide-line').filter({ hasText: 'Rent' }).getByTestId('wide-line-remaining'))
      .toHaveCSS('color', TINT.funded);

    await box.click();
    await expect(box).toBeChecked();
    // Ticked, it is the ledger's Cleared box: accent fill (shared CHECK), not a grey that reads as disabled.
    await expect(box.locator(':scope > div')).toHaveCSS('background-color', 'rgb(10, 132, 255)');
    await expect(left).toHaveCSS('color', TINT.snoozed);
    await expect(short).toHaveText('$0.00');
    await expect.poll(() => snoozes(page)).toEqual([`${thisMonthSet()}|l-vac`]);
    await expect(page.getByTestId('line-detail')).toHaveCount(0);   // the box is not the row

    // For that month only, and the box writes the month ON SCREEN, not today's:
    // ticked next month it adds next month's key; unticked here it takes off
    // only this month's.
    const next = monthSetAfter(1);
    await page.getByTestId('wide-month-next').click();
    await expect(box).not.toBeChecked();
    await expect(box).toHaveAccessibleName(`Snooze Vacation for ${await page.getByTestId('wide-month').innerText()}`);
    await box.click();
    await expect(box).toBeChecked();
    await expect.poll(async () => (await snoozes(page)).sort()).toEqual([`${thisMonthSet()}|l-vac`, `${next}|l-vac`]);
    await page.getByTestId('wide-month-prev').click();
    await expect(box).toBeChecked();

    await box.click();
    await expect(box).not.toBeChecked();
    await expect(left).toHaveCSS('color', TINT.short);
    await expect(short).toHaveText('$150.00');
    await expect.poll(() => snoozes(page)).toEqual([`${next}|l-vac`]);
    await page.getByTestId('wide-month-next').click();
    await expect(box).toBeChecked();
  });

  test('an overspent line\'s Remaining is tinted over, and snoozing it greys it', async ({ page }) => {
    await withStore(page, wideLedger({ overspend: true }));
    const row = page.getByTestId('wide-line').filter({ hasText: 'Vacation' });
    const left = row.getByTestId('wide-line-remaining');
    await expect(left).toHaveText('-$50.00');
    await expect(left).toHaveCSS('color', TINT.over);
    await row.getByTestId('wide-line-snooze').click();
    await expect(row.getByTestId('wide-line-snooze')).toBeChecked();
    await expect(left).toHaveCSS('color', TINT.snoozed);   // snoozed beats over
    await expect(left).toHaveText('-$50.00');
  });

  test('the Snooze box answers Space and Enter, and neither opens the line', async ({ page }) => {
    await withStore(page, wideLedger());
    const box = page.getByTestId('wide-line').filter({ hasText: 'Vacation' }).getByTestId('wide-line-snooze');
    // Keep each keydown as dispatched (window, capture: first to see it, and
    // the box's stopPropagation cannot hide it); its defaultPrevented is read
    // after the press. The layout scrolls inside the Budget's ScrollView, so
    // window.scrollY could never show Space's default action.
    await page.evaluate(() => {
      const w = window as unknown as { keys: KeyboardEvent[] };
      w.keys = [];
      window.addEventListener('keydown', (e) => { w.keys.push(e); }, true);
    });
    await box.focus();
    await page.keyboard.press('Space');
    await expect(box).toBeChecked();
    await expect(page.getByTestId('wide-short')).toHaveText('$0.00');
    await page.keyboard.press('Enter');
    await expect(box).not.toBeChecked();
    await expect(page.getByTestId('wide-short')).toHaveText('$150.00');
    await expect(page.getByTestId('line-detail')).toHaveCount(0);
    // Neither key's default action ran: Space would scroll, Enter would press the row.
    expect(await page.evaluate(() =>
      (window as unknown as { keys: KeyboardEvent[] }).keys.map((e) => `${e.key}:${e.defaultPrevented}`),
    )).toEqual([' :true', 'Enter:true']);
    await expect.poll(() => snoozes(page)).toEqual([]);
  });

  test('the line pane has no snooze control, and saving it keeps a tick made in the table', async ({ page }) => {
    await withStore(page, wideLedger());
    const row = page.getByTestId('wide-line').filter({ hasText: 'Vacation' });
    await row.click();
    await expect(page.getByTestId('line-detail')).toBeVisible();
    await expect(page.getByTestId('line-snooze-switch')).toHaveCount(0);   // one control: the table's box
    await expect(page.getByTestId('line-detail')).not.toContainText('Snooze');
    await row.getByTestId('wide-line-snooze').click();
    await expect(row.getByTestId('wide-line-snooze')).toBeChecked();
    await expect(page.getByTestId('line-detail')).toBeVisible();
    await page.getByTestId('line-name-input').fill('Trip');
    await page.getByTestId('line-save').click();
    await expect(page.getByTestId('line-detail')).toBeHidden();
    await expect(page.getByTestId('wide-line').filter({ hasText: 'Trip' }).getByTestId('wide-line-snooze')).toBeChecked();
    await expect.poll(() => snoozes(page)).toEqual([`${thisMonthSet()}|l-vac`]);
  });

  test('a budget line opens its pane', async ({ page }) => {
    const ledger = JSON.parse(wideLedger());
    const txn = ledger.txns.find((row: { name: string }) => row.name === 'Groceries');
    txn.date = `${thisMonthSet().slice(2)}-01`;
    await withStore(page, JSON.stringify(ledger));
    await page.getByTestId('wide-line').filter({ hasText: 'Groceries' }).click();
    await expect(page.getByTestId('line-detail')).toBeVisible();
    await expect(page.getByTestId('line-name-input')).toHaveValue('Groceries');
    await expect(page.getByTestId('line-spending')).toContainText('Groceries');
    await page.getByTestId('line-cancel').click();
    await expect(page.getByTestId('line-detail')).toBeHidden();
  });

  test('budget multi-selection assigns only checked lines and stays independent of the detail pane and Snooze', async ({ page }) => {
    await withStore(page, wideLedger());
    const count = page.getByTestId('wide-budget-picked-count');
    const groceries = page.getByTestId('wide-line-pick-l-groc');
    const dining = page.getByTestId('wide-line-pick-l-dine');
    const add = page.getByTestId('wide-budget-assign-add-needs');
    await expect(count).toHaveText('0 selected');
    await expect(add).toBeDisabled();

    await groceries.click();
    await dining.press('Space');
    await expect(groceries).toBeChecked();
    await expect(dining).toBeChecked();
    await expect(count).toHaveText('2 selected');
    await expect(page.getByTestId('line-detail')).toHaveCount(0);

    await page.getByTestId('wide-line').getByText('Groceries', { exact: true }).click();
    const name = page.getByTestId('line-name-input');
    await expect(name).toHaveValue('Groceries');
    const snooze = page.getByTestId('wide-line').filter({ hasText: 'Vacation' }).getByTestId('wide-line-snooze');
    await snooze.click();
    await expect(snooze).toBeChecked();
    await expect(page.getByTestId('wide-line-pick-l-vac')).not.toBeChecked();
    await expect(count).toHaveText('2 selected');

    await add.click();
    await expect(page.getByTestId('line-alloc')).toHaveValue('$1,200.00');
    await name.fill('Weekly groceries');
    await page.getByTestId('line-save').click();
    await expect(page.getByTestId('line-detail')).toBeHidden();
    await expect.poll(async () => {
      const ledger = await stored(page) as { lines: { id: string; name: string }[] };
      return ledger.lines.find((line) => line.id === 'l-groc')?.name;
    }).toBe('Weekly groceries');
    await expect.poll(() => assignedIn(page, 'l-groc')).toBe(120000);
    await expect.poll(() => assignedIn(page, 'l-dine')).toBe(23000);
    expect(await assignedIn(page, 'l-elec')).toBe(12000);
    expect(await assignedIn(page, 'l-vac')).toBe(0);
    await expect(count).toHaveText('2 selected');
    await dining.press('Enter');
    await expect(dining).not.toBeChecked();
    await expect(count).toHaveText('1 selected');
  });

  test('budget All and Clear follow the shown category and changing months clears the selection', async ({ page }) => {
    await withStore(page, wideLedger());
    const count = page.getByTestId('wide-budget-picked-count');
    const all = page.getByTestId('wide-budget-picked-all');
    const clear = page.getByTestId('wide-budget-picked-clear');

    await all.click();
    await expect(count).toHaveText('7 selected');
    await clear.click();
    await expect(count).toHaveText('0 selected');
    await expect(page.getByTestId('wide-line-pick-l-groc')).not.toBeChecked();

    await page.getByTestId('wide-line-pick-l-rent').click();
    await page.getByTestId('section-pick').click();
    await page.getByTestId('section-c-food').click();
    await expect(count).toHaveText('0 selected');
    await all.click();
    await expect(count).toHaveText('2 selected');
    await expect(page.getByTestId('wide-line-pick-l-groc')).toBeChecked();
    await expect(page.getByTestId('wide-line-pick-l-dine')).toBeChecked();

    await page.getByTestId('wide-month-next').click();
    await expect(count).toHaveText('0 selected');
    await expect(page.getByTestId('wide-line-pick-l-dine')).not.toBeChecked();

    await page.getByTestId('wide-line-pick-l-dine').click();
    await page.getByTestId('wide-budget-assign-add-needs').click();
    const nextMonthBudgets = async () => {
      const ledger = await stored(page) as { budgets: { set: string; line: string; amount: number }[] };
      return ledger.budgets.filter((b) => b.set === monthSetAfter(1)).map(({ line, amount }) => ({ line, amount }));
    };
    await expect.poll(nextMonthBudgets).toEqual([{ line: 'l-dine', amount: 8000 }]);
    expect(await assignedIn(page, 'l-dine')).toBe(15000);
  });

  test('balancing spending covers all categories in the month and can be undone', async ({ page }) => {
    await withStore(page, wideLedger());
    const oldBudget = await assignedIn(page, 'l-elec');
    const available = page.getByTestId('wide-available');
    const cash = (await page.getByTestId('wide-held').textContent())!;
    await page.getByTestId('section-pick').click();
    await page.getByTestId('section-c-food').click();
    const balance = page.getByTestId('wide-balance-spending');
    await balance.click();
    await expect(available).toHaveText(cash);
    await expect(balance).toBeDisabled();
    await expect.poll(() => assignedIn(page, 'l-elec')).not.toBe(oldBudget);

    await page.getByTestId('undo-button').click();
    await expect(balance).toBeEnabled();
    await expect.poll(() => assignedIn(page, 'l-elec')).toBe(oldBudget);
  });
});

test.describe('1000x800: the pane opens over the main pane', () => {
  test.use({ viewport: { width: 1000, height: 800 } });
  test('backdrop and Esc close it', async ({ page }) => {
    await withStore(page, wideLedger());
    await page.getByTestId('wide-account-all').click();
    await page.getByTestId('wide-row-name').first().click();
    await expect(page.getByTestId('txn-detail')).toBeVisible();
    await page.getByTestId('wide-detail-backdrop').click({ position: { x: 20, y: 300 } });
    await expect(page.getByTestId('txn-detail')).toBeHidden();
    await page.getByTestId('wide-row-name').first().click();
    await expect(page.getByTestId('txn-detail')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('txn-detail')).toBeHidden();
    await noOverflow(page);
  });
});

test.describe('read-only (the phone\'s copy through CloudKit)', () => {
  test.use(REAL_HOST);
  test.describe('wide', () => {
    test.use({ viewport: { width: 1280, height: 820 } });
    test('a sidebar badge and a text detail pane with no add or edit controls', async ({ page }) => {
      await asCopy(page, wideLedger());
      await page.goto('./');
      const badge = page.getByTestId('wide-sidebar').getByTestId('readonly-badge');
      await expect(badge).toHaveText('Read-only');
      await expect(page.getByTestId('readonly-status')).toHaveCount(0);
      await badge.click();
      await expect(page.getByTestId('readonly-status-text')).toContainText('iPhone');
      await expect(page.getByTestId('readonly-reload')).toBeVisible();
      await page.getByTestId('readonly-close').click();
      // Read-only never seeds and never writes: only the copy's three accounts, no default
      // "Account", and nothing at all saved into the browser's ledger.
      await page.getByTestId('wide-account-all').click();
      await expect(page.locator('[data-testid^="wide-account-"]')).toHaveCount(4);
      const names = (await page.locator('[data-testid^="wide-account-"]').allInnerTexts()).map((t) => t.split('\n')[0]);
      expect(names).toEqual(['All accounts', 'Checking', 'Savings', 'Credit card']);
      expect(await stored(page)).toBeNull();
      await expect(page.getByTestId('wide-add-line')).toHaveCount(0);
      await page.getByTestId('wide-account-all').click();
      await expect(page.getByTestId('wide-row').first()).toBeVisible();
      await expect(page.getByTestId('quick-entry')).toHaveCount(0);
      await expect(page.getByTestId('wide-new')).toHaveCount(0);
      await expect(page.getByTestId('wide-row-cleared')).toHaveCount(0);
      await expect(page.getByTestId('wide-more-import')).toHaveCount(0);
      await page.getByTestId('wide-row-name').first().click();
      await expect(page.getByTestId('txn-detail-readonly')).toBeVisible();
      await expect(page.getByTestId('save-button')).toHaveCount(0);
      await expect(page.getByTestId('delete-button')).toHaveCount(0);
      await expect(page.getByTestId('make-category-rule')).toHaveCount(0);
      await page.getByTestId('detail-close').click();
      await page.getByTestId('wide-nav-budget').click();
      await expect(page.getByTestId('wide-budget-picked-bar')).toHaveCount(0);
      await expect(page.getByTestId('wide-balance-spending')).toHaveCount(0);
      await expect(page.locator('[data-testid^="wide-line-pick-"]')).toHaveCount(0);
      await page.getByTestId('wide-line').first().click();
      await expect(page.getByTestId('line-detail-readonly')).toBeVisible();
      await expect(page.getByTestId('line-save')).toHaveCount(0);
    });

    test('the Snooze column shows the month\'s snoozes as plain ticks, disabled', async ({ page }) => {
      await asCopy(page, wideLedger({ snoozed: ['l-vac'] }));
      await page.goto('./');
      await page.getByTestId('wide-nav-budget').click();
      const boxes = page.getByTestId('wide-line-snooze');
      await expect(boxes).toHaveCount(7);                       // one per line, none on a group header
      for (const b of await boxes.all()) await expect(b).toBeDisabled();
      const vac = page.getByTestId('wide-line').filter({ hasText: 'Vacation' });
      await expect(vac.getByTestId('wide-line-snooze')).toBeChecked();
      await expect(vac.getByTestId('wide-line-snooze').locator('svg')).toHaveCount(1);
      await expect(vac.getByTestId('wide-line-remaining')).toHaveCSS('color', TINT.snoozed);
      const rent = page.getByTestId('wide-line').filter({ hasText: 'Rent' }).getByTestId('wide-line-snooze');
      await expect(rent).not.toBeChecked();
      await expect(rent).toHaveText('');
      // No box: the cell draws what the ledger's read-only Cleared column draws.
      const bordered = await vac.getByTestId('wide-line-snooze').evaluate((el) =>
        [el, ...el.querySelectorAll('*')].some((x) => getComputedStyle(x).borderTopWidth !== '0px'));
      expect(bordered).toBe(false);
      await expect(page.getByTestId('wide-short')).toHaveText('$0.00');
      await vac.getByTestId('wide-line-snooze').click({ force: true });
      await expect(vac.getByTestId('wide-line-snooze')).toBeChecked();
      expect(await stored(page)).toBeNull();
    });
  });

  test.describe('phone width', () => {
    test.use({ viewport: { width: 420, height: 860 } });
    test('badge next to the app name, no + and no pencil', async ({ page }) => {
      await asCopy(page, wideLedger());
      await page.goto('./');
      await expect(page.getByTestId('wide-frame')).toHaveCount(0);
      const bar = page.getByTestId('suite-topbar');
      await expect(bar).toContainText('AcctMind');
      await expect(bar.getByTestId('readonly-badge')).toBeVisible();
      await expect(page.getByTestId('add-button')).toHaveCount(0);
      await expect(page.getByTestId('budget-edit-toggle')).toHaveCount(0);
      await expect(page.getByTestId('undo-button')).toHaveCount(0);
      await page.getByTestId('tab-transactions').click();
      await expect(bar.getByTestId('readonly-badge')).toBeVisible();
      await expect(page.getByTestId('edit-toggle')).toHaveCount(0);
      await expect(page.getByTestId('account-add-a-chk')).toHaveCount(0);
      // No selection circles, no pick bar, and Cleared is a plain tick, not a checkbox.
      await expect(page.getByTestId('txn-row').first()).toBeVisible();
      await expect(page.locator('[data-testid^="txn-pick-"]')).toHaveCount(0);
      await expect(page.getByTestId('picked-bar')).toHaveCount(0);
      await expect(page.getByText(/\d+ selected/)).toHaveCount(0);
      await expect(page.getByRole('checkbox')).toHaveCount(0);
      await expect(page.getByText('Account', { exact: true })).toHaveCount(0);
      await page.getByTestId('tab-budget').click();
      await expect(page.getByTestId('budget-title')).toBeVisible();
      await expect(page.locator('[data-testid^="line-pick-"]')).toHaveCount(0);
      await expect(page.getByText(/\d+ selected/)).toHaveCount(0);
      await expect(page.getByRole('checkbox')).toHaveCount(0);
    });
  });
});

test.describe('read-only states on a real host', () => {
  test.use({ ...REAL_HOST, viewport: { width: 1280, height: 820 } });

  test('old browser data neither shows nor gets written', async ({ page }) => {
    const old = oldLedger();
    await oldBrowserData(page, old);
    await asCopy(page, wideLedger());
    await page.goto('./');
    await page.getByTestId('wide-account-all').click();
    await expect(page.getByTestId('wide-row').first()).toBeVisible();
    await expect(page.getByText('Old browser coffee')).toHaveCount(0);
    await expect(page.getByText('Old browser account')).toHaveCount(0);
    await expect(page.getByTestId('wide-foot')).toContainText('36 transactions');
    // The editable ledger key is exactly what the old session left.
    expect(await page.evaluate(() => localStorage.getItem('acctmind.store.v1'))).toBe(old);
  });

  test('offline with a cached copy: the badge opens its age and reload action', async ({ page }) => {
    const written = Date.now() - 2 * 86_400_000;
    await page.addInitScript(([k, v]) => localStorage.setItem(k as string, v as string),
      ['acctmind.copycache.v1', JSON.stringify({ text: wideLedger(), writtenAt: written, cachedAt: written })] as const);
    await offline(page);
    await page.goto('./');
    await page.getByTestId('readonly-badge').click();
    await expect(page.getByTestId('readonly-status-text')).toContainText("Couldn't reach iCloud; showing the copy from");
    await expect(page.getByTestId('readonly-reload')).toBeVisible();
    await page.getByTestId('readonly-close').click();
    await page.getByTestId('wide-account-all').click();
    await expect(page.getByTestId('wide-row').first()).toBeVisible();
    await expect(page.getByTestId('quick-entry')).toHaveCount(0);
    await expect(page.getByTestId('wide-new')).toHaveCount(0);
    expect(await stored(page)).toBeNull();
    // Phone width: the same status details and no + button.
    await page.setViewportSize({ width: 420, height: 860 });
    await page.getByTestId('readonly-badge').click();
    await expect(page.getByTestId('readonly-status-text')).toContainText("Couldn't reach iCloud");
    await expect(page.getByTestId('add-button')).toHaveCount(0);
  });

  test('offline with nothing cached: an empty read-only state that says so', async ({ page }) => {
    await oldBrowserData(page, oldLedger());
    await offline(page);
    await page.goto('./');
    await page.getByTestId('readonly-badge').click();
    await expect(page.getByTestId('readonly-status-text')).toContainText('no saved copy');
    await page.getByTestId('readonly-close').click();
    await page.getByTestId('wide-account-all').click();
    await expect(page.getByTestId('wide-empty')).toBeVisible();
    await expect(page.getByText('Old browser coffee')).toHaveCount(0);
    await expect(page.getByTestId('quick-entry')).toHaveCount(0);
    await page.setViewportSize({ width: 420, height: 860 });
    await expect(page.getByTestId('add-button')).toHaveCount(0);
  });

  test('an unparseable copy is an error, not an empty ledger "being read"', async ({ page }) => {
    await asCopy(page, '', { record: 'this is not a ledger' });
    await page.goto('./');
    await page.getByTestId('readonly-badge').click();
    const text = page.getByTestId('readonly-status-text');
    await expect(text).toContainText("Your iPhone's copy couldn't be read (");
    await expect(text).not.toContainText("Reading your iPhone's copy");
    await expect(page.getByTestId('wide-sync')).toContainText('could not be read');
    await expect(page.getByTestId('readonly-reload')).toBeVisible();
    await page.getByTestId('readonly-close').click();
    await page.setViewportSize({ width: 420, height: 860 });
    await page.getByTestId('readonly-badge').click();
    await expect(text).toContainText("couldn't be read");
    await expect(page.getByTestId('add-button')).toHaveCount(0);
  });

  test('Sign in starts Apple sign-in directly, without opening the menu', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    await asCopy(page, wideLedger(), { signedIn: false });
    await page.goto('./');
    await page.getByTestId('readonly-badge').click();
    await page.getByTestId('readonly-signin').click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __signInClicks?: number }).__signInClicks ?? 0)).toBe(1);
    await expect(page.getByTestId('menu-whole')).toHaveCount(0);
  });

  test('the wide menu does not repeat the sidebar, and offers an Apple ID row', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    await asCopy(page, wideLedger(), { signedIn: false });
    await page.goto('./');
    await page.getByTestId('app-menu-button').click();
    await expect(page.getByTestId('menu-ck-sign-in')).toBeVisible();
    await expect(page.getByTestId('menu-export')).toHaveCount(0);
  });

  test('the read-only Budget table fills its pane and aligns the amount columns', async ({ page }) => {
    await asCopy(page, wideLedger());
    await page.goto('./');
    for (const width of [2000, 1000]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(page.getByTestId('wide-line').first()).toBeVisible();
      const t = await page.getByTestId('wide-table').boundingBox();
      const box = await page.getByTestId('wide-line-snooze').first().boundingBox();
      await sameEdges(page, 'wide-main', 'wide-table');
      expect(box!.x + box!.width).toBeLessThanOrEqual(t!.x + t!.width);
      // The header sits over its column: Snooze centred on the boxes, Remaining flush with the amounts.
      const th = (await page.getByTestId('wide-th-snooze').boundingBox())!;
      expect(Math.abs((th.x + th.width / 2) - (box!.x + box!.width / 2))).toBeLessThanOrEqual(1);
      const rh = (await page.getByTestId('wide-th-remaining').boundingBox())!;
      const rc = (await page.getByTestId('wide-line-remaining').first().boundingBox())!;
      expect(Math.abs((rh.x + rh.width) - (rc.x + rc.width))).toBeLessThanOrEqual(1);
      await sameEdges(page, 'wide-head', 'wide-table');
      await sameEdges(page, 'wide-totals', 'wide-table');
    }
  });

  test('the read-only Transactions table fills the pane with its controls and footer', async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 800 });
    await asCopy(page, wideLedger());
    await page.goto('./');
    await page.getByTestId('wide-nav-transactions').click();
    await expect(page.getByTestId('wide-row').first()).toBeVisible();
    await sameEdges(page, 'wide-main', 'wide-table');
    await sameEdges(page, 'wide-head', 'wide-table');
    await sameEdges(page, 'wide-foot-in', 'wide-table');
    await sameEdges(page, 'wide-foot', 'wide-main');
  });

  test('the cog stays closed once it is closed, across tab switches', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 860 });
    await asCopy(page, wideLedger(), { signedIn: false });
    await page.goto('./');
    await page.getByTestId('app-menu-button').click();
    await expect(page.getByTestId('menu-whole')).toBeVisible();
    await page.getByTestId('app-menu-backdrop').click({ position: { x: 5, y: 5 } });
    await expect(page.getByTestId('menu-whole')).toBeHidden();
    await page.getByTestId('tab-transactions').click();
    await expect(page.getByTestId('txn-scroll')).toBeVisible();
    await expect(page.getByTestId('menu-whole')).toBeHidden();
    await page.getByTestId('tab-budget').click();
    await expect(page.getByTestId('budget-title')).toBeVisible();
    await expect(page.getByTestId('menu-whole')).toBeHidden();
  });
});

test.describe('420 wide, editable: the phone layout is unchanged', () => {
  test.use({ viewport: { width: 420, height: 860 } });
  test('tab bar, + button and top bar, no wide frame', async ({ page }) => {
    await withStore(page, wideLedger());
    await expect(page.getByTestId('wide-frame')).toHaveCount(0);
    await expect(page.getByTestId('tab-budget')).toBeVisible();
    await expect(page.getByTestId('tab-transactions')).toBeVisible();
    await expect(page.getByTestId('add-button')).toBeVisible();
    await expect(page.getByTestId('readonly-badge')).toHaveCount(0);
    await expect(page.getByTestId('edit-toggle')).toBeVisible();
    await page.getByTestId('tab-budget').click();
    await expect(page.getByTestId('budget-edit-toggle')).toBeVisible();
    await page.getByTestId('add-button').click();
    await expect(page.getByTestId('save-button')).toBeVisible();
    await expect(page.getByTestId('name-input')).toBeVisible();
  });
});
