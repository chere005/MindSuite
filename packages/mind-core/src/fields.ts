/**
 * Every field of every kind of record this build knows, sent with its changes (`knows`, spec/protocol.json). A server
 * keeps a stored field that a writer leaves out and does not name here, so an app from before a field cannot drop it by
 * rebuilding a record without it. The compiler holds the list to types.ts: a field added there has to be named here.
 *
 * Only whole fields are kept this way: something new inside one (a key of a log card, say) is still lost to an older app
 * that rebuilds the list, so new writing gets a new field of its own.
 */
import type { PayloadOf, RecType } from './types';

/** Not `share`: who may see what is exactly what the last writer said, with nothing kept from before. */
type Kind = Exclude<RecType, 'share'>;
const FIELDS: { [K in Kind]: { [F in keyof Required<PayloadOf[K]>]: 1 } } = {
  folder: { name: 1, color: 1, ord: 1, app: 1, rideAlong: 1, shopping: 1, pantry: 1 },
  section: { name: 1, folderId: 1, ord: 1 },
  reminder: { text: 1, due: 1, time: 1, done: 1, repeat: 1, folderId: 1, sectionId: 1, indent: 1, ord: 1, end: 1, endDate: 1, endFrom: 1 },
  event: { text: 1, date: 1, time: 1, end: 1, endDate: 1, repeat: 1, calendarId: 1, ord: 1 },
  note: { title: 1, body: 1, date: 1, document: 1, folderId: 1, sectionId: 1, ord: 1, recipe: 1, noteType: 1, logCards: 1, variants: 1 },
  calendar: { name: 1, color: 1, ord: 1 },
  habit: { name: 1, sectionId: 1, ord: 1, frequency: 1 },
  habitsection: { name: 1, color: 1, ord: 1 },
  tick: { habitId: 1, date: 1 },
  pref: {
    lastView: 1, hidden: 1, hiddenShared: 1, hiddenSubs: 1, sharedColors: 1, defaultSectionId: 1, defaultCalendarId: 1, folderModes: 1, view: 1,
    theme: 1, clock24: 1, searchKinds: 1, chefDates: 1, requestBusy: 1,
  },
  calsub: { url: 1, name: 1, color: 1, ord: 1, source: 1, username: 1, password: 1 },
  meetreq: { name: 1, email: 1, date: 1, time: 1, status: 1 },
  meetavail: { date: 1, off: 1, on: 1 },
};

/** The `knows` of a sync with changes and of a shared_put. */
export const KNOWS: Record<string, string[]> = Object.fromEntries(Object.entries(FIELDS).map(([type, names]) => [type, Object.keys(names)]));

/** The fields a list names, as one string to compare. */
export const knownKey = (knows: Record<string, readonly string[]>): string =>
  Object.keys(knows).sort().map((type) => `${type}:${[...knows[type]!].sort().join()}`).join(';');
