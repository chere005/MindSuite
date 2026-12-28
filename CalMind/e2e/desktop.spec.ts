import { expect, test, type Locator, type Page } from '@playwright/test';
import { enroll } from './account';
import { RING } from './panehelpers';

/**
 * The app at DESKTOP width.
 *
 * Every other spec runs at 420×900, so the only width the suite used to see was
 * a phone's — while the Tauri shell ships a window at 1280×820 around this
 * exact bundle, and the owner uses the site in a browser. From 900 px the app
 * is the wide layout: a sidebar, the section's own screen at full width, and a
 * detail pane that holds the item editor (the phone's modal form, inline).
 * Below 900 it is the phone column and tab bar, unchanged.
 *
 * This is about SHAPE, not pixels: what is on screen, what a click opens, what
 * closes it, and that nothing overflows sideways.
 */
const WIDE = { width: 1280, height: 820 };
const NARROW_WIDE = { width: 1000, height: 800 };
const PHONE = { width: 420, height: 900 };

let seq = 0;
async function signup(page: Page): Promise<string> {
  const user = `desk${Date.now()}${seq++}`;
  await enroll(page, user);
  // The sidebar's section items carry the tab bar's test ids.
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 10_000 });
  return user;
}

async function overflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/** An event for today, filed through the wide layout's own quick-add field. */
async function quickAddEvent(page: Page, line: string) {
  await page.getByTestId('quick-kind-event').click();
  await page.getByTestId('quick-add').fill(line);
  await page.getByTestId('quick-add').press('Enter');
  await expect(page.getByTestId('cell-line').filter({ hasText: line.split(' ')[0]! }).first()).toBeVisible({ timeout: 10_000 });
}

