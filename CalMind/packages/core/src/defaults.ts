/**
 * Where a new item goes when nobody says: the stored default while it still
 * names one of my own, else my first calendar, or the first section of my
 * first folder that has one. Nothing is stored on a new account, and deleting
 * a calendar or a section leaves its id behind, so what a window shows as the
 * default is this and never the stored id.
 */
import { folderApp, type AnyRec, type Rec } from './types';
import { byRecOrd } from './order';
import { prefsOf } from './manage';

export type DefaultKind = 'event' | 'reminder' | 'note';

/** What the person chose, stale or not; undefined while nothing was. */
export function storedDefault(recs: readonly AnyRec[], kind: DefaultKind): string | undefined {
  return kind === 'event' ? prefsOf(recs as AnyRec[], 'calendar').defaultCalendarId
    : prefsOf(recs as AnyRec[], kind === 'note' ? 'notes' : 'reminders').defaultSectionId;
}

const live = <K extends 'folder' | 'section' | 'calendar'>(recs: readonly AnyRec[], type: K) =>
  (recs.filter((r) => r.type === type && !r.deleted) as (Rec<K> & { payload: { ord: string } })[]).sort(byRecOrd);

/** A calendar's id for an event, a section's otherwise. Null only when there is none. */
export function defaultFor(recs: readonly AnyRec[], kind: DefaultKind): string | null {
  let mine: string[];
  if (kind === 'event') {
    mine = live(recs, 'calendar').map((r) => r.id);
  } else {
    const app = kind === 'note' ? 'notes' : 'reminders';
    const sections = live(recs, 'section');
    mine = live(recs, 'folder').filter((f) => folderApp(f.payload) === app)
      .flatMap((f) => sections.filter((x) => x.payload.folderId === f.id).map((x) => x.id));
  }
  const stored = storedDefault(recs, kind);
  return stored !== undefined && mine.includes(stored) ? stored : mine[0] ?? null;
}
