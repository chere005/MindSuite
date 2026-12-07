import { useEffect, useReducer } from 'react';

/**
 * The desktop sidebar's width. Untouched it is 235 px up to a 1000 px window and 260 px above; dragged (or arrowed) it is
 * the width chosen, for this page only, like the sidebar button's choice (nothing is saved, synced or kept in browser
 * storage). It never takes more than MAX_SHARE of the window. `live` is the width while a drag is under way, so the sidebar and the page beside it follow the pointer together.
 */
export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 440;
export const SIDEBAR_MAX_SHARE = 0.4;
export const SIDEBAR_STEP = 16;

export const defaultSidebarWidth = (windowWidth: number) => (windowWidth <= 1000 ? 235 : 260);
export const sidebarMax = (windowWidth: number) => Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.floor(windowWidth * SIDEBAR_MAX_SHARE)));

let chosen: number | null = null;
let live: number | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const fn of [...listeners]) { fn(); } };

export const sidebarWidth = {
  /** The width on screen for a window this wide. */
  at(windowWidth: number): number { return live ?? Math.min(sidebarMax(windowWidth), chosen ?? defaultSidebarWidth(windowWidth)); },
  /** Keeps a dragged width; `null` goes back to the default. */
  choose(next: number | null) {
    chosen = next === null ? null : Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.round(next)));
    live = null;
    emit();
  },
  setLive(next: number | null) { if (next !== live) { live = next; emit(); } },
  subscribe(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; },
};

/** Re-renders the caller when the sidebar's width changes. */
export function useSidebarWidth(windowWidth: number): number {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => sidebarWidth.subscribe(bump), []);
  return sidebarWidth.at(windowWidth);
}
