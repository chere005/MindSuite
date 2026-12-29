/**
 * The one screen: a header that says Transactions, the running total, the
 * list, and the + that opens the form.
 */
import { RING, ringPad } from './ring';
import {
  createContext, memo, useCallback, useContext, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { Animated, PanResponder, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions, type PanResponderInstance, type TextStyle } from 'react-native';
import { Text, TextInput } from './Typography';
import { CheckMark } from './components/CheckMark';
import {
  EMPTY_TXN_FILTER, INCOME, INCOME_NAME, LONG_PRESS_MS, amountDigits, amountInput, amountSeed, claimsSwipe,
  clearedTotal, dropTarget, filterTransactions, foldLevel, formatAmount, formatDay, hasTxnFilter, parseAmount, pickTap, rowTap,
  selectedTotal, slotEntries, splitLabel,
  signedCents, sortTxns, swipeArms, toggleSelected, today, total,
  type Account, type AmountMode, type Category, type CategoryChoice, type SortMode, type Txn, type TxnFilter,
} from '@acctmind/core';
import { CategoryMenu, NO_CATEGORY } from './CategoryPick';
import { AcceptCategory } from './AcceptCategory';
import { Dot } from './Dot';
import { SectionPick } from './SectionPick';
import { SortPick } from './SortPick';
import { TransactionFilters } from './TransactionFilters';
import {
  ClipboardIcon, DuplicateIcon, HammerIcon, PencilIcon, XIcon,
} from './Icons';
import { PickBar } from './PickBar';
import { amountWidth } from './budgetColumns';
import { useNarrowPhone } from './narrow';
import { OFFSCREEN_ROW, sectionLimits, useProgressive, type DrawnSection } from './progressive';
import { useRowDrag, type RowDrag } from './rowdrag';
import { TipBubble, useTip } from './Tip';
import { BarRow, CircleBtn, TopBar } from './TopBar';
import { Arrow } from './Icons';
import { SPACE, T, TAP } from './theme';
import { useUnsaved } from './unsaved';
import { useIsReadOnly } from './readonly';

export type RowAction = 'edit' | 'split' | 'accept-category' | 'duplicate' | 'copy' | 'delete';

/** One field of a row, changed in place — including, since 2026-09-25, its line. */
export type InlinePatch = { name?: string; amount?: number; category?: string | null };

type Props = {
  txns: readonly Txn[];
  /** Add a transaction to this account. */
  onAdd: (account: string) => void;
  /** A row was held down and an action chosen. */
  onAction?: ((action: RowAction, txn: Txn) => void) | undefined;
  /**
   * A row was dropped somewhere: the account it joins, and the row it lands
   * ABOVE (`null` for the end of that account).
   *
   * It took `(txn, shown, index)` until 2026-09-21 — an index into ONE
   * account's own list, which is the shape of a drag that could never leave
   * it. The owner: "make it possible to drag items between sections and folders…
   * anywhere that has folders and sections and dragging items." An account
   * is this screen's section, and a destination plus a neighbour is the pair
   * that says both halves.
   */
  onMove?: ((txn: Txn, account: string, beforeId: string | null) => void) | undefined;
  /** One field of one row was edited in place. */
  onInline?: ((txn: Txn, patch: InlinePatch) => void) | undefined;
  /** The date on a row was tapped — the caller opens the day grid. */
  onDate?: ((txn: Txn) => void) | undefined;
  /** The cleared box on a row was flipped. Absent where the ledger is read-only. */
  onCleared?: ((txn: Txn, cleared: boolean) => void) | undefined;
  /**
   * Open the pairing screen. Absent on the surfaces that cannot sync over a
   * local network — the web and Android — so the control is missing rather
   * than present and inert.
   */
  onDevices?: (() => void) | undefined;
  /** How many devices are connected, for the dot on that control. */
  peers?: number | undefined;
  /**
   * The cog and its menu, built once by App and handed to both screens.
   *
   * A NODE rather than four more props. Whole dollars, Import and Export are
   * App's to wire — none of them is about this screen — and threading them
   * through here only so this screen could re-assemble the same component
   * twice is how two menus end up disagreeing.
   */
  menu?: ReactNode;
  /** The Undo button, left of the pencil — App builds it for both screens. */
  undo?: ReactNode;
  /** The accounts, in order. There is always at least one — see ensureAccount. */
  accounts: readonly Account[];
  /** How the rows are ordered inside each account. */
  sort: SortMode;
  onSort: (mode: SortMode) => void;
  /**
   * How bare digits are read when a row's amount is edited in place — the
   * add form's pref and the add form's rule. InlineAmount said 'cents' as a
   * literal until 2026-09-30, so with Whole dollars on, a row selected and
   * typed over with 50 wrote $0.50.
   */
  amountMode: AmountMode;
  /** Which accounts are folded shut, by id. */
  collapsed: readonly string[];
  onCollapsed: (ids: readonly string[]) => void;
  /** Open the account manager — the only place an account is made. */
  onManage: () => void;
  /**
   * The budget lines, for the category column. Names only — a transaction
   * points at a LINE (v4), so this is what turns that id into a word.
   */
  lines: readonly CategoryChoice[];
  categoryOptions: readonly CategoryChoice[];
  /** The headings the lines sit under — the row's dropdown groups by them. */
  categories: readonly Category[];
  /**
   * A stated balance for an account. Core decides whether that is a
   * difference worth a transaction; this only reports what was typed.
   */
  /**
   * The balance as stated — of the whole account, or of what has CLEARED.
   *
   * The owner, 2026-09-18: a reconcile button beside the cleared figure as well
   * as beside the balance. They are the same gesture against two numbers: the
   * statement in your hand agrees with what has cleared, not with the whole
   * ledger, and a difference there is an adjustment the bank has already
   * settled — so the row it writes is cleared too.
   */
  onReconcile: (account: string, stated: number, what: Reconciled) => void;
  /**
   * Delete everything the pick bar has picked, in one press.
   *
   * Ids rather than rows: core's `tombstoneMany` takes the ids and the store
   * already holds the records, so handing whole `Txn`s back would be giving
   * the caller a copy it has to check is still current.
   */
  onDeleteMany?: ((ids: readonly string[]) => void) | undefined;
};

/**
 * Read-only mode takes every editing handler away: a screen with no `onAction`
 * has no pencil, no swipe-delete and no inline edit (each is drawn only when its
 * handler exists), and Section and Row hide the + and the reconcile hammer.
 */
export function TransactionsScreen(props: Props) {
  const readOnly = useIsReadOnly();
  const p: Props = readOnly ? {
    ...props, onAction: undefined, onMove: undefined, onInline: undefined, onDate: undefined,
    onCleared: undefined, onDeleteMany: undefined,
  } : props;
  return <TransactionsBody {...p} />;
}

function TransactionsBody({
  txns, onAdd, onAction, onDevices, peers = 0, menu, undo, accounts,
  sort, onSort, amountMode, collapsed, onCollapsed, onMove, onManage, lines, categoryOptions, categories, onReconcile,
  onInline, onDate, onCleared, onDeleteMany,
}: Props) {
  // Ordering is core's, not the list's — see spec/sort.json.
  const readOnly = useIsReadOnly();
  const [picking, setPicking] = useState(false);
  const [view, setView] = useState<string | null>(null);
  const [filter, setFilter] = useState(EMPTY_TXN_FILTER);
  const [filterOpen, setFilterOpen] = useState(false);
  const [resultFolds, setResultFolds] = useState<readonly string[]>([]);
  /*
   * The list is drawn from a DEFERRED copy of the filter: the search box
   * answers at once and the two thousand rows behind it catch up when the
   * thread is free (a second keystroke abandons the first's render rather than
   * queueing behind it). The SORT is not deferred: a menu that says "Amount"
   * over rows still in date order is a screen that disagrees with itself, and
   * the work after it is memoised and keyed, so the reorder is cheap.
   */
  const listFilter = useDeferredValue(filter);
  const filtered = hasTxnFilter(listFilter);
  const filterCount = Number(filter.category !== undefined) + Number(filter.status !== 'any')
    + Number(filter.from !== null || filter.through !== null);
  const folds = filtered ? resultFolds : collapsed;
  const setFolds = filtered ? setResultFolds : onCollapsed;

  // The filter, sort and totals are a pass over every row: made once per change
  // to their inputs, not once per render (the list renders again for every
  // slice it draws, and for every tap).
  const sections = useMemo(() => {
    const shown = view === null ? accounts : accounts.filter((a) => a.id === view);
    return shown.flatMap((account) => {
      const all = txns.filter((txn) => txn.account === account.id);
      const rows = filtered ? filterTransactions(all, listFilter) : all;
      if (filtered && rows.length === 0) return [];
      return [{ account, rows: sortTxns(rows, sort), balance: total(all), clearedBalance: clearedTotal(all) }];
    });
  }, [txns, accounts, view, filtered, listFilter, sort]);
  const anyRows = sections.some((sec) => sec.rows.length > 0);

  /*
   * id -> the line's name, for the category column.
   *
   * A Map built once per render rather than a `find` per row: the ledger is
   * nearly two thousand rows after a CSV import, and a linear scan per row
   * per render is the shape that makes a list feel slow for no visible
   * reason.
   */
  const lineNames = new Map([[INCOME, INCOME_NAME], ...lines.map((l) => [l.id, l.name] as const)]);
  const lineName = (id: string | null): string =>
    id === null ? '' : lineNames.get(id) ?? '';

  const toggle = (id: string) =>
    setFolds(folds.includes(id) ? folds.filter((c) => c !== id) : [...folds, id]);
  /**
   * Hold an account's caret, fold or unfold EVERY account — the collapse-all
   * button's job, moved onto the control it was describing (the owner,
   * 2026-09-16, across the whole test suite).
   *
   * `wasOpen` is the state of the caret that was HELD, not a toggle of a
   * remembered all-or-nothing: hold an open one and the ledger closes, hold a
   * closed one and it opens. So "put this all away" is one gesture on
   * whatever is still open, with no button state to read first.
   *
   * `shown`, not every account: folding one that is filtered out of view
   * would leave a surprise waiting behind the next pick.
   */
  const foldAllAccounts = (wasOpen: boolean) =>
    setFolds(foldLevel(sections.map(({ account }) => account.id), wasOpen));
  /**
   * Edit mode, for the whole page.
   *
   * The owner, 2026-08-21: "put a pencil icon button at the top for edit mode... no
   * more holding or double tapping for edit mode or having to exit edit mode
   * in this app." So the pencil is the only way in, EVERY row shows its
   * controls at once, and choosing one of them turns edit mode back off —
   * nobody has to remember they left it on.
   *
   * A page flag rather than a row id, and that is the substance of the change
   * rather than a detail: holding a row meant the app had a mode you could
   * enter by accident, on a gesture with no affordance, one row at a time.
   */
  const [edit, setEdit] = useState(false);
  /**
   * The rows picked out — MealMind's selection, brought over 2026-09-21.
   *
   * NOT TIED TO EDIT MODE any more, and that is the substance of the change
   * rather than a detail. It was cleared the moment the pencil went off, on
   * the reading that a selection you cannot see will surprise you; the dot
   * is drawn on every row at all times now, so there is no such moment — the
   * selection is visible whether the pencil is on or off, and the bar at the
   * foot says how many and what they come to even when the answer is none.
   * Clear is one press, an inch from the count it acts on.
   */
  const [picked, setPicked] = useState<readonly string[]>([]);
  const pickedSet = useMemo(() => new Set(picked), [picked]);
  /**
   * The field being typed into in place, if any.
   *
   * The owner, 2026-08-21: "a single tap on a transaction's name, amount, or date
   * should start editing in place (full edit screen can be entered by going
   * into edit mode then pressing the edit button)." So the common change —
   * a typo in a name, a wrong amount — costs one tap, and the form is for
   * when you want the whole record.
   *
   * One at a time, held here rather than in the row, so opening a second
   * closes the first. Two open inline fields is two half-finished edits and
   * no way to tell which one Return will land on.
   */
  const [inline, setInline] = useState<{ id: string; field: 'name' | 'amount' } | null>(null);
  // One state, one commit: the pencil, its label and every row's controls change
  // together, so no frame shows controls for a mode the header does not say. The
  // setter is stable, which keeps `leaveEdit` stable for the memoised rows.
  const leaveEdit = useCallback(() => { setEdit(false); setSwipedId(null); }, []);
  // Both directions clear the park. Edit mode HIDES it rather than cancelling
  // it, so without this the pencil pressed twice brought back a delete armed
  // on a row the finger left minutes ago.
  const enterEdit = () => { setSwipedId(null); setEdit(true); };
  /** The sort dropdown, open or not. Owned here so the bar row stays dumb. */
  const [sorting, setSorting] = useState(false);
  /** Is a row mid-drag anywhere? Only the ScrollView needs to know. */
  const [dragging, setDragging] = useState(false);
  /**
   * The row whose delete is parked by a swipe, if any.
   *
   * Up here rather than in the row, and one at a time, for the same reason
   * `openId` is: an armed delete left lying around under a finger that has
   * moved on is the state this app least wants.
   */
  const [swipedId, setSwipedId] = useState<string | null>(null);
  /**
   * The account whose total is open as a field, if any. One at a time, held
   * here rather than in the section, so opening a second closes the first —
   * two open reconciles is two half-stated balances and no way to tell which
   * Return will land on.
   */
  const [reconciling, setReconciling] = useState<{ account: string; what: Reconciled } | null>(null);
  const applyFilter = (next: TxnFilter) => {
    if (next === filter) return;
    setFilter(next);
    setResultFolds([]);
    setPicked([]);
    setSwipedId(null);
    setInline(null);
    setReconciling(null);
  };

  // A row that stops existing — deleted here, or deleted on another device
  // mid-gesture — must not leave a parked delete behind attached to nothing.
  if (swipedId !== null && !txns.some((t) => t.id === swipedId)) setSwipedId(null);

  /**
   * ALL MEANS ALL OF WHAT IS SHOWN, and a folded account is not shown.
   *
   * The account picker narrows it, because that is a decision about scope.
   * A FOLD does not get the same treatment even though both hide rows: it
   * is the person saying "not now", and All followed by Delete taking rows
   * out from behind one is the one outcome this bar must not have. With
   * everything folded All picks nothing, and the count saying 0 is the
   * honest answer — there is nothing on the screen to pick.
   */
  const visible = useMemo(() => sections.filter((sec) => !folds.includes(sec.account.id))
    .flatMap((sec) => sec.rows.map((t) => t.id)), [sections, folds]);
  const visibleIds = useMemo(() => filtered ? new Set(visible) : null, [filtered, visible]);
  const selection = visibleIds === null ? picked : picked.filter((id) => visibleIds.has(id));

  /**
   * EVERY DRAWN ENTRY, in one flat list — so a row can be dragged into
   * ANOTHER ACCOUNT (the owner, 2026-09-21).
   *
   * Each account owned its own `useRowDrag` until today, over its own rows,
   * so "somewhere else" was not a place the gesture could express. One hook
   * over one list is what makes it one, and core's `rowslots.ts` — the same
   * bytes suite canon and three sibling apps carry — is what turns the
   * boundary a finger lands on into an account and a neighbour. Its two
   * rules, both about the HEADING: the list is exactly what is DRAWN (a
   * folded account contributes its heading and none of its rows), and the
   * heading is an entry, which is what makes "the end of this account" a
   * place a row can land rather than a boundary spanning the heading. The
   * Budget tab does the same thing with the same rule.
   */
  /*
   * NO `empty` PLACEHOLDER HERE, unlike the Budget tab.
   *
   * An empty account already draws a heading and nothing else, so the space
   * between it and the next heading is the boundary that means "into this
   * account" — the walk-back rule in `rowslots.ts` answers with the section
   * ABOVE a header, which is exactly this one, and half of each heading is
   * plenty to aim at.
   *
   * A placeholder that appeared only while a drag was live was tried first
   * and was WRONG, not merely unnecessary: it pushed every heading below it
   * down 36 points the moment a finger went down, which breaks this app's
   * one rule about drag feedback — nothing moves during a drag — and made
   * the drop land a placeholder's height short of where it was aimed. The
   * budget keeps its placeholder because a category with no lines already
   * draws a real line of text there, at rest, that a drag does not move.
   */
  type FlatEntry =
    | { kind: 'row'; rec: Txn; sectionId: string }
    | { kind: 'head'; sectionId: string };
  const { flatRows, keyIdx } = useMemo(() => {
    const flat: FlatEntry[] = [];
    for (const { account, rows } of sections) {
      flat.push({ kind: 'head', sectionId: account.id });
      if (folds.includes(account.id)) continue;
      for (const t of rows) flat.push({ kind: 'row', rec: t, sectionId: account.id });
    }
    /*
     * Where each drawn entry sits in the flat list, by id — one pass, instead
     * of a `findIndex` per row (a quadratic walk on a two-thousand-row ledger).
     */
    const idx = new Map<string, number>();
    flat.forEach((x, i) => idx.set(x.kind === 'row' ? x.rec.id : headKey(x.sectionId), i));
    return { flatRows: flat, keyIdx: idx };
  }, [sections, folds]);

  /*
   * Rows and headings are registered with the drag BY KEY (`rowKey`/`headKey`)
   * and resolved to an index (`keyIdx`, above) only when a drag measures, so
   * an insert, delete or fold above a row does not change what that row is
   * handed and it can stay memoised.
   */
  const flatIdxOf = (id: string) => keyIdx.get(id) ?? -1;
  const headIdxOf = (id: string) => keyIdx.get(headKey(id)) ?? -1;
  // The drag reads these through its own ref, so it always sees the latest.
  const indexOfKey = (key: string) => keyIdx.get(key);

  // Draw the rows in slices on the way in: see `useProgressive`.
  const rowTotal = flatRows.length - sections.length;
  const drawn = useProgressive(rowTotal);
  // What each section drew at the last commit (read in render, written after a
  // commit, so a render that is abandoned changes nothing): see `sectionLimits`.
  const drawnBefore = useRef(new Map<string, DrawnSection>());
  const limits = sectionLimits(
    sections.map(({ account, rows }) => ({ id: account.id, count: rows.length, shut: folds.includes(account.id) })),
    drawnBefore.current,
    drawn,
  );
  useEffect(() => {
    drawnBefore.current = new Map(sections.map(({ account, rows }, at) => [account.id, { limit: limits[at] ?? 0, count: rows.length }]));
  });

  const drag = useRowDrag(flatRows.length, (from, to) => {
    const src = flatRows[from];
    if (src?.kind !== 'row') return;
    const target = dropTarget(slotEntries(flatRows), from, to);
    if (target === null) return;
    onMove?.(src.rec, target.sectionId, target.beforeId);
  }, indexOfKey);
  useEffect(() => { setDragging(drag.dragIdx !== null); }, [drag.dragIdx]);

  /*
   * A grip is offered when there is anywhere for the row to GO — and, as
   * before, only in CUSTOM order: a hand order the next render would undo is
   * worse than none. The test used to be "does this account hold more than
   * one row", which is the question a per-account drag asked; one row in
   * each of two accounts is now a move.
   */
  const canMove = edit && !filtered && drawn >= rowTotal && onMove !== undefined
    && (flatRows.filter((x) => x.kind === 'row').length > 1 || sections.length > 1);
  /*
   * Handlers whose identity never changes, reading the latest props through a
   * ref, so a memoised row is not handed a new function on every render of the
   * screen (the parent's callbacks are rebuilt each time the ledger changes).
   */
  const latest = useRef({ onAction, onInline, onDate, onCleared });
  latest.current = { onAction, onInline, onDate, onCleared };
  const stable: RowHandlers = useMemo(() => ({
    onPick: (id: string) => setPicked((p) => toggleSelected(p, id)),
    onInline: (t: Txn, patch: InlinePatch) => latest.current.onInline?.(t, patch),
    onDate: (t: Txn) => latest.current.onDate?.(t),
    onCleared: (t: Txn, c: boolean) => latest.current.onCleared?.(t, c),
    onAction: (a: RowAction, t: Txn) => latest.current.onAction?.(a, t),
  }), []);
  // What a row's category dropdown offers: through context, so only an OPEN
  // dropdown hears about it. Handed to every row as props, a reorder of the
  // choices (the list is ranked by use, so filing one row can move them)
  // re-rendered the whole ledger.
  const menuSource = useMemo(() => ({ lines: categoryOptions, categories }), [categoryOptions, categories]);
  // The list lags the search box by a render. While it does, `selection` and
  // `visible` describe rows that are not yet the ones the box asks for, so All
  // and Delete wait for the list to catch up rather than act on a stale view.
  const lagging = filter !== listFilter;
  const deleteSelected = () => {
    if (lagging || onDeleteMany === undefined || selection.length === 0) return;
    onDeleteMany(selection);
    setPicked([]);
  };

  return (
    <View style={styles.fill}>
      <TopBar
        title="Transactions"
        titleTestID="title"
        controls={
          <>
            {/* UNDO, first — the owner, 2026-09-21: "to the left of the edit
                pencil icon". It is the one control here that is about the
                ledger rather than about the screen, which is why App builds
                it and both tabs are handed the same one. */}
            {undo}
            {/* The pencil, because it is the control that changes what every
                other row does. */}
            {onAction !== undefined && (
              <CircleBtn
                on={edit}
                onPress={() => (edit ? leaveEdit() : enterEdit())}
                label={edit ? 'Done editing' : 'Edit rows'}
                testID="edit-toggle"
              >
                <PencilIcon color={edit ? T.accentInk : T.text} />
              </CircleBtn>
            )}
            {/* `.00` IS GONE FROM HERE. It was a round toggle between the
                pencil and the picker from 2026-09-18; on 2026-09-21 the owner
                asked for a cog menu carrying "whole dollars (which has a
                checkbox toggle)", and two controls for one setting is the
                thing this bar's comments have argued against all along. The
                box in the menu says ON or OFF in words; a filled circle
                only said it to someone who already knew what `.00` meant. */}
            {onDevices !== undefined && (
              <CircleBtn onPress={onDevices} label={peers > 0 ? `Devices, ${peers} connected` : 'Devices'} testID="devices-button">
                <>
                  <ShareIcon />
                  {peers > 0 && <View style={styles.dot} testID="devices-dot" />}
                </>
              </CircleBtn>
            )}
          </>
        }
        picker={
          <SectionPick
            label="Accounts"
            sections={accounts.map((a) => ({ id: a.id, name: a.name, color: a.color }))}
            value={view}
            onPick={(id) => {
              setView(id);
              if (filtered) {
                setPicked([]);
                setSwipedId(null);
              }
            }}
            visible={picking}
            onOpen={() => setPicking(true)}
            onClose={() => setPicking(false)}
            onManage={readOnly ? undefined : onManage}
            compact
          />
        }
        menu={menu}
      />

      <BarRow>
        <View style={styles.search}>
          <TextInput
            accessibilityLabel="Search transactions"
            value={filter.query}
            onChangeText={(query) => applyFilter({ ...filter, query })}
            placeholder="Search transactions"
            placeholderTextColor={T.dim}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            style={styles.searchInput}
            testID="txn-search"
          />
          {filter.query !== '' && (
            <Pressable
              onPress={() => applyFilter({ ...filter, query: '' })}
              style={styles.clearSearch}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              testID="txn-search-clear"
            >
              <XIcon color={T.dim} size={13} />
            </Pressable>
          )}
        </View>
        <View style={styles.barTools}>
          <Pressable
            onPress={() => { setSwipedId(null); setFilterOpen(true); }}
            style={styles.filters}
            accessibilityRole="button"
            accessibilityState={{ expanded: filterOpen }}
            testID="txn-filters"
          >
            <Text style={[styles.filtersText, filterCount > 0 && styles.filtersOn]}>
              {filterCount > 0 ? `Filters (${filterCount})` : 'Filters'}
            </Text>
          </Pressable>
          <SortPick
            mode={sort}
            onPick={onSort}
            visible={sorting}
            onOpen={() => setSorting(true)}
            onClose={() => setSorting(false)}
          />
        </View>
      </BarRow>

      {/*
        `scrollEnabled` follows the content, not the container. A list that
        bounces with three rows in it reads as broken, and on the web it puts
        a scrollbar beside something that has nowhere to go.
      */}
      <ScrollView
        contentContainerStyle={styles.list}
        // A live drag holds the scroll still. The grip also refuses to hand
        // the responder over (see rowdrag), which is the load-bearing half;
        // this is so the list does not slide under a finger that is aiming.
        scrollEnabled={anyRows && !dragging}
        keyboardShouldPersistTaps="handled"
        testID="txn-scroll"
      >
        {!anyRows && (
          <View style={styles.empty} testID="empty-state">
            <Text style={styles.emptyTitle}>{filtered ? 'No matching transactions' : 'No transactions yet'}</Text>
            {filtered ? (
              <Pressable
                onPress={() => applyFilter(EMPTY_TXN_FILTER)}
                style={styles.filters}
                accessibilityRole="button"
                testID="txn-filters-clear"
              >
                <Text style={styles.filtersOn}>Clear filters</Text>
              </Pressable>
            ) : readOnly ? null : <Text style={styles.emptyBody}>Tap + on an account to add the first one.</Text>}
          </View>
        )}

        <MenuSourceContext.Provider value={menuSource}>
        {sections.map(({ account, rows, balance, clearedBalance }, at) => (
          <Section
            key={account.id}
            account={account}
            rows={rows}
            balance={balance}
            clearedBalance={clearedBalance}
            shut={folds.includes(account.id)}
            onToggle={() => toggle(account.id)}
            onFoldAll={foldAllAccounts}
            onAdd={() => onAdd(account.id)}
            edit={edit}
            limit={limits[at] ?? 0}
            onEdited={leaveEdit}
            picked={pickedSet}
            h={stable}
            inline={inline}
            setInline={setInline}
            amountMode={amountMode}
            onInline={onInline}
            onDate={onDate}
            onCleared={onCleared}
            lineName={lineName}
            reconciling={reconciling}
            onReconcileOpen={(account, what) => setReconciling({ account, what })}
            onReconcile={(id, stated, what) => {
              setReconciling(null);
              if (stated !== null) onReconcile(id, stated, what);
            }}
            swipedId={swipedId}
            setSwipedId={setSwipedId}
            onAction={onAction}
            drag={drag}
            /* Dragging is offered only in CUSTOM order. Anywhere else a
               hand-placed row is a statement the app cannot keep: the next
               render puts it back, which reads as the app ignoring you. */
            canMove={canMove && sort === 'custom'}
            headIdx={headIdxOf(account.id)}
            flatIdxOf={flatIdxOf}
          />
        ))}
        </MenuSourceContext.Provider>

        {/* The boundary BELOW everything — one past the last entry, so it
            belongs to the list rather than to whichever account happens to
            be drawn last. Every other boundary is drawn by the entry under
            it. */}
        {drag.slot === flatRows.length && <View style={styles.dropLine} testID="drop-line" />}

        {/*
          The rest of the page, when a delete is parked.

          The list's content box already grows to fill the ScrollView
          (`flexGrow: 1`), so this takes whatever is left under the last row
          and makes it a way out. Rendered ONLY while something is parked:
          left there permanently it would sit over the empty state and eat
          the taps that are supposed to reach it.

          Not a screen-wide backdrop, which is the obvious shape and the
          wrong one — drawn over everything it would cover the parked delete
          itself, and the one control the gesture exists to offer would stop
          working.
        */}
        {swipedId !== null && (
          <Pressable
            style={styles.dismissRest}
            onPress={() => setSwipedId(null)}
            accessibilityLabel="Cancel delete"
            testID="swipe-dismiss"
          />
        )}
      </ScrollView>

      {/*
        THE PICK BAR, at the foot and ALWAYS DRAWN — MealMind's, and its
        reason carries over word for word (the owner there, 2026-09-16): it is the
        only thing that says how many are picked, and appearing only once
        something was picked made the count you wanted before choosing the
        one thing you could not see, with All behind a mode.

        Under the list rather than over it, so the thumb that reaches Delete
        is nowhere near the rows it deletes; above the tab bar, which the app
        draws outside this screen.

        The sum is what this app's selection is FOR — the owner, 2026-08-21: "when
        multiple transactions are selected, show the sum of their amounts."
        It is core's `selectedTotal`, which skips an id whose row has gone
        rather than counting it as zero.
      */}
      {!readOnly && <PickBar
        prefix="picked"
        count={selection.length}
        detail={selection.length > 0 ? formatAmount(selectedTotal(txns, selection)) : undefined}
        onAll={() => { if (!lagging) setPicked(visible); }}
        onClear={() => setPicked([])}
        onDelete={deleteSelected}
      />}
      {filterOpen && (
        <TransactionFilters
          value={filter}
          categories={categories}
          choices={categoryOptions}
          onApply={(next) => { applyFilter(next); setFilterOpen(false); }}
          onClose={() => setFilterOpen(false)}
        />
      )}
    </View>
  );
}

/**
 * One account, its rows, and the drag that reorders them.
 *
 * A component rather than a loop body because it OWNS a hook: each section
 * has its own `useRowDrag`, since a row only ever moves within the account it
 * belongs to. Rendering the hook inside `sections.map` would call a different
 * number of hooks whenever an account appeared or was filtered away.
 */
function Section({
  account, rows, balance, clearedBalance, shut, onToggle, onFoldAll, onAdd, edit, limit, onEdited, picked, h,
  inline, setInline, amountMode, onInline, onDate, onCleared, lineName,
  swipedId, setSwipedId, onAction, drag, canMove, headIdx, flatIdxOf,
  reconciling, onReconcileOpen, onReconcile,
}: {
  account: Account;
  rows: readonly Txn[];
  balance: number;
  clearedBalance: number;
  shut: boolean;
  onToggle: () => void;
  /** Fold or unfold every account; the argument is this caret's own state. */
  onFoldAll: (wasOpen: boolean) => void;
  onAdd: () => void;
  /** Is the page in edit mode? Every row shows its controls when it is. */
  edit: boolean;
  /** How many of `rows` to draw yet (the rest follow: `useProgressive`). */
  limit: number;
  /** An action was chosen — edit mode ends, so nobody has to turn it off. */
  onEdited: () => void;
  h: RowHandlers;
  /** The ids picked out in edit mode. */
  picked: ReadonlySet<string>;
  inline: { id: string; field: 'name' | 'amount' } | null;
  setInline: (next: { id: string; field: 'name' | 'amount' } | null) => void;
  /** How a row's amount, edited in place, reads bare digits. */
  amountMode: AmountMode;
  onInline?: ((txn: Txn, patch: InlinePatch) => void) | undefined;
  onDate?: ((txn: Txn) => void) | undefined;
  /** The cleared box on a row was flipped. Absent where the ledger is read-only. */
  onCleared?: ((txn: Txn, cleared: boolean) => void) | undefined;
  /** The row whose delete is parked, if any. One at a time, like openId. */
  lineName: (id: string | null) => string;
  /** The account, and which of its two figures, open as a field — if any. */
  reconciling: { account: string; what: Reconciled } | null;
  onReconcileOpen: (account: string, what: Reconciled) => void;
  /** The figure as stated, or null for a field left unreadable. */
  onReconcile: (account: string, stated: number | null, what: Reconciled) => void;
  swipedId: string | null;
  setSwipedId: (id: string | null) => void;
  onAction?: ((action: RowAction, txn: Txn) => void) | undefined;
  /** The screen's one drag, over every drawn entry. */
  drag: RowDrag;
  /** Is there anywhere for a row to go, and is the order a hand order? */
  canMove: boolean;
  /** This account's heading, as an index into the screen's flat list. */
  headIdx: number;
  /** A row's index in that same list. */
  flatIdxOf: (id: string) => number;
}) {
  const readOnly = useIsReadOnly();
  /*
   * The year a row's date is read against. `formatDay` drops it when it is the
   * current one, so the clock is an input of every row even though no row is
   * handed it: a memoised row compares equal across New Year's Eve unless this
   * is one of its props. A primitive, so it changes only when the year does.
   */
  const year = today().slice(0, 4);

  /*
   * A parked delete outranks this header too.
   *
   * Same rule as the rows, for the same reason: a tap that lands anywhere
   * other than the delete is a decision not to delete, and collapsing the
   * account instead would scroll the armed row out of sight while leaving it
   * armed.
   */
  const parked = swipedId !== null;
  const dismiss = () => setSwipedId(null);
  const hammerTip = useTip();
  const clearedTip = useTip();
  // The head stays one line while the name and both figures fit beside the hammers and the +.
  const narrowPhone = useNarrowPhone();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const needed = HEAD_FIXED + fontScale * (account.name.length * 0.52 * 19 + amountWidth(formatAmount(balance), 18)
    + Math.max(46, amountWidth(formatAmount(clearedBalance), 15)));
  const narrow = narrowPhone && needed > windowWidth - 2 * SPACE.lg;

  const title = (
    <>
        <Pressable
          onPress={parked ? dismiss : onToggle}
          // Hold it and every account follows this one — see foldAllAccounts.
          // 350, the app's one long-press threshold.
          onLongPress={() => onFoldAll(!shut)}
          delayLongPress={LONG_PRESS_MS}
          style={styles.headMain}
          accessibilityRole="button"
          accessibilityState={{ expanded: !shut }}
          accessibilityHint="Hold to fold or unfold every account"
          testID={`account-head-${account.id}`}
        >
          <View style={styles.chev}><Arrow to={shut ? 'right' : 'down'} /></View>
          <View style={styles.headDot}><Dot colors={[account.color]} size={11} /></View>
          <Text step="keep" style={styles.headName} numberOfLines={1}>{account.name}</Text>
        </Pressable>

    </>
  );
  const figures = (
    <>
        {/*
          What the account holds, IMMEDIATELY right of its name, and the
          hammer that reconciles it right of that — the owner's placement,
          2026-09-15, second pass: "move the green amount to the right of the
          account name, the gray hammer button should be to the right of that
          green amount, remove the gray amount". This is the green running
          total the bar under the title used to carry, now per account and
          beside the name it belongs to; the grey copy that sat at the right
          margin is gone. Green when the account is in credit, dim otherwise,
          the same rule the bar's total followed.

          Outside the folding Pressable on purpose: they are their own
          controls, and inside it a tap meant to reconcile would fold the
          section instead.
        */}
        {reconciling?.account === account.id && reconciling.what === 'total' ? (
          <ReconcileField
            value={balance}
            onDone={(stated) => onReconcile(account.id, stated, 'total')}
            testID={`account-reconcile-input-${account.id}`}
          />
        ) : (
          <Text
            style={[styles.headSum, balance > 0 && styles.totalUp]}
            // ONE LINE, always. Without it a wide figure — `-$1,528.21` is
            // enough on a phone — broke after its minus sign and drew the
            // sign over the amount in a head one line tall. A balance is not
            // a sentence; the NAME is what gives when the row runs out.
            numberOfLines={1}
            testID={`account-total-${account.id}`}
            accessibilityLabel={`Total ${formatAmount(balance)}`}
          >
            {formatAmount(balance)}
          </Text>
        )}
        {!readOnly && <Pressable
          onPress={parked ? dismiss : () => onReconcileOpen(account.id, 'total')}
          onHoverIn={hammerTip.hover.onHoverIn}
          onHoverOut={hammerTip.hover.onHoverOut}
          style={styles.headHammer}
          accessibilityRole="button"
          accessibilityLabel={`Reconcile ${account.name}`}
          testID={`account-reconcile-${account.id}`}
        >
          <HammerIcon />
          {/* The VERB only, where the accessibility label names the account
              too: a bubble hanging off this hammer is already beside the
              account it belongs to. */}
          <TipBubble text="Reconcile" shown={hammerTip.shown} />
        </Pressable>}

        {/*
          WHAT THE BANK HAS CONFIRMED, right of the hammer — the owner,
          2026-09-18, and right of the hammer is the placement, not a
          consequence of the layout. The number beside the name is everything
          the ledger knows; this is the part a statement would agree with, and
          the two together say how much is still in the air.

          Labelled, where the total beside the name is not: an unlabelled
          second figure on the same line is two numbers and no way to tell
          which is which.

          STACKED, label over amount, because `Cleared: $3,457.17` on one line
          is 92 points and the head has 343 of them on a phone — which it
          spent, and the account NAME was what gave, drawing `Account` as
          `Acco…`. The same two words over each other are 52, and they read
          as the column heading this is.
        */}
        <View
          style={styles.headCleared}
          testID={`account-cleared-${account.id}`}
          accessibilityLabel={`Cleared ${formatAmount(clearedBalance)}`}
        >
          <Text style={styles.headClearedLabel}>Cleared</Text>
          {reconciling?.account === account.id && reconciling.what === 'cleared' ? (
            <ReconcileField
              value={clearedBalance}
              onDone={(stated) => onReconcile(account.id, stated, 'cleared')}
              style={styles.headClearedNum}
              testID={`account-reconcile-cleared-input-${account.id}`}
            />
          ) : (
            <Text style={styles.headClearedNum} numberOfLines={1}>
              {formatAmount(clearedBalance)}
            </Text>
          )}
        </View>
        {/*
          A SECOND HAMMER, for the cleared figure — the owner, 2026-09-18. The
          statement in your hand is a statement about what has CLEARED, so
          this is the one you reconcile against it; the first hammer states
          the whole balance, cash in the drawer included. Same field, same
          arithmetic, and the row it writes is cleared, because a difference
          the bank has already settled is by definition on the statement.
        */}
        {!readOnly && <Pressable
          onPress={parked ? dismiss : () => onReconcileOpen(account.id, 'cleared')}
          onHoverIn={clearedTip.hover.onHoverIn}
          onHoverOut={clearedTip.hover.onHoverOut}
          style={styles.headHammer}
          accessibilityRole="button"
          accessibilityLabel={`Reconcile what has cleared in ${account.name}`}
          testID={`account-reconcile-cleared-${account.id}`}
        >
          <HammerIcon />
          <TipBubble text="Reconcile cleared" shown={clearedTip.shown} />
        </Pressable>}

    </>
  );
  const add = (
    <>
        {/* Each account adds into ITSELF: the + is the only thing that tells
            the form which section it was opened from. */}
        {!readOnly && <Pressable
          onPress={parked ? dismiss : onAdd}
          style={styles.headAdd}
          accessibilityRole="button"
          accessibilityLabel={`Add to ${account.name}`}
          testID={`account-add-${account.id}`}
        >
          <Text style={styles.headAddText}>+</Text>
        </Pressable>}
    </>
  );

  return (
    <View testID="account-section" style={styles.section}>
      {/* The boundary ABOVE this heading: the end of whatever is drawn over
          it. Each entry draws its own line, so only the very last boundary
          is the screen's to draw. */}
      {drag.slot === headIdx && <View style={styles.dropLine} testID="drop-line" />}
      {/* THE HEADING IS A DROP TARGET, and has to be measured to be one —
          see the screen's `flatRows`. Registered open or shut, which is what
          lets a row be dropped into a folded account. */}
      <View style={[styles.head, narrow && styles.headWrap]} ref={drag.registerKey(headKey(account.id))} collapsable={false}>
        {narrow ? <>
          {/* A row of its own, which never wraps: a long name is shortened and the + stays at its right end. */}
          <View style={styles.headTop}>
            {title}
            <View style={styles.headSpacer} />
            {add}
          </View>
          <View style={styles.headFigures}>{figures}</View>
        </> : <>
          {title}
          {figures}
          {/* Whatever the row has left, so the + keeps the right-hand edge. */}
          <View style={styles.headSpacer} />
          {add}
        </>}
      </View>

      {!shut && (rows.length > limit ? rows.slice(0, limit) : rows).map((t) => {
        // Everything below is a primitive, a stable function or a value that
        // only moves when THIS row's own state does, so RowCell can skip a
        // render that does not concern it. Nothing here is the row's position
        // unless it is needed by the one row involved (a drag).
        const i = canMove || drag.slot !== null || drag.dragIdx !== null ? flatIdxOf(t.id) : -1;
        return (
          <RowCell
            key={t.id}
            t={t}
            year={year}
            reg={drag.registerKey(t.id)}
            dropLine={i !== -1 && drag.slot === i}
            edit={edit && onAction !== undefined}
            picked={picked.has(t.id)}
            inline={inline?.id === t.id ? inline.field : null}
            setInline={setInline}
            amountMode={amountMode}
            hasInline={onInline !== undefined}
            hasDate={onDate !== undefined}
            hasCleared={onCleared !== undefined}
            hasAction={onAction !== undefined}
            h={h}
            setSwipedId={setSwipedId}
            onEdited={onEdited}
            grip={canMove ? drag.gripFor(i) : undefined}
            lifted={i !== -1 && drag.dragIdx === i}
            dy={i !== -1 && drag.dragIdx === i ? drag.dragDy : 0}
            lineName={splitLabel(t, (id) => lineName(id) || NO_CATEGORY) ?? lineName(t.category)}
            swiped={swipedId === t.id}
            parked={swipedId !== null}
          />
        );
      })}
    </View>
  );
}

/** The handlers a row calls, none of which ever changes identity (see `stable`). */
type RowHandlers = {
  onPick: (id: string) => void;
  onInline: (t: Txn, p: InlinePatch) => void;
  onDate: (t: Txn) => void;
  onCleared: (t: Txn, c: boolean) => void;
  onAction: (a: RowAction, t: Txn) => void;
};

/** The headings are drag targets too; this keeps their key apart from a row's id. */
const headKey = (accountId: string) => `head:${accountId}`;

/**
 * The category dropdown's choices and headings. Context rather than props on
 * every row: only an OPEN dropdown reads it, so a change to the choices
 * re-renders that one menu and not two thousand rows.
 */
const MenuSourceContext = createContext<{ lines: readonly CategoryChoice[]; categories: readonly Category[] }>({
  lines: [], categories: [],
});

function RowCategoryMenu(p: { onPick: (id: string | null) => void; onSplit: () => void; onClose: () => void }) {
  const { lines, categories } = useContext(MenuSourceContext);
  return <CategoryMenu categories={categories} lines={lines} onPick={p.onPick} onSplit={p.onSplit} onClose={p.onClose} />;
}

/**
 * One row, memoised: a tap that concerns one row re-renders one row. Every prop
 * is a primitive, a value shared by the whole list that rarely changes, or a
 * function made once — see where `Section` builds it before adding one that is
 * new on each render, which turns this back into a render of every row.
 */
const RowCell = memo(function RowCell(p: {
  t: Txn; year: string; reg: (ref: View | null) => void; dropLine: boolean; edit: boolean; picked: boolean; inline: 'name' | 'amount' | null;
  setInline: (n: { id: string; field: 'name' | 'amount' } | null) => void; amountMode: AmountMode;
  hasInline: boolean; hasDate: boolean; hasCleared: boolean; hasAction: boolean;
  h: RowHandlers;
  setSwipedId: (id: string | null) => void; onEdited: () => void;
  grip: PanResponderInstance['panHandlers'] | undefined; lifted: boolean; dy: number; lineName: string;
  swiped: boolean; parked: boolean;
}) {
  const { t, h } = p;
  return (
    <View ref={p.reg} collapsable={false} style={[styles.gutter, !p.edit && !t.categoryNeedsReview && OFFSCREEN_ROW]}>
      {/* One line, at the boundary the row would land on. Nothing else
          moves while a drag is live — a list that rearranges under a
          moving finger is a list you cannot aim at. */}
      {p.dropLine && <View style={styles.dropLine} testID="drop-line" />}
      <Row
        txn={t}
        year={p.year}
        edit={p.edit}
        picked={p.picked}
        onPick={() => h.onPick(t.id)}
        inline={p.inline}
        onOpenInline={(field) => p.setInline({ id: t.id, field })}
        onCloseInline={() => p.setInline(null)}
        amountMode={p.amountMode}
        onInline={p.hasInline ? (patch) => h.onInline(t, patch) : undefined}
        onDate={p.hasDate ? () => h.onDate(t) : undefined}
        onCleared={p.hasCleared ? (c) => h.onCleared(t, c) : undefined}
        onAction={(a) => { p.setSwipedId(null); p.onEdited(); if (p.hasAction) h.onAction(a, t); }}
        grip={p.grip}
        lifted={p.lifted}
        dy={p.dy}
        lineName={p.lineName}
        swiped={p.swiped}
        parked={p.parked}
        onDismiss={() => p.setSwipedId(null)}
        onSwipe={() => p.setSwipedId(t.id)}
      />
    </View>
  );
});

function Row({
  txn, year, edit, picked, onPick, inline, onOpenInline, onCloseInline, amountMode, onInline, onDate, onCleared,
  onAction, grip, lifted, dy, swiped, parked, lineName, onDismiss, onSwipe,
}: {
  txn: Txn;
  /** The current year, which its date leaves off (`formatDay`). Here so a memoised row redraws when it changes. */
  year: string;
  /** Is the page in edit mode? Then this row shows its controls. */
  edit: boolean;
  /** Is this row picked out? */
  picked: boolean;
  /** A tap in edit mode picks it, or puts it back. */
  onPick: () => void;
  /** Which of this row's fields is being typed into, if any. */
  inline: 'name' | 'amount' | null;
  onOpenInline: (field: 'name' | 'amount') => void;
  onCloseInline: () => void;
  /** How the amount, edited in place, reads bare digits. */
  amountMode: AmountMode;
  /** Commit an in-place edit. Absent where the ledger is read-only. */
  onInline?: ((patch: InlinePatch) => void) | undefined;
  /** The date was tapped. */
  onDate?: (() => void) | undefined;
  /** The cleared box was tapped; `cleared` is what it now says. */
  onCleared?: ((cleared: boolean) => void) | undefined;
  onAction: (action: RowAction) => void;
  /**
   * Pan handlers for the grip, or nothing when this row cannot be moved.
   *
   * The grip's SPACE is reserved either way — CalMind's rule, and the reason
   * for it is that a handle which appears and disappears shifts every name on
   * the screen sideways the moment the sort changes.
   */
  grip?: PanResponderInstance['panHandlers'] | undefined;
  /** Is this the row riding the finger? */
  lifted: boolean;
  /** How far it has travelled. */
  dy: number;
  /** Is this row's delete parked at its right edge? */
  swiped: boolean;
  /** Is ANY row's delete parked? Then every tap in here is a dismiss. */
  parked: boolean;
  /** What this row is filed against, already resolved to a word. */
  lineName: string;
  /** Put away a parked delete — a tap on any row does it. */
  onDismiss: () => void;
  /** A firm left swipe landed — park the delete. */
  onSwipe: () => void;
}) {
  /*
   * Swipe left to bring up a delete BUTTON.
   *
   * It used to slide the row and delete it outright when you let go. The owner,
   * 2026-08-21: the swipe should bring up a delete button, and it should not
   * shift things. Both halves of that are now true — the row NEVER moves, and
   * the gesture destroys nothing. It parks a control, and one more tap on that
   * control is what deletes.
   *
   * Nothing is translated, so there is no feedback mid-gesture. That is
   * deliberate and it is CalMind's answer to the same complaint: a row that
   * slides has to slide back, and everything laid out beside it moves twice
   * for one gesture that may not have meant anything.
   *
   * The gesture is claimed only once it is clearly HORIZONTAL and past a few
   * pixels — a list that grabs every touch cannot be scrolled, and one that
   * grabs at one pixel fires on a tap that wobbled. Both thresholds and both
   * decisions are core's; see `claimsSwipe` and `swipeArms`.
   */
  const readOnly = useIsReadOnly();
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => !readOnlyRef.current && claimsSwipe(g.dx, g.dy),
      onPanResponderRelease: (_e, g) => { if (swipeArms(g.dx)) onSwipe(); },
    }),
  ).current;

  /*
   * What a tap does, decided ONCE for the whole row.
   *
   * The row body and the three fields each used to answer for themselves,
   * and the fields answered first — being on top — so a parked delete was
   * dismissable only by the strip of background between them. See core's
   * `rowTap`; the precedence is the rule, and this is the one place that
   * reads it.
   */
  const narrow = useNarrowPhone();
  const verySmall = useWindowDimensions().width < 360 && narrow;
  const tap = rowTap(parked, edit);
  /** The category dropdown, open on THIS row. */
  const [filing, setFiling] = useState(false);
  /** The tap handler every part of the row shares, `undefined` for none. */
  const onTap = (own: (() => void) | undefined): (() => void) | undefined =>
    tap === 'dismiss' ? onDismiss : tap === 'pick' ? onPick : own;

  const main = (
    <>
      <View style={styles.rowMain}>
        {inline === 'name' && onInline !== undefined ? (
          <InlineText
            value={txn.name}
            style={styles.name}
            onDone={(next) => { onCloseInline(); if (next !== txn.name) onInline({ name: next }); }}
            testID="txn-name-input"
          />
        ) : (
          <Pressable
            /*
             * In edit mode these wrappers must PICK, not do nothing.
             *
             * Left as `undefined` they still render a view that swallows the
             * press, so a tap on the name — which is most of the row —
             * selected nothing while a tap on the thin strip beside it did.
             * A tap has one meaning per mode; the wrapper has to carry it too.
             */
            onPress={onTap(onInline === undefined ? undefined : () => onOpenInline('name'))}
            testID="txn-name-tap"
          >
            <Text
              style={styles.name}
              numberOfLines={verySmall ? 2 : 1}
              ellipsizeMode="tail"
              testID="txn-name"
            >
              {txn.name}
            </Text>
          </Pressable>
        )}
        {txn.description !== '' && (
          <Text
            style={styles.desc}
            numberOfLines={1}
            ellipsizeMode="tail"
            testID="txn-description"
          >
            {txn.description}
          </Text>
        )}
      </View>
    </>
  );
  const category = (
    <>
      {/*
        What it is filed against — the owner, 2026-09-15, "a category column on
        transactions in the middle".

        The LINE's name, because that is what a transaction points at since
        v4; the category above it is one more hop and would not fit anyway.

        ALWAYS SAYS SOMETHING, and it is a control. The owner, 2026-09-25: "always
        show a category and clicking the category in the row brings a
        dropdown to select category". It was blank for an unfiled row until
        then, on the reading that two thousand dashes after an import is
        noise; but a blank is not something you can see to tap, and filing
        is the thing an unfiled row is waiting for. So it reads No Category —
        the Budget tab's word for the same money — faint, where a filed row
        reads its line in the ordinary dim.

        Under `rowTap` like the name and the amount: a parked delete or edit
        mode wins, so this is one more field that defers to the row.

        A SPLIT row reads "Split · Groceries, Household" (core's `splitLabel`)
        and a tap opens the whole editor rather than the one-category list:
        picking one category here would end the split, which is not what a tap
        on its name should do.
      */}
      <Pressable
        onPress={onTap(onInline === undefined ? undefined
          : txn.splits !== undefined ? () => onAction('edit') : () => setFiling(true))}
        style={[styles.catTap, narrow && styles.catTapNarrow]}
        accessibilityRole="button"
        accessibilityLabel={`Category: ${lineName === '' ? NO_CATEGORY : lineName}`}
        testID={`txn-category-tap-${txn.id}`}
      >
        <Text
          style={[styles.cat, narrow && styles.catNarrow, lineName === '' && styles.catNone]}
          numberOfLines={1}
          ellipsizeMode="tail"
          testID="txn-category"
        >
          {lineName === '' ? NO_CATEGORY : lineName}
        </Text>
      </Pressable>
    </>
  );
  const amount = (
    <>
      {/* Money in is the only row that gets a colour. Everything else is an
          expense, and colouring those red would make the whole list red —
          which is the same as colouring nothing. */}
      {inline === 'amount' && onInline !== undefined ? (
        <InlineAmount
          value={txn.amount}
          mode={amountMode}
          onDone={(next) => { onCloseInline(); if (next !== null && next !== txn.amount) onInline({ amount: next }); }}
          testID="txn-amount-input"
        />
      ) : (
        <Pressable
          onPress={onTap(onInline === undefined ? undefined : () => onOpenInline('amount'))}
          testID="txn-amount-tap"
        >
          <Text
            style={[styles.amount, txn.amount > 0 && styles.amountUp]}
            testID="txn-amount"
          >
            {formatAmount(txn.amount)}
          </Text>
        </Pressable>
      )}
    </>
  );
  const date = (
    <>
      {/* To the RIGHT of the amount, on the same line — the owner, 2026-08-21. It
          sat under it, which cost every row a second line for four
          characters and left the amounts and the dates in one ragged
          column. A tap opens the day grid: a date is picked, never typed. */}
      <Pressable
        onPress={onTap(onDate)}
        testID="txn-date-tap"
      >
        <Text style={[styles.date, narrow && styles.dateNarrow]} testID="txn-date">{formatDay(txn.date, `${year}-01-01`)}</Text>
      </Pressable>
    </>
  );
  const extras = (
    <>
      {!edit && onInline !== undefined && txn.categoryNeedsReview && lineName !== '' && (
        <AcceptCategory name={txn.name} category={lineName} onPress={() => onTap(() => onAction('accept-category'))?.()} />
      )}
      {filing && onInline !== undefined && (
        <RowCategoryMenu
          onPick={(id) => { if (id !== txn.category) onInline({ category: id }); }}
          onSplit={() => onAction('split')}
          onClose={() => setFiling(false)}
        />
      )}

    </>
  );

  return (
    <View testID="txn-row">
      <Animated.View
        style={{ transform: [{ translateY: dy }], zIndex: lifted ? 2 : 0 }}
        {...pan.panHandlers}
      >
      <Pressable
        /*
         * The row's own background, under `rowTap` like everything else in
         * here. `undefined` for its own meaning: outside edit mode a tap on
         * the bare strip beside a field means nothing, because there is no
         * hold gesture any more and no mode to fall into by accident.
         */
        onPress={onTap(undefined)}
        style={[
          styles.row,
          edit && !picked && styles.rowOpen,
          picked && styles.rowPicked,
          lifted && styles.rowLifted,
        ]}
        accessibilityState={{ selected: picked }}
        testID="txn-row-body"
      >
      {(picked || lifted) && <View style={styles.tint} pointerEvents="none" />}
      {/*
        The grip, to the left of everything — the owner's ask, and CalMind's shape.
        Drawn faint in the margin beside the row, so turning custom order on
        slides no name in the ledger sideways.
      */}
      <View
        style={[styles.grip, grip === undefined && styles.gripOff]}
        pointerEvents={grip === undefined ? 'none' : 'auto'}
        accessibilityLabel="Drag to reorder"
        testID="row-grip"
        // Focusable, so a browser counts it as something to touch: without that a finger on it is handed to the
        // selector beside it.
        {...({ tabIndex: -1 } as object)}
        {...(grip ?? {})}
      >
        <Text style={styles.gripText}>≡</Text>
      </View>
      {/*
        THE SELECTOR DOT — MealMind's, and always drawn (the owner, 2026-09-21:
        "take the 'selected' behavior from MealMind"). It was a tick that
        appeared only in edit mode, and only once the row was picked.

        Its 18 points were already reserved at all times, which is what keeps
        the ledger from shifting sideways as a mode turns on — the grip has
        the same rule, and the tick was written without it once and the
        geometry test caught it. What changes today is that the space now
        holds a CONTROL rather than a hidden glyph: there is a thing to press
        before anything is picked, which is the whole difference between a
        selection you can start and one you have to find a mode for.

        A CIRCLE, where the cleared box on the far right is a SQUARE. Two
        checkable things on one row that looked alike would be two things to
        read; they are the same size and the same 15 points, and the shape is
        what says which is which.

        `pickTap` and not `rowTap`: the dot has no edit-mode case, because
        picking is what it is for. The one case they share is a parked
        delete, which wins over everything — see core.
      */}
      {/* Read-only: nothing to select for, so the column is kept (the
          names stay aligned) and nothing is drawn in it. */}
      {readOnly ? <View style={styles.pickCol} /> : <Pressable
        onPress={pickTap(parked) === 'dismiss' ? onDismiss : onPick}
        style={styles.pickCol}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: picked }}
        accessibilityLabel={picked ? `${txn.name} selected` : `Select ${txn.name}`}
        testID={`txn-pick-${txn.id}`}
      >
        <View style={[styles.box, styles.boxRound, picked && styles.boxPicked]}>
          {picked && <CheckMark size={10} color={T.bg} />}
        </View>
      </Pressable>}
      {narrow ? (
        // Two lines on a narrow phone: the name with the amount, then what it is filed against with the date.
        <View style={styles.rowStack}>
          <View style={styles.rowLine}>{main}{amount}</View>
          <View style={styles.rowLine}>{category}{extras}{date}</View>
        </View>
      ) : <>{main}{category}{extras}{amount}{date}</>}
      {/*
        CLEARED — the far-right column (the owner, 2026-09-15): has this row shown
        up on the statement? A checkbox because it is a per-row yes/no flipped
        often, the same box the budget's snooze wears. Its 22 points are
        reserved whether or not the ledger can be edited, so the dates stay in
        one column and nothing slides when a read-only view is drawn. Under
        `rowTap` like every other part of the row: in edit mode a tap picks,
        with a delete parked it dismisses, otherwise it flips the flag.
      */}
      {readOnly ? (
        // A plain tick, as in the wide read-only table: not a checkbox.
        <View style={styles.clearedCol} testID={`txn-cleared-${txn.id}`}>
          {txn.cleared === true && <CheckMark size={12} color={T.positive} />}
        </View>
      ) : <Pressable
        onPress={onTap(onCleared === undefined ? undefined : () => onCleared(txn.cleared !== true))}
        style={styles.clearedCol}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: txn.cleared === true }}
        accessibilityLabel={txn.cleared ? `${txn.name} cleared` : `${txn.name} not cleared`}
        testID={`txn-cleared-${txn.id}`}
      >
        <View style={[styles.box, txn.cleared && styles.boxOn]}>
          {txn.cleared && <CheckMark size={10} color={T.bg} />}
        </View>
      </Pressable>}
      </Pressable>
      </Animated.View>

      {edit && (
        <View style={styles.rowActions} testID="row-actions" pointerEvents="box-none">
          {/*
            Right to left: delete, copy, duplicate, edit. Delete is the one
            that cannot be undone, so it sits furthest from where a thumb
            rests, and edit — the one reached for most — sits nearest.
          */}
          {/*
            Pinned to the RIGHT, and only as wide as the buttons it holds.

            It used to span the row — `left: 0, right: 0` — with a nearly
            opaque background, so opening a row blanked the whole thing: the
            name and the amount went, and four labelled buttons appeared where
            a transaction had been. That is what reads as things moving. The
            cluster covers what it must and no more; the name stays where it
            was, which is the point of not shifting anything.
          */}
          {/* The cluster paints its own opaque ground so the text under it
              reads as elided. That ground has to follow the row's STATE as
              well: left at T.bg, a picked row's tint stopped dead where the
              buttons began and the row looked half-painted. */}
          <View
            style={[styles.actionCluster, picked && styles.actionClusterPicked]}
            testID="row-action-cluster"
          >
            <Action label="Edit" onPress={() => onAction('edit')} testID="row-edit">
              <PencilIcon />
            </Action>
            <Action label="Duplicate" onPress={() => onAction('duplicate')} testID="row-duplicate">
              <DuplicateIcon />
            </Action>
            <Action label="Copy" onPress={() => onAction('copy')} testID="row-copy">
              <ClipboardIcon />
            </Action>
            <Action label="Delete" onPress={() => onAction('delete')} testID="row-delete" danger>
              <XIcon />
            </Action>
          </View>
        </View>
      )}

      {/*
        The parked delete: the swipe's whole result.

        ABSOLUTE, pinned to the row's right edge and out of the flex flow, with
        an OPAQUE background — the same shape as the action cluster above and
        for the same reason. As a flex child it would squeeze the row's
        contents and everything in it would slide left the moment the control
        appeared, which is the shifting the owner asked to be rid of. Opaque rather
        than translucent so what it covers reads as elided rather than as two
        things printed on top of each other.

        It is armed: the swipe was the decision, this is the confirmation, and
        one tap deletes. Tapping the row instead puts it away.
      */}
      {swiped && !edit && (
        <View style={styles.swipePark} testID="swipe-park">
          <Action label="Delete" onPress={() => onAction('delete')} testID="swipe-delete" danger>
            <XIcon />
          </Action>
        </View>
      )}
    </View>
  );
}

