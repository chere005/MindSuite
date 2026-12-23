import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path, { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { periodStart } from '../packages/core/src/planner';
import { accountMenu, apiLogin, login, today, todo } from './helpers';
import { OWNER, OWNER_NAME, PARTNER, PARTNER_NAME } from './people';

/**
 * No rounded corner may look pixelated, at any display scale or window size.
 *
 * The owner kept finding stair-stepped pills on Windows at 125% (2026-12-22): an outline one device pixel wide is solid on its
 * straight edges and broken on its curves. Outlines take their width from apps/app/src/ring.ts, and this walks the app and measures
 * every rounded box on screen in a screenshot, with AgentSuite's round-check (rounded.md there says what it measures).
 *
 * playwright.round.config.ts runs it (it is no *.spec.ts, so `npm run test:e2e` leaves it alone) once per display scale and window
 * size, on a preview of its own; the scale comes from the project, so nothing here sets a viewport. A new kind of control or state
 * gets a stop in the walk in the same change.
 */
const TOOL = join(process.env.AGENTSUITE_DIR || join(homedir(), 'GIT/AgentSuite'), 'tools/round-check/web.mjs');
const OUT = process.env.PLANMIND_ROUND_OUT || '';
/** PLANMIND_ROUND_SHOTS=<dir> also keeps a picture of every stop, to look at what the walk saw. */
const SHOTS = process.env.PLANMIND_ROUND_SHOTS || '';
/** PLANMIND_ROUND_RING=1px draws every outline at that width whatever the scale. With 1px the walk has to fail below 200%: the gate's own proof. Its pictures, next to a normal run's, show what the wider outline moved. */
const FORCED_RING = process.env.PLANMIND_ROUND_RING || '';

/**
 * What the walk leaves unmeasured, each named at the one stop where it happens and with its reason. First, the open lists menu throws its
 * drop shadow over what stands just under it: at a 1000px window the first to-do's circle, on a phone the sliver of a CalMind block left
 * showing at the foot of the page. The ground around them is then a gradient, which reads as missing ink. Both are measured clean at
 * every other stop.
 */
const IN_THE_MENU_SHADOW: Ignore[] = ['input.day-circle "Complete Buy milk"', 'div > ul > li > div "Vet"'].map(match => ({ match, reason: "the open lists menu's drop shadow falls across it" }));
/** The block being edited wears a translucent 3px glow on the light theme, which passes under the block's own time chip and grips: a glow, not an outline. The block's border is still measured. */
const THE_EDIT_GLOW: Ignore[] = [{ match: 'div "6p" (ring)', reason: "the edit block's translucent glow runs under its time chip and grips" }];

type Failure = { label: string; name: string; kind?: string; widthPx?: number; problems: string[]; crop?: string };
type Ignore = { match: string; reason: string };
type Check = (label: string, ignore?: Ignore[]) => Promise<void>;

test('every rounded corner is smooth at this scale', async ({ page, baseURL }, info) => {
  test.setTimeout(600_000);
  const { checkPage } = await import(pathToFileURL(TOOL).href);
  if (FORCED_RING) {
    await page.addInitScript(width => document.addEventListener('DOMContentLoaded', () => { const style = document.createElement('style'); style.textContent = `:root{--ring:${width} !important}`; document.head.append(style); }), FORCED_RING);
  }
  const failures: Failure[] = [];
  const seen = new Set<string>();
  let corners = 0, stops = 0;
  const check: Check = async (label, ignore = []) => {
    // Fades and slides have ended (a menu, a sheet, the drawer).
    await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'), null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(250);
    if (SHOTS) { mkdirSync(join(SHOTS, info.project.name), { recursive: true }); await page.screenshot({ path: join(SHOTS, info.project.name, `${String(++stops).padStart(2, '0')}-${label.replace(/[^\w.-]+/g, '_')}.png`) }); }
    const r = await checkPage(page, { label: `${info.project.name} ${label}`, ignore, seen: new Set(), outDir: OUT ? join(OUT, info.project.name) : null });
    corners += r.counts.corners;
    for (const f of r.failures as Failure[]) {
      const key = f.name + f.problems.join();
      if (!seen.has(key)) { seen.add(key); failures.push(f); }
    }
  };

  const date = today();
  await seed(baseURL!, date);
  await login(page);
  const phone = await page.locator('#menu').isVisible();

  // What was found is reported even when the walk itself breaks.
  let broke: unknown = null;
  try {
    for (const theme of ['midnight', 'sage'] as const) {
      if (theme === 'sage') await useTheme(page, theme);
      const at: Check = (label, ignore) => check(`${theme} ${label}`, ignore);
      if (phone) { await walkPhone(page, at); } else { await walkDesktop(page, at); }
      await walkBar(page, phone, at);
    }
  } catch (e) { broke = e; }
  // The theme is the account's own, kept by the server, and the next project signs the same account in.
  await setTheme(baseURL!, 'midnight');

  if (broke) expect.soft(String(broke), 'the walk reached every stop').toBe('');
  console.log(`${info.project.name}: ${corners} corners measured, ${failures.length} pixelated`);
  expect(corners, 'corners were measured').toBeGreaterThan(1000);
  expect(failures.map(f => `${f.name} [${f.label}${f.kind ? `, ${f.kind} ${f.widthPx} device px` : ''}]\n    ${f.problems.join('\n    ')}${f.crop ? `\n    see ${f.crop}` : ''}`).join('\n'), 'pixelated rounded corners').toBe('');
});

// ---- what the walk looks at: a day with something of every kind on it ----

const DISHES = 'c0de0000-0000-4000-8000-000000000001'; // the first rule of the fixture's chore seed

/** CalMind's store, written the way CalMind writes it into the run's disposable CalMind directory: a timed and an all-day event today. */
function writeCalmind(date: string) {
  const dir = process.env.PLANMIND_E2E_CALMIND!;
  const key = randomBytes(32).toString('hex');
  const store = (user: string, recs: Record<string, unknown>) => {
    const iv = randomBytes(16);
    const cipher = createCipheriv('aes-256-cbc', createHash('sha256').update(key).digest(), iv);
    const body = Buffer.concat([cipher.update(JSON.stringify({ seq: 1, recs })), cipher.final()]);
    writeFileSync(path.join(dir, `records-${user}.json`), 'ENC1:' + Buffer.concat([iv, body]).toString('base64'));
  };
  const cal = (id: string, color: string) => ({ [id]: { id, type: 'calendar', updated: 1, payload: { name: id, color, ord: 'a' } } });
  const ev = (id: string, text: string, calendarId: string, more: Record<string, unknown>) =>
    ({ [id]: { id, type: 'event', updated: 1, payload: { text, date, time: null, repeat: null, calendarId, ord: 'a', ...more } } });
  const share = (partner: string, calendars: string[]) => ({ share: { id: 'share', type: 'share', updated: 1, payload: { partners: [partner], calendars, folders: [], notefolders: [] } } });
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, '.datakey'), key + '\n');
  store(OWNER, { ...cal('c1', '#3366cc'), ...share(PARTNER, ['c1']), ...ev('e1', 'Vet', 'c1', { time: '10:30', end: '11:30' }), ...ev('e2', 'Anniversary', 'c1', {}) });
  store(PARTNER, { ...cal('k1', '#cc3366'), ...share(OWNER, ['k1']), ...ev('a1', 'Book club', 'k1', { time: '16:00', end: '17:00' }), ...ev('a2', `${PARTNER_NAME} birthday`, 'k1', {}) });
}

