/** The wide Notes pane's Recently edited card (src/recentnotes.ts). */
import { describe, expect, it } from 'vitest';
import { RECENT_NOTES, recentNotes, writtenLabel } from '../src/recentnotes';
import type { AnyRec } from '../src/types';

const section = (id: string, folderId: string) => ({ id, type: 'section', updated: 1, payload: { name: id, folderId, ord: 'a' } }) as unknown as AnyRec;
const note = (id: string, updated: number, sectionId = 's1', extra: object = {}) =>
  ({ id, type: 'note', updated, payload: { title: id, body: '', date: null, folderId: 'f1', sectionId, ord: id }, ...extra }) as unknown as AnyRec;
const homes = [section('s1', 'f1'), section('s2', 'f2')];
const ids = (recs: AnyRec[], folders = ['f1', 'f2'], limit?: number) => recentNotes(recs, folders, limit).map((r) => r.id);

describe('recentNotes', () => {
  it('is the five written last, newest first, in whatever order the store holds them', () => {
    const notes = [3, 9, 1, 7, 5, 8, 2].map((n) => note(`n${n}`, n));
    expect(RECENT_NOTES).toBe(5);
    expect(ids([...homes, ...notes])).toEqual(['n9', 'n8', 'n7', 'n5', 'n3']);
    expect(ids([...notes].reverse().concat(homes))).toEqual(['n9', 'n8', 'n7', 'n5', 'n3']);
    expect(ids([...homes, ...notes], ['f1'], 2)).toEqual(['n9', 'n8']);
  });
  it('holds only notes the list shows: a hidden folder, a deleted note and one with no section stay out', () => {
    const recs = [...homes, note('hidden', 9, 's2'), note('gone', 8, 's1', { deleted: true }), note('lost', 7, 'nowhere'), note('here', 1)];
    expect(ids(recs, ['f1'])).toEqual(['here']);
    expect(ids(recs, [])).toEqual([]);
    expect(ids(homes)).toEqual([]);
  });
  it('goes by the section, not the folder the note remembers', () => {
    // note() files every one under f1; its section says f2.
    expect(ids([...homes, note('moved', 1, 's2')], ['f2'])).toEqual(['moved']);
  });
  it('two notes with one stamp keep one order on every device', () => {
    const a = note('a', 4);
    const b = note('b', 4);
    expect(ids([...homes, b, a])).toEqual(['a', 'b']);
    expect(ids([...homes, a, b])).toEqual(['a', 'b']);
  });
});

describe('writtenLabel', () => {
  const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
  const label = (ms: number, today = '2026-12-27') => writtenLabel(ms, today, 'en-US');
  it('says Today and Yesterday by the local day, not by hours', () => {
    expect(label(at(2026, 12, 27, 0))).toBe('Today');
    expect(label(at(2026, 12, 26, 23))).toBe('Yesterday');
    expect(label(at(2026, 12, 26, 0))).toBe('Yesterday');
    expect(label(at(2025, 12, 31), '2026-01-01')).toBe('Yesterday');
  });
  it('then the short date, with the year when it is another one', () => {
    expect(label(at(2026, 12, 25))).toBe('Dec 25');
    expect(label(at(2026, 1, 3))).toBe('Jan 3');
    expect(label(at(2025, 12, 25))).toBe('Dec 25, 2025');
  });
  it('a stamp from a clock running ahead is today', () => {
    expect(label(at(2026, 12, 29))).toBe('Today');
  });
});