/**
 * The share mark: an arrow leaving an open box.
 *
 * Drawn from two Views rather than set as a character. There is no icon set
 * in this project, and no single glyph renders as the share mark across a
 * browser, a phone and a Mac — the nearest candidates fall back to a box on
 * at least one of them. Two borders and an arrow are the same everywhere.
 */
function ShareIcon() {
  return (
    <View style={styles.share} testID="share-icon">
      <Text style={styles.shareArrow}>↑</Text>
      <View style={styles.shareTray} />
    </View>
  );
}

/**
 * The account's total, swapped for a field in place.
 *
 * Seeded with the CANONICAL string rather than the formatted one — `1234.56`,
 * not `$1,234.56` — because it is read back by `parseAmount`, the full
 * parser, not by the till rule. A balance is a considered number read off a
 * statement, where `1234` plainly means one thousand two hundred and
 * thirty-four, and reading it as $12.34 would be the kind of silent
 * hundred-fold error this ledger exists to refuse.
 *
 * Blur commits, like every other field here, and an unreadable one commits
 * NOTHING rather than a zero: a balance nobody typed must never become an
 * adjustment.
 */
/** Which of an account's two figures a reconcile is stating. */
export type Reconciled = 'total' | 'cleared';

function ReconcileField({ value, onDone, style, testID }: {
  value: number;
  onDone: (stated: number | null) => void;
  /** The face of the figure it replaces — the total's by default. */
  style?: object;
  testID: string;
}) {
  // A web field's own width is wider than a phone's head has to give.
  const narrow = useNarrowPhone();
  const [text, setText] = useState(() => amountInput(value));
  useUnsaved(parseAmount(text) !== value);
  const field = useRef<TextInput>(null);
  // The same opening-blur guard the budget's rename needs: the tap that
  // mounts this field finishes on the document and takes focus with it.
  const opened = useRef(Date.now());
  return (
    <TextInput
      ref={field}
      value={text}
      onChangeText={setText}
      onBlur={() => {
        if (Date.now() - opened.current < 250) { field.current?.focus(); return; }
        onDone(parseAmount(text));
      }}
      onSubmitEditing={() => onDone(parseAmount(text))}
      style={[style ?? styles.headSum, styles.reconcileField, narrow && styles.reconcileNarrow]}
      autoFocus
      selectTextOnFocus
      keyboardType="numbers-and-punctuation"
      inputMode="text"
      returnKeyType="done"
      testID={testID}
    />
  );
}

