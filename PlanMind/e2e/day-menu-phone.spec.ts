import { expect, test, type Page } from '@playwright/test';
import { apiLogin, farDate, login, resetPrefs } from './helpers';
import { OWNER } from './people';

// The Day's AM/PM switch is on the date row of a phone (the owner, 2026-12-28: "am/pm switch needs to be on the planmind page itself not behind
// hamburger"), at its right end, so the schedule loses no height to it (the owner, 2026-11-10: a row of its own under the date "looks
// ridiculous"). The CalMind switch stays in the menu behind the hamburger, kept per account; choosing it closes the menu and the focus goes
// back to the hamburger. The half is session state and the page opens on AM. Phone project (375x812).
const DAY = farDate(490);
const menu = (page: Page) => page.locator('#menu');
const open = async (page: Page) => { await menu(page).click(); await expect(page.locator('#sidebar')).toBeVisible(); };

test.afterEach(async ({ baseURL }) => {
  await resetPrefs(baseURL!);
  const api = await apiLogin(baseURL!, OWNER);
  await api.post({ action: 'setCalmind', hidden: false });
  await api.dispose();
});
const half = (page: Page, which: 'am' | 'pm') => page.locator(`.phone-toolbar .day-half [data-half=${which}]`);
const goDay = async (page: Page) => {
  await login(page, OWNER);
  await page.locator('#pill-date').fill(DAY);
  await expect(page.locator('#sidebar .date-row.selected')).toHaveAttribute('data-date', DAY);
  await expect(page.locator('.day-sched')).toBeVisible();
};

test('AM/PM is at the right end of the date row, finger-sized, and the schedule keeps its height: the lane names sit directly under the row', async ({ page }) => {
  await goDay(page);
  for (const gone of ['.day-schedtools', '.day-calbtn', '.day-panel .day-half']) { await expect(page.locator(gone)).toHaveCount(0); }
  const group = page.locator('.phone-toolbar').getByRole('group', { name: 'Part of the day', exact: true });
  await expect(group.getByRole('button')).toHaveText(['AM', 'PM']);
  await expect(half(page, 'am')).toHaveAttribute('aria-pressed', 'true');
  await expect(half(page, 'pm')).toHaveAttribute('aria-pressed', 'false');
  for (const button of await group.getByRole('button').all()) {
    const b = (await button.boundingBox())!;
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.width).toBeGreaterThanOrEqual(44);
  }
  for (const width of [320, 375, 393, 430]) {
    await page.setViewportSize({ width, height: 812 });
    const at = await page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const pill = document.querySelector('#date-pill')!, words = [...pill.querySelectorAll('*')].at(-1)!;
      return { bar: box('.phone-toolbar'), prev: box('#pill-prev'), pill: box('#date-pill'), next: box('#pill-next'), half: box('.day-half'), lanes: box('.day-lanehead'), grid: box('.day-timeline'), tabs: box('.day-tabs'), cut: words.scrollWidth > words.clientWidth + 1 };
    });
    // Previous, date, next, switch: side by side in the row, nothing over anything else, the date whole.
    expect(at.prev.left, `${width}px`).toBeGreaterThanOrEqual(at.bar.left);
    expect(at.pill.left, `${width}px`).toBeGreaterThanOrEqual(at.prev.right);
    expect(at.next.left, `${width}px`).toBeGreaterThanOrEqual(at.pill.right);
    expect(at.half.left, `${width}px`).toBeGreaterThanOrEqual(at.next.right);
    expect(at.half.right, `${width}px`).toBeLessThanOrEqual(width - 11.5);
    expect(at.half.top, `${width}px`).toBeGreaterThanOrEqual(at.bar.top - 0.5);
    expect(at.half.bottom, `${width}px`).toBeLessThanOrEqual(at.bar.bottom + 0.5);
    expect(at.cut, `${width}px: the date is whole`).toBe(false);
    // Lane names within a few pixels of the date row (the panel's 6px top padding), the grid right under them and above the tab bar.
    expect(at.lanes.top - at.bar.bottom, `${width}px`).toBeLessThan(14);
    expect(at.grid.top - at.lanes.bottom, `${width}px`).toBeLessThan(6);
    expect(at.grid.bottom, `${width}px`).toBeLessThanOrEqual(at.tabs.top + 0.5);
  }
  // A screen reader gets the half from the schedule's heading too.
  await expect(page.getByRole('heading', { name: 'Schedule, AM' })).toHaveCount(1);
});

