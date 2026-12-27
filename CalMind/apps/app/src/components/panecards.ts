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
 *   - While an item is open, the resting card gives the editor up to
 *     EDITOR_ROOM, a fixed allowance, and has the rest up to its content. The
 *     form's own height plays no part (the plan is not even told it), so the
 *     editor starts at the same place for every form, before it has been
 *     measured, and while it grows and shrinks (+ Time, + End, + Repeat). A
 *     shorter form leaves empty well under it.
 *   - The editor may use all that is left under the resting card, and scrolls
 *     inside itself when that is not enough.
 *   - Only in a window too short for even a strip of the form (EDITOR_MIN)
 *     does the resting card go below its minimum, down to its header.
 *
 * Pure numbers in, numbers out, so the rule is the same on every platform and
 * a test can pin it (apps/app/test/panecards.test.ts). The pane measures its
 * column, the Add card and the resting card's content, and feeds them here.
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
/**
 * What the resting card leaves the editor, down to its own minimum: the
 * tallest usual form, whole. Measured: an event's with its Time and End rows
 * (514 card and all; a reminder's is 462, a read-only event's 337).
 */
export const EDITOR_ROOM = 514;
/** The least of the editor worth showing: its header and enough of the form to see it scrolls. */
export const EDITOR_MIN = 120;

export type PanePlanInput = {
  /** The column's height inside its padding. */
  avail: number;
  gap: number;
  /** The Add card's height. */
  add: number;
  /** Whether an item is open. How tall its form is changes nothing. */
  editor: boolean;
  /** The resting card, or null when the section has none to show. `natural` is its content's height, card chrome included. */
  day: { natural: number } | null;
};

/** `maxHeight` for each card: it is as tall as its content, up to this. 0 for a card that is not there. */
export type PanePlan = { dayMax: number; editorMax: number };

export function planPane({ avail, gap, add, editor, day }: PanePlanInput): PanePlan {
  const room = Math.max(0, avail - add - gap * ((editor ? 1 : 0) + (day ? 1 : 0)));
  if (!day) return { dayMax: 0, editorMax: editor ? room : 0 };
  if (!editor) return { dayMax: Math.min(day.natural, room), editorMax: 0 };
  const least = Math.min(DAY_MIN, day.natural);
  const held = Math.min(room, Math.max(Math.min(DAY_HEAD, least), Math.min(Math.max(least, room - EDITOR_ROOM), room - EDITOR_MIN)));
  const dayMax = Math.min(day.natural, held);
  return { dayMax, editorMax: room - dayMax };
}

/**
 * Where to scroll the resting card so the opened row shows whole, or null when
 * it does. `top` and `height` are the row's in the content; `view` is the
 * height that shows and `offset` how far it is scrolled. Never further than it
 * takes: a row clicked at the cut edge then stays under the pointer, and the
 * second half of a double-click cannot land on the next one.
 */
export function rowOffset({ top, height, view, offset }: { top: number; height: number; view: number; offset: number }): number | null {
  if (view <= 0) return null;
  if (top < offset || height > view) return top === offset ? null : Math.max(0, top);
  return top + height > offset + view ? top + height - view : null;
}
