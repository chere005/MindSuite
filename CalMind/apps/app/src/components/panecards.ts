/**
 * The height budget of the Calendar's right pane (the wide layout, detail pane
 * beside the grid): which cards it can show at once, and how tall each may be.
 *
 * Four cards stack in one column: Add, the open item's editor (when there is
 * one), the selected day, and Coming up. Reminders uses the same column (the
 * owner, 2026-11-28): there the "day" card is Today (late and due today) and
 * may be absent, and Coming up is the next dated reminders. The owner, 2026-11-22: editing an
 * event is "another card" and must not hide the others, "esp. when there's
 * plenty of space". So the rule is one of priority, not of replacement:
 *
 *   - Add is always there. Then the editor, then the day, then Coming up.
 *   - Every card shown holds at least its minimum height; the day and Coming
 *     up shrink to it (scrolling inside) before anything is dropped. A card
 *     whose content is shorter than its minimum needs only its content: a
 *     reminder or a read-only event reserves its own height, not an event
 *     form's.
 *   - Only when the minimums of what is shown do not fit is a card dropped:
 *     Coming up first, then the day. The editor and Add never go.
 *   - Room beyond the minimums goes in the same priority order, each card up
 *     to its natural height; a card with less content than its minimum is just
 *     as tall as its content.
 *
 * Pure numbers in, numbers out, so the rule is the same on every platform and
 * a test can pin it (apps/app/test/panecards.test.ts). The pane measures its
 * column and each card's content, and feeds them here.
 */

/** Space between the pane's edge and its cards, and between two cards. */
export const PANE_PAD = 12;
export const PANE_GAP = 12;

/** The Add card's height before it has been measured (the field, then the kind buttons and Add under it). */
export const ADD_ESTIMATE = 143;

/**
 * The least each card may be given, from the real content: the editor shows
 * an event's whole form (the kind, title, date, time, calendar and the buttons
 * under them) without scrolling, which is 529 with its banner; the day shows
 * its header, the first section's label and two rows, with the third peeking
 * to say it scrolls (header 39, rows 34 apart: 150); Coming up its header and
 * the first day's heading with both its rows whole (127, so 132).
 */
export const EDITOR_MIN = 520;
export const DAY_MIN = 150;
export const UPCOMING_MIN = 132;
/** What Coming up's minimum keeps beyond its measured first day (132 over the 127 measured with Mac fonts). */
export const UPCOMING_SLACK = 5;

/**
 * Coming up's minimum from the card's own measure of its header and first day (`measured`, card border included), so the
 * first day stays whole in whatever font the platform draws it: Windows' Segoe UI made it 133 where Mac fonts made 127,
 * and the fixed 132 cut its second row. Never below UPCOMING_MIN, so where the old number fitted nothing moves.
 */
export function upcomingMin(measured: number | null | undefined): number {
  return measured ? Math.max(UPCOMING_MIN, Math.ceil(measured) + UPCOMING_SLACK) : UPCOMING_MIN;
}

/** With Coming up beside it, the day card never takes more than this share of the column. */
export const DAY_SHARE = 0.55;

export type PaneCardSize = {
  /** The most it will give up, before it is dropped. */
  min: number;
  /** Its content's height: card chrome included. */
  natural: number;
};

export type PanePlanInput = {
  /** The column's height inside its padding. */
  avail: number;
  gap: number;
  /** The Add card's height. */
  add: number;
  /**
   * The open item's card, or null when nothing is open. `natural` is its
   * content's measured height, or null before it has been measured (it then
   * counts as `min`).
   */
  editor: { min: number; natural: number | null } | null;
  /**
   * The first resting card: the Calendar's selected day, the Reminders' Today.
   * Null when the section has none to show (Reminders with nothing late or due).
   */
  day: PaneCardSize | null;
  /** Coming up, or null when nothing is coming. */
  upcoming: PaneCardSize | null;
};

export type PanePlan = {
  showEditor: boolean;
  showDay: boolean;
  showUpcoming: boolean;
  /** `maxHeight` for each card: it is as tall as its content, up to this. */
  editorMax: number;
  dayMax: number;
  upcomingMax: number;
};

export function planPane(i: PanePlanInput): PanePlan {
  const editorMin = i.editor ? Math.min(i.editor.min, i.editor.natural ?? Infinity) : 0;
  const dayMin = i.day ? Math.min(i.day.min, i.day.natural) : 0;
  const upMin = i.upcoming ? Math.min(i.upcoming.min, i.upcoming.natural) : 0;

  let showUpcoming = i.upcoming !== null;
  let showDay = i.day !== null;
  const need = () => {
    const cards = 1 + (i.editor ? 1 : 0) + (showDay ? 1 : 0) + (showUpcoming ? 1 : 0);
    return i.add + editorMin + (showDay ? dayMin : 0) + (showUpcoming ? upMin : 0) + i.gap * (cards - 1);
  };
  // Coming up gives way first, then the day.
  if (need() > i.avail && showUpcoming) showUpcoming = false;
  if (need() > i.avail && showDay) showDay = false;

  const cards = 1 + (i.editor ? 1 : 0) + (showDay ? 1 : 0) + (showUpcoming ? 1 : 0);
  const room = i.avail - i.add - i.gap * (cards - 1);
  const lowerMin = (showDay ? dayMin : 0) + (showUpcoming ? upMin : 0);

  // The editor takes what the lower cards' minimums leave, but no more than its form needs.
  const editorMax = i.editor ? Math.max(0, room - lowerMin) : 0;
  const editorUsed = i.editor ? Math.min(i.editor.natural ?? Infinity, editorMax) : 0;
  const afterEditor = room - editorUsed;

  // The day, then Coming up, take the rest in turn.
  const dayNatural = i.day?.natural ?? 0;
  const dayWant = showUpcoming
    ? Math.min(dayNatural, Math.max(dayMin, Math.floor(i.avail * DAY_SHARE)))
    : dayNatural;
  const dayMax = showDay ? Math.max(0, Math.min(dayWant, afterEditor - (showUpcoming ? upMin : 0))) : 0;
  const upcomingMax = showUpcoming ? Math.max(0, Math.min(i.upcoming!.natural, afterEditor - dayMax)) : 0;

  return { showEditor: i.editor !== null, showDay, showUpcoming, editorMax, dayMax, upcomingMax };
}
