import { expect, test, type Page } from '@playwright/test';
import { pageWait } from './clock';
import { AHEAD_EVENTS, LONG_CALENDAR, LONG_EVENT, aheadGroups, navCurrent, navRow, seedAhead } from './navhelpers';
import { partnerOf } from './partner';

/**
 * The Calendar's navigator in the wide sidebar (the owner, 2026-12-27): the events ahead, by week or by calendar. Which
 * events, groups and words those are is core's (packages/core/test/eventsahead.test.ts); this drives the drawn list, the
 * switch above it, and what a click does to the grid and the pane.
 */
const WIDE = { width: 1440, height: 900 };

const BY_WEEK = [
  ['This week', 'Trip to the lake | Jan 5–7', 'Dentist | Thu'],
  ['Next week', 'Haircut | Sun', 'Board meeting | Jan 13'],
  ['Later in January', `${LONG_EVENT} | Jan 20`, 'Ski weekend | Jan 30–Feb 2'],
  ['February', 'School fair | Feb 10'],
  ['March 2027', 'Wedding | Mar 6'],
  ['Repeating', 'Standup | Mon', 'Payroll | Jan 15'],
];
const BY_CALENDAR = [
  ['Personal', 'Trip to the lake | Jan 5–7', 'Dentist | Thu', 'Haircut | Sun', 'Ski weekend | Jan 30–Feb 2', 'School fair | Feb 10', 'Wedding | Mar 6, 2027'],
  [LONG_CALENDAR, 'Standup | Mon', 'Board meeting | Jan 13', 'Payroll | Jan 15', `${LONG_EVENT} | Jan 20`],
];

const row = (page: Page, name: string) => navRow(page, 'nav-event', name);
const by = (page: Page, how: 'week' | 'calendar') => page.getByRole('radio', { name: `Group by ${how}`, exact: true });
const month = (page: Page) => page.getByTestId('cal-ym');
const field = (page: Page) => page.getByTestId('wide-detail').getByPlaceholder(/What\?/);
const editor = (page: Page) => page.getByTestId('cal-pane-editor');
const selected = (page: Page) => page.getByTestId('cal-grid').locator('[aria-selected="true"]');
/** The tinted lines of the grid: their words, and that nothing else has a fill. */
const tinted = (page: Page) => page.getByTestId('cal-grid').evaluate((grid) => [...grid.querySelectorAll('[data-testid="cell-line"]')]
  .filter((l) => getComputedStyle(l.parentElement!).backgroundColor !== 'rgba(0, 0, 0, 0)').map((l) => l.textContent));
/** Esc does nothing while the menu is still fading in. */
const shutMenu = (page: Page) => expect(async () => {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('cal-all-box')).toHaveCount(0, { timeout: 600 });
}).toPass();
const notch = async (page: Page) => {
  await page.getByTestId('cal-wheel').hover({ position: { x: 200, y: 200 } });
  await page.mouse.wheel(0, 100);
  await pageWait(page, 300);
};

