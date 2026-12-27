/**
 * What the wide Reminders pane shows at rest, beside the list (the owner,
 * 2026-11-28: "add the sidebar from calendar to reminders"): the open reminders
 * that are late, the ones due today, and the next few days that have one due.
 *
 * The Calendar's pane has the selected day; Reminders has no selected day, so
 * its card is Today (late ones first, then today's). `later`, the next `days`
 * dates after today with an open reminder due, was a second card, Coming up;
 * the owner dropped that card (2026-12-27) and no screen draws it now.
 *
 * CARRY-OVER: `overdue` here is the calendar's carried rows of today (mind-core
 * day.ts) for the folders given; CalMind's carry-over gate
 * (test/carryover.gate.test.ts) holds the two equal on spec/carryover.json.
 *
 * Rules, pinned by spec/remindersahead.json:
 *   - Only OPEN, DATED, live reminders. A ticked one has nothing coming; an
 *     undated one has no day to sit on (it is the list's business).
 *   - A repeating reminder appears once, at its stored `due`: that IS its next
 *     occurrence (ticking one rolls `due` forward), so there is nothing to
 *     expand, and listing every future occurrence would bury the rest.
 *   - `folders`, when given, keeps only reminders filed in those folders: the
 *     pane follows the list the screen is showing.
 *   - Within a day: untimed first, then by time, then the list's own order
 *     (the calendar's day rule, so the two panes agree). Late ones sort by
 *     due date first, oldest at the top.
 *   - `later` has no horizon: a reminder two months out is still the next
 *     thing coming when nothing nearer is.
 */
import type { AnyRec, Rec } from './types';
import { byOrd } from './order';

export type ReminderDay = { date: string; reminders: Rec<'reminder'>[] };
export type RemindersAhead = {
  /** Open, due before today, oldest first. */
  overdue: Rec<'reminder'>[];
  /** Open, due today. */
  today: Rec<'reminder'>[];
  /** The next `days` dates after today with an open reminder due, in date order. */
  later: ReminderDay[];
};

export type RemindersAheadOpts = {
  /** Keep only reminders in these folders; absent keeps every folder. */
  folders?: ReadonlySet<string> | readonly string[] | null;
  /** How many dates `later` holds (5). */
  days?: number;
};

const key = (r: Rec<'reminder'>) => `${r.payload.due ?? ''}\u0000${r.payload.time ?? ''}`;
const order = (a: Rec<'reminder'>, b: Rec<'reminder'>) => {
  const ka = key(a);
  const kb = key(b);
  return ka < kb ? -1 : ka > kb ? 1 : byOrd(a.payload, b.payload);
};

export function remindersAhead(recs: readonly AnyRec[], today: string, opts: RemindersAheadOpts = {}): RemindersAhead {
  const days = opts.days ?? 5;
  const only = opts.folders == null ? null : new Set(opts.folders);
  const overdue: Rec<'reminder'>[] = [];
  const dueToday: Rec<'reminder'>[] = [];
  const ahead: Rec<'reminder'>[] = [];
  for (const r of recs) {
    if (r.type !== 'reminder' || r.deleted) continue;
    const rem = r as Rec<'reminder'>;
    const { due, done, folderId } = rem.payload;
    if (done || !due) continue;
    if (only && !only.has(folderId)) continue;
    (due < today ? overdue : due === today ? dueToday : ahead).push(rem);
  }
  overdue.sort(order);
  dueToday.sort(order);
  ahead.sort(order);
  const later: ReminderDay[] = [];
  for (const r of ahead) {
    const last = later[later.length - 1];
    if (last && last.date === r.payload.due) { last.reminders.push(r); continue; }
    if (later.length >= days) break;
    later.push({ date: r.payload.due!, reminders: [r] });
  }
  return { overdue, today: dueToday, later };
}
