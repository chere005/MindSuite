/**
 * Every kind of record, with every field filled in, through every path that saves, sends, exports or converts it, and
 * out the same. A kind, a field or a conversion added without its line here fails: the compiler says so for the first
 * two (`FULL` names them all), the last test for the kinds and conversions when nothing is compiled.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { exportStore, exportText } from '../src/backup';
import { conflictCopy, mergeRecords, sameRecord, sharedEdit } from '../src/conflict';
import { setNoteType } from '../src/dailylog';
import { parseSnapshot, salvageSnapshot } from '../src/localmerge';
import { noteMarkdown } from '../src/markdown';
import * as manage from '../src/manage';
import { splitNote } from '../src/notesplit';
import { KNOWS } from '../src/fields';
import { noteFromRecipe, recipeFromNote } from '../src/recipe';
import { SyncEngine, type Transport } from '../src/sync';
import type { AnyRec, PayloadOf, RecType } from '../src/types';
import { undeleted } from '../src/undo';

/** What people really type: quotes, braces, money, marks, emoji, a null byte, odd spaces and line ends. */
const TEXT = 'He said "{[\\n]}" — $5 & €3, 50% <b>#tag</b> @me 👩‍🍳 é\u0301\u0000\u2028 | a\\b\ttab\r\n\n  two  spaces ';
const repeat = { n: 2, unit: 'week', until: '2027-06-01' } as const;
const part = { bytes: 5, parts: ['a'.repeat(64)] };

/** A note's texts each begin with their own word: one left out of a copy is not found in another. */
const FULL: { [K in RecType]: Required<PayloadOf[K]> } = {
  folder: { name: TEXT, color: '#fff', ord: 'V', app: 'notes', rideAlong: true, shopping: true, pantry: true },
  section: { name: TEXT, folderId: 'folder1', ord: 'V' },
  reminder: { text: TEXT, due: '2027-01-02', time: '08:30', done: true, repeat, folderId: 'folder1', sectionId: 'section1', indent: 1, ord: 'V',
    end: '09:30', endDate: '2027-01-03', endFrom: { date: '2027-01-02', time: '08:30' } },
  event: { text: TEXT, date: '2027-01-02', time: '08:30', end: '09:30', endDate: '2027-01-03', repeat, calendarId: 'calendar1', ord: 'V' },
  note: {
    title: `title ${TEXT}`, body: `body ${TEXT}\n**Ingredients**\n- ${TEXT}`, date: '2027-01-02', folderId: 'folder1', sectionId: 'section1', ord: 'V', recipe: true, noteType: 'recipe',
    document: { version: 1, text: part, attachments: [{ id: 'x', name: TEXT, mime: 'image/jpeg', ...part }] } as unknown as NonNullable<PayloadOf['note']['document']>,
    logCards: [{ id: 'c', date: '2027-01-02', food: `food ${TEXT}`, exercise: `exercise ${TEXT}`, mood: `mood ${TEXT}`, graffirmations: `graffirmations ${TEXT}` }],
    variants: [{ id: 'v', name: `variant ${TEXT}`, sections: [`section ${TEXT}`] }],
  },
  calendar: { name: TEXT, color: '#fff', ord: 'V' },
  habit: { name: TEXT, sectionId: 'habitsection1', ord: 'V', frequency: 'weekdays' },
  habitsection: { name: TEXT, color: '#fff', ord: 'V' },
  tick: { habitId: 'habit1', date: '2027-01-02' },
  pref: {
    lastView: 'x', hidden: ['a'], hiddenShared: ['b'], hiddenSubs: ['c'], sharedColors: { '@p:x': '#fff' }, defaultSectionId: 's', defaultCalendarId: 'c',
    folderModes: { f: 'none' }, view: 'month', theme: 'dawn', clock24: true, searchKinds: ['note'], chefDates: { n: '2027-01-02' }, requestBusy: { mine: ['c'], shared: [], subs: ['s'] },
  },
  share: { partners: ['p'], calendars: ['c'], folders: ['f'], notefolders: ['n'], labels: { p: TEXT }, sel: { p: { calendars: ['c'], folders: [], notefolders: ['n'] } } },
  calsub: { url: 'https://example.com/a.ics', name: TEXT, color: '#fff', ord: 'V', source: 'caldav', username: 'u', password: 'not a real one' },
  meetreq: { name: TEXT, email: 'a@example.com', date: '2027-01-02', time: '08:30', status: 'proposed' },
  meetavail: { date: '2027-01-02', off: ['09:00'], on: ['10:00'] },
};
const TYPES = Object.keys(FULL) as RecType[];
/** `later` is a field a newer build made, which this one has never heard of: it has to come through like the rest. */
let later: Record<string, unknown> = {};
const store = () => TYPES.map((type) => ({ id: `${type}1`, type, updated: 100, payload: { ...structuredClone(FULL[type]), ...later } }) as unknown as AnyRec);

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

