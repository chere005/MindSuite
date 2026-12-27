/**
 * The note open on the Notes screen, for the parts of the wide layout that sit
 * beside that screen and cannot see its state (the pane's Recently edited
 * card, the sidebar). The screen publishes the id and how to open another
 * while it is mounted. `openNote` is its own open, the one a row of the list
 * uses: nav.openNote is for a note made or found elsewhere, puts the body
 * straight into editing and makes Back leave the tab.
 *
 * `asked` counts the asks: the shell drops a typed search on one, or its
 * results would cover the note.
 */
import { useSyncExternalStore } from 'react';

let openId: string | null = null;
let opener: ((id: string) => void) | null = null;
let asked = 0;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** The Notes screen's half: null, null when it leaves. */
export function publishOpenNote(id: string | null, open: ((id: string) => void) | null) {
  opener = open;
  if (id === openId) return;
  openId = id;
  tell();
}

/** Open a note on the Notes screen, if it is up. */
export function openNote(id: string) {
  if (!opener) return;
  asked++;
  opener(id);
  tell();
}

export const useOpenNoteId = (): string | null => useSyncExternalStore(subscribe, () => openId);
export const useNoteAsks = (): number => useSyncExternalStore(subscribe, () => asked);
