/**
 * The wide layout's right-pane resting cards: a section's screen hands
 * WideShell the nodes for its two resting cards (Calendar: the selected day and
 * Coming up; Reminders: Today and Coming up), and WideShell stacks them under
 * quick add and the open item's editor, deciding how much room each gets
 * (panecards.ts). A one-slot store rather than context, because the producer
 * (the screen) sits inside the shell's main pane and the consumer is its
 * sibling. The cards carry the section that made them, so the shell never
 * draws one section's cards under another for the frame a tab switch takes.
 */
import type { ReactNode } from 'react';
import { useSyncExternalStore } from 'react';

/** The sections whose wide pane is a column of cards. */
export type CardSection = 'calendar' | 'reminders';
export const CARD_SECTIONS: readonly string[] = ['calendar', 'reminders'] satisfies CardSection[];

export type PaneCards = {
  section: CardSection;
  /** The first card (the day, or Today); null when the section has none to show. */
  day: ReactNode | null;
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
