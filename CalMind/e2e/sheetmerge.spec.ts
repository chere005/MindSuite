/**
 * The item window holds a copy of the record from when it opened. What another device wrote meanwhile is kept beside
 * what is saved here, words typed into it are not dropped with a record deleted elsewhere, and MindSuite's closing
 * window hears that there are some (`mindunsaved`, Desktop/closing.cjs).
 */
import { createHash } from 'node:crypto';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { bearer, enroll, expectSignedOut, uniqueUser } from './account';
import { doubleClick } from './clock';
import { elsewhere, partnerOf, sync } from './partner';
import { API, snapshotKey } from './port';

type Row = { id: string; type: string; deleted?: boolean; payload: Record<string, unknown> };
const words = /What\?/;

/** A reminder for today, sent, with the window open on it. Its id, and a way to write from another device. */
async function open(page: Page, text: string) {
  const user = uniqueUser('sm');
  await enroll(page, user);
  await page.getByTestId('tab-calendar').click();
  await page.getByTestId('tab-add').click();
  await page.getByTestId('add-kind-reminder').click();
  await page.getByTestId('add-text').fill(text);
  await page.getByText('Done', { exact: true }).last().click();
  const token = await bearer(page.request, user);
  let id = '';
  await expect.poll(async () => { id = (await sync(page, token, [])).find((r) => r.payload.text === text)?.id ?? ''; return id; }, { timeout: 20_000 }).not.toBe('');
  await doubleClick(page.getByText(text));
  await page.getByRole('button', { name: 'Edit' }).first().click();
  await expect(page.getByPlaceholder(words)).toBeVisible();
  const rows = async () => (JSON.parse((await page.evaluate((k) => localStorage.getItem(k), snapshotKey(user))) ?? '{"recs":[]}') as { recs: Row[] }).recs.filter((r) => !r.deleted && (r.type === 'reminder' || r.type === 'event'));
  return { user, token, id, rows };
}
/** Coming back to the window syncs (store.tsx). */
const nudge = (page: Page) => page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
const asked = (page: Page) => page.evaluate(() => !window.dispatchEvent(new Event('mindunsaved', { cancelable: true })));

for (const kind of ['reminder', 'event'] as const) {
  test(`words both devices changed are both kept${kind === 'event' ? ', through a change of kind' : ''}`, async ({ page }) => {
    test.setTimeout(120_000);
    const { token, id, rows } = await open(page, 'call the vet');
    await page.getByPlaceholder(words).fill('call the vet and the groomer');
    await elsewhere(page, token, id, { text: 'THEIR WORDS' });
    await expect.poll(async () => { await nudge(page); return (await rows()).map((r) => r.payload.text); }, { timeout: 45_000, intervals: [1_000] }).toContain('THEIR WORDS');
    if (kind === 'event') await page.getByTestId('kind-event').click();
    await page.getByText('Save', { exact: true }).click();
    await expect.poll(async () => (await rows()).map((r) => `${r.type}: ${String(r.payload.text)}`).sort(), { timeout: 10_000 }).toEqual([`${kind}: call the vet and the groomer`, 'reminder: THEIR WORDS'].sort());
  });
}

test('a day changed elsewhere stays, with the words changed here', async ({ page }) => {
  test.setTimeout(120_000);
  const { token, id, rows } = await open(page, 'call the vet');
  await page.getByPlaceholder(words).fill('call the vet at once');
  await elsewhere(page, token, id, { time: '15:00' });
  await expect.poll(async () => { await nudge(page); return (await rows()).map((r) => r.payload.time); }, { timeout: 45_000, intervals: [1_000] }).toContain('15:00');
  await page.getByText('Save', { exact: true }).click();
  await expect.poll(async () => (await rows()).map((r) => [r.payload.text, r.payload.time]), { timeout: 10_000 }).toEqual([['call the vet at once', '15:00']]);
});

test('words typed into an item deleted elsewhere stay, and Save files them', async ({ page }) => {
  test.setTimeout(120_000);
  const { token, id, rows } = await open(page, 'call the vet');
  await page.getByPlaceholder(words).fill('call the vet about the booster');
  await elsewhere(page, token, id, null);
  await expect.poll(async () => { await nudge(page); return (await rows()).length; }, { timeout: 45_000, intervals: [1_000] }).toBe(0);
  await expect(page.getByTestId('item-gone')).toBeVisible();
  await page.getByText('Save', { exact: true }).click();
  await expect.poll(async () => (await rows()).map((r) => r.payload.text), { timeout: 10_000 }).toEqual(['call the vet about the booster']);
});

