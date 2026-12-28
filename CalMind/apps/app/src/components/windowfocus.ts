/**
 * Where the keyboard is when a menu or window opens, changes and closes. Web
 * only: every function here does nothing without a document.
 */
const doc = typeof document === 'undefined' ? null : document;
const byId = (testID: string) => doc?.querySelector<HTMLElement>(`[data-testid="${testID}"]`) ?? null;

/** Whether a menu or window is open: the page's own Escape and arrow keys stand down. */
export const windowOpen = () => !!doc?.querySelector('[aria-modal="true"]');

const nowhere = () => !doc?.activeElement || doc.activeElement === doc.body;

/** Focuses the first of these that is there, and says whether one was. Nothing scrolls for it. */
export function focusOn(...testIDs: string[]): boolean {
  for (const id of testIDs) {
    const el = byId(id);
    if (!el) continue;
    el.focus({ preventScroll: true });
    if (doc!.activeElement === el) return true;
  }
  return false;
}

/** After a menu has gone: its button takes the focus, unless something already has it. */
export function focusLater(...testIDs: string[]) {
  if (doc) setTimeout(() => { if (nowhere()) focusOn(...testIDs); }, 0);
}

const STOPS = 'button, input, textarea, a[href], [tabindex]';
const usable = (el: HTMLElement) => el.isConnected && el.tabIndex >= 0 && !el.matches(':disabled, [aria-disabled="true"]');

/**
 * Keeps the focus inside a window whose controls come and go. When the one
 * that has it leaves (a deleted row, a list that closed) or is switched off (a
 * button that is busy), the nearest one left takes it: from the smallest part
 * of the window that still stands around it, the next one there, else the one
 * before. Returns the clean-up.
 */
export function keepFocus(host: HTMLElement): () => void {
  let held: HTMLElement | null = null;
  let line: HTMLElement[] = [];
  let around: Element[] = [];
  const note = () => {
    const el = document.activeElement as HTMLElement | null;
    if (nowhere() || !el) return;
    held = el !== host && host.contains(el) ? el : null;
    if (!held) return;
    line = [...host.querySelectorAll<HTMLElement>(STOPS)].filter((x) => x === held || usable(x));
    around = [];
    for (let up = held.parentElement; up && up !== host; up = up.parentElement) around.push(up);
    around.push(host);
  };
  const check = () => {
    if (!nowhere()) { note(); return; }
    if (!held || usable(held)) return;
    const at = line.indexOf(held);
    const left = [...line.slice(at + 1), ...line.slice(0, at).reverse()].filter(usable);
    held = null;
    for (const part of around) {
      const next = part.isConnected && left.find((el) => part.contains(el));
      if (next) { next.focus({ preventScroll: true }); return; }
    }
  };
  // A press on nothing in particular lets go of it: only what leaves on its own is replaced.
  const out = () => { const el = held; setTimeout(() => { if (held === el && el && usable(el) && nowhere()) held = null; }, 0); };
  const seen = new MutationObserver(check);
  seen.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'aria-disabled'] });
  host.addEventListener('focusin', note);
  host.addEventListener('focusout', out);
  note();
  return () => { seen.disconnect(); host.removeEventListener('focusin', note); host.removeEventListener('focusout', out); };
}
