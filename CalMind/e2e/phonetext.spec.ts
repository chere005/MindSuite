import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { enroll, uniqueUser } from './account';
import { pageWait } from './clock';
import { enterQuick, LONG_TITLES, mdIn, seedDays } from './panehelpers';
import { BASE } from './port';
import { inspectText, inspectSizes } from './phonetext-check';
import { openPlantedKept, unplantKept } from './plantkept';

/**
 * Text on a phone (the owner, 2026-12-23): 13 at the smallest, and at 320, 390 and 430 wide no text on the main screens is cut or
 * overlaps; at 1280 the sizes are the ones the wide layout always had. PHONETEXT_SHOTS=<dir> also keeps a picture of every stop;
 * PHONETEXT_LOOK=1 takes the pictures and reports without failing (for a build from before the change).
 */
const SHOTS = process.env.PHONETEXT_SHOTS || '';
const LOOK = !!process.env.PHONETEXT_LOOK;
const phoneWidths = [320, 390, 430];

const LONG_REMINDERS = [
  'Call the contractor about the kitchen permit and the revised quote 3pm',
  'Rechnung für die Stromversorgung bezahlen und Zählerstand melden',
  '来週の打ち合わせのために会議室を予約する',
  'Water plants',
];

async function seed(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await enroll(page, uniqueUser('ph'));
  await page.getByTestId('tab-calendar').click();
  await seedDays(page);
  const field = page.getByTestId('quick-add');
  await page.getByTestId('quick-kind-reminder').click();
  for (const [i, line] of LONG_REMINDERS.entries()) { await field.fill(i === 1 ? `${line} ${mdIn(-3)}` : line); await enterQuick(field); }
  await page.getByTestId('tab-notes').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('note-title').fill('Sourdough starter and the weekend baking schedule');
  await page.getByTestId('note-body-view').click();
  await page.getByTestId('note-body-edit').fill('Feed it Friday night.\n\n**Ingredients**\n- 500 g strong white flour\n- 350 g water\n- 10 g salt\n\n**Directions**\n1. Mix flour and water, rest an hour.\n2. Add salt and starter, fold every half hour, then shape and leave overnight in the fridge.');
  await page.getByTestId('note-back').click().catch(() => {});
  await page.getByTestId('tab-habits').click();
  for (const name of ['Stretch', 'Read twenty pages before bed', 'Zahnseide nach dem Abendessen']) {
    await page.getByTestId(/^habit-add-/).first().click();
    await page.getByTestId('habit-name-field').fill(name);
    await page.getByTestId('habit-save').click();
  }
}

type Stop = (name: string) => Promise<void>;
const home = async (page: Page, tab: string) => {
  await page.goto(BASE);
  await page.getByTestId(`tab-${tab}`).click({ timeout: 20_000 });
};
const menu = async (page: Page, row: string) => {
  await page.getByTestId('topbar-sync').click();
  await page.getByTestId(row).click();
};

/** Every phone screen, each from a fresh load so one broken stop cannot hide the rest. */
async function walk(page: Page, stop: Stop, broke: string[]) {
  const at = async (name: string, tab: string, go: () => Promise<void> = async () => {}) => {
    try { await home(page, tab); await go(); await stop(name); } catch (e) { broke.push(`${name}: ${String(e).split('\n')[0]}`); }
  };
  await at('reminders', 'reminders');
  await at('reminders-edit-row', 'reminders', async () => { await page.getByText('Water plants').first().click(); });
  await at('reminders-sheet', 'reminders', async () => { const box = (await page.getByText('Water plants').first().boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + box.height / 2);
    await page.mouse.down();
    await pageWait(page, 800);
    await page.mouse.up();
    await page.getByTestId('rem-pencil').first().click();
  });
  await at('reminders-picker', 'reminders', async () => { await page.getByTestId('pick-reminders').click(); });
  await at('reminders-folders', 'reminders', async () => { await page.getByTestId('foldadd-Reminders').click(); });
  await at('calendar', 'calendar');
  await at('calendar-event', 'calendar', async () => { await page.getByTestId('dp-ev-body').first().click(); });
  await at('calendar-picker', 'calendar', async () => { await page.getByTestId('pick-calendar').click(); });
  await at('calendar-manage', 'calendar', async () => { await page.getByTestId('pick-calendar').click(); await page.getByTestId('manage-calendars-row').click(); });
  await at('calendar-manage-reminders', 'calendar', async () => { await page.getByTestId('pick-calendar').click(); await page.getByTestId('manage-reminders-row').click(); });
  await at('calendar-manage-default', 'calendar', async () => { await page.getByTestId('pick-calendar').click(); await page.getByTestId('manage-reminders-row').click(); await page.getByTestId('mgr-default-reminders').click(); });
  await at('calendar-list', 'calendar', async () => {
    const box = (await page.getByTestId('cal-grid').boundingBox())!;
    for (let i = 0; i < 2; i++) {
      await page.mouse.move(box.x + box.width / 2, box.y + 60);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2, box.y - 60, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(400);
    }
    await expect(page.getByTestId('cal-list')).toBeVisible();
  });
  // The view and the habits span are remembered: put both back for the next stops and the next theme.
  await home(page, 'calendar');
  await page.evaluate(() => localStorage.removeItem('calmind.calView'));
  await at('add', 'add');
  await at('add-typed', 'add', async () => { await page.getByTestId('add-text').fill('Lunch with Ada tomorrow 12pm'); });
  await at('notes', 'notes');
  await at('note', 'notes', async () => { await page.getByTestId('note-row').first().click(); });
  await at('note-editing', 'notes', async () => { await page.getByTestId('note-row').first().click(); await page.getByTestId('note-body-view').click(); });
  await at('notes-folders', 'notes', async () => { await page.getByTestId('foldadd-Notes').or(page.getByTestId(/^foldadd-/)).first().click(); });
  await at('habits', 'habits');
  await at('habits-month', 'habits', async () => { await page.getByText('Month', { exact: true }).first().click(); });
  await home(page, 'habits');
  await page.getByText('Week', { exact: true }).first().click().catch(() => {});
  await pageWait(page, 800);
  await at('habits-editor', 'habits', async () => { await page.getByTestId(/^habit-add-/).first().click(); });
  await at('habits-sections', 'habits', async () => { await page.getByTestId('pick-habits').click(); });
  await at('search', 'reminders', async () => { await menu(page, 'menu-search'); await page.getByTestId('search-field').fill('the'); });
  await at('account-menu', 'reminders', async () => { await page.getByTestId('topbar-sync').click(); });
  await at('settings', 'reminders', async () => { await page.getByTestId('topbar-sync').click(); await page.getByText('Settings', { exact: true }).click(); });
  await at('licences', 'reminders', async () => { await page.getByTestId('topbar-sync').click(); await page.getByText('Settings', { exact: true }).click(); await page.getByText('Software licenses').click(); });
  await at('requests', 'reminders', async () => { await menu(page, 'menu-requests'); });
  await at('kept', 'reminders', () => openPlantedKept(page));
  await at('kept-copy', 'reminders', async () => { await unplantKept(page); await openPlantedKept(page, false); await page.getByTestId('kept-all').first().click(); });
  await at('settings-kept', 'reminders', async () => { await openPlantedKept(page); await page.getByTestId('kept-done').click(); });
  await unplantKept(page);
}

