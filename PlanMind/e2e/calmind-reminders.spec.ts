import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { shiftDate } from '../packages/core/src/parse';
import { apiLogin, farDate, login, resetPrefs, today } from './helpers';
import { OWNER, PARTNER } from './people';

// The reminders on CalMind's calendar as that day's to-dos (the owner, 2026-12-14): ticked or deleted in the planner only, and gone
// from both when deleted in CalMind. Desktop project.
const DIR = process.env.PLANMIND_E2E_CALMIND!;
const DAY = farDate(420);
const KEY = randomBytes(32).toString('hex');
const file = (user: string) => path.join(DIR, `records-${user}.json`);
function store(user: string, recs: Record<string, unknown>) {
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', createHash('sha256').update(KEY).digest(), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify({ seq: 1, recs })), cipher.final()]);
  writeFileSync(file(user), 'ENC1:' + Buffer.concat([iv, body]).toString('base64'));
}
const folder = (id: string) => ({ [id]: { id, type: 'folder', updated: 1, payload: { name: id, color: '#3366cc', ord: 'a' } } });
const rem = (id: string, text: string, folderId: string, time: string | null = null) =>
  ({ [id]: { id, type: 'reminder', updated: 1, payload: { text, due: DAY, time, done: false, repeat: null, folderId, sectionId: '', indent: 0, ord: id } } });
const share = (partner: string, folders: string[]) => ({ share: { id: 'share', type: 'share', updated: 1, payload: { partners: [partner], calendars: [], folders, notefolders: [] } } });
const LONG = 'Renew the car registration and take the inspection paperwork along to the county office';
const mine = (extra: Record<string, unknown> = {}) => ({ ...folder('f1'), ...rem('r1', 'Call the plumber', 'f1', '15:00'), ...rem('r2', LONG, 'f1'), ...share(PARTNER, []), ...extra });

test.beforeAll(() => { mkdirSync(DIR, { recursive: true }); writeFileSync(path.join(DIR, '.datakey'), KEY + '\n'); });
test.afterAll(() => { rmSync(file(OWNER), { force: true }); rmSync(file(PARTNER), { force: true }); });
test.afterEach(async ({ baseURL }) => { await resetPrefs(baseURL!); });

const openDay = async (page: Page) => {
  await page.locator('#jump-date').fill(DAY);
  await expect(page.locator('#sidebar .date-row.selected')).toHaveAttribute('data-date', DAY);
};
const row = (page: Page, text: string) => page.locator('.day-calrem', { hasText: text });

test('a CalMind reminder is a to-do of its day; a tick or delete here stays in the planner', async ({ page, baseURL }) => {
  store(OWNER, mine());
  store(PARTNER, { ...folder('s1'), ...folder('s2'), ...rem('p1', 'Partner shared errand', 's1'), ...rem('p2', 'Partner private errand', 's2'), ...share(OWNER, ['s1']) });
  const api = await apiLogin(baseURL!, OWNER);
  await api.post({ action: 'add', kind: 'todo', id: '6b1f2c3d-1111-4222-8333-444455556666', scope: 'day', date: DAY, owners: [OWNER], title: 'A planner to-do' });
  await login(page, OWNER);
  await openDay(page);
  await expect(row(page, 'Call the plumber')).toBeVisible();
  await expect(row(page, 'Call the plumber')).toContainText('3p');
  await expect(row(page, 'Partner shared errand')).toBeVisible();
  await expect(row(page, 'Partner private errand')).toHaveCount(0);
  const before = readFileSync(file(OWNER), 'utf8');

  await page.getByRole('checkbox', { name: 'Complete Call the plumber' }).click();
  await expect(page.getByRole('checkbox', { name: 'Reopen Call the plumber' })).toBeChecked();
  await page.getByRole('button', { name: `${LONG}, from CalMind` }).click();
  await row(page, LONG).getByRole('button', { name: /^Delete task/ }).click();
  await row(page, LONG).getByRole('button', { name: 'Confirm delete' }).click();
  await expect(row(page, LONG)).toHaveCount(0);

  await page.reload();
  await openDay(page);
  await expect(page.getByRole('checkbox', { name: 'Reopen Call the plumber' })).toBeChecked();
  await expect(row(page, 'Partner shared errand')).toBeVisible();
  await expect(row(page, LONG)).toHaveCount(0);
  expect(readFileSync(file(OWNER), 'utf8')).toBe(before);

  // Deleted in CalMind: gone here too.
  store(OWNER, { ...folder('f1'), ...share(PARTNER, []) });
  await page.reload();
  await openDay(page);
  await expect(row(page, 'Partner shared errand')).toBeVisible();
  await expect(row(page, 'Call the plumber')).toHaveCount(0);

  const snapshot = await api.snapshot();
  for (const t of snapshot.tasks.filter((x: { date: string }) => x.date === DAY)) { await api.post({ action: 'delete', id: t.id, revision: t.revision, confirm: true }); }
  await api.dispose();
});

// CalMind's carry-over in the planner, and the consumer boundary (AGENTS.md): an open CalMind reminder from an earlier day is on
// today's to-dos with its from date; ticking and deleting it act in the planner only, and CalMind's dir keeps every byte.
test('a late CalMind reminder is on today with its from date; ticking and deleting it leave CalMind\'s store as it was', async ({ page }) => {
  const due = shiftDate(today(), -3, 'day');
  const late = (id: string, text: string) => ({ [id]: { id, type: 'reminder', updated: 1, payload: { text, due, time: null, done: false, repeat: null, folderId: 'f1', sectionId: '', indent: 0, ord: id } } });
  store(OWNER, { ...folder('f1'), ...late('l1', 'Late CalMind errand'), ...late('l2', 'Late CalMind call'), ...share(PARTNER, []) });
  const digest = () => readdirSync(DIR).sort().map((name) => {
    const f = path.join(DIR, name);
    return [name, statSync(f).mode, createHash('sha256').update(readFileSync(f)).digest('hex')].join(' ');
  }).join('\n');
  const before = digest();
  try {
    await login(page, OWNER);
    await expect(row(page, 'Late CalMind errand')).toBeVisible();
    await expect(row(page, 'Late CalMind errand').locator('.day-from')).toBeVisible();
    await expect(row(page, 'Late CalMind call')).toBeVisible();

    await page.getByRole('checkbox', { name: 'Complete Late CalMind errand' }).click();
    await expect(page.getByRole('checkbox', { name: 'Reopen Late CalMind errand' })).toBeChecked();
    await page.getByRole('button', { name: 'Late CalMind call, from CalMind' }).click();
    await row(page, 'Late CalMind call').getByRole('button', { name: /^Delete task/ }).click();
    await row(page, 'Late CalMind call').getByRole('button', { name: 'Confirm delete' }).click();
    await expect(row(page, 'Late CalMind call')).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('checkbox', { name: 'Reopen Late CalMind errand' })).toBeChecked();
    await expect(row(page, 'Late CalMind call')).toHaveCount(0);
    expect(digest()).toBe(before);
  } finally {
    rmSync(file(OWNER), { force: true });
  }
});
