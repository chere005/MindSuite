/**
 * Changing an item's KIND and its text in one visit keeps both.
 *
 * The edit sheet can do two things at once: retype the title, and change what
 * the item IS. Core's conversion works from the STORED record — it has to,
 * since it re-homes the row and mints the replacement — so anything typed in
 * the sheet beforehand was simply not part of it. Retype a reminder and turn
 * it into a note, and the note arrived carrying the words you had replaced,
 * with no sign anything had been dropped.
 *
 * Measured before the fix: typed "call the vet about the booster", the note's
 * title read "call the vet".
 *
 * The sheet already computes `title`, `finalDate`, `finalTime` and
 * `finalRepeat` for the ordinary save a few lines below. The conversion now
 * applies the same four to the record core hands back, so the two paths agree
 * about what the sheet said.
 *
 * Found by sweeping for the shape of the Reminders cluster bug — a handler
 * that saves, or converts, and then acts on a value the save did not reach.
 * That one read a stale `recs`; this one never read the edits at all.
 */
import { test, expect, type Page } from '@playwright/test';
import { enroll } from './account';
import { doubleClick } from './clock';
import { snapshotKey } from './port';

let seq = 0;
async function signup(page: Page): Promise<string> {
  const user = `ce${Date.now()}${seq++}`;
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 10_000 });
  return user;
}

/** A reminder on today, added through the Add tab from the calendar — the
 *  panel's own "+ Add" is gone (2026-08-20), and the tab inherits the day. */
async function addReminder(page: Page, text: string) {
  await page.getByTestId('tab-calendar').click();
  await page.getByTestId('tab-add').click();
  await page.getByTestId('add-kind-reminder').click();
  await page.getByTestId('add-text').fill(text);
  await page.getByText('Done', { exact: true }).click();
  await expect(page.getByTestId('day-tick').first()).toBeVisible({ timeout: 10_000 });
}

/** Open the edit sheet for a day-panel row: double tap in, then the pencil. */
async function openEditSheet(page: Page, text: string) {
  await doubleClick(page.getByText(text));
  await page.getByRole('button', { name: 'Edit' }).first().click();
  await expect(page.getByPlaceholder(/What\?/)).toBeVisible();
}

test('a reminder retyped AND turned into a note keeps the new words', async ({ page }) => {
  await signup(page);
  await addReminder(page, 'call the vet');
  await openEditSheet(page, 'call the vet');

  await page.getByPlaceholder(/What\?/).fill('call the vet about the booster');
  await page.getByTestId('kind-note').click();
  await page.getByText('Save', { exact: true }).click();

  // The conversion navigates to the new note, so its title field is the
  // answer — and it is the field, not the row, because a note's title is an
  // input and never appears in the page's text.
  await page.getByTestId('tab-notes').click();
  await expect
    .poll(async () => page.getByTestId('note-title').inputValue().catch(() => ''),
      { message: 'the note carries what was typed, not what was replaced', timeout: 10_000 })
    .toBe('call the vet about the booster');
});

test('…and the other direction, reminder to event, keeps it too', async ({ page }) => {
  await signup(page);
  await addReminder(page, 'collect parcel');
  await openEditSheet(page, 'collect parcel');

  await page.getByPlaceholder(/What\?/).fill('collect parcel from the depot');
  await page.getByTestId('kind-event').click();
  await page.getByText('Save', { exact: true }).click();

  // An event stays on the day panel, so the row itself is the evidence.
  await expect(page.getByText('collect parcel from the depot'), 'the event carries the new text')
    .toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('collect parcel', { exact: true }), 'and not the old')
    .toHaveCount(0);
});

/** The live record whose name is $name, from the snapshot the app saved. */
async function saved(page: Page, user: string, name: string): Promise<{ type: string; payload: Record<string, unknown> } | null> {
  return page.evaluate(([key, want]) => {
    const recs = (JSON.parse(localStorage.getItem(key!) ?? '{"recs":[]}') as { recs: { type: string; deleted?: boolean; payload: Record<string, unknown> }[] }).recs;
    return recs.find((r) => !r.deleted && (r.payload.text ?? r.payload.title) === want) ?? null;
  }, [snapshotKey(user), name]);
}

async function addEvent(page: Page, line: string, shown: string) {
  await page.getByTestId('tab-calendar').click();
  await page.getByTestId('tab-add').click();
  await page.getByTestId('add-kind-event').click();
  await page.getByTestId('add-text').fill(line);
  await page.getByText('Done', { exact: true }).last().click();
  await expect(page.getByText(shown, { exact: true })).toBeVisible({ timeout: 10_000 });
}

