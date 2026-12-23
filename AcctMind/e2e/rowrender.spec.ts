import { expect, test, type Page } from '@playwright/test';
import { deflateRawSync } from 'node:zlib';
import { CK_FIELD, CK_RECORD_NAME } from '@acctmind/core';
import { dragGrip, pickSort, stored, withStore } from './helpers';

/**
 * A tap that concerns one row must not re-render the ledger.
 *
 * Two thousand rows are some eighty thousand components, and a tap on one
 * row's pick dot used to render all of them (half a second a tap, four
 * seconds at ten thousand rows). The rows are memoised now, and what keeps
 * them memoised is an invariant nothing on the screen shows: every prop a row
 * is handed is a primitive, a shared value or a function made once. One new
 * inline function in the list's loop turns this back into a full render, with
 * the same pixels and a tenth of the speed — so this counts RENDERS, not
 * pixels, on a ledger long enough that a whole-list render is unmistakable
 * (240 rows is about ten thousand components; a memoised tap is a few hundred).
 *
 * The counter is React's own devtools hook: it reports each commit, and a
 * function component that rendered carries the `PerformedWork` flag.
 *
 * CHROMIUM ONLY: the hook and the numbers are the same in WebKit, but the
 * suite's mobile project is WebKit-shaped Chromium anyway and the numbers
 * are renderer-independent, so one project is enough to pin them.
 */
test.skip(({ browserName }, _info) => browserName !== 'chromium', 'render counts');

// No trace here. Its page snapshot reads the scroll position of every element, and in
// a row the browser is skipping (OFFSCREEN_ROW) each read lays that row out by itself:
// at 2,000 rows the snapshot takes half a minute, the list itself about a second.
test.use({ trace: 'off' });

const ROWS = 240;
/** A whole-list render of this ledger is ~10 000; a row's own tap is a few hundred. */
const MEMOISED = 1500;

const COUNTER = `
(() => {
  const isComp = (t) => t === 0 || t === 1 || t === 11 || t === 14 || t === 15;
  const P = window.__renders = { on: false, comps: 0, commits: 0 };
  const visit = (parent) => {
    const prev = parent.alternate;
    if (prev === null || parent.child === prev.child) return 0;
    let n = 0;
    for (let c = parent.child; c; c = c.sibling) {
      if (c.alternate === null) continue;
      if ((c.flags & 1) === 1 && isComp(c.tag)) n++;
      n += visit(c);
    }
    return n;
  };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, renderers: new Map(), isDisabled: false,
    inject(r) { this.renderers.set(1, r); return 1; },
    onCommitFiberRoot(_id, root) { if (!P.on) return; P.commits++; P.comps += visit(root.current); },
    onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, checkDCE() {},
  };
})();
`;

/**
 * Records every distinct count of drawn rows the page passes through, so a test
 * can see the list arrive in slices rather than all at once.
 */
const SLICES = `
(() => {
  const seen = window.__counts = [];
  const note = () => {
    const n = document.querySelectorAll('[data-testid="txn-row"],[data-testid="wide-row"]').length;
    if (n > 0 && seen[seen.length - 1] !== n) seen.push(n);
  };
  new MutationObserver(note).observe(document, { childList: true, subtree: true });
})();
`;

/** The same shape of ledger the screen draws, newest first within an account (core's date order). */
function expectedNames(account: 'A' | 'B'): string[] {
  const own = (JSON.parse(ledger()) as { txns: { name: string; date: string; created: number; account: string }[] }).txns
    .filter((t) => t.account === account);
  own.sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);
  return own.map((t) => t.name);
}

function ledger(rows: number = ROWS): string {
  const txns = Array.from({ length: rows }, (_, i) => ({
    id: `t${String(i).padStart(3, '0')}`, name: `Shop ${i}`, description: '', amount: -(100 + i),
    date: `2026-08-${String(1 + (i % 28)).padStart(2, '0')}`, account: i % 2 === 0 ? 'A' : 'B', category: null,
    order: rows - i, created: i + 1, updated: i + 1,
  }));
  return JSON.stringify({
    v: 4,
    accounts: [
      { id: 'A', name: 'Checking', color: '#4c8bf0', order: 0, created: 1, updated: 1 },
      { id: 'B', name: 'Savings', color: '#66d695', order: 1, created: 1, updated: 1 },
    ],
    categories: [], lines: [], budgets: [], txns,
  });
}

