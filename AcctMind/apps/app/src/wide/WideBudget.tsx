/**
 * The wide Budget screen: account cash and budget totals, then the category groups with their lines — Target,
 * Allocated, Spent, Remaining (tinted by core's `lineTone`) and a Snooze box.
 *
 * The owner, 2026-11-21: "the status tab is overkill.. just a snooze check
 * mark column and lightly color the available amount to indicate status
 * instead". So there is no Status column: the tone is the Remaining amount's
 * text colour, and snoozing is a box per line for the month on screen.
 */
import { useContext, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { formatAmount, monthLabel, toggleSelected, type AssignMode, type LineTone, type SheetGroup, type SheetLine } from '@acctmind/core';
import { AssignmentButtons } from '../AssignmentButtons';
import { Dot } from '../Dot';
import { PickBar } from '../PickBar';
import { T, TAP } from '../theme';
import { Btn, CHECK, SELECTED_ROW } from './shared';
import { SnoozeLineContext, type SnoozeLine } from './snooze';

/**
 * Widest the column (month row, totals, table) grows: about 396 for the line
 * name plus the five fixed columns. A wider pane centres it.
 */
const TABLE_MAX = 900;
const W = { target: 92, alloc: 96, spent: 92, rem: 96, snooze: 56 } as const;

/**
 * Remaining's text colour per tone — the one place it is decided. LIGHT tints
 * (text only, no pill or ground), each readable on the dark rows and on the
 * selected row: funded a soft green, short a soft amber, over a soft red,
 * snoozed the dim grey every "not asking" thing on these screens wears.
 */
const REMAINING_TONE: Record<LineTone, string> = {
  funded: '#7be39a',
  short: '#f0c25a',
  over: '#ff8a82',
  snoozed: T.dim,
};

const month = (m: string) => monthLabel(`${m}-01`);
const step = (m: string, by: number) => {
  const n = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
};

export function WideBudget({
  groups, totals, budgetMonth, categoryId, onMonth, selectedId, readOnly, onSelect, onAddLine, onAssignLines,
  onManageCategories, canBalanceSpending, onBalanceSpending,
}: {
  groups: readonly SheetGroup[];
  totals: { held: number; unassigned: number; overspent: number; short: number };
  budgetMonth: string;
  categoryId: string | null;
  onMonth: (m: string) => void;
  selectedId: string | null;
  readOnly: boolean;
  onSelect: (lineId: string) => void;
  onAddLine: () => void;
  onAssignLines: (lines: readonly SheetLine[], mode: AssignMode) => void;
  onManageCategories: () => void;
  canBalanceSpending: boolean;
  onBalanceSpending: () => void;
}) {
  const snooze = useContext(SnoozeLineContext);
  const scope = JSON.stringify([budgetMonth, categoryId]);
  const [selection, setSelection] = useState<{ scope: string; ids: readonly string[] }>({ scope, ids: [] });
  if (selection.scope !== scope) setSelection({ scope, ids: [] });
  const pickedIds = new Set(selection.ids);
  const lines = groups.flatMap((group) => group.lines);
  const pickedLines = lines.filter(({ line }) => pickedIds.has(line.id));
  const monthName = month(budgetMonth);

  return (
    <View style={styles.fill} testID="wide-budget">
      {/*
        One centred column, capped: the month row, the totals and the table
        share its edges, so "+ Line" ends where the Snooze column does and the
        numbers sit a reading distance after the names at any window width.
        The title is the top bar's (WideApp): the month and its arrows lead the row.
      */}
      <View style={styles.col} testID="wide-col">
        <View style={styles.head} testID="wide-head">
          <Pressable onPress={() => onMonth(step(budgetMonth, -1))} accessibilityRole="button" accessibilityLabel="Previous month" style={styles.step} testID="wide-month-prev">
            <Text style={styles.stepText}>‹</Text>
          </Pressable>
          <Text style={styles.month} testID="wide-month">{monthName}</Text>
          <Pressable onPress={() => onMonth(step(budgetMonth, 1))} accessibilityRole="button" accessibilityLabel="Next month" style={styles.step} testID="wide-month-next">
            <Text style={styles.stepText}>›</Text>
          </Pressable>
          <View style={styles.grow} />
          {!readOnly && groups.length > 0 && (
            <>
              <Btn label="Balance categorized spending" onPress={onBalanceSpending}
                disabled={!canBalanceSpending} testID="wide-balance-spending" />
              <Btn label="+ Line" onPress={onAddLine} testID="wide-add-line" />
            </>
          )}
        </View>

        <View style={styles.totals} testID="wide-totals">
          <Text style={styles.total}><Text style={styles.dim}>Available to assign </Text><Text style={[styles.b, totals.unassigned < 0 && styles.neg]} testID="wide-available">{formatAmount(totals.unassigned)}</Text></Text>
          <Text style={styles.total}><Text style={styles.dim}>Account cash </Text><Text style={styles.b} testID="wide-held">{formatAmount(totals.held)}</Text></Text>
          <Text style={styles.total}><Text style={styles.dim}>Overspent </Text><Text style={[styles.b, totals.overspent > 0 && styles.neg]}>{formatAmount(totals.overspent)}</Text></Text>
          <Text style={styles.total}><Text style={styles.dim}>Short of target </Text><Text style={styles.b} testID="wide-short">{formatAmount(totals.short)}</Text></Text>
        </View>

        {groups.length === 0 ? (
          <View style={styles.empty} testID="wide-budget-empty">
            <Text style={styles.total}>No budget categories yet.</Text>
            {!readOnly && <Btn label="Manage categories" onPress={onManageCategories} testID="wide-manage-categories" />}
          </View>
        ) : <View style={styles.table} testID="wide-table">
          <View style={[styles.row, styles.thead, readOnly && styles.inset]}>
            {!readOnly && <View style={styles.pick} />}
            <View style={styles.cells}>
              <Text style={[styles.th, styles.grow]}>Line</Text>
              <Text style={[styles.th, styles.num, { width: W.target }]}>Target</Text>
              <Text style={[styles.th, styles.num, { width: W.alloc }]}>Allocated</Text>
              <Text style={[styles.th, styles.num, { width: W.spent }]}>Spent</Text>
              <Text style={[styles.th, styles.num, { width: W.rem }]} testID="wide-th-remaining">Remaining</Text>
            </View>
            <Text style={[styles.th, styles.center, styles.snooze]} testID="wide-th-snooze">Snooze</Text>
          </View>
          <ScrollView style={styles.grow}>
            {groups.map((group) => (
              <View key={group.category.id}>
                <View style={styles.group} testID={`wide-group-${group.category.id}`}>
                  <Dot colors={[group.category.color]} size={10} />
                  <Text style={styles.groupText}>{group.category.name || 'Untitled'}</Text>
                </View>
                {group.lines.map((row) => {
                  const id = row.line.id;
                  const isPicked = !readOnly && pickedIds.has(id);
                  return (
                    <View
                      key={id}
                      style={[
                        styles.row, styles.trow, readOnly ? styles.inset : styles.pickRow,
                        isPicked && styles.picked, id === selectedId && styles.detailRow,
                      ]}
                      testID="wide-line"
                    >
                      {!readOnly && (
                        <View style={[styles.pick, styles.mid]}>
                          <BudgetCheckbox
                            checked={isPicked} round label={`Select ${row.line.name || 'Untitled'}`}
                            onToggle={() => setSelection((current) => ({ scope, ids: toggleSelected(current.ids, id) }))}
                            testID={`wide-line-pick-${id}`}
                          />
                        </View>
                      )}
                      <Pressable onPress={() => onSelect(id)} accessibilityRole="button" style={styles.cells}>
                        <Text style={[styles.td, styles.grow, readOnly && styles.indent]} numberOfLines={1}>{row.line.name}</Text>
                        <Text style={[styles.td, styles.dim, styles.num, { width: W.target }]}>{formatAmount(row.target)}</Text>
                        <Text style={[styles.td, styles.num, { width: W.alloc }]}>{formatAmount(row.allocated)}</Text>
                        <Text style={[styles.td, styles.num, { width: W.spent }]}>{formatAmount(row.spent)}</Text>
                        <Text style={[styles.td, styles.num, { width: W.rem, color: REMAINING_TONE[row.tone] }]} testID="wide-line-remaining">
                          {formatAmount(row.remaining)}
                        </Text>
                      </Pressable>
                      <View style={[styles.mid, styles.snooze]}>
                        <SnoozeBox row={row} month={monthName} snooze={readOnly ? null : snooze} />
                      </View>
                    </View>
                  );
                })}
                {group.lines.length === 0 && <Text style={[styles.dim, styles.indent, styles.none]}>No lines</Text>}
              </View>
            ))}
          </ScrollView>
        </View>}
        {!readOnly && lines.length > 0 && (
          <PickBar
            prefix="wide-budget-picked"
            count={pickedLines.length}
            onAll={() => setSelection({ scope, ids: lines.map(({ line }) => line.id) })}
            onClear={() => setSelection({ scope, ids: [] })}
            extras={
              <AssignmentButtons
                prefix="wide-budget-assign" off={pickedLines.length === 0}
                onAssign={(mode) => onAssignLines(pickedLines, mode)}
              />
            }
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  grow: { flex: 1, minWidth: 0 },
  col: { flex: 1, minHeight: 0, width: '100%', maxWidth: TABLE_MAX, alignSelf: 'center' },
  table: { flex: 1, minHeight: 0 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 0, paddingBottom: 10 },
  month: { color: T.text, fontSize: 15, fontWeight: '500', minWidth: 120, textAlign: 'center' },
  step: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: T.faint },
  stepText: { color: T.text, fontSize: 18 },
  totals: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 22, rowGap: 2, paddingHorizontal: 16, paddingBottom: 10 },
  total: { fontSize: 14, color: T.text, fontVariant: ['tabular-nums'] },
  b: { fontWeight: '600', color: T.text },
  neg: { color: T.danger },
  dim: { color: T.dim },
  row: { flexDirection: 'row', alignItems: 'center', paddingRight: 16 },
  inset: { paddingLeft: 16 },
  cells: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', gap: 8 },
  thead: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: T.cardEdge, paddingVertical: 6 },
  th: { color: T.dim, fontSize: 12, fontWeight: '500' },
  num: { textAlign: 'right', fontVariant: ['tabular-nums'] },
  group: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 7, backgroundColor: T.card },
  groupText: { color: T.text, fontSize: 13, fontWeight: '600' },
  trow: { minHeight: 38, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.lineSoft },
  pickRow: { minHeight: TAP },
  picked: { backgroundColor: T.card },
  detailRow: { backgroundColor: SELECTED_ROW },
  td: { color: T.text, fontSize: 14 },
  indent: { paddingLeft: 18 },
  none: { paddingVertical: 8, fontSize: 13 },
  center: { textAlign: 'center' },
  mid: { alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch' },
  pick: { width: 36 },
  round: { borderRadius: 999 },
  snooze: { width: W.snooze, marginLeft: 8 },
  // The box is the ledger's Cleared box (shared CHECK); the Pressable around
  // it is the cell's full height and width, so the target is not 18 px.
  hit: { alignSelf: 'stretch', flex: 1, alignItems: 'center', justifyContent: 'center' },
});

