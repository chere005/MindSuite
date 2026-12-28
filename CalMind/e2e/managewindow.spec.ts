import { expect, test, type Locator, type Page } from '@playwright/test';
import { enroll, uniqueUser } from './account';
import { navRow, seedAhead, seedManage, seedNavigator } from './navhelpers';
import { day, partnerOf } from './partner';
import { enterQuick, signup } from './panehelpers';

/** "Reminders and calendars", the rows and lists that open it, and how menus and windows answer the keyboard and mouse. */
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SIZES = [['wide', WIDE], ['phone', PHONE]] as const;

const modal = (page: Page) => page.locator('[aria-modal="true"]');
const win = (page: Page) => page.getByTestId('manage-window');
const list = (page: Page) => page.getByTestId('mgr-default-reminders');
const calendar = (page: Page) => page.getByTestId('mgr-default-calendars');
const folderRow = (page: Page, name: string) => page.getByTestId('mgr-row').filter({ hasText: name });
const calendarRow = (page: Page, name: string) => page.getByTestId('mgr-cal-row').filter({ hasText: name });
const go = (page: Page, tab: string) => page.getByTestId(`tab-${tab}`).click();
async function openWindow(page: Page, column: 'reminders' | 'calendars' = 'reminders') {
  await go(page, 'reminders');
  await page.getByTestId('pick-reminders').click();
  await page.getByTestId(`manage-${column}-row`).click();
  await expect(win(page)).toBeVisible();
}
/** What has the keyboard: its test id or name, '' for nothing. */
const held = (page: Page) => page.evaluate(() => {
  const el = document.activeElement;
  return !el || el === document.body ? '' : el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.tagName;
});
const center = async (at: Locator) => { const b = (await at.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
/** An option of an open list. */
const option = (page: Page, name: string | RegExp) => modal(page).last().getByRole('button', { name, exact: typeof name === 'string' });

for (const [size, viewport] of SIZES) {
  test.describe(size, () => {
    test.use({ viewport });

    test('each rainbow menu ends in its manage rows, and its boxes have names, states and Space', async ({ page }) => {
      await signup(page);
      for (const [tab, pick, rows] of [
        ['reminders', 'pick-reminders', ['Manage reminders…', 'Manage calendars…']],
        ['calendar', 'pick-calendar', ['Manage calendars…', 'Manage reminders…']],
        ['notes', 'pick-notes', ['Manage folders…']],
      ] as const) {
        await go(page, tab);
        await page.getByTestId(pick).click();
        await expect(modal(page).getByText(/^Manage /)).toHaveText([...rows]);
        await page.keyboard.press('Escape');
        await expect(modal(page), 'Escape at once').toHaveCount(0);
        await expect(page.getByTestId(pick)).toBeFocused();
      }
      await go(page, 'calendar');
      await page.getByTestId('pick-calendar').click();
      const box = page.getByRole('checkbox', { name: 'Show Personal' });
      await expect(box).toBeChecked();
      await box.focus();
      await page.keyboard.press('Space');
      await expect(box).not.toBeChecked();
      await expect(page.getByRole('checkbox', { name: 'Show all calendars' })).not.toBeChecked();
      await page.keyboard.press('Space');
      await expect(box).toBeChecked();
      await expect(modal(page)).toHaveCount(1);
    });

    test('the window opens at the column asked for and hands the focus back however it closes', async ({ page }) => {
      await signup(page);
      for (const [tab, pick, row, focus] of [
        ['reminders', 'pick-reminders', 'manage-reminders-row', list(page)],
        ['reminders', 'pick-reminders', 'manage-calendars-row', calendar(page)],
        ['calendar', 'pick-calendar', 'manage-calendars-row', calendar(page)],
        ['calendar', 'pick-calendar', 'manage-reminders-row', list(page)],
      ] as const) {
        await go(page, tab);
        // By keyboard: the menu takes Tab, and Enter on its row does not press what opens under it.
        await page.getByTestId(pick).focus();
        await page.keyboard.press('Enter');
        await expect(modal(page)).toHaveCount(1);
        await page.keyboard.press('Tab');
        expect(await modal(page).evaluate((m) => m.contains(document.activeElement)), 'Tab goes into the menu').toBe(true);
        await page.getByTestId(row).focus();
        await page.keyboard.press('Enter');
        await expect(win(page)).toBeVisible();
        await expect(page.getByText('Reminders and calendars', { exact: true })).toBeVisible();
        await expect(focus).toBeFocused();
        await expect(focus).toBeInViewport({ ratio: 1 });
        await page.waitForTimeout(150);
        await expect(modal(page), 'only the window').toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(win(page)).toHaveCount(0);
        await expect(page.getByTestId(pick)).toBeFocused();
      }
      for (const close of [
        () => page.getByTestId('remfolders-done').click(),
        () => page.getByTestId('mgr-close').click(),
        () => page.mouse.click(4, viewport.height / 2),
      ]) {
        await openWindow(page);
        await close();
        await expect(win(page)).toHaveCount(0);
        await expect(page.getByTestId('pick-reminders')).toBeFocused();
      }
    });

    test('folders: added, renamed, recoloured, set for the calendar, deleted; the Calendar folder keeps its name', async ({ page }) => {
      await signup(page);
      await openWindow(page);
      await expect(page.getByTestId('mgr-row')).toHaveCount(2);
      const permanent = folderRow(page, 'Calendar');
      await expect(permanent.getByTestId('mgr-del')).toHaveCount(0);
      await expect(permanent.getByLabel(/^Rename/)).toHaveCount(0);

      const field = page.getByPlaceholder('New folder');
      await field.fill('Errands');
      await field.press('Enter');
      await expect(field, 'ready for the next').toBeFocused();
      await expect(folderRow(page, 'Errands')).toBeVisible();
      await field.fill('errands');
      await field.press('Enter');
      await expect(page.getByTestId('mgr-error')).toHaveText('that name is taken');
      await expect(page.getByTestId('mgr-row')).toHaveCount(3);

      await page.getByLabel('Rename Errands').click();
      await page.getByLabel('New name for Errands').fill('Shopping trips');
      await page.keyboard.press('Enter');
      await expect(page.getByLabel('Rename Shopping trips'), 'the pencil has the focus again').toBeFocused();
      await page.getByLabel('Rename Shopping trips').click();
      await page.getByLabel('New name for Shopping trips').fill('Never kept');
      await page.keyboard.press('Escape');
      await expect(win(page)).toBeVisible();
      await expect(page.getByLabel('Rename Shopping trips')).toBeFocused();
      await expect(page.getByText('Never kept')).toHaveCount(0);

      const swatch = page.getByTestId('mgr-swatch-Shopping trips');
      await swatch.click();
      const dot = page.getByTestId(/^mgr-swatch-Shopping trips-/).nth(3);
      const hex = (await dot.getAttribute('data-testid'))!.split('-').pop()!;
      await dot.click();
      await expect(swatch).toHaveCSS('background-color', `rgb(${[0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`);
      await expect(swatch).toBeFocused();

      const mode = page.getByTestId('remmode-Shopping trips');
      await mode.click();
      await page.getByTestId('trimode-none').click();
      await expect(mode).toHaveAttribute('aria-label', 'Shopping trips on the calendar: None');
      await expect(mode).toBeFocused();

      // Two presses, by keyboard; the focus lands beside the row that left.
      const del = folderRow(page, 'Shopping trips').getByTestId('mgr-del');
      await del.focus();
      await page.keyboard.press('Enter');
      await expect(del).toHaveAttribute('aria-label', 'Confirm delete Shopping trips');
      await page.keyboard.press('Enter');
      await expect(folderRow(page, 'Shopping trips')).toHaveCount(0);
      expect(await held(page), 'the keyboard is somewhere').not.toBe('');
      expect(await win(page).evaluate((w) => w.contains(document.activeElement))).toBe(true);
    });

    test('calendars: added, renamed, recoloured, reordered, deleted, and a subscribed one', async ({ page }) => {
      const seeded = await seedManage(page, 2);
      await openWindow(page, 'calendars');
      const names = () => page.getByTestId('mgr-cal-row').evaluateAll((rows) => rows.map((r) => r.querySelector('div[dir]:not([data-testid]):not(:first-child)')?.textContent ?? r.textContent));
      await page.getByPlaceholder('New calendar').fill('Trips');
      await page.getByLabel('Add calendar').click();
      await expect(calendarRow(page, 'Trips')).toBeVisible();
      await page.getByLabel('Rename Trips').click();
      await page.getByLabel('New name for Trips').fill('Travel');
      await page.getByPlaceholder('New calendar').click(); // leaving the field keeps the name
      await expect(calendarRow(page, 'Travel')).toBeVisible();
      await page.getByLabel('Color of Travel').click();
      await page.getByLabel('Color 2', { exact: true }).click();
      await expect.poll(async () => (await seeded.have()).some((r) => r.type === 'calendar' && r.payload.name === 'Travel')).toBe(true);

      const before = await page.getByTestId('mgr-cal-row').count();
      const from = await center(calendarRow(page, 'Travel').getByText('≡'));
      const to = await center(page.getByTestId('mgr-cal-row').first());
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x, to.y + 10, { steps: 8 });
      await page.mouse.move(from.x, to.y - 20, { steps: 4 });
      await page.mouse.up();
      await expect(page.getByTestId('mgr-cal-row').first(), String(await names())).toContainText('Travel');

      await calendarRow(page, 'Travel').getByLabel('Delete Travel').click();
      await expect(page.getByTestId('mgr-cal-row')).toHaveCount(before);
      await calendarRow(page, 'Travel').getByLabel('Confirm delete Travel').click();
      await expect(page.getByTestId('mgr-cal-row')).toHaveCount(before - 1);

      const sub = page.getByTestId('mgr-sub-row');
      await sub.getByLabel(/^Rename/).click();
      await sub.getByRole('textbox').fill('Holidays');
      await page.keyboard.press('Enter');
      await expect(sub).toContainText('Holidays');
      await expect(page.getByTestId('calsub-url')).toBeVisible();
      await sub.getByLabel('Delete Holidays').click();
      await sub.getByLabel('Confirm delete Holidays').click();
      await expect(sub).toHaveCount(0);
    });

    test('the default is always shown, is chosen in the window, and drops a choice made for one line', async ({ page }) => {
      test.setTimeout(60_000);
      const { have } = await seedManage(page, 2);
      const wide = size === 'wide';
      const dest = page.getByTestId(wide ? 'quick-dest' : 'add-dest');
      const kind = async (k: 'event' | 'reminder') => {
        if (wide) await page.getByTestId(`quick-kind-${k}`).click();
        else { await go(page, 'add'); await page.getByTestId(`add-kind-${k}`).click(); }
      };
      // Nothing was ever chosen: the window, the tags and the list all say where a new one goes.
      expect((await have()).filter((r) => r.type === 'pref').some((r) => r.payload.defaultSectionId || r.payload.defaultCalendarId)).toBe(false);
      await openWindow(page);
      await expect(list(page)).toContainText('Reminders · General');
      await expect(calendar(page)).toContainText('Personal');
      await expect(page.getByTestId('mgr-default-tag')).toHaveCount(2);
      await expect(folderRow(page, 'Reminders').getByTestId('mgr-default-tag')).toBeVisible();
      await expect(calendarRow(page, 'Personal').getByTestId('mgr-default-tag')).toBeVisible();
      await page.keyboard.press('Escape');

      for (const [k, one, next, was, opener, tagged] of [
        ['reminder', 'Calendar · General', 'Folder 00 · General', 'Reminders · General', list(page), folderRow(page, 'Folder 00')],
        ['event', 'Work and everything the office plans for us', 'Calendar 00', 'Personal', calendar(page), calendarRow(page, 'Calendar 00')],
      ] as const) {
        await kind(k);
        await expect(dest).toContainText(was);
        await dest.click();
        await expect(option(page, `${was}, Default`)).toBeVisible();
        await expect(modal(page).getByText('Default', { exact: true })).toHaveCount(1);
        await option(page, one).click();
        await expect(dest).toContainText(one);
        await expect(dest).toBeFocused();
        // The last row opens the window at this kind's default.
        const change = async () => { await dest.click(); await page.getByText('Change the default…', { exact: true }).click(); await expect(opener).toBeFocused(); };
        await change();
        await opener.click();
        await option(page, next).click();
        await expect(opener).toContainText(next);
        await expect(opener).toBeFocused();
        await expect(tagged.getByTestId('mgr-default-tag')).toBeVisible();
        await expect(page.getByTestId('mgr-default-tag')).toHaveCount(2);
        await page.keyboard.press('Escape');
        await expect(win(page)).toHaveCount(0);
        await expect(dest).toBeFocused();
        await expect(dest, 'the one-off is dropped').toContainText(next);
        // The same default chosen again drops it too.
        await dest.click();
        await option(page, one).click();
        await expect(dest).toContainText(one);
        await change();
        await opener.click();
        await option(page, next).click();
        await page.keyboard.press('Escape');
        await expect(dest).toContainText(next);
        await expect.poll(async () => (await have()).filter((r) => r.type === 'pref').map((r) => (k === 'event' ? r.payload.defaultCalendarId : r.payload.defaultSectionId)).filter(Boolean)).toContain(k === 'event' ? 'mwcalendar00' : 'mwsection00');
      }
      // What is added goes there.
      if (wide) {
        await kind('reminder');
        await page.getByTestId('quick-add').fill('Filed by default');
        await enterQuick(page.getByTestId('quick-add'));
      } else {
        await kind('reminder');
        await page.getByTestId('add-text').fill('Filed by default');
        await page.getByText('Done', { exact: true }).click();
      }
      await expect.poll(async () => (await have()).find((r) => r.payload.text === 'Filed by default')?.payload.sectionId).toBe('mwsection00');
    });

    test('a note\'s list changes its default in the notes folder manager', async ({ page }) => {
      await signup(page);
      const dest = page.getByTestId(size === 'wide' ? 'quick-dest' : 'add-dest');
      if (size === 'wide') await go(page, 'notes');
      else { await go(page, 'add'); await page.getByTestId('add-kind-note').click(); }
      await dest.click();
      await page.getByText('Change the default…', { exact: true }).click();
      await expect(modal(page)).toHaveCount(1);
      await expect(page.getByPlaceholder('New folder')).toBeVisible();
      await expect(win(page)).toHaveCount(0);
      await modal(page).getByText('Done', { exact: true }).click();
      await expect(modal(page)).toHaveCount(0);
      await expect(dest).toBeFocused();
    });

    test('Escape closes the innermost thing first, and a press elsewhere closes a menu and not the window', async ({ page }) => {
      await signup(page);
      await openWindow(page);
      const mode = page.getByTestId('remmode-Reminders');
      const swatch = page.getByTestId('mgr-swatch-Reminders');
      const inside: [Locator, Locator][] = [[mode, page.getByTestId('trimode-dated')], [swatch, page.getByTestId(/^mgr-swatch-Reminders-/).first()], [list(page), option(page, 'Calendar · General')]];
      for (const [opener, content] of inside) {
        await opener.click();
        await expect(content).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(content).toHaveCount(0);
        await expect(win(page)).toBeVisible();
        await expect(opener).toBeFocused();
      }
      await mode.click();
      await page.getByText('Reminders and calendars', { exact: true }).click();
      await expect(page.getByTestId('trimode-dated')).toHaveCount(0);
      await mode.click();
      await page.getByPlaceholder('New folder').focus();
      await expect(page.getByTestId('trimode-dated')).toHaveCount(0);
      await mode.click();
      await page.mouse.click(4, viewport.height / 2);
      await expect(page.getByTestId('trimode-dated')).toHaveCount(0);
      await expect(win(page), 'the first press outside only closed the menu').toBeVisible();
      await page.keyboard.press('Escape');
      await expect(win(page)).toHaveCount(0);
    });

    test('Tab stays in the window, both ways, and using it scrolls neither it nor the page', async ({ page }) => {
      test.setTimeout(60_000);
      await seedManage(page);
      await openWindow(page);
      const inside = () => page.evaluate(() => document.querySelector('[aria-modal="true"]')!.contains(document.activeElement));
      const first = await held(page);
      let back = false;
      for (let i = 0; i < 160 && !back; i++) { await page.keyboard.press('Tab'); expect(await inside(), `Tab ${i + 1}`).toBe(true); back = (await held(page)) === first; }
      expect(back, 'Tab comes round to where it began').toBe(true);
      for (let i = 0; i < 5; i++) { await page.keyboard.press('Shift+Tab'); expect(await inside(), `Shift+Tab ${i + 1}`).toBe(true); }

      const tops = () => page.evaluate(() => [scrollY, ...[...document.querySelectorAll('*')].filter((el) => getComputedStyle(el).overflowY === 'auto' && el.scrollHeight > el.clientHeight + 1).map((el) => el.scrollTop)]);
      const row = folderRow(page, 'Folder 08');
      await row.scrollIntoViewIfNeeded();
      for (const act of [
        async () => { await page.getByTestId('remmode-Folder 08').click(); await page.getByTestId('trimode-dated').click(); },
        async () => { await page.getByTestId('mgr-swatch-Folder 08').click(); await page.getByTestId(/^mgr-swatch-Folder 08-/).nth(1).click(); },
        async () => { await page.getByLabel('Rename Folder 08').click(); await page.keyboard.press('Enter'); },
        async () => { await page.getByTestId('remmode-Folder 08').click(); await page.keyboard.press('Escape'); },
      ]) {
        const was = await tops();
        await act();
        expect(await tops()).toEqual(was);
      }
    });

    test('a double-click opens or closes one thing and presses nothing that came under it', async ({ page }) => {
      await seedManage(page, 6);
      await go(page, 'reminders');
      const twice = async (at: Locator) => { const p = await center(at); await page.mouse.dblclick(p.x, p.y); await page.waitForTimeout(100); };
      await twice(page.getByTestId('pick-reminders'));
      await expect(modal(page), 'the rainbow menu').toHaveCount(1);
      await expect(page.getByTestId('manage-reminders-row')).toBeVisible();
      await page.waitForTimeout(500);
      await twice(page.getByTestId('manage-reminders-row'));
      await expect(win(page)).toBeVisible();
      await expect(modal(page)).toHaveCount(1);
      await page.waitForTimeout(500);
      await twice(list(page));
      await expect(modal(page), 'its list').toHaveCount(2);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      const address = page.url();
      await twice(page.getByTestId('remfolders-done'));
      await expect(modal(page), 'and nothing opened on the page').toHaveCount(0);
      expect(page.url()).toBe(address);
      if (size === 'phone') await go(page, 'add');
      await page.waitForTimeout(500);
      await twice(page.getByTestId(size === 'wide' ? 'quick-dest' : 'add-dest'));
      await expect(modal(page), 'the destination list').toHaveCount(1);
    });

    test('the backdrop closes the window only when pressed and let go there', async ({ page }) => {
      await signup(page);
      await openWindow(page);
      const title = await center(page.getByText('Reminders and calendars', { exact: true }));
      const out = { x: 4, y: viewport.height / 2 };
      for (const [a, b] of [[title, out], [out, title]] as const) {
        await page.mouse.move(a.x, a.y);
        await page.mouse.down();
        await page.mouse.move(b.x, b.y, { steps: 4 });
        await page.mouse.up();
        await page.waitForTimeout(600);
        await expect(win(page)).toBeVisible();
      }
      await page.mouse.click(out.x, out.y);
      await expect(win(page)).toHaveCount(0);
    });

    test('many folders and calendars with long names stay inside the window, and it inside the screen', async ({ page }) => {
      const { have } = await seedManage(page);
      expect((await have()).filter((r) => r.type === 'calendar').length).toBeGreaterThan(12);
      await openWindow(page);
      const box = (await win(page).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(8);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height - 8);
      await expect(page.getByTestId('remfolders-done')).toBeInViewport({ ratio: 1 });
      const wrong = await win(page).evaluate((w) => {
        const said: string[] = [];
        const card = w.getBoundingClientRect();
        for (const row of w.querySelectorAll('[data-testid="mgr-row"], [data-testid="mgr-cal-row"], [data-testid="mgr-sub-row"]')) {
          const r = row.getBoundingClientRect();
          if (r.left < card.left || r.right > card.right) said.push(`outside: ${row.textContent}`);
          const parts = [...row.children].map((c) => c.getBoundingClientRect());
          parts.forEach((p, i) => { if (i > 0 && p.left < parts[i - 1]!.right - 0.5) said.push(`overlap: ${row.textContent} at ${i}`); if (p.top < r.top - 0.5 || p.bottom > r.bottom + 0.5) said.push(`too tall: ${row.textContent} at ${i}`); });
        }
        for (const el of w.querySelectorAll('*')) if (getComputedStyle(el).overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1 && el.tagName !== 'INPUT') said.push(`wider than its box: ${el.getAttribute('data-testid') ?? el.textContent?.slice(0, 40)}`);
        return said;
      });
      expect(wrong).toEqual([]);
      if (size === 'wide') {
        // Each column scrolls by itself.
        const top = (id: string) => page.getByTestId(id).evaluate((el) => el.scrollTop);
        await page.getByTestId('manage-reminders').hover();
        await page.mouse.wheel(0, 300);
        await expect.poll(() => top('manage-reminders')).toBeGreaterThan(100);
        expect(await top('manage-calendars')).toBe(0);
      }
      // The last thing in it can be reached, and a menu at the foot of a column is whole.
      await page.getByTestId('mgr-sub-row').scrollIntoViewIfNeeded();
      await expect(page.getByTestId('mgr-sub-row')).toBeInViewport({ ratio: 1 });
      const mode = page.getByTestId('remmode-Folder 13');
      await mode.scrollIntoViewIfNeeded();
      await mode.click();
      for (const m of ['all', 'dated', 'none']) await expect(page.getByTestId(`trimode-${m}`)).toBeInViewport({ ratio: 1 });
    });
  });
}

test('a partner\'s folders and calendars are coloured and set for the calendar here, and not renamed or deleted', async ({ browser, page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(WIDE);
  const user = uniqueUser('mwp');
  await enroll(page, user);
  await partnerOf(browser, page, user, [{ text: 'Recital', date: day(3) }]);
  await page.reload();
  await go(page, 'reminders');
  await expect(async () => { await page.getByTestId('pick-reminders').click(); await expect(page.getByTestId('pick-shared-Reminders')).toBeVisible({ timeout: 2_000 }); }).toPass({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  await openWindow(page);
  await expect(page.getByText('Shared with me', { exact: true })).toHaveCount(2);
  await page.getByTestId('shared-swatch-Reminders').click();
  const dot = page.getByTestId(/^shared-swatch-Reminders-/).nth(2);
  const hex = (await dot.getAttribute('data-testid'))!.split('-').pop()!;
  await dot.click();
  await expect(page.getByTestId('shared-swatch-Reminders')).toHaveCSS('background-color', `rgb(${[0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`);
  const theirs = page.getByTestId('manage-reminders').getByTestId('remmode-Reminders').last();
  await theirs.click();
  await page.getByTestId('trimode-none').click();
  await expect(theirs).toHaveAttribute('aria-label', 'Reminders on the calendar: None');
  await expect(page.getByTestId('manage-reminders').getByTestId('remmode-Reminders').first(), 'mine is another one').toHaveAttribute('aria-label', /: (All|Dated)$/);
  await expect(page.getByLabel('Rename Reminders')).toHaveCount(1);
  await expect(page.getByLabel('Rename Personal')).toHaveCount(1);
  await expect(page.getByLabel('Color of Personal')).toHaveCount(2);
});

test('the sidebar follows the window at once: a folder and a calendar renamed, recoloured, hidden and deleted', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize(WIDE);
  await seedNavigator(page);
  await openWindow(page);
  await page.getByLabel('Rename Travel').click();
  await page.getByLabel('New name for Travel').fill('Journeys');
  await page.keyboard.press('Enter');
  await expect(navRow(page, 'nav-folder', 'Journeys')).toHaveCount(1);
  await expect(navRow(page, 'nav-folder', 'Travel')).toHaveCount(0);
  await folderRow(page, 'Journeys').getByTestId('mgr-del').click();
  await folderRow(page, 'Journeys').getByTestId('mgr-del').click();
  await expect(navRow(page, 'nav-folder', 'Journeys')).toHaveCount(0);
});

test('and the Calendar\'s, where events are listed by calendar', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize(WIDE);
  await seedAhead(page);
  await page.getByTestId('nav-by-calendar').click();
  const group = (name: string) => navRow(page, 'nav-folder', name);
  await expect(group('Personal')).toHaveCount(1);
  await page.getByTestId('pick-calendar').click();
  await page.getByTestId('manage-calendars-row').click();
  await page.getByLabel('Rename Personal').click();
  await page.getByLabel('New name for Personal').fill('Family');
  await page.keyboard.press('Enter');
  await expect(group('Family')).toHaveCount(1);
  await expect(group('Personal')).toHaveCount(0);
  const fills = () => page.getByTestId('wide-navigator').evaluate((nav) => [...nav.querySelectorAll('*')].map((el) => getComputedStyle(el).backgroundColor + getComputedStyle(el).color));
  const was = await fills();
  await page.getByLabel('Color of Family').click();
  await page.getByLabel('Color 5', { exact: true }).click();
  await expect.poll(async () => JSON.stringify(await fills()) !== JSON.stringify(was)).toBe(true);
  await page.getByTestId('remfolders-done').click();
  await page.getByTestId('pick-calendar').click();
  await page.getByTestId('calbox-Family').click();
  await expect(group('Family')).toHaveCount(0);
  await page.getByTestId('calbox-Family').click();
  await expect(group('Family')).toHaveCount(1);
  await page.getByTestId('manage-calendars-row').click();
  await page.getByLabel('Delete Family').click();
  await page.getByLabel('Confirm delete Family').click();
  await expect(group('Family')).toHaveCount(0);
});

test('a menu answers an Escape pressed the moment it is drawn, and so does the window', async ({ page }) => {
  await signup(page);
  await go(page, 'calendar');
  // Clicked and Escape let go in one turn of the page's loop, before the Modal's own listener is there.
  const quick = (opener: string) => page.evaluate(async (id) => {
    const at = (x: string) => document.querySelector<HTMLElement>(`[data-testid="${x}"]`)!;
    const open = () => document.querySelectorAll('[aria-modal="true"]').length;
    const before = open();
    at(id).click();
    while (open() === before) await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });
    window.document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }));
    await new Promise((r) => setTimeout(r, 100));
    return open();
  }, opener);
  for (let i = 0; i < 5; i++) expect(await quick('pick-calendar')).toBe(0);
  await page.getByTestId('pick-calendar').click();
  await page.getByTestId('manage-calendars-row').click();
  for (let i = 0; i < 3; i++) expect(await quick('mgr-default-calendars'), 'only the list closes').toBe(1);
});

test('Escape in a menu leaves the page\'s edit mode alone, and the window stays through a change of layout', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await signup(page);
  await go(page, 'reminders');
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('rem-add-field').fill('Hold me');
  await page.getByTestId('rem-add-field').press('Enter');
  const row = page.getByTestId('rem-row').filter({ hasText: 'Hold me' });
  const at = await center(row.getByText('Hold me'));
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.mouse.up();
  await expect(page.getByTestId('rem-pencil').first()).toBeVisible();
  await page.getByTestId('pick-reminders').click();
  await page.keyboard.press('Escape');
  await expect(modal(page)).toHaveCount(0);
  await expect(page.getByTestId('rem-pencil').first(), 'still editing').toBeVisible();

  await openWindow(page);
  await page.getByPlaceholder('New folder').fill('Half typed');
  await page.setViewportSize(WIDE);
  await expect(win(page)).toBeVisible();
  await expect(page.getByPlaceholder('New folder')).toHaveValue('Half typed');
  await page.setViewportSize(PHONE);
  await expect(page.getByPlaceholder('New folder')).toHaveValue('Half typed');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pick-reminders')).toBeFocused();
});