test('at 1280×820 the sidebar and a detail pane with the edit form', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await signup(page);

  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // A sidebar, not a tab bar and not a 640px column.
  await expect(page.getByTestId('wide-sidebar')).toBeVisible();
  await expect(page.getByTestId('tab-add'), 'Add is not a section on wide').toHaveCount(0);
  const main = (await page.getByTestId('wide-main').boundingBox())!;
  const grid = (await page.getByTestId('cal-grid').boundingBox())!;
  expect(grid.width, 'the month grid fills the main pane').toBeGreaterThan(main.width - 40);
  expect(await overflow(page), 'no sideways scroll at desktop width').toBeLessThanOrEqual(0);

  // Notes has the card column too, quick add in its Add card (e2e/notespane.spec.ts). With no room for the pane beside
  // it, quick add is under the top bar, with the usual gutter below its divider.
  await page.getByTestId('tab-notes').click();
  await expect(page.getByTestId('wide-rest').getByTestId('quick-add')).toBeVisible();
  await expect(page.getByTestId('wide-main').getByTestId('quick-add')).toHaveCount(0);
  await page.setViewportSize(NARROW_WIDE);
  // There is one quick add before and after: wait for it to have moved.
  await expect(page.getByTestId('wide-rest')).toHaveCount(0);
  await expect(page.getByTestId('wide-main').getByTestId('quick-add')).toBeVisible();
  const bar = (await page.getByTestId('wide-main').getByTestId('suite-topbar').first().boundingBox())!;
  const add = (await page.getByTestId('quick-add').boundingBox())!;
  const addBar = (await page.getByTestId('quick-add-bar').boundingBox())!;
  const firstFolder = page.getByTestId('head-fold-General');
  await expect(firstFolder).toBeVisible();
  const folder = (await firstFolder.boundingBox())!;
  expect(add.y, 'Notes Quick Add is under the top bar').toBeGreaterThan(bar.y + bar.height);
  expect(folder.y - (addBar.y + addBar.height), 'Notes gutter below Quick Add').toBeCloseTo(10, 0);
  await page.setViewportSize(WIDE);
  // Reminders has the Calendar's card column beside the list (the owner,
  // 2026-11-28), quick add in its Add card: e2e/reminderpane.spec.ts.
  await page.getByTestId('tab-reminders').click();
  await expect(page.getByTestId('wide-rest').getByTestId('quick-add')).toBeVisible();
  await expect(page.getByTestId('wide-main').getByTestId('quick-add')).toHaveCount(0);
  await page.getByTestId('tab-calendar').click();
  await expect(page.getByTestId('pick-calendar'), 'the picker is still drawn').toBeVisible();
  await expect(page.getByTestId('wide-rest').getByTestId('quick-add')).toBeVisible();
  await expect(page.getByTestId('wide-main').getByTestId('quick-add')).toHaveCount(0);

  // Quick-add files through the Add tab's parser; the line shows in its cell.
  await quickAddEvent(page, 'Dentist 2pm');
  await expect(page.getByTestId('wide-detail')).toHaveCount(0);

  // The sidebar and day pane are both present at 1180. Only the time
  // prefix yields when the space between them gets tight.
  const appointment = page.getByTestId('cell-line').filter({ hasText: 'Dentist' }).first();
  await expect(appointment).toHaveText(/\d.+ Dentist/);
  const fullLabel = await appointment.innerText();
  await page.setViewportSize({ ...WIDE, width: 1180 });
  await expect(appointment).toHaveText('Dentist');
  await expect(appointment).toHaveAttribute('aria-label', fullLabel);
  await page.setViewportSize(WIDE);
  await expect(appointment).toHaveText(fullLabel);

  // Clicking the item opens its editor in the detail pane — the phone's form.
  await appointment.click();
  const pane = page.getByTestId('wide-detail');
  await expect(pane).toBeVisible();
  await expect(pane.getByTestId('quick-add')).toBeVisible();
  await expect(pane.getByPlaceholder(/What\?/)).toHaveValue('Dentist');
  await expect(pane.getByTestId('item-date')).toBeVisible();
  await expect(pane.getByTestId('item-dest')).toBeVisible();
  await expect(pane.getByText('Save', { exact: true })).toBeVisible();
  await expect(pane.getByText('Cancel', { exact: true })).toBeVisible();
  await expect(pane.getByText('Delete', { exact: true })).toBeVisible();
  // Nothing stretched: the text field is a normal field inside a 380px pane.
  const paneBox = (await pane.boundingBox())!;
  expect(paneBox.width).toBeLessThanOrEqual(400);
  const field = (await pane.getByPlaceholder(/What\?/).boundingBox())!;
  expect(field.height, 'a normal-size text field').toBeLessThanOrEqual(48);
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  // Save closes it; Esc closes it; the edit landed.
  await pane.getByPlaceholder(/What\?/).fill('Dentist checkup');
  await pane.getByText('Save', { exact: true }).click();
  await expect(pane).toHaveCount(0);
  await expect(page.getByTestId('cell-line').filter({ hasText: 'Dentist checkup' }).first()).toBeVisible();
  await page.getByTestId('cell-line').filter({ hasText: 'Dentist checkup' }).first().click();
  await expect(pane).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);

  // Switching section closes an open item (the editor belongs to the screen it
  // was opened from); Habits then keeps its in-screen editor in the main pane
  // and earns the whole week.
  await page.getByTestId('cell-line').filter({ hasText: 'Dentist checkup' }).first().click();
  await expect(pane).toBeVisible();
  await page.getByTestId('tab-habits').click();
  await expect(pane, 'switching section closes the pane').toHaveCount(0);
  await expect(page.getByTestId('quick-add')).toHaveCount(0);
  await page.getByTestId('habit-add-Habits').first().click();
  await page.getByTestId('habit-name-field').fill('stretch');
  await page.getByTestId('habit-save').click();
  await expect.poll(() => page.getByTestId('habit-daycol').count()).toBe(7);

  const habitsScroll = page.getByTestId('habits-scroll');
  await expect(habitsScroll).toBeVisible();
  const scrollbar = await habitsScroll.evaluate((node) => ({
    width: getComputedStyle(node).scrollbarWidth,
    webkitDisplay: getComputedStyle(node, '::-webkit-scrollbar').display,
  }));
  expect(scrollbar.width, 'the habits scroll view hides its scrollbar').toBe('none');
  expect(scrollbar.webkitDisplay, 'the habits scroll view hides its WebKit track').toBe('none');

  // The capped habits grid and its control bar centre in the main pane as one
  // block: no dead strip on the right (the week grid ends at its last day
  // column), and the bar's content edges are the grid's. 900 is the narrowest
  // wide pane, where the habit grid and controls centre against the same pane.
  {
    const m = (await page.getByTestId('wide-main').boundingBox())!;
    const grid = (await page.getByTestId('habits-pan').boundingBox())!;
    expect(grid.width, 'the grid is capped narrower than the pane').toBeLessThan(m.width - 100);
  }
  const misaligned = async (week: boolean) => {
    const m = (await page.getByTestId('wide-main').boundingBox())!;
    const grid = (await page.getByTestId('habits-pan').boundingBox())!;
    const bar = (await page.getByTestId('habits-controls').boundingBox())!;
    const gridR = grid.x + grid.width;
    const off: Record<string, number> = {
      centred: (grid.x - m.x) - (m.x + m.width - gridR),
      barLeft: bar.x + 16 - grid.x,
      barRight: bar.x + bar.width - 16 - gridR,
    };
    if (week) {
      const last = (await page.getByTestId('habit-daycol').last().boundingBox())!;
      off.lastDay = last.x + last.width - gridR;
    }
    return Object.entries(off).filter(([, v]) => Math.abs(v) > 2).map(([k, v]) => `${k} ${Math.round(v)}`);
  };
  for (const [vp, view] of [[WIDE, 'Week'], [NARROW_WIDE, 'Week'], [{ width: 900, height: 800 }, 'Week'], [WIDE, 'Month']] as const) {
    await page.setViewportSize(vp);
    await page.getByTestId('habits-controls').getByText(view, { exact: true }).click();
    await expect.poll(() => misaligned(view === 'Week'), `habits ${view} block at ${vp.width} px`).toEqual([]);
  }
  await page.getByTestId('habits-controls').getByText('Week', { exact: true }).click();

  // Every section opens wide without throwing; Reminders gets the full width.
  for (const tab of ['tab-notes', 'tab-reminders', 'tab-calendar']) {
    await page.getByTestId(tab).click();
    await page.waitForTimeout(250);
  }
  expect(errors, 'no page errors at desktop width').toEqual([]);
});

