/**
 * The folder-manager rules, ported from the suite: deletes keep items and
 * re-resolve the default AFTER the delete; the rideAlong and last folders are
 * undeletable; a folder's only section is undeletable; renames refuse empty
 * and taken names. One implementation, every platform.
 */
import { describe, it, expect } from 'vitest';
import { deleteCalendar, deleteCalsub, duplicateItem, keepAll, pageView, showAgain, deleteFolder, deleteHabitSection, deleteSection, moveHabit, moveHabitSection, moveNote, moveReminderBlock, moveSection, convertEventToReminder, convertReminderToEvent, convertToNote, moveSectionEmptyingFolder, reminderBlock, renameCalendar, renameFolder, renameSection, prefsOf, prefsPut, type Shared } from '../src/manage';
import { prefsId } from '../src/types';
import type { AnyRec, Rec } from '../src/types';

const folder = (id: string, name: string, opts: { app?: 'reminders' | 'notes'; rideAlong?: boolean; ord?: string } = {}): Rec<'folder'> => ({
  id, type: 'folder', updated: 0,
  payload: { name, color: '#fff', ord: opts.ord ?? id, app: opts.app ?? 'reminders', ...(opts.rideAlong ? { rideAlong: true } : {}) },
});
const section = (id: string, folderId: string, name = id, ord = id): Rec<'section'> => ({
  id, type: 'section', updated: 0, payload: { name, folderId, ord },
});
const reminder = (id: string, folderId: string, sectionId: string): Rec<'reminder'> => ({
  id, type: 'reminder', updated: 0,
  payload: { text: id, due: null, time: null, done: false, repeat: null, folderId, sectionId, indent: 0, ord: id },
});

/** Two reminder folders (one rideAlong) + a notes folder, a section each. */
const base = (): AnyRec[] => [
  folder('fa', 'A', { ord: 'A' }), section('sa', 'fa'),
  folder('cal', 'Calendar', { rideAlong: true, ord: 'B' }), section('sc', 'cal'),
  folder('nf', 'General', { app: 'notes', ord: 'C' }), section('ns', 'nf'),
];

describe('deleteFolder', () => {
  it('keeps the items — they move to the resolved default, section included', () => {
    const recs = [...base(), folder('fb', 'B', { ord: 'D' }), section('sb', 'fb'), reminder('r1', 'fb', 'sb')];
    const res = deleteFolder(recs, 'fb');
    if ('error' in res) throw new Error(res.error);
    const moved = res.put.find((r) => r.id === 'r1') as Rec<'reminder'>;
    expect(moved.payload.folderId).toBe('fa'); // first remaining folder of the app
    expect(moved.payload.sectionId).toBe('sa');
    expect(res.put.find((r) => r.id === 'fb')!.deleted).toBe(true);
    expect(res.put.find((r) => r.id === 'sb')!.deleted).toBe(true); // its sections go too
  });

  it('honors the default-for-new-items pref, but never a section INSIDE the deleted folder', () => {
    const withPref = [...base(), folder('fb', 'B', { ord: 'D' }), section('sb', 'fb'), reminder('r1', 'fb', 'sb'),
      { ...prefsPut(base(), 'reminders', { defaultSectionId: 'sc' }) }];
    const res = deleteFolder(withPref, 'fb');
    if ('error' in res) throw new Error(res.error);
    expect((res.put.find((r) => r.id === 'r1') as Rec<'reminder'>).payload.sectionId).toBe('sc');
    // Default pointing into the folder being deleted: re-resolves elsewhere.
    const selfPref = [...base(), folder('fb', 'B', { ord: 'D' }), section('sb', 'fb'), reminder('r1', 'fb', 'sb'),
      { ...prefsPut(base(), 'reminders', { defaultSectionId: 'sb' }) }];
    const res2 = deleteFolder(selfPref, 'fb');
    if ('error' in res2) throw new Error(res2.error);
    expect((res2.put.find((r) => r.id === 'r1') as Rec<'reminder'>).payload.sectionId).toBe('sa');
  });

  it('refuses the rideAlong folder and the last folder of an app', () => {
    expect('error' in deleteFolder(base(), 'cal')).toBe(true);
    expect('error' in deleteFolder(base(), 'nf')).toBe(true); // notes' only folder
  });

  it("a notes-folder delete moves notes, and never touches reminders", () => {
    const note: Rec<'note'> = { id: 'n1', type: 'note', updated: 0, payload: { title: 'n', body: '', date: null, folderId: 'nf2', sectionId: 'ns2', ord: 'V' } };
    const recs = [...base(), folder('nf2', 'Recipes', { app: 'notes', ord: 'D' }), section('ns2', 'nf2'), note];
    const res = deleteFolder(recs, 'nf2');
    if ('error' in res) throw new Error(res.error);
    const moved = res.put.find((r) => r.id === 'n1') as Rec<'note'>;
    expect(moved.payload.folderId).toBe('nf');
    expect(moved.payload.sectionId).toBe('ns');
  });
});

