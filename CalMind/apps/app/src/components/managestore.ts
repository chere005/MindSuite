/**
 * The one manage window, asked for from anywhere: the rainbow menus and the
 * Add card open it, ManageHost (ManageWindow.tsx) draws it, high in the tree,
 * so it outlives the screen that asked. A one-slot store, like restpane.ts.
 *
 * `picks` counts the choices of a default made in it: choosing one drops the
 * Add card's one-off choice for that kind even when it is the same default
 * again, which the records cannot show.
 */
import { useSyncExternalStore } from 'react';

/** A column of the window, or the notes folder manager. */
export type ManageWhat = 'reminders' | 'calendars' | 'notes';
/** `from`: the test id of the button that has the focus again when it closes. */
export type ManageAsk = { what: ManageWhat; from: string };

let ask: ManageAsk | null = null;
const picks = { event: 0, reminder: 0, note: 0 };
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export function openManage(what: ManageWhat, from: string) { ask = { what, from }; tell(); }
export function closeManage() {
  if (!ask) return;
  ask = null;
  tell();
}
export const useManageAsk = (): ManageAsk | null => useSyncExternalStore(subscribe, () => ask);

export function defaultPicked(kind: keyof typeof picks) { picks[kind]++; tell(); }
export const useDefaultPicks = (kind: keyof typeof picks): number => useSyncExternalStore(subscribe, () => picks[kind]);
