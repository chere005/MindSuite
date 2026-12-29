import { randomUUID } from 'expo-crypto';
import type { ColorKey, RhythmGroupKey } from '@planmind/core';

/**
 * What is typed into the list manager and the chore editor and not saved yet. It outlives the panel (closed over a name, or over a save that failed, it
 * is there when the panel opens again) and the app (panels/unsent.ts keeps it on the device).
 */
/** `was`: the name it had when its row was opened. `saving`: a write of it is in flight, and what is typed meanwhile stays open after it. */
export type ChoreEdit = { id: string; name: string; was: string; error: string; revision: number; stale: boolean; refused: boolean; saving?: boolean };
/** `wasColor`: as `was`, of its color. */
export type ListEdit = ChoreEdit & { color: ColorKey; wasColor?: ColorKey };
/** Nothing to save: it reads as the record does now, or it changed elsewhere and nothing was changed here since its row was opened. */
export const nothingTyped = (e: ChoreEdit & { color?: ColorKey; wasColor?: ColorKey }, now: { name: string; color?: ColorKey; revision: number }) => {
  const name = e.name.trim();
  return (name === now.name && e.color === now.color) || (now.revision !== e.revision && name === e.was && e.color === e.wasColor);
};
export type ListAdd = { name: string; color: ColorKey | null; id: string; idName: string };
export type ChoreAdd = { title: string; id: string; idTitle: string };
export const newListAdd = (color: ColorKey | null = null): ListAdd => ({ name: '', color, id: randomUUID(), idName: '' });
export const pickerWords = { listAdd: newListAdd(), listEdit: null as ListEdit | null, choreAdds: new Map<RhythmGroupKey, ChoreAdd>(), choreEdit: null as ChoreEdit | null };
export function clearPickerWords() { pickerWords.listAdd = newListAdd(); pickerWords.listEdit = null; pickerWords.choreAdds.clear(); pickerWords.choreEdit = null; }
