/**
 * The availability editor under the Requests menu (the owner, 2026-08-21): "show a
 * calendar where i can tap a day to see my availability that day below… if i
 * tap the time make it red and no longer show it on requests… times where i
 * already have something on the calendar default to red, they aren't omitted
 * in my view so i can override… these settings are the final say on the
 * request screen."
 *
 * Two surfaces have to disagree in exactly the right way, which is why this
 * is an e2e test and not two unit tests: HIS view keeps the hours his
 * calendar has taken, so he can override them, and the STRANGER'S view never
 * shows them at all. A spec that only looked at one side could not tell the
 * difference between "hidden from the public" and "gone".
 *
 * The account is named `alex` on purpose — e2e/serve.cjs starts the harness
 * with CALMIND_MEETREQ_USER=alex, so this account is the one whose request
 * page the instance serves, and the editor is drawn for it alone. (A
 * placeholder id and not the role word, so a server that hard-coded "owner"
 * instead of reading the config would fail here.)
 */
import { test, expect, type Page } from '@playwright/test';
import { API } from './port';
import { enroll, signIn } from './account';

test.describe.configure({ mode: 'serial' });

async function api<T>(body: object, token?: string): Promise<T> {
  const res = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return (await res.json()) as T;
}

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The next Monday — always 1..7 days ahead, so never today, and always a
 *  10am–7pm day, which is the window every hour below assumes. */
function nextMonday(): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  do { d.setDate(d.getDate() + 1); } while (d.getDay() !== 1);
  return iso(d);
}

/**
 * The editor account, whichever case runs first or however often: created if it
 * does not exist yet, signed in if it does. Each case calls this, so none
 * depends on another having run (or on its own earlier repeat).
 */
async function ownerSession(page: Page) {
  const r = await api<{ ok?: boolean }>({ action: 'login', username: 'alex', password: 'e2epassword' });
  if (r.ok === false || (r as { token?: string }).token === undefined) return signup(page, 'alex');
  await signIn(page, 'alex');
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
}

async function signup(page: Page, user: string) {
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
}

/** Open the account menu's Requests screen and land on the target day. */
async function openAvailability(page: Page, day: string) {
  await page.getByTestId('topbar-sync').click();   // the account button; it opens the menu
  await page.getByTestId('menu-requests').click();
  await expect(page.getByTestId('avail')).toBeVisible({ timeout: 20_000 });
  const thisMonth = iso(new Date()).slice(0, 7);
  if (day.slice(0, 7) !== thisMonth) await page.getByTestId('av-next').click();
  await page.getByTestId('av-cell').and(page.getByLabel(day, { exact: true })).click();
  await expect(page.getByTestId('av-slot').first()).toBeVisible({ timeout: 10_000 });
}

/** What the public page is offering on one day, straight from the API. */
const publicSlots = (day: string) =>
  api<{ days: Record<string, string[]> }>({ action: 'meetreq_slots', from: day, days: 1 })
    .then((r) => r.days[day] ?? []);

