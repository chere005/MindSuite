import { Platform } from 'react-native';
import { CAPS, spanBox, timeLabel } from '@planmind/core';

/**
 * The schedule's geometry, pure (the DOM app's ScheduleSection, EventHandles and Gesture pieces that touch no element).
 *
 * The schedule has two pages behind an AM and PM switch. AM is the day as it always was, 7a to 9p (14 hour rows); PM starts where AM ended,
 * at 9p, and runs through the night to 7a (ten rows, at the same row height, so a row is the same size on both pages; the night after a date
 * belongs to that date, so an entry at 2a is on the PM page of the evening before). The choice is kept while the page is open (ui-state.ts);
 * the page always opens on AM.
 */
export type Half = 'am' | 'pm';
export type Win = { from: number; to: number; span: number; half: Half };
/** The grid box is 14 hours tall on both pages: AM fills it, PM uses its top ten. */
export const SPAN = 14 * 60;
export const WINDOWS: Record<Half, Win> = {
  am: { from: CAPS.eventStartMin, to: CAPS.eventStartMin + SPAN, span: SPAN, half: 'am' },
  pm: { from: CAPS.eventStartMin + SPAN, to: CAPS.eventEndMin, span: SPAN, half: 'pm' },
};
/** Quarter-hour rows of the box (56) and its hour rows (14). */
export const QUARTERS = SPAN / CAPS.eventStep;
export const HOURS = SPAN / 60;
/** The shortest a quarter hour may be drawn before the timeline scrolls: 8px (an hour row 32px). */
export const HOUR_MIN = 32;
/** The hour labels' gutter, and the 1px inset of every block in its cell. */
export const GUT = 34;
export const INSET = 1;

/** Where a span sits on the grid of a window: its first quarter-hour row, its rows, and which of its ends the window cuts off. Null when none of it shows. */
export const shape = (start: number, end: number, win: Win) => spanBox(start, end - start, win);

/**
 * The box of one hour label in the schedule's left column: exactly one hour row of the grid (the slots' hourH), so a label sits on its
 * row's line on every platform. The box is placed, never laid out in flow: labels whose heights add up to the measured grid would hold the
 * grid at that height, and it could never shrink with its window again. Web takes shares of the column (as onGrid does for the blocks, so a
 * label never lags a resize and stretches the timeline's scroll height); native takes px of the measured grid, once it has been measured.
 */
export const hourLabelBox = (gridHeight: number, row: number): { top: number; height: number } | { top: `${number}%`; height: `${number}%` } =>
  Platform.OS !== 'web' && gridHeight > 0
    ? { top: row * gridHeight / HOURS, height: gridHeight / HOURS }
    : { top: `${row * 100 / HOURS}%`, height: `${100 / HOURS}%` };

/** "10:45a – 11:15a", the label shown while a handle or a block moves, and the edit's pill. */
export const spanLabel = (start: number, length: number): string => `${timeLabel(start)} – ${timeLabel(start + length)}`;

/** What a screen reader says for a block: the words, when, and whose. */
export const spoken = (text: string, start: number, end: number, who: string) => `${text}, ${timeLabel(start)} to ${timeLabel(end)}, ${who}`;

/** The minute under a pointer, for a box that stands for `win.span` minutes from `win.from`. */
export const minuteAt = (y: number, top: number, height: number, win: Pick<Win, 'from' | 'span'>): number =>
  win.from + ((y - top) / Math.max(1, height)) * win.span;

/** The grab area is placed 2px beyond the edge it belongs to (the block's border and the grip's margin close the strip), so reach adds that. */
const GAP = 2;

/**
 * Where each grab area stands, as how far it is moved from its place just outside its edge (the start handle above the entry's top,
 * the end handle below its bottom): positive pulls it in over the entry, negative pushes it away. `room` is the part of the screen a
 * handle can be reached in, `box` the entry's block, `size` the heights of the two areas (0 for a handle that is not there).
 * - An area that would be out of reach is pulled in just far enough (an entry at 7a under the top, one at 8:30p over the tab bar).
 * - Two areas never overlap, so a press lands on one handle only: the top one belongs to the start, the one below it to the end.
 *   When pulling one in would lay it over the other (a short entry, under 88px for two 44px areas), the other one steps back
 *   outside: the one that is held at the edge of the screen stays and the other makes way; with neither held they share the shortfall.
 */
export function grabShifts(room: { top: number; bottom: number }, box: { top: number; bottom: number }, size: { start: number; end: number }): { start: number; end: number } {
  const reach = { start: size.start + GAP, end: size.end + GAP };
  const startLimit = box.bottom <= room.top ? reach.start : Infinity;
  const endLimit = box.top >= room.bottom ? reach.end : Infinity;
  let start = size.start ? Math.min(Math.max(0, Math.ceil(room.top - (box.top - reach.start))), startLimit) : 0;
  let end = size.end ? Math.min(Math.max(0, Math.ceil(box.bottom + reach.end - room.bottom)), endLimit) : 0;
  // Leave one pixel between adjacent grips so rounding a fractional edge cannot give its last hit row to the other grip.
  const overlap = size.start && size.end ? Math.ceil(box.top + start - (box.bottom - end) + 1) : 0;
  if (overlap > 0) {
    if (end > 0 && start === 0) { start -= overlap; }
    else if (start > 0 && end === 0) { end -= overlap; }
    else { start -= Math.ceil(overlap / 2); end -= Math.ceil(overlap / 2); }
  }
  return { start, end };
}

/** As many lines of 16px words as a block's room holds (at least one): the room is its height inside the border less its padding. */
export const linesFor = (room: number, line: number) => Math.max(1, Math.floor((room + 0.5) / line));

/** Where the hover ghost or a block sits: fractions of the lanes box (top, height) for quarter-hour rows from `q` (1-based) and `n` rows. */
export const rowBox = (q: number, n: number) => ({ top: (q - 1) / QUARTERS, height: n / QUARTERS });

/**
 * A box on the grid (px, measured against the grid's size) as the web draws it: each edge a share of the grid, as the DOM app's CSS grid placed
 * them, so a window that changes size moves every block, slot and card with the grid at once instead of a frame later (a stale px box would also
 * stretch the timeline's scroll height until then). Native keeps the px.
 */
export function onGrid<B extends { left?: number; top?: number; width?: number; height?: number }>(box: B, width: number, height: number): B {
  if (Platform.OS !== 'web' || !width || !height) { return box; }
  const out: Record<string, unknown> = { ...box };
  for (const [key, size] of [['left', width], ['width', width], ['top', height], ['height', height]] as const) {
    const v = box[key];
    if (typeof v === 'number') { out[key] = `${(v / size) * 100}%`; }
  }
  return out as B;
}

/**
 * A phone app's half-hour card holds one line beside its borders, which a low screen makes shorter than the letters' line.
 * `cap` is how far its words may follow the text setting, and `lift` moves that line (from the card's inner top) so that it
 * ends inside the card, a point above the middle where there is room: the letters' tails stay clear of the border, and
 * what does not fit goes out of the top, where a line has space to spare. `line` is the height of one line at 1.
 */
export function halfLine(inner: number, line: number, fontScale: number, most: number): { cap: number; lift: number } {
  const cap = Math.min(most, Math.max(1, (inner + 2) / line));
  const free = inner - line * Math.min(fontScale, cap);
  return { cap, lift: Math.min(Math.floor(free / 2) - 1, free) };
}