test('calendar quick add stays pinned above a day card that fits its content, and the view switch is even', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await signup(page);

  const pane = page.getByTestId('wide-rest');
  const addSection = pane.getByTestId('cal-pane-add');
  const add = addSection.getByTestId('quick-add');
  const selectedDay = pane.getByTestId('cal-pane-day');
  const agenda = selectedDay.getByTestId('cal-day-scroll');
  // The cards are set apart by the well showing between them (a 12px gap and a
  // border each; panecards.spec.ts holds the look in both themes).
  const gapBetween = async (upper: Locator, lower: Locator) => {
    const a = (await upper.boundingBox())!;
    const b = (await lower.boundingBox())!;
    return b.y - (a.y + a.height);
  };
  // The add row takes its final height a moment after it appears.
  await expect.poll(() => gapBetween(addSection, selectedDay)).toBeCloseTo(12, 0);
  const addAppointment = async (i: number) => {
    await add.fill(`Appointment ${i} at 2pm`);
    await add.press('Enter');
    await expect(add).toHaveValue('');
  };
  await addAppointment(1);
  await expect(selectedDay.getByTestId('dp-ev-body')).toHaveCount(1);
  expect(await gapBetween(addSection, selectedDay)).toBeCloseTo(12, 0);
  const shortCard = (await selectedDay.boundingBox())!;
  const onlyRow = (await selectedDay.getByTestId('dp-ev-body').boundingBox())!;
  const bottomGap = shortCard.y + shortCard.height - (onlyRow.y + onlyRow.height);
  expect(bottomGap, 'the card ends just under its one row').toBeGreaterThan(8);
  expect(bottomGap).toBeLessThan(32);

  await page.setViewportSize({ ...WIDE, height: 480 });
  for (let i = 2; i <= 12; i++) {
    await addAppointment(i);
  }

  await expect(addSection).toHaveCSS('border-top-width', RING);
  await expect(selectedDay).toHaveCSS('border-top-width', RING);
  const addBox = (await addSection.boundingBox())!;
  const dayBox = (await selectedDay.boundingBox())!;
  expect(dayBox.y).toBeGreaterThan(addBox.y + addBox.height);

  await agenda.hover();
  await page.mouse.wheel(0, 250);
  await expect.poll(() => agenda.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await expect(add).toBeInViewport();
  expect((await addSection.boundingBox())!.y).toBe(addBox.y);

  // The underline belongs to the word, even when the pager has extra
  // vertical room. Check both axes and keep every label on the same line.
  await page.evaluate(() => document.fonts.ready);
  for (const view of ['week', 'list', 'month']) {
    const button = page.getByTestId(`cal-view-${view}`);
    const before = await button.boundingBox();
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(add).toBeVisible();
    expect(await button.boundingBox()).toEqual(before);
    const spacing = await button.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const word = node.firstElementChild!.getBoundingClientRect();
      const bar = node.lastElementChild!;
      const line = bar.getBoundingClientRect();
      return {
        ink: getComputedStyle(node.firstElementChild!).color,
        accent: getComputedStyle(bar).backgroundColor,
        gap: line.top - word.bottom,
        dx: (line.left + line.right - word.left - word.right) / 2,
        dy: (word.top + line.bottom - box.top - box.bottom) / 2,
        clearance: box.bottom - line.bottom,
      };
    });
    expect(spacing.accent).toBe(spacing.ink);
    expect(spacing.gap).toBeGreaterThanOrEqual(4);
    expect(spacing.gap).toBeLessThanOrEqual(6);
    expect(Math.abs(spacing.dx)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(spacing.dy)).toBeLessThanOrEqual(0.5);
    expect(spacing.clearance).toBeGreaterThanOrEqual(8);
  }
});