async function setTheme(baseURL: string, theme: string) {
  const api = await apiLogin(baseURL, OWNER);
  await api.post({ action: 'setTheme', theme });
  await api.dispose();
}

/** The preview's store is one for the whole run: the day is filled once, and every project starts from the same saved choices. */
async function seed(baseURL: string, date: string) {
  writeCalmind(date);
  const api = await apiLogin(baseURL, OWNER);
  const ok = async (data: Record<string, unknown>) => { const r = await api.post(data); if (r.status() !== 200) throw new Error(`could not seed ${JSON.stringify(data)}: ${r.status()} ${await r.text()}`); };
  await ok({ action: 'setTheme', theme: 'midnight' });
  await ok({ action: 'savePrefs', selection: { base: 'both', overlays: [] }, sidebar: 'shown' });
  await ok({ action: 'setCalmind', hidden: false });
  const snapshot = await api.snapshot();
  if (!snapshot.events.some((e: { date: string; text: string }) => e.date === date && e.text === 'Dentist')) {
    const id = () => crypto.randomUUID(), both = [OWNER, PARTNER], week = periodStart(date, 'week'), month = periodStart(date, 'month');
    await ok({ action: 'add', kind: 'event', id: id(), date, owners: [OWNER], text: 'Dentist', start: 540, length: 60 });
    await ok({ action: 'add', kind: 'event', id: id(), date, owners: [PARTNER], text: 'Standup', start: 570, length: 30 });
    await ok({ action: 'add', kind: 'event', id: id(), date, owners: both, text: 'Lunch together', start: 720, length: 60 });
    await ok({ action: 'add', kind: 'event', id: id(), date, owners: [OWNER], text: 'Call the school about the trip', start: 840, length: 30 });
    await ok({ action: 'add', kind: 'event', id: id(), date, owners: [PARTNER], text: 'Late film', start: 1290, length: 90 });
    await ok({ action: 'add', kind: 'priority', id: id(), date, owners: [OWNER], slots: { [OWNER]: 1 }, text: 'First thing' });
    await ok({ action: 'add', kind: 'priority', id: id(), date, owners: both, slots: { [OWNER]: 2, [PARTNER]: 2 }, text: 'Family dinner' });
    await ok({ action: 'add', kind: 'priority', id: id(), date, owners: [PARTNER], slots: { [PARTNER]: 3 }, text: 'Book the flights' });
    const done = id();
    await ok(todo({ date, owners: [OWNER], title: 'Buy milk' }));
    await ok(todo({ id: done, date, owners: [PARTNER], title: 'Pay rent' }));
    await ok(todo({ date, owners: both, title: 'Plan the summer trip with everyone' }));
    await ok({ action: 'complete', id: done, revision: 1, done: true });
    await ok(todo({ scope: 'week', date: week, owners: [OWNER], title: 'Clean the garage' }));
    await ok(todo({ scope: 'week', date: week, owners: both, title: 'Sort the photos' }));
    await ok(todo({ scope: 'month', date: month, owners: [PARTNER], title: 'Renew the passports' }));
    await ok({ action: 'saveNote', scope: 'day', period: date, listId: OWNER, field: 'notes', text: 'Bring the forms.', revision: 0 });
    await ok({ action: 'saveNote', scope: 'week', period: week, listId: OWNER, field: 'priorities', text: 'Rest', revision: 0 });
    await ok({ action: 'saveNote', scope: 'month', period: month, listId: OWNER, field: 'notes', text: 'Taxes are due.', revision: 0 });
    await ok({ action: 'saveList', id: id(), name: 'Camp', color: 'blue', revision: 0 });
    await ok({ action: 'markChore', ruleId: DISHES, date, state: 'done', moved: false, revision: 0 });
  }
  await api.dispose();
}