test('his taps are the final say on what a stranger is offered', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const day = nextMonday();
  await ownerSession(page);
  const { token } = await api<{ token: string }>({ action: 'login', username: 'alex', password: 'e2epassword' });
  // The account outlives a repeat of this case: start from the day as the rules
  // alone would offer it, whatever an earlier run left in his overrides.
  await api({ action: 'sync', cursor: 0, changes: [
    { id: `meetavail_${day}`, type: 'meetavail', updated: Date.now(), deleted: true, payload: { on: [] } },
  ] }, token);
  await page.reload();
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });

  // An event at 4pm that day, typed the way a hand types it. It is what the
  // rules will call busy, and what he then overrides.
  await page.getByTestId('tab-add').click();
  await page.getByTestId('add-kind-event').click();
  await page.getByTestId('add-text').fill(`Standup ${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} 4pm`);
  await page.getByText('Done', { exact: true }).click();
  await expect.poll(() => publicSlots(day), { timeout: 25_000 }).not.toContain('16:00');

  await openAvailability(page, day);

  // ── His view keeps the clash. This is the assertion the whole feature
  // turns on: the public list above has already dropped 16:00, and it is
  // still here, red, with the dot that says why.
  const slot = (hm: string, state: 'open' | 'closed') =>
    page.getByLabel(`${day} ${hm} ${state}`, { exact: true });
  await expect(slot('16:00', 'closed'), 'the busy hour is red in his own view').toBeVisible();
  await expect(
    page.getByTestId('av-slot').filter({ has: page.getByTestId('av-busy') }),
    'and only the busy hour carries the dot',
  ).toHaveCount(1);
  await expect(slot('15:00', 'open'), 'a free hour is blue').toBeVisible();

  // ── Tapping a blue hour closes it, and closes it for the stranger too.
  await slot('15:00', 'open').click();
  await expect(slot('15:00', 'closed')).toBeVisible();
  await expect.poll(() => publicSlots(day), { timeout: 25_000 }).not.toContain('15:00');
  await expect(await publicSlots(day), 'and nothing else moved').toContain('17:00');

  // ── Tapping the red busy hour OPENS it — the override he asked for, on
  // top of a real clash on his own calendar.
  await slot('16:00', 'closed').click();
  await expect(slot('16:00', 'open')).toBeVisible();
  await expect.poll(() => publicSlots(day), { timeout: 25_000 }).toContain('16:00');

  // ── Tapping back leaves nothing behind: the rules resume, and the hour
  // his calendar owns goes red again on its own.
  await slot('16:00', 'open').click();
  await expect(slot('16:00', 'closed')).toBeVisible();
  await expect.poll(() => publicSlots(day), { timeout: 25_000 }).not.toContain('16:00');

  // ── All empties the day, and the stranger's calendar says so.
  await page.getByTestId('av-all').click();
  await expect(page.getByLabel(`${day} 17:00 open`)).toHaveCount(0);
  await expect.poll(() => publicSlots(day), { timeout: 25_000 }).toEqual([]);

  // The stranger's page, in a context with no session at all: the day is not
  // merely empty, it is not selectable.
  const anon = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const pub = await anon.newPage();
  await pub.goto('request');
  await expect(pub.getByText('Request a meeting')).toBeVisible({ timeout: 20_000 });
  // The stranger's page opens on THIS month and draws only the weeks it
  // needs, so in a month's last days next Monday can be off the grid
  // entirely (Sep 30 2026: the grid ends Oct 3, the day is Oct 5). Page to
  // it the way openAvailability does for his own view.
  if (day.slice(0, 7) !== iso(new Date()).slice(0, 7)) await pub.getByTestId('req-next').click();
  const cell = pub.getByLabel(day, { exact: true }).first();
  await expect.poll(async () => cell.getAttribute('aria-disabled'), { timeout: 15_000 }).toBe('true');
  await anon.close();

  // ── And All again offers the whole day, clash included — "enable all"
  // means all, which is the half of the toggle that is easy to get wrong.
  await page.getByTestId('av-all').click();
  await expect(slot('16:00', 'open')).toBeVisible();
  await expect.poll(() => publicSlots(day), { timeout: 25_000 }).toContain('15:00');

  // The record itself: one per day, and only the DIFFERENCES in it. 16:00 is
  // the only hour the rules would have got wrong, so it is the only entry.
  const pull = await api<{ changes: { id: string; type: string; payload: { on: string[] } }[] }>(
    { action: 'sync', cursor: 0, changes: [] }, token);
  const av = pull.changes.filter((c) => c.type === 'meetavail');
  expect(av, 'one record for the day, not one per tap').toHaveLength(1);
  expect(av[0]!.id).toBe(`meetavail_${day}`);
  expect(av[0]!.payload.on).toEqual(['16:00']);
});

test('nobody else gets an editor for a page that is not theirs', async ({ page }) => {
  test.setTimeout(120_000);
  await signup(page, `nx${Date.now()}`);
  await page.getByTestId('topbar-sync').click();   // the account button; it opens the menu
  await page.getByTestId('menu-requests').click();
  // The screen itself opens — the requests list is everyone's.
  await expect(page.getByTestId('requests-back')).toBeVisible({ timeout: 20_000 });
  // Give the owner check its round trip before believing the absence.
  await page.waitForTimeout(1_500);
  await expect(page.getByTestId('avail')).toHaveCount(0);
});

test('a day change draws no hours until that day answers, and a slot tap cannot cross days', async ({ page }) => {
  test.setTimeout(120_000);
  const day = nextMonday();
  const nextDay = iso(new Date(new Date(`${day}T12:00:00`).getTime() + 86_400_000)); // a Tuesday: same window
  await ownerSession(page);
  await openAvailability(page, day);

  // HOLD the next day's reply open: a loopback server answers before a tap can
  // land in the window this case is about.
  let release: () => void = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.route('**/api/index.php*', async (route) => {
    const body = route.request().postData() ?? '';
    if (body.includes('"meetreq_day"') && body.includes(nextDay)) await held;
    await route.continue();
  });
  const calls: string[] = [];
  page.on('request', (r) => { if ((r.postData() ?? '').includes('"meetreq_day"')) calls.push(r.postData()!); });

  await page.getByTestId('av-cell').and(page.getByLabel(nextDay, { exact: true })).click();
  await expect(page.getByTestId('av-dayhead')).toContainText(/Tuesday/);
  // The previous day's hours are not drawn under the new date.
  await expect(page.getByTestId('av-slot'), 'no hours until that day has answered').toHaveCount(0);
  await expect(page.getByTestId('av-all')).toHaveCount(0);

  release();
  await expect(page.getByTestId('av-slot').first()).toBeVisible({ timeout: 10_000 });
  // Every slot now belongs to the selected day.
  await expect(page.getByLabel(new RegExp(`^${nextDay} \\d\\d:\\d\\d (open|closed)$`)).first()).toBeVisible();
  await expect(page.getByLabel(new RegExp(`^${day} `))).toHaveCount(0);
});

