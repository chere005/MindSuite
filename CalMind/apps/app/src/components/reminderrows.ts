/**
 * The words on a reminder row and what the wide Reminders pane's cards show,
 * kept out of the components so a test can hold them (test/reminderrows.test.ts):
 * the list and the pane draw the same due chip, and the pane's cards rebuild
 * only when what they show changes.
 */
import { repeatLabel, timeLabel, type Rec, type RemindersAhead } from '@calmind/core';

type ReminderRec = Rec<'reminder'>;

/**
 * A reminder's due chip, as the list draws it: the date, the time and the
 * repeat, joined by " · ". The pane leaves out the date under a day heading
 * and the repeat everywhere (its rows are one line).
 */
export function dueChip(
  { due, time, repeat }: Pick<ReminderRec['payload'], 'due' | 'time' | 'repeat'>,
  clock24: boolean,
  show: { date: boolean; repeat: boolean } = { date: true, repeat: true },
): string {
  return [
    show.date && due ? new Date(`${due}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : '',
    timeLabel(time, clock24),
    show.repeat ? repeatLabel(repeat) : '',
  ].filter(Boolean).join(' · ');
}

/** What the cards draw, as a string: they rebuild only when it changes. */
export function shownKey(a: RemindersAhead): string {
  const rows = (rs: readonly ReminderRec[]) => rs.map((r) => [r.id, r.payload.text, r.payload.due, r.payload.time]);
  return JSON.stringify([rows(a.overdue), rows(a.today), a.later.map((d) => [d.date, rows(d.reminders)])]);
}