test('the events ahead are listed by week, or by calendar, and the choice and the folds are remembered', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize(WIDE);
  await seedAhead(page);
  const navigator = page.getByTestId('wide-navigator');

  await expect.poll(() => aheadGroups(page)).toEqual(BY_WEEK);
  await expect(by(page, 'week')).toBeChecked();
  await expect(by(page, 'calendar')).not.toBeChecked();
  for (const how of ['week', 'calendar'] as const) await expect(by(page, how)).toHaveAttribute('title', `Group by ${how}`);

  // As drawn: headings 17 semibold, rows 16 regular, the day 14; a mark in the calendar's colour; the switch in the middle.
  const looks = () => navigator.evaluate((el) => {
    const px = (x: Element) => { const c = getComputedStyle(x); return `${c.fontSize} ${c.fontWeight}`; };
    const box = (x: Element) => x.getBoundingClientRect();
    const heading = el.querySelector('[data-testid="nav-folder"] div[dir]')!;
    const event = [...el.querySelectorAll('[data-testid="nav-event"]')].find((x) => x.textContent!.startsWith('Dentist'))!;
    const [title, when] = [...event.querySelectorAll('div[dir]')];
    const arrow = el.querySelector('[data-testid="nav-folder-fold"] svg')!;
    const mark = event.firstElementChild!.firstElementChild!;
    const mid = (x: Element) => box(x).x + box(x).width / 2;
    const group = el.querySelector('[data-testid="nav-grouping"]')!;
    return {
      sizes: [px(heading), px(title!), px(when!)], tall: box(event).height, words: box(title!).x - box(heading).x, mark: mid(mark) - mid(arrow),
      square: el.querySelector('[data-testid="nav-folder"]')!.firstElementChild!.matches('[dir]') ? null : mid(mark) - mid(el.querySelector('[data-testid="nav-folder"]')!.firstElementChild!),
      centred: mid(group) - (box(el).x + el.clientWidth / 2),
      past: [...el.querySelectorAll('*')].filter((x) => box(x).right > box(el).right + 0.5).length,
      // The day is whole however long the title.
      cut: [...el.querySelectorAll('[data-testid="nav-event"]')].filter((x) => { const d = [...x.querySelectorAll('div[dir]')].at(-1)!; return d.scrollWidth > d.clientWidth + 1 || box(d).height > 24; }).length,
    };
  });
  const near = (a: number) => expect(Math.abs(a)).toBeLessThanOrEqual(0.5);
  const week = await looks();
  expect(week).toMatchObject({ sizes: ['17px 600', '16px 400', '14px 400'], tall: 34, words: 6, square: null, past: 0, cut: 0 });
  near(week.mark); near(week.centred);

  await by(page, 'calendar').click();
  await expect.poll(() => aheadGroups(page)).toEqual(BY_CALENDAR);
  await expect(by(page, 'calendar')).toBeChecked();
  const calendars = await looks();
  expect(calendars).toMatchObject({ words: 6, square: 0, past: 0, cut: 0 });
  near(calendars.centred);
  // One that repeats has a round mark.
  const corner = (name: string) => row(page, name).evaluate((el) => getComputedStyle(el.firstElementChild!.firstElementChild!).borderRadius);
  expect([await corner('Dentist'), await corner('Standup')]).toEqual(['3px', '5px']);

  // The switch stays where it is while the list scrolls, and the other grouping starts at its top.
  await page.setViewportSize({ width: 1440, height: 480 });
  const still = await page.getByTestId('nav-grouping').boundingBox();
  await row(page, 'Payroll').scrollIntoViewIfNeeded();
  await expect(navRow(page, 'nav-folder', 'Personal')).not.toBeInViewport();
  expect(await page.getByTestId('nav-grouping').boundingBox()).toEqual(still);
  await by(page, 'week').click();
  await expect(navRow(page, 'nav-folder', 'This week')).toBeInViewport({ ratio: 1 });
  await by(page, 'calendar').click();
  await page.setViewportSize(WIDE);

  // Folds are each grouping's own; both they and the choice come back.
  await page.getByRole('button', { name: 'Fold Personal', exact: true }).click();
  await expect(page.getByTestId('nav-event')).toHaveCount(4);
  await page.reload();
  await expect(by(page, 'calendar')).toBeChecked({ timeout: 20_000 });
  await expect.poll(() => aheadGroups(page)).toEqual([['Personal'], BY_CALENDAR[1]]);
  // A calendar's name has no day to go to: it folds, as its arrow does.
  await navRow(page, 'nav-folder', 'Personal').click();
  await expect.poll(() => aheadGroups(page)).toEqual(BY_CALENDAR);
  await by(page, 'week').click();
  await page.getByRole('button', { name: 'Fold Next week', exact: true }).click();
  await expect(row(page, 'Haircut')).toHaveCount(0);

  // At its narrowest the titles give way, not the days.
  await page.evaluate(() => localStorage.setItem('mindsuite.wideSidebarWidth', '180'));
  await page.reload();
  await expect(row(page, 'Dentist')).toBeVisible({ timeout: 20_000 });
  expect(await looks()).toMatchObject({ past: 0, cut: 0 });
  expect(errors).toEqual([]);
});