test('an event made a reminder says its end is kept, and gives it back as an event', async ({ page }) => {
  test.setTimeout(90_000);
  const user = await signup(page);
  await addEvent(page, 'review 2-3:30pm', 'review');
  await openEditSheet(page, 'review');

  await expect(page.getByTestId('item-kind-note'), 'an event as it is has nothing to say').toHaveCount(0);
  await page.getByTestId('kind-reminder').click();
  await expect(page.getByTestId('item-kind-note')).toHaveText('Reminders have no end time. 3:30pm is kept and comes back if this becomes an event again.');
  await page.getByText('Save', { exact: true }).click();
  await expect.poll(async () => (await saved(page, user, 'review'))?.type, { timeout: 10_000 }).toBe('reminder');

  // Edited as a reminder in between: an hour later.
  await openEditSheet(page, 'review');
  await page.getByPlaceholder('2pm', { exact: true }).fill('3pm');
  await page.getByText('Save', { exact: true }).click();
  await expect.poll(async () => (await saved(page, user, 'review'))?.payload.time, { timeout: 10_000 }).toBe('15:00');

  await openEditSheet(page, 'review');
  await page.getByTestId('kind-event').click();
  await expect(page.getByPlaceholder('4:30pm', { exact: true }), 'the end is on screen before the save').toBeVisible();
  await page.getByText('Save', { exact: true }).click();
  await expect.poll(async () => (await saved(page, user, 'review'))?.type, { timeout: 10_000 }).toBe('event');
  expect((await saved(page, user, 'review'))!.payload).toMatchObject({ time: '15:00', end: '16:30' });
});

test('an event made a note keeps its day, and its times as words', async ({ page }) => {
  test.setTimeout(90_000);
  const user = await signup(page);
  await addEvent(page, 'planning 2-3pm', 'planning');
  await openEditSheet(page, 'planning');
  await page.getByTestId('kind-note').click();
  await expect(page.getByTestId('item-kind-note')).toHaveText('Notes keep only the date. “2pm to 3pm” goes into the text.');
  await page.getByText('Save', { exact: true }).click();
  await expect(page.getByText('2pm to 3pm')).toBeVisible({ timeout: 10_000 });
  await expect.poll(async () => (await saved(page, user, 'planning'))?.type, { timeout: 10_000 }).toBe('note');
  expect((await saved(page, user, 'planning'))!.payload.date).toMatch(/^\d{4}-\d\d-\d\d$/);
});

test('a note added with a time keeps the time in its text', async ({ page }) => {
  await signup(page);
  await page.getByTestId('tab-add').click();
  await page.getByTestId('add-kind-note').click();
  await page.getByTestId('add-text').fill('call the bank 2pm');
  await page.getByText('Done', { exact: true }).last().click();
  await page.getByTestId('tab-notes').click();
  await expect(page.getByTestId('note-title')).toHaveValue('call the bank', { timeout: 10_000 });
  await expect(page.getByText('2pm', { exact: true })).toBeVisible();
});

test('a note renamed from the calendar keeps everything the sheet does not show', async ({ page }) => {
  test.setTimeout(90_000);
  const user = await signup(page);
  const now = new Date();
  await page.getByTestId('tab-notes').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('note-title').fill(`trip ${now.getMonth() + 1}/${now.getDate()}`);
  await page.getByTestId('note-title').blur(); // leaving the title files the day
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('note-attach-photo').click()]);
  await chooser.setFiles({ name: 'dot.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
  await expect(page.getByText('dot.png', { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect.poll(async () => (await saved(page, user, 'trip'))?.payload.date ?? null, { timeout: 10_000 }).not.toBeNull();

  await page.getByTestId('tab-calendar').click();
  const row = page.getByTestId('dp-note-row').first();
  const box = (await row.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await page.getByLabel('Edit').first().click();
  await page.getByPlaceholder(/What\?/).fill('trip north');
  await page.getByText('Save', { exact: true }).click();
  await expect.poll(async () => (await saved(page, user, 'trip north'))?.type, { timeout: 10_000 }).toBe('note');
  const doc = (await saved(page, user, 'trip north'))!.payload.document as { attachments: { name: string }[] } | undefined;
  expect(doc?.attachments.map((a) => a.name), 'its photo is still there').toEqual(['dot.png']);
});
