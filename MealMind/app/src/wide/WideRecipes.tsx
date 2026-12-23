/** Recipes and Meal Planning share a table. Only the planner has ticks,
 * pantry counts, and the actions for the chosen recipes. */
import { useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, type PressableStateCallbackType, View } from 'react-native';
import { Text } from '../Typography';
import { useFolds } from '../folds';
import { Chevron } from '../components/Chevron';
import { themed, T } from '../theme';
import { Pill, Scroll } from '../ui';
import { TickBox, okColor } from '../components/chefui';
import { useListText, useMark } from '../listlayout';
import { toBuyLabel } from '../chefflows';
import {
  RECIPE_TABLE, canMakeGroups, groupedNotes, pickedNames, readRecipeColumnWidths, recipeBarActions, recipeColumnLayout, selectedLabel, tableRows,
  type RecipeColumn, type RecipeColumnWidths, type RecipeFact, type RecipeGroup,
} from '../wideflows';
import { ColumnGrip } from './ColumnGrip';
import { PaneHead } from './parts';

export type WideRecipesProps = {
  title: string;
  groups: RecipeGroup[];
  /** Narrowed to one section: its headers do not fold. */
  pinned: boolean;
  facts: ReadonlyMap<string, RecipeFact>;
  planning: boolean;
  picked: readonly string[];
  /** The recipe the detail pane shows, independent of the shopping list. */
  shownId: string | null;
  onNew: () => void;
  /** Import a recipe from a photo (the review sheet). */
  onImport: () => void;
  /** The tick: in or out of the set. */
  onTick: (id: string) => void;
  /** The row opens or closes the recipe. */
  onTap: (id: string) => void;
  onClear: () => void;
  /** Cook the one selected recipe. */
  onCook: () => void;
  /** The selected recipes to the Review (one or several). */
  onShop: () => void;
  pickedTitles: string[];
};

const WIDTHS_KEY = 'mealmind.recipeColumns';

function loadColumnWidths(): RecipeColumnWidths {
  if (Platform.OS !== 'web') return {};
  try { return readRecipeColumnWidths(localStorage.getItem(WIDTHS_KEY)); } catch { return {}; }
}

