/**
 * Note documents in the real web app against the real PHP API: a long Unicode note with a photo through save, a reload
 * with the server's note actions cut off (text and photo from this device's parts), an edit made there, a second
 * device of the same account, a partner's shared editor (the attachment viewer there), the export file, both looks
 * (Midnight dark, Sage light), and the notes that existed before documents: one an old client wrote on the server and
 * one unsent in a pre-documents snapshot. The device-side mechanics (parts, recovery, cache repair) are
 * apps/app/test/notedocuments.test.ts; this is the screen a person touches. Screenshots land in this run's output dir
 * (notedocs-*.png) for the by-eye check.
 */
import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { enroll, signIn } from './account';
import { API, BASE, snapshotKey } from './port';

let seq = 0;
async function signup(page: Page): Promise<string> {
  const user = `nd${Date.now()}${seq++}`;
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  return user;
}

/** A real PNG (a colour gradient), so the preview has something to draw. */
function png(width: number, height: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 255]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = y * (width * 3 + 1) + 1 + x * 3;
      rows[o] = (x * 255) / width; rows[o + 1] = (y * 255) / height; rows[o + 2] = 160;
    }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

// Long and not ASCII: several 48 KiB parts, with multi-byte characters across their boundaries.
const LINE = 'Día 3 — Kyōto → 大阪, café ☕ & photos 📸 of the river; ünïcödé ✓';
const LONG = Array.from({ length: 1800 }, (_, i) => `${i + 1}. ${LINE}`).join('\n');
const OFFLINE_LINE = 'Written with the server cut off — 離線 ✓';
const EDITED = `${LONG}\n${OFFLINE_LINE}`;
const PHOTO = png(480, 320);
const TITLE = 'Trip notes ✓ 大阪';
const PHOTO_NAME = 'River at dusk 📸.png';

async function shoot(page: Page, name: string) {
  await page.screenshot({ path: test.info().outputPath(`notedocs-${name}.png`) });
}

/** Settings' Done is a ✓ button named Done (the last one open: the sharing sheet's sits above it). */
async function done(page: Page) {
  await page.getByRole('button', { name: 'Done', exact: true }).last().click();
}

async function settings(page: Page) {
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
}

async function theme(page: Page, name: 'midnight' | 'sage') {
  await settings(page);
  await page.getByTestId(`theme-${name}`).click();
  // The pick redraws the app in its colours, which may close Settings with it.
  const pick = page.getByTestId(`theme-${name}`);
  await expect(async () => {
    if (await pick.count()) await page.getByRole('button', { name: 'Done', exact: true }).last().click({ timeout: 1_500 });
    await expect(pick).toHaveCount(0, { timeout: 1_500 });
  }).toPass();
}

async function synced(page: Page) {
  await expect(page.getByTestId('topbar-sync')).toHaveAccessibleName(/Online — synced/, { timeout: 20_000 });
}

async function openNote(page: Page, title: string) {
  await page.getByTestId('tab-notes').click();
  await page.getByTestId('note-row').filter({ hasText: title }).click({ timeout: 20_000 });
}

/** The server's note actions refused at the network, as with no signal; the sign-in check still answers. */
async function cutNoteActions(page: Page): Promise<string[]> {
  const cut: string[] = [];
  await page.route('**/api/index.php', async (route) => {
    let action = '';
    try { action = String((route.request().postDataJSON() as { action?: unknown } | null)?.action ?? ''); } catch { /* not JSON */ }
    if (['sync', 'note_part_get', 'note_part_put', 'shared_pull', 'shared_put', 'spaces'].includes(action)) {
      cut.push(action);
      return route.abort('internetdisconnected');
    }
    return route.continue();
  });
  return cut;
}

