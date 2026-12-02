import { useEffect, useReducer, useRef } from 'react';
import { Platform } from 'react-native';
import type { PanelContext } from '../store';

/**
 * Nothing moves under the person's hand (the DOM app's shell/redraw.ts and Shell.ts `quiet`). A panel's lists are drawn from the state's
 * display at once, but not while that would cost the person something: a write the screen cannot answer is in flight (`busy`) or was just
 * refused (`settling`), a pointer or finger is down (a touch's click included, until it has been delivered), a key is held on a control of
 * the panel (Space on a circle acts on its release), or a text field of the panel has the focus. Then the panel keeps the picture it drew
 * and draws the new one at the next quiet moment. A redraw the panel asks for itself (an edit opened, a row moved by its own field) is
 * always drawn (`force`).
 *
 * `useHeld(fresh, force)` is that rule for a value computed during render: it returns `fresh` when the moment is quiet (or forced) and
 * the last value it returned otherwise, and re-renders its caller when the moment becomes quiet. On native there is no such tracking: the
 * responder system keeps a pressed row in place by itself, so the value is always the fresh one.
 */
const web = Platform.OS === 'web';
const TAP_SLOP = 10;
const TEXT_FIELD = 'input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset]),textarea,select,[contenteditable=true]';

let installed = false;
let pointerDown = false, touching = false, awaitClick = false;
let clickTimer: ReturnType<typeof setTimeout> | undefined;
const heldKeys = new Set<string>();
const waiters = new Set<() => void>();
/** Something that held the redraw back may have let go: every held panel looks again (a macrotask later, as the DOM shell's `later`). */
const later = () => { setTimeout(() => { for (const fn of [...waiters]) { fn(); } }, 0); };

function install() {
  if (installed || !web || typeof document === 'undefined') { return; }
  installed = true;
  let downAt = { x: 0, y: 0 };
  document.addEventListener('pointerdown', event => { pointerDown = true; downAt = { x: event.clientX, y: event.clientY }; }, { capture: true });
  // A touch's (and a pen's) click comes after its pointerup, in a later task: a redraw before it would put another row under the finger. A tap holds
  // the redraw until the click has been delivered (or a moment has passed); a finger lifted elsewhere (a drag) makes no click and draws at once.
  const clickDone = () => { awaitClick = false; clearTimeout(clickTimer); later(); };
  for (const type of ['pointerup', 'pointercancel'] as const) {
    document.addEventListener(type, event => {
      pointerDown = false;
      if (type === 'pointerup' && (event.pointerType === 'touch' || event.pointerType === 'pen') && Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) <= TAP_SLOP) {
        awaitClick = true; clearTimeout(clickTimer); clickTimer = setTimeout(clickDone, 400);
      } else { later(); }
    }, { capture: true });
  }
  document.addEventListener('click', () => { if (awaitClick) { clickDone(); } }, { capture: true });
  // A finger on the screen is a pointer that is down even once the browser has taken its gesture for a scroll (it then cancels the pointer and the touch goes on).
  const touch = (event: TouchEvent) => { touching = event.touches.length > 0; if (!touching && !awaitClick) { later(); } };
  for (const type of ['touchstart', 'touchend', 'touchcancel'] as const) { document.addEventListener(type, touch, { capture: true, passive: true }); }
  const inPanel = (target: EventTarget | null) => target instanceof Element && !!target.closest('#period-panel');
  document.addEventListener('keydown', event => { if ((event.key === ' ' || event.key === 'Enter') && inPanel(event.target)) { heldKeys.add(event.key); } }, { capture: true });
  document.addEventListener('keyup', event => { if (heldKeys.delete(event.key)) { later(); } }, { capture: true });
  document.addEventListener('focusout', later, { capture: true });
  window.addEventListener('blur', () => { pointerDown = false; touching = false; heldKeys.clear(); awaitClick = false; later(); });
}

/** Whether a pointer or a finger is on the screen (a touch that became a scroll included, and a tap whose click has not come yet): never the moment to load a new release. */
export function handsOn(): boolean {
  if (!web || typeof document === 'undefined') { return false; }
  install();
  return pointerDown || touching || awaitClick;
}
/** Calls `fn` whenever a hand lets go of the screen (what held a quiet moment back may be over). */
export function onHandsOff(fn: () => void): () => void { waiters.add(fn); return () => { waiters.delete(fn); }; }

/** Whether the panel may show what the state holds now. */
export function quiet(ctx: PanelContext): boolean {
  if (!web || typeof document === 'undefined') { return true; }
  install();
  const active = document.activeElement;
  const textFocused = !!active && active.matches(TEXT_FIELD) && !!active.closest('#period-panel');
  return !ctx.state.busy && !ctx.state.settling && !pointerDown && !touching && !awaitClick && heldKeys.size === 0 && !textFocused;
}

/**
 * `fresh` at a quiet moment or when `force` is set, else the value returned last time (`same` says when two values are the same picture,
 * so a held value that the fresh one equals is let go at once). Re-renders the caller when the moment becomes quiet.
 */
export function useHeld<T>(ctx: PanelContext, fresh: T, force: boolean): T {
  const held = useRef<{ value: T } | null>(null);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const waiting = useRef(false);
  if (!held.current || force || quiet(ctx)) { held.current = { value: fresh }; waiting.current = false; } else { waiting.current = held.current.value !== fresh; }
  useEffect(() => {
    if (!web) { return; }
    install();
    const look = () => { if (waiting.current && quiet(ctx)) { waiting.current = false; bump(); } };
    waiters.add(look);
    const off = ctx.state.subscribe(change => { if (change === 'busy') { later(); } });
    return () => { waiters.delete(look); off(); };
  }, [ctx]);
  return held.current.value;
}
