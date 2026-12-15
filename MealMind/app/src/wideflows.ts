/**
 * The pure half of MealMind's desktop-size layout: what the recipe table, the
 * recipe pane, the review pane and the aisle columns SAY, worked out from the
 * records so the screens in `src/wide/` stay plumbing and a test can read it.
 *
 * Nothing here matches, combines or files an ingredient: that is core's
 * (`recipeStillToBuy`, `shoppingPlan`, `ingredientAisle`).
 */
import {
  AISLES, byRecOrd, ingredientAisle, ingredientParts, isRecipeNote, isSubheader, recipeStillToBuy,
  type Aisle, type AnyRec, type Rec,
} from '@calmind/core';
import { ingredientsOf } from './addToShopping';
import type { Plan } from './chefflows';
import { hasSubLevel } from './sectionflows';
import { fitColumnWidths } from './wide/fitColumnWidths';

export const RECIPE_TABLE = {
  padding: 24,
  pickWidth: 36,
  defaultWidths: { ingredients: 112, buy: 128 },
  minimum: { recipe: 132, ingredients: 94, buy: 104 },
} as const;
export type RecipeColumn = keyof typeof RECIPE_TABLE.defaultWidths;
export type RecipeColumnWidths = Partial<Record<RecipeColumn, number>>;

export function readRecipeColumnWidths(json: string | null): RecipeColumnWidths {
  try {
    const value: unknown = JSON.parse(json ?? 'null');
    if (value === null || typeof value !== 'object') return {};
    const keys = Object.keys(RECIPE_TABLE.defaultWidths) as RecipeColumn[];
    return Object.fromEntries(keys.flatMap((key) => {
      const width = (value as Record<string, unknown>)[key];
      return typeof width === 'number' && Number.isFinite(width) && width > 0 ? [[key, Math.round(width)]] : [];
    }));
  } catch { return {}; }
}

/** Fit the saved widths to this pane. An automatic Recipe column uses the space left by the count columns. */
export function recipeColumnLayout(paneWidth: number, saved: RecipeColumnWidths) {
  const { minimum: min, defaultWidths, padding, pickWidth } = RECIPE_TABLE;
  const room = Math.max(min.recipe + min.ingredients + min.buy, Math.floor(paneWidth) - 2 * padding - pickWidth);
  const { widths, free } = fitColumnWidths<RecipeColumn | 'recipe'>(room, [
    { key: 'recipe', min: min.recipe, preferred: min.recipe },
    { key: 'ingredients', min: min.ingredients, preferred: saved.ingredients ?? defaultWidths.ingredients },
    { key: 'buy', min: min.buy, preferred: saved.buy ?? defaultWidths.buy },
  ]);
  return {
    column: { ...widths, recipe: widths.recipe + free },
    max: { ingredients: room - widths.recipe - widths.buy, buy: room - widths.recipe - widths.ingredients },
  };
}

/** What the recipe table shows per recipe. `buy` is null for a note that is
 *  not a recipe (it has no ingredients to count). */
export type RecipeFact = { ingredients: number; buy: number | null };
export type FactCache = Map<string, { body: string; flags: string; key: string; fact: RecipeFact }>;

/**
 * The ingredient count and the still-to-buy count for every recipe, cached by
 * (body, recipe flags, pantry): the table re-renders on every edit of every
 * record and must not re-parse the cookbook for it. The flags are in the key
 * because a note can become a recipe without its body changing.
 */
