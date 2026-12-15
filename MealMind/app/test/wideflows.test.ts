import { describe, expect, test } from 'vitest';
import { shoppingPlan, type AnyRec, type Rec } from '@calmind/core';
import { aisleRuns, buyCount, closeRecipePane, cookPickGroups, filterRows, hitSection, ingredientStates, isTextTarget, NO_SELECTION, pantryGridWidth, pantrySummary, pickedNames, recipeBarActions, readRecipeColumnWidths, recipeColumnLayout, recipeFacts, recipeGroups, groupedNotes, narrowGroups, tableRows, filingSection, selectOnly, shownRecipe, rowSave, selectedLabel, shoppingSummary, stillToBuyHeading, tapRecipe, tickRecipe, whereWent } from '../src/wideflows';

const note = (id: string, title: string, sec: string, fol: string, ord: string, ing: string[], recipe = true): Rec<'note'> => ({
  id, type: 'note', updated: 1,
  payload: { title, body: recipe ? `**Ingredients**\n${ing.map((x) => `- ${x}`).join('\n')}\n\n**Directions**\n1. Cook.` : 'plain', date: null, folderId: fol, sectionId: sec, ord, ...(recipe ? { recipe: true } : {}) },
} as unknown as Rec<'note'>);
const folder = (id: string, ord: string): AnyRec => ({ id, type: 'folder', updated: 1, payload: { name: id, color: '#fff', ord, app: 'notes' } } as unknown as AnyRec);
const section = (id: string, fol: string): AnyRec => ({ id, type: 'section', updated: 1, payload: { name: id, folderId: fol, ord: 'a' } } as unknown as AnyRec);

describe('recipe table', () => {
  const a = note('a', 'Soup', 's1', 'f1', 'a', ['2 cans (14 oz) canned tomatoes', '1 tsp kosher salt']);
  const b = note('b', 'Toast', 's2', 'f2', 'a', ['2 eggs']);
  const c = note('c', 'Memo', 's2', 'f2', 'b', [], false);
  const recs = [folder('f1', 'a'), folder('f2', 'b'), section('s1', 'f1'), section('s2', 'f2'), c, b, a] as AnyRec[];

  test('column widths follow the pane and preserve custom widths across a smaller pane', () => {
    const auto = recipeColumnLayout(700, {});
    expect(auto.column).toEqual({ recipe: 376, ingredients: 112, buy: 128 });
    expect(auto.max.ingredients).toBe(356);
    expect(recipeColumnLayout(700, { ingredients: 192 }).column).toEqual({ recipe: 296, ingredients: 192, buy: 128 });
    expect(recipeColumnLayout(700, { buy: 160 }).column).toEqual({ recipe: 344, ingredients: 112, buy: 160 });

    const saved = readRecipeColumnWidths('{"ingredients":170,"buy":160}');
    expect(recipeColumnLayout(500, saved).column).toEqual({ recipe: 132, ingredients: 170, buy: 114 });
    expect(recipeColumnLayout(900, saved).column).toEqual({ recipe: 486, ...saved });
    expect(readRecipeColumnWidths('{"recipe":0,"ingredients":"wide","buy":135.6,"other":450}')).toEqual({ buy: 136 });
    expect(readRecipeColumnWidths('invalid')).toEqual({});
  });
  test('facts count ingredients and what is still to buy; plain notes have none', () => {
    const facts = recipeFacts([a, b, c], ['kosher salt'], new Map());
    expect(facts.get('a')).toEqual({ ingredients: 2, buy: 1 });
    expect(facts.get('c')).toEqual({ ingredients: 0, buy: null });
  });
  test('a note that becomes a recipe without a body change is counted again', () => {
    const cache = new Map();
    const plain = { ...a, payload: { ...a.payload, recipe: undefined } } as Rec<'note'>;
    expect(recipeFacts([plain], [], cache).get('a')).toEqual({ ingredients: 0, buy: null });
    expect(recipeFacts([a], [], cache).get('a')).toEqual({ ingredients: 2, buy: 2 });
  });
  test('groups run folder by folder, narrow to one folder, keep empty folders', () => {
    const g = recipeGroups([...recs, folder('f3', 'c')], { folderId: null });
    expect(g.map((x) => [x.folder.id, x.notes.map((n) => n.id)])).toEqual([['f1', ['a']], ['f2', ['b', 'c']], ['f3', []]]);
    expect(groupedNotes(g).map((n) => n.id)).toEqual(['a', 'b', 'c']);
    expect(recipeGroups(recs, { folderId: 'f2' }).map((x) => x.folder.id)).toEqual(['f2']);
  });
  test('a note outside every recipe folder is not listed; shut folders hide their rows only', () => {
    const stray = note('z', 'Stray', 'sx', 'fx', 'a', ['1 egg']);
    const g = recipeGroups([...recs, stray], { folderId: null });
    expect(groupedNotes(g).map((n) => n.id)).not.toContain('z');
    const shown = (folders: string[]) => tableRows(g, { folders: new Set(folders), sections: new Set() })
      .flatMap((r) => (r.kind === 'recipe' ? [r.note.id] : []));
    expect(shown(['f1'])).toEqual(['b', 'c']);
    expect(shown([])).toEqual(['a', 'b', 'c']);
  });
  test('tags are per line; the pane count is the table count (one function)', () => {
    const lines = ['1 tsp kosher salt', '2 tsp kosher salt', '2 eggs', 'For the sauce:'];
    const st = ingredientStates(lines, ['eggs']);
    // Both salt lines are tagged To buy; eggs are In pantry; the subheader is neither.
    expect(st.map((x) => [x.heading, x.have])).toEqual([[false, false], [false, false], [false, true], [true, false]]);
    // The count combines the two salt lines into one row, and is what the table shows.
    const note1 = note('r', 'R', 's', 'f', 'a', ['1 tsp kosher salt', '2 tsp kosher salt', '2 eggs']);
    const table = recipeFacts([note1], ['eggs'], new Map()).get('r');
    expect(table).toEqual({ ingredients: 3, buy: 1 });
    expect(buyCount(lines, ['eggs'])).toBe(table!.buy);
    expect(stillToBuyHeading(table!.buy!, 3)).toBe('Ingredients · 1 still to buy');
    expect(stillToBuyHeading(0, 3)).toBe('Ingredients · 3, all in your pantry');
  });
});

