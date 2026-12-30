import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { yieldToQuiet } from '../tools/quiet-time.cjs';
import { enterQuick, seedDays, signup } from './panehelpers';
import { openPlantedKept, unplantKept } from './plantkept';

/**
 * No rounded corner may look pixelated, at any display scale or window size.
 *
 * The owner kept finding stair-stepped pills on Windows at 125% (2026-12-22):
 * an outline one device pixel wide is solid on its straight edges and broken
 * on its curves. Outlines take their width from src/ring.ts, and this walks
 * the app and measures every rounded box on screen in a screenshot, with
 * AgentSuite's round-check (rounded.md there says what it measures).
 *
 * playwright.round.config.ts runs it (it is no *.spec.ts, so the gesture suite leaves it alone) once per display scale and window size;
 * the scale comes from the project, so nothing here sets a viewport.
 * A new kind of control or state gets a stop in the walk in the same change.
 */
// AgentSuite sits beside the MindSuite checkout, as tools/preflight.sh expects; a missing tool fails the run.
const TOOL = join(process.env.AGENTSUITE_DIR || join(process.cwd(), '../../AgentSuite'), 'tools/round-check/web.mjs');
const OUT = process.env.CALMIND_ROUND_OUT || '';
const SHOTS = process.env.CALMIND_ROUND_SHOTS || ''; // every measured screen, saved to look at

type Failure = { label: string; name: string; kind?: string; widthPx?: number; problems: string[]; crop?: string };

test('every rounded corner is smooth at this scale', async ({ page }, info) => {
  test.setTimeout(300_000);
  const { checkPage } = await import(pathToFileURL(TOOL).href);
  const failures: Failure[] = [];
  const seen = new Set<string>();
  let corners = 0;
  const check = async (label: string) => {
    const asked = Date.now();
    await yieldToQuiet('round check');
    info.setTimeout(info.timeout + Date.now() - asked); // waiting is not the check's own time
    await page.waitForTimeout(250); // fades and slides have ended
    const r = await checkPage(page, { label: `${info.project.name} ${label}`, seen: new Set(), outDir: OUT ? join(OUT, info.project.name) : null, shotDir: SHOTS ? join(SHOTS, info.project.name) : null });
    corners += r.counts.corners;
    for (const f of r.failures as Failure[]) {
      const key = f.name + f.problems.join();
      if (!seen.has(key)) { seen.add(key); failures.push(f); }
    }
  };
  const wide = (page.viewportSize()?.width ?? (await page.evaluate(() => window.innerWidth))) >= 1000;

  await signup(page);
  await page.getByTestId('tab-calendar').click();
  if (wide) {
    await seedDays(page);
    await page.getByTestId('tab-reminders').click();
    await page.getByTestId('quick-add').fill('Water the plants today');
    await enterQuick(page.getByTestId('quick-add'));
    await page.getByTestId('tab-notes').click();
    for (const title of ['Packing list', 'Gift ideas']) {
      // Under the top bar (1000) the line goes with the list as the note opens, so wait for the note.
      await page.getByTestId('quick-add').fill(title);
      await page.getByTestId('quick-add').press('Enter');
      await expect(page.getByTestId('note-title')).toHaveValue(title);
      await page.getByTestId('note-back').click();
      await expect(page.getByTestId('note-row').filter({ hasText: title })).toBeVisible();
    }
    await page.getByTestId('tab-calendar').click();
  }

  // What was found is reported even when the walk itself breaks.
  let broke: unknown = null;
  try {
    for (const theme of ['midnight', 'sage'] as const) {
      if (theme === 'sage') await useTheme(page, theme);
      await walk(page, wide, (label) => check(`${theme} ${label}`));
    }
  } catch (e) { broke = e; }

  if (broke) expect.soft(String(broke), 'the walk reached every stop').toBe('');
  expect(corners, 'corners were measured').toBeGreaterThan(50);
  expect(failures.map((f) => `${f.name} [${f.label}${f.kind ? `, ${f.kind} ${f.widthPx} device px` : ''}]\n    ${f.problems.join('\n    ')}${f.crop ? `\n    see ${f.crop}` : ''}`).join('\n'), 'pixelated rounded corners').toBe('');
});

