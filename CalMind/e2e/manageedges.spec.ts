import { expect, test, type Locator, type Page } from '@playwright/test';
import { bearer, enroll, signIn, uniqueUser } from './account';
import { seedManage } from './navhelpers';
import { day, partnerOf, sync, type Rec } from './partner';
import { signup } from './panehelpers';

/** The manage window where it was wrong: its last rows, its lists by keyboard, a name half typed, an armed cross, and what a deleted thing leaves behind. */
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SIZES = [['wide', WIDE], ['phone', PHONE]] as const;

const modal = (page: Page) => page.locator('[aria-modal="true"]').last();
const win = (page: Page) => page.getByTestId('manage-window');
const folderRow = (page: Page, name: string) => page.getByTestId('mgr-row').filter({ hasText: name });
const calendarRow = (page: Page, name: string) => page.getByTestId('mgr-cal-row').filter({ hasText: name });
async function openWindow(page: Page, column: 'reminders' | 'calendars' = 'reminders') {
  await page.getByTestId('tab-reminders').click();
  await page.getByTestId('pick-reminders').click();
  await page.getByTestId(`manage-${column}-row`).click();
  await expect(win(page)).toBeVisible();
}
/** A new account with its first records on the server, and a way to write more. */
async function account(page: Page) {
  const user = uniqueUser('me');
  await enroll(page, user);
  const token = await bearer(page.request, user);
  const have = () => sync(page, token, []);
  await expect.poll(async () => { const all = await have(); return all.some((r) => r.type === 'calendar') && all.some((r) => r.type === 'folder' && r.payload.app === 'notes') && all.some((r) => r.type === 'section'); }, { timeout: 20_000 }).toBe(true);
  return { user, have, write: (recs: Omit<Rec, 'updated'>[]) => sync(page, token, recs.map((r) => ({ ...r, updated: Date.now() }))) };
}
const folder = (id: string, name: string, app = 'reminders') => [
  { id, type: 'folder', payload: { name, color: '#7dc2ed', ord: `z${id}`, app } },
  { id: `${id}s`, type: 'section', payload: { name: 'General', folderId: id, ord: 'a0' } },
];
const reload = async (page: Page) => { await page.reload(); await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 }); };
const prefs = async (have: () => Promise<Rec[]>, app: string) => (await have()).find((r) => r.id === `prefs_${app}`)?.payload ?? {};

/** Clicks the middle of it with the mouse, and says what was there instead when something covers it. */
async function pressMiddle(page: Page, at: Locator) {
  await expect(at).toBeVisible();
  const b = (await at.boundingBox())!;
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  const over = await at.evaluate((el, [x, y]) => { const top = document.elementFromPoint(x!, y!); return top && el.contains(top) ? '' : `covered by "${top?.textContent?.slice(0, 40) ?? 'nothing'}"`; }, [x, y]);
  await page.mouse.click(x, y);
  return over;
}

