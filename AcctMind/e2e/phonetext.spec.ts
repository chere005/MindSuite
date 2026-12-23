import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { withStore } from './helpers';
import { walkPhone, type Stop } from './walk';
import { wideLedger } from './wide-data';

/**
 * Phone text (the owner, 2026-12-23): on every phone screen at 320, 390 and 430 wide nothing is under 13px, cut, off the
 * page or on top of other text, with long names and large amounts too; the wide layout keeps the sizes it had.
 * PHONE_SHOTS names a folder for a picture of every stop.
 */
const SHOTS = process.env.PHONE_SHOTS || '';
const LONG = 'Riverside Community Credit Union';

/** The wide ledger with the largest amounts and longest names a screen has to take. */
function bigLedger(): string {
  const s = JSON.parse(wideLedger({ overspend: true }));
  s.accounts.find((a: { id: string }) => a.id === 'a-sav').name = `${LONG} savings`;
  s.categories.find((c: { id: string }) => c.id === 'c-save').name = 'Savings, holidays and everything put by for later';
  s.lines.find((l: { id: string }) => l.id === 'l-emerg').name = 'Emergency fund and the roof repairs after the storm';
  s.txns.find((t: { id: string }) => t.id === 't1').amount = 123456789;
  s.txns.find((t: { name: string }) => t.name === 'Grocery store').amount = -98765432;
  s.budgets.find((b: { line: string }) => b.line === 'l-rent').amount = 12345678;
  return JSON.stringify(s);
}

/** What is wrong with the text on screen now. A name too long for its place may end in an ellipsis. */
function look(long: string[]) {
  const bad: string[] = [];
  const boxes: { el: Element; text: string; layer: Element; l: number; r: number; t: number; b: number }[] = [];
  const name = (el: Element) => el.closest('[data-testid]')?.getAttribute('data-testid') ?? el.tagName.toLowerCase();
  if (document.documentElement.scrollWidth > innerWidth) bad.push(`the page is ${document.documentElement.scrollWidth} wide in ${innerWidth}`);
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes: [Element, string, Node | null][] = [];
  for (let node = walk.nextNode(); node; node = walk.nextNode()) nodes.push([node.parentElement!, node.textContent!.trim(), node]);
  for (const input of document.querySelectorAll('input, textarea')) nodes.push([input, (input as HTMLInputElement).value || (input as HTMLInputElement).placeholder, null]);
  const modals = [...document.querySelectorAll('[aria-modal="true"]')].filter((m) => m.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
  for (const [el, text, node] of nodes) {
    if (!text || el.closest('script, style, title') || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    // A window covers the app: only what is in the top one is judged.
    if (modals.length && !modals[modals.length - 1].contains(el)) continue;
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (size < 12.99) bad.push(`${name(el)} "${text.slice(0, 30)}" is ${size}px`);
    const mayCut = long.some((s) => text.includes(s));
    if (!node) {
      const input = el as HTMLInputElement;
      if (!mayCut && input.value && input.scrollWidth > input.clientWidth + 1) bad.push(`${name(el)} "${text.slice(0, 30)}" does not fit its field`);
      continue;
    }
    const range = document.createRange(); range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      if (r.width <= 1 || r.height <= 1) continue;
      let { left, right, top, bottom } = r;
      let cut: Element | null = null;
      for (let box: Element | null = el; box && box !== document.body; box = box.parentElement) {
        const s = getComputedStyle(box), own = box.getBoundingClientRect();
        const scrollsX = /auto|scroll/.test(s.overflowX), scrollsY = /auto|scroll/.test(s.overflowY);
        if (s.overflowX !== 'visible') { if (!scrollsX && (right > own.right + 1 || left < own.left - 1)) cut ??= box; left = Math.max(left, own.left); right = Math.min(right, own.right); }
        if (s.overflowY !== 'visible') { if (!scrollsY && (bottom - r.height * 0.15 > own.bottom + 1 || top + r.height * 0.15 < own.top - 1)) cut ??= box; top = Math.max(top, own.top); bottom = Math.min(bottom, own.bottom); }
        // What is scrolled out of a list is not cut.
        if ((scrollsX || scrollsY) && (right - left < 2 || bottom - top < 2)) { cut = null; break; }
        if (scrollsX || scrollsY) break;
      }
      if (cut && !mayCut) bad.push(`${name(el)} "${text.slice(0, 30)}" is cut by ${name(cut)}`);
      if (right - left < 2 || bottom - top < 2) continue;
      boxes.push({ el, text, layer: el.closest('[aria-modal="true"]') ?? document.body, l: left, r: right, t: top + r.height * 0.2, b: bottom - r.height * 0.2 });
    }
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.layer !== b.layer || a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
    if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1) bad.push(`${name(a.el)} "${a.text.slice(0, 24)}" overlaps ${name(b.el)} "${b.text.slice(0, 24)}"`);
  }
  return bad;
}