async function useTheme(page: Page, theme: 'midnight' | 'sage') {
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  await page.getByTestId(`theme-${theme}`).click();
  await page.reload();
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
}

/** The rainbow menu's manage rows, then the window they open with everything that opens inside it. */
async function manageWindow(page: Page, check: (label: string) => Promise<void>) {
  await page.getByTestId('pick-calendar').click();
  await page.getByTestId('manage-reminders-row').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await check('the calendar menu, a manage row focused');
  await page.keyboard.press('Tab');
  await check('the calendar menu, the first row focused');
  await page.getByTestId('manage-reminders-row').click();
  await expect(page.getByTestId('manage-window')).toBeVisible();
  await check('the manage window'); // the Default tags, the gold list with the focus
  for (const column of ['reminders', 'calendars']) {
    await page.getByTestId(`mgr-default-${column}`).click();
    await check(`the manage window, the default ${column} open`);
    await page.keyboard.press('Escape');
  }
  await page.getByTestId('remmode-Reminders').click();
  await check('the manage window, All Dated None open');
  await page.keyboard.press('Escape');
  await page.getByTestId('mgr-swatch-Reminders').click();
  await check('the manage window, a folder\'s colors open');
  await page.keyboard.press('Escape');
  await page.getByLabel('Rename Personal').click();
  await check('the manage window, a name being typed');
  await page.keyboard.press('Escape');
  await page.getByTestId('remfolders-done').click();
  await expect(page.getByTestId('manage-window')).toHaveCount(0);
}

/** Requests from the open account menu and back to it, as the request page's owner sees it: open and closed hours, and the calendars that close them. */
async function requestsScreen(page: Page, check: (label: string) => Promise<void>) {
  const owners = '**/api/index.php*';
  await page.route(owners, (route) => ((route.request().postData() ?? '').includes('"meetreq_day"')
    ? route.fulfill({ json: { ok: true, owner: true, slots: [{ time: '10:00', busy: false }, { time: '11:00', busy: true }], unread: [] } })
    : route.fallback()));
  await page.getByTestId('menu-requests').click();
  await expect(page.getByTestId('av-slot')).toHaveCount(2);
  await check('requests, the hours of a day');
  await page.getByTestId('busycals').scrollIntoViewIfNeeded();
  await check('requests, the calendars that block');
  await page.getByTestId('busycal-Personal').focus();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('busycal-Personal')).toHaveAttribute('aria-checked', 'false');
  await check('requests, a calendar unticked by key');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('busycal-Personal')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('requests-back').click();
  await page.unroute(owners);
  await page.getByTestId('topbar-sync').click();
}

