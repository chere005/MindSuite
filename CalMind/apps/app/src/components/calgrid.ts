/**
 * Bringing a day onto the calendar's grid, for the parts of the wide layout
 * that sit beside that screen and cannot see its state (the sidebar), as
 * opennote.ts does for a note.
 *
 * It only moves the grid, and only when the day is not already on it: a grid
 * the wheel has rolled stays where it is for a day it shows, and otherwise the
 * day's own month comes up (its week, in Week view). The selection, the open
 * item and the view are the caller's to change.
 */
let show: ((date: string) => void) | null = null;

/** The Calendar screen's half: null when it leaves. */
export function publishShowDate(next: ((date: string) => void) | null) {
  show = next;
}

/** Make a day ('YYYY-MM-DD') visible on the calendar, if it is up. */
export function showDate(date: string) {
  show?.(date);
}