test('one tap on PM draws the PM page, AM comes back, and a reload opens on AM', async ({ page }) => {
  await goDay(page);
  await half(page, 'pm').tap();
  await expect(page.locator('.day-sched')).toHaveAttribute('data-half', 'pm');
  await expect(half(page, 'pm')).toHaveAttribute('aria-pressed', 'true');
  await expect(half(page, 'am')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.day-hours span').first()).toHaveText('9p');
  await expect(page.getByRole('heading', { name: 'Schedule, PM' })).toHaveCount(1);
  await expect(page.locator('#live')).toContainText('PM');
  await half(page, 'am').tap();
  await expect(half(page, 'am')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.day-hours span').first()).toHaveText('7a');
  // By keyboard too.
  await half(page, 'pm').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('.day-sched')).toHaveAttribute('data-half', 'pm');
  await expect(half(page, 'pm')).toBeFocused();
  await page.reload();
  await expect(page.locator('.day-sched')).toHaveAttribute('data-half', 'am');
});

test('the switch is on the Schedule tab only, and the date stays where it is from tab to tab', async ({ page }) => {
  await goDay(page);
  const left = async () => (await page.locator('#date-pill').boundingBox())!.x;
  const at = await left();
  for (const tab of ['To-do', 'Notes', 'Chores']) {
    await page.getByRole('tab', { name: tab, exact: true }).tap();
    await expect(page.locator('.day-half'), tab).toHaveCount(0);
    expect(Math.abs(await left() - at), tab).toBeLessThan(0.6);
  }
  await page.getByRole('tab', { name: 'Schedule', exact: true }).tap();
  await expect(page.locator('.phone-toolbar .day-half')).toHaveCount(1);
  for (const view of ['week', 'month']) {
    await open(page);
    await page.locator(`#sidebar [data-view=${view}]`).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.day-half'), view).toHaveCount(0);
    // With no switch to make room for, the date is in the middle.
    const b = (await page.locator('#date-pill').boundingBox())!;
    expect(Math.abs(b.x + b.width / 2 - 375 / 2), view).toBeLessThan(1);
  }
});

test('the menu holds the CalMind switch, in the drawer\'s own looks, and no AM/PM', async ({ page }) => {
  await goDay(page);
  await expect(page.locator('#day-tools')).toBeHidden();
  await open(page);
  const tools = page.locator('#day-tools');
  await expect(tools).toBeVisible();
  await expect(page.locator('#sidebar [data-half]')).toHaveCount(0);
  const sw = tools.getByRole('switch', { name: 'CalMind events' });
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  const b = (await sw.boundingBox())!;
  expect(b.height).toBeGreaterThanOrEqual(43.5);
  expect(b.x + b.width).toBeLessThanOrEqual(await page.evaluate(() => document.querySelector('#sidebar')!.getBoundingClientRect().right) + 0.5);
  // The menu still has everything else it had: the view switch, Today, the dates. The account is the top bar's, on a phone too (the suite's top bar, 2026-11-15).
  await expect(page.locator('#sidebar [data-view=day]')).toBeVisible();
  await expect(page.locator('#sidebar #today')).toBeVisible();
  await expect(page.locator('#sidebar .account-button')).toHaveCount(0);
  await expect(page.locator('.topbar #account-button-bar')).toBeVisible();
});

test('the CalMind switch hides and shows the events, closes the menu, and the choice is kept across a reload', async ({ page, baseURL }) => {
  await goDay(page);
  await open(page);
  await page.getByRole('switch', { name: 'CalMind events' }).click();
  await expect(page.locator('#sidebar')).toBeHidden();
  await expect(menu(page)).toBeFocused();
  await expect(page.locator('#live')).toContainText('CalMind events hidden');
  await expect.poll(async () => { const api = await apiLogin(baseURL!, OWNER); const v = (await api.snapshot()).calmind; await api.dispose(); return v; }).toBe('hidden');
  await page.reload();
  await expect(page.locator('.day-sched')).toBeVisible();
  await open(page);
  await expect(page.getByRole('switch', { name: 'CalMind events' })).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('switch', { name: 'CalMind events' }).click();
  await expect.poll(async () => { const api = await apiLogin(baseURL!, OWNER); const v = (await api.snapshot()).calmind; await api.dispose(); return v; }).toBe('shown');
});

test('by keyboard: the CalMind choice inside the open menu, Enter chooses, Escape closes and returns to the hamburger', async ({ page }) => {
  await goDay(page);
  await menu(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#sidebar')).toBeVisible();
  const sw = page.getByRole('switch', { name: 'CalMind events' });
  await sw.focus();
  await expect(sw).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#sidebar')).toBeHidden();
  await expect(menu(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await expect(page.locator('#sidebar')).toBeHidden();
  await expect(menu(page)).toBeFocused();
});

test('the CalMind choice is in the menu only on the Day\'s Schedule tab, not on the other tabs, the Week or the Month', async ({ page }) => {
  await goDay(page);
  await page.getByRole('tab', { name: 'To-do', exact: true }).tap();
  await open(page);
  await expect(page.locator('#day-tools')).toBeHidden();
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Schedule', exact: true }).tap();
  await open(page);
  await expect(page.locator('#day-tools')).toBeVisible();
  await page.locator('#sidebar [data-view=week]').click();
  await expect(page.locator('#day-tools')).toBeHidden();
  await page.keyboard.press('Escape');
  await open(page);
  await expect(page.locator('#day-tools')).toBeHidden();
  await page.locator('#sidebar [data-view=month]').click();
  await expect(page.locator('#day-tools')).toBeHidden();
});

test('a Day opened from the Month keeps the hamburger beside Back, and the switch on the date row', async ({ page }) => {
  await login(page, OWNER);
  await open(page);
  await page.locator('#sidebar [data-view=month]').click();
  await page.keyboard.press('Escape');
  await page.locator('.wm-day[data-date]').first().tap();
  await expect(page.locator('#back-view')).toBeVisible();
  await expect(menu(page)).toBeVisible();
  await expect(half(page, 'pm')).toBeVisible();
  await open(page);
  await expect(page.locator('#day-tools')).toBeVisible();
});
