import type { ListId, Owners } from '@planmind/core';
import { createEdits } from '../../inplace/session';

/** What is typed into the Week's and the Month's to-do lists and not saved (PeriodTodos draws it, panels/unsent.ts keeps it on the device). */
export type TodoScope = 'week' | 'month';
/** An add box's words and the id its add is made with, by `scope:date`. Unsent text survives a redraw, and a failed add retries with the same id, so a lost reply cannot add twice. */
export type AddState = { title: string; id: string; refocus: boolean };
export const adds = new Map<string, AddState>();
export type EditFields = { text: string; date: string };
/** A new to-do (`stored` false) is written over the blank line `line`; it has no record yet and its owners come from the third it was started in. */
export type EditMeta = { id: string; scope: TodoScope; owners: Owners; revision: number; listId: ListId; stored: boolean; line: number; viaAdd?: boolean };
export const edits = createEdits<EditFields, EditMeta>();
/** Whether words of a week or a month are unsent that the page may not show: an add box of another one, a put-away to-do whose save did not go through. */
export const unsent = () => edits.unsent || [...adds.values()].some(add => add.title.trim() !== '');