test('at 1000×800 the detail pane opens over the main pane and the backdrop closes it', async ({ page }) => {
  await page.setViewportSize(NARROW_WIDE);
  await signup(page);
  await expect(page.getByTestId('wide-sidebar')).toBeVisible();
  await quickAddEvent(page, 'Haircut 3pm');

  await page.getByTestId('cell-line').filter({ hasText: 'Haircut' }).first().click();
  const pane = page.getByTestId('wide-detail');
  await expect(pane).toBeVisible();
  await expect(pane.getByPlaceholder(/What\?/)).toHaveValue('Haircut');
  // Over, not beside: the main pane keeps its full width underneath.
  const main = (await page.getByTestId('wide-main').boundingBox())!;
  const paneBox = (await pane.boundingBox())!;
  expect(paneBox.x + paneBox.width).toBeGreaterThanOrEqual(NARROW_WIDE.width - 2);
  expect(main.x + main.width, 'the pane overlays the main pane').toBeGreaterThanOrEqual(paneBox.x + paneBox.width - 2);
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  // The backdrop (the dimmed main pane, left of the pane) closes it.
  await page.mouse.click(main.x + 40, main.y + main.height / 2);
  await expect(pane).toHaveCount(0);

  // Reminders puts Quick Add above the lists when there is no room for the side cards.
  await page.getByTestId('tab-reminders').click();
  const addBar = page.getByTestId('wide-main').getByTestId('quick-add-bar');
  const firstFolder = page.getByTestId('head-fold-Reminders');
  await expect(addBar).toBeVisible();
  await expect(firstFolder).toBeVisible();
  const addBox = (await addBar.boundingBox())!;
  const folderBox = (await firstFolder.boundingBox())!;
  expect(folderBox.y - (addBox.y + addBox.height), 'Reminders gutter below Quick Add').toBeCloseTo(10, 0);
});