describe('deleteSection', () => {
  it("moves the section's items to the folder's first remaining section", () => {
    const recs = [...base(), section('sa2', 'fa', 'Second', 'Z'), reminder('r1', 'fa', 'sa2')];
    const res = deleteSection(recs, 'sa2');
    if ('error' in res) throw new Error(res.error);
    expect((res.put.find((r) => r.id === 'r1') as Rec<'reminder'>).payload.sectionId).toBe('sa');
  });

  it("refuses a folder's only section", () => {
    expect('error' in deleteSection(base(), 'sa')).toBe(true);
  });
});

describe('renames', () => {
  it('a change of capitals only is allowed: a name does not clash with itself, but still with another', () => {
    const recs = [...base(), folder('fb', 'Errands', { ord: 'D' }), section('sb', 'fb', 'Weekly'), section('sb2', 'fb', 'Later'),
      { id: 'ca', type: 'calendar', updated: 0, payload: { name: 'Work', color: '#fff', ord: 'a' } } as AnyRec,
      { id: 'cb', type: 'calendar', updated: 0, payload: { name: 'Home', color: '#fff', ord: 'b' } } as AnyRec];
    const named = (res: ReturnType<typeof renameFolder>) => ('error' in res ? res.error : (res.put[0]!.payload as { name: string }).name);
    expect(named(renameFolder(recs, 'fb', 'ERRANDS'))).toBe('ERRANDS');
    expect(named(renameSection(recs, 'sb', 'weekly'))).toBe('weekly');
    expect(named(renameCalendar(recs, 'ca', 'work'))).toBe('work');
    expect(named(renameFolder(recs, 'fb', 'a'))).toBe('that name is taken');
    expect(named(renameSection(recs, 'sb', 'LATER'))).toBe('that name is taken');
    expect(named(renameCalendar(recs, 'ca', 'HOME'))).toBe('that name is taken');
  });

  it('folder: refuses empty and taken (case-insensitive, same app only)', () => {
    const recs = [...base(), folder('fb', 'B', { ord: 'D' }), section('sb', 'fb')];
    expect('error' in renameFolder(recs, 'fb', '  ')).toBe(true);
    expect('error' in renameFolder(recs, 'fb', 'a')).toBe(true); // 'A' exists in reminders
    const across = renameFolder(recs, 'fb', 'General'); // notes has it; reminders doesn't
    expect('error' in across).toBe(false);
  });

  it('section: same rules within its folder', () => {
    const recs = [...base(), section('sa2', 'fa', 'Second', 'Z')];
    expect('error' in renameSection(recs, 'sa2', 'SA')).toBe(true); // 'sa' name is 'sa'
    const ok = renameSection(recs, 'sa2', 'Fresh');
    if ('error' in ok) throw new Error(ok.error);
    expect((ok.put[0] as Rec<'section'>).payload.name).toBe('Fresh');
  });

  it('the rideAlong folder RENAMES fine — the flag is the identity now, not the name', () => {
    const res = renameFolder(base(), 'cal', 'Today list');
    expect('error' in res).toBe(false);
  });
});

describe('prefs records', () => {
  it('read empty, merge on put, deterministic id', () => {
    expect(prefsOf([], 'reminders')).toEqual({});
    const p1 = prefsPut([], 'reminders', { lastView: 'all' });
    expect(p1.id).toBe(prefsId('reminders'));
    const p2 = prefsPut([p1], 'reminders', { hidden: ['f1'] });
    expect(p2.payload).toEqual({ lastView: 'all', hidden: ['f1'] });
  });
});

describe('calendars — rename and delete carry the folder rules over', () => {
  const cal = (id: string, name: string, ord = 'V'): Rec<'calendar'> => ({
    id, type: 'calendar', updated: 0, payload: { name, color: '#60a5fa', ord },
  });
  const ev = (id: string, calendarId: string): Rec<'event'> => ({
    id, type: 'event', updated: 0, payload: { text: 'e', date: '2026-08-07', time: null, repeat: null, calendarId, ord: 'V' },
  });

  it('the last calendar is undeletable', () => {
    const res = deleteCalendar([cal('c1', 'Personal')], 'c1');
    expect('error' in res).toBe(true);
  });

  it('deleting keeps the events — they fall to the first remaining calendar', () => {
    const res = deleteCalendar([cal('c1', 'A', 'A'), cal('c2', 'B', 'B'), ev('e1', 'c2')], 'c2');
    if ('error' in res) throw new Error(res.error);
    const moved = res.put.find((r) => r.id === 'e1') as Rec<'event'>;
    expect(moved.payload.calendarId).toBe('c1');
    expect((res.put.find((r) => r.id === 'c2') as Rec<'calendar'>).deleted).toBe(true);
  });

  it('renames refuse empty, unchanged and taken names', () => {
    const recs = [cal('c1', 'Personal'), cal('c2', 'Work', 'W')];
    expect('error' in renameCalendar(recs, 'c1', '')).toBe(true);
    expect('error' in renameCalendar(recs, 'c1', 'Personal')).toBe(true);
    expect('error' in renameCalendar(recs, 'c1', 'work')).toBe(true);
    const ok = renameCalendar(recs, 'c1', 'Home');
    if ('error' in ok) throw new Error(ok.error);
    expect((ok.put[0] as Rec<'calendar'>).payload.name).toBe('Home');
  });
});


