import { expect, type Page } from '@playwright/test';
import { bearer, enroll, uniqueUser } from './account';
import { sync, type Rec } from './partner';

/**
 * An account for the sidebar navigator's specs and screenshots: folders and sections enough to scroll both the lists and
 * the navigator, long names among them, one folder the rainbow menu hides on each page, one whose section is empty.
 */
export const LONG_FOLDER = 'Household chores and everything about the garden';
export const LONG_SECTION = 'Every week without fail, including the holidays';
export const LONG_NOTE = 'Sourdough starter and the weekend baking schedule for guests';

const FOLDERS: [string, string, [string, number][]][] = [
  [LONG_FOLDER, '#7dc2ed', [[LONG_SECTION, 14], ['Now and then', 9], ['Someday', 0]]],
  ['Work', '#f0b429', [['This sprint', 12], ['Waiting on others', 8], ['Later', 3]]],
  ['Travel', '#c4b5fd', [['Before the trip', 11], ['Bookings', 2]]],
];

export async function seedNavigator(page: Page): Promise<string> {
  const user = uniqueUser('nv');
  await enroll(page, user);
  const token = await bearer(page.request, user);
  let have: Rec[] = [];
  await expect.poll(async () => { have = await sync(page, token, []); return ['reminders', 'notes'].every((app) => have.some((r) => r.type === 'folder' && (r.payload.app ?? 'reminders') === app)); }, { timeout: 20_000 }).toBe(true);
  const recs: Rec[] = [];
  const put = (id: string, type: string, payload: Record<string, unknown>) => { recs.push({ id, type, updated: Date.now(), payload }); return id; };
  for (const [app, a] of [['reminders', 'r'], ['notes', 'n']] as const) {
    const item = (sectionId: string, folderId: string, i: number, text: string) => (app === 'reminders'
      ? put(`${sectionId}i${i}`, 'reminder', { text, due: null, time: null, done: false, repeat: null, folderId, sectionId, indent: 0, ord: `a${String(i).padStart(2, '0')}` })
      : put(`${sectionId}i${i}`, 'note', { title: text, body: `About ${text}`, date: null, folderId, sectionId, ord: `a${String(i).padStart(2, '0')}` }));
    FOLDERS.forEach(([name, color, sections], f) => {
      const fid = put(`nav${a}folder${f}`, 'folder', { name, color, ord: `z${f}`, app });
      sections.forEach(([sec, many], x) => {
        const sid = put(`nav${a}sec${f}${x}`, 'section', { name: sec, folderId: fid, ord: `a${x}` });
        for (let i = 0; i < many; i++) item(sid, fid, i, i === 1 ? `${LONG_NOTE} ${f}${x}` : `${sec.split(' ')[0]} item ${i + 1}`);
      });
    });
    const hidden = put(`nav${a}hidden`, 'folder', { name: 'Put away', color: '#888888', ord: 'zz', app });
    item(put(`nav${a}hiddensec`, 'section', { name: 'Old things', folderId: hidden, ord: 'a0' }), hidden, 0, 'Out of sight');
    const prefs = have.find((r) => r.id === `prefs_${app}`);
    put(`prefs_${app}`, 'pref', { ...prefs?.payload, lastView: 'all', hidden: [hidden] });
  }
  await sync(page, token, recs);
  await page.reload();
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('tab-reminders').click();
  await expect(page.getByTestId('nav-folder').filter({ hasText: 'Travel' })).toBeVisible({ timeout: 20_000 });
  return user;
}

/** A Tuesday; the grid of its month is five whole weeks, December 28 to January 31. */
export const AHEAD_TODAY = new Date(2026, 0, 6, 10);
export const LONG_CALENDAR = 'Work and everything the office plans for us';
export const LONG_EVENT = 'Quarterly planning review with the whole regional leadership team';
/** Seeded as if long ago: the page's clock stands at AHEAD_TODAY, and what is edited there must be the newer. */
const LONG_AGO = Date.UTC(2025, 11, 1);

/** What every group of the Calendar's navigator holds, on AHEAD_TODAY. The rainbow menu hides one calendar. */
export const AHEAD_EVENTS: [id: string, calendar: 'home' | 'work' | 'away', payload: Record<string, unknown>][] = [
  ['past', 'home', { text: 'Old thing', date: '2026-01-02' }],
  ['lake', 'home', { text: 'Trip to the lake', date: '2026-01-05', endDate: '2026-01-07' }],
  ['dentist', 'home', { text: 'Dentist', date: '2026-01-08', time: '11:00' }],
  ['haircut', 'home', { text: 'Haircut', date: '2026-01-11', time: '15:00' }],
  ['board', 'work', { text: 'Board meeting', date: '2026-01-13', time: '09:00' }],
  ['review', 'work', { text: LONG_EVENT, date: '2026-01-20', time: '14:00' }],
  ['ski', 'home', { text: 'Ski weekend', date: '2026-01-30', endDate: '2026-02-02' }],
  ['fair', 'home', { text: 'School fair', date: '2026-02-10' }],
  ['wedding', 'home', { text: 'Wedding', date: '2027-03-06' }],
  ['standup', 'work', { text: 'Standup', date: '2025-11-03', time: '09:30', repeat: { n: 1, unit: 'week' } }],
  ['payroll', 'work', { text: 'Payroll', date: '2025-12-15', repeat: { n: 1, unit: 'month' } }],
  ['sight', 'away', { text: 'Out of sight', date: '2026-01-09' }],
];