test('at 420 wide the phone column and the tab bar are still there', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await signup(page);
  await expect(page.getByTestId('tab-add')).toBeVisible();
  await expect(page.getByTestId('wide-sidebar')).toHaveCount(0);
  await expect(page.getByTestId('quick-add')).toHaveCount(0);
  const grid = (await page.getByTestId('cal-grid').boundingBox())!;
  expect(grid.width, 'the calendar is the phone column').toBeLessThanOrEqual(PHONE.width);
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  // Crossing 900 px swaps the frames live, with no reload.
  await page.setViewportSize(WIDE);
  await expect(page.getByTestId('wide-sidebar')).toBeVisible();
  await expect(page.getByTestId('tab-add')).toHaveCount(0);
  await page.setViewportSize(PHONE);
  await expect(page.getByTestId('tab-add')).toBeVisible();
});

test('the sidebar: section buttons at 17 with counts at 14, and a place under them that scrolls by itself', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await signup(page);
  const sidebar = page.getByTestId('wide-sidebar');
  const navigator = page.getByTestId('wide-navigator');
  for (const theme of ['midnight', 'sage']) {
    await page.getByTestId('topbar-sync').click();
    await page.getByText('Settings', { exact: true }).click();
    await page.getByTestId(`theme-${theme}`).click();
    await page.reload();
    await expect(page.getByTestId('tab-notes')).toBeVisible({ timeout: 20_000 });
    for (const key of ['reminders', 'calendar', 'notes', 'habits']) {
      await page.getByTestId(`tab-${key}`).click();
      const row = await page.getByTestId(`tab-${key}`).evaluate((el) => {
        const box = el.getBoundingClientRect();
        return {
          height: box.height, radius: parseFloat(getComputedStyle(el).borderTopLeftRadius), middle: box.top + box.height / 2,
          texts: [...el.children].map((c) => { const r = c.getBoundingClientRect(); return { size: getComputedStyle(c).fontSize, middle: r.top + r.height / 2, cut: c.scrollWidth > c.clientWidth }; }),
        };
      });
      expect(row.height, `${key}'s height`).toBe(34);
      expect(row.radius, `${key} is a capsule`).toBeGreaterThanOrEqual(17);
      expect(row.texts.map((x) => x.size), `${key}'s name, then its count`).toEqual(['reminders', 'notes'].includes(key) ? ['17px', '14px'] : ['17px']);
      for (const x of row.texts) {
        expect(Math.abs(x.middle - row.middle), `${key}'s text is centred`).toBeLessThanOrEqual(0.5);
        expect(x.cut, `${key}'s text is whole`).toBe(false);
      }
    }
  }
  // What to show is chosen in the rainbow menus now: on no section has the sidebar a list to tick. A calendar's or a
  // folder's name is in the navigator alone, where it heads what is on it.
  for (const key of ['reminders', 'calendar', 'notes', 'habits']) {
    await page.getByTestId(`tab-${key}`).click();
    for (const words of ['Calendars', 'Reminder lists', 'All lists']) await expect(sidebar.getByText(words, { exact: true })).toHaveCount(0);
    await expect(sidebar.getByRole('checkbox')).toHaveCount(0);
    const named = sidebar.getByText('Personal', { exact: true });
    await expect(named).toHaveCount(await navigator.getByTestId('nav-folder').getByText('Personal', { exact: true }).count());
  }

  // The rule runs edge to edge under the last button, and the place below it takes the rest of the height.
  const side = (await sidebar.boundingBox())!;
  const nav = (await navigator.boundingBox())!;
  const last = (await page.getByTestId('tab-habits').boundingBox())!;
  expect(nav.x).toBe(side.x);
  expect(side.width - nav.width, "only the sidebar's own edge line beside it").toBeLessThanOrEqual(1);
  expect(nav.y - (last.y + last.height), 'the gap above the rule').toBeCloseTo(10, 0);
  expect(nav.y + nav.height).toBeCloseTo(side.y + side.height, 0);
  await expect(navigator).toHaveCSS('border-top-width', '1px');

  // Changing section keeps the focus on the button that was pressed.
  await page.getByTestId('tab-notes').press('Enter');
  await expect(page.getByTestId('tab-notes')).toBeFocused();
  await expect(page.getByTestId('tab-notes'), 'its ring is inside, clear of the next row').toHaveCSS('outline-offset', '-2px');

  // A window too short for both: the last button is still reached, above the navigator.
  await page.setViewportSize({ width: 1280, height: 260 });
  await page.getByTestId('tab-habits').scrollIntoViewIfNeeded();
  const low = (await page.getByTestId('tab-habits').boundingBox())!;
  const shortNav = (await navigator.boundingBox())!;
  expect(low.y + low.height, 'the last button is above the rule').toBeLessThanOrEqual(shortNav.y);
  await page.getByTestId('tab-habits').click();
  await expect(page.getByTestId('habits-scroll')).toBeVisible();
});