describe('habit sections — delete keeps the habits', () => {
  const hs = (id: string, ord = 'V'): Rec<'habitsection'> => ({
    id, type: 'habitsection', updated: 0, payload: { name: id, color: '#4357ef', ord },
  });
  const habit = (id: string, sectionId: string): Rec<'habit'> => ({
    id, type: 'habit', updated: 0, payload: { name: id, sectionId, ord: 'V' },
  });

  it('the last section stays', () => {
    expect('error' in deleteHabitSection([hs('s1')], 's1')).toBe(true);
  });

  it('deleting moves its habits to the first remaining section', () => {
    const res = deleteHabitSection([hs('s1', 'A'), hs('s2', 'B'), habit('h1', 's2')], 's2');
    if ('error' in res) throw new Error(res.error);
    expect((res.put.find((r) => r.id === 'h1') as Rec<'habit'>).payload.sectionId).toBe('s1');
  });

  it('deleting the only one shown shows them all again, and no other delete touches what is hidden', () => {
    const three = [hs('s1', 'A'), hs('s2', 'B'), hs('s3', 'C')];
    const prefsAfter = (hidden: string[], gone: string) => {
      const res = deleteHabitSection([...three, prefsPut([], 'habits', { hidden })], gone);
      if ('error' in res) throw new Error(res.error);
      return res.put.filter((r) => r.type === 'pref').map((r) => (r as Rec<'pref'>).payload.hidden);
    };
    expect(prefsAfter(['s1', 's3'], 's2')).toEqual([[]]);
    expect(prefsAfter(['s1', 's3'], 's1')).toEqual([]);
    expect(prefsAfter(['s1'], 's2')).toEqual([]);
    // Every box unticked by hand stays so.
    expect(prefsAfter(['s1', 's2', 's3'], 's2')).toEqual([]);
  });
});

describe('the habits drag — rows between sections, sections among themselves', () => {
  const hs = (id: string, ord: string): Rec<'habitsection'> => ({
    id, type: 'habitsection', updated: 0, payload: { name: id, color: '#4357ef', ord },
  });
  const habit = (id: string, sectionId: string, ord: string): Rec<'habit'> => ({
    id, type: 'habit', updated: 0, payload: { name: id, sectionId, ord },
  });
  // Two sections, two habits in the first and one in the second.
  const base = (): AnyRec[] => [
    hs('s1', 'A'), hs('s2', 'B'),
    habit('h1', 's1', 'A'), habit('h2', 's1', 'B'), habit('h3', 's2', 'A'),
  ];

  it('a habit lands in another section, before the row named', () => {
    const res = moveHabit(base(), 'h1', 's2', 'h3');
    if ('error' in res) throw new Error(res.error);
    const moved = res.put[0] as Rec<'habit'>;
    expect(moved.payload.sectionId).toBe('s2');
    expect(moved.payload.ord < 'A').toBe(true); // ahead of h3
  });

  it('a null landing row means the end of the destination', () => {
    const res = moveHabit(base(), 'h1', 's2', null);
    if ('error' in res) throw new Error(res.error);
    expect((res.put[0] as Rec<'habit'>).payload.ord > 'A').toBe(true); // after h3
  });

  it('reordering within a section never re-homes it', () => {
    const res = moveHabit(base(), 'h2', 's1', 'h1');
    if ('error' in res) throw new Error(res.error);
    const moved = res.put[0] as Rec<'habit'>;
    expect(moved.payload.sectionId).toBe('s1');
    expect(moved.payload.ord < 'A').toBe(true);
  });

  it('a habit refuses a section that is not there, and a landing row that is not', () => {
    expect('error' in moveHabit(base(), 'h1', 'nope', null)).toBe(true);
    expect('error' in moveHabit(base(), 'h1', 's2', 'ghost')).toBe(true);
  });

  it('a section reorders against its siblings, and to the end', () => {
    const first = moveHabitSection(base(), 's2', 's1');
    if ('error' in first) throw new Error(first.error);
    expect((first.put[0] as Rec<'habitsection'>).payload.ord < 'A').toBe(true);
    const last = moveHabitSection(base(), 's1', null);
    if ('error' in last) throw new Error(last.error);
    expect((last.put[0] as Rec<'habitsection'>).payload.ord > 'B').toBe(true);
  });

  it('a section has no last-section or duplicate-name refusal to hit — only a missing one', () => {
    // There is nowhere else to move a habit section TO, so moveSection's two
    // refusals cannot arise here; the one section left still reorders.
    expect('error' in moveHabitSection([hs('s1', 'A')], 's1', null)).toBe(false);
    expect('error' in moveHabitSection(base(), 'ghost', null)).toBe(true);
  });
});