const WORDS = { all: 'All', dated: 'Dated', none: 'None' } as const;
/** All, Dated and None on each of the column's last three rows, at every width. */
async function everyMode(page: Page, have: () => Promise<Rec[]>, rows: number) {
  for (const [w, order] of [[1440, ['none', 'dated', 'all']], [1180, ['none', 'all', 'dated']], [1000, ['all', 'dated', 'none']], [390, ['none', 'dated', 'all']]] as const) {
    await page.setViewportSize({ width: w, height: w === 390 ? 844 : 900 });
    await openWindow(page);
    const buttons = page.getByTestId('manage-reminders').getByTestId(/^remmode-/);
    await expect(buttons).toHaveCount(rows);
    for (let i = Math.max(0, rows - 3); i < rows; i++) {
      const button = buttons.nth(i);
      for (const m of order) {
        const where = `${w} px, row ${i + 1} of ${rows}, ${WORDS[m]}`;
        await button.scrollIntoViewIfNeeded();
        await button.click();
        expect(await pressMiddle(page, page.getByTestId(`trimode-${m}`)), where).toBe('');
        await expect(button, where).toHaveAttribute('aria-label', new RegExp(`: ${WORDS[m]}$`));
      }
    }
    await expect.poll(async () => Object.values((await prefs(have, 'calendar')).folderModes ?? {}), { message: `stored at ${w} px`, timeout: 15_000 }).toEqual(Array(Math.min(3, rows)).fill(order[2]));
    // The colours of the last row lie over what follows it too.
    const swatch = page.getByTestId('manage-reminders').getByTestId(/^(mgr|shared)-swatch-[^-]+$/).last();
    await swatch.click();
    const dots = page.getByTestId('manage-reminders').getByTestId(/^(mgr|shared)-swatch-[^-]+-[0-9a-f]+$/);
    for (const dot of await dots.all()) {
      const over = await dot.evaluate((el) => { const b = el.getBoundingClientRect(); const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return top === el ? '' : `covered by "${top?.textContent?.slice(0, 40)}"`; });
      expect(over, `a colour at ${w} px`).toBe('');
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(win(page)).toHaveCount(0);
  }
}

test('All, Dated and None can each be clicked on every row of a new account, at every width', async ({ page }) => {
  test.setTimeout(120_000);
  const { have } = await account(page);
  await everyMode(page, have, 2);
});

test('and on the last three rows with five folders and a partner\'s, whose row is the last', async ({ browser, page }) => {
  test.setTimeout(240_000);
  const { user, have, write } = await account(page);
  await partnerOf(browser, page, user, [{ text: 'Recital', date: day(3) }]);
  await write(['One', 'Two', 'Three'].flatMap((n) => folder(`me${n}`, n)));
  await reload(page);
  await page.getByTestId('tab-reminders').click();
  await expect(async () => { await page.getByTestId('pick-reminders').click(); await expect(page.getByTestId('pick-shared-Reminders')).toBeVisible({ timeout: 2_000 }); }).toPass({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  await everyMode(page, have, 6);
});

/** What is wrong with the stop the keyboard is on: nothing to call it by, or it is the backdrop or a card and not a control. */
const badStop = (page: Page) => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null;
  if (!el || el === document.body) return 'the page has the focus';
  const name = (el.getAttribute('aria-label') ?? el.getAttribute('placeholder') ?? el.textContent ?? '').trim();
  const b = el.getBoundingClientRect();
  const what = `${el.tagName} ${el.dataset.testid ?? ''} ${Math.round(b.width)}x${Math.round(b.height)}`;
  if (name === '' && !el.dataset.testid?.startsWith('fold-') && el.getAttribute('role') !== 'checkbox') return `no name: ${what}`;
  if (el.dataset.testid === 'manage-backdrop' || b.width >= innerWidth || el.querySelector('button, input, [tabindex]')) return `not a control: ${what}`;
  return '';
});

/** What a click on the middle of each of these would miss: off the screen, or under something else. */
const missed = (all: Locator) => all.evaluateAll((els) => els.map((el) => {
  const b = el.getBoundingClientRect();
  const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
  const name = (el as HTMLElement).dataset.testid ?? el.getAttribute('aria-label') ?? el.textContent!;
  return b.top < 0 || b.bottom > innerHeight || b.left < 0 || b.right > innerWidth ? `${name} is off the screen` : top && el.contains(top) ? '' : `${name} is covered by "${top?.textContent?.slice(0, 30)}"`;
}).filter(Boolean));

for (const [size, viewport] of SIZES) {
  test.describe(size, () => {
    test.use({ viewport });

    test('the default lists open on their current row, and Tab only ever stops at a control', async ({ page }) => {
      test.setTimeout(120_000);
      await seedManage(page, 2);
      await openWindow(page);
      for (const id of ['mgr-default-reminders', 'mgr-default-calendars']) {
        for (const how of ['Enter', 'Space', 'click'] as const) {
          const opener = page.getByTestId(id);
          if (how === 'click') await opener.click(); else { await opener.focus(); await page.keyboard.press(how); }
          const current = modal(page).locator('[aria-current="true"]');
          await expect(current).toBeFocused();
          await page.waitForTimeout(250);
          await expect(current, `${id} by ${how}, once everything has settled`).toBeFocused();
          const options = await modal(page).getByRole('button').count();
          for (let i = 0; i < options + 2; i++) { await page.keyboard.press('Tab'); expect(await badStop(page), `${id}, Tab ${i + 1}`).toBe(''); }
          await page.keyboard.press('Escape');
          await expect(opener).toBeFocused();
        }
      }
      await page.getByTestId('remfolders-done').focus();
      for (let i = 0; i < 3; i++) { await page.keyboard.press('Tab'); expect(await badStop(page), `after Done, Tab ${i + 1}`).toBe(''); }
      await page.keyboard.press('Escape');
      for (const tab of ['reminders', 'calendar', 'notes', 'habits']) {
        await page.getByTestId(`tab-${tab}`).click();
        await page.getByTestId(`pick-${tab}`).click();
        const stops = await modal(page).locator('button, [tabindex="0"]').count();
        for (let i = 0; i < stops + 2; i++) { await page.keyboard.press('Tab'); expect(await badStop(page), `the ${tab} menu, Tab ${i + 1}`).toBe(''); }
        await page.keyboard.press('Escape');
        await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
      }
    });

    test('a long name with no spaces stays inside every list and menu, and the Default tag beside it is whole', async ({ page }) => {
      const { write } = await account(page);
      const long = 'Wolfeschlegelsteinhausenbergerdorff'.repeat(3);
      await write([
        ...folder('melong', long), ...folder('melongn', long, 'notes'),
        { id: 'melongc', type: 'calendar', payload: { name: long, color: '#f0b429', ord: 'z' } },
        { id: 'prefs_reminders', type: 'pref', payload: { defaultSectionId: 'melongs' } },
        { id: 'prefs_notes', type: 'pref', payload: { defaultSectionId: 'melongns' } },
        { id: 'prefs_calendar', type: 'pref', payload: { defaultCalendarId: 'melongc' } },
      ]);
      await reload(page);
      const inside = async (where: string, tag: boolean) => {
        await expect(modal(page).getByText(new RegExp(long)).first(), where).toBeVisible();
        const wrong = await modal(page).evaluate((m) => {
          const words = [...m.querySelectorAll<HTMLElement>('div[dir], span')].filter((el) => el.textContent);
          let card: HTMLElement = words[0]!;
          while (parseFloat(getComputedStyle(card).borderTopLeftRadius) < 12 || card.getBoundingClientRect().width < 200) card = card.parentElement!;
          const c = card.getBoundingClientRect();
          return words.filter((el) => { const b = el.getBoundingClientRect(); return b.left < c.left || b.right > c.right || el.scrollWidth > el.clientWidth + 1; }).map((el) => el.textContent!.slice(0, 30));
        });
        expect(wrong, where).toEqual([]);
        if (!tag) return;
        const word = modal(page).getByText('Default', { exact: true });
        await expect(word, where).toHaveCount(1);
        await word.scrollIntoViewIfNeeded();
        await expect(word, where).toBeInViewport({ ratio: 1 });
      };
      for (const tab of ['reminders', 'calendar', 'notes']) {
        await page.getByTestId(`tab-${tab}`).click();
        await page.getByTestId(`pick-${tab}`).click();
        await inside(`the ${tab} menu`, false);
        await page.keyboard.press('Escape');
      }
      for (const kind of ['event', 'reminder', 'note']) {
        if (size === 'wide') await page.getByTestId(`tab-${kind === 'event' ? 'calendar' : `${kind}s`}`).click();
        else { await page.getByTestId('tab-add').click(); await page.getByTestId(`add-kind-${kind}`).click(); }
        await page.getByTestId(size === 'wide' ? 'quick-dest' : 'add-dest').click();
        await inside(`the list for a new ${kind}`, true);
        await page.keyboard.press('Escape');
      }
      await openWindow(page);
      for (const id of ['mgr-default-reminders', 'mgr-default-calendars']) {
        await page.getByTestId(id).click();
        await inside(id, false);
        await page.keyboard.press('Escape');
      }
    });

    test('a name being typed is kept by another pencil, its own, Done and ×, and only Escape drops it', async ({ page }) => {
      test.setTimeout(90_000);
      const { have } = await seedManage(page, 3);
      let n = 0;
      for (const [column, from, other, type] of [['reminders', 'Folder 00', 'Folder 02', 'folder'], ['calendars', 'Calendar 00', 'Calendar 02', 'calendar']] as const) {
        let name: string = from;
        for (const [how, leave] of [
          ['another pencil', () => page.getByLabel(`Rename ${other}`).click()],
          ['its own pencil', () => page.getByLabel(`Rename ${name}`).click()],
          ['Done', () => page.getByTestId('remfolders-done').click()],
          ['×', () => page.getByTestId('mgr-close').click()],
          ['the backdrop', () => page.mouse.click(4, viewport.height / 2)],
        ] as const) {
          if (await win(page).count() === 0) await openWindow(page, column);
          await page.getByLabel(`Rename ${name}`).click();
          const next = `Typed ${++n}`;
          await page.getByLabel(`New name for ${name}`).fill(next);
          await leave();
          if (how === 'another pencil') await expect(page.getByLabel(`New name for ${other}`), 'which now types there').toBeFocused();
          else if (how === 'its own pencil') await expect(page.getByLabel(`Rename ${next}`)).toBeFocused();
          else await expect(win(page), how).toHaveCount(0);
          await expect.poll(async () => (await have()).some((r) => r.type === type && r.payload.name === next), { message: `${type}, ${how}` }).toBe(true);
          name = next;
        }
      }
      // A name that cannot be kept says so instead of leaving with the window.
      await openWindow(page);
      await page.getByLabel('Rename Folder 02').click();
      await page.getByLabel('New name for Folder 02').fill('calendar');
      await page.getByTestId('remfolders-done').click();
      await expect(page.getByTestId('mgr-error')).toHaveText('that name is taken');
      await expect(win(page)).toBeVisible();
      // The same name in other capitals is its own.
      await page.getByLabel('Rename Folder 02').click();
      await page.getByLabel('New name for Folder 02').fill('FOLDER 02');
      await page.keyboard.press('Enter');
      await expect(page.getByLabel('Rename FOLDER 02')).toBeVisible();
    });

    test('the keys and the wheel leave the page behind the window alone', async ({ page }) => {
      await seedManage(page, 14);
      await page.getByTestId('tab-calendar').click();
      const days = () => page.getByTestId('cal-cell').evaluateAll((all) => all.map((c) => c.textContent!.match(/^\d+/)?.[0]).join(' '));
      const was = await days();
      await page.getByTestId('pick-calendar').click();
      await page.getByTestId('manage-calendars-row').click();
      await expect(win(page)).toBeVisible();
      for (const at of [page.getByTestId('mgr-default-calendars'), page.getByTestId('mgr-close')]) {
        await at.focus();
        for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowUp', 'PageUp']) await page.keyboard.press(key);
      }
      for (const [x, y] of [[4, viewport.height / 2], [viewport.width / 2, viewport.height / 2]] as const) {
        await page.mouse.move(x, y);
        for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 2_000);
      }
      await page.waitForTimeout(500);
      expect(await days()).toBe(was);
      // The same key does move it once the window has gone.
      await page.keyboard.press('Escape');
      await expect(win(page)).toHaveCount(0);
      await page.keyboard.press('ArrowLeft');
      await expect.poll(days).not.toBe(was);
    });

    test('so it is in the windows for Notes\' folders and for Habits\' sections', async ({ page }) => {
      test.setTimeout(120_000);
      const { have, write } = await account(page);
      const section = (id: string, name: string) => ({ id, type: 'habitsection', payload: { name, color: '#7dc2ed', ord: `z${id}` } });
      await write([...['Ant', 'Bee', 'Cat'].flatMap((n) => folder(`me${n}`, n, 'notes')), ...['Ant', 'Bee', 'Cat'].map((n) => section(`mehs${n}`, n))]);
      await reload(page);
      for (const [app, row, type] of [['notes', 'Manage folders…', 'folder'], ['habits', 'Manage sections…', 'habitsection']] as const) {
        const open = async () => {
          await page.getByTestId(`tab-${app}`).click();
          await page.getByTestId(`pick-${app}`).click();
          await modal(page).getByText(row, { exact: true }).click();
          await expect(modal(page).getByText('Cat', { exact: true })).toBeVisible();
        };
        // The seeded ones are the last three.
        const pencil = async (i: number) => modal(page).getByLabel('Edit', { exact: true }).nth(await modal(page).getByLabel('Edit', { exact: true }).count() - 3 + i);
        const field = modal(page).locator('input:focus');
        const done = () => modal(page).getByText('Done', { exact: true }).click();
        const backdrop = () => page.mouse.click(4, viewport.height / 2);
        const gone = () => expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
        const stored = (name: string, how: string) => expect.poll(async () => (await have()).some((r) => r.type === type && r.payload.name === name), { message: `${type}, ${how}` }).toBe(true);
        let was = 'Ant';
        for (const [how, leave] of [
          ['another pencil', async () => (await pencil(1)).click()],
          ['its own pencil', async () => (await pencil(0)).click()],
          ['Done', done],
          ['the backdrop', backdrop],
        ] as const) {
          if (await page.locator('[aria-modal="true"]').count() === 0) await open();
          await (await pencil(0)).click();
          await expect(field, how).toHaveValue(was);
          was = `${app} by ${how}`;
          await field.fill(was);
          await leave();
          if (how === 'another pencil') await expect(field, 'which now types there').toHaveValue('Bee');
          else if (how === 'its own pencil') await expect(modal(page).getByText(was, { exact: true })).toBeVisible();
          else await gone();
          await stored(was, how);
        }
        // One that cannot be kept says so, whichever way it is left.
        await open();
        for (const leave of [done, backdrop]) {
          await (await pencil(1)).click();
          await field.fill('cat');
          await leave();
          await expect(modal(page).getByText('that name is taken')).toBeVisible();
          await expect(modal(page).getByText('Bee', { exact: true })).toBeVisible();
        }
        // Another row's cross leaves it alone.
        await (await pencil(1)).click();
        await field.fill('Bumblebee');
        const cross = modal(page).getByLabel(/^(Delete|Confirm delete)$/).last();
        await cross.click();
        await cross.click();
        await expect(modal(page).getByText('Cat', { exact: true })).toHaveCount(0);
        await expect(field).toHaveValue('Bumblebee');
        await page.keyboard.press('Enter');
        await stored('Bumblebee', 'after a cross');
        await done();
        await gone();
      }
    });

    test('with many rows there, what it says and Done stay in sight, and a long name leaves its buttons in the card', async ({ page }) => {
      test.setTimeout(120_000);
      const { write } = await account(page);
      const names = ['Ant', 'Bee', 'Cat', 'Dog', 'Eel', 'Fox', 'Gnu', 'Hen', 'Pneumonoultramicroscopicsilicovolcanoconiosis'.repeat(2)];
      await write(names.flatMap((n, i) => [...folder(`me${i}`, n, 'notes'), { id: `mehs${i}`, type: 'habitsection', payload: { name: n, color: '#7dc2ed', ord: `z${i}` } }]));
      await reload(page);
      for (const [app, row] of [['notes', 'Manage folders…'], ['habits', 'Manage sections…']] as const) {
        await page.getByTestId(`tab-${app}`).click();
        await page.getByTestId(`pick-${app}`).click();
        await modal(page).getByText(row, { exact: true }).click();
        const done = modal(page).getByText('Done', { exact: true });
        await expect.soft(done).toBeInViewport({ ratio: 1 });
        const pencils = modal(page).getByLabel('Edit', { exact: true });
        await pencils.first().click();
        await modal(page).locator('input:focus').fill('ant');
        await page.mouse.click(4, viewport.height / 2);
        await expect.soft(modal(page).getByText('that name is taken')).toBeInViewport({ ratio: 1 });
        await pencils.last().scrollIntoViewIfNeeded();
        for (const button of [pencils.last(), modal(page).getByLabel('Delete', { exact: true }).last()]) expect.soft(await missed(button), app).toEqual([]);
        // The card is at most 420 wide, in the middle.
        const cross = (await modal(page).getByLabel('Delete', { exact: true }).last().boundingBox())!;
        expect.soft(cross.x + cross.width, `${app}: the cross inside the card`).toBeLessThan(viewport.width / 2 + Math.min(420, viewport.width - 32) / 2);
        await done.click();
        await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
      }
    });

    test('deleting the one Habits section that shows brings the others back', async ({ page }) => {
      const { have, write } = await account(page);
      await write(['Ant', 'Bee'].map((n) => ({ id: `mehs${n}`, type: 'habitsection', payload: { name: n, color: '#7dc2ed', ord: `z${n}` } })));
      await reload(page);
      await page.getByTestId('tab-habits').click();
      await page.getByTestId('pick-habits').click();
      await page.getByTestId('msec-only-Bee').click();
      const heads = page.getByTestId(/^hsec-name-/);
      await expect(heads).toHaveText(['Bee']);
      await page.getByTestId('pick-habits').click();
      await modal(page).getByText('Manage sections…', { exact: true }).click();
      await modal(page).getByLabel('Delete', { exact: true }).last().click();
      await modal(page).getByLabel('Confirm delete', { exact: true }).click();
      await modal(page).getByText('Done', { exact: true }).click();
      await expect(heads.filter({ hasText: 'Ant' })).toBeVisible();
      await expect.poll(async () => (await prefs(have, 'habits')).hidden).toEqual([]);
    });

    test('a cross deletes at its second press, soon after the first, and at no other', async ({ page }) => {
      await signup(page);
      await openWindow(page, 'calendars');
      const cross = page.getByLabel(/^(Confirm delete|Delete) Personal$/);
      await cross.click();
      await cross.click();
      await expect(page.getByTestId('mgr-error')).toHaveText('the last calendar stays');
      await expect(cross, 'refused, so not armed').toHaveAttribute('aria-label', 'Delete Personal');
      const field = page.getByPlaceholder('New calendar');
      await field.fill('Second');
      await field.press('Enter');
      await expect(calendarRow(page, 'Second')).toBeVisible();
      await cross.click();
      await expect(calendarRow(page, 'Personal'), 'one press deletes nothing').toBeVisible();
      await expect(cross).toHaveAttribute('aria-label', 'Confirm delete Personal');
      // Pressing anything else is second thoughts, by mouse and by keyboard.
      await page.getByText('Reminders and calendars', { exact: true }).click();
      await expect(cross).toHaveAttribute('aria-label', 'Delete Personal');
      await cross.click();
      await page.getByLabel('Color of Personal').focus();
      await page.keyboard.press('Enter');
      await expect(cross).toHaveAttribute('aria-label', 'Delete Personal');
      await page.keyboard.press('Escape');
      await cross.click();
      await page.waitForTimeout(2700);
      await expect(cross, 'and so is waiting').toHaveAttribute('aria-label', 'Delete Personal');
      // Held down, Enter is one press.
      await cross.focus();
      for (let i = 0; i < 6; i++) await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
      await expect(cross).toHaveAttribute('aria-label', 'Confirm delete Personal');
      await page.keyboard.press('Enter');
      await expect(cross).toHaveCount(0);
    });

    test('deleting the one thing a page shows brings the page back to All', async ({ page }) => {
      test.setTimeout(120_000);
      const { have, write } = await account(page);
      await write([
        ...folder('meone', 'One'), ...folder('metwo', 'Two'), ...folder('menote', 'Recipes', 'notes'),
        { id: 'mecal', type: 'calendar', payload: { name: 'Trips', color: '#f0b429', ord: 'z' } },
      ]);
      await reload(page);
      const pick = async (app: string) => { await page.getByTestId(`tab-${app}`).click(); await page.getByTestId(`pick-${app}`).click(); };
      const all = async (app: string, box: string) => {
        await expect.poll(async () => { const p = await prefs(have, app); return [p.lastView, p.hidden, p.hiddenShared]; }, { message: `stored for ${app}` }).toEqual(['all', [], []]);
        await pick(app);
        await expect(page.getByRole('checkbox', { name: box })).toBeChecked();
        await page.keyboard.press('Escape');
      };
      const heading = page.getByTestId('foldadd-Reminders');

      // Shown by its name.
      await pick('reminders');
      await modal(page).getByText('One', { exact: true }).click();
      await expect(heading).toHaveCount(0);
      await openWindow(page);
      await folderRow(page, 'One').getByTestId('mgr-del').click();
      await folderRow(page, 'One').getByTestId('mgr-del').click();
      await page.keyboard.press('Escape');
      await expect(heading).toBeVisible();
      await all('reminders', 'Show all folders');

      // And by the ticks of all the others.
      await pick('reminders');
      for (const name of ['Reminders', 'Calendar']) await page.getByRole('checkbox', { name: `Show ${name}`, exact: true }).click();
      await page.keyboard.press('Escape');
      await expect(heading).toHaveCount(0);
      await openWindow(page);
      await folderRow(page, 'Two').getByTestId('mgr-del').click();
      await folderRow(page, 'Two').getByTestId('mgr-del').click();
      await page.keyboard.press('Escape');
      await expect(heading).toBeVisible();
      await all('reminders', 'Show all folders');

      await pick('calendar');
      await modal(page).getByText('Trips', { exact: true }).click();
      await openWindow(page, 'calendars');
      await page.getByLabel('Delete Trips').click();
      await page.getByLabel('Confirm delete Trips').click();
      await page.keyboard.press('Escape');
      await all('calendar', 'Show all calendars');

      await pick('notes');
      await modal(page).getByText('Recipes', { exact: true }).click();
      await pick('notes');
      await page.getByTestId('manage-folders-row').click();
      await folderRow(page, 'Recipes').getByTestId('mgr-del').click();
      await folderRow(page, 'Recipes').getByTestId('mgr-del').click();
      await modal(page).getByText('Done', { exact: true }).click();
      await all('notes', 'Show all folders');

      // Gone without this device's doing: a folder deleted elsewhere, and a partner's who shares nothing any more.
      const own = (await have()).filter((r) => r.type === 'folder' && !r.deleted && (r.payload.app ?? 'reminders') === 'reminders').map((r) => r.id);
      for (const lastView of ['melongsince', '@nobody:folder']) {
        await write([{ id: 'prefs_reminders', type: 'pref', payload: { lastView, hidden: own, hiddenShared: [] } }]);
        await reload(page);
        await page.getByTestId('tab-reminders').click();
        await expect(heading, lastView).toBeVisible({ timeout: 10_000 });
      }
    });
  });
}