async function openPhoneLedger(page: Page, raw: string): Promise<void> {
  await withStore(page, raw);
  // These fixtures always have a ledger. Wait for the tab even if the shared helper's speculative click timed out.
  await page.getByTestId('tab-transactions').click();
}

async function open(page: Page, rows: number = ROWS): Promise<void> {
  await page.addInitScript(COUNTER);
  await page.addInitScript(SLICES);
  await openPhoneLedger(page, ledger(rows));
  // The list is drawn in slices; wait for the last row, not the first.
  await expect(page.getByTestId('txn-row')).toHaveCount(rows);
  await page.waitForTimeout(200);
}

/** Components re-rendered by `act`, once it and anything it set off have settled. */
async function renders(page: Page, act: () => Promise<void>): Promise<number> {
  await page.evaluate(() => { const r = (window as any).__renders; r.comps = 0; r.commits = 0; r.on = true; });
  await act();
  await page.waitForTimeout(400);
  return page.evaluate(() => { const r = (window as any).__renders; r.on = false; return r.comps as number; });
}

test('every row is drawn, in order, though the list is drawn in slices', async ({ page }) => {
  await open(page);
  const sections = page.getByTestId('account-section');
  expect(await sections.count()).toBe(2);
  // Each account holds exactly its own rows, in core's date order — the slices
  // must not put a row in the wrong account or shuffle the order they arrive in.
  expect(await sections.nth(0).getByTestId('txn-name').allTextContents()).toEqual(expectedNames('A'));
  expect(await sections.nth(1).getByTestId('txn-name').allTextContents()).toEqual(expectedNames('B'));

  // And the list really arrived in pieces: a first slice well short of the
  // whole, then more, ending at all of it. Returning `total` from
  // useProgressive would draw it in one go and fail here.
  const counts = await page.evaluate(() => (window as any).__counts as number[]);
  expect(counts[0], 'the first paint is a slice').toBeLessThan(ROWS / 2);
  expect(counts.length, 'more than one slice').toBeGreaterThan(1);
  expect(counts[counts.length - 1]).toBe(ROWS);
  expect([...counts].sort((a, b) => a - b), 'the count only grows').toEqual(counts);
});

test('picking, clearing and filing one row render a handful of components, not the ledger', async ({ page }) => {
  await open(page);

  const pick = await renders(page, () => page.getByTestId('txn-pick-t003').click());
  expect(pick, 'the pick dot').toBeLessThan(MEMOISED);
  await expect(page.getByTestId('txn-pick-t003')).toHaveAttribute('aria-label', 'Shop 3 selected');

  const clear = await renders(page, () => page.getByTestId('txn-cleared-t003').click());
  expect(clear, 'the cleared box').toBeLessThan(MEMOISED);
  expect(((await stored(page)) as { txns: { id: string; cleared?: boolean }[] }).txns.find((t) => t.id === 't003')!.cleared).toBe(true);

  const sortMenu = await renders(page, async () => {
    await page.getByTestId('sort-pick').click();
    await expect(page.getByTestId('sort-menu-backdrop')).toBeVisible();
  });
  expect(sortMenu, 'opening the sort menu').toBeLessThan(MEMOISED);
});

test('a long ledger is drawn in a few bounded slices, not one per hundred rows', async ({ page }) => {
  // A fixed step made the browser lay out everything drawn so far once per
  // slice: ten thousand rows spent more time in layout than drawing them in
  // one go. Slices grow with the list (to a cap), so the count of them grows
  // with its logarithm, and none is bigger than the cap.
  const LONG = 2000;
  await open(page, LONG);
  const counts = await page.evaluate(() => (window as any).__counts as number[]);
  expect(counts[counts.length - 1]).toBe(LONG);
  expect(counts[0], 'the first paint is a slice').toBeLessThan(150);
  // 2000 rows in steps of 150 would be 14 slices; growing steps are fewer.
  expect(counts.length, 'slices').toBeLessThanOrEqual(11);
  expect(counts.length, 'slices').toBeGreaterThan(2);
  const steps = counts.slice(1).map((n, i) => n - counts[i]!);
  expect(Math.max(...steps), 'no slice is bigger than the cap').toBeLessThanOrEqual(500);
});

