/**
 * The second half of a double-click acts only where the first half did.
 *
 * A click in the wide pane can put another card under a pointer that has not
 * moved: opening an event draws its form where the day card's lower rows were,
 * and Cancel brings those rows back. The second click of a double-click would
 * then press whatever arrived (the form's Reminder pill turned an event into a
 * reminder on Save). So each press remembers the card it landed in, and a
 * press that follows it at once, in the same place, in ANOTHER card is not
 * passed on. Web only: a finger does not leave a pointer behind.
 */
export type Press = { at: number; x: number; y: number; where: unknown };

/** How long, and how far apart, two presses still read as one double-click. */
export const DOUBLE_MS = 500;
export const DOUBLE_PX = 6;

/** `next` is the second half of a double-click whose first half landed somewhere else. */
export function strayPress(prev: Press | null, next: Press): boolean {
  return prev !== null && prev.where !== next.where && next.at - prev.at < DOUBLE_MS
    && Math.abs(next.x - prev.x) <= DOUBLE_PX && Math.abs(next.y - prev.y) <= DOUBLE_PX;
}

/**
 * Keeps stray second presses out of the cards of `host()` (its direct children; null while there is no pane). A press
 * outside it counts as nowhere, so a double-click that began on the list and ends on a card that came over it is stray too. Returns the clean-up.
 */
export function guardCards(host: () => HTMLElement | null): () => void {
  let last: Press | null = null;
  let drop = false;
  const cardOf = (t: EventTarget | null) => (t instanceof Node ? Array.from(host()?.children ?? []).find((c) => c.contains(t)) ?? null : null);
  const stop = (ev: Event) => { ev.preventDefault(); ev.stopImmediatePropagation(); };
  const down = (ev: PointerEvent) => {
    const next: Press = { at: ev.timeStamp, x: ev.clientX, y: ev.clientY, where: cardOf(ev.target) };
    drop = next.where !== null && ev.pointerType === 'mouse' && strayPress(last, next);
    // A dropped press keeps the first one's card: a third click still belongs to the same run.
    last = drop && last ? { ...next, where: last.where } : next;
    if (drop) stop(ev);
  };
  // preventDefault on mousedown is what keeps the focus out of a field; the click is what a button acts on.
  const rest = (ev: Event) => { if (drop && (ev as MouseEvent).detail > 0) stop(ev); };
  const later = ['mousedown', 'pointerup', 'mouseup', 'click', 'dblclick'] as const;
  window.addEventListener('pointerdown', down, true);
  for (const t of later) window.addEventListener(t, rest, true);
  return () => {
    window.removeEventListener('pointerdown', down, true);
    for (const t of later) window.removeEventListener(t, rest, true);
  };
}