/**
 * A row's text, swapped for a field in place.
 *
 * The field wears the SAME type and no padding of its own, so swapping one
 * for the other changes no measurement — the row is 36 and stays 36. CalMind
 * learned this the hard way on its inline editor and says so in its styles;
 * an inline edit that nudges the row is worse than a screen, because the
 * thing you were aiming at moves as you touch it.
 *
 * Blur commits, and so does Return. There is no cancel and no confirm: the
 * change is one field, it is visible the moment it lands, and tapping it
 * again is how it is undone.
 */
function InlineText({ value, style, onDone, testID }: {
  value: string;
  style: object;
  onDone: (next: string) => void;
  testID: string;
}) {
  const [text, setText] = useState(value);
  useUnsaved(text !== value);
  return (
    <TextInput
      value={text}
      onChangeText={setText}
      onBlur={() => onDone(text.trim())}
      onSubmitEditing={() => onDone(text.trim())}
      // The web's field is as tall as the text's line: Safari would otherwise use the typeface's own, 1px taller.
      style={[style, styles.inlineField, Platform.OS === 'web' && { height: StyleSheet.flatten(style as TextStyle).lineHeight }]}
      autoFocus
      selectTextOnFocus
      returnKeyType="done"
      testID={testID}
    />
  );
}

/**
 * The same, for an amount, with a − beside it.
 *
 * The owner, 2026-08-21: a smaller field and a − button to its left. The sign is
 * the thing most often wrong about an amount in a ledger — a payment typed as
 * income is wrong by twice its own size — and reaching for a keyboard's minus
 * to fix it is a worse gesture than a button that is already there.
 *
 * The sign lives in the TEXT, as a leading '-', exactly as it does on the add
 * form. One source of truth means the button and the keyboard cannot
 * disagree, which they would the moment the sign became a second piece of
 * state.
 *
 * Seeded from the canonical string (`amountSeed` — a round amount opens as
 * bare dollars under Whole dollars) and read back through the entry rules —
 * the same pair the add form uses, so a number typed here and one typed there
 * mean the same thing. An unparseable value commits nothing rather than
 * writing a zero.
 */
