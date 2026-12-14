import { describe, expect, test } from 'vitest';
import type { AnyRec, Rec } from '@calmind/core';
import { dropSection, endOfFolder, folderSections, hasSubLevel, newSection } from '../src/sectionflows';

const folder = (id: string, ord: string): AnyRec => ({ id, type: 'folder', updated: 1, payload: { name: id, color: '#fff', ord, app: 'notes' } } as unknown as AnyRec);
const section = (id: string, name: string, fol: string, ord: string): Rec<'section'> => ({ id, type: 'section', updated: 1, payload: { name, folderId: fol, ord } } as Rec<'section'>);

// Stored out of order, so the order asserted is the records' `ord`.
const recs: AnyRec[] = [
  folder('f1', 'b'), folder('f2', 'c'),
  section('cakes', 'Cakes', 'f1', 'c'), section('breads', 'Breads', 'f1', 'b'),
  section('gen', 'General', 'f2', 'b'),
];
const after = (put: AnyRec[]) => [...recs.filter((r) => !put.some((p) => p.id === r.id)), ...put];
const names = (all: readonly AnyRec[], fid: string) => folderSections(all, fid).map((s) => s.payload.name);

describe('a folder\'s sections', () => {
  test('stored order; a sole General is no sub-level', () => {
    expect(names(recs, 'f1')).toEqual(['Breads', 'Cakes']);
    expect(hasSubLevel(folderSections(recs, 'f1'))).toBe(true);
    expect(hasSubLevel(folderSections(recs, 'f2'))).toBe(false);
    expect(hasSubLevel([section('x', 'Breads', 'f2', 'b')])).toBe(true);
  });
  test('a new one lands at the top of its folder; blank and taken names add nothing', () => {
    const made = newSection(recs, 'f2', '  Soups ', 'new') as Rec<'section'>;
    expect(made.payload).toMatchObject({ name: 'Soups', folderId: 'f2' });
    expect(names(after([made]), 'f2')).toEqual(['Soups', 'General']);
    expect(newSection(recs, 'f2', '   ', 'new')).toBeNull();
    expect(newSection(recs, 'f1', 'cakes', 'new')).toEqual({ error: 'that name is taken' });
  });
  test('a drop reorders within a folder and moves between folders', () => {
    const up = dropSection(recs, 'cakes', { folderId: 'f1', beforeSectionId: 'breads' }).result;
    expect('put' in up && names(after(up.put), 'f1')).toEqual(['Cakes', 'Breads']);
    // The "Add section" line of a folder is its end, hidden General and all.
    const over = dropSection(recs, 'breads', { folderId: 'f2', beforeSectionId: endOfFolder('f2') });
    expect(over.before).toBeNull();
    expect('put' in over.result && names(after(over.result.put), 'f2')).toEqual(['General', 'Breads']);
  });
  test('a folder\'s last section is not moved out without asking', () => {
    expect(dropSection(recs, 'gen', { folderId: 'f1', beforeSectionId: null }).result).toEqual({ error: 'a folder keeps its last section' });
  });
});