/** The API as an old client calls it, from this page (its origin, its cookie session, the CSRF secret from whoami). */
async function oldClient(page: Page, body: Record<string, unknown>) {
  const reply = await page.evaluate(async ([api, req]) => {
    const post = (data: unknown, headers: Record<string, string> = {}) => fetch(api, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data),
    });
    const who = await (await post({ action: 'whoami' })).json() as { csrf: string };
    const res = await post(req, { 'X-CSRF-Token': who.csrf });
    return { status: res.status, text: await res.text() };
  }, [API, body] as const);
  expect(reply.status, reply.text).toBe(200);
  return JSON.parse(reply.text) as { changes: { id: string; type: string; updated: number; payload: Record<string, unknown> }[] };
}

test('a long Unicode note with a photo: save, offline reload and edit, second device, partner preview, export, dark and light', async ({ browser }) => {
  test.setTimeout(420_000);
  const ctxA = await browser.newContext({ acceptDownloads: true });
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const userB = await signup(pageB);
  const userA = await signup(pageA);

  await test.step('write the note and attach the photo', async () => {
    await pageA.getByTestId('tab-notes').click();
    await pageA.getByTestId('secadd-General').first().click();
    await pageA.getByTestId('note-title').fill(TITLE);
    await pageA.getByTestId('note-body-view').click();
    await pageA.getByTestId('note-body-edit').fill(LONG);
    const [chooser] = await Promise.all([
      pageA.waitForEvent('filechooser'),
      pageA.getByTestId('note-attach-photo').click(),
    ]);
    await chooser.setFiles({ name: PHOTO_NAME, mimeType: 'image/png', buffer: PHOTO });
    const pill = pageA.getByText(PHOTO_NAME, { exact: true });
    await expect(pill).toBeVisible({ timeout: 10_000 });
    await pill.scrollIntoViewIfNeeded();
    await shoot(pageA, 'editor-dark');
    await pill.click();
    const preview = pageA.getByRole('img', { name: PHOTO_NAME });
    await expect(preview).toBeVisible({ timeout: 10_000 });
    await preview.scrollIntoViewIfNeeded();
    await shoot(pageA, 'preview-dark');
    await pageA.getByText('Close preview', { exact: true }).click();
    await pageA.getByTestId('note-back').click();
    await expect(pageA.getByTestId('note-row').filter({ hasText: TITLE })).toBeVisible();
    await synced(pageA);
    await shoot(pageA, 'list-dark');
    // The saved snapshot names the text by its parts: the long body is not in it.
    const raw = await pageA.evaluate((k) => localStorage.getItem(k), snapshotKey(userA));
    expect(raw).toContain('"noteDocuments":1');
    expect(raw).not.toContain(LINE);
  });

  await test.step('reload with the server cut off: text and photo from this device, and an edit made there', async () => {
    const cut = await cutNoteActions(pageA);
    await pageA.reload();
    await openNote(pageA, TITLE);
    await expect(pageA.getByText(`1800. ${LINE}`)).toBeVisible({ timeout: 15_000 });
    const pill = pageA.getByText(PHOTO_NAME, { exact: true });
    await pill.scrollIntoViewIfNeeded();
    await pill.click();
    await expect(pageA.getByRole('img', { name: PHOTO_NAME })).toBeVisible({ timeout: 10_000 });
    await pageA.getByText('Close preview', { exact: true }).click();
    expect(cut.filter((a) => a === 'note_part_get'), 'no part was fetched: they came from this device').toEqual([]);
    await pageA.getByTestId('note-body-view').click();
    await pageA.getByTestId('note-body-edit').fill(EDITED);
    await pageA.getByTestId('note-back').click();
    // Still cut off: the edit is unsent, in parts on this device, and comes back whole after another reload.
    await pageA.reload();
    await openNote(pageA, TITLE);
    await expect(pageA.getByText(OFFLINE_LINE)).toBeVisible({ timeout: 15_000 });
    await expect(pageA.getByText(PHOTO_NAME, { exact: true })).toBeVisible();
    await pageA.getByTestId('note-back').click();
    expect(cut.length, 'the server was asked and refused').toBeGreaterThan(0);
    await pageA.unroute('**/api/index.php');
    await pageA.reload();
    await synced(pageA);
  });

  await test.step('a second device of the same account gets the edited text and the photo', async () => {
    const ctxA2 = await browser.newContext();
    const pageA2 = await ctxA2.newPage();
    await signIn(pageA2, userA);
    await openNote(pageA2, TITLE);
    await expect(pageA2.getByText(OFFLINE_LINE)).toBeVisible({ timeout: 20_000 });
    await expect(pageA2.getByText(`1800. ${LINE}`)).toBeVisible();
    const pill = pageA2.getByText(PHOTO_NAME, { exact: true });
    await pill.scrollIntoViewIfNeeded();
    await pill.click();
    await expect(pageA2.getByRole('img', { name: PHOTO_NAME })).toBeVisible({ timeout: 10_000 });
    await ctxA2.close();
  });

  await test.step("a partner opens the note in the shared editor and views the photo through the share", async () => {
    await settings(pageA);
    await pageA.getByTestId('open-share').click();
    await pageA.getByTestId('share-add-partner').fill(userB);
    await pageA.getByTestId('share-add-partner').press('Enter');
    await pageA.getByTestId('share-notefolders-General').click();
    await done(pageA);
    await settings(pageB);
    await pageB.getByTestId('open-share').click();
    await pageB.getByTestId('share-add-partner').fill(userA);
    await pageB.getByTestId('share-add-partner').press('Enter');
    await expect(pageB.getByText('sharing', { exact: true })).toBeVisible({ timeout: 10_000 });
    await done(pageB);
    await pageB.getByTestId('tab-notes').click();
    await pageB.getByTestId('pick-notes').click();
    await pageB.getByTestId('pick-shared-General').click();
    await pageB.getByTestId('shared-note-row').filter({ hasText: TITLE }).click({ timeout: 15_000 });
    await expect(pageB.getByText(OFFLINE_LINE)).toBeVisible({ timeout: 15_000 });
    const sharedPill = pageB.getByText(PHOTO_NAME, { exact: true });
    await sharedPill.scrollIntoViewIfNeeded();
    await expect(pageB.getByTestId('note-attach-photo'), 'a partner views, never attaches').toHaveCount(0);
    await sharedPill.click();
    const sharedPreview = pageB.getByRole('img', { name: PHOTO_NAME });
    await expect(sharedPreview).toBeVisible({ timeout: 10_000 });
    await sharedPreview.scrollIntoViewIfNeeded();
    await shoot(pageB, 'shared-preview-dark');
  });

  await test.step('export: the photo bytes are in the file, the long text whole', async () => {
    await settings(pageA);
    const [download] = await Promise.all([pageA.waitForEvent('download'), pageA.getByTestId('export-data').click()]);
    const file = JSON.parse(await readFile(await download.path(), 'utf8')) as {
      records: { type: string; payload: { title?: string; body?: string } }[];
      attachments?: { name: string; mime: string; data: string }[];
    };
    expect(file.attachments?.map((a) => [a.name, a.mime])).toEqual([[PHOTO_NAME, 'image/png']]);
    expect(Buffer.from(file.attachments![0]!.data, 'base64').equals(PHOTO)).toBe(true);
    expect(file.records.find((r) => r.payload.title === TITLE)?.payload.body).toBe(EDITED);
    await done(pageA);
  });

  await test.step('light (Sage): the same screens', async () => {
    await theme(pageA, 'sage');
    await openNote(pageA, TITLE);
    const lightPill = pageA.getByText(PHOTO_NAME, { exact: true });
    await lightPill.scrollIntoViewIfNeeded();
    await shoot(pageA, 'editor-light');
    await lightPill.click();
    await pageA.getByRole('img', { name: PHOTO_NAME }).scrollIntoViewIfNeeded();
    await shoot(pageA, 'preview-light');
    await pageA.getByTestId('note-back').click();
    await shoot(pageA, 'list-light');
    await pageB.getByText(/^← @/).click(); // out of the shared note, back to a screen with the account menu
    await shoot(pageB, 'shared-list-dark');
    await theme(pageB, 'sage');
    await pageB.getByTestId('tab-notes').click();
    const row = pageB.getByTestId('shared-note-row').filter({ hasText: TITLE });
    if (!(await row.isVisible())) {
      await pageB.getByTestId('pick-notes').click();
      await pageB.getByTestId('pick-shared-General').click();
    }
    await shoot(pageB, 'shared-list-light');
    await pageB.getByTestId('shared-note-row').filter({ hasText: TITLE }).click();
    const lightShared = pageB.getByText(PHOTO_NAME, { exact: true });
    await lightShared.scrollIntoViewIfNeeded();
    await lightShared.click();
    await pageB.getByRole('img', { name: PHOTO_NAME }).scrollIntoViewIfNeeded();
    await shoot(pageB, 'shared-preview-light');
  });

  await ctxA.close();
  await ctxB.close();
});