test.beforeEach(({}, info) => test.skip(info.project.name !== 'chromium', 'sets its own widths'));

for (const width of [320, 390, 430]) {
  test(`phone text at ${width} wide: nothing under 13, cut or overlapping`, async ({ page }) => {
    test.setTimeout(600_000);
    await page.setViewportSize({ width, height: 844 });
    await withStore(page, bigLedger());
    const failures = new Set<string>(), broke: string[] = [];
    let shot = 0;
    const stop: Stop = async (label, open) => {
      try {
        await page.goto('./');
        await expect(page.getByTestId('tab-budget')).toBeVisible({ timeout: 20_000 });
        if (open) await open();
        await page.waitForTimeout(350);
        if (SHOTS) await page.screenshot({ path: join(SHOTS, `${width}-${String(++shot).padStart(2, '0')}-${label.replace(/[^\w.-]+/g, '_')}.png`) });
        for (const why of await page.evaluate(look, [LONG, 'Savings, holidays', 'Emergency fund and', 'membership and safe'])) failures.add(`${label}: ${why}`);
      } catch (e) { broke.push(`${label}: ${String(e).split('\n')[0]}`); }
    };
    await walkPhone(page, stop);
    expect.soft(broke.join('\n'), 'the walk reached every stop').toBe('');
    expect([...failures].join('\n'), 'phone text').toBe('');
  });
}

// Both were seen on an iPhone (2026-12-23): the + of a long account's heading on a line of its own, and a budgeted amount cut beside = + −.
for (const width of [320, 390]) {
  test(`at ${width} wide a long account keeps its + at the right of its name, and the amount pad shows $123,456.78 whole`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await withStore(page, bigLedger());
    await page.getByTestId('tab-transactions').click();
    const head = (await page.getByTestId('account-head-a-sav').boundingBox())!;
    const add = (await page.getByTestId('account-add-a-sav').boundingBox())!;
    expect(Math.abs((add.y + add.height / 2) - (head.y + head.height / 2)), 'the + is on the name\'s line').toBeLessThan(2);
    expect(add.x, 'right of the name').toBeGreaterThanOrEqual(head.x + head.width - 1);
    expect(add.x + add.width, 'at the right end').toBeGreaterThan(width - 30);
    expect(add.width).toBeGreaterThanOrEqual(44);
    await page.getByTestId('tab-budget').click();
    await page.getByTestId('line-budgeted-tap-l-rent').click();
    await page.getByTestId('pad-amount-op-set').click();
    const whole = (id: string) => page.getByTestId(id).evaluate((el) => ({ text: (el as HTMLInputElement).value ?? el.textContent, over: el.scrollWidth - el.clientWidth }));
    await page.getByTestId('pad-amount').fill('123456.78');
    for (const id of ['pad-amount', 'pad-amount-result']) expect((await whole(id)).over, `${id} is whole`).toBeLessThanOrEqual(1);
    expect((await whole('pad-amount-result')).text).toBe('$123,456.78');
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `${width}-pad.png`) });
  });
}

test('in a short window the header scrolls away and the last row is reached', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 480 });
  await withStore(page, bigLedger());
  await page.getByTestId('tab-budget').click();
  const bar = (await page.getByTestId('budget-picked-bar').boundingBox())!;
  const last = page.locator('[data-testid^="line-budgeted-tap-"]:not([data-testid$="-none"])').last();
  await last.scrollIntoViewIfNeeded();
  const box = (await last.boundingBox())!;
  expect(box.y + box.height, 'above the selection bar').toBeLessThanOrEqual(bar.y + 1);
  await expect(page.getByTestId('budget-month')).not.toBeInViewport();
  await last.click();
  await expect(page.getByTestId('pad-amount')).toBeVisible();
});

/** The size of the first visible text of a test id, in the wide layout. */
const sizeOf = (page: Page, id: string) => page.getByTestId(id).first().evaluate((el) => {
  const text = el.matches('input') ? el : [el, ...el.querySelectorAll('*')].find((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))!;
  return parseFloat(getComputedStyle(text).fontSize);
});

test('the wide layout keeps its sizes at 1280', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await withStore(page, bigLedger());
  await expect(page.getByTestId('wide-sidebar')).toBeVisible();
  if (SHOTS) await page.screenshot({ path: join(SHOTS, '1280-budget.png') });
  expect(await sizeOf(page, 'wide-nav-transactions'), 'sidebar').toBe(14);
  await page.getByTestId('wide-nav-transactions').click();
  await expect(page.getByTestId('wide-row').first()).toBeVisible();
  if (SHOTS) await page.screenshot({ path: join(SHOTS, '1280-transactions.png') });
  expect(await sizeOf(page, 'wide-row-name'), 'a row').toBe(14);
  expect(await sizeOf(page, 'wide-search'), 'the search field').toBe(14);
  await page.getByTestId('wide-nav-reports').click();
  await page.waitForTimeout(350);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, '1280-reports.png') });
});
