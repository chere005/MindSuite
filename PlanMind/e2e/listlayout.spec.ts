/** The to-do lists' layout (2026-12-23): the circle's middle is the capitals' middle, it is the suite's one circle, and the words sit 17 past it. */
import { expect, test, type Page } from '@playwright/test';
import { periodStart } from '../packages/core/src/planner';
import { CIRCLE, apiLogin, isPhone, login, todo, today } from './helpers';
import { OWNER } from './people';

const TITLE = 'Layout check HIKE';

/** Measured on the drawn page: the capitals stand on the baseline, half a capital's height above it. */
const measure = (page: Page, row: string, mark: string, label: string) => page.locator(row, { has: page.getByRole('checkbox', { name: `Complete ${TITLE}`, exact: true }) }).filter({ visible: true }).first()
  .evaluate((el, [mark, label]) => {
    const c = el.querySelector(mark!)!.getBoundingClientRect();
    const host = el.querySelector(label!)!;
    const words = (host.querySelector('[dir]') ?? host) as HTMLElement;
    const probe = document.createElement('span');
    probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    words.prepend(probe);
    const base = probe.getBoundingClientRect().bottom;
    probe.remove();
    const style = getComputedStyle(words), ctx = document.createElement('canvas').getContext('2d')!;
    ctx.font = `${style.fontWeight} 1000px ${style.fontFamily}`;
    const cap = ctx.measureText('H').actualBoundingBoxAscent / 1000 * parseFloat(style.fontSize);
    return { size: c.width, off: c.top + c.height / 2 - (base - cap / 2), gap: words.getBoundingClientRect().left - (c.left + c.width / 2), font: style.fontSize };
  }, [mark, label]);

test("the sidebar has the text sizes of every MindSuite sidebar, and the phone's drawer its own", async ({ page }, info) => {
  const phone = isPhone(info.project.name);
  await login(page);
  if (phone) await page.locator('#menu').click();
  const side = page.locator('#sidebar');
  const row = side.locator('.date-row.selected');
  await expect(row).toBeVisible();
  for (const text of [row.locator('.date-number'), row.locator('.date-label'), side.locator('#month-label')]) await expect(text).toHaveCSS('font-size', phone ? '15px' : '17px');
  for (const text of [side.locator('#dates-heading'), side.getByText('Week', { exact: true }), side.getByText('Today', { exact: true }).first()]) {
    if (!phone) await expect(text).toHaveCSS('font-size', '14px');
  }
  if (phone) return;
  // No date is cut, in any view, at the narrowest window that has the sidebar beside the page.
  for (const view of ['Month', 'Week', 'Day']) {
    await side.getByRole('button', { name: view, exact: true }).click();
    expect(await side.locator('.date-label').evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent)), view).toEqual([]);
  }
});

test('a to-do circle is centred on its capitals in Day, Week and Month', async ({ page, baseURL }, info) => {
  const phone = isPhone(info.project.name);
  const api = await apiLogin(baseURL!, OWNER);
  const snap = await api.snapshot();
  for (const scope of ['day', 'week', 'month']) {
    const date = scope === 'day' ? today() : periodStart(today(), scope as 'week' | 'month');
    if (!snap.tasks.some((t: { title: string; scope: string }) => t.title === TITLE && t.scope === scope)) {
      const made = await api.post(todo({ scope, date, title: TITLE, owners: [OWNER] }));
      expect(made.status()).toBe(200);
    }
  }
  await api.dispose();
  await login(page);
  for (const view of ['Day', 'Week', 'Month']) {
    if (phone) {
      await page.locator('#menu').click();
      await page.getByRole('button', { name: view, exact: true }).click();
      await page.keyboard.press('Escape');
      await page.getByRole('tab', { name: 'To-do', exact: true }).click();
    } else await page.getByRole('button', { name: view, exact: true }).click();
    await page.getByRole('checkbox', { name: `Complete ${TITLE}`, exact: true }).filter({ visible: true }).first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    const got = view === 'Day' ? await measure(page, '.day-task', '.day-circle', '.day-task-title') : await measure(page, '.wm-todo', '.wm-check', '.wm-todo-title');
    expect(got.size, view).toBe(CIRCLE.size);
    expect(got.font, view).toBe(phone ? '16px' : '15px');
    expect(Math.abs(got.off), `${view}: circle middle against capitals middle`).toBeLessThanOrEqual(0.5);
    expect(got.gap, view).toBeCloseTo(17, 0);
    // The add line reads like the to-dos on a phone, and never under 16, where iOS would zoom the page.
    await expect(page.locator(view === 'Day' ? '.day-add-title' : '.wm-add-title').filter({ visible: true }).first(), view).toHaveCSS('font-size', phone ? '16px' : '15px');
    // Editing a to-do does not change the size of its words.
    await page.getByRole('button', { name: `Edit ${TITLE}`, exact: true }).filter({ visible: true }).first().click();
    const field = page.locator('.ip-input').filter({ visible: true }).first();
    await expect(field, view).toHaveValue(TITLE);
    await expect(field, view).toHaveCSS('font-size', phone ? '16px' : '15px');
    await field.press('Escape');
    await expect(field).toHaveCount(0);
  }
});

test("a phone's Day to-do rows grow with the text setting, so names are not cut", async ({ page, context, baseURL }, info) => {
  test.skip(!isPhone(info.project.name), "a phone's rows");
  const api = await apiLogin(baseURL!, OWNER);
  const snap = await api.snapshot();
  if (!snap.tasks.some((t: { title: string; scope: string }) => t.title === TITLE && t.scope === 'day')) {
    expect((await api.post(todo({ scope: 'day', date: today(), title: TITLE, owners: [OWNER] }))).status()).toBe(200);
  }
  await api.dispose();
  // A browser has no text setting: the bundle's fontScale stands in for it, as useWindowDimensions would say it on a phone.
  await context.route('**/*.js', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replaceAll('fontScale:1', 'fontScale:(window.__fontScale||1)') });
  });
  await login(page);
  const heights = async (scale: number) => {
    await page.addInitScript((s) => { (window as unknown as { __fontScale: number }).__fontScale = s; }, scale);
    await page.reload();
    await page.getByRole('tab', { name: 'To-do', exact: true }).click();
    const row = page.locator('.day-task', { has: page.getByRole('checkbox', { name: `Complete ${TITLE}`, exact: true }) }).filter({ visible: true }).first();
    await row.waitFor();
    return { row: (await row.boundingBox())!.height, add: (await page.locator('.day-free-add').filter({ visible: true }).first().boundingBox())!.height };
  };
  const usual = await heights(1), large = await heights(1.8);
  // The words' line (21) at the setting, the 6 around it and the rule under it.
  for (const which of ['row', 'add'] as const) {
    expect(large[which], `${which} at 1.8`).toBeGreaterThanOrEqual(Math.ceil(21 * 1.8) + 7);
    expect(usual[which], `${which} at the usual setting`).toBeLessThan(large[which]);
  }
});
