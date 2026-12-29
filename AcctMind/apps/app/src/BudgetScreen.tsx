/**
 * The Budget tab: categories, the lines inside them, and three numbers each.
 *
 * MONTH IS THE UNIT. The owner, 2026-09-18: "the assigned amount should be
 * assigned by month... assignments that aren't spent by the end of the month
 * carry over." So in Month view a line shows what THIS month assigned, and an
 * available that is the running total of every month up to this one. See
 * core/views.ts for the storage and core/budget.ts for the arithmetic.
 *
 * A category is a HEADING and budgets nothing of its own — the owner, 2026-08-21,
 * and the + beside its name adds a line rather than a transaction. The money
 * lives on the lines, and each one shows:
 *
 *   BUDGETED   set aside. The only stored number of the three.
 *   SPENT      the sum of the transactions filed against the line.
 *   AVAILABLE  budgeted plus spent — see core/budget.ts for why plus.
 *
 * The category's own row shows those three summed over its lines, so a
 * folded category still answers the question the tab exists for.
 *
 * A NAME IS THE SNOOZE (the owner, 2026-12-23): tap a budget item's name to snooze it for the month and again to wake it;
 * its name and amounts turn gray. Press and hold, or right click, opens its budget actions. This replaces the snooze box
 * of 2026-09-16, and each section is one soft block with no lines inside it.
 *
 * EVERYTHING IS EDITED HERE. The owner, 2026-09-15: "get rid of the edit screen
 * for budget, everything can be edited from the screen itself." There was a
 * `LineEditor` modal that owned renaming and deleting a line; it is gone, and
 * the pencil in the top bar is what this screen has instead — the same
 * gesture the Transactions tab already uses, so the two tabs stop disagreeing
 * about what a pencil means.
 */
import { RING, ringPad } from './ring';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { PHONE_STEPS, Text, TextInput, usePhoneText, useTextScale, type TextStep } from './Typography';
import { AMOUNT_SIZES, BOLD, amountWidth, budgetColumns, type AmountSize, type BudgetColumns } from './budgetColumns';
import { CheckMark } from './components/CheckMark';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  LONG_PRESS_MS, assignedFor, availableOf, budgetOverspent, dropTarget, foldLevel,
  formatAmount, lineTone, linesIn, monthlyBudgetAmounts, monthSet, slotEntries, toggleSelected, total,
  snoozedLines, unassigned,
  type Account, type AssignMode, type BudgetAmount, type Category, type Line, type LineTone, type Setting, type Txn,
} from '@acctmind/core';
import { AssignmentButtons } from './AssignmentButtons';
import { Dot } from './Dot';
import {
  CheckIcon, DollarIcon, FlagIcon, PencilIcon, XIcon,
} from './Icons';
import { PickBar } from './PickBar';
import { useIsReadOnly } from './readonly';
import { useRowDrag, type RowDrag } from './rowdrag';
import { SectionPick } from './SectionPick';
import { SpendingPreview } from './SpendingPreview';
import { Tip, TipBubble, useTip } from './Tip';
import { BarRow, CircleBtn, TopBar } from './TopBar';
import { Arrow } from './Icons';
import { SPACE, T, TAP } from './theme';
import { useUnsaved } from './unsaved';
import { TOP_BAR_HEIGHT } from './components/SuiteTopBar';

export type LinePick = {
  line: Line;
  spent: number;
  /** The amount as the ACTIVE SET holds it — what the pad opens showing. */
  budgeted: number;
  /**
   * What the line brought in from earlier months, 0 outside Month.
   *
   * The pad needs it for the same reason the row does: `available` is the sum
   * of all three, so typing into it has to take all three off again or the
   * carried money gets assigned a second time.
   */
  carry: number;
  /** Which set a change belongs to. 'all' writes the line itself; anything
   *  else writes that set's own record. See core/views.ts. */
  set: string;
};
/** Which of a line's two editable numbers was tapped. */
export type LineField = 'needs' | 'budget' | 'available';
/** Where a tapped amount sits, in window coordinates. */
export type Anchor = { x: number; y: number; w: number; h: number };

type AssignmentPoint = Pick<Anchor, 'x' | 'y'>;
type AssignmentTarget = { kind: 'category' | 'line'; id: string; at: AssignmentPoint };

const tapPoint = ({ nativeEvent }: GestureResponderEvent): AssignmentPoint => ({
  x: nativeEvent.pageX, y: nativeEvent.pageY,
});

function assignmentContext(open?: (at: AssignmentPoint) => void) {
  if (Platform.OS !== 'web' || open === undefined) return {};
  return {
    onContextMenu: (event: MouseEvent) => {
      event.preventDefault();
      open({ x: event.clientX, y: event.clientY });
    },
  };
}

/**
 * The id of the heading that is not a record.
 *
 * `category: null` transactions need somewhere to be seen, and core's note on
 * `Txn.category` says why that somewhere must not be a real category: one
 * would sync, get renamed, and be deletable out from under its own rows. So
 * it is a heading this screen draws, with no +, no grip, no rename and no
 * delete — the owner, 2026-09-15, and it is also where a deleted category's
 * transactions land.
 */
// Built rather than written as an escape: a literal NUL in the source makes
// git call this file binary, which costs every diff and every grep on it.
/** The money columns' widths on a phone layout; null is the wide layout, whose columns are as written. */
const Columns = createContext<BudgetColumns | null>(null);

const NONE = `${String.fromCharCode(31)}none`;

/**
 * Keep the tap from stealing focus off the field it just opened.
 *
 * Tapping a name mounts an autoFocus TextInput — and then the SAME click
 * finishes on the body, focus leaves, `onBlur` commits, and the field closes
 * in the tick it opened. On screen that reads as the rename doing nothing at
 * all, which is what it did for the first pass of this screen and what the
 * Transactions tab's inline amount editor hit before it.
 *
 * `preventDefault` on mousedown stops the browser moving focus in the first
 * place. Web-only and harmless elsewhere: react-native-web forwards unknown
 * props to the DOM node, and native never sees a mousedown.
 */
/**
 * A month either side, on the string — no `Date` anywhere near it.
 *
 * The same rule day.ts keeps: `new Date('2026-09')` is parsed in the runtime's
 * own zone and stepping it by a month then lands wherever that zone put it.
 * Twelve months in a year is arithmetic, and this is the arithmetic.
 */
function stepMonth(month: string, by: number): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + by;
  const year = y + Math.floor(m / 12);
  const mon = ((m % 12) + 12) % 12;
  return `${year}-${String(mon + 1).padStart(2, '0')}`;
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** "September 2026". Built from the parts, for the reason above. */
function monthName(month: string): string {
  const mon = MONTHS[Number(month.slice(5, 7)) - 1] ?? month;
  return `${mon} ${month.slice(0, 4)}`;
}

const KEEP_FOCUS = {
  onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault(),
} as unknown as Record<string, unknown>;

