import { useEffect, useReducer } from 'react';
import { Platform } from 'react-native';

/**
 * The desktop sidebar's width. Untouched it is 235 px up to a 1000 px window and 260 px above; dragged (or arrowed) it is
 * the width chosen, remembered by this browser (the owner, 2026-12-07: every sidebar keeps its size). It is a view preference
 * of the device, never synced, and, with the Day and Week right column widths (panels/right-col-width.ts), one of the only view preferences PlanMind keeps in browser storage: sizes, never data. It never takes more than MAX_SHARE of the window. `live` is the width while a drag is under way, so the sidebar and the page beside it follow the pointer together.
 */
export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 440;
export const SIDEBAR_MAX_SHARE = 0.4;
export const SIDEBAR_STEP = 16;
const KEY = 'planmind.sidebarWidth';

export const defaultSidebarWidth = (windowWidth: number) => (windowWidth <= 1000 ? 235 : 260);
export const sidebarMax = (windowWidth: number) => Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.floor(windowWidth * SIDEBAR_MAX_SHARE)));

function read(): number | null {
  if (Platform.OS !== 'web') { return null; }
  try {
    const raw = window.localStorage.getItem(KEY);
    const value = raw === null ? NaN : Number(raw);
    return Number.isFinite(value) && value >= SIDEBAR_MIN && value <= SIDEBAR_MAX ? Math.round(value) : null;
  } catch { return null; }
}

let chosen: number | null = read();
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
    try {
      if (chosen === null) { window.localStorage.removeItem(KEY); } else { window.localStorage.setItem(KEY, String(chosen)); }
    } catch { /* View preferences may be unavailable. */ }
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
