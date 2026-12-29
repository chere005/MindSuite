import { expect, type Browser, type Page } from '@playwright/test';
import { bearer, enroll, uniqueUser } from './account';
import { API } from './port';

/** Records written straight into an account, and a partner who shares folders with it, for the specs that need both. */
const pad = (n: number) => String(n).padStart(2, '0');
export const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

let made = 0;
export const rid = (p: string) => `${p}ll${String(++made).padStart(8, '0')}`;

export type Rec = { id: string; type: string; updated: number; deleted?: boolean; payload: Record<string, unknown> };

export async function sync(page: Page, token: string, changes: Rec[]) {
  const res = await page.request.post(API, { headers: { Authorization: `Bearer ${token}` }, data: { action: 'sync', cursor: 0, changes } });
  const body = await res.json() as { ok?: boolean; changes?: Rec[] };
  expect(body.ok, JSON.stringify(body).slice(0, 200)).toBeTruthy();
  return body.changes ?? [];
}

/** Another device's change to a record this account has, made on its latest version: `more` over its payload, or a delete. */
export async function elsewhere(page: Page, token: string, id: string, more: Record<string, unknown> | null) {
  const post = async (data: Record<string, unknown>) => (await (await page.request.post(API, { headers: { Authorization: `Bearer ${token}` }, data: { action: 'sync', ...data } })).json()) as { cursor: number; changes: Rec[]; unseen?: string[] };
  const { cursor, changes } = await post({ cursor: 0, changes: [] });
  const r = changes.find((c) => c.id === id)!;
  const res = await post({ cursor, changes: [{ ...r, updated: Date.now(), deleted: more === null, payload: { ...r.payload, ...more } }] });
  expect(res.unseen ?? []).toEqual([]);
}

/** A partner whose reminders folder is shared with `page`'s account: the handshake the app makes. With `events`, their calendar too, holding those. Their token and shared notes section, for a spec that writes there. */
export async function partnerOf(browser: Browser, page: Page, user: string, events: Record<string, unknown>[] = []) {
  const context = await browser.newContext();
  const other = await context.newPage();
  const otherUser = uniqueUser('llb');
  await enroll(other, otherUser);
  const token = await bearer(other.request, otherUser);
  let have: Rec[] = [];
  await expect.poll(async () => { have = await sync(other, token, []); return have.some((r) => r.type === 'section') && have.some((r) => r.type === 'folder' && r.payload.name === 'Reminders'); }, { timeout: 20_000 }).toBe(true);
  const mine = have.find((r) => r.type === 'folder' && r.payload.name === 'Reminders')!;
  const general = have.find((r) => r.type === 'section' && r.payload.folderId === mine.id)!;
  await sync(other, token, [{ id: rid('pr'), type: 'reminder', updated: Date.now(), payload: {
    text: 'Peel the garlic', due: day(0), time: null, done: false, repeat: null, folderId: mine.id, sectionId: general.id, indent: 0, ord: 'a0' } }]);
  const share = async (p: Page, partner: string, folders: boolean) => {
    await p.getByTestId('topbar-sync').click();
    await p.getByText('Settings', { exact: true }).click();
    await p.getByTestId('open-share').click();
    await p.getByTestId('share-add-partner').fill(partner);
    await p.getByTestId('share-add-partner').press('Enter');
    if (folders) await p.getByTestId('share-folders-Reminders').click();
    else await expect(p.getByText('sharing', { exact: true })).toBeVisible({ timeout: 15_000 });
    await p.getByText('Done', { exact: true }).click();
  };
  const long = { id: rid('ps'), type: 'section', updated: Date.now(), payload: { name: 'Everything the two of us still have to sort out before the holidays', folderId: mine.id, ord: 'a5' } };
  await sync(other, token, [long]);
  await other.reload();
  await share(other, user, true);
  await share(page, otherUser, false);
  // Their notes folder too, ticked on the share record the app just wrote.
  const all = await sync(other, token, []);
  const theirs = all.find((r) => r.type === 'folder' && r.payload.app === 'notes')!;
  const record = all.find((r) => r.type === 'share')!;
  const sel = (record.payload.sel ?? {}) as Record<string, Record<string, string[]>>;
  const noted = { id: rid('pn'), type: 'section', updated: Date.now(), payload: { name: 'Letters and lists we keep meaning to finish writing together', folderId: theirs.id, ord: 'a5' } };
  const calendar = all.find((r) => r.type === 'calendar')!;
  const more = { notefolders: [theirs.id], ...(events.length > 0 ? { calendars: [calendar.id] } : {}) };
  const theirEvents = events.map((payload, i) => ({ id: rid('pe'), type: 'event', updated: Date.now(), payload: { time: null, repeat: null, calendarId: calendar.id, ord: `a${i}`, ...payload } }));
  await sync(other, token, [noted, ...theirEvents, { ...record, updated: Date.now(), payload: { ...record.payload, ...more,
    sel: Object.fromEntries(Object.entries(sel).map(([who, one]) => [who, { ...one, ...more }])) } }]);
  await context.close();
  return { token, notes: { folderId: theirs.id, sectionId: noted.id, folder: String(theirs.payload.name) } };
}