test('a failed read of a day is retried by tapping the day again or the note, hours empty meanwhile', async ({ page }) => {
  test.setTimeout(120_000);
  const day = nextMonday();
  const nextDay = iso(new Date(new Date(`${day}T12:00:00`).getTime() + 86_400_000));
  await ownerSession(page);
  await openAvailability(page, day);

  // Fail the next day's read until told otherwise; hold the retry's answer open.
  let mode: 'fail' | 'hold' | 'pass' = 'fail';
  let release: () => void = () => {};
  const held = new Promise<void>((r) => { release = r; });
  let reads = 0;
  await page.route('**/api/index.php*', async (route) => {
    const body = route.request().postData() ?? '';
    if (body.includes('"meetreq_day"') && body.includes(nextDay)) {
      reads++;
      if (mode === 'fail') return route.abort();
      if (mode === 'hold') await held;
    }
    return route.continue();
  });

  const nextCell = page.getByTestId('av-cell').and(page.getByLabel(nextDay, { exact: true }));
  await nextCell.click();
  await expect(page.getByTestId('av-note')).toContainText(/try again/i, { timeout: 10_000 });
  await expect(page.getByTestId('av-slot')).toHaveCount(0);

  // Tapping the SAME day asks again; the hours stay empty while it is out.
  mode = 'hold';
  const before = reads;
  await nextCell.click();
  await expect.poll(() => reads).toBe(before + 1);
  await expect(page.getByTestId('av-slot')).toHaveCount(0);
  // A tap while it is out does not send a second read.
  await nextCell.click();
  await page.waitForTimeout(300);
  expect(reads).toBe(before + 1);
  release();
  await expect(page.getByTestId('av-slot').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('av-note')).toHaveCount(0);

  // And the note itself retries, after another failure.
  mode = 'fail';
  await page.getByTestId('av-cell').and(page.getByLabel(day, { exact: true })).click();
  await expect(page.getByTestId('av-slot').first()).toBeVisible({ timeout: 10_000 });
  await nextCell.click();
  await expect(page.getByTestId('av-note')).toBeVisible({ timeout: 10_000 });
  mode = 'pass';
  await page.getByTestId('av-note').click();
  await expect(page.getByTestId('av-slot').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.getByLabel(new RegExp(`^${nextDay} \\d\\d:\\d\\d (open|closed)$`)).first()).toBeVisible();
});

test('only the ticked calendars close hours, and a tick shows on the day at once', async ({ page }) => {
  test.setTimeout(180_000);
  const day = nextMonday();
  await ownerSession(page);
  const { token } = await api<{ token: string }>({ action: 'login', username: 'alex', password: 'e2epassword' });
  const now = Date.now();
  await api({ action: 'sync', cursor: 0, changes: [
    { id: `meetavail_${day}`, type: 'meetavail', updated: now, deleted: true, payload: { on: [] } },
    { id: 'rbwork', type: 'calendar', updated: now, payload: { name: 'Busy work', color: '#4f8cff', ord: 'x' } },
    { id: 'rbfun', type: 'calendar', updated: now, payload: { name: 'Not that busy', color: '#ff8c4f', ord: 'y' } },
    // Weekly, from three weeks before: the day asked about is not the one it is stored on.
    { id: 'rbev1', type: 'event', updated: now, payload: { text: 'Lesson', date: iso(new Date(new Date(`${day}T12:00:00`).getTime() - 21 * 86_400_000)), time: '11:00', repeat: { unit: 'week', n: 1 }, calendarId: 'rbwork', ord: 'x' } },
    { id: 'rbev2', type: 'event', updated: now, payload: { text: 'Chess', date: day, time: '13:00', repeat: null, calendarId: 'rbfun', ord: 'y' } },
  ] }, token);
  await page.reload();
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await openAvailability(page, day);

  const slot = (hm: string, state: 'open' | 'closed') => page.getByLabel(`${day} ${hm} ${state}`, { exact: true });
  const box = (name: string) => page.getByTestId(`busycal-${name}`);
  await expect(box('Busy work')).toHaveAttribute('aria-checked', 'true');
  await expect(box('Not that busy'), 'every calendar of his until he chooses').toHaveAttribute('aria-checked', 'true');
  await expect(slot('11:00', 'closed'), 'a weekly event closes this week too').toBeVisible();
  await expect(slot('13:00', 'closed')).toBeVisible();

  // The name ticks as its box does, and the hour follows without a wait for the sync.
  await page.getByTestId('busycal-row-Not that busy').click();
  await expect(box('Not that busy')).toHaveAttribute('aria-checked', 'false');
  await expect(slot('13:00', 'open')).toBeVisible();
  await expect(slot('11:00', 'closed')).toBeVisible();
  await expect.poll(() => publicSlots(day), { timeout: 25_000 }).toContain('13:00');
  expect(await publicSlots(day)).not.toContain('11:00');

  await box('Not that busy').click();
  await expect(slot('13:00', 'closed')).toBeVisible();
  await expect.poll(() => publicSlots(day), { timeout: 25_000 }).not.toContain('13:00');

  // The account outlives this case.
  await api({ action: 'sync', cursor: 0, changes: ['rbwork', 'rbfun', 'rbev1', 'rbev2'].map((id) => (
    { id, type: id.startsWith('rbev') ? 'event' : 'calendar', updated: Date.now() + 1000, deleted: true, payload: null })) }, token);
});