test('notes from before documents: an old client\'s note and an unsent pre-documents snapshot both survive and move to documents', async ({ page }) => {
  test.setTimeout(240_000);
  const user = await signup(page);
  const OLD = 'Written by an old build — ünïcödé 📸\n'.repeat(40).trim();
  const UNSENT = 'Unsent before the update — 未送信 ✓';

  // A seed note made here tells an old client which folder and section to write into.
  await page.getByTestId('tab-notes').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('note-title').fill('Seed');
  await page.getByTestId('note-body-view').click();
  await page.getByTestId('note-body-edit').fill('seed');
  await page.getByTestId('note-back').click();
  await synced(page);
  const seed = await expect.poll(async () => (await oldClient(page, { action: 'sync', cursor: 0, changes: [] }))
    .changes.find((r) => r.type === 'note' && r.payload.title === 'Seed'), { timeout: 15_000 }).toBeTruthy()
    .then(async () => (await oldClient(page, { action: 'sync', cursor: 0, changes: [] })).changes.find((r) => r.type === 'note' && r.payload.title === 'Seed')!);
  const place = { date: null, folderId: seed.payload.folderId, sectionId: seed.payload.sectionId };
  await oldClient(page, { action: 'sync', cursor: 0, changes: [
    { id: 'old-client-note', type: 'note', updated: Date.now(), payload: { title: 'From the old build', body: OLD, ord: 'a1', ...place } },
  ] });

  // A snapshot as a build before documents saved it: inline bodies, no noteDocuments mark, an edit not yet sent.
  await page.goto(API); // this origin, with the app not running to save over the key
  await page.evaluate(([key, snap]) => localStorage.setItem(key, snap), [snapshotKey(user), JSON.stringify({
    cursor: 0, dirty: ['legacy-unsent'],
    recs: [{ id: 'legacy-unsent', type: 'note', updated: Date.now(), payload: { title: 'Unsent legacy', body: UNSENT, ord: 'a2', ...place } }],
  })] as const);
  await page.goto(BASE);
  await openNote(page, 'Unsent legacy');
  await expect(page.getByText(UNSENT)).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('note-back').click();
  await openNote(page, 'From the old build');
  await expect(page.getByText('Written by an old build — ünïcödé 📸').first()).toBeVisible({ timeout: 15_000 });
  // An edit here makes the old note a document.
  await page.getByTestId('note-body-view').click();
  await page.getByTestId('note-body-edit').fill(`${OLD}\nEdited after the update ✓`);
  await page.getByTestId('note-back').click();
  await synced(page);
  await expect.poll(async () => JSON.parse(await page.evaluate((k) => localStorage.getItem(k) ?? '{}', snapshotKey(user))).noteDocuments).toBe(1);

  // On the server both are documents now (no inline body), and an old client still reads their text.
  await expect.poll(async () => (await oldClient(page, { action: 'sync', note_documents: 1, cursor: 0, changes: [] }))
    .changes.find((r) => r.id === 'old-client-note')?.payload.document !== undefined, { timeout: 20_000 }).toBe(true);
  const now = await oldClient(page, { action: 'sync', note_documents: 1, cursor: 0, changes: [] });
  for (const id of ['legacy-unsent', 'old-client-note']) {
    const rec = now.changes.find((r) => r.id === id)!;
    expect(rec.payload.body, id).toBe('');
    expect((rec.payload.document as { version: number }).version, id).toBe(1);
  }
  const legacy = await oldClient(page, { action: 'sync', cursor: 0, changes: [] });
  expect(legacy.changes.find((r) => r.id === 'legacy-unsent')!.payload.body).toBe(UNSENT);
  expect(legacy.changes.find((r) => r.id === 'old-client-note')!.payload.body).toBe(`${OLD}\nEdited after the update ✓`);

  // An old build edits the note this build turned into a document: accepted (once refused, and misread there as
  // "too long"), stored as a document, and read by a device with documents.
  const OLD_EDIT = 'Edited again on the old build — 旧 ✓';
  const projected = legacy.changes.find((r) => r.id === 'old-client-note')!;
  // (Its cursor is where its pull ended, as every build sends it: a push from 0 would say it had read nothing.)
  const wrote = await oldClient(page, { action: 'sync', cursor: (legacy as unknown as { cursor: number }).cursor, changes: [
    { ...projected, updated: Date.now() + 1000, payload: { ...projected.payload, body: OLD_EDIT } },
  ] }) as unknown as { rejected: string[] };
  expect(wrote.rejected).toEqual([]);

  // And a fresh device reads all of them whole.
  const fresh = await page.context().browser()!.newContext();
  const other = await fresh.newPage();
  await signIn(other, user);
  await openNote(other, 'Unsent legacy');
  await expect(other.getByText(UNSENT)).toBeVisible({ timeout: 15_000 });
  await other.getByTestId('note-back').click();
  await openNote(other, 'From the old build'); // one row: an edit of what it had read makes no copy
  await expect(other.getByText(OLD_EDIT)).toBeVisible({ timeout: 15_000 });
  await fresh.close();
});

