/**
 * The sidebar's navigator, between the screen that fills it and the shell that
 * draws it (siblings, as restpane.ts explains). A screen publishes what its
 * navigator lists and takes the jumps asked of it; the shell only finds it a
 * place. The section of the list in view is held here and not in the screen's
 * state: it changes as the list scrolls, and only the two rows concerned may
 * redraw for it. On the Calendar it is the open event instead.
 *
 * `asked` counts the jumps: the shell drops a typed search on one, or its
 * results would cover the list (as opennote.ts does for a note).
 */
import type { ReactNode } from 'react';
import { useSyncExternalStore } from 'react';
import type { ScrollView } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type Navigator = {
  /** The tab that made it: the shell never draws one section's under another. */
  section: 'reminders' | 'notes' | 'calendar';
  body: ReactNode;
  /** Stays put above the list. */
  head?: ReactNode;
};
/** A folder or a section of the list, by its key in core's NavFolder; `folder` is the one it is in, or itself. */
export type Jump = { key: string; folder: string };

let nav: Navigator | null = null;
let current: string | null = null;
let jumper: ((to: Jump) => void) | null = null;
let asked = 0;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** The navigator's own scroller, set by the frame. */
export const navScroll: { current: ScrollView | null } = { current: null };

/** The screen's half: null when it leaves. */
export function setNavigator(next: Navigator | null, jump: ((to: Jump) => void) | null = null) {
  nav = next;
  jumper = jump;
  if (!next) current = null;
  tell();
}
export const useNavigator = (): Navigator | null => useSyncExternalStore(subscribe, () => nav);

export function setCurrentSection(key: string | null) {
  if (key === current) return;
  current = key;
  tell();
}
/** Only the row it stops or starts being true for redraws. */
export const useIsCurrentSection = (key: string): boolean => useSyncExternalStore(subscribe, () => current === key);

/** Whether it is one of these. */
export const useHoldsCurrent = (rows: readonly { key: string }[]): boolean =>
  useSyncExternalStore(subscribe, () => current !== null && rows.some((x) => x.key === current));

export function jumpTo(to: Jump) {
  if (!jumper) return;
  putSearchAway();
  jumper(to);
}
/** For a click in the navigator that shows something on the page: a typed search's results would cover it. */
export function putSearchAway() {
  asked++;
  tell();
}
export const useNavAsks = (): number => useSyncExternalStore(subscribe, () => asked);

/**
 * A set of ids this device remembers: what is folded, or opened, in the
 * navigator. Its own and not folds.ts's, whose late first read would undo a
 * section opened for the note on screen before the read was back.
 */
type Kept = { ids: ReadonlySet<string>; early: Map<string, boolean> | null };
const kept = new Map<string, Kept>();
const NONE: ReadonlySet<string> = new Set();
const apply = (ids: ReadonlySet<string>, changes: Iterable<[string, boolean]>) => {
  const next = new Set(ids);
  for (const [id, on] of changes) if (on) next.add(id); else next.delete(id);
  return next;
};
// What is lost when a write fails is which folders were folded, next launch.
const save = (key: string, ids: ReadonlySet<string>) => { AsyncStorage.setItem(key, JSON.stringify([...ids])).catch(() => {}); };

function load(key: string) {
  if (kept.has(key)) return;
  const mine: Kept = { ids: NONE, early: new Map() };
  kept.set(key, mine);
  const done = (raw: string | null) => {
    const early = mine.early!;
    mine.early = null;
    let stored: string[] = [];
    try { stored = raw ? JSON.parse(raw) as string[] : []; } catch { /* Unreadable: start again. */ }
    mine.ids = apply(new Set(stored), early);
    if (early.size > 0) save(key, mine.ids);
    tell();
  };
  AsyncStorage.getItem(key).then(done, () => done(null));
}

/** One per key for the app's life: React subscribes again whenever it is handed another function. */
const keptSubscribe = new Map<string, typeof subscribe>();
function subscribeKept(key: string) {
  let to = keptSubscribe.get(key);
  if (!to) keptSubscribe.set(key, to = (f) => { load(key); return subscribe(f); });
  return to;
}

export function useKeptIds(key: string): [ReadonlySet<string>, (id: string, on: boolean) => void] {
  const ids = useSyncExternalStore(subscribeKept(key), () => kept.get(key)?.ids ?? NONE);
  return [ids, (id, on) => {
    load(key);
    const mine = kept.get(key)!;
    if (mine.ids.has(id) === on && !mine.early) return;
    mine.early?.set(id, on);
    mine.ids = apply(mine.ids, [[id, on]]);
    if (!mine.early) save(key, mine.ids);
    tell();
  }];
}
