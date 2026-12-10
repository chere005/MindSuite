/**
 * The pure parts of "what day is it" — no React, no clock reads except where
 * a `now` is passed in, so they test without a device.
 */

/** Milliseconds from `now` to one second past the next LOCAL midnight. The
 *  second of slack keeps a timer that fires a hair early from re-reading the
 *  old day; local time (not UTC arithmetic) so a 23- or 25-hour DST day is
 *  still measured to the real midnight. */
export function msUntilNextMidnight(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1, 0);
  return next.getTime() - now.getTime();
}

/** A selection (day, month, week anchor) that was resting on the old today
 *  follows today; one the owner moved elsewhere stays where it is. */
export function followToday(selected: string, oldToday: string, newToday: string): string {
  return selected === oldToday ? newToday : selected;
}
