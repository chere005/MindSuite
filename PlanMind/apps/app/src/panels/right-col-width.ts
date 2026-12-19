import { useEffect, useReducer } from 'react';
import { Platform } from 'react-native';

/**
 * The right column of a two-column desktop panel (the Day's priorities and to-dos, the Week's to-do): its width in px, a view
 * preference of this device (the owner, 2026-12-18: every right-hand pane is resizable). Never synced and never data, like the
 * sidebar's width. Absent means the default, the two columns equal. Each column keeps COL_MIN; a width the window cannot hold
 * is capped for the moment and the stored choice is left alone. `live` is the width while a drag is under way.
 */
export const COL_MIN = 280;
export const COL_STEP = 16;
const MAX_STORED = 4000;

/** The room for the right column in a container this wide with this gap: null when two columns of COL_MIN do not fit (no resizing then). */
export function rightRange(containerWidth: number, gap: number): { min: number; max: number } | null {
  const max = Math.floor(containerWidth - gap - COL_MIN);
  return max >= COL_MIN ? { min: COL_MIN, max } : null;
}
export const defaultRight = (containerWidth: number, gap: number) => Math.floor((containerWidth - gap) / 2);

/** The right column's width on screen: the live or chosen width capped to the range, else the equal split. */
export function rightWidth(containerWidth: number, gap: number, chosenWidth: number | null, liveWidth: number | null = null): number {
  const range = rightRange(containerWidth, gap);
  const want = liveWidth ?? chosenWidth;
  if (!range || want === null) { return defaultRight(containerWidth, gap); }
  return Math.max(range.min, Math.min(range.max, Math.round(want)));
}

/** A stored text as a width, or null when it is not a usable one. */
export function parseStored(raw: string | null): number | null {
  const value = raw === null ? NaN : Number(raw);
  return Number.isFinite(value) && value >= COL_MIN && value <= MAX_STORED ? Math.round(value) : null;
}

export type RightCol = {
  at(containerWidth: number, gap: number): number;
  /** Keeps a dragged width; `null` goes back to the equal split. */
  choose(next: number | null): void;
  setLive(next: number | null): void;
  subscribe(fn: () => void): () => void;
};

/** One panel's right column width, kept in this browser under `key`. */
export function rightCol(key: string): RightCol {
  let chosen: number | null = null;
  if (Platform.OS === 'web') {
    try { chosen = parseStored(window.localStorage.getItem(key)); } catch { /* View preferences may be unavailable. */ }
  }
  let live: number | null = null;
  const listeners = new Set<() => void>();
  const emit = () => { for (const fn of [...listeners]) { fn(); } };
  return {
    at: (containerWidth, gap) => rightWidth(containerWidth, gap, chosen, live),
    choose(next) {
      chosen = next === null ? null : Math.max(COL_MIN, Math.min(MAX_STORED, Math.round(next)));
      live = null;
      try {
        if (chosen === null) { window.localStorage.removeItem(key); } else { window.localStorage.setItem(key, String(chosen)); }
      } catch { /* View preferences may be unavailable. */ }
      emit();
    },
    setLive(next) { if (next !== live) { live = next; emit(); } },
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}

export const dayRight = rightCol('planmind.dayRightWidth');
export const weekRight = rightCol('planmind.weekRightWidth');

/** Re-renders the caller when the column's width changes; the width for a container this wide. */
export function useRightColWidth(col: RightCol, containerWidth: number, gap: number): number {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => col.subscribe(bump), [col]);
  return col.at(containerWidth, gap);
}