describe('the outline drag — blocks travel, exactly as the suite moves them', () => {
  const sec = (id: string, folderId: string, ord = 'V'): Rec<'section'> => ({
    id, type: 'section', updated: 0, payload: { name: id, folderId, ord },
  });
  const fold = (id: string): Rec<'folder'> => ({
    id, type: 'folder', updated: 0, payload: { name: id, color: '#fff', ord: id, app: 'reminders' },
  });
  const row = (id: string, sectionId: string, ord: string, indent: 0 | 1 = 0, folderId = 'f1'): Rec<'reminder'> => ({
    id, type: 'reminder', updated: 0,
    payload: { text: id, due: null, time: null, done: false, repeat: null, folderId, sectionId, indent, ord },
  });

  const world = (): AnyRec[] => [
    fold('f1'), fold('f2'), sec('sA', 'f1', 'A'), sec('sB', 'f2', 'B'),
    row('p1', 'sA', 'B'), row('c1', 'sA', 'D', 1), row('c2', 'sA', 'F', 1),
    row('p2', 'sA', 'H'), row('q1', 'sB', 'B'),
  ];

  it('a parent block gathers its subtasks; a subtask alone is its own block', () => {
    expect(reminderBlock(world(), 'p1').map((r) => r.id)).toEqual(['p1', 'c1', 'c2']);
    expect(reminderBlock(world(), 'c2').map((r) => r.id)).toEqual(['c2']);
    expect(reminderBlock(world(), 'p2').map((r) => r.id)).toEqual(['p2']);
  });

  it('moving a parent below a later row carries the family in order', () => {
    const res = moveReminderBlock(world(), 'p1', 'sA', null); // to the end
    if ('error' in res) throw new Error(res.error);
    const ords = new Map(res.put.map((r) => [r.id, (r.payload as { ord: string }).ord]));
    expect([...ords.keys()]).toEqual(['p1', 'c1', 'c2']);
    expect(ords.get('p1')! > 'H').toBe(true); // past p2
    expect(ords.get('c1')! > ords.get('p1')!).toBe(true);
    expect(ords.get('c2')! > ords.get('c1')!).toBe(true);
  });

  it('a cross-folder move re-files folderId and sectionId for the whole block', () => {
    const res = moveReminderBlock(world(), 'p1', 'sB', 'q1');
    if ('error' in res) throw new Error(res.error);
    for (const r of res.put) {
      expect((r.payload as { sectionId: string }).sectionId).toBe('sB');
      expect((r.payload as { folderId: string }).folderId).toBe('f2');
      expect((r.payload as { ord: string }).ord < 'B').toBe(true); // all before q1
    }
  });

  it('a block refuses to land inside itself', () => {
    expect('error' in moveReminderBlock(world(), 'p1', 'sA', 'c1')).toBe(true);
  });
});

