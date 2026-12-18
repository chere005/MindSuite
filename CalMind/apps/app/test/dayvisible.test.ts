import { expect, test } from 'vitest';
import { dayReminderVisible, dayItems, type AnyRec } from '@calmind/core';

// The one screen filter over a day's reminder rows (Calendar.tsx: day panel,
// list view, wide cell lines, beside pane). I5: a done row shows while the tick
// grace holds it, or under Completed on its own day — never on today merely
// because it is late.
const row = (done: boolean, late: boolean) => ({ rec: { payload: { done } }, late }) as Parameters<typeof dayReminderVisible>[0];

test('truth table', () => {
  const cases: [done: boolean, late: boolean, showDone: boolean, held: boolean, shown: boolean][] = [
    [false, false, false, false, true],
    [false, true, false, false, true], // carried and open: always on today
    [false, true, true, true, true],
    [true, false, false, false, false],
    [true, false, true, false, true], // Completed, on its own day
    [true, true, true, false, false], // Completed, but only here because late
    [true, true, false, true, true], // held by the grace
    [true, false, false, true, true],
    [true, true, true, true, true],
  ];
  for (const [done, late, showDone, held, shown] of cases) {
    expect(dayReminderVisible(row(done, late), { showDone, held }), JSON.stringify({ done, late, showDone, held })).toBe(shown);
  }
});

test('on real rows: a carried open row shows on today, a done-late one only while held', () => {
  const recs = [
    { id: 'open', type: 'reminder', updated: 1, payload: { text: 'a', due: '2026-12-17', time: null, done: false, repeat: null, folderId: 'f', sectionId: 's', indent: 0, ord: 'a' } },
    { id: 'done', type: 'reminder', updated: 1, payload: { text: 'b', due: '2026-12-17', time: null, done: true, repeat: null, folderId: 'f', sectionId: 's', indent: 0, ord: 'b' } },
  ] as AnyRec[];
  const today = dayItems(recs, '2026-12-18', '2026-12-18').reminders;
  const shown = (showDone: boolean, held: boolean) => today.filter((r) => dayReminderVisible(r, { showDone, held })).map((r) => r.rec.id);
  expect(shown(false, false)).toEqual(['open']);
  expect(shown(true, false)).toEqual(['open']);
  expect(shown(false, true)).toEqual(['open', 'done']);
  // On its own day, Completed shows the done one; the open one has MOVED to today (I3, the owner 2026-12-18).
  const own = dayItems(recs, '2026-12-17', '2026-12-18').reminders;
  expect(own.filter((r) => dayReminderVisible(r, { showDone: true, held: false })).map((r) => r.rec.id)).toEqual(['done']);
  expect(own.filter((r) => dayReminderVisible(r, { showDone: false, held: false })).map((r) => r.rec.id)).toEqual([]);
});