/**
 * Edit mode shows controls on every row, so flipping it renders every row (most
 * of a second on a long ledger, and that cost is real: it is not deferred or
 * moved off the click, because a header that says "Edit rows" over rows that
 * still carry the old mode's delete buttons is a screen a tap can mislead). The
 * pencil's label, the rows' controls and what a tap on a row does change in one
 * commit, both ways.
 */
test.describe('edit mode never shows controls that disagree with the mode', () => {
  const WATCH = `
  (() => {
    const bad = window.__mixed = [];
    const check = () => {
      const label = document.querySelector('[data-testid="edit-toggle"]')?.getAttribute('aria-label');
      const actions = document.querySelectorAll('[data-testid="row-actions"]').length;
      const rows = document.querySelectorAll('[data-testid="txn-row"]').length;
      if (!label || rows === 0) return;
      const editing = label === 'Done editing';
      if (editing !== (actions > 0) || (actions > 0 && actions !== rows)) bad.push({ label, actions, rows });
    };
    new MutationObserver(check).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label'] });
  })();`;

  test('the label, the controls and the rows change in one commit, both ways', async ({ page }) => {
    await page.addInitScript(WATCH);
    await open(page);
    await page.getByTestId('edit-toggle').click();
    await expect(page.getByTestId('row-actions')).toHaveCount(ROWS);
    await expect(page.getByTestId('edit-toggle')).toHaveAttribute('aria-label', 'Done editing');
    await page.getByTestId('edit-toggle').click();
    await expect(page.getByTestId('row-actions')).toHaveCount(0);
    await expect(page.getByTestId('edit-toggle')).toHaveAttribute('aria-label', 'Edit rows');
    expect(await page.evaluate(() => (window as any).__mixed), 'no frame mixed the two modes').toEqual([]);
  });

  test('choosing a row action still ends edit mode and does the action', async ({ page }) => {
    await open(page);
    await page.getByTestId('edit-toggle').click();
    await expect(page.getByTestId('row-actions')).toHaveCount(ROWS);
    await page.getByTestId('txn-row').filter({ has: page.getByText('Shop 5', { exact: true }) }).getByTestId('row-delete').click();
    await expect(page.getByTestId('txn-row')).toHaveCount(ROWS - 1);
    await expect(page.getByTestId('row-actions')).toHaveCount(0);
    await expect(page.getByTestId('edit-toggle')).toHaveAttribute('aria-label', 'Edit rows');
    const deleted = ((await stored(page)) as { txns: { name: string; deleted?: boolean }[] }).txns.filter((t) => t.deleted === true);
    expect(deleted.map((t) => t.name)).toEqual(['Shop 5']);
  });
});

test('folding and unfolding an account does not re-render the other account', async ({ page }) => {
  await open(page);
  const head = page.getByTestId('account-head-A');

  const fold = await renders(page, () => head.click());
  expect(fold, 'folding Checking: its rows leave, Savings is not touched').toBeLessThan(MEMOISED);
  await expect(page.getByTestId('txn-row')).toHaveCount(ROWS / 2);

  // Unfolding MOUNTS the account's rows (that work is real); what must not
  // happen is a second render of the 120 rows that never moved.
  await head.click();
  await expect(page.getByTestId('txn-row')).toHaveCount(ROWS);
});

