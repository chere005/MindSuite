/**
 * A mouse wheel or trackpad over the wide calendar grid moves it: Month view
 * by weeks (wheelRoller), Week view a week per gesture (wheelStepper). The
 * list view already scrolls, and the day pane and its lists keep their own
 * scrolling: only the grid listens.
 *
 * A trackpad flick arrives as dozens of small events and then a momentum
 * tail; a fast-spun wheel as a burst of notches. Counting each event would
 * fling the calendar years away, so both sum TRAVEL: the first step of a
 * gesture comes once it passes `threshold` pixels, and a gesture lasts until
 * the wheel has been still for `quiet` ms.
 *
 * WEEK VIEW: ONE STEP PER GESTURE (the owner, 2026-12-21). The rest of the
 * gesture is spent. One notch, one flick, one week.
 *
 * MONTH VIEW: ROLLS WHILE THE WHEEL DOES (the owner, 2026-12-27: "scrolling
 * scrolls by week not by month"). One notch is one week. Each further week in
 * the same gesture takes a row's height of further travel, so a held scroll
 * moves the grid as fast as it would a list, and a flick goes no further than
 * a list would. A mouse notch counts as a row however tall the rows are:
 * three quick notches are three weeks. One event is never more than one week.
 * Turning back starts the count again, and the first week back comes as early
 * as a gesture's first. A gesture that begins SIDEWAYS pages by a month, once,
 * as the arrows and a sideways swipe do. The axis is settled at the first
 * step, so a drift to the side cannot throw a rolling grid a month away.
 *
 * Down or right is forward, up or left is back. Ctrl+wheel (and the trackpad
 * pinch, which browsers send as ctrl+wheel) is zoom, never paging.
 */
export type WheelInput = { dx: number; dy: number; mode: number; t: number; ctrl: boolean };
export type WheelMove = { by: 'week' | 'month'; dir: -1 | 1 };

const LINE = 16;
const PAGE = 400;
const THRESHOLD = 40;
const QUIET = 150;
/** The least a single event travels, in pixels, to be a mouse wheel's notch. */
const NOTCH = 100;

const pixels = (e: WheelInput) => {
  const unit = e.mode === 1 ? LINE : e.mode === 2 ? PAGE : 1;
  return { dx: e.dx * unit, dy: e.dy * unit };
};

/** Week view: one step per gesture, whichever axis travelled further. */
export function wheelStepper({ threshold = THRESHOLD, quiet = QUIET }: { threshold?: number; quiet?: number } = {}) {
  let sum = 0;
  let last = -Infinity;
  let spent = false;
  return (e: WheelInput): -1 | 0 | 1 => {
    if (e.ctrl) return 0;
    const { dx, dy } = pixels(e);
    const d = Math.abs(dy) >= Math.abs(dx) ? dy : dx;
    if (e.t - last > quiet) {
      sum = 0;
      spent = false;
    }
    last = e.t;
    if (spent) return 0;
    // A change of direction mid-gesture starts the count again rather than
    // cancelling travel already made the other way.
    if (sum !== 0 && Math.sign(d) !== 0 && Math.sign(d) !== Math.sign(sum)) sum = 0;
    sum += d;
    if (Math.abs(sum) < threshold) return 0;
    spent = true;
    return sum > 0 ? 1 : -1;
  };
}

/** Month view: `row` is the height of a week's row on screen, in pixels. */
export function wheelRoller({ threshold = THRESHOLD, quiet = QUIET }: { threshold?: number; quiet?: number } = {}) {
  let last = -Infinity;
  /** The way the count runs, and how far: down the page, across it, and as counted. */
  let way = 0;
  let down = 0;
  let across = 0;
  let sum = 0;
  /** The gesture's last step, 0 before its first. */
  let stepped = 0;
  let paged = false;
  const restart = () => { sum = 0; down = 0; across = 0; };
  return (e: WheelInput, row: number): WheelMove | null => {
    if (e.ctrl) return null;
    const { dx, dy } = pixels(e);
    if (e.t - last > quiet) {
      restart();
      way = 0;
      stepped = 0;
      paged = false;
    }
    last = e.t;
    if (paged) return null;
    const d = stepped !== 0 || Math.abs(dy) >= Math.abs(dx) ? dy : dx;
    if (d === 0) return null;
    const dir = d > 0 ? 1 : -1;
    if (dir !== way) restart();
    way = dir;
    down += Math.abs(dy);
    across += Math.abs(dx);
    const far = Math.abs(d);
    if (dir === stepped) {
      const need = Math.max(threshold, row);
      const notch = far >= (e.mode === 0 ? NOTCH : threshold);
      sum += notch ? Math.max(far, need) : far;
      if (sum < need) return null;
      sum %= need;
      return { by: 'week', dir };
    }
    sum += far;
    if (sum < threshold) return null;
    const sideways = stepped === 0 && across > down;
    restart();
    if (sideways) {
      paged = true;
      return { by: 'month', dir };
    }
    stepped = dir;
    return { by: 'week', dir };
  };
}