for (const width of [1440, 390]) {
  test(`in a window 320 tall and ${width} wide everything in it can be reached`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 844 });
    await seedManage(page, 6);
    await page.setViewportSize({ width, height: 320 });
    for (const column of ['reminders', 'calendars'] as const) {
      await openWindow(page, column);
      const opener = page.getByTestId(`mgr-default-${column}`);
      await expect(opener).toBeFocused();
      for (const id of ['mgr-close', 'remfolders-done']) expect(await missed(page.getByTestId(id)), column).toEqual([]);
      await expect(opener).toBeInViewport({ ratio: 1 });
      await opener.click();
      await expect(modal(page).locator('[aria-current="true"]')).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Escape');
      // By keyboard each control comes into view.
      const stops = await win(page).locator('button, input, [tabindex="0"]').count();
      for (let i = 0; i < stops; i++) {
        await page.keyboard.press('Tab');
        expect(await missed(page.locator(':focus')), `${column}, Tab ${i + 1}`).toEqual([]);
      }
      // The last row's colours, and on a folder its menu.
      const col = page.getByTestId(`manage-${column}`);
      const swatch = col.getByLabel(/^Color of/).last();
      await swatch.scrollIntoViewIfNeeded();
      await swatch.click();
      expect(await missed(page.getByLabel(/^Color \d+$/)), column).toEqual([]);
      await page.keyboard.press('Escape');
      if (column === 'reminders') {
        const button = col.getByTestId(/^remmode-/).last();
        await button.scrollIntoViewIfNeeded();
        await button.click();
        expect(await missed(page.getByTestId(/^trimode-/))).toEqual([]);
        await page.keyboard.press('Escape');
      }
      await page.keyboard.press('Escape');
      await expect(win(page)).toHaveCount(0);
    }
  });
}