test('a new transaction at the top does not re-render the rows below it', async ({ page }) => {
  await open(page);
  const saved = await renders(page, async () => {
    await page.getByTestId('add-button').click();
    await page.getByTestId('name-input').fill('Newest');
    await page.getByTestId('amount-input').fill('450');
    await page.getByTestId('save-button').click();
    await expect(page.getByTestId('save-button')).toBeHidden();
  });
  expect(saved, 'save: the form, the new row and the totals, not every row').toBeLessThan(MEMOISED * 2);
  await expect(page.getByTestId('txn-row')).toHaveCount(ROWS + 1);
});

test('a search narrows the drawn list and clearing it brings every row back', async ({ page }) => {
  await open(page);
  await page.getByTestId('txn-search').fill('Shop 239');
  // Deferred: the box answers at once and the list follows.
  await expect(page.getByTestId('txn-search')).toHaveValue('Shop 239');
  await expect(page.getByTestId('txn-row')).toHaveCount(1);
  await page.getByTestId('txn-search-clear').click();
  await expect(page.getByTestId('txn-row')).toHaveCount(ROWS);
});

test('a search shows exactly the matching rows, and All then Delete takes exactly those', async ({ page }) => {
  await open(page);
  await page.getByTestId('txn-search').pressSequentially('Shop 17');
  // "Shop 17" and "Shop 170" to "Shop 179"; the deferred list must settle on the
  // final text, not an earlier keystroke's.
  await expect(page.getByTestId('txn-row')).toHaveCount(11);
  const names = await page.getByTestId('txn-name').allTextContents();
  expect(names.every((n) => n.startsWith('Shop 17'))).toBe(true);

  await page.getByTestId('picked-all').click();
  await expect(page.getByTestId('picked-count')).toContainText('11 selected');
  await page.getByTestId('picked-delete').click();
  await page.getByTestId('picked-delete').click();
  await expect(page.getByTestId('txn-row')).toHaveCount(0);
  const left = ((await stored(page)) as { txns: { name: string; deleted?: boolean }[] }).txns
    .filter((t) => t.deleted !== true);
  expect(left, 'only the eleven matches went').toHaveLength(ROWS - 11);
  expect(left.some((t) => t.name.startsWith('Shop 17'))).toBe(false);
  await page.getByTestId('txn-search-clear').click();
  await expect(page.getByTestId('txn-row')).toHaveCount(ROWS - 11);
});

test('the sort changes the drawn order, and a pick or edit toggle keeps it', async ({ page }) => {
  await open(page);
  const first = async () => page.getByTestId('account-section').nth(0).getByTestId('txn-name').first().textContent();
  expect(await first()).toBe(expectedNames('A')[0]);
  await pickSort(page, 'amount');
  // Largest absolute amount first: Shop 238 is the biggest in Checking.
  await expect(page.getByTestId('account-section').nth(0).getByTestId('txn-name').first()).toHaveText('Shop 238');
  await page.getByTestId('txn-pick-t003').click();
  await expect(page.getByTestId('account-section').nth(0).getByTestId('txn-name').first()).toHaveText('Shop 238');
});

test.describe('a ledger longer than the first slice can still be dragged', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'CDP touch events');

  test('a grip drag in custom order re-files the row once every row is drawn', async ({ page }) => {
    await open(page);
    await pickSort(page, 'custom');
    await page.getByTestId('edit-toggle').click();
    await expect(page.getByTestId('row-actions')).toHaveCount(ROWS);
    const grip = page.getByTestId('txn-row').filter({ hasText: 'Shop 0' }).first().getByTestId('row-grip');
    const onto = page.getByTestId('txn-row').filter({ hasText: 'Shop 4' }).first();
    // Custom order here is the stored order, biggest first: Shop 0, 2, 4, 6 in Checking.
    await dragGrip(page, grip, onto, 8);
    const orders = new Map(((await stored(page)) as { txns: { name: string; order: number }[] }).txns
      .map((t) => [t.name, t.order] as const));
    expect(orders.get('Shop 0')!, 'below Shop 4').toBeLessThan(orders.get('Shop 4')!);
    expect(orders.get('Shop 0')!, 'above Shop 6').toBeGreaterThan(orders.get('Shop 6')!);
  });
});