export function recipeFacts(notes: readonly Rec<'note'>[], pantry: readonly string[], cache: FactCache): Map<string, RecipeFact> {
  const key = pantry.join('\u0001');
  const out = new Map<string, RecipeFact>();
  const live = new Set<string>();
  for (const n of notes) {
    live.add(n.id);
    const flags = `${n.payload.recipe} ${n.payload.noteType}`;
    const hit = cache.get(n.id);
    if (hit && hit.body === n.payload.body && hit.flags === flags && hit.key === key) { out.set(n.id, hit.fact); continue; }
    let fact: RecipeFact;
    if (isRecipeNote(n.payload)) {
      const lines = ingredientsOf(n);
      fact = { ingredients: lines.filter((l) => l.trim() !== '' && !isSubheader(l.trim())).length, buy: buyCount(lines, pantry) };
    } else {
      fact = { ingredients: 0, buy: null };
    }
    cache.set(n.id, { body: n.payload.body, flags, key, fact });
    out.set(n.id, fact);
  }
  for (const id of [...cache.keys()]) if (!live.has(id)) cache.delete(id);
  return out;
}

/** The recipe folders (notes app, not the shopping list's), in stored order. */
export function recipeFolders(recs: readonly AnyRec[]): Rec<'folder'>[] {
  return recs
    .filter((r): r is Rec<'folder'> => r.type === 'folder' && !r.deleted && (r.payload.app ?? 'reminders') === 'notes' && !r.payload.shopping && !r.payload.pantry)
    .sort(byRecOrd);
}

/** One section of a folder's block, with its recipes in stored order. */
export type RecipeSection = { section: Rec<'section'>; notes: Rec<'note'>[] };

/**
 * One folder's block in the recipe table: its recipes in reading order, and the
 * sections that sit under it. `sections` is empty when there is no sub-level to
 * show: a folder whose only section is the seeded "General".
 */
export type RecipeGroup = { folder: Rec<'folder'>; notes: Rec<'note'>[]; sections: RecipeSection[] };

/**
 * The table's folder blocks, in the phone's order (stored folder order; each
 * folder's notes section by section, in stored order). `folderId` narrows to
 * one folder. Empty folders and sections keep their place, as on the phone; a
 * note that is in no recipe folder's section is not listed, as on the phone.
 */
export function recipeGroups(recs: readonly AnyRec[], opts: { folderId: string | null }): RecipeGroup[] {
  const folders = recipeFolders(recs).filter((f) => opts.folderId === null || f.id === opts.folderId);
  const sections = recs.filter((r): r is Rec<'section'> => r.type === 'section' && !r.deleted).sort(byRecOrd);
  const notes = recs.filter((r): r is Rec<'note'> => r.type === 'note' && !r.deleted).sort(byRecOrd);
  return folders.map((folder) => {
    const subs = sections
      .filter((section) => section.payload.folderId === folder.id)
      .map((section) => ({ section, notes: notes.filter((n) => n.payload.sectionId === section.id) }));
    return { folder, notes: subs.flatMap((x) => x.notes), sections: hasSubLevel(subs.map((x) => x.section)) ? subs : [] };
  });
}

/**
 * The blocks the table is narrowed to: one section (under its folder), else one
 * folder, else all of them. `section` is the one narrowed to; a section that is
 * gone, or no longer shown as a sub-level, narrows to `folderId` instead.
 */
export function narrowGroups(groups: readonly RecipeGroup[], folderId: string | null, sectionId: string | null): { groups: RecipeGroup[]; section: Rec<'section'> | null } {
  for (const g of groups) {
    const hit = g.sections.find((x) => x.section.id === sectionId);
    if (hit) return { groups: [{ folder: g.folder, notes: hit.notes, sections: [hit] }], section: hit.section };
  }
  return { groups: groups.filter((g) => folderId === null || g.folder.id === folderId), section: null };
}

/** The notes the groups hold, flat, in table order. */
export function groupedNotes(groups: readonly RecipeGroup[]): Rec<'note'>[] {
  return groups.flatMap((g) => g.notes);
}

export type TableRow =
  | { kind: 'folder'; folder: Rec<'folder'>; count: number; open: boolean }
  | { kind: 'section'; section: Rec<'section'>; count: number; open: boolean }
  | { kind: 'recipe'; note: Rec<'note'>; inSection: boolean };