/**
 * Stop a press from moving focus off whatever has it. WEB ONLY.
 *
 * `preventDefault` on mousedown is what keeps a text field focused when a
 * button beside it is pressed. Without it the field blurs, and blur is what
 * commits — so the − flipped the sign and closed the editor in the same
 * gesture, which looked like the button doing nothing. A guard flag did not
 * save it either: whether `onPressIn` lands before the blur is not something
 * to bet on across two platforms.
 *
 * Typed loosely because it is a DOM prop react-native-web passes through and
 * the React Native types do not describe. Inert on a device, where a touch
 * does not move focus this way.
 */
const KEEP_FOCUS = {
  onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault(),
} as unknown as Record<string, unknown>;

function InlineAmount({ value, mode, onDone, testID }: {
  value: number;
  /** How bare digits are read — the add form's pref, the add form's rule. */
  mode: AmountMode;
  onDone: (next: number | null) => void;
  testID: string;
}) {
  /*
   * The digits and the sign are SEPARATE, and that is the change.
   *
   * They used to be one string with a leading `-`, so the field drew the
   * minus as well as the button beside it — the same fact twice, in two
   * places, one of them a text cursor away from being edited into something
   * else. The owner, 2026-08-21: "don't show the - in the input field and only
   * allow numbers to be typed."
   *
   * So the field holds digits (see core's `amountDigits`, which drops a typed
   * minus like any other stray character) and the button holds a boolean, and
   * `signedCents` is the one place they are put back together.
   */
  /*
   * The mode is read ONCE, when the editor opens, and both halves use that.
   *
   * Seeded like the add form's edit: `4.50` in either mode, and a round
   * amount as `1450` under Whole dollars — see core's `amountSeed`. So the
   * digits only mean what they say in the mode they were seeded in. On a
   * phone the cog sits outside the list and a tap on it does not blur this
   * field: turn Whole dollars off with a $1,450.00 row open, and a commit
   * reading the CURRENT mode wrote `1450` as cents — $14.50, synced.
   */
  const [openMode] = useState(mode);
  const [digits, setDigits] = useState(() => amountSeed(amountInput(value), openMode));
  const [negative, setNegative] = useState(value < 0);
  const field = useRef<TextInput>(null);
  /*
   * Pressing the − BLURS the field, and blur is what commits.
   *
   * Without this the sign button closed the editor and wrote the value before
   * the flip was applied — the button appeared to do nothing at all. The flag
   * is set on pressIN, which lands before the blur, so the blur handler knows
   * to sit this one out and hand focus back. CalMind's edit cluster carries
   * the same machinery for the same reason.
   */
  const flipping = useRef(false);
  const done = () => onDone(signedCents(digits, negative, openMode));
  const [opened] = useState(digits);
  useUnsaved(digits !== opened || negative !== (value < 0));

  return (
    <View style={styles.inlineAmountRow}>
      <Pressable
        /*
         * The flip happens on pressIN, not on press, and that ordering is the
         * whole fix.
         *
         * Pressing the button blurs the field, and blur is what commits. With
         * the flip on `onPress` — after the blur — the editor closed and wrote
         * the OLD value, so the button appeared to do nothing at all. A guard
         * flag alone did not save it either: whether pressIn beats blur is not
         * something to bet on across web and native.
         *
         * Doing the flip first makes the outcome right under BOTH orderings.
         * If the guard holds, the field stays open showing the new sign; if
         * the blur wins anyway, what it commits is the flipped value. The
         * refocus below is the nicety, not the correctness.
         */
        onPressIn={() => {
          flipping.current = true;
          setNegative((n) => !n);
        }}
        onPress={() => { field.current?.focus(); }}
        {...KEEP_FOCUS}
        style={[styles.inlineSign, negative && styles.inlineSignOn]}
        accessibilityRole="button"
        accessibilityLabel="Negative"
        accessibilityState={{ selected: negative }}
        testID="txn-amount-sign"
      >
        <Text style={[styles.inlineSignText, negative && styles.inlineSignTextOn]}>
          −
        </Text>
      </Pressable>
      <TextInput
        ref={field}
        value={digits}
        onChangeText={(raw) => setDigits(amountDigits(raw))}
        onBlur={() => {
          if (flipping.current) { flipping.current = false; return; }
          done();
        }}
        onSubmitEditing={done}
        style={[styles.amount, styles.inlineField, styles.inlineAmount]}
        autoFocus
        selectTextOnFocus
        // A NUMBER pad now, not punctuation: with the sign gone from the
        // text there is nothing here to type but digits and a dot, and a
        // keyboard offering a minus key would be offering a key that does
        // nothing. The cost is iOS's return key, which a number pad has none
        // of — tapping away still commits, which is the documented way out.
        keyboardType="decimal-pad"
        inputMode="decimal"
        returnKeyType="done"
        testID={testID}
      />
    </View>
  );
}