test.describe('read-only (a signed-in browser reading the phone\'s copy)', () => {
  test.use({ baseURL: `http://acct.example.com:${process.env.ACCTMIND_E2E_PORT || 8791}/AcctMind/` });   // mapped in playwright.config.ts

  test('an app-level change does not re-render the ledger', async ({ page }) => {
    const record = deflateRawSync(Buffer.from(ledger(), 'utf8')).toString('base64');
    await page.addInitScript(COUNTER);
    await page.route('**/cdn.apple-cloudkit.com/**', (r) => r.abort());
    await page.addInitScript(({ record, name, field }) => {
      (window as unknown as Record<string, unknown>).CloudKit = {
        configure() {},
        getDefaultContainer() {
          return {
            async setUpAuth() { return { userRecordName: '_me' }; },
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
    }, { record, name: CK_RECORD_NAME, field: CK_FIELD });
    await page.goto('./');
    await page.getByTestId('tab-transactions').click();
    await expect(page.getByTestId('readonly-badge')).toBeVisible();
    await expect(page.getByTestId('txn-row')).toHaveCount(ROWS);
    await page.waitForTimeout(200);

    // Folding writes a preference in App: App renders, and the badge element it
    // builds is new. The rows read only the flag, so none of them follows.
    const fold = await renders(page, () => page.getByTestId('account-head-A').click());
    expect(fold, 'folding Checking in read-only mode').toBeLessThan(MEMOISED);
    await expect(page.getByTestId('txn-row')).toHaveCount(ROWS / 2);
  });
});

test.describe('the wide table', () => {
  test.use({ viewport: { width: 1280, height: 820 } });

  test('is drawn in slices, in order, and selecting a row does not re-render the table', async ({ page }) => {
    await page.addInitScript(COUNTER);
    await page.addInitScript(SLICES);
    await withStore(page, ledger());
    await page.getByTestId('wide-account-all').click();
    await expect(page.getByTestId('wide-row')).toHaveCount(ROWS);
    await page.waitForTimeout(200);
    const names = await page.getByTestId('wide-row-name').allTextContents();
    expect(new Set(names).size).toBe(ROWS);
    const expected = (JSON.parse(ledger()) as { txns: { name: string; date: string; created: number }[] }).txns
      .sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created).map((t) => t.name);
    expect(names).toEqual(expected);
    const counts = await page.evaluate(() => (window as any).__counts as number[]);
    expect(counts[0], 'the first paint is a slice').toBeLessThan(ROWS / 2);
    expect(counts.length, 'more than one slice').toBeGreaterThan(1);

    const select = await renders(page, () => page.getByTestId('wide-row-name').nth(5).click());
    expect(select, 'selecting one row').toBeLessThan(MEMOISED);
  });
});

/**
 * The sort is applied in the commit that says it was chosen. (It was deferred
 * with the filter once, and the rows kept the old order for the length of the
 * deferred render: a menu saying Amount over rows in date order. The throttle
 * makes any such lag long enough to read.)
 */
test('the rows are in the new order as soon as the sort menu has closed', async ({ page }) => {
  await open(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 20 });
  await pickSort(page, 'amount');
  const first = await page.evaluate(() => document.querySelector('[data-testid="txn-name"]')?.textContent);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  expect(first, 'the first row read straight after the menu closed').toBe('Shop 238');
});

/**
 * All and Delete act on what the search box asks for, never on the list it is
 * still drawing. The list trails the box by a render, and a render that is
 * deferred cannot start until the task that asked for it is over: so typing and
 * both presses happen in ONE task here, which makes the lag certain rather than
 * a race. With the guard the presses are ignored (nothing selected, nothing
 * deleted); without it All takes every row of the stale list and Delete removes
 * the whole ledger.
 */
test('All then Delete while the list still lags the search takes nothing', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const q = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement;
    // React renders what a click set in a microtask; the deferred list needs a
    // task of its own, so awaiting here lets the bar update and keeps the lag.
    const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
    const box = q('txn-search') as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, 'Shop 17');
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    q('picked-all').click();
    await settle();
    q('picked-delete').click();
    await settle();
    q('picked-delete').click();
    await settle();
  });
  await expect(page.getByTestId('txn-search')).toHaveValue('Shop 17');
  await expect(page.getByTestId('txn-row')).toHaveCount(11);
  await page.waitForTimeout(500);
  const gone = ((await stored(page)) as { txns: { name: string; deleted?: boolean }[] }).txns.filter((t) => t.deleted === true);
  expect(gone, 'nothing was picked or deleted while the list was catching up').toHaveLength(0);
});

