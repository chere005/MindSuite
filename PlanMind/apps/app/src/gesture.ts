import { useRef } from 'react';
import { Platform, type GestureResponderEvent } from 'react-native';

/**
 * The one press-and-drag every movable thing shares (a schedule entry, its handles, a priority, a to-do row), on web and native.
 * The DOM app's rules (EventDrag, RowDrag, Gesture.ts), kept:
 * - A mouse or pen presses and moves more than MOVE_THRESHOLD px: the drag starts. A press that does not move is a click.
 * - A finger presses and holds HOLD_MS without moving more than TOUCH_SLOP px: the drag starts. Moving more before that is a scroll,
 *   which the gesture gives up to the scroller.
 * - It ends exactly once: released (`drop`), or cancelled (the system took the pointer, Escape, the window lost focus).
 * - A finger rolls a few px back in its last moments on the glass: a touch dropped with a small reversal (< REST_PX in the last REST_MS)
 *   drops where it rested.
 * - While a finger drags, the page does not scroll; near the scroller's edges the scroller pans (`scroller`), the same drag staying on.
 * - A drag never also ends as the click that opens an editor (`didDrag` says so to an onPress that follows).
 * Points are window coordinates: clientX/Y on web, pageX/Y on native (what measureInWindow measures against on each).
 */
export const MOVE_THRESHOLD = 4;
export const HOLD_MS = 400;
export const TOUCH_SLOP = 8;
/** A press that goes this far (px) mostly sideways, to the left, is a swipe (`swipe`), not a drag. */
export const SWIPE_PX = 28;
const REST_MS = 80, REST_PX = 8;
const SCROLL_EDGE = 28, SCROLL_SPEED = 8;

export type Point = { x: number; y: number };
export type PointerKind = 'mouse' | 'pen' | 'touch';
/** What a held finger pans near its edges: its box on the screen and a way to scroll it by. */
export type Scroller = { box(): { top: number; bottom: number } | null; scrollBy(dy: number): void };