describe('moveNote and moveSection — the rest of the outline drag rules', () => {
  const nsec = (id: string, folderId: string, name: string, ord = 'V'): Rec<'section'> => ({
    id, type: 'section', updated: 0, payload: { name, folderId, ord },
  });
  const nfold = (id: string, app: 'reminders' | 'notes' = 'notes'): Rec<'folder'> => ({
    id, type: 'folder', updated: 0, payload: { name: id, color: '#fff', ord: id, app },
  });
  const note = (id: string, folderId: string, sectionId: string, ord: string): Rec<'note'> => ({
    id, type: 'note', updated: 0, payload: { title: id, body: '', date: null, folderId, sectionId, ord },
  });

  it('a note re-files across folders and lands before its target', () => {
    const recs: AnyRec[] = [
      nfold('f1'), nfold('f2'), nsec('sA', 'f1', 'A'), nsec('sB', 'f2', 'B'),
      note('n1', 'f1', 'sA', 'B'), note('n2', 'f2', 'sB', 'B'),
    ];
    const res = moveNote(recs, 'n1', 'sB', 'n2');
    if ('error' in res) throw new Error(res.error);
    const moved = res.put[0] as Rec<'note'>;
    expect(moved.payload.folderId).toBe('f2');
    expect(moved.payload.ord < 'B').toBe(true);
  });

  it('a section refuses to move into a folder holding its name', () => {
    const recs: AnyRec[] = [nfold('f1'), nfold('f2'), nsec('s1', 'f1', 'General'), nsec('s1b', 'f1', 'Extra'), nsec('s2', 'f2', 'general')];
    expect('error' in moveSection(recs, 's1', 'f2', null)).toBe(true);
  });

  it("a folder's last section stays put", () => {
    const recs: AnyRec[] = [nfold('f1'), nfold('f2'), nsec('s1', 'f1', 'Only'), nsec('s2', 'f2', 'Other')];
    expect('error' in moveSection(recs, 's1', 'f2', null)).toBe(true);
  });

  it('a legal section move re-points its rows to the new folder', () => {
    const recs: AnyRec[] = [
      nfold('f1'), nfold('f2'), nsec('s1', 'f1', 'Recipes'), nsec('s1b', 'f1', 'Extra'), nsec('s2', 'f2', 'Other'),
      note('n1', 'f1', 's1', 'B'),
    ];
    const res = moveSection(recs, 's1', 'f2', null);
    if ('error' in res) throw new Error(res.error);
    expect((res.put.find((r) => r.id === 's1') as Rec<'section'>).payload.folderId).toBe('f2');
    expect((res.put.find((r) => r.id === 'n1') as Rec<'note'>).payload.folderId).toBe('f2');
  });
});

describe('moveSectionEmptyingFolder — the ask-first flow, as one write', () => {
  const f = (id: string, app: 'reminders' | 'notes' = 'notes', rideAlong = false): Rec<'folder'> => ({
    id, type: 'folder', updated: 0, payload: { name: id, color: '#fff', ord: id, app, ...(rideAlong ? { rideAlong: true } : {}) },
  });
  const sct = (id: string, folderId: string, name: string): Rec<'section'> => ({
    id, type: 'section', updated: 0, payload: { name, folderId, ord: 'V' },
  });

  it('moves the last section and tombstones the emptied folder together', () => {
    const recs: AnyRec[] = [f('f1'), f('f2'), sct('s1', 'f1', 'Only'), sct('s2', 'f2', 'Home')];
    const res = moveSectionEmptyingFolder(recs, 's1', 'f2', null);
    if ('error' in res) throw new Error(res.error);
    expect((res.put.find((r) => r.id === 's1') as Rec<'section'>).payload.folderId).toBe('f2');
    expect((res.put.find((r) => r.id === 'f1') as Rec<'folder'>).deleted).toBe(true);
  });

  it('the rideAlong folder and the last folder of an app still refuse', () => {
    const ride: AnyRec[] = [f('cal', 'reminders', true), f('other', 'reminders'), sct('s1', 'cal', 'Only'), sct('s2', 'other', 'X')];
    expect('error' in moveSectionEmptyingFolder(ride, 's1', 'other', null)).toBe(true);
    const last: AnyRec[] = [f('f1'), sct('s1', 'f1', 'Only')];
    expect('error' in moveSectionEmptyingFolder(last, 's1', 'f1', null)).toBe(true);
  });
});

describe('kind conversions — one-way into notes, both ways reminder⇄event', () => {
  const cf = (id: string, app: 'reminders' | 'notes'): Rec<'folder'> => ({
    id, type: 'folder', updated: 0, payload: { name: id, color: '#fff', ord: id, app },
  });
  const cs = (id: string, folderId: string): Rec<'section'> => ({
    id, type: 'section', updated: 0, payload: { name: id, folderId, ord: 'V' },
  });
  const cr = (id: string, opts: Partial<Rec<'reminder'>['payload']> = {}): Rec<'reminder'> => ({
    id, type: 'reminder', updated: 0,
    payload: { text: id, due: null, time: null, done: false, repeat: null, folderId: 'rf', sectionId: 'rs', indent: 0, ord: 'M', ...opts },
  });
  const cal = (id: string): Rec<'calendar'> => ({ id, type: 'calendar', updated: 0, payload: { name: id, color: '#fff', ord: 'V' } });
  const world = (): AnyRec[] => [cf('rf', 'reminders'), cs('rs', 'rf'), cf('nf', 'notes'), cs('ns', 'nf'), cal('c1')];

  it('a reminder becomes a note and the source goes', () => {
    const res = convertToNote([...world(), cr('r1')], 'r1', 'ns', 'note1');
    if ('error' in res) throw new Error(res.error);
    expect((res.put.find((x) => x.id === 'note1') as Rec<'note'>).payload.title).toBe('r1');
    expect((res.put.find((x) => x.id === 'r1') as Rec<'reminder'>).deleted).toBe(true);
  });

  it('a reminder WITH subtasks stays behind as their home', () => {
    const recs = [...world(), cr('r1', { ord: 'B' }), cr('sub', { indent: 1, ord: 'D' })];
    const res = convertToNote(recs, 'r1', 'ns', 'note1');
    if ('error' in res) throw new Error(res.error);
    expect(res.put.find((x) => x.id === 'r1')).toBeUndefined(); // not deleted
  });

  it('an undated reminder converts onto today as an event', () => {
    const res = convertReminderToEvent([...world(), cr('r1')], 'r1', 'c1', '2026-08-08', 'ev1');
    if ('error' in res) throw new Error(res.error);
    expect((res.put.find((x) => x.id === 'ev1') as Rec<'event'>).payload.date).toBe('2026-08-08');
  });

  it('an event becomes a dated reminder and the event goes', () => {
    const ev: Rec<'event'> = { id: 'e1', type: 'event', updated: 0, payload: { text: 'e1', date: '2026-08-10', time: '09:00', repeat: null, calendarId: 'c1', ord: 'V' } };
    const res = convertEventToReminder([...world(), ev], 'e1', 'rs', 'r9');
    if ('error' in res) throw new Error(res.error);
    const r = res.put.find((x) => x.id === 'r9') as Rec<'reminder'>;
    expect(r.payload.due).toBe('2026-08-10');
    expect(r.payload.time).toBe('09:00');
    expect((res.put.find((x) => x.id === 'e1') as Rec<'event'>).deleted).toBe(true);
  });
});