test('the closing window hears of changes, and of nothing when there are none', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, 'call the vet');
  expect(await asked(page), 'opened, and nothing changed').toBe(false);
  await page.getByPlaceholder(words).fill('call the vet!');
  expect(await asked(page)).toBe(true);
  await page.getByPlaceholder(words).fill('call the vet');
  expect(await asked(page), 'put back').toBe(false);
  await page.getByPlaceholder(words).fill('call the vet!');
  await page.getByText('Cancel', { exact: true }).click();
  expect(await asked(page), 'left').toBe(false);
});

test("a partner's open note keeps what they change in it meanwhile", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const user = uniqueUser('sn');
  await enroll(page, user);
  const { token, notes } = await partnerOf(browser, page, user);
  const id = `n${Date.now()}`;
  const theirs = async () => (await sync(page, token, [])).filter((r) => r.type === 'note' && !r.deleted && r.payload.sectionId === notes.sectionId).map((r) => [r.payload.title, r.payload.body]).sort();
  await sync(page, token, [{ id, type: 'note', updated: Date.now(), payload: { title: 'plans', body: 'first', date: null, folderId: notes.folderId, sectionId: notes.sectionId, ord: 'V' } }]);
  await page.reload();
  await page.getByTestId('tab-notes').click();
  await page.getByTestId('pick-notes').click();
  await page.getByTestId(`pick-shared-${notes.folder}`).click();
  await page.getByTestId('shared-note-row').filter({ hasText: 'plans' }).click();

  // Not being typed in, the open note follows theirs.
  await elsewhere(page, token, id, { body: 'second' });
  await expect.poll(async () => { await nudge(page); return page.getByTestId('shared-note-body').innerText(); }, { timeout: 45_000, intervals: [1_000] }).toContain('second');

  // Being typed in, it stands still; saved, their words are kept beside mine, and their new title is not put back.
  await page.getByTestId('shared-note-body').click();
  await page.getByTestId('shared-note-edit').fill('MINE');
  await elsewhere(page, token, id, { title: 'plans for May', body: 'THEIRS' });
  await nudge(page);
  await page.waitForTimeout(35_000);
  await expect(page.getByTestId('shared-note-edit')).toHaveValue('MINE');
  await page.getByText(/← @/).click();
  await expect.poll(theirs, { timeout: 20_000 }).toEqual([['plans for May (other version)', 'THEIRS'], ['plans for May', 'MINE']]);
});

/** The open note of a partner, holding a file this device never fetched; what is in their section, and what each note there has attached. */
async function openTheirs(page: Page, browser: Browser) {
  const user = uniqueUser('su');
  await enroll(page, user);
  const { token, notes } = await partnerOf(browser, page, user);
  const post = async (data: Record<string, unknown>) => (await (await page.request.post(API, { headers: { Authorization: `Bearer ${token}` }, data })).json()) as { ok: boolean; changes?: Row[]; rejected?: string[] };
  const upload = async (text: string) => {
    const hash = createHash('sha256').update(text).digest('hex');
    expect((await post({ action: 'note_part_put', hash, size: text.length, data: Buffer.from(text).toString('base64') })).ok).toBe(true);
    return { bytes: text.length, parts: [hash] };
  };
  const id = `n${Date.now()}`;
  const document = { version: 1, text: await upload('first'), attachments: [{ name: 'plan.pdf', mime: 'application/pdf', ...await upload('not a real file') }] };
  expect((await post({ action: 'sync', note_documents: 1, cursor: 0, changes: [{ id, type: 'note', updated: Date.now(),
    payload: { title: 'plans', body: '', document, date: null, folderId: notes.folderId, sectionId: notes.sectionId, ord: 'V' } }] })).rejected).toEqual([]);
  const there = (r: Row) => r.type === 'note' && !r.deleted && r.payload.sectionId === notes.sectionId;
  const theirs = async () => (await sync(page, token, [])).filter(there).map((r) => [r.payload.title, String(r.payload.body).split('\n')[0]]).sort();
  const files = async () => (await post({ action: 'sync', note_documents: 1, cursor: 0, changes: [] })).changes!.filter(there).map((r) => (r.payload.document as typeof document).attachments.map((a) => a.name));
  await page.reload();
  await page.getByTestId('tab-notes').click();
  await page.getByTestId('pick-notes').click();
  await page.getByTestId(`pick-shared-${notes.folder}`).click();
  await page.getByTestId('shared-note-row').filter({ hasText: 'plans' }).click();
  await expect(page.getByTestId('shared-note-body')).toContainText('first');
  return { token, id, theirs, files };
}
const api = '**/api/index.php*';
const doing = (action: string) => (r: { postData(): string | null }) => (r.postData() ?? '').includes(`"action":"${action}"`);

