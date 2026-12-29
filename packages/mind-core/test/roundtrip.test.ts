/**
 * Every kind of record, with every field filled in, through every path that saves, sends, exports or converts it, and
 * out the same. A kind, a field or a conversion added without its line here fails: the compiler says so for the first
 * two (`FULL` names them all), the last test for the kinds and conversions when nothing is compiled.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { exportStore, exportText } from '../src/backup';
import { conflictCopy, mergeRecords, sameRecord } from '../src/conflict';
import { setNoteType } from '../src/dailylog';
import { parseSnapshot, salvageSnapshot } from '../src/localmerge';
import * as manage from '../src/manage';
import { splitNote } from '../src/notesplit';
import { noteFromRecipe, recipeFromNote } from '../src/recipe';
import { SyncEngine, type Transport } from '../src/sync';
import type { AnyRec, PayloadOf, RecType } from '../src/types';
import { undeleted } from '../src/undo';

/** What people really type: quotes, braces, money, marks, emoji, a null byte, odd spaces and line ends. */
const TEXT = 'He said "{[\\n]}" — $5 & €3, 50% <b>#tag</b> @me 👩‍🍳 é\u0301\u0000\u2028 | a\\b\ttab\r\n\n  two  spaces ';
const repeat = { n: 2, unit: 'week', until: '2027-06-01' } as const;
const part = { bytes: 5, parts: ['a'.repeat(64)] };

const FULL: { [K in RecType]: Required<PayloadOf[K]> } = {
  folder: { name: TEXT, color: '#fff', ord: 'V', app: 'notes', rideAlong: true, shopping: true, pantry: true },
  section: { name: TEXT, folderId: 'folder1', ord: 'V' },
  reminder: { text: TEXT, due: '2027-01-02', time: '08:30', done: true, repeat, folderId: 'folder1', sectionId: 'section1', indent: 1, ord: 'V' },
  event: { text: TEXT, date: '2027-01-02', time: '08:30', end: '09:30', endDate: '2027-01-03', repeat, calendarId: 'calendar1', ord: 'V' },
  note: {
    title: TEXT, body: `${TEXT}\n**Ingredients**\n- ${TEXT}`, date: '2027-01-02', folderId: 'folder1', sectionId: 'section1', ord: 'V', recipe: true, noteType: 'recipe',
    document: { version: 1, text: part, attachments: [{ id: 'x', name: TEXT, mime: 'image/jpeg', ...part }] } as unknown as NonNullable<PayloadOf['note']['document']>,
    logCards: [{ id: 'c', date: '2027-01-02', food: TEXT, exercise: TEXT, mood: TEXT, graffirmations: TEXT }],
    variants: [{ id: 'v', name: TEXT, sections: [TEXT] }],
  },
  calendar: { name: TEXT, color: '#fff', ord: 'V' },
  habit: { name: TEXT, sectionId: 'habitsection1', ord: 'V', frequency: 'weekdays' },
  habitsection: { name: TEXT, color: '#fff', ord: 'V' },
  tick: { habitId: 'habit1', date: '2027-01-02' },
  pref: {
    lastView: 'x', hidden: ['a'], hiddenShared: ['b'], hiddenSubs: ['c'], sharedColors: { '@p:x': '#fff' }, defaultSectionId: 's', defaultCalendarId: 'c',
    folderModes: { f: 'none' }, view: 'month', theme: 'dawn', clock24: true, searchKinds: ['note'], chefDates: { n: '2027-01-02' },
  },
  share: { partners: ['p'], calendars: ['c'], folders: ['f'], notefolders: ['n'], labels: { p: TEXT }, sel: { p: { calendars: ['c'], folders: [], notefolders: ['n'] } } },
  calsub: { url: 'https://example.com/a.ics', name: TEXT, color: '#fff', ord: 'V', source: 'caldav', username: 'u', password: 'not a real one' },
  meetreq: { name: TEXT, email: 'a@example.com', date: '2027-01-02', time: '08:30', status: 'proposed' },
  meetavail: { date: '2027-01-02', off: ['09:00'], on: ['10:00'] },
};
const TYPES = Object.keys(FULL) as RecType[];
const store = () => TYPES.map((type) => ({ id: `${type}1`, type, updated: 100, payload: structuredClone(FULL[type]) }) as unknown as AnyRec);

const filled = () => {
  const e = new SyncEngine();
  for (const r of store()) e.put(r, 1000);
  return e;
};
const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
function server(): Transport {
  const rows: AnyRec[] = [];
  return async (req) => {
    rows.push(...wire(req.changes));
    return { cursor: rows.length, changes: wire(rows.slice(req.cursor)) };
  };
}

