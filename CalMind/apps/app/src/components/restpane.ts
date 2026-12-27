/**
 * The wide layout's right-pane resting card: a section's screen hands
 * WideShell the node for it (Calendar: the selected day; Reminders: Today;
 * Notes: Recently edited), and WideShell stacks it under quick add and above
 * the open item's editor, deciding how much room each gets (panecards.ts).
 * A one-slot store rather than context, because the producer (the screen) sits
 * inside the shell's main pane and the consumer is its sibling. The card
 * carries the section that made it, so the shell never draws one section's
 * card under another for the frame a tab switch takes.
 */
import type { ReactNode } from 'react';
import { useSyncExternalStore } from 'react';

/** The sections whose wide pane is a column of cards. */
export type CardSection = 'calendar' | 'reminders' | 'notes';
export const CARD_SECTIONS: readonly string[] = ['calendar', 'reminders', 'notes'] satisfies CardSection[];

export type RestingPane = {
  section: CardSection;
  /** The card, or null when the section has nothing to show in it. */
  card: ReactNode | null;
};

let pane: RestingPane | null = null;
const subs = new Set<() => void>();

export function setRestingPane(next: RestingPane | null) {
  if (next === pane) return;
  pane = next;
  subs.forEach((f) => f());
}

export function useRestingPane(): RestingPane | null {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => pane);
}