async function setTheme(page: Page, theme: 'midnight' | 'sage') {
  await home(page, 'reminders');
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  await page.getByTestId(`theme-${theme}`).click();
  await pageWait(page, 400);
}

for (const width of [...phoneWidths, 1280]) {
  test(`text at ${width} wide`, async ({ page }) => {
    test.setTimeout(420_000);
    page.setDefaultTimeout(8_000);
    const phone = width < 900;
    const problems: string[] = [];
    await seed(page);
    await page.setViewportSize(phone ? { width, height: width === 320 ? 640 : 844 } : { width, height: 820 });
    const broke: string[] = [];
    const themes = SHOTS && (width === 390 || width === 320) ? (['midnight', 'sage'] as const) : (['midnight'] as const);
    for (const theme of themes) {
      if (theme !== 'midnight') await setTheme(page, theme);
      const stop: Stop = async (name) => {
        await pageWait(page, 350);
        if (SHOTS) {
          const dir = join(SHOTS, `${width}-${theme}`);
          mkdirSync(dir, { recursive: true });
          await page.screenshot({ path: join(dir, `${name}.png`) });
        }
        const found = phone ? await inspectText(page) : await inspectSizes(page);
        // Sean's rule holds at the narrowest width: five day columns, and no habit name broken inside a word.
        if (name === 'habits' && width < 900) {
          const days = await page.getByTestId('habit-daycol').count();
          if (days !== 5) found.push(`${days} day columns, not 5`);
          const broken = await page.getByTestId('habit-name').evaluateAll((names) => names.flatMap((el) => {
            const node = el.firstChild!;
            return Array.from((node.textContent ?? '').matchAll(/\S+/g)).filter((word) => {
              const range = document.createRange();
              range.setStart(node, word.index);
              range.setEnd(node, word.index + word[0].length);
              const box = el.getBoundingClientRect();
              const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0.5 && r.top < box.bottom - 2);
              return new Set(rects.map((r) => Math.round(r.top))).size > 1;
            }).map((word) => word[0]);
          }));
          if (broken.length) found.push(`broken inside a word: ${broken.join(', ')}`);
        }
        // The note's seven format buttons share one line from 390 wide.
        if (name === 'note-editing' && width >= 390 && width < 900) {
          const lines = await page.getByTestId('note-tools').evaluate((row) => new Set(Array.from(row.children).filter((c) => c.getBoundingClientRect().height > 0)
            .map((c) => Math.round((c.getBoundingClientRect().top + c.getBoundingClientRect().bottom) / 20))).size);
          if (lines !== 1) found.push(`the format buttons are on ${lines} lines`);
        }
        problems.push(...found.map((f) => `${theme} ${name}: ${f}`));
      };
      // The wide layout has its own panes and no tabs for some of these; its pictures and sizes are of the main screens.
      if (phone) await walk(page, stop, broke);
      else for (const tab of ['calendar', 'reminders', 'notes', 'habits']) { await home(page, tab); await stop(tab); }
    }
    if (LOOK) console.log([...broke, ...problems].join('\n'));
    else {
      expect.soft(broke, 'every stop was reached').toEqual([]);
      expect(problems).toEqual([]);
    }
  });
}

void LONG_TITLES;