describe('sections under a folder', () => {
  const named = (id: string, name: string, fol: string, ord: string): AnyRec => ({ id, type: 'section', updated: 1, payload: { name, folderId: fol, ord } } as unknown as AnyRec);
  // Stored out of order, so the order asserted is the records' `ord`, not the array's.
  const recs: AnyRec[] = [
    folder('f1', 'a'), folder('f2', 'b'), folder('f3', 'c'),
    named('mains', 'Mains', 'f1', 'b'), named('gen1', 'General', 'f1', 'a'), named('empty', 'Desserts', 'f1', 'c'),
    named('gen2', 'General', 'f2', 'a'), named('only', 'Breads', 'f3', 'a'),
    note('m2', 'Stew', 'mains', 'f1', 'b', []), note('m1', 'Roast', 'mains', 'f1', 'a', []),
    note('g1', 'Stock', 'gen1', 'f1', 'a', []), note('t', 'Toast', 'gen2', 'f2', 'a', []), note('r', 'Rye', 'only', 'f3', 'a', []),
  ];
  const groups = recipeGroups(recs, { folderId: null });
  const none = { folders: new Set<string>(), sections: new Set<string>() };
  const lines = (rows: ReturnType<typeof tableRows>) => rows.map((r) => (
    r.kind === 'folder' ? `F ${r.folder.id} ${r.count}` : r.kind === 'section' ? `S ${r.section.id} ${r.count}` : `  ${r.note.id}`));

  test('sections keep their order and empty ones stay; a sole General is no sub-level', () => {
    expect(groups.map((g) => [g.folder.id, g.sections.map((x) => x.section.id), g.notes.map((n) => n.id)])).toEqual([
      ['f1', ['gen1', 'mains', 'empty'], ['g1', 'm1', 'm2']],
      ['f2', [], ['t']],
      // A lone section with a name of its own is still shown.
      ['f3', ['only'], ['r']],
    ]);
    expect(lines(tableRows(groups, none))).toEqual([
      'F f1 3', 'S gen1 1', '  g1', 'S mains 2', '  m1', '  m2', 'S empty 0',
      'F f2 1', '  t',
      'F f3 1', 'S only 1', '  r',
    ]);
  });
  test('a shut section hides its recipes; a hidden General cannot hide any', () => {
    const shut = { folders: new Set(['f3']), sections: new Set(['mains', 'gen2']) };
    expect(lines(tableRows(groups, shut))).toEqual([
      'F f1 3', 'S gen1 1', '  g1', 'S mains 2', 'S empty 0',
      'F f2 1', '  t',
      'F f3 1',
    ]);
  });
  test('narrowing to a section shows it alone, open whatever was shut', () => {
    const got = narrowGroups(groups, 'f1', 'mains');
    expect(got.section?.id).toBe('mains');
    const shut = { folders: new Set(['f1']), sections: new Set(['mains']) };
    expect(lines(tableRows(got.groups, shut, true))).toEqual(['F f1 2', 'S mains 2', '  m1', '  m2']);
  });
  test('a section that is gone, or hidden, narrows to the folder instead', () => {
    for (const sid of ['deleted', 'gen2']) {
      const got = narrowGroups(groups, 'f2', sid);
      expect(got.section).toBeNull();
      expect(got.groups.map((g) => g.folder.id)).toEqual(['f2']);
    }
    expect(narrowGroups(groups, null, null).groups).toHaveLength(3);
  });
  test('a new recipe is filed in the section narrowed to, else the folder\'s first', () => {
    expect(filingSection(recs, 'f1', narrowGroups(groups, 'f1', 'empty').section)?.id).toBe('empty');
    expect(filingSection(recs, 'f1', null)?.id).toBe('gen1');
    expect(filingSection(recs, 'f3', null)?.id).toBe('only');
    expect(filingSection(recs, null, null)?.id).toBe('gen1');
    expect(filingSection([], null, null)).toBeUndefined();
  });
});

