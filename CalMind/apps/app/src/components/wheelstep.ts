/**
 * A mouse wheel or trackpad over the wide calendar grid pages it: a month in
 * month view, a week in week view — the same step as the arrows and a
 * sideways swipe (the owner, 2026-12-21). The list view already scrolls, and
 * the day pane and its lists keep their own scrolling: only the grid listens.
 *
 * ONE STEP PER GESTURE. A trackpad flick arrives as dozens of small events
 * and then a momentum tail; a fast-spun wheel as a burst of notches. Counting
 * each event would fling the calendar years away. So travel is summed until
 * it passes `threshold` pixels, which takes one step, and the rest of that
 * gesture is spent: nothing more moves until the wheel has been still for
 * `quiet` ms. One notch, one flick, one step; the next notch after a pause
 * is the next step.
 *
 * Whichever axis travelled further decides: down or right is forward, up or
 * left is back. Ctrl+wheel (and the trackpad pinch, which browsers send as
 * ctrl+wheel) is zoom, never paging.
 */
export type WheelInput = { dx: number; dy: number; mode: number; t: number; ctrl: boolean };

const LINE = 16;
const PAGE = 400;

export function wheelStepper({ threshold = 40, quiet = 150 }: { threshold?: number; quiet?: number } = {}) {
  let sum = 0;
  let last = -Infinity;
  let spent = false;
  return (e: WheelInput): -1 | 0 | 1 => {
    if (e.ctrl) return 0;
    const unit = e.mode === 1 ? LINE : e.mode === 2 ? PAGE : 1;
    const dx = e.dx * unit;
    const dy = e.dy * unit;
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