test('a click goes to the day, opens the event under it and tints it wherever it shows, until it closes', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(WIDE);
  await seedAhead(page);
  await expect(month(page)).toHaveText('Jan 2026');
  await expect(navCurrent(page)).toHaveCount(0);
  expect(await tinted(page)).toEqual([]);

  // A day that is showing: the rolled grid stays as it is.
  await notch(page);
  const days = () => page.getByTestId('cal-cell').evaluateAll((all) => all.map((c) => c.textContent!.match(/^\d+/)?.[0]).join(' '));
  const rolled = await days();
  await row(page, 'Dentist').click();
  await expect(field(page)).toHaveValue('Dentist');
  await expect(editor(page)).toContainText(/editing/i);
  await expect(page.getByTestId('cal-day-title')).toHaveText('Thursday, Jan 8');
  await expect(selected(page)).toHaveText(/^8/);
  expect(await days()).toBe(rolled);
  expect(await tinted(page)).toEqual(['11am Dentist']);
  await expect(navCurrent(page)).toHaveText('DentistThu');
  await expect(row(page, 'Dentist'), 'the focus stays on the row').toBeFocused();

  // Clicked again it stays open, with what was typed; so it does when a day is selected.
  await field(page).fill('Dentist, the new one');
  await row(page, 'Dentist').click();
  await expect(field(page)).toHaveValue('Dentist, the new one');
  await row(page, 'Dentist').dblclick();
  await expect(field(page)).toHaveValue('Dentist, the new one');
  await page.getByTestId('cal-cell').filter({ hasText: /^14/ }).click({ position: { x: 100, y: 10 } });
  await expect(page.getByTestId('cal-day-title')).toHaveText('Wednesday, Jan 14');
  await expect(field(page)).toHaveValue('Dentist, the new one');
  await expect(navCurrent(page)).toHaveText('DentistThu');

  // Another takes its place. Every day it runs is tinted, on both sides of the month's end.
  await row(page, 'Ski weekend').click();
  await expect(field(page)).toHaveValue('Ski weekend');
  await expect(navCurrent(page)).toHaveCount(1);
  await expect(navCurrent(page)).toHaveText('Ski weekendJan 30–Feb 2');
  await expect.poll(() => tinted(page)).toEqual(Array(4).fill('Ski weekend'));
  await page.keyboard.press('Escape');
  await expect(editor(page)).toHaveCount(0);
  await expect(navCurrent(page)).toHaveCount(0);
  expect(await tinted(page)).toEqual([]);

  // A day that is not showing brings its month, more than a year on. What repeats is tinted each time it does.
  await row(page, 'Wedding').click();
  await expect(month(page)).toHaveText('Mar 2027');
  await expect(selected(page)).toHaveText(/^6/);
  await row(page, 'Standup').click();
  await expect(month(page)).toHaveText('Jan 2026');
  await expect(page.getByTestId('cal-day-title')).toHaveText('Monday, Jan 12');
  // Every Monday from December 29.
  await expect.poll(() => tinted(page)).toEqual(Array(5).fill('9:30am Standup'));
  await page.getByTestId('cal-next').click();
  await expect(month(page)).toHaveText('Feb 2026');
  expect((await tinted(page)).length, 'still, a month on').toBe(4);
  await expect(field(page)).toHaveValue('Standup');

  // A running event goes to today. Opened from the grid, an event is marked here too, and Cancel takes it all back.
  await row(page, 'Trip to the lake').click();
  await expect(page.getByTestId('cal-day-title')).toHaveText('Tuesday, Jan 6');
  await page.getByTestId('cell-line').filter({ hasText: 'Board meeting' }).click();
  await expect(navCurrent(page)).toHaveText('Board meetingJan 13');
  expect(await tinted(page)).toEqual(['9am Board meeting']);
  // A folded group stands for the open event in it.
  await page.getByRole('button', { name: 'Fold Next week', exact: true }).click();
  await expect(navCurrent(page)).toHaveText('Next week');
  await page.getByRole('button', { name: 'Unfold Next week', exact: true }).click();
  await expect(navCurrent(page)).toHaveText('Board meetingJan 13');
  await by(page, 'calendar').click();
  await expect(navCurrent(page), 'the mark is the event\'s, in either grouping').toHaveText('Board meetingJan 13');
  await editor(page).getByText('Cancel', { exact: true }).click();
  await expect(navCurrent(page)).toHaveCount(0);


  await by(page, 'week').click();
  // A group's name goes to where it begins, and closes nothing.
  await row(page, 'Dentist').click();
  await navRow(page, 'nav-folder', 'February').click();
  await expect(month(page)).toHaveText('Feb 2026');
  await expect(selected(page)).toHaveText(/^1Ski/);
  await expect(field(page)).toHaveValue('Dentist');
  await navRow(page, 'nav-folder', 'This week').click();
  await expect(page.getByTestId('cal-day-title')).toHaveText('Tuesday, Jan 6');
  await expect(month(page)).toHaveText('Jan 2026');
});