test('the wide sidebar is dragged wider, kept across a reload, and reset by a double-click', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await signup(page);
  const sidebar = page.getByTestId('wide-sidebar');
  const grip = page.getByTestId('wide-sidebar-grip');
  await expect(sidebar).toBeVisible();
  const before = (await sidebar.boundingBox())!;
  expect(Math.round(before.width)).toBe(232);

  const g = (await grip.boundingBox())!;
  await page.mouse.move(g.x + g.width / 2, g.y + 200);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2 + 60, g.y + 200, { steps: 5 });
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width), 'follows the pointer').toBe(292);
  await page.mouse.up();
  expect(await page.evaluate(() => String(window.getSelection())), 'a drag selects no text').toBe('');

  // The main pane gives up the width; nothing scrolls sideways.
  const main = (await page.getByTestId('wide-main').boundingBox())!;
  expect(Math.round(main.x)).toBeGreaterThanOrEqual(292);
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  // A drag far past the limit stops at 40% of the window.
  const g2 = (await grip.boundingBox())!;
  await page.mouse.move(g2.x + g2.width / 2, g2.y + 200);
  await page.mouse.down();
  await page.mouse.move(g2.x + 900, g2.y + 200, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(Math.min(440, Math.floor(WIDE.width * 0.4)));

  await page.reload();
  await expect(sidebar).toBeVisible();
  expect(Math.round((await sidebar.boundingBox())!.width), 'kept by this browser').toBe(Math.min(440, Math.floor(WIDE.width * 0.4)));

  await grip.press('Enter');
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(232);
  await grip.press('ArrowRight');
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(248);
  await grip.dblclick();
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(232);
});