test('the phone\'s Add screen goes back to the default when the list picked for one line is deleted', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await seedManage(page, 2);
  const dest = page.getByTestId('add-dest');
  for (const [kind, name, was, row] of [
    ['reminder', 'Folder 00 · General', 'Reminders · General', folderRow(page, 'Folder 00')],
    ['event', 'Calendar 00', 'Personal', calendarRow(page, 'Calendar 00')],
  ] as const) {
    await page.getByTestId('tab-add').click();
    await page.getByTestId(`add-kind-${kind}`).click();
    await dest.click();
    await modal(page).getByRole('button', { name, exact: true }).click();
    await expect(dest).toContainText(name);
    // From the Add screen's own list, so the choice for this line is still there.
    await dest.click();
    await page.getByText('Change the default…', { exact: true }).click();
    await row.getByLabel(/^Delete/).click();
    await row.getByLabel(/^Confirm delete/).click();
    await expect(row).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(win(page)).toHaveCount(0);
    await expect(dest).toContainText(was);
  }
});

const FEED = { id: 'mefeed', type: 'calsub', payload: { name: 'Feed', color: '#81c995', url: 'https://feeds.example.com/holidays.ics', ord: 'z' } };
const NAMES = ['Ant', 'Bee', 'Cat'];
const calendars = () => NAMES.map((n) => ({ id: `mecal${n}`, type: 'calendar', payload: { name: `Cal${n}`, color: '#f0b429', ord: `z${n}` } }));
const gone = (type: string, id: string) => ({ id, type, deleted: true, payload: {} });
/** Asks the server again, as coming back to the window does. */
const again = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));
const only = async (page: Page, app: string, name: string) => {
  await page.getByTestId(`tab-${app}`).click();
  await page.getByTestId(`pick-${app}`).click();
  await modal(page).getByText(name, { exact: true }).click();
  await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
};