describe('search, row saves and Esc', () => {
  const folder = (id: string, flag: 'shopping' | 'pantry'): AnyRec => ({ id, type: 'folder', updated: 1, payload: { name: flag, color: '#fff', ord: 'a', app: 'reminders', [flag]: true } } as unknown as AnyRec);
  const rem = (id: string, fol: string, text: string): Rec<'reminder'> => ({ id, type: 'reminder', updated: 1, payload: { text, due: null, time: null, done: false, repeat: null, folderId: fol, sectionId: 's', indent: 0, ord: 'a' } } as unknown as Rec<'reminder'>);
  test('a reminder is labelled by its folder flag', () => {
    const recs = [folder('fs', 'shopping'), folder('fp', 'pantry'), rem('a', 'fs', 'milk'), rem('b', 'fp', 'rice')];
    expect(hitSection(recs, 'a')).toBe('shopping');
    expect(hitSection(recs, 'b')).toBe('pantry');
  });
  test('an untouched field writes nothing; a change builds on the LIVE record', () => {
    const live = rem('a', 'fs', 'milk (changed elsewhere)');
    expect(rowSave(live, null)).toEqual({ kind: 'none' });
    expect(rowSave(live, '  ')).toEqual({ kind: 'del' });
    expect(rowSave(live, 'milk (changed elsewhere)')).toEqual({ kind: 'none' });
    const w = rowSave({ ...live, payload: { ...live.payload, done: true } }, '2 milk');
    expect(w.kind === 'put' && w.rec.payload).toMatchObject({ text: '2 milk', done: true });
  });
  test('text fields are recognised', () => {
    expect(isTextTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isTextTarget({ tagName: 'textarea' })).toBe(true);
    expect(isTextTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isTextTarget({ tagName: 'DIV' })).toBe(false);
    expect(isTextTarget(null)).toBe(false);
  });
});