export function BudgetScreen({
  accounts, txns, categories, lines, budgets, settings, start, collapsed, onCollapsed, onManage, onAddLine,
  onEditAmount, onRenameLine, onRenameCategory, onDeleteLine, onSnoozeLine,
  onDeleteCategory, onMoveLine, onAssignMany, onBalanceSpending,
  budgetMonth, onBudgetMonth, menu, undo,
}: {
  accounts: readonly Account[];
  txns: readonly Txn[];
  categories: readonly Category[];
  lines: readonly Line[];
  budgets: readonly BudgetAmount[];
  settings: readonly Setting[] | undefined;
  /** The budget's first day, or null. Nothing dated before it counts against a line. */
  start: string | null;
  /**
   * `YYYY-MM`, the month this screen is on. There is no other answer.
   *
   * The owner, 2026-09-21: "get rid of the view dropdown and all time… always
   * have a month selected." The screen asked WHICH SET from 2026-09-16 to
   * today — All Time, a month, or a named what-if view — and a budget kept a
   * month at a time never has more than one answer to that question. What
   * the dropdown bought was a way to read the whole ledger at once, which is
   * what the ledger tab is; what it cost was a screen whose every figure
   * meant something different depending on a control above it.
   */
  budgetMonth: string;
  /** The cog and its menu — App builds it once for both screens. */
  menu?: ReactNode;
  /**
   * The Undo button, LEFT of the pencil — the owner, 2026-09-21.
   *
   * A node, for the same reason `menu` is one: what it undoes is the
   * LEDGER, not this screen, and only App holds the store it takes back.
   * Threading the history through here so the screen could assemble the
   * same button twice is how two Undos end up disagreeing about whether
   * there is anything to undo.
   */
  undo?: ReactNode;
  onBudgetMonth: (month: string) => void;
  collapsed: readonly string[];
  onCollapsed: (ids: readonly string[]) => void;
  /** Open the category manager — where a category is MADE and coloured. */
  onManage: () => void;
  /** The + beside a category: a new line inside it. */
  onAddLine: (category: string) => void;
  /**
   * Tapping either AMOUNT opens the small pad over this page.
   *
   * The cell's position on screen goes with it, so the pad can hang off the
   * row it belongs to rather than being parked at the top away from the
   * number it is changing.
   */
  onEditAmount: (pick: LinePick, field: LineField, at: Anchor) => void;
  /** Edit mode only: a name typed in place, committed on blur or Return. */
  onRenameLine: (line: Line, name: string) => void;
  onRenameCategory: (category: Category, name: string) => void;
  /** Edit mode only, and both are armed by a first press — see `DoubleTap`. */
  onDeleteLine: (line: Line) => void;
  /** A tap on a line's name: stop it asking for money, or start again. */
  onSnoozeLine: (line: Line, next: boolean) => void;
  /** Tombstones the category AND its lines, and un-files its transactions. */
  onDeleteCategory: (category: Category) => void;
  /**
   * A line dropped somewhere: which category it joins, and the line it lands
   * ABOVE (`null` for the end of that category).
   *
   * It took `(line, siblings, to)` until 2026-09-21 — an index into ONE
   * category's own list, which is the shape of a drag that could never leave
   * it. The owner: "make it possible to drag items between sections and folders in
   * budget." A destination and a neighbour is the pair that can say both.
   */
  onMoveLine: (line: Line, category: string, beforeId: string | null) => void;
  /**
   * Assign to every picked line at once.
   *
   * The screen hands down WHAT each line holds and what has moved through
   * it, because only the screen knows which set is being read; core's
   * `assignedFor` decides what the mode makes of that, and `assignMany`
   * writes it. Nothing about the arithmetic is here.
   */
  onAssignMany: (
    picks: readonly { line: Line; budgeted: number; spent: number; carry: number }[],
    mode: AssignMode,
  ) => void;
  onBalanceSpending?: (() => void) | undefined;
}) {
  // Read-only: no pencil, no +, no pick bar, no snoozing, amounts are plain text.
  const readOnly = useIsReadOnly();
  const [picking, setPicking] = useState(false);
  const [view, setView] = useState<string | null>(null);
  const [spending, setSpending] = useState<{ kind: 'line' | 'category'; id: string } | null>(null);
  /**
   * Edit mode, and the same rule as the Transactions tab: the pencil turns it
   * on, and every row shows its controls at once rather than one row at a
   * time. Leaving it clears what edit mode was holding — a rename half-typed
   * into a field nobody can see any more is not a change anyone asked for.
   */
  const [edit, setEdit] = useState(false);
  /** The name being typed in place, if any. One at a time, held here. */
  const [naming, setNaming] = useState<string | null>(null);
  /** Is a row mid-drag anywhere? Only the ScrollView needs to know. */
  const [dragging, setDragging] = useState(false);
  /**
   * The lines picked out — the ledger's selection, on this tab (the owner,
   * 2026-09-21: "add the same selector for budget categories").
   *
   * LINES, not categories, because the assignment actions use Needs, Assigned
   * and Spent are columns a LINE has. A heading shows their sums, so
   * "assign this heading what it needs" is a sentence about the rows under
   * it either way — and picking the rows says which ones, where picking the
   * heading could only ever mean all of them.
   *
   * Not tied to edit mode, exactly as the ledger's is not: the dot is drawn
   * at all times, so there is never a selection you cannot see.
   */
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [assignment, setAssignment] = useState<AssignmentTarget | null>(null);

  const leaveEdit = () => { setEdit(false); setNaming(null); };

  /**
   * WHICH SET, and which transactions. One answer to both: the month.
   *
   * This read a `budgetView` pref until 2026-09-21 and could be All Time,
   * the month, or a named what-if view. The owner: "get rid of the view dropdown
   * and all time… always have a month selected." So the set is derived from
   * the stepper and nothing else, and the transactions are the ones that
   * LANDED in that month (the owner, 2026-09-16: "narrowing to a month limits the
   * budget to that month and all transactions that land in that month are
   * the ones included").
   *
   * The other two sets still EXIST in core — `ALL_TIME` is where a line's
   * own `budget` field lives and `viewSet` still keys what any named view
   * was given. Nothing was tombstoned: this screen stopped offering a way
   * in, which is a change to one control rather than to anybody's data.
   */
  const set = monthSet(budgetMonth);
  const snoozed = snoozedLines({ settings }, set);
  const { held, amounts, unfiled: loose } = useMemo(
    () => monthlyBudgetAmounts({ accounts, budgets }, budgetMonth, lines, txns, start),
    [accounts, budgets, budgetMonth, lines, txns, start],
  );
  const budgetOf = (line: Line) => amounts.get(line.id)?.budget ?? 0;
  const carryOf = (line: Line) => amounts.get(line.id)?.carry ?? 0;
  const spentOn = (id: string) => amounts.get(id)?.spent ?? 0;
  const transactionsFor = (id: string) => amounts.get(id)?.txns ?? [];
  const linesOf = (id: string) => linesIn(lines, id);
  const shown = view === null ? categories : categories.filter((c) => c.id === view);

  // The header covers all active lines, including folded and filtered sections.
  const balances = categories.flatMap((c) => linesOf(c.id).map((line) => ({
    budget: budgetOf(line), spent: spentOn(line.id), carry: carryOf(line),
  })));
  const assigned = balances.reduce((sum, line) => sum + line.budget, 0);
  const available = unassigned(held, balances);
  const overspent = budgetOverspent(balances);
  const balanceSpending = readOnly ? undefined : onBalanceSpending;
  const canBalance = balances.some(({ budget, spent, carry }) => availableOf(budget, spent, carry) !== 0);

  const showNone = view === null && loose.length > 0;
  /**
   * The one line under the heading that is not a record — the owner, same day:
   * "no category should have a line titled No Category which can't be
   * deleted." It is drawn with the same row every real line uses, holding
   * nothing but what has been spent, so the four columns read the same way
   * here as everywhere else; it just cannot be renamed, dated, snoozed,
   * dragged or deleted, because there is no record to do any of that to.
   */
  const phone = usePhoneText();
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions();
  // At a large text setting, or in a short window, what stands above the list would leave it almost nothing: it becomes the
  // list's own header and scrolls away with it. The title bar stays.
  const [aboveHeight, setAboveHeight] = useState(0);
  const headScrolls = phone && (fontScale > 1.4 || windowHeight < 560 || aboveHeight + TOP_BAR_HEIGHT > windowHeight * 0.4);
  // What a line's numbers have: the screen less the block's margin and padding, less the line's indent.
  const spare = windowWidth - 2 * SPACE.sm - 2 * SPACE.md - LINE_INDENT;
  const columns = !phone ? null : budgetColumns(
    [
      lines.map((l) => formatAmount(l.needs)),
      lines.map((l) => formatAmount(budgetOf(l))),
      [...lines.map((l) => formatAmount(spentOn(l.id))), formatAmount(total(loose))],
      [...lines.map((l) => formatAmount(availableOf(budgetOf(l), spentOn(l.id), carryOf(l)))), formatAmount(total(loose))],
    ],
    spare - 3 * SPACE.xs, Math.floor((spare - SPACE.xs) / 2), fontScale,
  );
  // The three totals share one row; where they will not fit at their size they step down, and past that they wrap.
  const totalsWide = [available, assigned, held]
    .reduce((sum, cents) => sum + amountWidth(formatAmount(cents), PHONE_STEPS.body * fontScale) * BOLD, 2 * SPACE.md);
  const totalStep = totalsWide > windowWidth - 2 * SPACE.lg ? 'small' : 'body';

  const noneLine: Line = {
    id: 'none', name: 'No Category', category: NONE, budget: 0, needs: 0, snoozed: false,
    order: 0, created: 0, updated: 0,
  };

  const toggle = (id: string) =>
    onCollapsed(collapsed.includes(id) ? collapsed.filter((c) => c !== id) : [...collapsed, id]);
  /**
   * Hold a category's caret, fold or unfold EVERY category — the gesture that
   * replaced the collapse-all button across the test suite (the owner,
   * 2026-09-16). `wasOpen` is the state of the caret that was HELD: hold an
   * open one and the budget closes, hold a closed one and it opens.
   *
   * `shown`, not every category, plus the No-category heading when it is
   * drawn: folding a heading that is filtered out of view would leave a
   * surprise waiting behind the next pick.
   */
  const foldAllCategories = (wasOpen: boolean) =>
    onCollapsed(foldLevel([...shown.map((c) => c.id), ...(showNone ? [NONE] : [])], wasOpen));

  /**
   * EVERY DRAWN ENTRY, in one flat list — the shape a cross-category drag
   * needs and the shape the drag had never had.
   *
   * The owner, 2026-09-21: "make it possible to drag items between sections and
   * folders in budget." Each category owned its own `useRowDrag` until
   * today, over its own lines, so "somewhere else" was not a place the
   * gesture could express. One hook over one list is what makes it one.
   *
   * The two rules that make the arithmetic right are core's `rowslots.ts`,
   * byte-identical with suite canon and with the copies CalMind and MealMind
   * carry — it is the same bug, already paid for there on
   * 2026-09-19 ("dragging was buggy … when sections were closed and between
   * sections generally"):
   *
   *   1. The list is exactly what is DRAWN. A folded category contributes
   *      its heading and NONE of its lines, because rowdrag measures what is
   *      registered and an entry that renders nothing has no midpoint.
   *   2. A heading is an entry of its own, which is the only thing that
   *      makes "the end of this category" a place a line can be dropped
   *      rather than a boundary that spans the heading and always meant the
   *      next category down. It also gives a FOLDED category something it
   *      never had: drop a line just under a shut heading and it joins it.
   *
   * `No category` is deliberately NOT in here. It is not a record — see
   * NONE — so nothing may be filed into it, and it is drawn last, after
   * every entry this list holds, so leaving it out costs no index.
   */
  type FlatEntry =
    | { kind: 'row'; rec: Line; sectionId: string }
    | { kind: 'head' | 'empty'; sectionId: string };
  const flatRows = useMemo(() => {
    const out: FlatEntry[] = [];
    for (const c of shown) {
      out.push({ kind: 'head', sectionId: c.id });
      if (collapsed.includes(c.id)) continue;
      const rows = linesIn(lines, c.id);
      if (rows.length === 0) out.push({ kind: 'empty', sectionId: c.id });
      for (const l of rows) out.push({ kind: 'row', rec: l, sectionId: c.id });
    }
    return out;
  }, [shown, collapsed, lines]);

  const drag = useRowDrag(flatRows.length, (from, to) => {
    const src = flatRows[from];
    if (src?.kind !== 'row') return;
    const target = dropTarget(slotEntries(flatRows), from, to);
    if (target === null) return;
    onMoveLine(src.rec, target.sectionId, target.beforeId);
  });
  useEffect(() => { setDragging(drag.dragIdx !== null); }, [drag.dragIdx]);

  const flatIdxOf = (id: string) => flatRows.findIndex((x) => x.kind === 'row' && x.rec.id === id);
  const headIdxOf = (id: string) => flatRows.findIndex((x) => x.kind === 'head' && x.sectionId === id);
  const emptyIdxOf = (id: string) => flatRows.findIndex((x) => x.kind === 'empty' && x.sectionId === id);
  /**
   * A grip is offered when there is anywhere for the line to GO.
   *
   * One line in one category had none before and still has none. One line in
   * each of two categories now does, which is the whole feature: the test
   * used to be "does this category hold more than one line", and that is the
   * question a per-category drag asked.
   */
  const canDrag = edit
    && (flatRows.filter((x) => x.kind === 'row').length > 1 || shown.length > 1);

  /**
   * WHAT `All` PICKS: every line drawn right now, folded ones included.
   *
   * `flatRows` leaves a shut category's lines out — it is the DRAG's list,
   * and a row that renders nothing has no midpoint to drop against. A
   * selection is a different question: folding a category away is not a
   * statement about what you meant to select, and `All` skipping the four
   * categories you happened to have closed would be a button that quietly
   * did something else.
   */
  const visible = shown.flatMap((c) => linesOf(c.id).map((l) => l.id));

  /**
   * The assignment buttons, resolved against the LINES rather than against what
   * is drawn.
   *
   * A picked line can be filtered out from under the selection by the
   * category picker, and an id can name a line another device deleted.
   * Both are skipped rather than counted — core's rule for a selection that
   * outlives its rows (`selectedTotal`) — so the press does what it can and
   * says nothing about what it could not.
   */
  const pickedLines = () => picked
    .map((id) => lines.find((l) => l.id === id))
    .filter((l): l is Line => l !== undefined);
  const amountsFor = (line: Line) => ({ line, budgeted: budgetOf(line), spent: spentOn(line.id), carry: carryOf(line) });
  const assign = (rows: readonly Line[], mode: AssignMode) => onAssignMany(rows.map(amountsFor), mode);
  const actionCategory = assignment?.kind === 'category' ? categories.find((c) => c.id === assignment.id) : undefined;
  const actionLine = assignment?.kind === 'line'
    ? lines.find((line) => line.id === assignment.id && categories.some((c) => c.id === line.category))
    : undefined;
  const actionRows = actionCategory ? linesOf(actionCategory.id) : actionLine ? [actionLine] : [];
  const previewLine = spending?.kind === 'line' ? lines.find((line) => line.id === spending.id) : undefined;
  const previewCategory = spending?.kind === 'category' ? categories.find((c) => c.id === spending.id) : undefined;
  const previewAmounts = previewLine ? amountsFor(previewLine) : undefined;
  const previewUnfiled = spending?.id === NONE;
  const previewName = previewLine?.name ?? previewCategory?.name ?? (previewUnfiled ? 'No Category' : undefined);
  const previewTxns = previewLine ? transactionsFor(previewLine.id)
    : previewCategory ? linesOf(previewCategory.id).flatMap((line) => transactionsFor(line.id))
    : previewUnfiled ? loose : [];
  const previewBudget = previewAmounts && {
    assigned: previewAmounts.budgeted,
    carry: previewAmounts.carry,
    toAssign: assignedFor('zero', {
      needs: previewAmounts.line.needs,
      snoozed: snoozed.has(previewAmounts.line.id),
    }, previewAmounts.budgeted, previewAmounts.spent, previewAmounts.carry),
    onAssign: () => onAssignMany([previewAmounts], 'zero'),
  };
  const openUnfiledSpending = () => setSpending({ kind: 'category', id: NONE });

  const above = (
    <View onLayout={(e) => setAboveHeight(e.nativeEvent.layout.height)}>
        {/* Amount above its label, the three in one even row (the owner, 2026-12-23; side by side before). */}
        <View style={styles.totals}>
            {/* AVAILABLE, ASSIGNED, ACCOUNT — the owner, 2026-09-21, reversing the
                2026-09-18 order. The arithmetic still reads left to right, as
                available = account − assigned did, but the ANSWER now comes
                first: the one figure that decides whether there is money to
                spend is the one your eye lands on. */}
            {/* ONE COLOURED NUMBER, and only this one. Account carried a tone
                too until today, so two of the three went red together on a
                short month and neither stood out — a colour that appears on
                everything says nothing. Available is the figure that is
                actually good or bad news; the other two are just facts. */}
            <Text step="keep" style={styles.total} testID="budget-available-line">
              <Money style={styles.totalNum} step={totalStep} cents={available} testID="budget-available" tone />{'\n'}Available
            </Text>
            <Text step="keep" style={styles.total} testID="budget-assigned">
              <Text step={totalStep} style={styles.totalNum}>{formatAmount(assigned)}</Text>{'\n'}Assigned
            </Text>
            <Text step="keep" style={styles.total} testID="budget-account-line">
              <Money style={styles.totalNum} step={totalStep} cents={held} testID="budget-account" />{'\n'}Account
            </Text>
        </View>
        {(overspent > 0 || balanceSpending !== undefined) && (
          <View style={styles.coverageRow}>
            {overspent > 0 && (
              <Text step="keep" style={styles.coverage} testID="budget-overspent">
                {formatAmount(overspent)} overspent
              </Text>
            )}
            {balanceSpending !== undefined && (
              <Pressable
                onPress={balanceSpending} disabled={!canBalance}
                accessibilityRole="button" accessibilityState={{ disabled: !canBalance }}
                style={[styles.textButton, styles.balanceButton]} testID="budget-balance-spending"
              >
                <Text step="keep" style={[styles.textButtonLabel, !canBalance && styles.textButtonDisabled]}>Balance categorized spending</Text>
              </Pressable>
            )}
          </View>
        )}

        {/* THE MONTH, and nothing beside it.
            
            It shared this row with a `View:` dropdown from 2026-09-16 until
            2026-09-21, when the owner took the dropdown out: "always have a month
            selected." What is left is the one control that was ever pressed —
            arrows either side, because stepping to the month before or after
            is almost always what is wanted and a picker makes that two taps
            and a decision. */}
        <BarRow>
          <View style={styles.monthRow}>
            <Pressable
              onPress={() => onBudgetMonth(stepMonth(budgetMonth, -1))}
              style={styles.monthArrow}
              accessibilityRole="button"
              accessibilityLabel="Previous month"
              testID="budget-month-prev"
            >
              <Arrow to="left" size={13} color={T.accent} />
            </Pressable>
            <Text step="body" style={styles.monthName} testID="budget-month">{monthName(budgetMonth)}</Text>
            <Pressable
              onPress={() => onBudgetMonth(stepMonth(budgetMonth, 1))}
              style={styles.monthArrow}
              accessibilityRole="button"
              accessibilityLabel="Next month"
              testID="budget-month-next"
            >
              <Arrow to="right" size={13} color={T.accent} />
            </Pressable>
          </View>
        </BarRow>
    </View>
  );

  return (
    <Columns.Provider value={columns}>
    <View style={styles.fill}>
      <TopBar
        title="Budget"
        titleTestID="budget-title"
        controls={
          <>
          {undo}
          {!readOnly && <CircleBtn
            on={edit}
            onPress={() => (edit ? leaveEdit() : setEdit(true))}
            label={edit ? 'Done editing' : 'Edit budget'}
            testID="budget-edit-toggle"
          >
            <PencilIcon color={edit ? T.accentInk : T.text} />
          </CircleBtn>}
          </>
        }
        picker={
          <SectionPick
            label="Categories"
            sections={categories.map((c) => ({ id: c.id, name: c.name, color: c.color }))}
            value={view}
            onPick={setView}
            visible={picking}
            onOpen={() => setPicking(true)}
            onClose={() => setPicking(false)}
            onManage={readOnly ? undefined : onManage}
            compact
          />
        }
        menu={menu}
      />

      {/* THE NUMBERS FIRST, then the controls that decide them — the owner,
          2026-09-21. It was the other way round from 2026-09-16, on the
          reading that you pick a budget before you read it; in use the
          opposite is true, because the figures are what the tab is OPENED
          for and the view and the month are changed occasionally. */}
      {!headScrolls && above}

      <ScrollView
        contentContainerStyle={headScrolls ? undefined : styles.list}
        scrollEnabled={(shown.length > 0 || headScrolls) && !dragging}
      >
        {headScrolls && above}
        <ListBody inset={headScrolls}>
        {shown.length === 0 && !showNone && (
          <View style={styles.empty} testID="budget-empty">
            <Text style={styles.emptyTitle}>No categories yet</Text>
            {!readOnly && (
              <Pressable onPress={onManage} accessibilityRole="button" style={styles.textButton} testID="budget-empty-manage">
                <Text style={styles.textButtonLabel}>Manage categories</Text>
              </Pressable>
            )}
          </View>
        )}

        {shown.map((c) => (
          <CategorySection
            key={c.id}
            category={c}
            rows={linesOf(c.id)}
            shut={collapsed.includes(c.id)}
            onToggle={() => toggle(c.id)}
            onFoldAll={foldAllCategories}
            onAdd={() => onAddLine(c.id)}
            edit={edit}
            naming={naming}
            setNaming={setNaming}
            spentOn={spentOn}
            budgetOf={budgetOf}
            carryOf={carryOf}
            snoozed={snoozed}
            set={set}
            onEditAmount={onEditAmount}
            onSpentCategory={() => setSpending({ kind: 'category', id: c.id })}
            onSpentLine={(id) => setSpending({ kind: 'line', id })}
            onAssignCategory={(at) => { if (!readOnly) setAssignment({ kind: 'category', id: c.id, at }); }}
            onAssignLine={(id, at) => { if (!readOnly) setAssignment({ kind: 'line', id, at }); }}
            onRenameLine={onRenameLine}
            onRenameCategory={onRenameCategory}
            onDeleteLine={onDeleteLine}
            onSnoozeLine={onSnoozeLine}
            onDeleteCategory={onDeleteCategory}
            picked={picked}
            onPick={(id) => setPicked((ids) => toggleSelected(ids, id))}
            drag={drag}
            canDrag={canDrag}
            headIdx={headIdxOf(c.id)}
            emptyIdx={emptyIdxOf(c.id)}
            flatIdxOf={flatIdxOf}
          />
        ))}

        {/* The boundary BELOW everything — one past the last entry, so it
            belongs to the list rather than to whichever category happens to
            be drawn last. Every other boundary is drawn by the entry that
            sits under it. */}
        {drag.slot === flatRows.length && (
          <View style={styles.dropLine} testID="budget-drop-line" />
        )}

        {/*
          The one heading that is not a record.

          Drawn last, because it is where things END UP rather than somewhere
          anyone files to on purpose: a transaction with no category yet, or
          one whose category was deleted out from under it. It carries the
          SPENT total and nothing else — there is no budgeted figure for money
          nobody has assigned, and an `available` computed from a budget of
          zero would just restate the same number a second time.
        */}
        {showNone && (
          <View testID="category-section-none" style={[styles.section, !collapsed.includes(NONE) && styles.sectionOpen]}>
            <View style={styles.head}>
              <Pressable
                onPress={() => toggle(NONE)}
                onLongPress={() => foldAllCategories(!collapsed.includes(NONE))}
                delayLongPress={LONG_PRESS_MS}
                style={styles.headMain}
                accessibilityRole="button"
                accessibilityState={{ expanded: !collapsed.includes(NONE) }}
                accessibilityHint="Hold to fold or unfold every category"
                testID="category-head-none"
              >
                <View style={styles.headCaret}>
                  <View style={styles.chev}><Arrow to={collapsed.includes(NONE) ? 'right' : 'down'} /></View>
                  <Dot colors={[T.faint]} size={11} />
                </View>
                <Text step="keep" style={[styles.headName, styles.headNameFill, styles.headNameNone]} numberOfLines={1}>No category</Text>
                <Money style={styles.headNum} step="small" cents={total(loose)} testID="category-none-total" tone />
              </Pressable>
            </View>
            {!collapsed.includes(NONE) && (
              <>
                <View style={[styles.colHead, columns?.kind === 'two' && styles.wrap]}>
                  <Tip style={[styles.colLabel, columnWidth(columns, 0)]} text="Needs"><FlagIcon /></Tip>
                  <Tip style={[styles.colLabel, columnWidth(columns, 1)]} text="Assigned"><CheckIcon /></Tip>
                  <Tip style={[styles.colLabel, columnWidth(columns, 2)]} text="Spent" onPress={openUnfiledSpending}><DollarIcon color={T.danger} /></Tip>
                  <Tip style={[styles.colLabel, columnWidth(columns, 3)]} text="Available"><DollarIcon color={T.positive} /></Tip>
                </View>
                {/* Never in edit mode, whatever the page is doing: that is
                    what "can't be deleted" means in this row's terms — no
                    grip, no ×, no rename field ever appears on it. The
                    amounts open no pad either; there is nothing to write. */}
                <LineRow
                  line={noneLine}
                  spent={total(loose)}
                  budgeted={0}
                  carry={0}
                  set={set}
                  edit={false}
                  naming={false}
                  onName={() => {}}
                  onNamed={() => {}}
                  onEditAmount={() => {}}
                  onSpent={openUnfiledSpending}
                  onDelete={() => {}}
                  onSnooze={() => {}}
                  grip={undefined}
                  lifted={false}
                  dy={0}
                  fixed
                />
              </>
            )}
          </View>
        )}
        </ListBody>
      </ScrollView>

      {/*
        THE PICK BAR, the ledger's own, at the foot and always drawn — the owner,
        2026-09-21: "add the same selector for budget categories."

        AND NO DELETE — the owner, later the same day: "remove the delete button
        from the selection bar in the budget page, but not the transactions
        page." A line already has a delete of its own, on the row, behind
        the pencil; what the bar offered was the same thing in bulk, sitting
        an inch from Clear, on a screen where the selection exists to have
        money assigned to it. The ledger keeps its Delete, which is what
        the ledger's selection is most often for.

        NO SUM, and that is his word too ("it doesn't show a sum though").
        The ledger's selection is picked in order to add it up; this one is
        picked in order to ASSIGN to it, and a fifth figure beside four
        money columns would be one more number to read past. What sits in
        `detail`'s place is the assignment buttons.

        The equals flag funds the target, the plus flag adds the full target,
        the green dollar matches spending, and zero levels the available balance.
      */}
      {!readOnly && <PickBar
        prefix="budget-picked"
        count={picked.length}
        onAll={() => setPicked(visible)}
        onClear={() => setPicked([])}
        spread
        extras={<AssignmentButtons prefix="budget-assign" tall off={picked.length === 0} onAssign={(mode) => assign(pickedLines(), mode)} />}
      />}
      {assignment !== null && actionRows.length > 0 && (
        <AssignmentMenu
          name={(actionCategory?.name ?? actionLine?.name) || 'Untitled'}
          at={assignment.at}
          onAssign={(mode) => { assign(actionRows, mode); setAssignment(null); }}
          onClose={() => setAssignment(null)}
        />
      )}
      {previewName !== undefined && (
        <SpendingPreview
          name={previewName}
          month={monthName(budgetMonth)}
          txns={previewTxns}
          budget={previewBudget}
          onClose={() => setSpending(null)}
        />
      )}
    </View>
    </Columns.Provider>
  );
}