describe('duplicateItem — a copy directly under the original, fresh ids', () => {
  const mk = () => { let n = 0; return () => 'dup' + ++n; };

  it('copies a reminder BLOCK under the original, family intact', () => {
    const sub = reminder('r2', 'fa', 'sa');
    sub.payload.indent = 1;
    const recs = [...base(), reminder('r1', 'fa', 'sa'), sub, reminder('r9', 'fa', 'sa')];
    const res = duplicateItem(recs, 'r1', mk());
    if ('error' in res) throw new Error(res.error);
    expect(res.put.map((p) => p.id)).toEqual(['dup1', 'dup2']);
    const [copyP, copyS] = res.put as Rec<'reminder'>[];
    expect(copyP!.payload.text).toBe('r1');
    expect(copyS!.payload.indent).toBe(1);
    // Ords land strictly between the block's end and the next row.
    expect(copyP!.payload.ord > 'r2' && copyP!.payload.ord < 'r9').toBe(true);
    expect(copyS!.payload.ord > copyP!.payload.ord && copyS!.payload.ord < 'r9').toBe(true);
  });

  it('copies a note directly under itself', () => {
    const note = (id: string): Rec<'note'> => ({ id, type: 'note', updated: 0, payload: { title: id, body: '', date: null, folderId: 'nf', sectionId: 'ns', ord: id } });
    const recs = [...base(), note('n1'), note('n3')];
    const res = duplicateItem(recs, 'n1', mk());
    if ('error' in res) throw new Error(res.error);
    const copy = res.put[0] as Rec<'note'>;
    expect(copy.id).toBe('dup1');
    expect(copy.payload.ord > 'n1' && copy.payload.ord < 'n3').toBe(true);
  });

  it('copies an event as one fresh-id row and refuses a missing id', () => {
    // `ord` is required on an Event and the app never writes one without it;
    // the literal was missing it and only the typecheck knew, because
    // duplicateItem copies an event's payload wholesale rather than reading
    // the field. A fixture the app cannot produce is the one thing this
    // repo's own notes say not to trust.
    const ev: Rec<'event'> = { id: 'e1', type: 'event', updated: 0, payload: { text: 'party', date: '2026-08-08', time: null, repeat: null, calendarId: 'c1', ord: 'a' } };
    const res = duplicateItem([...base(), ev], 'e1', mk());
    if ('error' in res) throw new Error(res.error);
    expect(res.put[0]!.id).toBe('dup1');
    expect((res.put[0] as Rec<'event'>).payload.text).toBe('party');
    expect('error' in duplicateItem(base(), 'ghost', mk())).toBe(true);
  });
});

describe("showAgain — what you just added must be visible", () => {
  const pref = (payload: object): AnyRec => ({ id: 'prefs_calendar', type: 'pref', updated: 0, payload } as AnyRec);
  it('widens a single view on another calendar back to All', () => {
    const res = showAgain([...base(), pref({ lastView: 'calA' })], 'calendar', 'calB');
    expect(res?.payload.lastView).toBe('all');
  });
  it('un-hides a hidden destination', () => {
    const res = showAgain([...base(), pref({ hidden: ['calB'] })], 'calendar', 'calB');
    expect(res?.payload.hidden).toEqual([]);
  });
  it('stays quiet when nothing would swallow the add', () => {
    expect(showAgain([...base(), pref({ lastView: 'calB' })], 'calendar', 'calB')).toBeNull();
    expect(showAgain([...base(), pref({})], 'calendar', 'calB')).toBeNull();
  });
});