export type DragHandlers = {
  /** Whether a press here may become a drag at all (false: a blank line, a field, a done row). Read at the press. */
  canStart?(at: Point, kind: PointerKind): boolean;
  /** The drag starts at `at` (where the press went down). Return false to refuse it (the press then does nothing more). */
  lift(at: Point, kind: PointerKind, now: Point): boolean | void;
  move(at: Point): void;
  drop(at: Point): void;
  cancel(): void;
  /** Native only: the press ended without a drag and without moving (a tap). On web the element's own onPress/click is the tap. */
  tap?(): void;
  /** Panned near its edges by a held finger. */
  scroller?(): Scroller | null;
  /**
   * Whether a press here may be a swipe to the left (read at the press). A press that goes SWIPE_PX mostly sideways to the left then calls
   * `swipe` instead of lifting (and the click that ends it is swallowed); one that turns up or down before that is a drag (or a scroll) as ever.
   */
  swipes?(at: Point, kind: PointerKind): boolean;
  swipe?(): void;
  /** Whether a mouse or pen press here lifts only when it goes mostly up or down (a press in a text field: sideways selects text). Read at the press. */
  vertical?(at: Point, kind: PointerKind): boolean;
  /** Lifts at the press for every pointer, a finger included (a resize handle: it has no other use, and touch-action none). */
  immediate?: boolean;
};
/** Where a press that has not lifted yet stands: a swipe, a sideways wait, or nothing decided. */
function sideways(dx: number, dy: number, far: number, slop: number): 'swipe' | 'wait' | null {
  if (!(dx < 0 && Math.abs(dx) > 1.5 * Math.abs(dy))) { return null; }
  if (-dx >= SWIPE_PX) { return 'swipe'; }
  return far > slop ? 'wait' : null;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Rested-finger correction over a trail of recent points. */
function rested(trail: Array<{ t: number; x: number; y: number }>, at: Point, t: number): Point {
  const rev = [...trail].reverse().findIndex(p => t - p.t >= REST_MS);
  if (rev < 0) { return at; }
  const i = trail.length - 1 - rev, rest = trail[i]!;
  const dx = at.x - rest.x, dy = at.y - rest.y;
  if (Math.hypot(dx, dy) >= REST_PX) { return at; }
  const before = trail.slice(0, i).reverse().find(p => Math.hypot(rest.x - p.x, rest.y - p.y) >= 3);
  if (!before || (rest.x - before.x) * dx + (rest.y - before.y) * dy >= 0) { return at; }
  return { x: rest.x, y: rest.y };
}

type Live = { h: DragHandlers };

/**
 * Props to spread on the View that is pressed. `handlers` may change every render; the gesture always reads the latest.
 * Returns the props and `didDrag()`, true for the click that a just-finished drag would otherwise also make.
 */
export function useDrag(handlers: DragHandlers): { props: Record<string, unknown>; didDrag(): boolean } {
  const live = useRef<Live>({ h: handlers });
  live.current.h = handlers;
  // No drag yet: a page younger than the click window (performance.now() starts at the load) must not swallow its first click.
  const dragged = useRef(Number.NEGATIVE_INFINITY);
  const didDrag = () => now() - dragged.current < 350;
  const native = useRef<{ start: Point; kind: PointerKind; on: boolean; swipes?: boolean; timer?: ReturnType<typeof setTimeout>; trail: Array<{ t: number; x: number; y: number }>; last: Point; frame?: number; done: boolean } | null>(null);

  if (Platform.OS === 'web') {
    const onPointerDown = (e: any) => {
      const down = e.nativeEvent as PointerEvent;
      if (!down.isPrimary || down.button > 0) { return; }
      const kind = (down.pointerType === 'touch' || down.pointerType === 'pen' ? down.pointerType : 'mouse') as PointerKind;
      const start = { x: down.clientX, y: down.clientY };
      if (live.current.h.canStart && !live.current.h.canStart(start, kind)) { return; }
      const target = e.currentTarget as HTMLElement;
      const touch = kind === 'touch';
      const swipes = !!live.current.h.swipe && !!live.current.h.swipes?.(start, kind);
      const vertical = !touch && !!live.current.h.vertical?.(start, kind);
      let swiped = false;
      let on = false, done = false, timer: ReturnType<typeof setTimeout> | undefined, frame = 0;
      let last = start;
      const trail: Array<{ t: number; x: number; y: number }> = [];
      const idle = new AbortController();
      const noMenu = (m: Event) => m.preventDefault();
      if (touch) { document.addEventListener('contextmenu', noMenu, { signal: idle.signal }); }
      const noSelect = (ev: Event) => ev.preventDefault();
      const stopScroll = (ev: TouchEvent) => { if (ev.cancelable) { ev.preventDefault(); } };
      const finish = (cancelled: boolean, at?: Point) => {
        if (done) { return; }
        done = true;
        cancelAnimationFrame(frame);
        clearTimeout(timer);
        idle.abort();
        document.documentElement.classList.remove('dragging');
        try { if (target.hasPointerCapture?.(down.pointerId)) { target.releasePointerCapture(down.pointerId); } } catch { /* gone with the pointer */ }
        if (!on) { return; }
        dragged.current = now();
        if (cancelled) { live.current.h.cancel(); } else { live.current.h.drop(at ?? last); }
      };
      const lift = () => {
        if (on || done) { return; }
        const ok = live.current.h.lift(start, kind, last);
        if (ok === false) { finish(true); return; }
        on = true;
        if (touch) { (navigator as any).vibrate?.(10); }
        try { target.setPointerCapture(down.pointerId); } catch { /* already gone */ }
        // The system taking the pointer away (capture lost) cancels the drag, as a pointercancel does.
        target.addEventListener('lostpointercapture', ev => { if ((ev as PointerEvent).pointerId === down.pointerId) { finish(true); } }, { signal: idle.signal });
        document.documentElement.classList.add('dragging');
        if (!touch) { getSelection()?.removeAllRanges(); }
        document.addEventListener('selectstart', noSelect, { capture: true, signal: idle.signal });
        document.addEventListener('dragstart', noSelect, { capture: true, signal: idle.signal });
        document.addEventListener('touchmove', stopScroll, { passive: false, signal: idle.signal });
        document.addEventListener('scroll', () => live.current.h.move(last), { capture: true, signal: idle.signal });
        const scroller = touch ? live.current.h.scroller?.() : null;
        if (scroller) {
          const pan = () => {
            const box = scroller.box();
            if (box) {
              const d = Math.max(0, last.y - (box.bottom - SCROLL_EDGE)) - Math.max(0, box.top + SCROLL_EDGE - last.y);
              if (d) { scroller.scrollBy(Math.sign(d) * Math.min(SCROLL_SPEED, Math.ceil(Math.abs(d) / 4))); live.current.h.move(last); }
            }
            frame = requestAnimationFrame(pan);
          };
          frame = requestAnimationFrame(pan);
        }
        if (last !== start) { live.current.h.move(last); }
      };
      const mine = (ev: PointerEvent) => ev.pointerId === down.pointerId;
      document.addEventListener('pointermove', ev => {
        if (!mine(ev)) { return; }
        last = { x: ev.clientX, y: ev.clientY };
        if (touch) { trail.push({ t: ev.timeStamp, ...last }); if (trail.length > 24) { trail.shift(); } }
        if (on) { live.current.h.move(last); return; }
        const far = Math.hypot(last.x - start.x, last.y - start.y), dx = last.x - start.x, dy = last.y - start.y;
        const side = swipes ? sideways(dx, dy, far, touch ? TOUCH_SLOP : MOVE_THRESHOLD) : null;
        if (side === 'swipe') { swiped = true; finish(true); live.current.h.swipe!(); return; }
        if (side === 'wait') { clearTimeout(timer); return; }
        if (touch ? far > TOUCH_SLOP : far > MOVE_THRESHOLD && (!vertical || Math.abs(dy) > Math.abs(dx))) {
          if (touch) { finish(true); return; } // a scroll: the browser's
          lift();
        }
      }, { capture: true, signal: idle.signal });
      document.addEventListener('pointerup', ev => {
        if (!mine(ev)) { return; }
        const at = touch ? rested(trail, { x: ev.clientX, y: ev.clientY }, ev.timeStamp) : { x: ev.clientX, y: ev.clientY };
        if (on) { live.current.h.move(at); }
        finish(false, at);
      }, { capture: true, signal: idle.signal });
      document.addEventListener('pointercancel', ev => { if (mine(ev)) { finish(true); } }, { capture: true, signal: idle.signal });
      document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && on) { ev.preventDefault(); ev.stopPropagation(); finish(true); } }, { capture: true, signal: idle.signal });
      window.addEventListener('blur', () => finish(true), { signal: idle.signal });
      // A click that follows a drag is swallowed (it would open the row's editor).
      // The guard lives only until the pointer is up (and its click, if any, has gone by): a swipe or a finger's drag makes no click, and a guard
      // left armed would eat the next tap.
      const swallow = (ev: Event) => { document.removeEventListener('click', swallow, true); if (on || swiped || didDrag()) { ev.stopPropagation(); ev.preventDefault(); } };
      document.addEventListener('click', swallow, true);
      const disarm = (ev: PointerEvent) => {
        if (!mine(ev)) { return; }
        document.removeEventListener('pointerup', disarm, true); document.removeEventListener('pointercancel', disarm, true);
        setTimeout(() => document.removeEventListener('click', swallow, true), 0);
      };
      document.addEventListener('pointerup', disarm, true);
      document.addEventListener('pointercancel', disarm, true);
      if (live.current.h.immediate) { lift(); } else if (touch) { timer = setTimeout(lift, HOLD_MS); }
    };
    return { props: { onPointerDown }, didDrag };
  }

  // Native: the responder system. A finger holds to lift; until then the gesture yields to a ScrollView that wants it.
  const props = {
    onStartShouldSetResponder: (e: GestureResponderEvent) => {
      const at = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
      return !live.current.h.canStart || live.current.h.canStart(at, 'touch');
    },
    onResponderGrant: (e: GestureResponderEvent) => {
      const start = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
      const g = { start, kind: 'touch' as PointerKind, on: false, trail: [], last: start, done: false, swipes: !!live.current.h.swipe && !!live.current.h.swipes?.(start, 'touch') } as NonNullable<typeof native.current>;
      native.current = g;
      g.timer = setTimeout(() => {
        if (g.done || native.current !== g) { return; }
        if (live.current.h.lift(g.start, 'touch', g.last) === false) { g.done = true; return; }
        g.on = true;
        const scroller = live.current.h.scroller?.();
        if (scroller) {
          const pan = () => {
            if (g.done) { return; }
            const box = scroller.box();
            if (box) {
              const d = Math.max(0, g.last.y - (box.bottom - SCROLL_EDGE)) - Math.max(0, box.top + SCROLL_EDGE - g.last.y);
              if (d) { scroller.scrollBy(Math.sign(d) * Math.min(SCROLL_SPEED, Math.ceil(Math.abs(d) / 4))); live.current.h.move(g.last); }
            }
            g.frame = requestAnimationFrame(pan);
          };
          g.frame = requestAnimationFrame(pan);
        }
      }, live.current.h.immediate ? 0 : HOLD_MS);
    },
    onResponderMove: (e: GestureResponderEvent) => {
      const g = native.current;
      if (!g || g.done) { return; }
      g.last = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
      g.trail.push({ t: now(), ...g.last }); if (g.trail.length > 24) { g.trail.shift(); }
      if (g.on) { live.current.h.move(g.last); return; }
      const dx = g.last.x - g.start.x, dy = g.last.y - g.start.y, far = Math.hypot(dx, dy);
      const side = g.swipes ? sideways(dx, dy, far, TOUCH_SLOP) : null;
      if (side === 'swipe') { clearTimeout(g.timer); g.done = true; live.current.h.swipe!(); return; }
      if (side === 'wait') { clearTimeout(g.timer); return; }
      if (far > TOUCH_SLOP) { clearTimeout(g.timer); g.done = true; }
    },
    onResponderTerminationRequest: () => !(native.current?.on),
    onResponderRelease: () => {
      const g = native.current;
      if (!g) { return; }
      clearTimeout(g.timer);
      if (g.frame) { cancelAnimationFrame(g.frame); }
      const was = g.on && !g.done, tapped = !g.on && !g.done;
      g.done = true;
      if (tapped) { live.current.h.tap?.(); }
      if (was) { const at = rested(g.trail, g.last, now()); live.current.h.move(at); dragged.current = now(); live.current.h.drop(at); }
    },
    onResponderTerminate: () => {
      const g = native.current;
      if (!g) { return; }
      clearTimeout(g.timer);
      if (g.frame) { cancelAnimationFrame(g.frame); }
      const was = g.on && !g.done;
      g.done = true;
      if (was) { dragged.current = now(); live.current.h.cancel(); }
    },
  };
  return { props, didDrag };
}
