import { useEffect, useReducer } from 'react';
import { PHONE_TABS, type View } from '@planmind/core';

/**
 * What the screens keep about themselves across a redraw and share with the shell, in memory only (never browser storage): the phone tab
 * of each view, the Day schedule's half (AM/PM page), and the checks a screen offers for unsent words (the page never reloads itself for a
 * new release over them). The DOM app kept these in its panel modules; here they are one tiny observable, so the shell's phone menu (the
 * Day's AM/PM and CalMind choices) and the Day panel read the same value.
 */
type Half = 'am' | 'pm';
const tabs: Record<View, string> = { day: PHONE_TABS.day[0], week: PHONE_TABS.week[0], month: PHONE_TABS.month[0] };
let half: Half = 'am';
const unsentChecks = new Set<() => boolean>();
const listeners = new Set<() => void>();
const emit = () => { for (const fn of [...listeners]) { fn(); } };

export const ui = {
  tab(view: View): string { return tabs[view]; },
  setTab(view: View, tab: string) { if (tabs[view] !== tab && (PHONE_TABS[view] as readonly string[]).includes(tab)) { tabs[view] = tab; emit(); } },
  get half(): Half { return half; },
  setHalf(next: Half) { if (next !== half) { half = next; emit(); } },
  /** A screen registers what says it holds unsent words; returns what takes it off. */
  unsent(check: () => boolean): () => void { unsentChecks.add(check); return () => { unsentChecks.delete(check); }; },
  anyUnsent(): boolean { return [...unsentChecks].some(check => check()); },
  subscribe(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; },
};

/** Re-renders the caller when the ui state changes. */
export function useUi(): typeof ui {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => ui.subscribe(bump), []);
  return ui;
}