describe('what a page shows, and what a delete and an add leave of it', () => {
  const cal = (id: string, type: 'calendar' | 'calsub' = 'calendar'): AnyRec => ({ id, type, updated: 0, payload: { name: id, color: '#fff', ord: id, ...(type === 'calsub' ? { url: id } : {}) } } as AnyRec);
  const cals = [cal('ant'), cal('bee'), cal('cat'), cal('feed', 'calsub'), cal('zoo', 'calsub')];
  const folders = [folder('fa', 'A'), section('sa', 'fa'), folder('fb', 'B'), section('sb', 'fb'), folder('fc', 'C'), section('sc', 'fc')];
  const sam: Shared = { partner: 'sam', pulled: true, recs: [cal('pcal'), cal('pcal2'), folder('pf', 'P'), folder('pf2', 'P2')] };
  const late: Shared = { partner: null, pulled: false, recs: [] };
  const none: Shared = { ...late, pulled: true };
  type Page = 'reminders' | 'calendar';
  const stored = (page: Page, payload: object): AnyRec => ({ id: prefsId(page), type: 'pref', updated: 0, payload } as AnyRec);
  const ids = (recs: AnyRec[], page: Page, shared: Shared = none) => pageView(recs, page, shared).shown.map((r) => r.id);
  /** The records after a change. */
  const after = (recs: AnyRec[], res: ReturnType<typeof deleteCalendar>) => {
    if ('error' in res) throw new Error(res.error);
    return [...recs.filter((r) => !res.put.some((x) => x.id === r.id)), ...res.put.filter((r) => !r.deleted)];
  };
  const alone = (id: string) => ({ lastView: id, hidden: ['ant', 'bee', 'cat'].filter((x) => x !== id), hiddenShared: ['pcal', 'pcal2'], hiddenSubs: ['feed', 'zoo'] });
  const aloneF = (lastView: string) => ({ lastView, hidden: ['fa', 'fb', 'fc'].filter((x) => x !== lastView), hiddenShared: ['pf', 'pf2'].filter((x) => lastView !== `@sam:${x}`) });

  it('shown alone, then deleted: All, whether or not the delete wrote it', () => {
    for (const shared of [none, late, sam]) {
      const recs = [...cals, stored('calendar', alone('ant'))];
      expect(ids(recs, 'calendar', shared)).toEqual(['ant']);
      const all = ['bee', 'cat', ...(shared === sam ? ['pcal', 'pcal2'] : []), 'feed', 'zoo'];
      const done = after(recs, deleteCalendar(recs, 'ant', shared));
      expect(prefsOf(done, 'calendar')).toEqual({ lastView: 'all', hidden: [], hiddenShared: [], hiddenSubs: [] });
      expect(ids(done, 'calendar', shared)).toEqual(all);
      const older = recs.filter((r) => r.id !== 'ant');
      expect(ids(older, 'calendar', shared)).toEqual(all);
      expect(pageView(older, 'calendar', shared).hidden, 'the ticks say so too').toEqual([]);
    }
  });

  it('a subscribed or a partner\'s calendar ticked beside it still shows, and the rest stay hidden', () => {
    for (const [beside, choice] of [['feed', { hiddenSubs: ['zoo'] }], ['pcal', { hiddenShared: ['pcal2'] }]] as const) {
      const recs = [...cals, stored('calendar', { ...alone('ant'), ...choice })];
      expect(ids(recs, 'calendar', sam)).toEqual(['ant', beside]);
      const done = after(recs, deleteCalendar(recs, 'ant', sam));
      expect(done.filter((r) => r.type === 'pref')).toEqual(recs.filter((r) => r.type === 'pref'));
      expect(ids(done, 'calendar', sam)).toEqual([beside]);
      // And an event filed in a hidden one brings back that one only.
      const again = showAgain(done, 'calendar', 'bee', sam)!;
      expect(ids([...done.filter((r) => r.type !== 'pref'), again], 'calendar', sam)).toEqual(['bee', beside]);
    }
    // The subscribed one then goes too.
    const recs = [cal('bee'), cal('feed', 'calsub'), stored('calendar', { ...alone('ant'), hiddenSubs: [] })];
    expect(ids(recs, 'calendar')).toEqual(['feed']);
    expect(prefsOf(after(recs, deleteCalsub(recs, 'feed', none)), 'calendar')).toMatchObject({ lastView: 'all', hidden: [] });
  });

  it('left alone by the ticks of the others, each kind: its delete shows all', () => {
    const all = { hidden: ['ant', 'bee', 'cat'], hiddenShared: ['pcal', 'pcal2'], hiddenSubs: ['feed', 'zoo'] };
    const mine = [...cals, stored('calendar', { lastView: 'all', ...all, hidden: ['bee', 'cat'] })];
    expect(ids(after(mine, deleteCalendar(mine, 'ant', sam)), 'calendar', sam)).toHaveLength(6);
    const sub = [...cals, stored('calendar', { lastView: 'all', ...all, hiddenSubs: ['zoo'] })];
    expect(ids(after(sub, deleteCalsub(sub, 'feed', sam)), 'calendar', sam)).toHaveLength(6);
    const ticked = [...folders, stored('reminders', { lastView: 'all', hidden: ['fb', 'fc'], hiddenShared: ['pf', 'pf2'] })];
    expect(ids(after(ticked, deleteFolder(ticked, 'fa', sam)), 'reminders', sam)).toEqual(['fb', 'fc', 'pf', 'pf2']);
    // With a partner's folder still ticked nothing is written.
    const theirs = [...folders, stored('reminders', { lastView: 'all', hidden: ['fb', 'fc'], hiddenShared: ['pf2'] })];
    expect(ids(after(theirs, deleteFolder(theirs, 'fa', sam)), 'reminders', sam)).toEqual(['pf']);
  });

  it('a folder emptied by its last section leaves as any deleted one does', () => {
    const recs = [...folders, stored('reminders', aloneF('fa'))];
    expect(prefsOf(after(recs, moveSectionEmptyingFolder(recs, 'sa', 'fb', null, none)), 'reminders')).toMatchObject({ lastView: 'all', hidden: [] });
  });

  it('a folder opened alone over a choice of ticks gives that choice back', () => {
    const recs = [...folders, stored('reminders', { lastView: 'fa', hidden: ['fb'] })];
    expect(ids(recs, 'reminders')).toEqual(['fa']);
    expect(ids(after(recs, deleteFolder(recs, 'fa', none)), 'reminders')).toEqual(['fc']);
  });

  it('a partner\'s folder is gone once theirs have come without it, and not while they are late', () => {
    const recs = [...folders, stored('reminders', aloneF('@sam:pf'))];
    expect(ids(recs, 'reminders', sam)).toEqual(['pf']);
    expect(pageView(recs, 'reminders', late)).toMatchObject({ gone: false, visible: [] });
    expect(showAgain(recs, 'reminders', 'fa', late)?.payload.hidden).toEqual(['fb', 'fc']);
    expect(ids(recs, 'reminders', none)).toEqual(['fa', 'fb', 'fc']);
    // Something of theirs that still shows is not blank.
    expect(ids(recs, 'reminders', { ...sam, recs: [folder('pf2', 'P2'), folder('new', 'New')] })).toEqual(['new']);
  });

  it('mine arriving after the choice are not taken for gone', () => {
    const early = [stored('calendar', alone('ant'))];
    expect(pageView(early, 'calendar', late).gone).toBe(false);
    expect(ids([...cals, ...early], 'calendar', late)).toEqual(['ant']);
  });

  it('everything hidden on purpose stays hidden, and no delete or add of something else changes that', () => {
    const recs = [...cals, stored('calendar', { lastView: 'all', hidden: ['ant', 'bee', 'cat'], hiddenShared: ['pcal', 'pcal2'], hiddenSubs: ['feed', 'zoo'] })];
    expect(ids(recs, 'calendar', sam)).toEqual([]);
    expect(ids(after(recs, deleteCalendar(recs, 'ant', sam)), 'calendar', sam)).toEqual([]);
    expect(ids(after(recs, deleteCalsub(recs, 'feed', sam)), 'calendar', sam)).toEqual([]);
    expect(keepAll(recs, 'calendar', sam)).toEqual([]);
    expect(showAgain(recs, 'calendar', 'bee', sam)?.payload.hidden).toEqual(['ant', 'cat']);
  });

  it('an add or a new folder while the page shows All for want of the one it showed keeps it on All', () => {
    for (const view of ['long since', '@sam:pf']) {
      const recs = [...folders, stored('reminders', { ...aloneF(view), hidden: ['fa', 'fb', 'fc'] })];
      const all = { lastView: 'all', hidden: [], hiddenShared: [] };
      expect(showAgain(recs, 'reminders', 'fb', none)?.payload, view).toEqual(all);
      expect(keepAll(recs, 'reminders', none).map((r) => r.payload), view).toEqual([all]);
    }
    const cs = [...cals.slice(1), stored('calendar', alone('ant'))];
    expect(showAgain(cs, 'calendar', 'bee', none)?.payload).toEqual({ lastView: 'all', hidden: [], hiddenShared: [], hiddenSubs: [] });
  });
});
