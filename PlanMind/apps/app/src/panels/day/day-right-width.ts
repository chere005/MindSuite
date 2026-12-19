import { useEffect, useReducer } from 'react';
import { Platform } from 'react-native';

/**
 * The Day's right column (priorities and to-dos) on a desktop: its width in px, a view preference of this device (the owner,
 * 2026-12-18: every right-hand pane is resizable). Never synced and never data, like the sidebar's width. Absent means the
 * default, the two columns equal. Each column keeps COL_MIN; a width the window cannot hold is capped for the moment and the
 * stored choice is left alone. `live` is the width while a drag is under way.
 */
export const COL_MIN = 280;
export const COL_GAP = 24;
export const COL_STEP = 16;
const KEY = 'planmind.dayRightWidth';

/** The room for the right column in a container this wide: null when two columns of COL_MIN do not fit (no resizing then). */
export function rightRange(containerWidth: number): { min: number; max: number } | null {
  const max = Math.floor(containerWidth - COL_GAP - COL_MIN);
  return max >= COL_MIN ? { min: COL_MIN, max } : null;
}
export const defaultRight = (containerWidth: number) => Math.floor((containerWidth - COL_GAP) / 2);

/** The right column's width on screen: the live or chosen width capped to the range, else the equal split. */
export function rightWidth(containerWidth: number, chosenWidth: number | null, liveWidth: number | null = null): number {
  const range = rightRange(containerWidth);
  const want = liveWidth ?? chosenWidth;
  if (!range || want === null) { return defaultRight(containerWidth); }
  return Math.max(range.min, Math.min(range.max, Math.round(want)));
}

/** A stored text as a width, or null when it is not a usable one. */
export function parseStored(raw: string | null): number | null {
  const value = raw === null ? NaN : Number(raw);
  return Number.isFinite(value) && value >= COL_MIN && value <= 4000 ? Math.round(value) : null;
}

function read(): number | null {
  if (Platform.OS !== 'web') { return null; }
  try { return parseStored(window.localStorage.getItem(KEY)); } catch { return null; }
}

let chosen: number | null = read();
let live: number | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const fn of [...listeners]) { fn(); } };

export const dayRight = {
  at(containerWidth: number): number { return rightWidth(containerWidth, chosen, live); },
  /** Keeps a dragged width; `null` goes back to the equal split. */
  choose(next: number | null) {
    chosen = next === null ? null : Math.max(COL_MIN, Math.min(4000, Math.round(next)));
    live = null;
    try {
      if (chosen === null) { window.localStorage.removeItem(KEY); } else { window.localStorage.setItem(KEY, String(chosen)); }
    } catch { /* View preferences may be unavailable. */ }
    emit();
  },
  setLive(next: number | null) { if (next !== live) { live = next; emit(); } },
  subscribe(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; },
};

/** Re-renders the caller when the right column's width changes; the width for a container this wide. */
export function useDayRightWidth(containerWidth: number): number {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => dayRight.subscribe(bump), []);
  return dayRight.at(containerWidth);
}
