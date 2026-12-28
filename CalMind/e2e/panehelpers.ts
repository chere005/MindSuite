import { expect, type Locator, type Page } from '@playwright/test';
import { enroll } from './account';
import { pageWait } from './clock';

/**
 * What the Calendar right-pane specs share (panecards.spec.ts for the
 * behaviour, panecards-shots.spec.ts for the screenshots): a signed-up user, a
 * day with several long-titled events and more on the days after it, and a way to
 * wait until the pane's height budget has stopped moving.
 */
let seq = 0;
/** An outline's width at this suite's 1x display scale (apps/app/src/ring.ts: two device pixels, never one). */
export const RING = '2px';

export async function signup(page: Page): Promise<string> {
  const user = `pc${Date.now() % 1e8}${seq++}`;
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  return user;
}

/** "m/d" of the day `n` days from today, as the quick-add parser reads it. */
export function mdIn(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export const LONG_TITLES = [
  'Quarterly planning review with the whole regional leadership team',
  'Dentist: cleaning, X-rays and the follow-up about the crown',
  'Pick up the framed prints from the shop on the far side of town',
  'Call the contractor about the kitchen permit and the revised quote',
];

/**
 * Enter in the quick-add field until it files the line. Before the first sync
 * has made the starter calendars and lists, quick add keeps the line and says
 * they are still loading (quickaddload.spec.ts); a fresh signup can be there.
 */
export async function enterQuick(field: Locator) {
  await expect(async () => {
    if ((await field.inputValue()) !== '') await field.press('Enter');
    await expect(field).toHaveValue('', { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

async function quick(page: Page, kind: 'event' | 'reminder', line: string) {
  await page.getByTestId(`quick-kind-${kind}`).click();
  const field = page.getByTestId('quick-add');
  await field.fill(line);
  await enterQuick(field);
}

/**
 * Today holds four events with long titles and a reminder; the three days after
 * it hold one or two items each, which the pane must not show.
 */
export async function seedDays(page: Page) {
  const times = ['9am', '11am', '1pm', '3:30pm'];
  for (let i = 0; i < LONG_TITLES.length; i++) await quick(page, 'event', `${LONG_TITLES[i]} ${times[i]}`);
  await quick(page, 'reminder', 'Renew the parking permit before it lapses');
  const later: [number, string][] = [
    [1, 'Team lunch with the design group at the corner place 12pm'],
    [1, 'Pay the quarterly estimated taxes online'],
    [2, 'Flight to Denver for the offsite, boarding at the east concourse 7am'],
    [3, 'Piano lesson 5pm'],
  ];
  for (const [n, text] of later) await quick(page, text.startsWith('Pay ') ? 'reminder' : 'event', `${text} ${mdIn(n)}`);
  await expect(page.getByTestId('dp-ev-body')).toHaveCount(LONG_TITLES.length);
}

/** The card the owner dropped (2026-12-27), by its heading. */
export const comingUp = (page: Page) => page.getByText('Coming up', { exact: true });

export type Box = { x: number; y: number; width: number; height: number };

/** The Calendar pane's cards; the Reminders spec passes its own. */
export const CAL_CARD_IDS = ['cal-pane-add', 'cal-pane-day', 'cal-pane-editor'];

/** The boxes of the pane's cards, top to bottom, by test id. Absent cards are left out. */
export async function cardBoxes(page: Page, ids: readonly string[] = CAL_CARD_IDS): Promise<Record<string, Box>> {
  return page.evaluate((ids) => {
    const out: Record<string, Box> = {};
    for (const id of ids) {
      const el = document.querySelector(`[data-testid="${id}"]`);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      out[id] = { x: r.x, y: r.y, width: r.width, height: r.height };
    }
    return out;
  }, ids);
}

/**
 * Wait until the pane's budget has settled: the cards report their sizes after
 * a layout pass, and the plan follows in the next one, so a screenshot or an
 * assertion taken straight after a change could see the pass in between.
 */
export async function settle(page: Page, ids: readonly string[] = CAL_CARD_IDS) {
  let last = '';
  let same = 0;
  for (let i = 0; i < 60 && same < 4; i++) {
    await pageWait(page, 80);
    const now = JSON.stringify(await cardBoxes(page, ids));
    same = now === last ? same + 1 : 0;
    last = now;
  }
  expect(same, 'the pane stopped moving').toBeGreaterThanOrEqual(4);
}

export function paneOf(page: Page): Locator {
  return page.getByTestId('wide-detail').or(page.getByTestId('wide-rest'));
}

/** Open the first of today's events in the editor, through the day card. */
export async function openFirstEvent(page: Page) {
  await page.getByTestId('dp-ev-body').first().click();
  await expect(page.getByTestId('cal-pane-editor')).toBeVisible();
  await expect(page.getByTestId('wide-detail').getByPlaceholder(/What\?/)).toHaveValue(LONG_TITLES[0]!);
}

/**
 * An imported calendar with one event today, "Team sync" 2-3pm in Room 4,
 * served from a stubbed feed: its rows open the read-only card. Call before
 * the first navigation's API calls matter (the route stays for the page).
 */
export async function subscribeTeamSync(page: Page) {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const now = new Date();
  const ymd = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:ts@feed', 'SUMMARY:Team sync', `DTSTART:${ymd}T140000`, `DTEND:${ymd}T150000`, 'LOCATION:Room 4', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  await page.route('**/api/index.php', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown> | null;
    if (body?.action === 'calsub_fetch') { await route.fulfill({ json: { ok: true, ics, cached: false } }); return; }
    if (body?.action === 'calsub_discover') { await route.fulfill({ json: { ok: true, calendars: [] } }); return; }
    await route.fallback();
  });
  await page.getByTestId('pick-calendar').click();
  await page.getByTestId('manage-calendars-row').click();
  await page.getByTestId('calsub-url').fill('webcal://feeds.example.com/team.ics');
  await page.getByTestId('calsub-add').click();
  await page.getByText('Done', { exact: true }).click();
  await expect(page.getByTestId('dp-sub-body').filter({ hasText: 'Team sync' })).toBeVisible();
}

export async function useTheme(page: Page, theme: 'midnight' | 'sage') {
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  await page.getByTestId(`theme-${theme}`).click();
  await page.reload();
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('tab-calendar').click();
}

/** The Reminders pane's cards (e2e/reminderpane.spec.ts). */
export const REM_CARD_IDS = ['rem-pane-add', 'rem-pane-today', 'rem-pane-editor'];

/** "m/d/yyyy" of the day `n` days from today: a past one stays past (bare m/d would roll to next year). */
export function mdyIn(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
}

export const LONG_REMINDERS = [
  'Renew the passport before the summer trip, photos from the pharmacy first',
  'Call the insurance company about the windshield claim and the rental car',
  'Send the signed lease renewal back to the property manager',
  'Order the replacement filter for the upstairs air purifier',
];

/**
 * Reminders through the pane's own quick add (the Reminders tab, so the kind is
 * already a reminder): two late, two due today, and dated ones on the next
 * days. `many` adds a busy spread: more late and today, and seven more dates.
 */
export async function seedReminders(page: Page, many = false) {
  // A new account cannot file its first reminder until its lists have arrived.
  await expect(page.getByTestId('quick-dest')).toBeVisible({ timeout: 15_000 });
  const field = page.getByTestId('quick-add');
  const add = async (line: string) => {
    await field.fill(line);
    await field.press('Enter');
    await expect(field).toHaveValue('');
  };
  await add(`${LONG_REMINDERS[0]} ${mdyIn(-3)}`);
  await add(`Pay the water bill ${mdyIn(-1)} 9am`);
  await add(`${LONG_REMINDERS[1]} today`);
  await add('Water the plants today');
  await add(`Dentist follow-up ${mdIn(2)} 10am`);
  await add(`${LONG_REMINDERS[2]} ${mdIn(2)}`);
  await add(`Book the flights for the holidays ${mdIn(5)}`);
  if (!many) return;
  await add(`${LONG_REMINDERS[3]} ${mdyIn(-10)}`);
  await add('Back up the laptop today 6pm');
  await add('Return the library books today');
  const later: [number, string][] = [
    [1, 'Pick up the dry cleaning before the shop closes 5pm'],
    [3, 'Renew the car registration online'],
    [4, 'Bring the birthday card for Sam to sign at work'],
    [6, 'Schedule the annual furnace inspection with the heating company'],
    [8, 'Cancel the trial subscription before it starts billing'],
    [9, 'Check the tire pressure'],
    [12, 'Submit the expense report for the conference trip'],
  ];
  for (const [n, text] of later) await add(`${text} ${mdIn(n)}`);
}