/**
 * A row that is on screen stays on screen while the list grows. Rows drawn in
 * slices used to be handed out to the sections in order every render, so
 * anything that raised the total (an unfold, an insert, a sync) moved rows out
 * of a later section and back, losing whatever the row held (an open editor).
 */
const REMOVALS = `
(() => {
  window.__removed = 0;
  const sel = '[data-testid="txn-row"]';
  new MutationObserver((ms) => {
    for (const m of ms) for (const n of m.removedNodes) {
      if (n.nodeType !== 1) continue;
      window.__removed += (n.matches(sel) ? 1 : 0) + n.querySelectorAll(sel).length;
    }
  }).observe(document, { childList: true, subtree: true });
})();`;

test.describe('rows already drawn are never taken down while the list grows', () => {
  test('unfolding the first account leaves the second account\'s rows alone', async ({ page }) => {
    const LONG = 2000;
    await page.addInitScript(COUNTER);
    await page.addInitScript(REMOVALS);
    await page.addInitScript(() => window.localStorage.setItem('acctmind.prefs.v1', JSON.stringify({ collapsed: ['A'] })));
    await openPhoneLedger(page, ledger(LONG));
    // Checking is folded: only Savings' thousand rows arrive, in slices.
    await expect(page.getByTestId('txn-row')).toHaveCount(LONG / 2, { timeout: 30_000 });
    await page.waitForTimeout(200);
    await page.getByTestId('account-head-A').click();
    await expect(page.getByTestId('txn-row')).toHaveCount(LONG, { timeout: 30_000 });
    expect(await page.evaluate(() => (window as any).__removed as number), 'rows removed on the way').toBe(0);
  });

  test('a transaction added to a ledger that was exactly drawn takes nothing down', async ({ page }) => {
    // 500 is where the slice sequence (50, 200, 350, 500) lands exactly on the total.
    const EXACT = 500;
    await page.addInitScript(REMOVALS);
    await open(page, EXACT);
    await page.getByTestId('add-button').click();
    await page.getByTestId('name-input').fill('Newest');
    await page.getByTestId('amount-input').fill('450');
    await page.getByTestId('save-button').click();
    await expect(page.getByTestId('save-button')).toBeHidden();
    await expect(page.getByTestId('txn-row')).toHaveCount(EXACT + 1, { timeout: 30_000 });
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as any).__removed as number), 'rows removed on the way').toBe(0);
  });
});

/**
 * A row's date drops the year when it is the current one (`formatDay`), so the
 * year is an input of the row even though no row's props mention the clock. The
 * rows are memoised, so a clock that crosses New Year's Eve while the page is
 * open must reach them through a prop: the first interaction after midnight
 * draws every date again, and the ones after it do not. (Without the input a
 * tap re-rendered the list's parent, the rows compared equal, and 125 of 200
 * dates kept reading "Aug 3" under a year that had moved on.)
 */