test('a subscribed or a partner\'s calendar ticked beside the one shown alone stays when that one is deleted, and the rest stay hidden', async ({ browser, page }) => {
  test.setTimeout(180_000);
  const { user, have, write } = await account(page);
  await write([...calendars(), FEED]);
  await partnerOf(browser, page, user, [{ text: 'Recital', date: day(0) }]);
  await reload(page);
  for (const [mine, box] of [['CalAnt', 'calsub-box-Feed'], ['CalBee', 'calshared-box-Personal']] as const) {
    await page.getByTestId('tab-calendar').click();
    await expect(async () => {
      await page.getByTestId('pick-calendar').click();
      await expect(page.getByTestId(box)).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    await page.keyboard.press('Escape');
    await only(page, 'calendar', mine);
    await page.getByTestId('pick-calendar').click();
    await page.getByTestId(box).click();
    await page.keyboard.press('Escape');
    await openWindow(page, 'calendars');
    await page.getByLabel(`Delete ${mine}`).click();
    await page.getByLabel(`Confirm delete ${mine}`).click();
    await expect(calendarRow(page, mine)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByTestId('tab-calendar').click();
    await page.getByTestId('pick-calendar').click();
    const ticked = () => modal(page).getByRole('checkbox').evaluateAll((all) => all.filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => (b as HTMLElement).dataset.testid));
    await expect.poll(ticked, { message: mine }).toEqual([box]);
    // Unticked by hand as well, it leaves the page empty, as it was asked to.
    if (box === 'calsub-box-Feed') {
      await page.getByTestId(box).click();
      await expect.poll(ticked).toEqual([]);
    }
    await page.keyboard.press('Escape');
  }
  await expect.poll(async () => (await have()).some((r) => r.id === 'mecalBee' && r.deleted)).toBe(true);
  expect((await prefs(have, 'calendar')).hidden).toContain('mecalCat');
});

test('a manage window left open leaves alone what another device chooses', async ({ browser, page }) => {
  test.setTimeout(180_000);
  const { user, have, write } = await account(page);
  await write(NAMES.flatMap((n) => folder(`me${n}`, n)));
  await reload(page);
  await only(page, 'reminders', 'Ant');
  await openWindow(page);
  await expect.poll(async () => (await prefs(have, 'reminders')).lastView).toBe('meAnt');

  const context = await browser.newContext({ viewport: WIDE });
  const two = await context.newPage();
  await signIn(two, user);
  await two.getByTestId('tab-reminders').click();
  await expect(two.getByTestId('foldadd-Ant')).toBeVisible();
  // The first hears of the delete and of the choice at once.
  await page.context().setOffline(true);
  await openWindow(two);
  await two.getByLabel('Delete Ant').click();
  await two.getByLabel('Confirm delete Ant').click();
  await two.keyboard.press('Escape');
  await only(two, 'reminders', 'Bee');
  await expect.poll(async () => (await prefs(have, 'reminders')).lastView).toBe('meBee');
  await page.context().setOffline(false);
  await again(page);
  await expect(folderRow(page, 'Ant')).toHaveCount(0, { timeout: 20_000 });
  await page.waitForTimeout(3_000);
  expect((await prefs(have, 'reminders')).lastView, 'still the second one\'s choice').toBe('meBee');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('foldadd-Bee')).toBeVisible();
  await expect(page.getByTestId('foldadd-Cat')).toHaveCount(0);
  await context.close();
});

test('an older app deletes the one thing shown: the page shows all, and goes on doing so after an add', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(WIDE);
  const { have, write } = await account(page);
  await write([...NAMES.flatMap((n) => folder(`me${n}`, n)), ...calendars()]);
  await reload(page);
  const heads = page.getByTestId(/^foldadd-(Ant|Bee|Cat|New)$/);
  const add = async (text: string) => { await page.getByTestId('quick-add').fill(text); await page.keyboard.press('Enter'); };
  const older = async (...recs: Omit<Rec, 'updated'>[]) => { await write(recs); await again(page); };

  await only(page, 'reminders', 'Ant');
  await only(page, 'calendar', 'CalAnt');
  for (const [app, id] of [['reminders', 'meAnt'], ['calendar', 'mecalAnt']] as const) await expect.poll(async () => (await prefs(have, app)).lastView).toBe(id);
  await older(gone('folder', 'meAnt'), gone('section', 'meAnts'), gone('calendar', 'mecalAnt'));
  await page.getByTestId('tab-reminders').click();
  await expect(heads).toHaveCount(2);
  await add('Fresh line');
  await expect(page.getByText('Fresh line', { exact: true }).first()).toBeVisible();
  await expect(heads).toHaveCount(2);
  await expect.poll(async () => (await prefs(have, 'reminders')).hidden).toEqual([]);

  await page.getByTestId('tab-calendar').click();
  await add('Fresh event');
  await expect.poll(async () => (await have()).some((r) => r.type === 'event')).toBe(true);
  await page.getByTestId('pick-calendar').click();
  await expect(page.getByRole('checkbox', { name: 'Show all calendars' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await prefs(have, 'calendar')).hidden).toEqual([]);

  // A new folder is an add too.
  await only(page, 'reminders', 'Bee');
  await expect.poll(async () => (await prefs(have, 'reminders')).lastView).toBe('meBee');
  await older(gone('folder', 'meBee'), gone('section', 'meBees'));
  await expect(page.getByTestId('foldadd-Cat')).toBeVisible();
  await expect(heads).toHaveCount(1);
  await openWindow(page);
  await page.getByPlaceholder('New folder').fill('New');
  await page.keyboard.press('Enter');
  await expect(folderRow(page, 'New')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(heads).toHaveCount(2);
  await expect.poll(async () => (await prefs(have, 'reminders')).hidden).toEqual([]);
});

test('an open default list keeps the keyboard when its current row is deleted elsewhere', async ({ page }) => {
  const { write } = await account(page);
  await write([...folder('meAnt', 'Ant'), ...folder('meBee', 'Bee'), { id: 'prefs_reminders', type: 'pref', payload: { defaultSectionId: 'meAnts' } }]);
  await reload(page);
  await openWindow(page);
  await page.getByTestId('mgr-default-reminders').click();
  const row = page.locator('[aria-modal="true"] [aria-current="true"]:focus');
  await expect(row).toContainText('Ant');
  await page.waitForTimeout(1_200);
  await write([gone('folder', 'meAnt'), gone('section', 'meAnts')]);
  await again(page);
  await expect(modal(page).getByText('Ant · General')).toHaveCount(0, { timeout: 20_000 });
  await expect(row).toContainText('Reminders · General');
  // And Enter picks it.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('mgr-default-reminders')).toBeFocused();
});
