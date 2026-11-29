import '../styles/rowdrag.css';
import { dropIndex } from '../../packages/core/src/planner';
import { HOLD_MS, MOVE_THRESHOLD, TOUCH_SLOP } from './day/EventDrag';
import { followPointer } from './day/Gesture';

/**
 * Drag to reorder a row (#135: Day priorities, Day, Week and Month to-dos). The press is the schedule entry's (EventDrag): a mouse or pen
 * presses and moves more than 4 px, a finger presses and holds 0.4 s without moving more than 8 px (more is a scroll); a click that does
 * not move still opens the row's editor. The feedback is the suite's row drag (CalMind rowdrag): nothing else moves while the row is
 * dragged; the lifted row dims and rides the pointer, one drop line shows where it would land, and the list reorders on release, by one
 * write the screen answers at once (core optimistic.ts) and puts back if it is refused. Where it lands is core `dropIndex`, on the rows'
 * midpoints measured once at the lift in the list's own coordinates, so a list that scrolls under the pointer is followed. Escape, a
 * cancelled pointer and the window losing focus put it back.
 */
export type Lifted = {
  /** The element that rides the pointer (a to-do row, a priority cell). */
  el: HTMLElement;
  /** The places it can land on, top to bottom (the draggable rows, or a list's five lines); `from` is its own. */
  rows: HTMLElement[];
  from: number;
  /** What the lines are measured in, read again on every move (its top moves when it, or the page, scrolls). */
  frame: HTMLElement;
};

/** The nearest box around `el` that scrolls up and down: what a held finger pans near its edges. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let at: HTMLElement | null = el.parentElement; at && at !== document.body; at = at.parentElement) {
    const y = getComputedStyle(at).overflowY;
    if ((y === 'auto' || y === 'scroll') && at.scrollHeight > at.clientHeight) { return at; }
  }
  return null;
}

export type RowDragHost = {
  /** The row a press on `target` would lift, or null (a blank line, a field, a done row). */
  pick(target: HTMLElement): Lifted | null;
  /** The row was released at index `to` of its rows (never `from`). */
  drop(el: HTMLElement, from: number, to: number): void;
};

/** The lifted row is drawn this much of its width, so the drop line under it shows at both ends. */
const LIFT_SCALE = 0.94;

export function attachRowDrag(section: HTMLElement, host: RowDragHost): () => void {
  const abort = new AbortController();
  let busy = false;

  // A drag must not also end as the click that opens the editor (the click comes with the release, later than an Escape).
  const swallowClick = () => {
    const stop = (event: Event) => { event.stopPropagation(); event.preventDefault(); };
    section.addEventListener('click', stop, { capture: true, once: true });
    const disarm = () => {
      document.removeEventListener('pointerup', disarm, true); document.removeEventListener('pointercancel', disarm, true);
      setTimeout(() => section.removeEventListener('click', stop, true), 0);
    };
    document.addEventListener('pointerup', disarm, true);
    document.addEventListener('pointercancel', disarm, true);
  };

  section.addEventListener('pointerdown', down => {
    const target = down.target as HTMLElement;
    if (busy || !down.isPrimary || down.button > 0 || target.closest('input, textarea, [data-editing]')) { return; }
    const lifted = host.pick(target);
    if (!lifted || lifted.rows.length < 2) { return; }
    const { el, rows, from, frame } = lifted;
    const touch = down.pointerType === 'touch';
    const startX = down.clientX, startY = down.clientY;
    let on = false, cancelDrag: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    const idle = new AbortController();
    const noMenu = (menu: Event) => menu.preventDefault();
    if (touch) { document.addEventListener('contextmenu', noMenu); }
    const over = () => document.removeEventListener('contextmenu', noMenu);

    const lift = () => {
      on = true;
      idle.abort();
      busy = true;
      if (touch) { navigator.vibrate?.(10); }
      // Every place measured once, before anything is drawn shifted, in the frame's content coordinates (its own scroll and its place on
      // the screen taken out, so a frame that scrolls, or a page that scrolls around it, moves nothing here).
      const at = (clientY: number) => clientY - frame.getBoundingClientRect().top - frame.clientTop + frame.scrollTop;
      const boxes = rows.map(row => { const r = row.getBoundingClientRect(); return { top: at(r.top), bottom: at(r.bottom) }; });
      const mids = boxes.map(b => (b.top + b.bottom) / 2);
      const own = el.getBoundingClientRect(), ownTop = at(own.top), ownBottom = at(own.bottom);
      // The row never rides past the first or last place.
      const minShift = boxes[0].top - ownTop, maxShift = boxes[boxes.length - 1].bottom - ownBottom;
      const pointerAt0 = at(startY);
      const ownLeft = own.left - frame.getBoundingClientRect().left - frame.clientLeft + frame.scrollLeft;
      el.dataset.lifting = '';
      // The drop line is the frame's own child, so it scrolls with the rows; it sits under the lifted row, whose narrower picture (LIFT_SCALE) leaves its ends showing.
      const line = document.createElement('li');
      line.className = 'row-drop';
      line.setAttribute('aria-hidden', 'true');
      line.hidden = true;
      frame.append(line);
      let travel = 0, to = from;
      const draw = () => {
        el.style.transform = `translateY(${Math.round(Math.min(maxShift, Math.max(minShift, travel)))}px) scale(${LIFT_SCALE})`;
        to = dropIndex(mids, from, travel);
        if (to === from) { line.hidden = true; return; }
        // Moving down it lands under the row it passed last, moving up over it.
        const y = to > from ? boxes[to].bottom : boxes[to].top;
        // As wide as the row unlifted, less the dotted ends' room (a list that clips sideways keeps them whole).
        Object.assign(line.style, { left: `${Math.round(ownLeft + 4)}px`, width: `${Math.round(own.width - 8)}px`, top: `${Math.round(y - 1)}px` });
        line.hidden = false;
      };
      cancelDrag = followPointer(el, down, {
        move: move => { travel = at(move.clientY) - pointerAt0; draw(); },
        end: cancelled => {
          over();
          line.remove();
          el.style.transform = '';
          delete el.dataset.lifting;
          swallowClick();
          busy = false;
          if (!cancelled && to !== from) { host.drop(el, from, to); }
        },
      }, { scroller: scrollerOf(el) });
    };

    const hold = (move: PointerEvent) => {
      if (move.pointerId !== down.pointerId) { return; }
      const far = Math.hypot(move.clientX - startX, move.clientY - startY);
      if (touch ? far > TOUCH_SLOP : far > MOVE_THRESHOLD) {
        if (touch) { clear(); return; }   // a scroll: the browser's
        lift();
      }
    };
    const clear = () => { clearTimeout(timer); idle.abort(); over(); };
    const release = (event: PointerEvent) => { if (event.pointerId === down.pointerId && !on) { clear(); } };
    document.addEventListener('pointermove', hold, { signal: idle.signal });
    document.addEventListener('pointerup', release, { signal: idle.signal });
    document.addEventListener('pointercancel', release, { signal: idle.signal });
    if (touch) { timer = setTimeout(() => { if (!on) { lift(); } }, HOLD_MS); }
    abort.signal.addEventListener('abort', () => { clear(); cancelDrag?.(); }, { once: true });
  }, { signal: abort.signal });

  return () => abort.abort();
}