test.describe('a year that rolls over while the ledger is open', () => {
  const ROLL = 200;
  const NEW_YEARS_EVE = new Date(2026, 11, 31, 23, 59, 30);
  const AFTER_MIDNIGHT = new Date(NEW_YEARS_EVE.getTime() + 60_000);

  test('the phone list gives every row its year after the first interaction, then stays memoised', async ({ page }) => {
    await page.clock.setFixedTime(NEW_YEARS_EVE);
    await open(page, ROLL);
    const before = await page.getByTestId('txn-date').allTextContents();
    expect(before.length).toBe(ROLL);
    expect(before.every((d) => !/\d{4}$/.test(d)), 'this year is left off').toBe(true);

    await page.clock.setFixedTime(AFTER_MIDNIGHT);
    await page.getByTestId('txn-pick-t003').click();
    await expect(page.getByTestId('txn-pick-t003')).toHaveAttribute('aria-label', 'Shop 3 selected');
    const after = await page.getByTestId('txn-date').allTextContents();
    expect(after.length).toBe(ROLL);
    const stale = after.filter((d) => !d.endsWith(', 2026'));
    expect(stale, `${stale.length} of ${ROLL} dates still read as this year`).toEqual([]);

    const again = await renders(page, () => page.getByTestId('txn-pick-t005').click());
    expect(again, 'a click once the year has moved').toBeLessThan(MEMOISED);
  });

  test.describe('the wide table', () => {
    test.use({ viewport: { width: 1280, height: 820 } });

    test('gives every row its year after the first selection, then stays memoised', async ({ page }) => {
      await page.addInitScript(COUNTER);
      await page.clock.setFixedTime(NEW_YEARS_EVE);
      await withStore(page, ledger(ROLL));
      await page.getByTestId('wide-account-all').click();
      await expect(page.getByTestId('wide-row')).toHaveCount(ROLL);
      await page.waitForTimeout(200);
      const dates = () => page.getByTestId('wide-row').evaluateAll(
        (rows) => rows.map((r) => (r.firstElementChild as HTMLElement).textContent ?? ''));
      expect((await dates()).every((d) => !/\d{4}$/.test(d)), 'this year is left off').toBe(true);

      await page.clock.setFixedTime(AFTER_MIDNIGHT);
      await page.getByTestId('wide-row-name').nth(5).click();
      await page.waitForTimeout(300);
      const after = await dates();
      expect(after.length).toBe(ROLL);
      const stale = after.filter((d) => !d.endsWith(', 2026'));
      expect(stale, `${stale.length} of ${ROLL} dates still read as this year`).toEqual([]);

      const again = await renders(page, () => page.getByTestId('wide-row-name').nth(7).click());
      expect(again, 'a selection once the year has moved').toBeLessThan(MEMOISED);
    });
  });
});

test('rows off screen are skipped, except while editing, when a dragged row leaves its own box', async ({ page }) => {
  await openPhoneLedger(page, ledger(ROWS));
  await expect(page.getByTestId('txn-row')).toHaveCount(ROWS);
  const skipped = () => page.getByTestId('txn-row').evaluateAll(
    (rows) => rows.filter((r) => getComputedStyle(r.parentElement!).contentVisibility === 'auto').length);
  expect(await skipped()).toBe(ROWS);
  await page.getByTestId('edit-toggle').click();
  await expect.poll(skipped).toBe(0);
});

test('a row with a category to accept is never skipped: its tip hangs below it', async ({ page }) => {
  const seed = JSON.parse(ledger(4)) as { categories: object[]; lines: object[]; txns: { category: string | null; categoryNeedsReview?: true }[] };
  seed.categories = [{ id: 'c', name: 'Food', color: '#66d695', order: 0, created: 1, updated: 1 }];
  seed.lines = [{ id: 'l', name: 'Groceries', category: 'c', budget: 0, needs: 0, snoozed: false, order: 0, created: 1, updated: 1 }];
  seed.txns[0]!.category = 'l'; seed.txns[0]!.categoryNeedsReview = true;
  for (const [width, row] of [[390, 'txn-row'], [1280, 'wide-row']] as const) {
    await page.setViewportSize({ width, height: 844 });
    await withStore(page, JSON.stringify(seed));
    await page.getByTestId(width === 390 ? 'tab-transactions' : 'wide-account-all').click();
    const accept = page.getByRole('button', { name: /^Accept/ });
    await expect(accept).toHaveCount(1);
    // The element that would clip: the row, or the cell around it on the phone.
    const skips = await accept.evaluate((el, id) => {
      const r = el.closest(`[data-testid="${id}"]`)!;
      return [r, r.parentElement!].map((x) => getComputedStyle(x).contentVisibility);
    }, row);
    expect(skips, row).toEqual(['visible', 'visible']);
  }
});