/**
 * The table, top to bottom. A shut folder hides everything under it and a shut
 * section its recipes. A folder with no sub-level lists its recipes directly,
 * whatever was shut on its hidden section. `pinned` (narrowed to one section)
 * draws everything open: what was asked for is never folded away.
 */
export function tableRows(groups: readonly RecipeGroup[], shut: { folders: ReadonlySet<string>; sections: ReadonlySet<string> }, pinned = false): TableRow[] {
  const out: TableRow[] = [];
  for (const { folder, notes, sections } of groups) {
    const folderOpen = pinned || !shut.folders.has(folder.id);
    out.push({ kind: 'folder', folder, count: notes.length, open: folderOpen });
    if (!folderOpen) continue;
    if (sections.length === 0) {
      for (const note of notes) out.push({ kind: 'recipe', note, inSection: false });
      continue;
    }
    for (const { section, notes: inside } of sections) {
      const open = pinned || !shut.sections.has(section.id);
      out.push({ kind: 'section', section, count: inside.length, open });
      if (open) for (const note of inside) out.push({ kind: 'recipe', note, inSection: true });
    }
  }
  return out;
}

/** Where a recipe made now is filed: the section narrowed to, else the first
 *  section of the folder shown (the first folder's when all are shown). */
export function filingSection(recs: readonly AnyRec[], folderId: string | null, narrowed: Rec<'section'> | null): Rec<'section'> | undefined {
  if (narrowed) return narrowed;
  const fid = folderId ?? recipeFolders(recs)[0]?.id;
  return recs.filter((r): r is Rec<'section'> => r.type === 'section' && !r.deleted && r.payload.folderId === fid).sort(byRecOrd)[0];
}

/** "To buy" / "In pantry" for one ingredient line; a subheader is neither. */
export type IngredientState = { text: string; heading: boolean; have: boolean };

/**
 * Each ingredient line of a recipe, tagged by core's shopping rule: a line is
 * "In pantry" when buying just that line would add nothing. Tags are PER LINE,
 * so an ingredient repeated in a recipe is tagged on each line.
 */
export function ingredientStates(ingredients: readonly string[], pantry: readonly string[]): IngredientState[] {
  return ingredients
    .map((t) => t.trim())
    .filter((t) => t !== '')
    .map((t) => (isSubheader(t)
      ? { text: t.replace(/:$/, ''), heading: true, have: false }
      : { text: t, heading: false, have: recipeStillToBuy([t], pantry) === 0 }));
}

/**
 * The recipe's "N still to buy", for the table AND the pane: core's
 * `recipeStillToBuy`, which counts what shopping would write, with a repeated
 * ingredient combined into one row. The per-line tags can show more "To buy"
 * lines than this number (two lines of salt are two tags and one row); the
 * count is the same everywhere.
 */
export function buyCount(ingredients: readonly string[], pantry: readonly string[]): number {
  return recipeStillToBuy(ingredients, pantry);
}

/** "Ingredients · 2 still to buy" for the recipe pane's heading. */
export function stillToBuyHeading(buy: number, lines: number): string {
  return buy === 0 ? `Ingredients · ${lines}, all in your pantry` : `Ingredients · ${buy} still to buy`;
}

/** "Where the 22 went": to buy, covered by the pantry, and combined. */
export function whereWent(plan: Plan, ingredients: number): { total: number; toBuy: number; covered: number; combined: number } {
  return { total: ingredients, toBuy: plan.toBuy.length, covered: plan.inPantry.length, combined: plan.combined };
}

/** The aisle a list row belongs to, from the same two things core files by. */
export function aisleOfRow(text: string): Aisle {
  const p = ingredientParts(text);
  return ingredientAisle(p.name || text, p.unit);
}

/** Rows grouped under their aisle, aisles in walking order, rows keeping their
 *  stored order inside one. */