test('what a partner wrote and this device has not been told of is kept beside what is saved here, its file too', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { token, id, theirs, files } = await openTheirs(page, browser);
  await page.route(api, (route) => (doing('shared_pull')(route.request()) ? route.abort() : route.fallback()));
  await elsewhere(page, token, id, { title: 'plans for May', body: 'THEIRS' });
  await page.getByTestId('shared-note-body').click();
  await page.getByTestId('shared-note-edit').fill('MINE');
  await page.getByTestId('shared-note-edit').blur();
  await expect.poll(theirs, { timeout: 20_000 }).toEqual([['plans for May (other version)', 'THEIRS'], ['plans for May', 'MINE']]);
  expect(await files()).toEqual([['plan.pdf'], ['plan.pdf']]);
});

test("words a partner's list refused stay in the open note whatever they write next, and are saved beside it", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { token, id, theirs } = await openTheirs(page, browser);
  await page.route(api, (route) => (doing('shared_put')(route.request()) ? route.fulfill({ status: 403, contentType: 'application/json', body: '{"ok":false,"error":"not sharing"}' }) : route.fallback()));
  await page.getByTestId('shared-note-body').click();
  await page.getByTestId('shared-note-edit').fill('MINE');
  const refused = page.waitForResponse((r) => r.status() === 403 && doing('shared_put')(r.request()), { timeout: 15_000 });
  await page.getByTestId('shared-note-edit').blur();
  await refused;
  await elsewhere(page, token, id, { body: 'THEIRS' });
  for (let i = 0; i < 2; i++) {
    const pulled = page.waitForResponse((r) => doing('shared_pull')(r.request()), { timeout: 45_000 });
    await nudge(page);
    await pulled;
  }
  await page.waitForTimeout(1_500);
  await expect(page.getByTestId('shared-note-body')).toContainText('MINE');
  await page.unroute(api);
  await page.getByTestId('shared-note-body').click();
  await page.getByTestId('shared-note-edit').fill('MINE again');
  await page.getByTestId('shared-note-edit').blur();
  await expect.poll(theirs, { timeout: 20_000 }).toEqual([['plans (other version)', 'THEIRS'], ['plans', 'MINE again']]);
});

const no = { status: 403, contentType: 'application/json', body: '{"ok":false,"error":"not sharing"}' };
/** Settings' line about what is kept, pressed: the window with it. */
async function openKept(page: Page) {
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  await page.getByTestId('open-kept-here').click();
  await expect(page.getByTestId('kept-here')).toBeVisible();
}
const keptKeys = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('calmind.kept.')));

