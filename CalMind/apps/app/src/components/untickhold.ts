/**
 * The tick grace's other half: a row UNTICKED on a past day stays there, open,
 * for the two seconds, so the tap can be taken back in place.
 *
 * Carry-over is a move (core day.ts, I3): an open reminder is on no day before
 * today. A done reminder is history on its own past day (Completed), so
 * unticking it there makes it open, and core drops it from that day in the
 * same render and lists it on today, overdue. Without this the row vanished
 * under the finger, against the owner's rule that a mis-tap can be undone
 * where it was made (tickgrace.ts, 2026-08-11).
 *
 * The screen holds the PRE-untick payload (done) for the grace; for a past day
 * this asks core again with each held reminder put back as it was, so the row
 * lands exactly where it stood, and then hands the screen the real record
 * (open, drawn unticked). Today and later days are never touched: there the
 * real, open record is already right (overdue on today). Read-time only, as
 * the rest of carry-over: nothing is written.
 */
import { dayItems, type AnyRec, type DayReminder, type FolderMode, type Reminder } from '@calmind/core';

export function dayRemindersHeld(
  rows: DayReminder[],
  recs: AnyRec[],
  date: string,
  today: string,
  modes: Record<string, FolderMode> | undefined,
  heldAs: (id: string) => Reminder | undefined,
): DayReminder[] {
  if (date >= today) return rows;
  const real = new Map<string, DayReminder['rec']>();
  const asWas = recs.map((r) => {
    if (r.type !== 'reminder' || r.payload.done) return r;
    const was = heldAs(r.id);
    if (!was?.done) return r;
    real.set(r.id, r);
    return { ...r, payload: was };
  });
  if (real.size === 0) return rows;
  // On a past day a done row is never overdue, late or riding, so its flags
  // are already the held row's; only the record goes back to the real one.
  return dayItems(asWas, date, today, modes).reminders.map((row) => {
    const r = real.get(row.rec.id);
    return r ? { ...row, rec: r } : row;
  });
}