test('the wide quick-add card picks where an item is filed: a reminder lands in the chosen list, not the default', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize(WIDE);
  await signup(page);
  await page.getByTestId('tab-reminders').click();
  await page.getByTestId('quick-kind-reminder').click();

  const dest = page.getByTestId('quick-dest');
  await expect(dest).toBeVisible();
  await dest.click();
  const options = page.locator('[aria-modal="true"]').getByRole('button', { name: / · / });
  expect(await options.count(), 'a fresh account has more than one list to choose from').toBeGreaterThan(1);
  const labels = await options.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));
  const last = options.last();
  const label = (await last.getAttribute('aria-label'))!;
  await last.click();
  await expect(dest).toContainText(label);

  await page.getByTestId('quick-add').fill('Filed by choice');
  await page.setViewportSize(NARROW_WIDE);
  await expect(page.getByTestId('quick-add-bar').getByTestId('quick-dest')).toContainText(label);
  await page.setViewportSize(WIDE);
  await expect(page.getByTestId('wide-rest').getByTestId('quick-dest')).toContainText(label);
  await page.getByTestId('quick-add').press('Enter');
  await expect(page.getByTestId('rem-row').filter({ hasText: 'Filed by choice' }).first()).toBeVisible({ timeout: 10_000 });

  // Only that list holds it.
  const listName = label.split(' · ')[0]!;
  const showOnly = async (name: string) => {
    await page.getByTestId('pick-reminders').click();
    await page.locator('[aria-modal="true"]').getByText(name, { exact: true }).click();
    await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
  };
  await showOnly(listName);
  await expect(page.getByTestId('rem-row').filter({ hasText: 'Filed by choice' })).toHaveCount(1);
  const other = labels.filter(Boolean).map((l) => l.split(' · ')[0]!).find((name) => name !== listName);
  expect(other, 'a second folder to look in').toBeTruthy();
  await showOnly(other!);
  await expect(page.getByTestId(`head-fold-${other}`)).toBeVisible();
  await expect(page.getByTestId('rem-row').filter({ hasText: 'Filed by choice' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the right divider resizes independently, preserves the draft and remembers an unclipped preference', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await signup(page);
  const grip = page.getByRole('separator', { name: 'Resize detail pane' });
  const pane = page.getByTestId('wide-rest');
  const draft = page.getByTestId('quick-add');
  const width = async (view: Locator) => Math.round((await view.boundingBox())!.width);
  const drag = async (dx: number) => {
    const box = (await grip.boundingBox())!;
    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + 100);
    await page.mouse.down();
    await page.mouse.move(x + dx, box.y + 100, { steps: 4 });
  };

  await expect(grip).toHaveAttribute('aria-valuenow', '380');
  await draft.fill('Review the quarterly forecast with the design team');
  await drag(-100);
  await expect.poll(() => width(pane)).toBe(480);
  await page.mouse.up();
  await expect(draft).toHaveValue('Review the quarterly forecast with the design team');
  expect(await width(page.getByTestId('wide-sidebar'))).toBe(232);
  const month = page.getByTestId('cal-ym');
  const before = await month.innerText();
  await grip.press('ArrowLeft');
  await expect.poll(() => width(pane)).toBe(496);
  await expect(month).toHaveText(before);
  await grip.press('ArrowRight');
  await expect.poll(() => width(pane)).toBe(480);

  // Simulate a system interruption using the browser's actual pointer ID.
  await grip.evaluate(el => el.addEventListener('gotpointercapture', e => {
    el.setAttribute('data-pointer', String((e as PointerEvent).pointerId));
  }, { once: true }));
  await drag(-60);
  await expect.poll(() => width(pane)).toBe(540);
  await grip.evaluate(el => el.releasePointerCapture(Number(el.getAttribute('data-pointer'))));
  await page.mouse.move(300, 120);
  await page.mouse.up();
  await expect.poll(() => width(pane)).toBe(480);
  await page.reload();
  await expect(grip).toHaveAttribute('aria-valuenow', '480');
  await page.getByTestId('tab-reminders').click();
  await expect(pane.getByTestId('quick-dest')).toBeVisible();
  expect(await width(pane)).toBe(480);
  await drag(-450);
  await page.mouse.up();
  await expect.poll(() => width(page.getByTestId('wide-main'))).toBe(400);
  await page.setViewportSize({ width: 1180, height: 800 });
  await expect.poll(() => width(pane)).toBe(548);
  await page.setViewportSize(WIDE);
  await expect.poll(() => width(pane)).toBe(648);
  await drag(400);
  await page.mouse.up();
  await expect.poll(() => width(pane)).toBe(340);
  const row = (await pane.getByTestId('quick-kind').boundingBox())!;
  const submit = (await pane.getByTestId('quick-add-go').boundingBox())!;
  expect(Math.abs(row.y - submit.y), 'destination and Add still fit beside the kind picker').toBeLessThan(8);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await grip.dblclick();
  await expect.poll(() => width(pane)).toBe(380);
  await page.getByTestId('tab-notes').click();
  await expect.poll(() => width(pane), 'Notes has the pane at the same width').toBe(380);
  await page.getByTestId('tab-habits').click();
  await expect(grip).toHaveCount(0);
});
