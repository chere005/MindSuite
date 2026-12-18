/**
 * Seeded random accounts for the widget's own feed: my store plus a partner's,
 * shaped like what the server's widget_pull hands the widget. One generator,
 * read by the core tests here, by CalMind/tools/check-widget-core.sh (the
 * bundled core under JavaScriptCore against node), check-widget-feed.sh (the
 * stale-feed property) and the widget_pull gate (CalMind/tools/widget-pull-gate.mjs).
 *
 * It reaches what the carry-over vectors do not: repeats of every unit with
 * and without `until`, an n of 0 and a unit nothing knows, multi-day and
 * repeating events, timed events with and without an end, every folder mode,
 * the ride-along flag, deleted and done rows, a partner's calendars with my
 * recolour overrides, a partner label and the 24-hour clock.
 */
import type { AnyRec } from '../src/types';
import { addDays } from '../src/day';

export type WidgetStore = {
  today: string;
  recs: AnyRec[];
  shared: { partner: string; recs: AnyRec[] } | null;
};

const TODAYS = [
  '2026-03-08', '2026-03-09', '2026-11-01', '2026-11-02',
  '2028-02-29', '2027-02-28', '2026-12-31', '2027-01-01', '2026-01-31', '2026-12-18',
];

export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function widgetStore(seed: number): WidgetStore {
  const r = rng(seed * 7919 + 17);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const today = pick(TODAYS);
  const recs: AnyRec[] = [];
  const repeat = (from: string) => {
    if (r() < 0.55) return null;
    const unit = r() < 0.04 ? 'fortnight' : pick(['day', 'week', 'month', 'year'] as const);
    const n = r() < 0.04 ? 0 : pick([1, 1, 2, 3]);
    return { n, unit, ...(r() < 0.3 ? { until: addDays(from, Math.floor(r() * 60) - 5) } : {}) } as never;
  };
  const folders: string[] = [];
  const nf = 1 + Math.floor(r() * 4);
  const modes: Record<string, string> = {};
  for (let i = 0; i < nf; i++) {
    const id = `f${i}`;
    folders.push(id);
    recs.push({
      id, type: 'folder', updated: 1, ...(r() < 0.08 ? { deleted: true } : {}),
      payload: {
        name: `Folder ${i}`, color: `#${(0x100000 + Math.floor(r() * 0xefffff)).toString(16)}`, ord: `a${i}`,
        ...(r() < 0.12 ? { app: 'notes' } : r() < 0.2 ? {} : { app: 'reminders' }),
        ...(r() < 0.4 ? { rideAlong: true } : {}),
      },
    } as AnyRec);
    recs.push({ id: `s${i}`, type: 'section', updated: 1, payload: { name: `Section ${i}`, folderId: id, ord: 'a' } } as AnyRec);
    if (r() < 0.4) modes[id] = pick(['all', 'dated', 'none']);
  }
  const cals = ['c0', ...(r() < 0.5 ? ['c1'] : [])];
  cals.forEach((id, i) => recs.push({ id, type: 'calendar', updated: 1, payload: { name: `Cal ${i}`, color: i ? '#ff8800' : '#0379f6', ord: `a${i}` } } as AnyRec));
  const nr = Math.floor(r() * 16);
  for (let i = 0; i < nr; i++) {
    const shape = r();
    const due = shape < 0.2 ? null : shape < 0.3 ? addDays(today, -Math.floor(r() * 900)) : addDays(today, Math.floor(r() * 40) - 20);
    recs.push({
      id: `r${i}`, type: 'reminder', updated: 1, ...(r() < 0.06 ? { deleted: true } : {}),
      payload: {
        text: `reminder ${i}`, due, time: r() < 0.4 ? pick(['00:00', '07:30', '12:00', '23:59']) : null,
        done: r() < 0.2, repeat: due ? repeat(due) : null,
        folderId: r() < 0.06 ? 'gone' : pick(folders), sectionId: 's0', indent: r() < 0.15 ? 1 : 0, ord: `o${String(i).padStart(2, '0')}`,
      },
    } as AnyRec);
  }
  const event = (id: string, calendarId: string, i: number): AnyRec => {
    const date = addDays(today, Math.floor(r() * 30) - 12);
    const time = r() < 0.6 ? pick(['00:00', '08:00', '09:30', '13:00', '22:30', '23:30']) : null;
    return {
      id, type: 'event', updated: 1, ...(r() < 0.05 ? { deleted: true } : {}),
      payload: {
        text: `event ${id}`, date, time, repeat: repeat(date), calendarId, ord: `e${String(i).padStart(2, '0')}`,
        ...(time && r() < 0.4 ? { end: pick(['01:00', '10:00', '14:30', '23:00']) } : {}),
        ...(r() < 0.15 ? { endDate: addDays(date, Math.floor(r() * 4)) } : {}),
      },
    } as AnyRec;
  };
  const ne = Math.floor(r() * 12);
  for (let i = 0; i < ne; i++) recs.push(event(`e${i}`, r() < 0.06 ? 'nocal' : pick(cals), i));
  const partner = r() < 0.6 ? 'sam' : null;
  const prefsCal: Record<string, unknown> = {};
  if (Object.keys(modes).length) prefsCal.folderModes = modes;
  if (partner && r() < 0.5) prefsCal.sharedColors = { [`@${partner}:p0`]: '#00aa55' };
  if (Object.keys(prefsCal).length) recs.push({ id: 'prefs_calendar', type: 'pref', updated: 1, payload: prefsCal } as AnyRec);
  if (r() < 0.4) recs.push({ id: 'prefs_suite', type: 'pref', updated: 1, payload: { clock24: true } } as AnyRec);
  if (partner) {
    recs.push({
      id: 'share', type: 'share', updated: 1,
      payload: { partners: [partner], calendars: [], folders: [], notefolders: [], ...(r() < 0.5 ? { labels: { [partner]: 'Sammy' } } : {}) },
    } as AnyRec);
  }
  let shared: WidgetStore['shared'] = null;
  if (partner) {
    const theirs: AnyRec[] = [{ id: 'p0', type: 'calendar', updated: 1, payload: { name: 'Theirs', color: '#ff00aa', ord: 'a' } } as AnyRec];
    const np = Math.floor(r() * 6);
    for (let i = 0; i < np; i++) theirs.push(event(`pe${i}`, 'p0', i));
    // Their shared list too: the feed must leave it alone (widgetDays: a partner's REMINDERS stay off the widget).
    if (r() < 0.5) {
      theirs.push({ id: 'pf', type: 'folder', updated: 1, payload: { name: 'Their list', color: '#999999', ord: 'a', app: 'reminders' } } as AnyRec);
      theirs.push({ id: 'pr', type: 'reminder', updated: 1, payload: { text: 'theirs', due: today, time: null, done: false, repeat: null, folderId: 'pf', sectionId: 'ps', indent: 0, ord: 'a' } } as AnyRec);
    }
    shared = { partner, recs: theirs };
  }
  return { today, recs, shared };
}

