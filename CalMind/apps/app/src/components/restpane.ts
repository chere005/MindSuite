/**
 * The wide Calendar's right-pane cards: the screen hands WideShell the nodes
 * for the selected day and for what is coming up, and WideShell stacks them
 * under quick add and the open item's editor, deciding how much room each
 * gets (panecards.ts). A one-slot store rather than context, because the
 * producer (the Calendar screen) sits inside the shell's main pane and the
 * consumer is its sibling.
 */
import type { ReactNode } from 'react';
import { useSyncExternalStore } from 'react';

export type PaneCards = {
  day: ReactNode;
  /** Null when nothing is coming up. */
  upcoming: ReactNode | null;
};

let cards: PaneCards | null = null;
const subs = new Set<() => void>();

export function setRestingPane(next: PaneCards | null) {
  if (next === cards) return;
  cards = next;
  subs.forEach((f) => f());
}

export function useRestingPane(): PaneCards | null {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => cards);
}
