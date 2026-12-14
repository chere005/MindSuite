/**
 * The pure half of a folder's sections: which are worth showing, what adding
 * one writes, and where a dragged one lands. Renaming, deleting and moving are
 * core's (`renameSection`, `deleteSection`, `moveSection`).
 */
import {
  SECTION_DEFAULT, byRecOrd, moveSection, ordBetween, sectionNameTaken,
  type AnyRec, type Rec,
} from '@calmind/core';

/** A folder's sections, in stored order. */
export function folderSections(recs: readonly AnyRec[], folderId: string): Rec<'section'>[] {
  return recs
    .filter((r): r is Rec<'section'> => r.type === 'section' && !r.deleted && r.payload.folderId === folderId)
    .sort(byRecOrd);
}

/** Whether these are worth a sub-level: not when the only one is the seeded "General". */
export function hasSubLevel(sections: readonly Rec<'section'>[]): boolean {
  return !(sections.length === 1 && sections[0]!.payload.name === SECTION_DEFAULT);
}

/** A new section, at the top of its folder. Null for a blank name. */
export function newSection(recs: readonly AnyRec[], folderId: string, name: string, id: string): Rec<'section'> | { error: string } | null {
  const clean = name.trim();
  if (clean === '') return null;
  if (sectionNameTaken([...recs], folderId, clean)) return { error: 'that name is taken' };
  const first = folderSections(recs, folderId)[0];
  return { id, type: 'section', updated: 0, payload: { name: clean, folderId, ord: ordBetween(null, first?.payload.ord ?? null) } };
}

/**
 * The drag measures section rows, so each folder's "Add section" line stands in
 * for the end of its folder: that is what makes a folder with no rows a place
 * to drop. This is the id it registers under.
 */
export const endOfFolder = (folderId: string) => `end:${folderId}`;

/** A section dropped at a drag slot: core's move, with that stand-in read as "last". */
export function dropSection(recs: readonly AnyRec[], sectionId: string, slot: { folderId: string; beforeSectionId: string | null }) {
  const before = slot.beforeSectionId === endOfFolder(slot.folderId) ? null : slot.beforeSectionId;
  return { before, result: moveSection([...recs], sectionId, slot.folderId, before) };
}