test("a partner's note left after a refused save starts afresh, and what was typed is kept on this device until it is deleted", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { token, id, theirs } = await openTheirs(page, browser);
  await page.route(api, (route) => (doing('shared_put')(route.request()) ? route.fulfill({ status: 403, contentType: 'application/json', body: '{"ok":false,"error":"not sharing"}' }) : route.fallback()));
  await page.getByTestId('shared-note-body').click();
  await page.getByTestId('shared-note-edit').fill('MINE');
  const refused = page.waitForResponse((r) => r.status() === 403 && doing('shared_put')(r.request()), { timeout: 15_000 });
  await page.getByTestId('shared-note-edit').blur();
  await refused;
  await page.getByText(/← @/).click();
  await page.unroute(api);
  await elsewhere(page, token, id, { title: 'plans for May', body: 'THEIRS' });
  const row = page.getByTestId('shared-note-row').filter({ hasText: 'plans for May' });
  await expect.poll(async () => { await nudge(page); return row.count(); }, { timeout: 45_000, intervals: [1_000] }).toBe(1);
  await row.click();
  await expect(page.getByTestId('shared-note-body')).toContainText('THEIRS');
  await expect(page.getByTestId('shared-note-kept')).toBeVisible();
  // It follows them again…
  await elsewhere(page, token, id, { body: 'THEIRS, longer' });
  await expect.poll(async () => { await nudge(page); return page.getByTestId('shared-note-body').innerText(); }, { timeout: 45_000, intervals: [1_000] }).toContain('longer');
  // …and a delete of what is shown is one.
  await page.getByText('Delete', { exact: true }).click();
  await page.getByText('Delete', { exact: true }).click();
  await expect.poll(theirs, { timeout: 20_000 }).toEqual([]);
  // The words are still here, through a restart, and nothing sends them.
  await page.reload();
  await openKept(page);
  await expect(page.getByTestId('kept-edit')).toContainText('MINE');
  await page.getByTestId('kept-delete').click();
  await expect(page.getByTestId('kept-edit')).toHaveCount(1);
  await page.getByTestId('kept-delete').click();
  await expect(page.getByTestId('kept-edit')).toHaveCount(0);
  await expect.poll(() => keptKeys(page)).toEqual([]);
  expect(await theirs()).toEqual([]);
});

test('a kept edit is saved to their list at a press, beside what they wrote meanwhile', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { token, id, theirs } = await openTheirs(page, browser);
  await page.route(api, (route) => (doing('shared_put')(route.request()) ? route.fulfill(no) : route.fallback()));
  await page.getByTestId('shared-note-body').click();
  await page.getByTestId('shared-note-edit').fill('MINE');
  const refused = page.waitForResponse((r) => r.status() === 403 && doing('shared_put')(r.request()), { timeout: 15_000 });
  await page.getByTestId('shared-note-edit').blur();
  await refused;
  await page.getByText(/← @/).click();
  await expect(page.getByTestId('topbar-sync')).toHaveAccessibleName(/partner.*not saved.*kept on this device/i);
  await page.unroute(api);
  await elsewhere(page, token, id, { title: 'plans for May', body: 'THEIRS' });
  const row = page.getByTestId('shared-note-row').filter({ hasText: 'plans for May' });
  await expect.poll(async () => { await nudge(page); return row.count(); }, { timeout: 45_000, intervals: [1_000] }).toBe(1);
  await row.click();
  await page.getByTestId('shared-note-kept').click();
  await expect(page.getByTestId('kept-edit')).toContainText('MINE');
  await page.getByTestId('kept-again').click();
  await expect.poll(theirs, { timeout: 20_000 }).toEqual([['plans for May (other version)', 'THEIRS'], ['plans for May', 'MINE']]);
  await expect(page.getByTestId('kept-edit')).toHaveCount(0);
  await expect.poll(() => keptKeys(page)).toEqual([]);
});

test("the app closed before a partner's list answered: what was typed is kept, and gone once their list has it", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { theirs } = await openTheirs(page, browser);
  let reaches = false;
  await page.route(api, async (route) => {
    if (!doing('shared_put')(route.request())) return route.fallback();
    if (reaches) await route.fetch().catch(() => {}); // the server has it; the answer never comes
  });
  await page.getByTestId('shared-note-body').click();
  await page.getByTestId('shared-note-edit').fill('MINE, never answered');
  // Not even left: the page is closed with the cursor in the words.
  await page.reload();
  await openKept(page);
  await expect(page.getByTestId('kept-edit')).toContainText('MINE, never answered');
  expect((await theirs()).map((r) => r[1])).toEqual(['first']);
  // As a note of my own.
  await page.getByTestId('kept-own').click();
  await expect(page.getByTestId('kept-edit')).toHaveCount(0);
  await expect.poll(() => keptKeys(page)).toEqual([]);
  await page.reload();
  await expect.poll(() => page.evaluate(() => Object.entries(localStorage).some(([k, v]) => k.startsWith('calmind.snapshot.') && v.includes('"plans"')))).toBe(true);

  // The same again, but the server took it in: their list says it, so nothing is kept.
  await page.getByTestId('tab-notes').click();
  await page.getByTestId('pick-notes').click();
  await page.getByTestId(/^pick-shared-/).first().click();
  await page.getByTestId('shared-note-row').filter({ hasText: 'plans' }).click();
  reaches = true;
  await page.getByTestId('shared-note-body').click();
  await page.getByTestId('shared-note-edit').fill('MINE, taken in');
  await page.getByTestId('shared-note-edit').blur();
  await expect.poll(async () => (await theirs()).map((r) => r[1]), { timeout: 20_000 }).toEqual(['MINE, taken in']);
  expect(await keptKeys(page)).toHaveLength(1);
  await page.reload();
  await expect.poll(() => keptKeys(page), { timeout: 20_000 }).toEqual([]);
});

