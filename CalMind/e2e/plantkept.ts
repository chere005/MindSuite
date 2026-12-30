import { expect, type Page } from '@playwright/test';

/**
 * The window of what is kept on this device, with long words in it: edits a partner's list did not take, one of them
 * expanded by itself, and a damaged copy with an unsent change that could be read and one that could not. Left open.
 * `edits` false: the damaged copy alone, at the top of the window. `unplantKept` takes it all away again.
 */
export async function openPlantedKept(page: Page, edits = true) {
  await page.evaluate((withEdits) => {
    const own = Object.keys(localStorage).map((k) => /^calmind\.snapshot\.([^.~]+)@(.+)$/.exec(k)).find((m) => m && !m[2]!.includes('.damaged.'))!;
    const long = 'A line somebody wrote for both of them, about the train, the tickets and who brings what on the day itself. ';
    const note = (id: string, title: string, body: string) => ({ id, type: 'note', updated: 1, payload: { title, body, date: '2026-12-29', folderId: 'pf', sectionId: 'ps', ord: 'a' } });
    const put = (id: string, rec: unknown, list: string) => withEdits && localStorage.setItem(`calmind.kept.${own[1]}@${own[2]}#${id}`, JSON.stringify({ v: 1, id, partner: 'sam', rec, at: 1_798_500_000_000, list }));
    put('plantkeptone', note('pn1', 'Letters and lists we keep meaning to finish writing together before the holidays', `${long.repeat(3)}\n`.repeat(12)), 'Notes, Everything the two of us still have to sort out');
    put('plantkepttwo', { id: 'pr1', type: 'reminder', updated: 1, payload: { text: 'Peel the garlic', due: '2026-12-29', time: '15:00', done: false, repeat: { n: 2, unit: 'week' }, folderId: 'pf', sectionId: 'ps', indent: 0, ord: 'a' } }, 'Reminders');
    localStorage.setItem(`calmind.snapshot.${own[1]}@${own[2]}.damaged.1798400000000`,
      `{"cursor":4,"dirty":["pd1","lost1"],"recs":[${JSON.stringify(note('pd1', 'A note not sent when the lists were damaged', long.repeat(8)))},{"id":"lost1","type":"no`);
  }, edits);
  await page.reload();
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  await page.getByTestId('open-kept-here').click();
  await expect(page.getByTestId('kept-edit')).toHaveCount(edits ? 2 : 0);
  await expect(page.getByTestId('kept-copy')).toHaveCount(1);
}

export const unplantKept = (page: Page) => page.evaluate(() => {
  for (const k of Object.keys(localStorage)) if (/#plantkept/.test(k) || k.endsWith('.damaged.1798400000000')) localStorage.removeItem(k);
});
