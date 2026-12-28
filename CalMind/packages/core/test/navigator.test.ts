/** The wide sidebar's navigator for Reminders and Notes (src/navigator.ts). */
import { describe, expect, it } from 'vitest';
import { JUMP_GAP, VIEW_LINE, jumpOffset, listedFolders, navFolders, sectionInView, type ShownFolders } from '../src/navigator';
import type { AnyRec, Rec } from '../src/types';

const folder = (id: string, ord = 'a') => ({ id, type: 'folder', updated: 1, payload: { name: id.toUpperCase(), color: `#${id}`, ord } }) as unknown as Rec<'folder'>;
const section = (id: string, folderId: string, ord = 'a', extra: object = {}) =>
  ({ id, type: 'section', updated: 1, payload: { name: `sec ${id}`, folderId, ord }, ...extra }) as unknown as AnyRec;
const reminder = (id: string, sectionId: string, done = false, extra: object = {}) =>
  ({ id, type: 'reminder', updated: 1, payload: { text: id, done, folderId: 'x', sectionId, ord: id }, ...extra }) as unknown as AnyRec;
const note = (id: string, sectionId: string, title = id, extra: object = {}) =>
  ({ id, type: 'note', updated: 1, payload: { title, body: '', folderId: 'x', sectionId, ord: id }, ...extra }) as unknown as AnyRec;
const [f1, f2] = [folder('f1'), folder('f2', 'b')];

describe('navFolders', () => {
  const homes = [section('s2', 'f1', 'b'), section('s1', 'f1', 'a'), section('t1', 'f2')];

  it('lists the folders given, in that order, with their sections in the list\'s order', () => {
    const nav = navFolders('reminder', [{ recs: homes, folders: [f2, f1] }]);
    expect(nav.map((f) => [f.key, f.name, f.color, f.sections.map((x) => x.key)])).toEqual([['f2', 'F2', '#f2', ['t1']], ['f1', 'F1', '#f1', ['s1', 's2']]]);
    expect(navFolders('reminder', [{ recs: homes, folders: [f2] }]).map((f) => f.key), 'a folder the list hides').toEqual(['f2']);
  });
  it('counts open reminders by section; done, deleted and other kinds do not count', () => {
    const recs = [...homes, reminder('a', 's1'), reminder('b', 's1'), reminder('c', 's2'), reminder('d', 's1', true),
      reminder('e', 's1', false, { deleted: true }), note('n', 's1'), reminder('lost', 'nowhere')];
    const [one, two] = navFolders('reminder', [{ recs, folders: [f1, f2] }]);
    expect([one!.count, one!.sections.map((x) => x.count)]).toEqual([3, [2, 1]]);
    expect([two!.count, two!.sections[0]!.count]).toEqual([0, 0]);
    expect(one!.sections[0]!.notes, 'reminders are never listed').toEqual([]);
  });
  it('lists notes under their section in order, an unnamed one as Untitled', () => {
    const recs = [...homes, note('n2', 's1', 'Second'), note('n1', 's1', '  '), note('n3', 's1', 'Gone', { deleted: true }), reminder('r', 's1')];
    const sec = navFolders('note', [{ recs, folders: [f1] }])[0]!.sections[0]!;
    expect([sec.count, sec.notes]).toEqual([2, [{ key: 'n1', title: 'Untitled' }, { key: 'n2', title: 'Second' }]]);
  });
  it('leaves a deleted section out', () => {
    expect(navFolders('note', [{ recs: [...homes, section('s0', 'f1', '0', { deleted: true })], folders: [f1] }])[0]!.sections).toHaveLength(2);
  });
  it("keeps another store's keys apart from mine, and says whose it is", () => {
    const nav = navFolders('note', [{ recs: [...homes, note('n', 's1')], folders: [f1] }, { recs: [...homes, note('n', 's1')], folders: [f1], prefix: 'sh:', from: 'sam' }]);
    expect(nav.map((f) => [f.key, f.from, f.sections[0]!.key, f.sections[0]!.notes[0]!.key])).toEqual([['f1', undefined, 's1', 'n'], ['sh:f1', 'sam', 'sh:s1', 'sh:n']]);
  });
});

describe('listedFolders', () => {
  const p1 = folder('p1');
  const p2 = folder('p2');
  const v = (more: Partial<ShownFolders>): ShownFolders => ({ view: 'all', visible: [f1, f2], sharedFolders: [p1, p2], visibleShared: [p2], sharedPartner: 'sam', sharedView: null, ...more });
  const ids = (x: ShownFolders) => { const l = listedFolders(x); return [l.mine.map((f) => f.id), l.partner.map((f) => f.id)]; };
  it("is mine, then on All the partner's that are ticked", () => {
    expect(ids(v({}))).toEqual([['f1', 'f2'], ['p2']]);
    expect(ids(v({ view: 'f1', visible: [f1] })), 'one of mine alone').toEqual([['f1'], []]);
    expect(ids(v({ sharedPartner: null }))).toEqual([['f1', 'f2'], []]);
  });
  it("is the partner's folder alone when that is the page, ticked or not", () => {
    expect(ids(v({ view: '@sam:p1', visible: [], sharedView: '@sam:p1' }))).toEqual([[], ['p1']]);
  });
});

describe('sectionInView', () => {
  const tops = [{ key: 'a', top: 0 }, { key: 'b', top: 300 }, { key: 'c', top: 342 }];
  it('is the last section that has reached the line', () => {
    expect(sectionInView(tops, 0)).toBe('a');
    expect(sectionInView(tops, 300 - VIEW_LINE - 1)).toBe('a');
    expect(sectionInView(tops, 300 - VIEW_LINE)).toBe('b');
    expect(sectionInView(tops, 5000)).toBe('c');
  });
  it('is the first while none has, and nothing in an empty list', () => {
    expect(sectionInView([{ key: 'z', top: 90 }], 0)).toBe('z');
    expect(sectionInView([], 0)).toBeNull();
  });
  it('is the one jumped to, even when it is as short as an empty section', () => {
    // An empty section's head and the gap under it: 42 (Reminders.tsx, Notes.tsx).
    expect(sectionInView(tops, jumpOffset({ top: 300, view: 500, content: 5000 }))).toBe('b');
    expect(VIEW_LINE).toBeGreaterThan(JUMP_GAP);
  });
});

describe('jumpOffset', () => {
  it('leaves the target a little under the edge, within what the list can scroll', () => {
    expect(jumpOffset({ top: 300, view: 500, content: 5000 })).toBe(300 - JUMP_GAP);
    expect(jumpOffset({ top: 4, view: 500, content: 5000 })).toBe(0);
    expect(jumpOffset({ top: 900, view: 500, content: 1000 })).toBe(500);
    expect(jumpOffset({ top: 200, view: 500, content: 400 }), 'a list shorter than its room').toBe(0);
  });
});