export function WideRecipes(p: WideRecipesProps) {
  const list = useListText();
  const circle = useMark('circle');
  // The circle's centre is 19 into its column, under the section's arrow; its target reaches 50 by 38, as the large box's
  // did, and not into the name.
  const markLeft = 19 - circle.size / 2;
  const mark = {
    size: circle.size, raise: circle.raise, left: markLeft, right: RECIPE_TABLE.pickWidth - markLeft - circle.size,
    slop: { top: (38 - circle.size) / 2, bottom: (38 - circle.size) / 2, left: 50 - RECIPE_TABLE.pickWidth, right: 0 },
  };
  const [canMake, setCanMake] = useState(false);
  const [paneWidth, setPaneWidth] = useState(0);
  const [preferred, setPreferred] = useState(loadColumnWidths);
  const layout = Platform.OS === 'web' && paneWidth > 0 ? recipeColumnLayout(paneWidth, preferred, p.planning) : null;
  const resize = (key: RecipeColumn, width: number | null) => {
    const next = { ...preferred };
    if (width === null) delete next[key];
    else next[key] = width;
    setPreferred(next);
    try { localStorage.setItem(WIDTHS_KEY, JSON.stringify(next)); } catch { /* View preferences may be unavailable. */ }
  };
  const size = {
    recipe: layout ? { width: layout.column.recipe } : s.fillName,
    ingredients: { width: layout?.column.ingredients ?? RECIPE_TABLE.defaultWidths.ingredients },
    buy: { width: layout?.column.buy ?? RECIPE_TABLE.defaultWidths.buy },
  };
  const grip = (key: RecipeColumn, label: string) => layout && (
    <ColumnGrip label={label} testID={`recipe-resize-${key}`}
      width={layout.column[key]} min={RECIPE_TABLE.minimum[key]} max={layout.max[key]}
      lineColor={T.muted} activeColor={T.accent} onChange={(width) => resize(key, width)} />
  );
  const pickedSet = new Set(p.picked);
  // The phone's fold state, same keys: what is shut there is shut here.
  const folderFolds = useFolds('calmind.foldedFolders.notes');
  const sectionFolds = useFolds('calmind.folded.notes');
  const filtered = p.planning && canMake;
  const groups = filtered ? canMakeGroups(p.groups, p.facts) : p.groups;
  const rows = tableRows(groups, { folders: folderFolds.shut, sections: sectionFolds.shut }, p.pinned);
  const total = groupedNotes(groups).length;
  const folderIds = groups.map((g) => g.folder.id);
  const sectionIds = groups.flatMap((g) => g.sections.map((x) => x.section.id));
  /** A folder's or a section's heading row: a tap folds it, a hold folds its whole level. */
  const head = (folds: typeof folderFolds, level: string[], id: string, name: string, open: boolean, testID: string, style: object, children: ReactNode) => (
    <Pressable
      key={id}
      testID={testID}
      disabled={p.pinned}
      {...(p.pinned ? {} : {
        accessibilityRole: 'button' as const,
        accessibilityLabel: `${name}, ${open ? 'collapse' : 'expand'}`,
        accessibilityState: { expanded: open },
      })}
      onPress={() => folds.toggle(id)}
      onLongPress={() => folds.foldAll(level, open)}
      style={style}
    >
      {children}
    </Pressable>
  );
  return (
    <View style={s.root} testID={p.planning ? 'wide-planning' : 'wide-recipes'}>
      <View>
        <PaneHead
          sub={`${p.title} · ${total} ${total === 1 ? 'recipe' : 'recipes'}`}
          right={p.planning ? (
            <Pill testID="recipes-canmake" label={canMake ? '✓ Can make now' : 'Can make now'} primary={canMake} onPress={() => setCanMake((v) => !v)} />
          ) : (
            <>
              <Pill testID="recipes-import-photo" label="From photo" onPress={p.onImport} />
              <Pill testID="recipes-new" primary label="New recipe" onPress={p.onNew} />
            </>
          )}
        />
        <View style={s.thead} onLayout={(event) => setPaneWidth(event.nativeEvent.layout.width)}>
          {p.planning && <View style={s.cPick} />}
          <View style={[size.recipe, s.cName]} testID="recipe-col-name">
            <Text step="keep" style={[s.th, !p.planning && s.thName]}>Recipe</Text>
          </View>
          {p.planning && (
            <>
              <View style={[size.ingredients, s.countCell, s.countHeader]} testID="recipe-col-ingredients">
                <Text style={[s.th, s.alignNum]} numberOfLines={1}>Ingredients</Text>
                {grip('ingredients', 'Ingredients')}
              </View>
              <View style={[size.buy, s.countCell, s.countHeader]} testID="recipe-col-buy">
                <Text style={[s.th, s.alignNum]} numberOfLines={1}>Still to buy</Text>
                {grip('buy', 'Still to buy')}
              </View>
            </>
          )}
        </View>
      </View>
      <Scroll style={s.list} contentContainerStyle={s.listIn}>
        <View>
          {groups.length === 0 && <Text style={s.empty}>{filtered ? 'No recipes here match your pantry.' : 'No recipes here yet.'}</Text>}
          {rows.map((row) => {
            if (row.kind === 'folder') {
              const { id, payload: { name, color } } = row.folder;
              return head(folderFolds, folderIds, id, name, row.open, `wide-fold-${name}`, s.head, (
                <>
                  <View style={s.chev}>{!p.pinned && <Chevron open={row.open} color={T.text} />}</View>
                  <View style={[s.dot, !p.planning && s.dotAlone, { backgroundColor: color }]} />
                  <Text step="keep" style={[s.headName, !p.planning && s.headNameAlone, list.folder]} numberOfLines={1}>{name}</Text>
                  <Text style={s.headCount}>{row.count}</Text>
                </>
              ));
            }
            if (row.kind === 'section') {
              const { id, payload: { name } } = row.section;
              return head(sectionFolds, sectionIds, id, name, row.open, `wide-secfold-${name}`, s.subHead, (
                <>
                  <View style={s.chev}>{!p.pinned && <Chevron open={row.open} />}</View>
                  <Text step="keep" style={[s.subName, list.section]} numberOfLines={1}>{name}</Text>
                  <Text style={s.headCount}>{row.count}</Text>
                </>
              ));
            }
            const n = row.note;
            const f = p.facts.get(n.id);
            const on = p.planning ? pickedSet.has(n.id) : p.shownId === n.id;
            return (
              <Pressable
                key={n.id}
                testID="recipe-row"
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => p.onTap(n.id)}
                style={(st: PressableStateCallbackType) => [s.row, (st as { hovered?: boolean }).hovered && s.rowHover, on && s.rowPicked, p.shownId === n.id && s.rowShown]}
              >
                {p.planning && (
                  <View style={s.cPick}>
                    <TickBox round list={mark} testID={`wide-pick-${n.payload.title}`} on={on} label={`Pick ${n.payload.title}`} onPress={() => p.onTick(n.id)} />
                  </View>
                )}
                <Text testID="recipe-cell-name" step="keep" style={[s.td, size.recipe, s.cName, list.item, row.inSection && (p.planning ? s.nameInSection : s.nameUnder)]} numberOfLines={1}>{n.payload.title}</Text>
                {p.planning && (
                  <>
                    <Text testID="recipe-cell-ingredients" style={[s.td, size.ingredients, s.countCell, s.alignNum, s.num]}>{f && f.buy !== null ? f.ingredients : '–'}</Text>
                    <Text testID="recipe-cell-buy" style={[s.td, size.buy, s.countCell, s.alignNum, f?.buy === 0 && s.have]} numberOfLines={2}>{f && f.buy !== null ? toBuyLabel(f.buy) : '–'}</Text>
                  </>
                )}
              </Pressable>
            );
          })}
        </View>
      </Scroll>
      {p.planning && p.picked.length > 0 && (
        <View style={s.tray} testID="recipes-tray">
          <View style={s.trayIn}>
            <View style={s.trayText}>
              <Text style={s.trayCount} numberOfLines={1}>{p.picked.length === 1 ? p.pickedTitles[0] ?? selectedLabel(1) : selectedLabel(p.picked.length)}</Text>
              <Text style={s.trayNames} numberOfLines={1}>{p.picked.length === 1 ? selectedLabel(1) : pickedNames(p.pickedTitles)}</Text>
            </View>
            <Pill testID="tray-clear" label="Clear" onPress={p.onClear} />
            {/* Primary last, nearest the right edge — the order the phone bar keeps. */}
            {recipeBarActions(p.picked.length).slice().reverse().map((a) => (
              <Pill
                key={a.id}
                testID={a.id === 'cook' ? 'tray-cook' : 'tray-shop'}
                primary={a.primary}
                label={a.label}
                onPress={a.id === 'cook' ? p.onCook : p.onShop}
              />
            ))}
          </View>
        </View>
      )}
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  root: { flex: 1, minHeight: 0 },
  thead: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: RECIPE_TABLE.padding, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: T.line },
  th: { color: T.muted, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  thName: { fontSize: 13, marginLeft: 4 },
  list: { flex: 1 },
  listIn: { paddingBottom: 16 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: RECIPE_TABLE.padding, minHeight: 46, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: T.lineSoft },
  rowPicked: { backgroundColor: T.surface },
  // The one the detail pane shows: the suite's selected row, so it is findable among several ticked. Its margin comes out of its padding, so no column moves.
  rowShown: { backgroundColor: T.accentSoft, borderRadius: 16, borderBottomColor: 'transparent', marginHorizontal: 8, paddingHorizontal: RECIPE_TABLE.padding - 8 },
  rowHover: { backgroundColor: T.surface },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: RECIPE_TABLE.padding, minHeight: 40, backgroundColor: T.surface, borderBottomWidth: 1, borderBottomColor: T.lineSoft },
  chev: { width: 20, alignItems: 'center' },
  // 15 right of the arrow's centre on the planner, 19 on Recipes; the name 30 on both.
  dot: { width: 9, height: 9, borderRadius: 4.5, marginLeft: 0.5 },
  dotAlone: { marginLeft: 4.5 },
  headName: { color: T.text, fontWeight: '600', flexShrink: 1, marginLeft: 10.5 },
  headNameAlone: { marginLeft: 6.5 },
  headCount: { color: T.muted, fontSize: 14, marginLeft: 8, fontVariant: ['tabular-nums'] },
  // A section under its folder: its arrow 9 right of the folder's, its recipes' names 6 past its own (listlayout.ts).
  subHead: { flexDirection: 'row', alignItems: 'center', paddingLeft: RECIPE_TABLE.padding + 9, paddingRight: RECIPE_TABLE.padding, minHeight: 34, borderBottomWidth: 1, borderBottomColor: T.lineSoft },
  subName: { color: T.gold, fontWeight: '600', flexShrink: 1, marginLeft: 2 },
  // Under the planner's column of circles the names start 1 in; with no circles, 37.
  nameInSection: { paddingLeft: 1 },
  nameUnder: { paddingLeft: 37 },
  cPick: { width: RECIPE_TABLE.pickWidth },
  fillName: { flex: 1, minWidth: 0 },
  cName: { paddingRight: 12, flexShrink: 1 },
  countCell: { paddingRight: 12 },
  countHeader: { zIndex: 1 },
  alignNum: { textAlign: 'right' },
  td: { color: T.text, fontSize: 15 },
  dim: { color: T.dim, fontSize: 14 },
  num: { color: T.dim, fontVariant: ['tabular-nums'] },
  have: { color: okColor(), fontSize: 14, fontWeight: '600' },
  empty: { color: T.muted, fontSize: 14, padding: 24, lineHeight: 20 },
  // The bar spans the pane; what is in it lines up with the table above.
  tray: { paddingVertical: 12, borderTopWidth: 1, borderTopColor: T.line, backgroundColor: T.surface },
  trayIn: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: RECIPE_TABLE.padding },
  trayText: { flex: 1, minWidth: 0 },
  trayCount: { color: T.text, fontSize: 15, fontWeight: '600' },
  trayNames: { color: T.dim, fontSize: 13, marginTop: 1 },
}));