/**
 * A row control: a 30-point circle inside a 36-point target.
 *
 * Circles with icons rather than words — the owner, 2026-08-21, matching CalMind,
 * and four text labels never fitted a phone anyway: `Edit` was the one pushed
 * off the end, which is the one people reach for most.
 *
 * 36, not the 44 everything else in this app is drawn at, and this is the one
 * deliberate exception in the codebase. The row is 36 points tall and the
 * cluster is pinned inside it; a 44-point control would OVERFLOW the row and
 * hang over its neighbours — which is precisely the bug being fixed here,
 * since `action` carried `minHeight: TAP` while the row shrank to 36 and the
 * cluster visibly bulged out of it. A control that overlaps the row above is
 * worse than one eight points short of the guideline, and CalMind draws the
 * same cluster at 24 with a hitSlop that does nothing on the web.
 */
function Action({ label, onPress, testID, danger = false, children }: {
  label: string; onPress: () => void; testID: string; danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={styles.actionHit}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
    >
      <View style={[styles.action, danger && styles.actionDanger]}>{children}</View>
    </Pressable>
  );
}

/**
 * ONE gap, everywhere along an account heading — the owner, 2026-09-21: "even out
 * the horizontal spacing here."
 *
 * It read as uneven because it WAS, measured on a phone: 8 from the dot to
 * the name, 6 from the name to the total, 12 from the total to the hammer,
 * 6 either side of the cleared figure. The 12 is the tell. A hammer is a TAP
 * TARGET drawn wider than its 14pt glyph, so its box already lays down
 * `HAMMER_PAD` of whitespace before it draws anything — and the 6pt margin
 * on the total landed on top of that rather than instead of it.
 *
 * So a neighbour of a hammer contributes only the DIFFERENCE, and every pair
 * of things on the line ends up `HEAD_GAP` apart. The boxes keep their 26:
 * with the gap fixed at 8 the line comes to the same width whatever they
 * are, because what the box gives up the margin beside it has to add back —
 * narrowing them would have bought two smaller targets and not one point.
 *
 * The line is 2 points wider than it was (five gaps at 8 where three were 6),
 * which is 2 points off the account NAME, the thing that gives when a 343pt
 * heading runs out. It still fits `Account` and its figures at 375 with room
 * over; a very long name truncates one character sooner than it did.
 */