test('typing at the top of a long note keeps this device\'s part store bounded, and the typing survives a reload', async ({ page }) => {
  test.setTimeout(240_000);
  const user = await signup(page);
  await page.getByTestId('tab-notes').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('note-title').fill('Typed at the top');
  await page.getByTestId('note-body-view').click();
  await page.getByTestId('note-body-edit').fill(LONG);
  const parts = () => page.evaluate((scope) => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('CalMindNoteDocuments');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const count = open.result.transaction('parts').objectStore('parts').count(IDBKeyRange.bound([scope], [scope, []]));
      count.onsuccess = () => { resolve(count.result); open.result.close(); };
      count.onerror = () => reject(count.error);
    };
  }), snapshotKey(user));
  const live = Math.ceil(Buffer.byteLength(LONG) / 49152);
  const TYPED = 'Ein Satz oben — 上 ✓ '.repeat(10).slice(0, 200);
  await page.getByTestId('note-body-edit').evaluate((el: HTMLTextAreaElement) => { el.focus(); el.setSelectionRange(0, 0); });
  let most = 0;
  for (let i = 0; i < TYPED.length; i += 20) {
    await page.getByTestId('note-body-edit').pressSequentially(TYPED.slice(i, i + 20));
    most = Math.max(most, await parts());
  }
  await page.getByTestId('note-back').click();
  await synced(page);
  most = Math.max(most, await parts());
  // Every save of an edit at the top writes every part after it: without collection that is live parts per keystroke.
  expect(most, `at most ${most} parts for ${live} live`).toBeLessThanOrEqual(2 * live + 32);
  await page.reload();
  await openNote(page, 'Typed at the top');
  await expect(page.getByText(`${TYPED}1. ${LINE}`)).toBeVisible({ timeout: 15_000 });
});

