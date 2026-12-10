/**
 * The one source of "today" for every screen.
 *
 * Screens used to call todayStr() while rendering, so a phone app (or a web
 * tab, or the desktop window) left open overnight kept drawing yesterday as
 * today until something else re-rendered it: an overdue reminder was gathered
 * onto yesterday's cell and today's stayed empty. Here a module-level store
 * re-reads the local date at the next midnight, when the app becomes active
 * again, when a web tab becomes visible or focused, and on a 60 s fallback
 * (timers are suspended while backgrounded), and every subscriber re-renders
 * together.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { todayStr } from '@calmind/core';
import { msUntilNextMidnight } from './todayroll';

let current = todayStr();
const listeners = new Set<() => void>();
let stop: (() => void) | null = null;

/** Re-read the clock; notify only when the date really changed. */
export function refreshToday(): string {
  const now = todayStr();
  if (now !== current) {
    current = now;
    listeners.forEach((l) => l());
  }
  return current;
}

function start(): () => void {
  let midnight: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    if (midnight) clearTimeout(midnight);
    midnight = setTimeout(() => { refreshToday(); arm(); }, msUntilNextMidnight());
  };
  arm();
  const poll = setInterval(refreshToday, 60_000);
  const wake = () => { refreshToday(); arm(); };
  const sub = AppState.addEventListener('change', (st) => { if (st === 'active') wake(); });
  const onVisible = () => { if (document.visibilityState === 'visible') wake(); };
  const web = Platform.OS === 'web' && typeof document !== 'undefined' && typeof window !== 'undefined';
  if (web) {
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', wake);
  }
  return () => {
    if (midnight) clearTimeout(midnight);
    clearInterval(poll);
    sub.remove();
    if (web) {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', wake);
    }
  };
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  if (listeners.size === 1) { stop = start(); refreshToday(); }
  return () => {
    listeners.delete(l);
    if (listeners.size === 0 && stop) { stop(); stop = null; }
  };
}

/** The current local date, 'YYYY-MM-DD'; re-renders the caller when it rolls. */
export function useToday(): string {
  return useSyncExternalStore(subscribe, () => current, () => current);
}

/** Run `fn(oldToday, newToday)` once each time the day rolls over. */
export function useOnDayChange(fn: (oldToday: string, newToday: string) => void): void {
  const today = useToday();
  const prev = useRef(today);
  useEffect(() => {
    if (prev.current !== today) {
      const old = prev.current;
      prev.current = today;
      fn(old, today);
    }
  });
}
