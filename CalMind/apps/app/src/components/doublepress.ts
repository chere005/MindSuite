/**
 * The second half of a double-click acts only where the first half did.
 *
 * A click in the wide pane can put another card under a pointer that has not
 * moved: opening an event draws its form where the day card's lower rows were,
 * and Cancel brings those rows back, or leaves the bare well. The second click
 * of a double-click would then press whatever arrived (the form's Reminder pill
 * turned an event into a reminder on Save), or, on the well, select the nearest
 * card's words. So each press remembers the card it landed in, and a press that
 * follows it at once, in the same place, anywhere else in the pane is not passed
 * on. Web only: a finger does not leave a pointer behind.
 */
/** `where` is the card pressed, WELL between and under the cards, null outside the pane; for windows, see guardWindows. */
export type Press = { at: number; x: number; y: number; where: unknown };
export const WELL = 'well';

/** How long, and how far apart, two presses still read as one double-click. */
export const DOUBLE_MS = 500;
export const DOUBLE_PX = 6;

/**
 * `next` is the second half of a double-click and landed in the pane, but not in the first half's card. The well is
 * nobody's card: there is nothing there to double-click, even when both halves land on it.
 */
export function strayPress(prev: Press | null, next: Press): boolean {
  return prev !== null && next.where !== null && (next.where === WELL || prev.where !== next.where) && next.at - prev.at < DOUBLE_MS
    && Math.abs(next.x - prev.x) <= DOUBLE_PX && Math.abs(next.y - prev.y) <= DOUBLE_PX;
}

/**
 * Keeps stray second presses out of the pane: `host()` is its well, whose direct children are the cards (null while
 * there is no pane). A press outside it counts as nowhere, so a double-click that began on the list and ends on a card
 * that came over it is stray too. Returns the clean-up.
 */
export function guardCards(host: () => HTMLElement | null): () => void {
  return guard((t) => {
    const well = host();
    if (!well?.contains(t)) return null;
    return Array.from(well.children).find((c) => c.contains(t)) ?? WELL;
  });
}

/**
 * The same for menus and windows (anything `aria-modal`), wherever they are in the app: a double-click on what opens one
 * does not press what came under the pointer, nor the backdrop that would close it again, and one on a row that closes
 * it does not press the page. Inside one, each control is a place of its own, for the lists that open and rows that
 * leave there. The page is one place, so nothing changes on it while no window opens or closes.
 */
export function guardWindows(): () => void {
  return guard((t) => {
    const window = t.closest('[aria-modal="true"]');
    return window ? t.closest(`[aria-modal="true"] :is(button, input, textarea, [tabindex])`) ?? window : PAGE;
  });
}
const PAGE = 'page';

function guard(placeOf: (t: Element) => unknown): () => void {
  let last: Press | null = null;
  let drop = false;
  const stop = (ev: Event) => { ev.preventDefault(); ev.stopImmediatePropagation(); };
  const down = (ev: PointerEvent) => {
    const next: Press = { at: ev.timeStamp, x: ev.clientX, y: ev.clientY, where: ev.target instanceof Element ? placeOf(ev.target) : null };
    drop = ev.pointerType === 'mouse' && strayPress(last, next);
    // A dropped press keeps the first one's place: a third click still belongs to the same run.
    last = drop && last ? { ...next, where: last.where } : next;
    if (drop) stop(ev);
  };
  // preventDefault on mousedown is what keeps the focus out of a field and words from being selected; the click is what a
  // button acts on. `detail` is 0 for a click made by the keyboard, which is never part of a double-click.
  const rest = (ev: MouseEvent) => { if (drop && ev.detail > 0) stop(ev); };
  const later = ['mousedown', 'mouseup', 'click', 'dblclick'] as const;
  window.addEventListener('pointerdown', down, true);
  for (const t of later) window.addEventListener(t, rest, true);
  return () => {
    window.removeEventListener('pointerdown', down, true);
    for (const t of later) window.removeEventListener(t, rest, true);
  };
}
