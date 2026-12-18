import { expect, test } from 'vitest';
import { dayItems, type AnyRec, type Reminder } from '@calmind/core';
import { dayRemindersHeld } from '../src/components/untickhold';

// The untick grace on a past day (Calendar.tsx tick(); untickhold.ts). Carry-over
// is a move (core I3): once a done row on its past day is unticked it is open,
// and core lists it on today only. The screen holds the pre-untick payload for
// the two seconds, and this puts the row back in its place, open.
const rem = (id: string, due: string, done: boolean, ord: string): AnyRec =>
  ({ id, type: 'reminder', updated: 1, payload: { text: id, due, time: null, done, repeat: null, folderId: 'f', sectionId: 's', indent: 0, ord } }) as AnyRec;
const TODAY = '2026-12-18';
const PAST = '2026-12-15';

const before = [rem('a', PAST, true, 'a'), rem('rent', PAST, true, 'b'), rem('c', PAST, true, 'c')];
// The tap: 'rent' unticked (open now), its done payload held.
const after = before.map((r) => (r.id === 'rent' ? ({ ...r, payload: { ...r.payload, done: false } }) as AnyRec : r));
const held = new Map<string, Reminder>([['rent', (before[1] as Extract<AnyRec, { type: 'reminder' }>).payload]]);
const heldAs = (id: string) => held.get(id);

test('without the hold the unticked row leaves its past day at once (the move); with it, it stays in place, open', () => {
  const rows = dayItems(after, PAST, TODAY).reminders;
  expect(rows.map((r) => r.rec.id)).toEqual(['a', 'c']);
  const shown = dayRemindersHeld(rows, after, PAST, TODAY, undefined, heldAs);
  expect(shown.map((r) => r.rec.id), 'in its place, between its neighbours').toEqual(['a', 'rent', 'c']);
  const rent = shown[1]!;
  expect(rent.rec.payload.done, 'drawn unticked: the REAL record').toBe(false);
  expect(rent.rec).toBe(after[1]);
  expect([rent.overdue, rent.late, rent.rider]).toEqual([false, false, false]);
});

test('today is untouched: the open row is there, overdue, once, whether held or not', () => {
  const rows = dayItems(after, TODAY, TODAY).reminders;
  const shown = dayRemindersHeld(rows, after, TODAY, TODAY, undefined, heldAs);
  expect(shown).toBe(rows);
  const rent = shown.filter((r) => r.rec.id === 'rent');
  expect(rent).toHaveLength(1);
  expect(rent[0]!.overdue).toBe(true);
});

test('nothing held, or a held TICK (open payload), changes nothing; another past day does not gain it', () => {
  const rows = dayItems(after, PAST, TODAY).reminders;
  expect(dayRemindersHeld(rows, after, PAST, TODAY, undefined, () => undefined)).toBe(rows);
  const openHeld = { ...(after[1] as Extract<AnyRec, { type: 'reminder' }>).payload };
  expect(dayRemindersHeld(rows, after, PAST, TODAY, undefined, () => openHeld)).toBe(rows);
  const other = dayItems(after, '2026-12-16', TODAY).reminders;
  expect(dayRemindersHeld(other, after, '2026-12-16', TODAY, undefined, heldAs).map((r) => r.rec.id)).toEqual([]);
});