/** Where a thing sits and how it looks, not what is written in it. */
const PLACE = ['folderId', 'sectionId', 'calendarId', 'ord', 'color', 'indent', 'done', 'app'];
const half = (r: AnyRec, place: boolean) => ({ ...r, payload: Object.fromEntries(Object.entries(r.payload).filter(([k]) => PLACE.includes(k) === place)) }) as unknown as AnyRec;
/** A partner's store as shared_put answers it: a write over a version its writer had not seen comes back with that version. */
function sentToPartner(mine: AnyRec, seen: AnyRec, there: AnyRec): AnyRec[] {
  const rows = new Map([[there.id, there]]);
  const queue = [{ rec: mine, seen: seen as AnyRec | undefined }];
  for (let sends = 0; queue.length > 0; sends++) {
    if (sends > 5) throw new Error('never settles');
    const { rec, seen: from } = queue.shift()!;
    const cur = rows.get(rec.id);
    if (cur && cur.updated > (from?.updated ?? 0) && !sameRecord(cur, rec)) queue.unshift(...sharedEdit(rec, from, cur).map((r) => ({ rec: r, seen: r.id === cur.id ? cur : undefined })));
    else rows.set(rec.id, { ...wire(rec), updated: Math.max(rec.updated, (cur?.updated ?? 0) + 1) } as AnyRec);
  }
  return [...rows.values()];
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
  "sent into a partner's list": (recs) => recs.flatMap((r) => sentToPartner(r, half(r, true), half(r, true))),
  "sent into a partner's list where they had just written the rest of it": (recs) => recs.flatMap((r) => {
    const seen = { ...r, payload: {} } as unknown as AnyRec;
    return sentToPartner({ ...half(r, true), updated: 101 } as AnyRec, seen, { ...half(r, false), updated: 200 } as AnyRec);
  }),
  'merged with another device that changed nothing': (recs) => recs.map((r) => mergeRecords(r, r, { ...wire(r), updated: 5 }).rec),
};