/** The list's own padding and gaps, on a box of its own where the header scrolls above it. */
function ListBody({ inset, children }: { inset: boolean; children: ReactNode }) {
  return inset ? <View style={styles.list}>{children}</View> : <>{children}</>;
}

function AssignmentMenu({ name, at, onAssign, onClose }: {
  name: string;
  at: AssignmentPoint;
  onAssign: (mode: AssignMode) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // The finger that held a name is still down when this opens over it, and a browser can turn its release into a click
  // on the backdrop. Only a press that began here closes the menu.
  const pressed = useRef(Platform.OS !== 'web');
  const down = { onPointerDown: () => { pressed.current = true; } } as object;
  const boxWidth = TAP * 3 + SPACE.xs * 2 + SPACE.md * 2;
  const boxHeight = TAP + 20 + SPACE.md * 2;
  const x = Number.isFinite(at.x) ? at.x : width / 2;
  const y = Number.isFinite(at.y) ? at.y : height / 2;
  const left = Math.max(insets.left + SPACE.sm, Math.min(width - insets.right - SPACE.sm - boxWidth, x - boxWidth / 2));
  const bottom = height - insets.bottom - SPACE.sm;
  const below = y + SPACE.sm;
  const top = Math.max(insets.top + SPACE.sm, below + boxHeight <= bottom ? below : Math.min(bottom, y - SPACE.sm) - boxHeight);
  return (
    <Modal transparent animationType="none" onRequestClose={onClose}>
      <View style={styles.assignmentOverlay}>
        <View style={StyleSheet.absoluteFill} {...down}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => { if (pressed.current) onClose(); }} testID="assignment-backdrop" accessibilityElementsHidden />
        </View>
        <View style={[styles.assignmentMenu, { left, top, width: boxWidth }]} testID="assignment-menu">
          <Text style={styles.assignmentTitle} numberOfLines={1} accessibilityRole="header">{name}</Text>
          <View style={styles.assignmentActions}>
            <AssignmentButtons prefix="scope-assign" scoped onAssign={onAssign} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

/**
 * One category and its lines.
 *
 * It OWNED the drag until 2026-09-21 — one `useRowDrag` per category, over
 * that category's own lines — which is exactly why a line could not leave
 * one. The hook is the screen's now, over every drawn entry at once, and
 * what comes down here is the FLAT INDEX of each thing this section draws.
 * The component stays a component rather than a loop body because it is
 * still the only thing that knows how a category renders.
 */
/** A money column's width on a phone layout. */
function columnWidth(columns: BudgetColumns | null, i: number) {
  if (columns === null) return null;
  return { width: columns.kind === 'two' ? columns.width : columns.widths[i], flexShrink: 0 };
}

function CategorySection({
  category, rows, shut, onToggle, onFoldAll, onAdd, edit, naming, setNaming,
  spentOn, budgetOf, carryOf, snoozed, set,
  onEditAmount, onRenameLine, onRenameCategory, onDeleteLine, onSnoozeLine,
  onSpentCategory, onSpentLine, onAssignCategory, onAssignLine,
  onDeleteCategory, picked, onPick, drag, canDrag, headIdx, emptyIdx, flatIdxOf,
}: {
  category: Category;
  rows: readonly Line[];
  shut: boolean;
  onToggle: () => void;
  /** Fold or unfold every category; the argument is this caret's own state. */
  onFoldAll: (wasOpen: boolean) => void;
  onAdd: () => void;
  edit: boolean;
  naming: string | null;
  setNaming: (id: string | null) => void;
  spentOn: (id: string) => number;
  /** This line's amount IN THE ACTIVE SET — never `line.budget` directly. */
  budgetOf: (line: Line) => number;
  /** What this line carried in from earlier months. 0 outside Month. */
  carryOf: (line: Line) => number;
  snoozed: ReadonlySet<string>;
  /** Which set an amount edit lands in. Passed through to the pad. */
  set: string;
  onEditAmount: (pick: LinePick, field: LineField, at: Anchor) => void;
  onSpentCategory: () => void;
  onSpentLine: (id: string) => void;
  onAssignCategory: (at: AssignmentPoint) => void;
  onAssignLine: (id: string, at: AssignmentPoint) => void;
  onRenameLine: (line: Line, name: string) => void;
  onRenameCategory: (category: Category, name: string) => void;
  onDeleteLine: (line: Line) => void;
  onSnoozeLine: (line: Line, next: boolean) => void;
  onDeleteCategory: (category: Category) => void;
  /** The line ids picked out, screen-wide. */
  picked: readonly string[];
  onPick: (id: string) => void;
  /** The screen's one drag, over every drawn entry. */
  drag: RowDrag;
  /** Is there anywhere for a line to go? See the screen's `canDrag`. */
  canDrag: boolean;
  /** This category's heading, as an index into the screen's flat list. */
  headIdx: number;
  /** Its empty-placeholder's index, or -1 when it has lines or is shut. */
  emptyIdx: number;
  /** A line's index in that same list. */
  flatIdxOf: (id: string) => number;
}) {
  const readOnly = useIsReadOnly();
  const phone = usePhoneText();
  const larger = useWindowDimensions().fontScale > 1 && phone;
  const budgeted = rows.reduce((n, l) => n + budgetOf(l), 0);
  const columns = useContext(Columns);
  const spent = rows.reduce((n, l) => n + spentOn(l.id), 0);
  // Summed the same way the rows are, so a folded category and its open one
  // cannot disagree about what is left in it.
  const carried = rows.reduce((n, l) => n + carryOf(l), 0);

  return (
    <View testID="category-section" style={[styles.section, !shut && rows.length > 0 && styles.sectionOpen]}>
      {/* The boundary ABOVE this heading: the end of whatever is drawn over
          it. Every entry carries its own line this way, so the last one in
          the list is the only case the screen has to draw itself. */}
      {drag.slot === headIdx && <View style={styles.dropLine} testID="budget-drop-line" />}
      {/*
        THE HEADING IS A DROP TARGET, and it has to be measured to be one —
        see the screen's `flatRows`. Registered whether the category is open
        or shut, which is what lets a line be dropped into a folded one.
      */}
      <View
        style={styles.head}
        ref={drag.registerRow(headIdx)}
        collapsable={false}
        {...assignmentContext(rows.length > 0 && !(edit && naming === category.id) ? onAssignCategory : undefined)}
      >
        <View style={styles.headMain}>
          <Pressable
            onPress={onToggle}
            onLongPress={() => onFoldAll(!shut)}
            delayLongPress={LONG_PRESS_MS}
            disabled={edit}
            style={styles.headCaret}
            accessibilityRole="button"
            accessibilityLabel={`${shut ? 'Expand' : 'Fold'} ${category.name || 'Untitled'}`}
            accessibilityState={{ expanded: !shut }}
            accessibilityHint="Hold to fold or unfold every category"
            testID={`category-head-${category.id}`}
          >
            <View style={styles.chev}><Arrow to={shut ? 'right' : 'down'} /></View>
            <Dot colors={[category.color]} size={11} />
          </Pressable>
          {edit && naming === category.id ? (
            <NameField
              value={category.name}
              style={[styles.headName, styles.headNameFill]}
              step="keep"
              onDone={(next) => {
                setNaming(null);
                if (next !== category.name && next !== '') onRenameCategory(category, next);
              }}
              testID={`category-name-input-${category.id}`}
            />
          ) : (
            <Pressable
              onPress={edit ? () => setNaming(category.id) : (event) => onAssignCategory(tapPoint(event))}
              disabled={!edit && rows.length === 0}
              {...(edit ? KEEP_FOCUS : {})}
              style={[styles.headAction, larger && styles.headWrap]}
              accessibilityRole="button"
              accessibilityLabel={`${edit ? 'Rename' : 'Budget actions for'} ${category.name || 'Untitled'}`}
              testID={`category-action-${category.id}`}
            >
              <Text step="keep" style={[styles.headName, larger ? styles.headNameWhole : styles.headNameFill]} numberOfLines={1}>{category.name || 'Untitled'}</Text>
              <Money
                style={[styles.headNum, larger && styles.headNumEnd]}
                step="small"
                cents={availableOf(budgeted, spent, carried)}
                testID={`category-available-${category.id}`}
                tone
              />
            </Pressable>
          )}
        </View>

        {edit ? (
          <DoubleTap
            onConfirm={() => onDeleteCategory(category)}
            label={`Delete ${category.name} and un-file its transactions`}
            testID={`category-delete-${category.id}`}
          />
        ) : (
          /* Adds a LINE, not a transaction. */
          readOnly ? null : <Pressable
            onPress={onAdd}
            style={styles.headAdd}
            accessibilityRole="button"
            accessibilityLabel={`Add a line to ${category.name}`}
            testID={`category-add-${category.id}`}
          >
            <Text style={styles.headAddText}>+</Text>
          </Pressable>
        )}
      </View>

      {!shut && rows.length === 0 && (
        <View ref={drag.registerRow(emptyIdx)} collapsable={false}>
          {/* An empty category's placeholder IS that category as far as a
              drop is concerned — it is the only thing standing where its
              rows would be. */}
          {drag.slot === emptyIdx && <View style={styles.dropLine} testID="budget-drop-line" />}
          <Text style={styles.sectionEmpty} testID="category-empty">
            Nothing budgeted here yet — tap + to add a line
          </Text>
        </View>
      )}

      {!shut && rows.length > 0 && (
        <View style={[styles.colHead, columns?.kind === 'two' && styles.wrap]}>
          {/*
            MARKS, not words — see Icons.tsx. At 56 points a column
            `BUDGETED` and `AVAILABLE` broke mid-word on a phone and drew as
            `BUDGETE / D`. The accessibility label carries the word, so a
            screen reader still hears "Assigned" where an eye sees a tick.

            …and since 2026-09-18 so does a TIP: hover one on the Mac, tap one
            on a phone, and it says which column it is. The word was reaching
            everybody except the people looking straight at it.

            COLOURED, and named by the owner on 2026-09-21: "the icon for needed
            should be a yellow flag, assigned is a green check mark, spent is
            a red $, and available is a green $." Which makes the last two one
            shape in two colours — the reverse of how these four were first
            drawn, where every mark had to be a different SHAPE because
            colour was not carrying anything. It works because those two are
            the halves of one idea, what went out and what is left, and
            because the colours are this app's existing three: gold for
            asking, `positive` for money there, `danger` for money gone.

            The marks are FIXED colours over numbers that change colour —
            `lineTone` paints a row's figures yellow, red, green or grey. A
            head saying what a column IS, above numbers saying how that
            column is doing, is the distinction to keep if either moves.

            ASSIGNED, not "budgeted". It is what the bar at the top of this
            screen calls the same number and what the owner calls it; the stored
            field is `budget` and always was, and a column head is not the
            place to make anyone care about that.
          */}
          <Tip style={[styles.colLabel, columnWidth(columns, 0)]} text="Needs" testID="col-needs">
            <FlagIcon />
          </Tip>
          <Tip style={[styles.colLabel, columnWidth(columns, 1)]} text="Assigned" testID="col-budgeted">
            <CheckIcon />
          </Tip>
          <Tip style={[styles.colLabel, columnWidth(columns, 2)]} text="Spent" testID="col-spent" onPress={onSpentCategory}>
            <DollarIcon color={T.danger} />
          </Tip>
          <Tip style={[styles.colLabel, columnWidth(columns, 3)]} text="Available" testID="col-available">
            <DollarIcon color={T.positive} />
          </Tip>
        </View>
      )}

      {!shut && rows.map((l) => {
        const i = flatIdxOf(l.id);
        return (
        <View key={l.id} ref={drag.registerRow(i)} collapsable={false}
          {...assignmentContext(edit && naming === l.id ? undefined : (at) => onAssignLine(l.id, at))}
        >
          {/* One line, at the boundary the row would land on. Nothing else
              moves while a drag is live — a list that rearranges under a
              moving finger is a list you cannot aim at. */}
          {drag.slot === i && <View style={styles.dropLine} testID="budget-drop-line" />}
          <LineRow
            line={l}
            spent={spentOn(l.id)}
            budgeted={budgetOf(l)}
            carry={carryOf(l)}
            snoozed={snoozed.has(l.id)}
            set={set}
            edit={edit}
            picked={picked.includes(l.id)}
            onPick={() => onPick(l.id)}
            naming={naming === l.id}
            onName={() => setNaming(l.id)}
            onAssignments={(at) => onAssignLine(l.id, at)}
            onNamed={(next) => {
              setNaming(null);
              if (next !== l.name && next !== '') onRenameLine(l, next);
            }}
            onEditAmount={onEditAmount}
            onSpent={() => onSpentLine(l.id)}
            onDelete={() => onDeleteLine(l)}
            onSnooze={(next) => onSnoozeLine(l, next)}
            grip={canDrag ? drag.gripFor(i) : undefined}
            lifted={drag.dragIdx === i}
            dy={drag.dragIdx === i ? drag.dragDy : 0}
          />
        </View>
        );
      })}
    </View>
  );
}

function LineRow({
  line, spent, budgeted, carry, set, edit, picked = false, snoozed = false, onPick, naming, onName, onNamed,
  onEditAmount, onAssignments, onSpent, onDelete, onSnooze, grip, lifted, dy, fixed = false,
}: {
  line: Line;
  spent: number;
  /**
   * What this line is budgeted IN THE ACTIVE SET.
   *
   * Passed in rather than read off the line, because `line.budget` is only
   * the All Time answer, which nothing draws — the MONTH has its own record
   * (core/views.ts), and that is what a row shows.
   */
  budgeted: number;
  /**
   * Assigned to this line in EARLIER months and still here — see `carried`.
   *
   * It is not drawn as a column of its own: four money columns is already
   * what forced this row onto two lines, and the place it shows is
   * AVAILABLE, which is the number it is actually part of.
   */
  carry: number;
  snoozed?: boolean;
  /** Which set the pad should write a change into. */
  set: string;
  edit: boolean;
  /** Is this line picked out? Always false on the No Category row. */
  picked?: boolean;
  onPick?: (() => void) | undefined;
  naming: boolean;
  onName: () => void;
  onNamed: (next: string) => void;
  onEditAmount: (pick: LinePick, field: LineField, at: Anchor) => void;
  onAssignments?: (at: AssignmentPoint) => void;
  onSpent: () => void;
  onDelete: () => void;
  onSnooze: (next: boolean) => void;
  grip: object | undefined;
  lifted: boolean;
  dy: number;
  /**
   * A row with NO RECORD behind it — the No Category line. It draws the
   * same four columns, but a name that snoozes nothing and amounts that
   * open a pad with nothing to write into are controls that lie, so its
   * name and amounts are plain text.
   */
  fixed?: boolean;
}) {
  const locked = fixed || useIsReadOnly();
  const columns = useContext(Columns);
  // The blank above the name shrinks as its line grows with the text setting; the selector stays on the middle of what is drawn.
  const blank = Math.max(0, TAP - NAME_FOOT - NAME_LINE * useTextScale());
  // Only Available carries the line's tone; the other three are muted, and a snoozed line is gray throughout.
  const cell = (i: number) => [
    styles.rowNum,
    i === 3 ? [styles.rowAvailable, toneStyle(tone)] : tone === 'snoozed' ? styles.toneSnoozed : null,
    columnWidth(columns, i),
    columns !== null && amountSizes[numSize],
  ];
  const nameRef = useRef<View>(null);
  // The menu hangs under the name, wherever the press, the key or the screen reader came from.
  const openActions = () => {
    if (onAssignments === undefined) return;
    const node = nameRef.current;
    if (node === null) { onAssignments({ x: NaN, y: NaN }); return; }
    node.measureInWindow((x, y, w, h) => onAssignments({ x: x + Math.min(w, TAP * 3) / 2, y: y + h }));
  };
  // One size for the whole screen, set on the style and kept as written; two by two takes the largest.
  const numSize: AmountSize = columns?.kind === 'four' ? columns.size : 15;
  const numStep = columns === null ? undefined : 'keep';
  const pick = { line, spent, budgeted, carry, set };
  // One word, from core. Four colours decided in a component is four chances
  // for the Mac and the phone to disagree about what a yellow line means.
  // The line is handed over wearing THIS SET's amount, so a month where the
  // groceries are unfunded reads red there and nowhere else.
  const tone = lineTone({ needs: line.needs, snoozed, budget: budgeted }, spent, carry);
  const asleep = tone === 'snoozed';
  const shownName = line.name === '' ? 'Untitled' : line.name;
  const nameText = <Text step="body" style={[styles.rowName, asleep && styles.toneSnoozed]} numberOfLines={1}>{shownName}</Text>;
  return (
    <Animated.View
      style={[
        styles.row,
        lifted && styles.rowLifted,
        { transform: [{ translateY: dy }], zIndex: lifted ? 2 : 0 },
      ]}
      testID={`line-row-${line.id}`}
    >
      {/* The picked tint, drawn behind the line: it sits around the name and amounts rather than the gap above them. */}
      {picked && <View style={styles.rowPicked} pointerEvents="none" />}
      {/*
        THE SELECTOR, beside both of the line's rows, and drawn whether or not edit mode is on — the ledger's dot, in the
        ledger's shape.

        Never on the No Category row: there is no record to select.
      */}
      {locked || onPick === undefined ? <View style={styles.pickCol} /> : (
        <Pressable
          onPress={onPick}
          style={[styles.pickCol, { paddingTop: blank }]}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: picked }}
          accessibilityLabel={picked ? `${line.name} selected` : `Select ${line.name}`}
          testID={`line-pick-${line.id}`}
        >
          <View style={[styles.box, picked && styles.boxPicked]}>
            {picked && <CheckMark size={11} color={T.bg} />}
          </View>
        </Pressable>
      )}
      <View style={styles.rowBody}>
      {/*
        TWO LINES, always — the owner, 2026-09-15: four money columns and a name on one line cut one or the other short.
      */}
      <View style={styles.rowTop}>
      {naming ? (
        <View style={[styles.nameFill, styles.nameBox]}>
          <NameField
            value={line.name}
            style={styles.rowName}
            onDone={onNamed}
            testID={`line-name-input-${line.id}`}
          />
        </View>
      ) : edit ? (
        <Pressable
          onPress={onName}
          {...KEEP_FOCUS}
          style={[styles.nameFill, styles.nameBox]}
          accessibilityRole="button"
          accessibilityLabel={`Rename ${line.name}`}
          testID={`line-name-${line.id}`}
        >
          {nameText}
        </Pressable>
      ) : locked ? (
        <View style={[styles.nameFill, styles.nameBox]} testID={`line-name-${line.id}`}>{nameText}</View>
      ) : (
        // The name is the snooze (the owner, 2026-12-23); holding it is the menu a tap used to open. Right click reaches
        // the same menu through the row's own context menu.
        <Pressable
          onPress={() => onSnooze(!snoozed)}
          onLongPress={openActions}
          delayLongPress={LONG_PRESS_MS}
          style={styles.nameFill}
          accessibilityRole="button"
          accessibilityState={{ selected: snoozed }}
          aria-pressed={snoozed}
          accessibilityLabel={snoozed ? `Wake ${shownName}` : `Snooze ${shownName}`}
          accessibilityHint="Hold for budget actions"
          accessibilityActions={[{ name: 'budgetActions', label: 'Budget actions' }]}
          onAccessibilityAction={(event) => { if (event.nativeEvent.actionName === 'budgetActions') openActions(); }}
          testID={`line-name-${line.id}`}
        >
          <View ref={nameRef} style={styles.nameBox} testID={`line-snooze-${line.id}`}>{nameText}</View>
        </Pressable>
      )}
      {/* The grip is at the right, so turning edit mode on moves no name sideways (2026-12-23; it sat in the indent). */}
      {grip !== undefined && (
        <View style={styles.grip} accessibilityLabel="Drag to reorder" testID={`line-grip-${line.id}`} {...grip}>
          <Text style={styles.gripText}>≡</Text>
        </View>
      )}
      {edit && (
        <View style={styles.rowDelete}>
          <DoubleTap
            onConfirm={onDelete}
            label={`Delete ${line.name}`}
            testID={`line-delete-${line.id}`}
          />
        </View>
      )}
      </View>

      <View style={[styles.rowNums, columns?.kind === 'two' && styles.wrap]}>
      {/* What the line is AIMING at. Editable like the other two. */}
      <AmountCell
        onPress={(at) => onEditAmount(pick, 'needs', at)}
        fixed={locked}
        label={`Needs ${formatAmount(line.needs)}`}
        tip="Needs"
        testID={`line-needs-tap-${line.id}`}
      >
        <Money
          style={cell(0)}
          step={numStep}
          cents={line.needs}
          testID={`line-needs-${line.id}`}
        />
      </AmountCell>

      {/* Each editable NUMBER opens the pad on this page. Not a screen:
          changing one number is a two-second thought, and a full editor for
          it hides the list you were reading to decide. */}
      <AmountCell
        onPress={(at) => onEditAmount(pick, 'budget', at)}
        fixed={locked}
        label={`Assigned ${formatAmount(budgeted)}`}
        tip="Assigned"
        testID={`line-budgeted-tap-${line.id}`}
      >
        <Money
          style={cell(1)}
          step={numStep}
          cents={budgeted}
          testID={`line-budgeted-${line.id}`}
        />
      </AmountCell>
      <Tip
        text="Spent"
        label={`Spent ${formatAmount(spent)}`}
        above
        testID={`line-spent-tap-${line.id}`}
        onPress={onSpent}
      >
        <Money style={cell(2)} step={numStep} cents={spent} testID={`line-spent-${line.id}`} />
      </Tip>
      <AmountCell
        onPress={(at) => onEditAmount(pick, 'available', at)}
        fixed={locked}
        label={`Available ${formatAmount(availableOf(budgeted, spent, carry))}`}
        tip="Available"
        testID={`line-available-tap-${line.id}`}
      >
        <Money
          style={cell(3)}
          step={numStep}
          cents={availableOf(budgeted, spent, carry)}
          testID={`line-available-${line.id}`}
        />
      </AmountCell>
      </View>
      </View>
    </Animated.View>
  );
}