test("a full account's note storage says so in its own words: never too long, no 64 KB, no split", async ({ page }) => {
  test.setTimeout(180_000);
  const FULL = /could not sync — your account’s storage for note attachments is full\. This note is on this device only for now\. Remove photos, files or long notes you no longer need; the space comes back within an hour\./;
  const LONG_TITLE = 'Kyōto and Ōsaka in late November — every temple, café and river walk, with photos 📸 大阪 ✓';
  await signup(page);
  // The server's real 413 for a full part store, as note-documents.php sends it (server/tools/note-documents-test.php
  // pins that reply); filling a real cap here would mean thousands of uploads.
  let refusedPuts = 0;
  await page.route('**/api/index.php', async (route) => {
    let action = '';
    try { action = String((route.request().postDataJSON() as { action?: unknown } | null)?.action ?? ''); } catch { /* not JSON */ }
    if (action !== 'note_part_put') return route.continue();
    refusedPuts++;
    return route.fulfill({ status: 413, contentType: 'application/json',
      body: JSON.stringify({ ok: false, error: 'note document storage is full', reason: 'storage_full' }) });
  });
  await page.getByTestId('tab-notes').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('note-title').fill(LONG_TITLE);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('note-attach-photo').click()]);
  await chooser.setFiles({ name: PHOTO_NAME, mimeType: 'image/png', buffer: PHOTO });
  await expect(page.getByText(PHOTO_NAME, { exact: true })).toBeVisible({ timeout: 10_000 });

  const line = page.getByTestId('note-storage-full');
  await expect(line).toHaveText(/^Not synced — your account’s storage for note attachments is full\./, { timeout: 20_000 });
  expect(refusedPuts).toBeGreaterThan(0);
  await expect(page.getByTestId('note-toolong')).toHaveCount(0);
  await expect(page.getByTestId('note-split')).toHaveCount(0);
  await expect(page.getByText(/too long|64 KB/i)).toHaveCount(0);
  await line.scrollIntoViewIfNeeded();
  await shoot(page, 'storagefull-editor-dark-phone');
  await page.getByTestId('note-back').click();
  await expect(page.getByTestId('topbar-sync')).toHaveAccessibleName(FULL);
  await expect(page.getByTestId('topbar-sync')).toHaveAccessibleName(new RegExp(`account menu\\. “${LONG_TITLE}” could not sync`));

  // Settings and the editor, phone and desktop width, dark (Midnight) then light (Sage). A width change redraws the
  // layout and closes Settings, so each width opens it afresh.
  const widths = { phone: { width: 420, height: 900 }, desktop: { width: 1280, height: 860 } } as const;
  for (const look of ['dark', 'light'] as const) {
    if (look === 'light') await theme(page, 'sage');
    for (const [name, size] of Object.entries(widths)) {
      await page.setViewportSize(size);
      await settings(page);
      await expect(page.getByText(FULL)).toBeVisible();
      await expect(page.getByTestId('open-refused-note')).toHaveCount(0);
      await expect(page.getByTestId('split-refused-note')).toHaveCount(0);
      await page.waitForTimeout(600); // the sheet fades in; the by-eye shot wants it settled
      await shoot(page, `storagefull-settings-${look}-${name}`);
      // Settings names the note and opens it (no shorten wording, no split): the way to the note's photos.
      const open = page.getByTestId('open-storage-full-note');
      await expect(open).toHaveText(`Open “${LONG_TITLE}”`);
      await open.click();
      const here = page.getByTestId('note-storage-full');
      await expect(here).toBeVisible();
      await expect(page.getByTestId('note-toolong')).toHaveCount(0);
      await here.scrollIntoViewIfNeeded();
      await shoot(page, `storagefull-editor-${look}-${name}`);
      await page.getByTestId('note-back').click({ timeout: 1_500 }).catch(() => {});
    }
  }
});
