/**
 * spec/carryover.json, loaded and turned into records. Pure and type-only on
 * the core side, so the deploy gate can replay the same vectors against a
 * pinned CalMind tree (CalMind/tools/carryover-gate.sh --core-of DIR).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AnyRec, FolderMode, Repeat } from '../src/types';

export type FolderTuple = [id: string, rideAlong: boolean, app?: 'reminders' | 'notes' | null, deleted?: boolean];
export type ReminderTuple = [
  id: string, due: string | null, time: string | null, done: boolean, folderId: string, ord: string,
  repeat?: Repeat | null, deleted?: boolean,
];
export type EventTuple = [id: string, date: string, time: string | null, endDate?: string | null];
/** [id, overdue, late, rider] */
export type Row = [id: string, overdue: boolean, late: boolean, rider: boolean];

export type CarryCase = {
  name: string;
  today: string;
  folders: FolderTuple[];
  modes?: Record<string, FolderMode>;
  reminders: ReminderTuple[];
  events?: EventTuple[];
  dates: string[];
  expect: Record<string, Row[]>;
  expectEvents?: Record<string, string[]>;
};

export type MarksCase = Omit<CarryCase, 'expect' | 'expectEvents'> & {
  cells: Record<string, [kind: string, color: string, state?: string][]>;
  legend: { showDone: boolean; dates: string[]; expect: string[] }[];
};

export type CarrySpec = { _doc: string; cases: CarryCase[]; marks: MarksCase[] };

export function carrySpec(): CarrySpec {
  return JSON.parse(readFileSync(fileURLToPath(new URL('../spec/carryover.json', import.meta.url)), 'utf8'));
}

/** The case as stored records: folders coloured 'c-<id>', modes in prefs_calendar. */
export function caseRecs(c: Pick<CarryCase, 'folders' | 'modes' | 'reminders' | 'events'>): AnyRec[] {
  const recs: AnyRec[] = [];
  for (const [id, rideAlong, app, deleted] of c.folders) {
    recs.push({
      id, type: 'folder', updated: 1, ...(deleted ? { deleted: true } : {}),
      payload: { name: id, color: `c-${id}`, ord: 'm', ...(app ? { app } : { app: 'reminders' }), ...(rideAlong ? { rideAlong: true } : {}) },
    } as AnyRec);
  }
  for (const [id, due, time, done, folderId, ord, repeat, deleted] of c.reminders) {
    recs.push({
      id, type: 'reminder', updated: 1, ...(deleted ? { deleted: true } : {}),
      payload: { text: id, due, time, done, repeat: repeat ?? null, folderId, sectionId: `s-${folderId}`, indent: 0, ord },
    } as AnyRec);
  }
  for (const [id, date, time, endDate] of c.events ?? []) {
    recs.push({
      id, type: 'event', updated: 1,
      payload: { text: id, date, time, repeat: null, calendarId: 'cal', ord: 'm', ...(endDate ? { endDate } : {}) },
    } as AnyRec);
  }
  if (c.modes) recs.push({ id: 'prefs_calendar', type: 'pref', updated: 1, payload: { folderModes: c.modes } } as AnyRec);
  return recs;
}

/** Deep-freeze, so a replay also proves the rule never writes to its input. */
export function frozen<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) frozen((v as Record<string, unknown>)[k]);
  }
  return v;
}

export const reminderDone = (c: CarryCase, id: string): boolean => c.reminders.find((r) => r[0] === id)?.[3] ?? false;
export const reminderTime = (c: CarryCase, id: string): string => c.reminders.find((r) => r[0] === id)?.[2] ?? '';