/**
 * A delete that needs two presses, the second one meaning it.
 *
 * The owner, 2026-09-15: "a delete button appears which needs the double press to
 * confirm." Not a modal, because a modal for every line is four taps to
 * remove four lines and a dialog that gets dismissed without being read. The
 * button ARMS instead — it turns red and says so — and disarms itself after a
 * few seconds, so a press left lying around under a thumb that moved on does
 * not stay dangerous.
 *
 * The timer is cleared on unmount. Without that, a row deleted by its own
 * confirm leaves a timeout holding a setState on a component that is gone.
 */
function DoubleTap({ onConfirm, label, testID }: {
  onConfirm: () => void;
  label: string;
  testID: string;
}) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current); }, []);

  return (
    <Pressable
      onPress={() => {
        if (armed) {
          if (timer.current !== null) clearTimeout(timer.current);
          setArmed(false);
          onConfirm();
          return;
        }
        setArmed(true);
        timer.current = setTimeout(() => setArmed(false), 4000);
      }}
      style={[styles.del, armed && styles.delArmed]}
      accessibilityRole="button"
      accessibilityLabel={armed ? `${label} — press again to confirm` : label}
      accessibilityState={{ selected: armed }}
      testID={testID}
    >
      {armed
        ? <Text style={styles.delText} testID={`${testID}-armed`}>Sure?</Text>
        : <XIcon color={T.dim} size={12} />}
    </Pressable>
  );
}