test('the view stays as it is: a week comes to the day, the list keeps its place; and a search gives way', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1180, height: 820 });
  await seedAhead(page);
  const view = (v: string) => page.getByRole('button', { name: v, exact: true });
  await view('Week').click();
  await row(page, 'School fair').click();
  await expect(view('Week')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('cal-cell')).toHaveCount(14);
  await expect(selected(page)).toHaveText(/^10/);
  expect(await tinted(page)).toEqual(['School fair']);
  await view('List').click();
  await row(page, 'Dentist').click();
  await expect(page.getByTestId('cal-list')).toBeVisible();
  await expect(field(page)).toHaveValue('Dentist');
  await expect(navCurrent(page)).toHaveText('DentistThu');
  // The month behind the list came along.
  await row(page, 'School fair').click();
  await view('Month').click();
  await expect(month(page)).toHaveText('Feb 2026');

  await page.getByTestId('wide-search').fill('board');
  await expect(page.getByTestId('wide-search-results')).toBeVisible();
  await row(page, 'Board meeting').click();
  await expect(page.getByTestId('wide-search-results')).toHaveCount(0);
  await expect(field(page)).toHaveValue('Board meeting');

  // Under 1180 px the event opens over the grid, as it does from there.
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1000, height: 800 });
  await row(page, 'Dentist').click();
  await expect(field(page)).toHaveValue('Dentist');
  await expect(navCurrent(page)).toHaveText('DentistThu');
  await page.keyboard.press('Escape');
  await expect(navCurrent(page)).toHaveCount(0);
  // Below the wide layout there is no sidebar; back above it the open event is still the marked one.
  await row(page, 'Dentist').click();
  await field(page).fill('Dentist at noon');
  await page.setViewportSize({ width: 800, height: 800 });
  await expect(page.getByTestId('wide-navigator')).toHaveCount(0);
  await page.setViewportSize(WIDE);
  await expect(navCurrent(page)).toHaveText('DentistThu');
  await row(page, 'Dentist').click();
  await expect(field(page)).toHaveValue('Dentist at noon');
});

