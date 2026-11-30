/**
 * The photo import's review and save, free of React Native so it is tested in
 * node: the editable draft a reading becomes, the note it saves as, when Save
 * is allowed, and where the new recipe goes. RecipeImport.tsx is the screen;
 * the phone list (Notes.tsx) and the wide frame (ChefWide.tsx) both save
 * through importedRecord.
 */
import { byRecOrd, defaultNoteTitle, importedRecipeNote, ingredientText, ordBetween, parseRecipeImport, type AnyRec, type PageReading, type Rec } from '@calmind/core';

export type Row = { id: number; qty: string; unit: string; name: string; sub: boolean; unsure: string[] };
export type Line = { id: number; text: string; unsure: string[] };
export type Draft = { title: Line; servings: Line; ingredients: Row[]; steps: Line[]; notes: Line };

let nextId = 1;
export const freshId = () => nextId++;
export const line = (text: string, unsure: string[] = []): Line => ({ id: freshId(), text, unsure });

/** The parsed recipe as the review's editable draft. */
export function draftFrom(readings: (PageReading | null)[]): Draft {
  const r = parseRecipeImport(readings.filter((x): x is PageReading => !!x).map((x) => x.lines));
  return {
    title: line(r.title.text, r.title.unsure),
    servings: line(r.servings?.text ?? '', r.servings?.unsure ?? []),
    ingredients: r.ingredients.map((i) => i.subheader
      ? { id: freshId(), qty: '', unit: '', name: i.text, sub: true, unsure: i.unsure }
      : { id: freshId(), qty: i.qty ?? '', unit: i.unit ?? '', name: i.name, sub: false, unsure: i.unsure }),
    steps: r.steps.map((s) => line(s.text, s.unsure)),
    notes: line(r.notes.map((n) => n.text).join('\n'), r.notes.flatMap((n) => n.unsure)),
  };
}

/** The draft as the note it saves. */
export function noteFromDraft(d: Draft): { title: string; body: string } {
  return importedRecipeNote({
    title: d.title.text,
    servings: d.servings.text,
    ingredients: d.ingredients.map((i) => (i.sub ? i.name : ingredientText(i.qty, i.unit, i.name))),
    steps: d.steps.map((s) => s.text),
    notes: d.notes.text.split('\n'),
  });
}

/** Whether the draft holds anything to save: the same test that let it reach the review. */
export function draftHasText(d: Draft): boolean {
  return !!d.title.text.trim() || d.ingredients.some((r) => !!(r.qty + r.unit + r.name).trim())
    || d.steps.some((s) => !!s.text.trim()) || !!d.notes.text.trim() || !!d.servings.text.trim();
}

export const NO_SECTION = 'Make a recipe folder first — your review stays open until then.';

/**
 * The record a reviewed import saves as: a recipe at the top of `section`,
 * above its first recipe whatever filter the list shows. With no section the
 * caller keeps the review open and shows NO_SECTION.
 */
export function importedRecord(recs: readonly AnyRec[], section: Rec<'section'> | undefined, got: { title: string; body: string }, id: string): Rec<'note'> | null {
  if (!section) return null;
  const first = recs.filter((r): r is Rec<'note'> => r.type === 'note' && !r.deleted && r.payload.sectionId === section.id).sort(byRecOrd)[0];
  return {
    id, type: 'note', updated: 0,
    payload: { title: got.title || defaultNoteTitle(), body: got.body, date: null, folderId: section.payload.folderId, sectionId: section.id, ord: ordBetween(null, first?.payload.ord ?? null), recipe: true, noteType: 'recipe' },
  } as Rec<'note'>;
}

/**
 * Save, once: a second tap while the first save runs (or after it worked) does
 * nothing, so a fast double tap cannot make two recipes. `save` returns an
 * error to show, or null when the recipe is saved.
 */
export function saveOnce(gate: { busy: boolean }, save: () => string | null): string | null | 'busy' {
  if (gate.busy) return 'busy';
  gate.busy = true;
  const err = save();
  if (err) gate.busy = false;
  return err;
}