describe('lists', () => {
  test('aisle runs keep stored order inside an aisle', () => {
    const runs = aisleRuns([{ text: 'milk' }, { text: 'apples' }, { text: 'butter' }, { text: 'cream' }]);
    expect(runs).toEqual([
      { aisle: 'Produce', rows: [{ text: 'apples' }] },
      { aisle: 'Dairy & Eggs', rows: [{ text: 'milk' }, { text: 'butter' }, { text: 'cream' }] },
    ]);
  });
  test('find, summaries and the picked tray', () => {
    expect(filterRows([{ text: 'Soy sauce' }, { text: 'rice' }], ' SOY ').map((r) => r.text)).toEqual(['Soy sauce']);
    expect(shoppingSummary(11, 4)).toBe('11 items · 4 in your cart · in aisle order');
    expect(shoppingSummary(1, 0)).toBe('1 item · in aisle order');
    expect(pantrySummary(20)).toBe('20 things you have · in aisle order');
    expect(pickedNames(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C and 2 more');
  });
  test('pantry grid: only the used aisle tracks, at the same width, so it can be centred', () => {
    const fits = (w: number) => Math.floor((w + 28) / (210 + 28));
    // 1720 px fits 7 tracks of 221.7 px; 6 aisles use 6 of them.
    const w6 = pantryGridWidth(1720, 6)!;
    expect(w6).toBeCloseTo(6 * ((1720 - 6 * 28) / 7) + 5 * 28 + 0.5, 5);
    expect(fits(w6)).toBe(6);
    // Every under-filled case caps to a width auto-fill fills exactly.
    for (const avail of [300, 476, 920, 1200, 1720, 2400]) {
      for (let g = 1; g < fits(avail); g++) expect(fits(pantryGridWidth(avail, g)!)).toBe(g);
    }
    // Aisles fill the row, nothing measured, or nothing to show: full width.
    expect(pantryGridWidth(1720, 7)).toBeNull();
    expect(pantryGridWidth(1720, 12)).toBeNull();
    expect(pantryGridWidth(0, 3)).toBeNull();
    expect(pantryGridWidth(920, 0)).toBeNull();
  });
  test('where it went', () => {
    const plan = shoppingPlan([{ title: 'A', ingredients: ['1 tsp kosher salt', '3 cloves garlic'] }, { title: 'B', ingredients: ['3 cloves garlic'] }], ['kosher salt'], []);
    const w = whereWent(plan, 3);
    expect(w).toMatchObject({ total: 3, toBuy: 1, covered: 1, combined: 1 });
  });
});

describe('choosing recipes: a tap selects one, a tick adds to the set', () => {
  test('a plain tap replaces the set with that one recipe and shows it', () => {
    const one = tapRecipe(NO_SELECTION, 'a');
    expect(one).toEqual({ picked: ['a'], openId: 'a' });
    expect(shownRecipe(one)).toBe('a');
    // Like a file list: a tap on another row, or on one of several ticked, is that one alone.
    expect(tapRecipe(one, 'b')).toEqual({ picked: ['b'], openId: 'b' });
    expect(tapRecipe({ picked: ['a', 'b', 'c'], openId: 'a' }, 'b')).toEqual({ picked: ['b'], openId: 'b' });
  });
  test('tapping the only selected row again deselects; with its pane closed it shows it', () => {
    expect(tapRecipe(selectOnly('a'), 'a')).toEqual(NO_SELECTION);
    expect(tapRecipe({ picked: ['a'], openId: null }, 'a')).toEqual(selectOnly('a'));
  });
  test('a tick adds to the set and never opens the pane', () => {
    const two = tickRecipe(selectOnly('a'), 'b');
    expect(two.picked).toEqual(['a', 'b']);
    expect(shownRecipe(two)).toBe('a');
    // Ticks are for the shopping list: a first tick selects, the bar comes up, no pane.
    const ticked = tickRecipe(NO_SELECTION, 'c');
    expect(ticked.picked).toEqual(['c']);
    expect(shownRecipe(ticked)).toBeNull();
    // Unticking the shown one closes the pane; the rest stay ticked.
    const noA = tickRecipe(two, 'a');
    expect(noA.picked).toEqual(['b']);
    expect(shownRecipe(noA)).toBeNull();
  });
  test('the pane follows the set when it is cleared or pruned elsewhere', () => {
    expect(shownRecipe({ picked: [], openId: 'a' })).toBeNull();
    expect(shownRecipe({ picked: ['b', 'c'], openId: 'a' })).toBeNull();
    expect(shownRecipe({ picked: ['b', 'a'], openId: 'a' })).toBe('a');
  });
  test('closing the pane keeps the selection, one or several, so the bar stays', () => {
    expect(closeRecipePane({ picked: ['a', 'b'], openId: 'a' })).toEqual({ picked: ['a', 'b'], openId: null });
    expect(closeRecipePane(selectOnly('a'))).toEqual({ picked: ['a'], openId: null });
  });
  test('the bar: Cook and Add for one, Make shopping list for several, never Cook these', () => {
    expect(recipeBarActions(0)).toEqual([]);
    expect(recipeBarActions(1).map((a) => [a.id, a.label, a.primary])).toEqual([['cook', 'Cook', true], ['shop', 'Add to shopping list', false]]);
    expect(recipeBarActions(3).map((a) => [a.id, a.label, a.primary])).toEqual([['shop', 'Make shopping list', true]]);
    for (const n of [1, 2, 5]) expect(recipeBarActions(n).some((a) => /these/i.test(a.label))).toBe(false);
    expect(selectedLabel(1)).toBe('1 selected');
  });
});

describe('Cook: + Add a recipe', () => {
  const a = note('a', 'Tomato soup', 's1', 'f1', 'a', ['1 can tomatoes']);
  const b = note('b', 'Toast', 's2', 'f2', 'a', ['2 eggs']);
  const c = note('c', 'Memo', 's2', 'f2', 'b', [], false);
  const d = note('d', 'Pea soup', 's2', 'f2', 'c', ['peas']);
  const recs = [folder('f1', 'a'), folder('f2', 'b'), folder('f3', 'c'), section('s1', 'f1'), section('s2', 'f2'), a, b, c, d] as AnyRec[];
  const groups = recipeGroups(recs, { folderId: null });
  const ids = (g: ReturnType<typeof cookPickGroups>) => g.map((x) => [x.folder.id, x.notes.map((n) => n.id)]);
  test('recipe cards only, folder by folder, not the ones already cooking; empty folders drop', () => {
    expect(ids(cookPickGroups(groups, '', []))).toEqual([['f1', ['a']], ['f2', ['b', 'd']]]);
    expect(ids(cookPickGroups(groups, '', ['a']))).toEqual([['f2', ['b', 'd']]]);
  });
  test('the search is a case-insensitive title match', () => {
    expect(ids(cookPickGroups(groups, '  SOUP ', []))).toEqual([['f1', ['a']], ['f2', ['d']]]);
    expect(cookPickGroups(groups, 'nothing like it', [])).toEqual([]);
  });
});
