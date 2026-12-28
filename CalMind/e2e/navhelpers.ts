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

/** A row or heading of the navigator, by its whole name. */
export const navRow = (page: Page, id: 'nav-folder' | 'nav-section' | 'nav-note', name: string) =>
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