/** An account with those events, on the Calendar with the clock at AHEAD_TODAY. `write` is another device of the same account. */
export async function seedAhead(page: Page, events = AHEAD_EVENTS) {
  await page.clock.install({ time: AHEAD_TODAY });
  const user = uniqueUser('ah');
  await enroll(page, user);
  const token = await bearer(page.request, user);
  let have: Rec[] = [];
  await expect.poll(async () => { have = await sync(page, token, []); return have.some((r) => r.type === 'calendar'); }, { timeout: 20_000 }).toBe(true);
  const home = have.find((r) => r.type === 'calendar')!;
  const calendars = { home: home.id, work: 'aheadwork', away: 'aheadaway' };
  const event = (id: string, calendar: keyof typeof calendars, payload: Record<string, unknown>, updated = LONG_AGO): Rec =>
    ({ id: `ahead${id}`, type: 'event', updated, payload: { time: null, repeat: null, ord: `a${id}`, calendarId: calendars[calendar], ...payload } });
  await sync(page, token, [
    { id: calendars.work, type: 'calendar', updated: LONG_AGO, payload: { name: LONG_CALENDAR, color: '#f0b429', ord: 'y' } },
    { id: calendars.away, type: 'calendar', updated: LONG_AGO, payload: { name: 'Put away', color: '#888888', ord: 'z' } },
    { id: 'prefs_calendar', type: 'pref', updated: LONG_AGO, payload: { ...have.find((r) => r.id === 'prefs_calendar')?.payload, lastView: 'all', hidden: [calendars.away] } },
    ...events.map(([id, calendar, payload]) => event(id, calendar, payload)),
  ]);
  await page.reload();
  await expect(page.getByTestId('tab-calendar')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('tab-calendar').click();
  return { user, calendars, event, write: (recs: Rec[]) => sync(page, token, recs), have: () => sync(page, token, []) };
}

/** The groups as drawn, each by its name with its rows' words. */
export const aheadGroups = (page: Page) => page.getByTestId('wide-navigator').evaluate((nav) => {
  const groups: string[][] = [];
  for (const el of nav.querySelectorAll('[data-testid="nav-folder"], [data-testid="nav-event"]')) {
    const words = [...el.querySelectorAll('div[dir]')].map((x) => x.textContent).join(' | ');
    if (el.getAttribute('data-testid') === 'nav-folder') groups.push([words]); else groups.at(-1)!.push(words);
  }
  return groups;
});

/** A row or heading of the navigator, by its whole name. */
export const navRow = (page: Page, id: 'nav-folder' | 'nav-section' | 'nav-note' | 'nav-event', name: string) =>
  page.getByTestId('wide-navigator').getByTestId(id).filter({ has: page.getByText(name, { exact: true }) });
/** The highlighted row. */
export const navCurrent = (page: Page) => page.getByTestId('wide-navigator').locator('[aria-current="true"]');

/** Draw the text as a phone's setting would: each element that holds words of its own. */
export const enlarge = (page: Page, scale: number) => scale === 1 ? Promise.resolve() : page.evaluate((scale) => {
  const own = [...document.querySelectorAll<HTMLElement>('div[dir], span, input')].filter((el) => el.tagName === 'INPUT' || [...el.childNodes].some((n) => n.nodeType === 3));
  const sizes = own.map((el) => { const s = getComputedStyle(el); return [parseFloat(s.fontSize), parseFloat(s.lineHeight)] as const; });
  own.forEach((el, i) => {
    el.style.fontSize = `${sizes[i]![0] * scale}px`;
    if (sizes[i]![1]) el.style.lineHeight = `${sizes[i]![1] * scale}px`;
  });
}, scale);

/** Rows enough that each column of the manage window scrolls, long names among them, and one subscribed calendar. */
export async function seedManage(page: Page, many = 14): Promise<{ user: string; have: () => Promise<Rec[]> }> {
  const user = uniqueUser('mw');
  await enroll(page, user);
  const token = await bearer(page.request, user);
  await expect.poll(async () => { const have = await sync(page, token, []); return ['calendar', 'section', 'pref'].every((t) => have.some((r) => r.type === t)) || have.filter((r) => r.type === 'section').length > 2; }, { timeout: 20_000 }).toBe(true);
  const colors = ['#7dc2ed', '#f0b429', '#c4b5fd', '#f28b82', '#81c995'];
  const recs: Rec[] = [];
  for (let i = 0; i < many; i++) {
    const n = String(i).padStart(2, '0');
    const color = colors[i % colors.length]!;
    recs.push(
      { id: `mwfolder${n}`, type: 'folder', updated: Date.now(), payload: { name: i === 1 ? LONG_FOLDER : `Folder ${n}`, color, ord: `z${n}`, app: 'reminders' } },
      { id: `mwsection${n}`, type: 'section', updated: Date.now(), payload: { name: i === 1 ? LONG_SECTION : 'General', folderId: `mwfolder${n}`, ord: 'a0' } },
      { id: `mwcalendar${n}`, type: 'calendar', updated: Date.now(), payload: { name: i === 1 ? LONG_CALENDAR : `Calendar ${n}`, color, ord: `z${n}` } },
    );
  }
  recs.push({ id: 'mwsub', type: 'calsub', updated: Date.now(), payload: { name: 'Public holidays and every school closing day', color: '#81c995', url: 'https://feeds.example.com/holidays.ics', ord: 'z' } });
  await sync(page, token, recs);
  await page.reload();
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  return { user, have: () => sync(page, token, []) };
}