async function walk(page: Page, wide: boolean, check: (label: string) => Promise<void>) {
  // Calendar: the grid, the quick-add line with its kind buttons and destination pill.
  await page.getByTestId('tab-calendar').click();
  await check('calendar');
  if (wide) {
    // Rolled a week by the wheel: the marked days stand in another row.
    await page.getByTestId('cal-wheel').hover();
    await page.mouse.wheel(0, 100);
    await check('calendar, the grid rolled a week');
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await page.getByTestId('dp-ev-body').first().click();
    await check('calendar, an event open'); // its row marked in the sidebar's navigator, its lines tinted in the grid
    await expect(page.getByTestId('wide-navigator').locator('[data-testid="nav-event"][aria-current="true"]')).toHaveCount(1);
    await page.keyboard.press('Escape');
    // The navigator: both halves of its switch focused and chosen, then a group's arrow and name, and a row.
    await page.getByTestId('tab-habits').focus();
    for (const [id, what] of [['nav-by-week', 'grouping by week'], ['nav-by-calendar', 'grouping by calendar'], ['nav-folder-fold', "a group's arrow"], ['nav-folder', 'a group'], ['nav-event', 'an event']] as const) {
      await page.keyboard.press('Tab');
      await expect(page.getByTestId(id).first()).toBeFocused();
      await check(`calendar, ${what} focused in the navigator`);
    }
    await page.getByTestId('nav-by-calendar').click();
    await check('calendar, the events by calendar');
    await page.getByTestId('nav-by-calendar').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('nav-by-week')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await check('calendar, the chosen grouping focused');
    await page.getByTestId('nav-by-week').click();
    await page.getByTestId('pick-calendar').click();
    await check('calendar, the calendar list');
    await page.keyboard.press('Escape');
    await page.getByTestId('quick-dest').click();
    await check('calendar, the destination menu');
    await page.keyboard.press('Escape');
  }
  await manageWindow(page, check);
  // Reminders and notes: the same line, a coloured destination pill, rows and their ticks.
  await page.getByTestId('tab-reminders').click();
  await check('reminders'); // with the section in view marked in the sidebar's navigator
  if (wide) {
    await page.getByTestId('tab-habits').focus();
    for (const [id, what] of [['nav-folder-fold', "a navigator heading's arrow"], ['nav-folder', 'a navigator heading'], ['nav-section', 'the marked navigator row']] as const) {
      await page.keyboard.press('Tab');
      await expect(page.getByTestId(id).first()).toBeFocused();
      await check(`reminders, ${what} focused`);
    }
    await page.getByTestId('rem-body').first().click();
    await check('reminders, a reminder open');
    await page.keyboard.press('Escape');
  }
  await page.getByTestId('tab-notes').click();
  await check('notes');
  if (wide) {
    // Beside the list (1280) through Recently edited; under it (1000) the list is the only way in.
    const recent = page.getByTestId('notes-pane-row');
    const beside = (await recent.count()) > 0;
    await (beside ? recent : page.getByTestId('note-row')).first().click();
    await check('notes, a note open');
    if (beside) {
      await page.keyboard.press('Tab'); // the ring round a row of the card, beside the card's own corner
      await expect(recent.nth(1)).toBeFocused();
      await check('notes, a recent row focused');
    }
    // In the navigator the open note is marked under its opened section.
    await page.getByTestId('tab-habits').focus();
    await page.keyboard.press('Tab');
    for (const [id, what] of [['nav-section-fold', "a section's arrow"], ['nav-section', 'a section'], ['nav-note', 'a note']] as const) {
      await page.getByTestId(id).first().focus();
      await check(`notes, ${what} of the navigator focused`);
    }
    await page.getByTestId('note-back').click();
    await page.getByTestId('quick-dest').click();
    await check('notes, the destination menu');
    await page.keyboard.press('Escape');
  }
  // The Recipe page over a note that is not a recipe yet: its "Make it a recipe" button.
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('note-title').fill('Soup');
  await page.getByTestId('note-body-view').click();
  await page.getByTestId('note-body-edit').fill('2 cups stock');
  await page.getByTestId('note-type').click();
  await page.getByText('Recipe', { exact: true }).last().click();
  await expect(page.getByTestId('recipe-make')).toBeVisible();
  await check('the Recipe page, a note that is no recipe yet');
  await page.getByTestId('recipe-back').click();
  await page.getByTestId('note-back').click();
  await page.getByTestId('tab-habits').click();
  await check('habits');
  if (wide) {
    await page.keyboard.press('Shift+Tab'); // the ring round a sidebar button that is not the open section
    await expect(page.getByTestId('tab-notes')).toBeFocused();
    await check('habits, a sidebar button focused');
  }
  if (!wide) {
    await page.getByTestId('tab-add').click();
    await check('add');
    await page.getByTestId('add-text').fill('Lunch with Ada tomorrow 12pm');
    await check('add, a line typed');
    await page.getByTestId('add-dest').click();
    await check('add, the destination list');
    await page.keyboard.press('Escape');
    await page.getByTestId('tab-calendar').click();
  }
  await page.getByTestId('topbar-sync').click();
  await check('the account menu');
  await page.keyboard.press('Home'); // the ring round the first row, beside the menu's own corner
  await check('the account menu, a row focused');
  await page.keyboard.press('End');
  await check('the account menu, the last row focused');
  await requestsScreen(page, check);
  await page.getByText('Settings', { exact: true }).click();
  await check('settings');
  await openPlantedKept(page);
  await check('kept on this device');
  await page.getByTestId('kept-delete').first().click();
  await check('kept on this device, a delete pressed once');
  await page.getByTestId('kept-copy').scrollIntoViewIfNeeded();
  await check('kept on this device, a damaged copy');
  await page.getByTestId('kept-done').click();
  await check('settings, with the line about it');
  await unplantKept(page);
  await page.reload(); // Settings covers the tabs
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
}