test('by keyboard: Tab reaches the switch and the rows, Enter opens, and an arrow on the switch leaves the month alone', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize(WIDE);
  await seedAhead(page);
  await expect(row(page, 'Dentist')).toBeVisible();
  await page.getByTestId('tab-habits').focus();
  const stops: string[] = [];
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); stops.push(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '')); }
  expect(stops).toEqual(['nav-by-week', 'nav-by-calendar', 'nav-folder-fold', 'nav-folder', 'nav-event', 'nav-event']);
  await expect(row(page, 'Dentist')).toBeFocused();
  await expect(row(page, 'Dentist')).toHaveCSS('outline-offset', '-2px');
  await page.keyboard.press('Enter');
  await expect(field(page)).toHaveValue('Dentist');
  await expect(row(page, 'Dentist')).toBeFocused();
  // On to the next one from there, over the next group's arrow and name.
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await expect(field(page)).toHaveValue('Haircut');
  await expect(row(page, 'Haircut')).toBeFocused();
  // On a row the arrows are still the calendar's.
  await page.keyboard.press('ArrowRight');
  await expect(month(page)).toHaveText('Feb 2026');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Escape');
  await expect(editor(page)).toHaveCount(0);
  await expect(row(page, 'Haircut')).toBeFocused();

  await by(page, 'calendar').focus();
  await expect(by(page, 'calendar')).toHaveCSS('outline-offset', '-2px');
  await page.keyboard.press('Space');
  await expect(by(page, 'calendar')).toBeChecked();
  await page.keyboard.press('ArrowLeft');
  await expect(by(page, 'week')).toBeChecked();
  await expect(by(page, 'week')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(by(page, 'calendar')).toBeChecked();
  await expect(by(page, 'calendar')).toBeFocused();
  await expect(month(page)).toHaveText('Jan 2026');
  await by(page, 'week').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => aheadGroups(page)).toEqual(BY_WEEK);
});

test('it follows the rainbow menu, a new event, a moved and a deleted one, and midnight; with none it says so', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize(WIDE);
  const seed = await seedAhead(page);
  const soon = { timeout: 40_000 };
  await expect(row(page, 'Dentist')).toBeVisible();

  // The rainbow menu, at once.
  await page.getByTestId('pick-calendar').click();
  await page.getByTestId('calbox-Put away').click();
  await expect(row(page, 'Out of sight')).toBeVisible();
  await page.getByTestId('calbox-Personal').click();
  await expect(row(page, 'Dentist')).toHaveCount(0);
  await page.getByTestId('calbox-Personal').click();
  await page.getByTestId('calbox-Put away').click();
  await expect.poll(() => aheadGroups(page)).toEqual(BY_WEEK);
  await shutMenu(page);

  // Added here.
  await page.getByTestId('quick-add').fill('Piano lesson 1/9 5pm');
  await page.getByTestId('quick-add').press('Enter');
  await expect(row(page, 'Piano lesson')).toHaveText('Piano lessonFri');
  // Renamed here.
  await row(page, 'Piano lesson').click();
  await field(page).fill('Violin lesson');
  await editor(page).getByText('Save', { exact: true }).click();
  await expect(row(page, 'Violin lesson')).toHaveText('Violin lessonFri');

  // Moved on another device, a focused row takes the focus with it to its new group.
  await row(page, 'Dentist').focus();
  await seed.write([seed.event('dentist', 'home', { text: 'Dentist', date: '2026-01-12', time: '11:00' }, Date.now())]);
  await expect(row(page, 'Dentist')).toHaveText('DentistMon', soon);
  await expect(row(page, 'Dentist')).toBeFocused();
  // Deleted there, it leaves the focus to its neighbour.
  await seed.write([{ ...seed.event('dentist', 'home', { text: 'Dentist', date: '2026-01-12' }, Date.now()), deleted: true }]);
  await expect(row(page, 'Dentist')).toHaveCount(0, soon);
  await expect(row(page, 'Board meeting')).toBeFocused();

  // Past midnight into Thursday the 8th: the trip is over, and a day has another name.
  await page.clock.setSystemTime(new Date(2026, 0, 8, 7));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(row(page, 'Trip to the lake')).toHaveCount(0);
  await expect(row(page, 'Board meeting')).toHaveText('Board meetingTue');

  // Nothing on a calendar: no group for it. Nothing at all: a quiet line, and the switch still there.
  await page.getByTestId('pick-calendar').click();
  await page.locator('[aria-modal="true"]').getByText('Put away', { exact: true }).click();
  await expect.poll(() => aheadGroups(page)).toEqual([['This week', 'Out of sight | Fri']]);
  await seed.write([{ ...seed.event('sight', 'away', { text: 'Out of sight', date: '2026-01-09' }, Date.now()), deleted: true }]);
  await expect(page.getByTestId('wide-navigator').getByText('Nothing ahead', { exact: true })).toBeVisible(soon);
  await expect(page.getByTestId('nav-folder')).toHaveCount(0);
  await expect(by(page, 'calendar')).toBeVisible();
});