/**
 * One line's Snooze box for the month on screen. Click, Enter or Space flips
 * it. `snooze` null (read-only) draws what the ledger's read-only Cleared
 * column draws: no box, a ✓ or nothing.
 */
function SnoozeBox({ row, month: label, snooze }: { row: SheetLine; month: string; snooze: SnoozeLine | null }) {
  const on = row.snoozed;
  const name = `Snooze ${row.line.name || 'Untitled'} for ${label}`;
  if (snooze === null) {
    return (
      <View style={styles.hit} accessibilityRole="checkbox" aria-checked={on} aria-disabled
        accessibilityLabel={name} testID="wide-line-snooze">
        <Text style={CHECK.tick}>{on ? '✓' : ''}</Text>
      </View>
    );
  }
  return (
    <BudgetCheckbox checked={on} label={name} onToggle={() => snooze(row.line.id, !on)} testID="wide-line-snooze" />
  );
}

function BudgetCheckbox({ checked, label, onToggle, testID, round = false }: {
  checked: boolean;
  label: string;
  onToggle: () => void;
  testID: string;
  round?: boolean;
}) {
  // RNW presses on Enter keyup. Handle Space for the checkbox role.
  const web = Platform.OS === 'web' ? {
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') { e.preventDefault(); return; }
      if (e.key !== ' ' && e.key !== 'Spacebar') return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) onToggle();
    },
  } : {};
  return (
    <Pressable
      // aria-checked, not accessibilityState: react-native-web 0.21 no longer
      // maps the latter, so the box's state never reached the page.
      onPress={onToggle} accessibilityRole="checkbox" aria-checked={checked}
      accessibilityLabel={label} style={styles.hit} testID={testID}
      {...web}
    >
      <View style={[CHECK.box, round && styles.round, checked && CHECK.boxOn]}>
        {checked && <Text style={CHECK.boxTick}>✓</Text>}
      </View>
    </Pressable>
  );
}
