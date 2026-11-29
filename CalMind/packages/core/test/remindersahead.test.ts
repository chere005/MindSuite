/**
 * The wide Reminders pane at rest: which open reminders are late, which are
 * due today, and the next few dates with one due (src/remindersahead.ts). The
 * vectors in spec/remindersahead.json are the contract.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { remindersAhead } from '../src/remindersahead';
import type { AnyRec, Repeat } from '../src/types';

type Row = [string, string | null, string | null, boolean, string, string, boolean?, Repeat?];
type Case = {
  name: string;
  today: string;
  days?: number;
  folders?: string[];
  reminders: Row[];
  expect: { overdue: string[]; today: string[]; later: [string, string[]][] };
};
const contract = JSON.parse(readFileSync(fileURLToPath(new URL('../../../spec/remindersahead.json', import.meta.url)), 'utf8')) as { cases: Case[] };

const rec = ([id, due, time, done, folderId, ord, deleted, repeat]: Row): AnyRec => ({
  id, type: 'reminder', updated: 1, deleted: deleted ?? false,
  payload: { text: id, due, time, done, repeat: repeat ?? null, folderId, sectionId: 's', indent: 0, ord },
} as unknown as AnyRec);

describe('spec/remindersahead.json — the Reminders pane at rest', () => {
  for (const c of contract.cases) {
    it(c.name, () => {
      // Shuffled input: the order out must come from the rules, not the store.
      const recs = c.reminders.map(rec).reverse();
      const got = remindersAhead(recs, c.today, { days: c.days, folders: c.folders ?? null });
      expect({
        overdue: got.overdue.map((r) => r.id),
        today: got.today.map((r) => r.id),
        later: got.later.map((d) => [d.date, d.reminders.map((r) => r.id)]),
      }).toEqual(c.expect);
    });
  }

  it('ignores every other record type', () => {
    const recs = [
      { id: 'ev', type: 'event', updated: 1, payload: { text: 'x', date: '2026-11-28', time: null, ord: 'V' } },
      { id: 'n', type: 'note', updated: 1, payload: { title: 'x', date: '2026-11-28', ord: 'V' } },
    ] as unknown as AnyRec[];
    expect(remindersAhead(recs, '2026-11-28')).toEqual({ overdue: [], today: [], later: [] });
  });
});