test('many events: the marked row comes into view, and a full day shows the open one in place of its last line', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1180, height: 820 });
  const busy = Array.from({ length: 14 }, (_, i): (typeof AHEAD_EVENTS)[number] => [`busy${i}`, i % 2 ? 'home' : 'work', { text: `Session ${String(i + 1).padStart(2, '0')} of the conference`, date: '2026-01-22', time: `${String(8 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}` }]);
  await seedAhead(page, [...AHEAD_EVENTS, ...busy]);
  const cell = page.getByTestId('cal-cell').filter({ hasText: /^22/ });
  const lines = () => cell.getByTestId('cell-line').allTextContents();
  await expect(cell.getByTestId('cell-line').first()).toBeVisible();
  const before = await lines();
  expect(before.length).toBeLessThan(14);
  await row(page, 'Session 12 of the conference').click();
  await expect.poll(lines).toEqual([...before.slice(0, -1), 'Session 12 of the conference']);
  expect(await tinted(page)).toEqual(['Session 12 of the conference']);
  await expect(cell).toContainText(`+${14 - before.length} more`);
  // One that has a line already moves nothing.
  await cell.getByTestId('cell-line').first().click();
  await expect.poll(lines).toEqual(before);
  await expect(navCurrent(page)).toHaveText('Session 01 of the conferenceJan 22');
  const whole = async () => {
    const nav = (await page.getByTestId('nav-grouping').boundingBox())!;
    const at = (await navCurrent(page).boundingBox())!;
    return at.y >= nav.y + nav.height && at.y + at.height <= 820;
  };
  await expect.poll(whole).toBe(true);
  await page.getByTestId('cell-line').filter({ hasText: 'Dentist' }).click();
  await expect(navCurrent(page)).toHaveText('DentistThu');
  await expect.poll(whole).toBe(true);
});

test("a partner's calendar is listed under their name while it shows, and their event opens as it does from the grid", async ({ page, browser }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(WIDE);
  const { user } = await seedAhead(page);
  await partnerOf(browser, page, user, [{ text: 'Their recital', date: '2026-01-09', time: '18:00' }, { text: 'Their yoga', date: '2025-12-01', repeat: { n: 1, unit: 'week' } }]);
  await page.reload();
  await page.getByTestId('tab-calendar').click();
  await expect(row(page, 'Their recital')).toHaveText('Their recitalFri', { timeout: 30_000 });
  await by(page, 'calendar').click();
  const theirs = page.getByTestId('nav-folder').filter({ hasText: /^Personal@?llb/ });
  await expect(theirs).toHaveCount(1);
  expect((await aheadGroups(page)).at(-1)!.slice(1)).toEqual(['Their recital | Fri', 'Their yoga | Mon']);
  await row(page, 'Their recital').click();
  await expect(field(page)).toHaveValue('Their recital');
  await expect(editor(page).getByTestId('item-shared-note')).toBeVisible();
  expect(await tinted(page)).toEqual(['6pm Their recital']);
  await page.keyboard.press('Escape');
  await page.getByTestId('pick-calendar').click();
  await page.getByTestId('calshared-box-Personal').click();
  await shutMenu(page);
  await expect(theirs).toHaveCount(0);
});