const HEAD_GAP = SPACE.sm;
/** (26 - 14) / 2: the whitespace a hammer box draws either side of its glyph. */
const HAMMER_PAD = 6;
/** What a neighbour of a hammer adds, so the two together come to HEAD_GAP. */
const BESIDE_HAMMER = HEAD_GAP - HAMMER_PAD;
/** What an account head holds beside its three texts: chevron, dot, two hammers, the + and the gaps. */
const HEAD_FIXED = 149;

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: T.bg },
  barTools: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  search: {
    flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center',
    backgroundColor: T.card, borderRadius: 8,
  },
  searchInput: { flex: 1, minWidth: 0, minHeight: TAP, paddingHorizontal: SPACE.sm, color: T.text, fontSize: 15 },
  clearSearch: { width: TAP, height: TAP, alignItems: 'center', justifyContent: 'center' },
  filters: { minHeight: TAP, justifyContent: 'center', paddingHorizontal: SPACE.sm },
  filtersText: { color: T.text, fontSize: 15, fontWeight: '600' },
  filtersOn: { color: T.accent, fontWeight: '600' },
  totalUp: { color: T.positive },
  share: { alignItems: 'center', justifyContent: 'center' },
  shareArrow: { color: T.text, fontSize: 17, lineHeight: 18, fontWeight: '600' },
  shareTray: {
    width: 15, height: 9, marginTop: -3,
    borderWidth: 2, borderTopWidth: 0, borderColor: T.text,
    borderBottomLeftRadius: 3, borderBottomRightRadius: 3,
  },
  // Presence, not a count: the number is on the Devices screen.
  dot: {
    // Overhanging the ring rather than inside it: the ring is 32 now, and a
    // dot 8 in from its corner lands most of the way to the middle.
    position: 'absolute', top: -1, right: -1, width: 8, height: 8,
    borderRadius: 4, backgroundColor: T.positive,
    borderWidth: 2, borderColor: T.bg,
  },
  // 18 between sections, CalMind's number, and the reason it is that large:
  // a section head is a LABEL over a group, and with 8 either side it reads
  // as another row of the group above it.
  list: { paddingHorizontal: SPACE.lg, paddingBottom: 48, flexGrow: 1, gap: 18 },
  // Whatever the sections leave over. A minimum so a full list still offers
  // a patch of nothing to tap; `flex: 1` alone is zero when the rows already
  // fill the screen, which is exactly when a way out is hardest to find.
  dismissRest: { flex: 1, minHeight: 72 },
  section: { gap: SPACE.sm },
  head: {
    flexDirection: 'row', alignItems: 'center',
    marginTop: SPACE.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.cardEdge,
    // Above the rows under it, so the hammer's tip hangs over the first one
    // rather than behind it.
    zIndex: 2,
  },
  // No `flex: 1` any more: the name is followed by the total and the hammer,
  // and a heading that grabbed the whole row pushed both to the far edge. It
  // shrinks (the name truncates) rather than grows; headSpacer takes the rest.
  headMain: { flexDirection: 'row', alignItems: 'center', flexShrink: 1, minWidth: 0, minHeight: TAP },
  // A 20x20 box, not the glyph's own. Written with a width and no height the
  // box IS the chevron — 7pt tall against the 20 everything else gets — and
  // on the web, where hitSlop does nothing, that is the whole target.
  // The dot's middle 16 right of the arrow's and the name 29 right of it, the budget's steps (the owner, 2026-12-23).
  chev: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center', marginRight: 0.5 },
  // GOLD, and the only gold on the screen. CalMind's `secName` exactly: a
  // section is not a row, and a grey heading over grey rows is a list with no
  // shape to it — which is what "looks terrible" was looking at.
  headName: { color: T.gold, fontSize: 19, lineHeight: 24, fontWeight: '600', flexShrink: 1 },
  // Never shrinks: a long name would squeeze it.
  headDot: { flexShrink: 0, marginRight: 7.5 },
  // 15, the bar total's size — this IS that number, moved. Dim until the
  // account is in credit, when `totalUp` turns it green.
  //
  // A GAP ON BOTH SIDES (the owner, 2026-09-16: "pad a tiny bit more space to the
  // left and right of the number"). It had 4 on the left and none at all on
  // the right, so it read as belonging to the hammer it was touching rather
  // than to the account name it reports. 8 either side is the scale's next
  // step and the same gap the name keeps from the dot.
  headSum: {
    color: T.dim, fontSize: 15, fontVariant: ['tabular-nums'],
    // Not the same on both sides, and that is the point: a hammer follows,
    // and it brings HAMMER_PAD of its own. See HEAD_GAP.
    marginLeft: HEAD_GAP, marginRight: BESIDE_HAMMER,
    // It does NOT give. `headName` is the one thing on this line that
    // shrinks, and a shrinkable figure beside it meant both did — the name
    // ellipsised AND the amount truncated, when there was room for the whole
    // amount and a shorter name.
    flexShrink: 0,
  },
  // The SAME margins as the number it replaces. The field already wears the
  // same type and no padding for this reason — swapping one for the other
  // must not move the hammer beside it.
  reconcileField: {
    padding: 0, margin: 0, marginLeft: HEAD_GAP, marginRight: BESIDE_HAMMER,
    minWidth: 90, textAlign: 'left', color: T.text,
  },
  reconcileNarrow: { width: 130 },
  // 26 drawn, two of them now; the glyph is 14 and the target is the row's
  // full height, so the width was never the hit area. The 6 either side of
  // that glyph is most of the gap its neighbours see — see HEAD_GAP.
  headHammer: {
    width: 14 + HAMMER_PAD * 2, height: TAP, alignItems: 'center', justifyContent: 'center',
  },
  // Smaller and dimmer than the account's own total: it is the second thing
  // on the line, and drawing it at the same weight would make the head read
  // as two totals arguing.
  // A hammer sits either side of it, so both margins are the short ones —
  // each box already draws HAMMER_PAD of the gap itself. See HEAD_GAP.
  headCleared: {
    alignItems: 'flex-end', flexShrink: 0,
    marginLeft: BESIDE_HAMMER, marginRight: BESIDE_HAMMER,
  },
  headClearedLabel: {
    color: T.faint, fontSize: 9, textTransform: 'uppercase', letterSpacing: 0.4, lineHeight: 11,
  },
  headClearedNum: { color: T.faint, fontSize: 12, lineHeight: 14, fontVariant: ['tabular-nums'] },
  headSpacer: { flex: 1 },
  headWrap: { flexWrap: 'wrap' },
  headTop: { width: '100%', flexDirection: 'row', alignItems: 'center' },
  // The second line of a narrow phone's head, under the name (it starts where the dot does).
  headFigures: { width: '100%', flexWrap: 'wrap', flexDirection: 'row', alignItems: 'center', paddingLeft: 20.5 },
  headAdd: {
    width: TAP, height: TAP, alignItems: 'center', justifyContent: 'center',
  },
  headAddText: { color: T.accent, fontSize: 22, lineHeight: 24, fontWeight: '400' },
  // 2pt of accent at the boundary the row would land on, and nothing else
  // moves — the whole of the drag's feedback.
  dropLine: { height: 2, backgroundColor: T.accent, borderRadius: 1, marginVertical: 1 },
  // 16 wide, in the list's own margin: it takes no room in the row, so hidden it pushes nothing in and shown it covers
  // nothing.
  grip: { position: 'absolute', left: -SPACE.lg, top: 0, bottom: 0, width: SPACE.lg, alignItems: 'center', justifyContent: 'center' },
  // A row's own box reaches the margin the grip stands in: the web clips what leaves a skipped row's box.
  gutter: { marginLeft: -SPACE.lg, paddingLeft: SPACE.lg, marginRight: -SPACE.sm, paddingRight: SPACE.sm },
  // A picked or lifted row's tint reaches past the row, so the selector does not sit on its edge.
  tint: { position: 'absolute', left: -SPACE.sm, right: -SPACE.sm, top: 0, bottom: 0, borderRadius: 10, backgroundColor: T.card },
  gripOff: { opacity: 0 },
  gripText: { color: T.faint, fontSize: 15 },
  row: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    // 10 between the grip, the name and the amount; 8 of padding on a 36
    // minimum. CalMind's row, and the ledger was drawing 44pt rows with 12 —
    // half again the height for the same words, which is why six
    // transactions filled a phone.
    gap: 10, paddingVertical: SPACE.sm, minHeight: 36,
    // lineSoft, not cardEdge: cardEdge is the edge of a CONTROL, and between
    // two rows a line that strong reads as a spreadsheet.
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.lineSoft,
    /*
     * OPAQUE, and this is the whole reason the list was readable in a test
     * and red on a phone.
     *
     * The delete backdrop below sits behind the row and is meant to be
     * revealed by the swipe. A row with no background of its own reveals it
     * at rest: every row in the ledger drew solid red under its own text,
     * with `Delete` printed across the amount. The owner saw it on the phone
     * ("transactions don't show up well under a section") — a description
     * that sounds like spacing and was actually this.
     *
     * Nothing caught it because nothing could: the backdrop is CORRECTLY in
     * the DOM and correctly visible at all times — it is the row on top of it
     * that had gone see-through. `toBeVisible()` on either one is true in the
     * broken app and in the fixed one. What separates them is whether this
     * background exists, so that is what rowactions.spec asserts.
     */
    backgroundColor: T.bg,
  },
  rowOpen: { opacity: 0.55 },
  // A picked row comes back to full strength and gets a tinted ground: in
  // edit mode everything is dimmed, so being NOT dimmed is what reads as
  // chosen without adding another colour to the row.
  rowPicked: { backgroundColor: T.card },
  // The selector column: its circle's middle under the account's arrow, and its width (with the row's gap) puts every
  // name 6 in from the account's name.
  pickCol: { width: 35, paddingLeft: 2, alignItems: 'flex-start', justifyContent: 'center' },
  // The dragged row dims and rides the finger. It does not grow, tilt or cast
  // a shadow: the list is holding still around it, and the only question the
  // feedback has to answer is "which row am I holding".
  rowLifted: { opacity: 0.7, backgroundColor: T.card },
  /*
   * Absolutely positioned OVER the row, not under it.
   *
   * Laid out in flow, opening a row pushed everything below it down — so the
   * list moved under the thumb at the exact moment a person was aiming at
   * one of four small buttons, and the row they were looking at slid away.
   * Overlaying costs nothing and keeps the list still.
   */
  // TRANSPARENT and full width: this layer exists only to catch a tap
  // anywhere on the row, which is how the controls are dismissed. The opaque
  // part is the cluster inside it.
  rowActions: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  // Pinned right, out of the flex flow, OPAQUE — the same shape as the swipe
  // park below and for the same two reasons: as a flex child it would squeeze
  // the row's contents sideways, and a translucent background leaves the text
  // it covers showing through the buttons.
  actionCluster: {
    position: 'absolute', right: 0, top: 0, bottom: 0,
    flexDirection: 'row', alignItems: 'center', gap: SPACE.xs,
    paddingLeft: SPACE.md, backgroundColor: T.bg,
  },
  actionClusterPicked: { backgroundColor: T.card },
  swipePark: {
    position: 'absolute', right: 0, top: 0, bottom: 0,
    flexDirection: 'row', alignItems: 'center',
    paddingLeft: SPACE.md, backgroundColor: T.bg,
  },
  // No padding and no border of its own: a field that swaps in for text has
  // to occupy exactly what the text did, or the row moves as it is touched.
  inlineField: { padding: 0, margin: 0, backgroundColor: 'transparent' },
  /*
   * The − and the field are ONE control, not two things near each other.
   *
   * They were a button and a right-aligned box side by side, and the box's
   * width is not its text's: with `minWidth: 64` and the digits pushed to the
   * right edge, the gap between the − and the number was empty field, about
   * fifty points of it. On the phone that read as two unrelated controls with
   * a hole between them (the owner, 2026-08-21: "spacing of the - and cursor are
   * very weird").
   *
   * Wrapping them in one bordered pill fixes the appearance and the meaning
   * at once: whatever space is left over is now visibly INSIDE the field, and
   * the − reads as part of the thing being edited.
   */
  inlineAmountRow: {
    flexDirection: 'row', alignItems: 'center', gap: SPACE.xs,
    paddingLeft: ringPad(3), paddingRight: ringPad(SPACE.xs), borderRadius: 8,
    backgroundColor: T.card, borderWidth: RING, borderColor: T.cardEdge,
  },
  /*
   * LEFT-aligned, and a fixed width rather than a minimum.
   *
   * The row's amounts are right-aligned, and inheriting that here is what put
   * fifty points of empty field between the − and the digits: a text box's
   * width is not its text's width, so right-alignment pushes the number to
   * the far edge of whatever the box happens to be. On the web the box was
   * far worse than on the phone — an `<input>` takes a default width of about
   * twenty characters unless told otherwise, so `minWidth` did nothing and
   * the gap measured 122 points.
   *
   * Left-aligned, the digits start where the − ends and any slack falls after
   * them, inside the pill. 76 fits `-1,234.56` at this size, so the field
   * does not resize while a number is being typed.
   */
  inlineAmount: { width: 76, fontSize: 14, textAlign: 'left' },
  // 22, not 44: it lives inside a 36-point row, in a pill beside a field, and
  // a control taller than its row is the bug the action cluster already had.
  inlineSign: {
    width: 22, height: 22, borderRadius: 11,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: T.bg, borderWidth: RING, borderColor: T.cardEdge,
  },
  inlineSignOn: { backgroundColor: T.accent, borderColor: T.accent },
  inlineSignText: { color: T.dim, fontSize: 13, fontWeight: '600' },
  inlineSignTextOn: { color: T.accentInk },
  // The target: as tall as the row and no taller — see Action.
  actionHit: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  action: {
    width: 30, height: 30, borderRadius: 15,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: T.card, borderWidth: RING, borderColor: T.cardEdge,
  },
  actionDanger: { backgroundColor: T.danger, borderColor: T.danger },
  /*
   * `flex: 1` already implies flexShrink, and `minWidth: 0` is what lets the
   * block go narrower than its own text wants to be. Both were here before
   * the import arrived and neither turned out to be the thing that elides —
   * three mutations of this line all stayed green, which is why the comment
   * that claimed `flexShrink` was load-bearing is gone rather than reworded.
   * What actually clips is `numberOfLines` on the Text itself.
   */
  rowMain: { flex: 1, gap: 1, minWidth: 0 },
  // The category column: narrow, dim, and allowed to vanish before the
  // numbers do — a name you cannot read is worse than a name you cannot see.
  // The width is the PRESSABLE's, so the whole column is the target and not
  // just however many letters the name happens to have.
  catTap: { width: 74, flexShrink: 1, alignSelf: 'stretch', justifyContent: 'center' },
  rowStack: { flex: 1, minWidth: 0, gap: 2 },
  rowLine: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  catTapNarrow: { flex: 1, width: undefined },
  catNarrow: { textAlign: 'left' },
  dateNarrow: { width: undefined },
  cat: { color: T.dim, fontSize: 12, lineHeight: 16, textAlign: 'right' },
  catNone: { color: T.faint },
  name: { color: T.text, fontSize: 16, lineHeight: 20 },
  desc: { color: T.dim, fontSize: 13, lineHeight: 16 },
  amount: {
    color: T.text, fontSize: 16, lineHeight: 20,
    fontVariant: ['tabular-nums'], textAlign: 'right',
  },
  amountUp: { color: T.positive },
  // A fixed width so the dates line up in a column of their own rather than
  // starting wherever the amount before them happened to end.
  date: { color: T.dim, fontSize: 12, lineHeight: 16, width: 46, textAlign: 'right' },
  // The cleared column and its box — BudgetScreen's snooze box, byte for
  // byte, so the two checkboxes in this app read as one control.
  clearedCol: { width: 22, alignItems: 'center', justifyContent: 'center' },
  box: {
    width: 16, height: 16, borderRadius: 5,
    borderWidth: 2, borderColor: T.dim,
    alignItems: 'center', justifyContent: 'center',
  },
  boxOn: { backgroundColor: T.dim, borderColor: T.dim },
  // Round for the selector, square for cleared — see the dot's own note.
  boxRound: { borderRadius: 999 },
  // ACCENT, where cleared is grey. Cleared is a fact about the row that the
  // bank decided; a selection is something you are doing right now, and the
  // one colour the app uses for "you did this" is the accent.
  boxPicked: { backgroundColor: T.accent, borderColor: T.accent },
  empty: { alignItems: 'center', gap: SPACE.xs, padding: SPACE.xl },
  emptyTitle: { color: T.text, fontSize: 17 },
  emptyBody: { color: T.dim, fontSize: 15 },
});