// ---- the walk ----

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

/** The keyboard's focus ring on each of `targets`: a focus set from code draws the ring once a key has been the last thing pressed. */
async function rings(page: Page, at: Check, where: string, targets: Array<[string, Locator, Ignore[]?]>) {
  await page.keyboard.press('Shift');
  for (const [name, target, ignore] of targets) {
    await target.first().focus();
    await at(`${where}, ${name} focused`, ignore);
  }
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

/** The account's other palette, chosen in Settings as a person does (Sage is the light one). */
async function useTheme(page: Page, theme: 'sage') {
  await accountMenu(page, 'Settings');
  await page.locator(`.themebtn[data-theme=${theme}]`).click();
  await expect(page.locator(`.themebtn[data-theme=${theme}]`)).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Done').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** An entry, a priority and a to-do, each opened where it stands and closed again with nothing written. */
async function openItems(page: Page, at: Check, where: string) {
  await button(page, `Dentist, 9a to 10a, ${OWNER_NAME}`).click();
  await expect(page.locator('.day-ev.day-editing')).toBeVisible();
  await at(`${where}, an entry open`);
  await page.keyboard.press('Escape');
  await expect(page.locator('.day-ev.day-editing')).toHaveCount(0);
}
async function openPriorityAndTodo(page: Page, at: Check, where: string) {
  await button(page, `Priority 1: First thing, ${OWNER_NAME}`).click();
  await expect(page.locator('.day-cell.day-editing')).toBeVisible();
  await at(`${where}, a priority open`);
  await page.keyboard.press('Escape');
  await button(page, `Add priority 4 for ${OWNER_NAME}`).click();
  await expect(page.locator('.day-cell.day-editing')).toBeVisible();
  await at(`${where}, a new priority`);
  await page.keyboard.press('Escape');
  await expect(page.locator('.day-cell.day-editing')).toHaveCount(0);
  await button(page, 'Edit Buy milk').click();
  await expect(page.locator('.day-task.day-editing')).toBeVisible();
  await at(`${where}, a to-do open`);
  // The first press arms Delete (it turns red and is named Confirm delete); Escape then leaves the to-do as it was.
  await page.locator('.day-task.day-editing .ip-del').click();
  await expect(button(page, 'Confirm delete')).toBeVisible();
  await at(`${where}, a to-do's delete armed`);
  await page.keyboard.press('Escape');
  await expect(page.locator('.day-task.day-editing')).toHaveCount(0);
  await expect(button(page, 'Edit Buy milk')).toBeVisible();
  await page.getByLabel('New task', { exact: true }).fill('Water the plants');
  await at(`${where}, a new to-do typed`);
  await page.getByLabel('New task', { exact: true }).fill('');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

async function walkDesktop(page: Page, at: Check) {
  // Day: the schedule with its pills and switch, entries (CalMind's too), priorities, to-dos with their circles, the notes.
  await button(page, 'Day').click();
  await expect(page.locator('.day-panel')).toBeVisible();
  await expect(button(page, `Dentist, 9a to 10a, ${OWNER_NAME}`)).toBeVisible();
  await at('day');
  await rings(page, at, 'day', [
    ['a view', button(page, 'Week')], ['Today', page.locator('#today')], ['a date', page.locator('#sidebar .date-row').nth(2)],
    ['the sidebar button', page.locator('#sidebar-toggle')], ['the lists button', page.locator('#picker-button')], ['the account pill', page.locator('#account-button-bar')],
    ['the date', page.locator('#jump-date')], ['CalMind', page.locator('.day-calbtn')], ['Chores', page.getByRole('switch', { name: 'Chores', exact: true })], ['PM', button(page, 'PM')],
    ['an entry', button(page, `Dentist, 9a to 10a, ${OWNER_NAME}`)], ['a priority', button(page, `Priority 1: First thing, ${OWNER_NAME}`)],
    ['a circle', page.getByRole('checkbox', { name: 'Complete Buy milk', exact: true })], ['a to-do', button(page, 'Edit Buy milk')],
    ['a note', page.getByLabel(`Notes for ${OWNER_NAME}`, { exact: true })], ['Save', page.locator('.day-note-save')],
  ]);
  await openItems(page, at, 'day');
  // An entry held and moved: its lift, the time pill beside it and where it would land. It goes back where it was before the button lifts.
  const lunch = (await button(page, 'Lunch together, 12p to 1p, Both').boundingBox())!;
  await page.mouse.move(lunch.x + lunch.width / 2, lunch.y + lunch.height / 2);
  await page.mouse.down();
  await page.mouse.move(lunch.x + lunch.width / 2, lunch.y + lunch.height / 2 + 40, { steps: 6 });
  await at('day, an entry dragged');
  await page.mouse.move(lunch.x + lunch.width / 2, lunch.y + lunch.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press('Escape');
  await expect(page.locator('.day-ev.day-editing')).toHaveCount(0);
  await button(page, `Add to ${PARTNER_NAME} at 6p`).click();
  await expect(page.locator('.day-ev.day-editing')).toBeVisible();
  await at('day, a new entry', THE_EDIT_GLOW);
  await page.keyboard.press('Escape');
  await expect(page.locator('.day-ev.day-editing')).toHaveCount(0);
  await openPriorityAndTodo(page, at, 'day');
  await page.getByLabel(`Notes for ${OWNER_NAME}`, { exact: true }).click();
  await at('day, a note in use');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  // The switches of the schedule: the night, CalMind off, and the chores in place of the to-dos.
  await button(page, 'PM').click();
  await at('day, the night');
  await button(page, 'AM').click();
  await page.locator('.day-calbtn').click();
  await at('day, CalMind off');
  await page.locator('.day-calbtn').click();
  await page.getByRole('switch', { name: 'Chores', exact: true }).click();
  await expect(page.locator('.day-chores')).toBeVisible();
  await at('day, chores');
  await rings(page, at, 'day, chores', [['a circle', page.locator('.day-chores .ch-circle')], ['a chore', page.locator('.day-chores .ch-title')], ['a move', page.locator('.day-chores .ch-btn')]]);
  await page.getByRole('switch', { name: 'Chores', exact: true }).click();
  await expect(page.locator('.day-chores')).toHaveCount(0);
  await page.locator('#sidebar-toggle').click();
  await at('day, the sidebar hidden');
  await page.locator('#sidebar-toggle').click();

  for (const view of ['Week', 'Month'] as const) {
    const lower = view.toLowerCase();
    await button(page, view).click();
    await expect(page.locator(`.wm-panel[data-panel="${lower}"]`)).toBeVisible();
    await at(lower);
    await rings(page, at, lower, [
      ['a circle', page.locator('.wm-todos input.wm-check')], ['a to-do', page.locator('.wm-todos').getByRole('button', { name: /^Edit / })],
      ['the new to-do', page.getByLabel('New to-do', { exact: true })], ['a note', page.locator('textarea.wm-text')],
      ...(view === 'Month' ? [['a day', page.locator('.wm-day-num')] as [string, Locator]] : []),
    ]);
    await page.locator('.wm-todos').getByRole('button', { name: /^Edit / }).first().click();
    await expect(page.locator('.wm-todo.wm-editing')).toBeVisible();
    await at(`${lower}, a to-do open`);
    await page.keyboard.press('Escape');
    await expect(page.locator('.wm-todo.wm-editing')).toHaveCount(0);
    await page.getByLabel('New to-do', { exact: true }).fill('Call the plumber');
    await at(`${lower}, a new to-do typed`);
    await page.getByLabel('New to-do', { exact: true }).fill('');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  }
  await button(page, 'Day').click();
  await expect(page.locator('.day-panel')).toBeVisible();
}

async function walkPhone(page: Page, at: Check) {
  const tab = async (name: string) => { await page.getByRole('tab', { name, exact: true }).click(); await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true'); };
  const view = async (name: 'Day' | 'Week' | 'Month') => {
    await page.locator('#menu').click();
    await button(page, name).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#sidebar')).toBeHidden();
  };
  // Day: one page at a time, behind the tab bar at the bottom.
  await view('Day');
  await tab('Schedule');
  await expect(button(page, `Dentist, 9a to 10a, ${OWNER_NAME}`)).toBeVisible();
  await at('day');
  await openItems(page, at, 'day');
  await tab('To-do');
  await at('day, to-do');
  await openPriorityAndTodo(page, at, 'day, to-do');
  await tab('Notes');
  await at('day, notes');
  await page.getByLabel(`Notes for ${OWNER_NAME}`, { exact: true }).click();
  await at('day, a note in use');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await tab('Chores');
  await expect(page.locator('.ch-row').first()).toBeVisible();
  await at('day, chores');
  await tab('Schedule');
  // The drawer, and the date sheet of each view.
  await page.locator('#menu').click();
  await expect(page.locator('#sidebar')).toBeVisible();
  await at('the drawer');
  await page.keyboard.press('Escape');
  await expect(page.locator('#sidebar')).toBeHidden();
  for (const name of ['Day', 'Week', 'Month'] as const) {
    const lower = name.toLowerCase();
    if (name !== 'Day') {
      await view(name);
      await expect(page.locator(`.wm-panel[data-panel="${lower}"]`)).toBeVisible();
      await at(lower);
      for (const other of await page.getByRole('tab').all()) {
        if ((await other.getAttribute('aria-selected')) === 'true') continue;
        await other.click();
        await at(`${lower}, ${(await other.innerText()).trim().toLowerCase()}`);
      }
      await page.getByRole('tab').first().click();
    }
    await page.locator('#date-pill').click();
    await expect(page.locator('.date-sheet')).toBeVisible();
    await at(`${lower}, the date sheet`);
    await page.locator('.date-sheet').getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.locator('.date-sheet')).toHaveCount(0);
  }
  await view('Day');
}

/** What the top bar opens, the same on a desktop and a phone: the lists and their two panels, the account menu, Settings and the licenses. */
async function walkBar(page: Page, phone: boolean, at: Check) {
  const lists = page.getByRole('group', { name: 'Lists', exact: true });
  await page.locator('#picker-button').click();
  await expect(lists).toBeVisible();
  await at('the lists', IN_THE_MENU_SHADOW);
  await page.keyboard.press('ArrowDown');
  await at('the lists, a row focused', IN_THE_MENU_SHADOW);
  await button(page, 'Manage lists…').click();
  const manager = page.getByRole('region', { name: 'Manage lists' });
  await expect(manager).toBeVisible();
  await at('manage lists');
  await manager.getByRole('button', { name: 'Edit Camp', exact: true }).click();
  await at('manage lists, a list open');
  await page.keyboard.press('Escape');
  await rings(page, at, 'manage lists', [['a color', manager.getByRole('radio', { name: 'Blue', exact: true })], ['the new list', manager.locator('#manager-new-name')], ['Add list', manager.getByRole('button', { name: 'Add list', exact: true })]]);
  await manager.getByRole('button', { name: 'Close lists', exact: true }).click();
  await expect(manager).toHaveCount(0);

  await page.locator('#picker-button').click();
  await button(page, 'The rhythm…').click();
  const rhythm = page.getByRole('dialog');
  await expect(rhythm).toBeVisible();
  await at('the rhythm');
  await rhythm.getByRole('button', { name: 'Edit Dishes', exact: true }).click();
  await at('the rhythm, a chore open');
  await page.keyboard.press('Escape');
  await rings(page, at, 'the rhythm', [['an owner', rhythm.locator('.rhythm-owner')], ['a new chore', rhythm.locator('#rhythm-new-daily')]]);
  await rhythm.getByRole('button', { name: 'Close the rhythm', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const pill = await accountMenu(page);
  await at('the account menu');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(pill).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem').first()).toBeFocused();
  await at('the account menu, a row focused');
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog');
  await expect(settings).toBeVisible();
  await at('settings');
  await rings(page, at, 'settings', [['the theme in use', settings.locator('.themebtn[aria-pressed=true]')], ['another theme', settings.locator('.themebtn[aria-pressed=false]')], ['Done', settings.locator('.settings-done')]]);
  await settings.getByRole('button', { name: 'Software licenses', exact: true }).click();
  const search = page.getByLabel('Search software licenses');
  await expect(search).toBeVisible();
  await at('licenses');
  await search.focus();
  await at('licenses, the search field focused');
  await button(page, 'Done').click();
  await settings.locator('.settings-done').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  void phone;
}
