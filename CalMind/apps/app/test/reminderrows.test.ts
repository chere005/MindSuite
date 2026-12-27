/**
 * The wide Reminders pane's rows (components/reminderrows.ts): a late row's
 * chip is the list's own words, and the pane's Today card rebuilds only when
 * what it shows changes, not on every store write.
 */
import { describe, expect, test } from 'vitest';
import { remindersAhead, type AnyRec } from '@calmind/core';
import { dueChip, shownKey } from '../src/components/reminderrows';

const rem = (id: string, due: string | null, extra: Record<string, unknown> = {}) => ({
  id, type: 'reminder', updated: 1, deleted: false,
  payload: { text: `Text ${id}`, due, time: null, done: false, repeat: null, folderId: 'f', sectionId: 's', indent: 0, ord: id, ...extra },
}) as unknown as AnyRec;

describe('dueChip: the list and the pane say a date the same way', () => {
  const late = { due: '2026-11-28', time: '09:00', repeat: { n: 1, unit: 'week' } } as const;
  test("the pane's late chip is the list's chip without the repeat", () => {
    const list = dueChip({ ...late, repeat: null }, false);
    expect(dueChip(late as never, false, { date: true, repeat: false })).toBe(list);
    // The weekday, the date and the time, joined as the list joins them.
    expect(list).toMatch(/^\S+, .+ · 9am$/);
    expect(dueChip(late as never, false)).toBe(`${list} · ${dueChip({ due: null, time: null, repeat: late.repeat } as never, false)}`);
  });
  test('under DUE TODAY the chip is the time alone', () => {
    expect(dueChip(late as never, false, { date: false, repeat: false })).toBe('9am');
    expect(dueChip(late as never, true, { date: false, repeat: false })).toBe('09:00');
    expect(dueChip({ due: '2026-11-28', time: null, repeat: null }, false, { date: false, repeat: false })).toBe('');
  });
});

describe('shownKey: what the Today card draws', () => {
  const today = '2026-11-28';
  const base = [rem('late', '2026-11-20'), rem('now', today, { time: '10:00' }), rem('soon', '2026-12-02'), rem('undated', null)];
  const key = (recs: AnyRec[]) => shownKey(remindersAhead(recs, today));

  test('the same rows in new objects give the same key', () => {
    expect(key(base.map((r) => ({ ...r, payload: { ...r.payload } }) as AnyRec))).toBe(key(base));
  });
  test('ticking an undated reminder, a note, or one due later leaves it alone', () => {
    const ticked = base.map((r) => (r.id === 'undated' ? { ...r, payload: { ...r.payload, done: true } } : r)) as AnyRec[];
    expect(key(ticked)).toBe(key(base));
    expect(key(base.map((r) => (r.id === 'soon' ? { ...r, payload: { ...r.payload, due: '2026-12-03' } } : r)) as AnyRec[])).toBe(key(base));
    expect(key([...base, { id: 'n', type: 'note', updated: 1, payload: { title: 'x' } } as unknown as AnyRec])).toBe(key(base));
  });
  test('a shown row renamed, retimed, moved or ticked changes it', () => {
    const edit = (id: string, change: Record<string, unknown>) =>
      key(base.map((r) => (r.id === id ? { ...r, payload: { ...r.payload, ...change } } : r)) as AnyRec[]);
    for (const [id, change] of [
      ['now', { text: 'Renamed' }],
      ['now', { time: '11:00' }],
      ['soon', { due: today }],
      ['late', { done: true }],
    ] as const) expect(edit(id, change), `${id} ${JSON.stringify(change)}`).not.toBe(key(base));
  });
});