/**
 * A name, edited in place.
 *
 * The field wears the SAME type and no padding of its own, so swapping one
 * for the other changes no measurement — the row does not nudge as you touch
 * it. Blur commits and so does Return; there is no cancel, because the change
 * is one field, it is visible the moment it lands, and typing it back is how
 * it is undone. The same bargain the Transactions tab's inline editor makes.
 */
function NameField({ value, style, step = 'body', onDone, testID }: {
  value: string;
  style: object;
  step?: TextStep;
  onDone: (next: string) => void;
  testID: string;
}) {
  const [text, setText] = useState(value);
  useUnsaved(text !== value);
  const field = useRef<TextInput>(null);
  /*
   * The blur that arrives with the tap that OPENED this field is not a person
   * leaving it.
   *
   * Mount, autofocus, and then the same click finishes on the document and
   * takes focus away again — so `onBlur` committed and closed the editor in
   * the tick it opened, and a rename looked like a button that did nothing.
   * `preventDefault` on the opening mousedown was tried first and does not
   * stop it.
   *
   * So the first blur inside this window hands focus BACK instead of
   * committing. After it, blur means what it says. Measured at 250ms because
   * the spurious one lands in the same frame; a person cannot tap, aim
   * elsewhere and land it inside a quarter of a second.
   */
  const opened = useRef(Date.now());
  return (
    <TextInput
      ref={field}
      value={text}
      onChangeText={setText}
      onBlur={() => {
        if (Date.now() - opened.current < 250) { field.current?.focus(); return; }
        onDone(text.trim());
      }}
      onSubmitEditing={() => onDone(text.trim())}
      step={step}
      style={[style, styles.nameField]}
      autoFocus
      selectTextOnFocus
      returnKeyType="done"
      testID={testID}
    />
  );
}