describe('every kind of record comes out as it went in', () => {
  for (const [name, path] of Object.entries(PATHS)) {
    it(name, async () => {
      const out = new Map((await path(store())).map((r) => [r.id, r]));
      for (const r of store()) expect(out.get(r.id)?.payload, r.type).toEqual(r.payload);
    });
    it(`${name}, with a field from a newer build`, async () => {
      later = { later: { said: TEXT } };
      try {
        const out = new Map((await path(store())).map((r) => [r.id, r]));
        for (const r of store()) expect(out.get(r.id)?.payload, r.type).toEqual(r.payload);
      } finally {
        later = {};
      }
    });
  }

  it('a build says it knows every field there is, and nothing about sharing', () => {
    const { share: _s, ...kinds } = FULL;
    expect(Object.keys(KNOWS).sort()).toEqual(Object.keys(kinds).sort());
    for (const [type, payload] of Object.entries(kinds)) expect([...KNOWS[type]!].sort(), type).toEqual(Object.keys(payload).sort());
  });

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

  /**
   * Every field of what is converted, and where it is afterwards: `same` on the new item, `words` in the note's text, `said` (the item window names it
   * before saving), or `place` (which list it sits in, chosen in that window). A field added to either kind does not compile until it has a line.
   */
  const to = (res: ReturnType<typeof manage.convertToNote>) => {
    if ('error' in res) throw new Error(res.error);
    return res.put.find((r) => r.id === 'new')!.payload as unknown as Record<string, unknown>;
  };
  type Kept = 'same' | 'words' | 'said' | 'place';
  const EVENT: { [K in keyof Required<PayloadOf['event']>]: { reminder: Kept; note: Kept } } = {
    text: { reminder: 'same', note: 'same' }, date: { reminder: 'same', note: 'same' }, time: { reminder: 'same', note: 'words' },
    end: { reminder: 'same', note: 'words' }, endDate: { reminder: 'same', note: 'words' }, repeat: { reminder: 'same', note: 'words' },
    calendarId: { reminder: 'place', note: 'place' }, ord: { reminder: 'place', note: 'place' },
  };
  const REMINDER: { [K in keyof Required<PayloadOf['reminder']>]: { event: Kept; note: Kept } } = {
    text: { event: 'same', note: 'same' }, due: { event: 'same', note: 'same' }, time: { event: 'same', note: 'words' }, done: { event: 'said', note: 'words' },
    end: { event: 'same', note: 'words' }, endDate: { event: 'same', note: 'words' }, endFrom: { event: 'place', note: 'place' }, repeat: { event: 'same', note: 'words' },
    folderId: { event: 'place', note: 'place' }, sectionId: { event: 'place', note: 'place' }, indent: { event: 'place', note: 'place' }, ord: { event: 'place', note: 'place' },
  };
  const WORDS: Record<string, string> = { time: '8:30am', end: '9:30am', endDate: 'Jan 3, 2027', repeat: 'every 2 weeks until Jun 1, 2027', done: 'done' };
  /** The same thing under the other kind's name for it. */
  const NAMES: Record<string, string[]> = { text: ['text', 'title'], date: ['date', 'due'], due: ['date', 'due'] };
  const check = (kind: 'event' | 'reminder', target: 'event' | 'reminder' | 'note', got: Record<string, unknown>) => {
    const from = FULL[kind] as unknown as Record<string, unknown>;
    for (const [field, line] of Object.entries(kind === 'event' ? EVENT : REMINDER)) {
      const kept = (line as Record<string, Kept>)[target];
      if (kept === 'same') expect((NAMES[field] ?? [field]).map((n) => got[n]), `${kind}.${field}`).toContainEqual(from[field]);
      if (kept === 'words') expect(got.body, `${kind}.${field}`).toContain(WORDS[field]);
      if (kept === 'said') expect(manage.kindChangeNote(target, { date: '2027-01-02', [field]: from[field] }), `${kind}.${field}`).toBeTruthy();
    }
  };
  it('every field of an event is kept, worded or said', () => {
    check('event', 'reminder', to(manage.convertEventToReminder(store(), 'event1', 'section1', 'new')));
    check('event', 'note', to(manage.convertToNote(store(), 'event1', 'section1', 'new')));
  });
  it('every field of a reminder is kept, worded or said', () => {
    check('reminder', 'event', to(manage.convertReminderToEvent(store(), 'reminder1', 'calendar1', '2027-01-01', 'new')));
    check('reminder', 'note', to(manage.convertToNote(store(), 'reminder1', 'section1', 'new')));
  });
  it('an event made a reminder and an event again is the event it was', () => {
    const there = manage.convertEventToReminder(store(), 'event1', 'section1', 'new');
    if ('error' in there) throw new Error(there.error);
    const recs = [...store().filter((r) => r.id !== 'event1'), ...there.put.filter((r) => !r.deleted).map((r) => ({ ...r, id: 'was' }) as AnyRec)];
    const { ord: _o, ...event } = FULL.event;
    expect(to(manage.convertReminderToEvent(recs, 'was', 'calendar1', '2027-01-01', 'new'))).toMatchObject(event);
  });

  it('has a line here for every conversion there is', () => {
    expect(Object.keys(manage).filter((k) => /^convert/.test(k)).sort()).toEqual(Object.keys(DONE).sort());
  });

  it('a note made a daily log, a recipe, and a plain note again', () => {
    for (const type of ['daily-log', 'recipe', 'note'] as const) {
      expect(setNoteType({ ...FULL.note }, type, 'c2', '2027-01-02')).toMatchObject({ title: FULL.note.title, body: FULL.note.body, logCards: FULL.note.logCards });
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

describe('Copy as Markdown', () => {
  /** Every field of a note: `text` is in the copy, `stays` is said not to be, `place` is where the note is filed. */
  const NOTE: { [K in keyof Required<PayloadOf['note']>]: 'text' | 'stays' | 'place' } = {
    title: 'text', body: 'text', date: 'text', document: 'stays', logCards: 'text', variants: 'text',
    folderId: 'place', sectionId: 'place', ord: 'place', recipe: 'place', noteType: 'place',
  };
  const words = (v: unknown): string[] => typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(words) : [];
  it('holds every field of a note, or says what stays', () => {
    for (const noteType of ['daily-log', 'recipe', 'note'] as const) {
      const note = { ...FULL.note, noteType };
      const { text, stays } = noteMarkdown(note);
      for (const [field, kept] of Object.entries(NOTE)) {
        const hidden = field === 'logCards' && noteType !== 'daily-log'; // days a note of another type does not show: said, not copied
        if (kept === 'stays' || hidden) expect(stays, `${noteType} ${field}`).toMatch(hidden ? /1 log day/ : /1 attachment/);
        else if (kept === 'text') {
          const v = field === 'logCards' ? Object.entries(note.logCards[0]!).filter(([k]) => !/^(id|date)$/.test(k)).map(([, x]) => x) : field === 'variants' ? [note.variants[0]!.name, ...note.variants[0]!.sections] : note[field as 'title'];
          for (const w of words(v)) expect(text, `${noteType} ${field}`).toContain(w.trim());
        }
      }
      expect(text).toContain(note.document.attachments![0]!.name);
    }
    expect(noteMarkdown({ title: 'T', body: 'b', date: null, folderId: 'f', sectionId: 's', ord: 'V' }).stays).toBeNull();
  });
});

it('names every kind there is', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/types.ts', import.meta.url)), 'utf8');
  const kinds = [.../export type RecType =([^;]*);/.exec(src)![1]!.matchAll(/'(\w+)'/g)].map((m) => m[1]!);
  expect(kinds.length).toBeGreaterThan(10);
  expect(TYPES.slice().sort()).toEqual(kinds.sort());
  expect(sameRecord(store()[0]!, store()[0]!)).toBe(true);
});
