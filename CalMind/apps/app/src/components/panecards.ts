/**
 * The height budget of the wide layout's right pane (the detail pane beside
 * the main one): how tall each of its cards may be.
 *
 * Up to three cards stack in one column: Add, the section's resting card, and
 * the open item's editor under it (the owner, 2026-12-27: "drop coming up from
 * right pane and put editing under the day's summary"). The resting card is
 * the Calendar's selected day, the Reminders' Today (absent when nothing is
 * late or due) or the Notes' Recently edited; Notes never has an editor card.
 *
 *   - Add is always whole.
 *   - The resting card never goes and never moves: it starts right under Add
 *     whatever is open, so clicking a row in it cannot put something else
 *     under the pointer. It keeps at least its minimum (or its content, when
 *     that is shorter).
 *   - The editor has the rest, up to its form's height, and scrolls inside
 *     itself when that is not enough.
 *   - Room the form leaves goes back to the resting card, up to its content.
 *   - Only in a window too short for even a strip of the form (EDITOR_MIN)
 *     does the resting card go below its minimum, down to its header.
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
 * The least the resting card is given: the day shows its header, the first
 * section's label and two rows, with the third peeking to say it scrolls
 * (header 39, rows 34 apart: 150).
 */
export const DAY_MIN = 150;
/** Its header alone, in a window too short for more. */
export const DAY_HEAD = 44;
/** The least of the editor worth showing: its header and enough of the form to see it scrolls. */
export const EDITOR_MIN = 120;

export type PanePlanInput = {
  /** The column's height inside its padding. */
  avail: number;
  gap: number;
  /** The Add card's height. */
  add: number;
  /** The open item's card, or null when nothing is open. `natural` is its content's height, null before it has been measured. */
  editor: { natural: number | null } | null;
  /** The resting card, or null when the section has none to show. `natural` is its content's height, card chrome included. */
  day: { natural: number } | null;
};

/** `maxHeight` for each card: it is as tall as its content, up to this. 0 for a card that is not there. */
export type PanePlan = { dayMax: number; editorMax: number };

export function planPane({ avail, gap, add, editor, day }: PanePlanInput): PanePlan {
  const room = Math.max(0, avail - add - gap * ((editor ? 1 : 0) + (day ? 1 : 0)));
  const natural = editor?.natural ?? Infinity;
  if (!day) return { dayMax: 0, editorMax: editor ? room : 0 };
  if (!editor) return { dayMax: Math.min(day.natural, room), editorMax: 0 };
  const least = Math.min(DAY_MIN, day.natural);
  const held = Math.min(room, Math.max(Math.min(DAY_HEAD, least), Math.min(least, room - Math.min(EDITOR_MIN, natural))));
  const editorMax = room - held;
  return { dayMax: Math.min(day.natural, room - Math.min(natural, editorMax)), editorMax };
}