/**
 * An amount you can tap, which reports WHERE it is.
 *
 * `measureInWindow` rather than an onLayout offset: the row sits inside a
 * ScrollView inside a couple of Views, so a layout position is relative to
 * whichever parent asked, and the pad is placed against the window. Measuring
 * at press time also means a scrolled list gives the right answer.
 */
function AmountCell({ onPress, label, tip, testID, children, fixed = false }: {
  onPress: (at: Anchor) => void;
  label: string;
  /** Not a control: draw the number and nothing else. */
  fixed?: boolean;
  /**
   * Which column this is, for the tip — the owner, 2026-09-18: "tooltip should
   * appear over numbers as well."
   *
   * HOVER ONLY, and that is not an omission. A tap on one of these opens the
   * pad, which is a better answer to "what is this number" than a word is;
   * the mark at the head of the column is the one that flashes when tapped,
   * for the surface with no pointer to hover with.
   */
  tip: string;
  testID: string;
  children: React.ReactNode;
}) {
  const box = useRef<View>(null);
  const t = useTip();
  if (fixed) return <View accessibilityLabel={label}>{children}</View>;
  return (
    <Pressable
      ref={box}
      onHoverIn={t.hover.onHoverIn}
      onHoverOut={t.hover.onHoverOut}
      onPress={() => {
        const node = box.current;
        if (node === null) { onPress({ x: 0, y: 0, w: 0, h: 0 }); return; }
        // No measurement available is not a failure: the box falls back to
        // the top of the screen, centred, which is where it used to live.
        node.measureInWindow((x, y, w, h) => onPress({ x, y, w, h }));
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
    >
      {children}
      <TipBubble text={tip} shown={t.shown} above />
    </Pressable>
  );
}

/**
 * The colour a line's numbers carry, from core's one-word verdict.
 *
 * Gray for snoozed, red for overspent, yellow for short of its target, green
 * for funded — the owner, 2026-09-15. The mapping lives here and the DECISION
 * lives in core, which is the split that keeps two surfaces from disagreeing
 * about what a colour means.
 */
function toneStyle(tone: LineTone): object {
  return tone === 'snoozed' ? styles.toneSnoozed
    : tone === 'over' ? styles.toneOver
    : tone === 'short' ? styles.toneShort
    : styles.toneFunded;
}

/**
 * A money column.
 *
 * `tone` colours it: an overspent line is the one thing on this screen that
 * has to be seen without reading, and it is the only place red is used here.
 */
function Money({ cents, style, testID, tone = false, step }: {
  cents: number; style: object; testID: string; tone?: boolean; step?: TextStep | undefined;
}) {
  return (
    <Text
      {...(step === undefined ? null : { step })}
      style={[style, tone && cents < 0 && styles.over, tone && cents > 0 && styles.under]}
      numberOfLines={1}
      testID={testID}
    >
      {formatAmount(cents)}
    </Text>
  );
}

/** A money column where the layout gives none of its own. */
const COL = 72;
/**
 * How far a line's name and amounts sit in from its block's padding: the selector and the gap after it (the owner,
 * 2026-12-23; it also held the grip from 2026-09-21).
 */
const LINE_INDENT = 28;
/** A line's name sits this far in from the block's padding: a step in from its category's name (the owner, 2026-12-23). */
const NAME_INDENT = 42;
/** A line's name: its line (rowName's lineHeight) and the room under it. */
const NAME_LINE = 23;
const NAME_FOOT = 3;

/** The amounts' sizes (budgetColumns.ts), registered so the page carries no inline size. */
const amountSizes = StyleSheet.create(
  Object.fromEntries(AMOUNT_SIZES.map((size) => [size, { fontSize: size }])) as Record<AmountSize, { fontSize: number }>,
);

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: T.bg },
  total: { color: T.dim, fontSize: 14, lineHeight: 20, flexShrink: 0 },
  totalNum: { color: T.text, fontSize: 18, fontWeight: '600', lineHeight: 23, fontVariant: ['tabular-nums'] },
  // Never shrinks: its arrows are 44pt targets and its name is tabular so
  // that stepping through the year does not shuffle them. It shared this row
  // with a shrinkable view name until 2026-09-21 and has it to itself now.
  monthRow: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: SPACE.sm },
  monthArrow: { minWidth: TAP, minHeight: TAP, alignItems: 'center', justifyContent: 'center' },
  // Tabular so stepping through the year does not shuffle the arrows about.
  monthName: {
    color: T.text, fontSize: 18, fontWeight: '600',
    minWidth: 160, textAlign: 'center', fontVariant: ['tabular-nums'],
  },
  // The thin line between the totals and what is overspent.
  coverageRow: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: SPACE.sm, marginHorizontal: SPACE.lg,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: T.cardEdge, paddingTop: SPACE.xs,
  },
  coverage: { color: T.dim, fontSize: 14 },
  textButton: { minHeight: TAP, justifyContent: 'center' },
  balanceButton: { marginLeft: 'auto' },
  textButtonLabel: { color: T.accent, fontSize: 14, fontWeight: '600' },
  textButtonDisabled: { color: T.faint },
  // Even across the width; a third figure that will not fit drops to a second row whole.
  totals: {
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: SPACE.md, rowGap: SPACE.sm,
    paddingHorizontal: SPACE.lg, paddingTop: SPACE.md, paddingBottom: SPACE.sm,
  },
  list: { paddingHorizontal: SPACE.sm, paddingBottom: 48, flexGrow: 1, gap: 10 },
  // One soft block per section, with no lines inside it (the owner, 2026-12-23).
  section: { backgroundColor: T.block, borderRadius: 14, paddingHorizontal: SPACE.md, paddingVertical: SPACE.xs },
  sectionOpen: { paddingBottom: 14 },
  head: { flexDirection: 'row', alignItems: 'center' },
  headMain: { flexDirection: 'row', alignItems: 'center', flex: 1, minHeight: TAP },
  // A 44pt target that reaches into the block's padding, so the name starts where the lines' amounts do.
  headCaret: { flexDirection: 'row', alignItems: 'center', gap: 3.5, width: TAP, height: TAP, marginLeft: -SPACE.sm, paddingLeft: SPACE.sm },
  headAction: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: TAP },
  // Larger text on a phone: a name and amount that do not fit side by side take two lines, the name first.
  headWrap: { flexWrap: 'wrap', rowGap: 0 },
  headNameWhole: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', maxWidth: '100%' },
  headNumEnd: { marginLeft: 'auto' },
  chev: { width: 14, height: 20, alignItems: 'center', justifyContent: 'center' },
  // Gold, like every section name in the app — see theme.ts.
  headName: { color: T.gold, fontSize: 19, lineHeight: 24, fontWeight: '600', minWidth: 0 },
  headNameFill: { flex: 1 },
  headNameNone: { marginRight: SPACE.sm },
  headNum: {
    color: T.dim, fontSize: 15, lineHeight: 20, fontWeight: '600', flexShrink: 0,
    textAlign: 'right', fontVariant: ['tabular-nums'],
  },
  headAdd: { width: TAP, height: TAP, alignItems: 'center', justifyContent: 'center', marginRight: -SPACE.md },
  headAddText: { color: T.accent, fontSize: 22, lineHeight: 24, fontWeight: '400' },
  // The marks stand right over their columns. Drawn above the line under them, so a tip hanging off one is not painted
  // over; the line's top is blank, so they may reach into it.
  colHead: {
    flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, justifyContent: 'flex-end',
    marginBottom: -SPACE.sm, zIndex: 2,
  },
  wrap: { flexWrap: 'wrap' },
  colLabel: { width: COL, flexShrink: 1, alignItems: 'flex-end', justifyContent: 'center' },
  // The selector beside a column of two lines.
  row: { flexDirection: 'row' },
  rowBody: { flex: 1, minWidth: 0 },
  // Line one: the name, and (in edit mode) the grip and delete.
  rowTop: { flexDirection: 'row', alignItems: 'flex-end', minHeight: TAP },
  // Line two: the four money columns, hard right under their marks.
  rowNums: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, justifyContent: 'flex-end', minHeight: 19 },
  nameFill: { flex: 1, minWidth: 0 },
  // 44 tall with the name at its foot: the blank above it parts one line from the next, and belongs to the target.
  // Not selectable: a finger held on it asks for the menu, not for the word.
  nameBox: { minHeight: TAP, justifyContent: 'flex-end', paddingBottom: NAME_FOOT, paddingLeft: NAME_INDENT - LINE_INDENT, userSelect: 'none' },
  // A row riding the finger paints over its neighbours, so it has to be opaque.
  rowLifted: { backgroundColor: T.picked, borderRadius: 10, opacity: 0.96 },
  grip: { width: SPACE.xl, height: 29, alignItems: 'center', justifyContent: 'center', marginLeft: SPACE.sm },
  rowDelete: { paddingBottom: 3 },
  gripText: { color: T.faint, fontSize: 15, lineHeight: 18 },
  rowName: { color: T.text, fontSize: 18, lineHeight: 23 },
  nameField: { padding: 0, margin: 0, backgroundColor: 'transparent' },
  rowNum: {
    color: T.muted, fontSize: 15, lineHeight: 19, width: COL, flexShrink: 1,
    textAlign: 'right', fontVariant: ['tabular-nums'],
  },
  rowAvailable: { fontWeight: '600' },
  /*
   * The delete, in edit mode only — 22 points, not 28, and never touching the
   * name it belongs to (the owner, 2026-09-16: "the X button should have proper
   * spacing and not be so large").
   *
   * It was the heaviest mark on the screen: a bordered 28pt circle around a
   * 15pt cross, next to 13pt numbers and a 15pt name, sitting flush against
   * whatever ended the row. The circle is what carries the weight, so the
   * circle is what came down; the cross follows it to 12 so the ring keeps
   * its breathing room rather than tightening around the glyph.
   */
  del: {
    width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center',
    borderWidth: RING, borderColor: T.cardEdge,
    marginLeft: SPACE.sm,
  },
  /*
   * ARMED IT IS A PILL, not a circle. "Sure?" is about 30 points of text and
   * the circle is 22 — a fixed width here clipped the word that is the whole
   * point of the second press. `auto` lets it grow and the padding keeps it
   * from reading as a label with a border round it.
   */
  delArmed: {
    backgroundColor: T.danger, borderColor: T.danger,
    width: 'auto', paddingHorizontal: SPACE.sm,
  },
  delText: { color: '#ffffff', fontSize: 11, fontWeight: '600' },
  dropLine: { height: 2, backgroundColor: T.accent, marginLeft: NAME_INDENT },
  // The four states a line can be in — see core's `lineTone`. Gray reads as
  // "not asking", which is exactly what a snoozed line is, and it stays readable (3:1 on the block).
  toneSnoozed: { color: T.asleep },
  toneOver: { color: T.danger },
  toneShort: { color: T.gold },
  toneFunded: { color: T.positive },
  // Kept for the category heading, which has no target of its own to be
  // short of and so only ever answers "is there any left".
  over: { color: T.danger },
  under: { color: T.positive },
  // The selector's column: the circle, beside both of the line's rows. Its target reaches the block's edge.
  pickCol: { width: LINE_INDENT + SPACE.md, marginLeft: -SPACE.md, paddingLeft: 10, alignItems: 'flex-start', justifyContent: 'center' },
  box: {
    width: 18, height: 18, borderRadius: 999,
    borderWidth: 2, borderColor: T.asleep,
    alignItems: 'center', justifyContent: 'center',
  },
  // ACCENT: a selection is something you are doing right now.
  boxPicked: { backgroundColor: T.accent, borderColor: T.accent },
  rowPicked: { position: 'absolute', top: 10, bottom: -8, left: -SPACE.sm, right: -SPACE.sm, borderRadius: 10, backgroundColor: T.picked },
  assignmentOverlay: { flex: 1 },
  assignmentMenu: {
    position: 'absolute', backgroundColor: T.card, borderRadius: 12, padding: ringPad(SPACE.md),
    borderColor: T.cardEdge, borderWidth: RING,
    shadowColor: '#000', shadowOpacity: 0.55, shadowRadius: 14, shadowOffset: { width: 0, height: 5 },
    elevation: 8,
  },
  assignmentTitle: { color: T.text, fontSize: 15, lineHeight: 20, fontWeight: '500' },
  assignmentActions: { flexDirection: 'row', justifyContent: 'space-between' },
  sectionEmpty: { color: T.faint, fontSize: 14, paddingVertical: SPACE.sm, paddingLeft: NAME_INDENT },
  empty: {
    flexGrow: 1, alignItems: 'center', justifyContent: 'center',
    gap: SPACE.xs, padding: SPACE.xl,
  },
  emptyTitle: { color: T.text, fontSize: 17 },
});