export function aisleRuns<T extends { text: string }>(rows: readonly T[]): { aisle: Aisle; rows: T[] }[] {
  const by = new Map<Aisle, T[]>();
  for (const r of rows) {
    const a = aisleOfRow(r.text);
    const list = by.get(a);
    if (list) list.push(r); else by.set(a, [r]);
  }
  return AISLES.filter((a) => by.has(a)).map((aisle) => ({ aisle, rows: by.get(aisle)! }));
}

/**
 * The pantry's aisle grid is `repeat(auto-fill, minmax(min, 1fr))` across the
 * pane. With fewer aisles than the tracks that fit, the spare tracks stay empty
 * and the columns sit left beside a dead strip; this is the width of just the
 * used tracks, at the same track width, so the grid can be capped to it and
 * centred (the owner, 2026-11-21: narrower things are centred). null = the
 * aisles fill the row (or nothing is measured yet): leave the grid full width.
 * Capped to this width, auto-fill finds exactly `groups` tracks again; the half
 * pixel over keeps a browser's rounding from dropping one (a whole extra track
 * would need hundreds of them).
 */
export function pantryGridWidth(avail: number, groups: number, min = 210, gap = 28): number | null {
  if (!(avail > 0) || groups <= 0) return null;
  const tracks = Math.max(1, Math.floor((avail + gap) / (min + gap)));
  if (groups >= tracks) return null;
  const track = (avail - (tracks - 1) * gap) / tracks;
  return groups * track + (groups - 1) * gap + 0.5;
}

/** The pantry's "Find in pantry" filter: a case-insensitive substring of the row. */
export function filterRows<T extends { text: string }>(rows: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  return q === '' ? [...rows] : rows.filter((r) => r.text.toLowerCase().includes(q));
}

/** The shopping header's second line: "11 items · 4 in your cart · in aisle order". */
export function shoppingSummary(total: number, inCart: number): string {
  const items = `${total} ${total === 1 ? 'item' : 'items'}`;
  return inCart > 0 ? `${items} · ${inCart} in your cart · in aisle order` : `${items} · in aisle order`;
}

/** The pantry header's second line: "20 things you have · in aisle order". */
export function pantrySummary(total: number): string {
  return `${total} ${total === 1 ? 'thing' : 'things'} you have · in aisle order`;
}

/** The tray's list of picked names, cut at `max` with "and N more". */
export function pickedNames(titles: readonly string[], max = 3): string {
  if (titles.length <= max) return titles.join(', ');
  return `${titles.slice(0, max).join(', ')} and ${titles.length - max} more`;
}

/** Which list a reminder record belongs to, by its folder's flag. */
export function hitSection(recs: readonly AnyRec[], id: string): 'shopping' | 'pantry' {
  const row = recs.find((r) => r.id === id && r.type === 'reminder') as Rec<'reminder'> | undefined;
  const folder = row ? recs.find((r) => r.id === row.payload.folderId && r.type === 'folder') as Rec<'folder'> | undefined : undefined;
  return folder?.payload.pantry === true ? 'pantry' : 'shopping';
}

/**
 * What saving the shopping row's pane does. `typed` is null until the person
 * changes the text, and then nothing is written: a stale field must never
 * overwrite a row another device just changed. An emptied field deletes the
 * row, as on the phone. The put is built on the LIVE record.
 */
export type RowSave = { kind: 'none' } | { kind: 'del' } | { kind: 'put'; rec: Rec<'reminder'> };
export function rowSave(live: Rec<'reminder'>, typed: string | null): RowSave {
  if (typed === null) return { kind: 'none' };
  const text = typed.trim();
  if (text === '') return { kind: 'del' };
  if (text === live.payload.text) return { kind: 'none' };
  return { kind: 'put', rec: { ...live, payload: { ...live.payload, text } } };
}

/** Is this event target somewhere text is typed? */
export function isTextTarget(t: unknown): boolean {
  const el = t as { tagName?: string; isContentEditable?: boolean } | null;
  const tag = el?.tagName?.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable === true;
}

/* ── Choosing recipes: tap selects one, a tick adds to the set ─────────── */