/** Each path takes the store in and gives it back. */
const PATHS: Record<string, (recs: AnyRec[]) => AnyRec[] | Promise<AnyRec[]>> = {
  'saved on the device and opened again': (recs) => {
    const parsed = parseSnapshot(JSON.stringify({ cursor: 0, recs, dirty: [] }));
    return parsed.kind === 'ok' ? SyncEngine.fromSnapshot(parsed.snap).all() : [];
  },
  'read out of a damaged save': () => salvageSnapshot(JSON.stringify(filled().toSnapshot()).slice(0, -1)).recs,
  'sent, and pulled by another device': async () => {
    const sv = server(), a = filled(), b = new SyncEngine();
    await a.sync(sv);
    await b.sync(sv);
    return b.all();
  },
  'folded in from another tab': () => {
    const b = new SyncEngine();
    b.mergeSnapshot(wire(filled().toSnapshot()));
    return b.all();
  },
  'exported': (recs) => (JSON.parse(exportText(exportStore(recs, 'me', 0))) as { records: AnyRec[] }).records,
  'deleted, and brought back': () => {
    const e = filled();
    for (const type of TYPES) e.del(`${type}1`);
    return e.toSnapshot().recs.map((r) => undeleted(r));
  },
  'merged with another device that changed nothing': (recs) => recs.map((r) => mergeRecords(r, r, { ...wire(r), updated: 5 }).rec),
};

describe('every kind of record comes out as it went in', () => {
  for (const [name, path] of Object.entries(PATHS)) {
    it(name, async () => {
      const out = new Map((await path(store())).map((r) => [r.id, r]));
      for (const r of store()) expect(out.get(r.id)?.payload, r.type).toEqual(r.payload);
    });
  }

  it('the other version of a clash holds everything written in it', () => {
    for (const r of store()) {
      const copy = conflictCopy(r);
      const { title: _t, ord: _o, ...rest } = copy.payload as unknown as Record<string, unknown>;
      expect(r.payload, r.type).toMatchObject(rest);
      expect(JSON.stringify(copy.payload)).toContain(r.type === 'note' ? JSON.stringify(TEXT.trim()).slice(1, -1) : '');
    }
  });
});

describe('a conversion keeps what was written', () => {
  const made = (res: ReturnType<typeof manage.convertToNote>) => 'error' in res ? res.error : JSON.stringify(res.put.filter((r) => !r.deleted));
  const says = JSON.stringify(TEXT.trim()).slice(1, -1);
  const DONE: Record<string, () => string> = {
    convertToNote: () => made(manage.convertToNote(store(), 'reminder1', 'section1', 'new')) + made(manage.convertToNote(store(), 'event1', 'section1', 'new')),
    convertReminderToEvent: () => made(manage.convertReminderToEvent(store(), 'reminder1', 'calendar1', '2027-01-01', 'new')),
    convertEventToReminder: () => made(manage.convertEventToReminder(store(), 'event1', 'section1', 'new')),
  };
  for (const [name, run] of Object.entries(DONE)) it(name, () => expect(run()).toContain(says));

  it('has a line here for every conversion there is', () => {
    expect(Object.keys(manage).filter((k) => /^convert/.test(k)).sort()).toEqual(Object.keys(DONE).sort());
  });

  it('a note made a daily log, a recipe, and a plain note again', () => {
    for (const type of ['daily-log', 'recipe', 'note'] as const) {
      expect(setNoteType({ ...FULL.note }, type, 'c2', '2027-01-02')).toMatchObject({ title: TEXT, body: FULL.note.body, logCards: FULL.note.logCards });
    }
  });

  it('a long note split in parts', () => {
    const body = Array.from({ length: 4000 }, (_, i) => `line ${i} — "é" $${i}`).join('\n');
    const { title: _t, recipe: _r, noteType: _n, logCards: _l, variants: _v, document: _d, ...rest } = FULL.note;
    const got = splitNote({ id: 'n', type: 'note', updated: 1, payload: { ...rest, title: 'T', body } }, [])!;
    const lines = [got.keep, ...got.added].flatMap((r) => r.payload.body.split('\n'));
    for (const l of body.split('\n')) expect(lines.includes(l), l).toBe(true);
  });

  it('a note read by the Recipe page and written back', () => {
    const body = noteFromRecipe({ before: 'Over $5 #1 😀', ingredients: ['2 cups @ $3'], steps: ['Mix | fold.'], after: '  * as typed\n\n\n| a | b |' });
    expect(noteFromRecipe(recipeFromNote(body))).toBe(body);
  });
});

it('names every kind there is', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/types.ts', import.meta.url)), 'utf8');
  const kinds = [.../export type RecType =([^;]*);/.exec(src)![1]!.matchAll(/'(\w+)'/g)].map((m) => m[1]!);
  expect(kinds.length).toBeGreaterThan(10);
  expect(TYPES.slice().sort()).toEqual(kinds.sort());
  expect(sameRecord(store()[0]!, store()[0]!)).toBe(true);
});
