import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { login, today } from './helpers';
import { seed, setTheme, useTheme, walkBar, walkPhone, type Check } from './walk';

/**
 * Phone text (the owner, 2026-12-23): on every phone screen at 320, 390 and 430 wide, in the dark and the light theme,
 * nothing is under 13px, cut, off the page or on top of other text; the wide layout keeps the sizes it had.
 * PHONE_SHOTS names a folder for a picture of every stop.
 */
const SHOTS = process.env.PHONE_SHOTS || '';

/** What is wrong with the text on screen now. A name too long for its place may end in an ellipsis. */
function look(long: string[]) {
  const bad: string[] = [];
  const boxes: { el: Element; text: string; layer: Element; l: number; r: number; t: number; b: number }[] = [];
  const name = (el: Element) => el.closest('[data-testid]')?.getAttribute('data-testid') ?? el.tagName.toLowerCase();
  if (document.documentElement.scrollWidth > innerWidth) bad.push(`the page is ${document.documentElement.scrollWidth} wide in ${innerWidth}`);
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes: [Element, string, Node | null][] = [];
  for (let node = walk.nextNode(); node; node = walk.nextNode()) nodes.push([node.parentElement!, node.textContent!.trim(), node]);
  for (const input of document.querySelectorAll('input:not([type=checkbox], [type=radio], [type=hidden]), textarea')) if (input.clientWidth > 2) nodes.push([input, (input as HTMLInputElement).value || (input as HTMLInputElement).placeholder, null]);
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
      boxes.push({ el, text, layer: el.closest('[aria-modal="true"], [data-testid="suite-topbar"], [role="region"]') ?? document.body, l: left, r: right, t: top + r.height * 0.2, b: bottom - r.height * 0.2 });
    }
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.layer !== b.layer || a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
    if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1) bad.push(`${name(a.el)} "${a.text.slice(0, 24)}" overlaps ${name(b.el)} "${b.text.slice(0, 24)}"`);
  }
  return bad;
}

for (const width of [320, 390, 430]) {
  test(`phone text at ${width} wide: nothing under 13, cut or overlapping`, async ({ page, baseURL }) => {
    test.setTimeout(600_000);
    await page.setViewportSize({ width, height: 812 });
    await seed(baseURL!, today());
    await login(page);
    const failures = new Set<string>();
    let shot = 0, theme = 'midnight';
    const check: Check = async (label) => {
      await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'), null, { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(250);
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `${width}-${theme}-${String(++shot).padStart(2, '0')}-${label.replace(/[^\w.-]+/g, '_')}.png`) });
      // A CalMind card or a schedule block of a quarter or half hour holds what it can of its words, and ends in an ellipsis.
      for (const why of await page.evaluate(look, ['Call the school about the trip'])) failures.add(`${theme} ${label}: ${why}`);
    };
    let broke = '';
    try {
      for (theme of ['midnight', 'sage']) {
        if (theme === 'sage') await useTheme(page, 'sage');
        await walkPhone(page, check);
        await walkBar(page, true, check);
      }
    } catch (e) { broke = String(e); }
    await setTheme(baseURL!, 'midnight');
    expect.soft(broke, 'the walk reached every stop').toBe('');
    expect([...failures].join('\n'), 'phone text').toBe('');
  });
}

test('the wide layout keeps its sizes at 1280', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await seed(baseURL!, today());
  await login(page);
  const size = (css: string) => page.locator(css).first().evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  const shot = async (name: string) => {
    await page.waitForTimeout(500);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `1280-${name}.png`) });
  };
  await page.getByRole('button', { name: 'Day', exact: true }).click();
  await expect(page.locator('.day-panel')).toBeVisible();
  await shot('day');
  expect(await size('.day-hours span'), 'an hour label').toBe(11);
  expect(await size('.day-label'), 'a section heading').toBe(12);
  expect(await size('.day-num'), "a priority's number").toBe(12);
  for (const view of ['Week', 'Month']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await expect(page.locator(`.wm-panel[data-panel="${view.toLowerCase()}"]`)).toBeVisible();
    await shot(view.toLowerCase());
  }
  await page.getByRole('button', { name: 'Day', exact: true }).click();
});