/**
 * The recipe table's selection: `picked` is the set (what a shopping list is
 * made from, shared with the phone through the session), `openId` the recipe
 * the detail pane was last asked to show. The owner, 2026-11-21: "tapping on a
 * thing should be the equivalent of selecting one thing where it just brings
 * up the buttons like acctmind does" — so a tap needs no tick box, and the
 * ticks stay what they are for: picking several for the grocery list.
 */
export type RecipeSel = { picked: readonly string[]; openId: string | null };

export const NO_SELECTION: RecipeSel = { picked: [], openId: null };

/** Just this one recipe, selected and shown (a tap, a search hit, leaving the
 *  editor, a duplicate just made). */
export function selectOnly(id: string): RecipeSel {
  return { picked: [id], openId: id };
}

/**
 * A plain tap on a row, as in a file list: it REPLACES the set with that one
 * recipe, whatever was ticked, and shows it; tapping the row that is already
 * the whole selection, and showing, deselects it.
 */
export function tapRecipe(sel: RecipeSel, id: string): RecipeSel {
  if (sel.picked.length === 1 && sel.picked[0] === id && sel.openId === id) return NO_SELECTION;
  return selectOnly(id);
}

/** A tick: in or out of the set, the rest left alone. It never opens the pane
 *  (ticks are for the shopping list, as before); the bar answers to it. */
export function tickRecipe(sel: RecipeSel, id: string): RecipeSel {
  const picked = sel.picked.includes(id) ? sel.picked.filter((x) => x !== id) : [...sel.picked, id];
  return { picked, openId: sel.openId };
}

/**
 * The recipe the detail pane shows: the one last tapped, while it is still in
 * the set. Read off the set so the two cannot disagree — unticking it, or a
 * selection cleared or pruned elsewhere (the phone, a Review that wrote its
 * list), closes the pane by itself.
 */
export function shownRecipe(sel: RecipeSel): string | null {
  return sel.openId !== null && sel.picked.includes(sel.openId) ? sel.openId : null;
}

/**
 * The pane's ✕, or the backdrop when the pane opens OVER the table (a window
 * under 1180 px): the pane closes and the selection stays, so the bar under it
 * is still there to use. Deselecting is Clear, Esc or a second tap.
 */
export function closeRecipePane(sel: RecipeSel): RecipeSel {
  return { picked: sel.picked, openId: null };
}

/** What the bar at the foot offers. One recipe: Cook (primary) and Add to
 *  shopping list; several: Make shopping list. Never "Cook these" — cooking is
 *  one recipe, and another is added from inside Cook. Clear is always there. */
export type RecipeBarAction = { id: 'cook' | 'shop'; label: string; primary: boolean };
export function recipeBarActions(count: number): RecipeBarAction[] {
  if (count === 1) return [{ id: 'cook', label: 'Cook', primary: true }, { id: 'shop', label: 'Add to shopping list', primary: false }];
  if (count > 1) return [{ id: 'shop', label: 'Make shopping list', primary: true }];
  return [];
}

/** The bar's two lines: "1 selected" / "3 selected", then the names. */
export function selectedLabel(count: number): string {
  return `${count} selected`;
}

/**
 * The recipes Cook's "+ Add a recipe" offers, folder by folder as the table
 * groups them: recipe cards only (a plain note has no steps to cook), not the
 * ones already on the stove, narrowed by a case-insensitive title search.
 * Folders left with nothing are dropped.
 */
export function cookPickGroups(groups: readonly RecipeGroup[], query: string, cooking: readonly string[]): Pick<RecipeGroup, 'folder' | 'notes'>[] {
  const q = query.trim().toLowerCase();
  const on = new Set(cooking);
  return groups
    .map((g) => ({
      folder: g.folder,
      notes: g.notes.filter((n) => isRecipeNote(n.payload) && !on.has(n.id) && (q === '' || n.payload.title.toLowerCase().includes(q))),
    }))
    .filter((g) => g.notes.length > 0);
}