test('another account on this device never sees what was kept', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await openTheirs(page, browser);
  await page.route(api, (route) => (doing('shared_put')(route.request()) ? route.fulfill(no) : route.fallback()));
  await page.getByTestId('shared-note-body').click();
  await page.getByTestId('shared-note-edit').fill('MINE');
  await page.getByTestId('shared-note-edit').blur();
  await expect(page.getByTestId('shared-note-kept')).toBeVisible({ timeout: 15_000 });
  await page.getByText(/← @/).click();
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Sign out', { exact: true }).click();
  await expectSignedOut(page);
  expect(await keptKeys(page)).toHaveLength(1);
  await enroll(page, uniqueUser('sv'));
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  await expect(page.getByTestId('theme-midnight')).toBeVisible();
  await page.waitForTimeout(2_000);
  await expect(page.getByTestId('open-kept-here')).toHaveCount(0);
  await expect(page.getByTestId('topbar-sync')).not.toHaveAccessibleName(/partner/i);
  expect(await keptKeys(page)).toHaveLength(1);
});

test("Sign out says when a partner's list has not answered, and what was written stays for the next sign-in", async ({ page, browser }) => {
  test.setTimeout(180_000);
  await openTheirs(page, browser);
  await page.route(api, async (route) => { if (!doing('shared_put')(route.request())) await route.fallback(); }); // never answered
  await page.getByTestId('shared-note-body').click();
  await page.getByTestId('shared-note-edit').fill('MINE, still out');
  await page.getByTestId('shared-note-edit').blur();
  await expect.poll(() => keptKeys(page)).toHaveLength(1);
  await page.getByText(/← @/).click();
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Sign out', { exact: true }).click();
  await expect(page.getByTestId('toast')).toHaveText(/^1 change to your partner’s list has no answer yet\. What you wrote is kept on this device/, { timeout: 20_000 });
  await expect(page.getByTestId('topbar-sync'), 'still signed in').toBeVisible();
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Sign out', { exact: true }).click();
  await expectSignedOut(page);
  expect(await keptKeys(page)).toHaveLength(1);
});

test("words whose save is refused only after a partner's note was opened again are still saved with the next change", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { theirs } = await openTheirs(page, browser);
  let answer = () => {};
  const late = new Promise<void>((go) => { answer = go; });
  await page.route(api, async (route) => {
    if (!doing('shared_put')(route.request())) return route.fallback();
    await late;
    return route.fulfill({ status: 403, contentType: 'application/json', body: '{"ok":false,"error":"not sharing"}' });
  });
  await page.getByTestId('shared-note-body').click();
  await page.getByTestId('shared-note-edit').fill('MINE');
  await page.getByTestId('shared-note-edit').blur();
  await page.getByText(/← @/).click();
  await page.getByTestId('shared-note-row').filter({ hasText: 'plans' }).click();
  await expect(page.getByTestId('shared-note-body')).toContainText('MINE');
  const refused = page.waitForResponse((r) => r.status() === 403 && doing('shared_put')(r.request()), { timeout: 15_000 });
  answer();
  await refused;
  await page.waitForTimeout(1_500);
  await expect(page.getByTestId('shared-note-body')).toContainText('MINE');
  await page.unroute(api);
  await page.getByTestId('shared-note-title').click();
  await page.getByTestId('shared-note-title').fill('plans for June');
  await page.getByTestId('shared-note-title').blur();
  await expect.poll(theirs, { timeout: 20_000 }).toEqual([['plans for June', 'MINE']]);
});