/**
 * The phone's unsent edits over a fuzzed store, for the widget's overlay (watch.ts withOwed): `server` is what
 * widget_pull sends before the edits reach it (no tombstones, no done reminders), `owed` the phone's dirty records,
 * `after` the store the app itself draws once its sync engine has met the server (newer stamp wins). Edits: ticks and
 * un-ticks, moved due dates and event dates, deletes, new reminders and events, and owed copies another device has
 * since outdated on the server.
 */
export function owedEdits(s: WidgetStore, seed: number): { server: AnyRec[]; owed: AnyRec[]; after: AnyRec[] } {
  const r = rng(seed * 104729 + 3);
  const server: AnyRec[] = [];
  const owed: AnyRec[] = [];
  const after: AnyRec[] = [];
  const sent = (rec: AnyRec) => !rec.deleted && !(rec.type === 'reminder' && (rec.payload as { done?: unknown }).done === true);
  for (const rec of s.recs) {
    const editable = rec.type === 'reminder' || rec.type === 'event';
    const roll = r();
    if (!editable || roll >= 0.45) {
      if (sent(rec)) server.push(rec);
      after.push(rec);
      continue;
    }
    const p = { ...(rec.payload as Record<string, unknown>) };
    let mine: AnyRec;
    if (roll < 0.1) {
      mine = { ...rec, updated: rec.updated + 10, deleted: true } as AnyRec;
    } else if (rec.type === 'reminder') {
      if (roll < 0.25) p.done = !p.done;
      else p.due = r() < 0.2 ? null : addDays(s.today, Math.floor(r() * 10) - 5);
      mine = { ...rec, updated: rec.updated + 10, payload: p } as AnyRec;
    } else {
      p.date = addDays(s.today, Math.floor(r() * 6) - 2);
      mine = { ...rec, updated: rec.updated + 10, payload: p } as AnyRec;
    }
    if (roll >= 0.38 && sent(rec)) {
      // Another device wrote it after my unsent edit: the server's copy is newer, and the engine keeps it.
      const theirs = { ...rec, updated: rec.updated + 20, payload: { ...(rec.payload as object), text: 'written elsewhere' } } as AnyRec;
      server.push(theirs);
      owed.push(mine);
      after.push(theirs);
      continue;
    }
    if (sent(rec)) server.push(rec);
    owed.push(mine);
    after.push(mine);
  }
  const folder = s.recs.find((x) => x.type === 'folder' && !x.deleted)?.id ?? 'gone';
  const fresh = Math.floor(r() * 3);
  for (let i = 0; i < fresh; i++) {
    const rec = (r() < 0.5
      ? { id: `new${i}`, type: 'reminder', updated: 50, payload: { text: `new ${i}`, due: r() < 0.3 ? null : addDays(s.today, Math.floor(r() * 4) - 1), time: null, done: false, repeat: null, folderId: folder, sectionId: 's0', indent: 0, ord: `n${i}` } }
      : { id: `new${i}`, type: 'event', updated: 50, payload: { text: `new ${i}`, date: addDays(s.today, Math.floor(r() * 4) - 1), time: '10:00', repeat: null, calendarId: 'c0', ord: `n${i}` } }) as AnyRec;
    owed.push(rec);
    after.push(rec);
  }
  return { server, owed, after };
}
