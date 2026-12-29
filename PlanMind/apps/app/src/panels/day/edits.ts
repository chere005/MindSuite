import { randomUUID } from 'expo-crypto';
import type { ListId, Owners } from '@planmind/core';
import { createEdits } from '../../inplace/session';

/**
 * The Day panel's one edit in place (the owner, 2026-10-31): a to-do, a priority line or a schedule entry, one at a time. The fields
 * are the union of what the three kinds edit; a kind leaves the others at their zero.
 */
export type DayFields = { text: string; date: string; start: number; length: number };
export type DayMeta = {
  kind: 'todo' | 'priority' | 'event';
  /** The stored record's id, or the id a new one will get (made once, so a retried add is the same add). */
  id: string;
  stored: boolean;
  owners: Owners;
  /** Priorities: the lane it was opened from and the line it was asked for. */
  listId: ListId;
  line: number;
  /** A new entry made with the Add schedule entry button (the keyboard path): Escape and Enter return the keyboard to it. */
  viaButton: boolean;
  /** A new to-do opened over the add field's line (a click on the empty field): Enter hands the keyboard back to the add field, so typing goes on. */
  viaAdd?: boolean;
  /**
   * A schedule entry: the bordering entries whose edge moved with one of its edges (a shared boundary dragged), at the span they will be
   * saved with and the revision they had. Saved with the entry in one write; leaving the edit with Escape drops them.
   */
  linked?: { id: string; revision: number; start: number; length: number }[];
  /** The revision this edit expects. A priority's own moves each add one; anything else makes the save stale on purpose. */
  revision: number;
};
const base = createEdits<DayFields, DayMeta>();
/**
 * The Day's edits, observable: the DOM app drew the whole panel again after every change of the open edit; here a section that draws from
 * `edits.current` subscribes (useEdits) and is drawn again when an edit opens, closes, is put away or asks for it (`edits.changed()`).
 */
const watchers = new Set<() => void>();
const changed = () => { for (const fn of [...watchers]) { fn(); } };
const after = <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A): R => { const was = base.current; const out = fn(...args); if (base.current !== was) { changed(); } return out; };
export const edits = {
  ...base,
  get current() { return base.current; },
  get unsent() { return base.unsent; },
  open: (...args: Parameters<typeof base.open>) => { const out = base.open(...args); changed(); return out; },
  close: (...args: Parameters<typeof base.close>) => { base.close(...args); changed(); },
  page: after(base.page),
  prune: after(base.prune),
  clear: after(base.clear),
  gone: (...args: Parameters<typeof base.gone>) => { const out = base.gone(...args); changed(); return out; },
  sweep: after(base.sweep.bind(base)),
  /** Something of the open edit changed that the screen draws (its draft, its error): the subscribed sections draw again. */
  changed,
  subscribe(fn: () => void): () => void { watchers.add(fn); return () => { watchers.delete(fn); }; },
};
export const NONE = { text: '', date: '', start: 0, length: 0 } satisfies DayFields;

/** The add field (one for every day): its words and the id its add is made with, so a retry after a lost reply is the same add. */
export const dayAdd = { title: '', id: randomUUID(), refocus: false, error: '' };
/** Whether it holds words that were not sent (it may not be on the page). */
export const unsentAdd = () => dayAdd.title.trim() !== '';
