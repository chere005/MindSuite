import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, Platform } from 'react-native';

/**
 * The phone drawer follows a finger: pulled right from the left edge of the screen it comes out, pulled left (on the drawer or the
 * scrim) it goes back, and let go it settles open or shut by how far it came and how fast. The menu button and the scrim still work.
 * The web listens to touch events on the document (a browser gives a sideways move on a scroller to nobody else); the apps claim the
 * move with a capturing PanResponder on the shell.
 */
/** A finger that goes down this close to the left edge (px) may pull the closed drawer out. */
export const EDGE_PX = 24;
/** How far (px) a finger moves before the gesture is decided: a pull, or anything else (a scroll, a tap, a drag). */
export const DECIDE_PX = 10;
/** A fling this fast (px per ms) settles the drawer the way it went, however far it came. */
export const FLING = 0.3;
const SLIDE_MS = 180;

/** Whether a move of (dx, dy) is a pull of the drawer: mostly sideways, outwards when it is closed and inwards when it is open. */
export function isPull(open: boolean, dx: number, dy: number): boolean {
  return Math.abs(dx) > 1.5 * Math.abs(dy) && (open ? dx < 0 : dx > 0);
}

/** Whether the drawer settles open: `shown` px of `width` are out, `velocity` px/ms (positive = outwards) when the finger left. */
export function settlesOpen(wasOpen: boolean, shown: number, width: number, velocity: number): boolean {
  if (velocity > FLING) { return true; }
  if (velocity < -FLING) { return false; }
  return wasOpen ? shown > width * 2 / 3 : shown > width / 3;
}

type Pull = { from: 'edge' | 'open'; x0: number; y0: number; claimed: boolean; last: { x: number; t: number }; v: number };

/**
 * `x` is the drawer layer's translateX (-width shut, 0 open); `shown` keeps it drawn while a finger has it or it slides shut.
 * `panHandlers` go on the shell's root view (native only; empty on the web).
 */
export function useDrawerSwipe({ enabled, open, setOpen, width }: { enabled: boolean; open: boolean; setOpen(open: boolean): void; width: number }) {
  const x = useRef(new Animated.Value(open ? 0 : -width)).current;
  const [pulling, setPulling] = useState(false);
  const [sliding, setSliding] = useState(false);
  const live = useRef({ enabled, open, width, setOpen });
  live.current = { enabled, open, width, setOpen };
  const pull = useRef<Pull | null>(null);

  // Whenever no finger has it, the drawer slides to where it belongs.
  const at = useRef(open ? 0 : -width);
  useEffect(() => {
    if (pulling) { return; }
    const to = open ? 0 : -width;
    // Already there (the first draw, a width change while shut): nothing to slide.
    if (at.current === to) { x.setValue(to); return; }
    at.current = to;
    const anim = Animated.timing(x, { toValue: open ? 0 : -width, duration: SLIDE_MS, useNativeDriver: Platform.OS !== 'web' });
    setSliding(true);
    anim.start(({ finished }) => { if (finished) { setSliding(false); } });
    return () => anim.stop();
  }, [open, width, pulling, x]);

  const begin = (px: number, py: number, t: number): void => {
    const { enabled: on, open: isOpen } = live.current;
    pull.current = !on ? null : isOpen ? { from: 'open', x0: px, y0: py, claimed: false, last: { x: px, t }, v: 0 }
      : px <= EDGE_PX ? { from: 'edge', x0: px, y0: py, claimed: false, last: { x: px, t }, v: 0 } : null;
  };
  /** A finger moved: returns true while this gesture owns it. */
  const moveTo = (px: number, py: number, t: number): boolean => {
    const p = pull.current;
    if (!p) { return false; }
    const dx = px - p.x0, dy = py - p.y0;
    if (!p.claimed) {
      if (Math.abs(dx) + Math.abs(dy) < DECIDE_PX) { return false; }
      if (!isPull(p.from === 'open', dx, dy)) { pull.current = null; return false; }
      p.claimed = true;
      setPulling(true);
    }
    const w = live.current.width;
    if (t > p.last.t) { p.v = (px - p.last.x) / (t - p.last.t); p.last = { x: px, t }; }
    const v = Math.min(0, Math.max(-w, (p.from === 'open' ? 0 : -w) + dx));
    x.setValue(v);
    at.current = v;
    return true;
  };
  const end = (px: number | null): void => {
    const p = pull.current;
    pull.current = null;
    if (!p?.claimed) { return; }
    const { width: w, open: wasOpen, setOpen: set } = live.current;
    const dx = px === null ? 0 : px - p.x0;
    const shown = Math.min(w, Math.max(0, (p.from === 'open' ? w : 0) + dx));
    const next = px === null ? wasOpen : settlesOpen(p.from === 'open', shown, w, p.v);
    if (next !== wasOpen) { set(next); }
    setPulling(false);
  };

  // The web: touch events on the document, claimed (no scroll, no click) once the move is a pull.
  useEffect(() => {
    if (Platform.OS !== 'web' || !enabled || typeof document === 'undefined') { return; }
    const now = () => performance.now();
    const start = (e: TouchEvent) => { if (e.touches.length === 1) { begin(e.touches[0]!.clientX, e.touches[0]!.clientY, now()); } else { end(null); } };
    const move = (e: TouchEvent) => { const t = e.touches[0]; if (t && moveTo(t.clientX, t.clientY, now()) && e.cancelable) { e.preventDefault(); } };
    const stop = (e: TouchEvent) => { const t = e.changedTouches[0]; end(e.type === 'touchcancel' || !t ? null : t.clientX); };
    const opts = { capture: true, passive: false } as AddEventListenerOptions;
    document.addEventListener('touchstart', start, opts);
    document.addEventListener('touchmove', move, opts);
    document.addEventListener('touchend', stop, opts);
    document.addEventListener('touchcancel', stop, opts);
    return () => {
      document.removeEventListener('touchstart', start, opts);
      document.removeEventListener('touchmove', move, opts);
      document.removeEventListener('touchend', stop, opts);
      document.removeEventListener('touchcancel', stop, opts);
    };
  }, [enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  // The apps: the shell captures a move that is a pull before any child sees it.
  const panHandlers = useMemo(() => Platform.OS === 'web' ? {} : PanResponder.create({
    onStartShouldSetPanResponderCapture: e => { begin(e.nativeEvent.pageX, e.nativeEvent.pageY, e.nativeEvent.timestamp); return false; },
    onMoveShouldSetPanResponderCapture: e => moveTo(e.nativeEvent.pageX, e.nativeEvent.pageY, e.nativeEvent.timestamp),
    onPanResponderMove: e => { moveTo(e.nativeEvent.pageX, e.nativeEvent.pageY, e.nativeEvent.timestamp); },
    onPanResponderRelease: e => end(e.nativeEvent.pageX),
    onPanResponderTerminate: () => end(null),
    onPanResponderTerminationRequest: () => false,
  }).panHandlers, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Drawn: open, in a finger, or still sliding shut. */
  return { x, pulling, shown: open || pulling || sliding, panHandlers };
}
