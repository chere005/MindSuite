/**
 * The wide Transactions screen: a table (Date, Name, Category, Amount, then
 * Balance for ONE account or Account for all of them, and Cleared), a foot
 * with the shown rows' count and totals, and — when the ledger is editable —
 * the quick-entry row on top. Every rule is core's (`ledgerTable`, `quickDraft`).
 */
import { RING, ringPad } from '../ring';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../Typography';
import { CheckMark } from '../components/CheckMark';
import {
  EMPTY_TXN_FILTER, INCOME, INCOME_NAME, formatAmount, formatDay, prepareLedgerTable, quickDraft, splitLabel, today,
  type Account, type AmountMode, type Category, type CategoryChoice, type CategoryRule, type Draft, type Txn,
} from '@acctmind/core';
import { Arrow } from '../Icons';
import { T } from '../theme';
import { useUnsaved } from '../unsaved';
import { OFFSCREEN_ROW, useProgressive } from '../progressive';
import { AcceptCategory } from '../AcceptCategory';
import { CategoryMenu } from '../CategoryPick';
import type { TransactionColumnWidths } from '../prefs';
import { ColumnGrip } from './ColumnGrip';
import { fitColumnWidths } from './fitColumnWidths';
import { Btn, CHECK, SELECTED_ROW } from './shared';

type Columns = { date: number; cat: number; acct: number; amount: number; balance: number; cleared: number };
const COLUMNS: Columns = { date: 72, cat: 124, acct: 112, amount: 104, balance: 104, cleared: 56 };
const COMPACT_COLUMNS: Columns = { date: 62, cat: 100, acct: 80, amount: 98, balance: 98, cleared: 48 };
const ROW_PADDING = 16;
const COLUMN_GAP = 8;
const MIN_NAME = 88;
const MIN_DATE = COMPACT_COLUMNS.date;
const MIN_CATEGORY = 84;
const MIN_ACCOUNT = 72;
const MIN_AMOUNT = 88;

export function WideTransactions({
  txns, accounts, account, categories, choices, rules, mode, selectedId, readOnly, quickAccount,
  preferredWidths, onPreferredWidths, onSelect, onCleared, onAcceptCategory, onChangeCategory, onQuickAdd, onNew,
}: {
  txns: readonly Txn[];
  accounts: readonly Account[];
  /** The one account shown, or null for all of them. */
  account: string | null;
  categories: readonly Category[];
  choices: readonly CategoryChoice[];
  rules: readonly CategoryRule[];
  /** The cog's Whole dollars: how bare digits in the Amount cell are read. */
  mode: AmountMode;
  selectedId: string | null;
  readOnly: boolean;
  /** Where quick entry files a row when "All accounts" is shown. */
  quickAccount: string;
  preferredWidths: TransactionColumnWidths;
  onPreferredWidths: (widths: TransactionColumnWidths) => void;
  onSelect: (txn: Txn) => void;
  onCleared: (txn: Txn, cleared: boolean) => void;
  onAcceptCategory: (txn: Txn) => void;
  onChangeCategory: (txn: Txn, category: string | null) => void;
  onQuickAdd: (draft: Draft) => void;
  onNew: () => void;
}) {
  const [paneWidth, setPaneWidth] = useState(0);
  const one = account !== null;
  const defaults = paneWidth > 0 && paneWidth < 660 ? COMPACT_COLUMNS : COLUMNS;
  // Measure the scrolled content so the width budget already excludes a classic scrollbar.
  const room = paneWidth > 0
    ? Math.floor(paneWidth) - defaults.cleared - MIN_NAME - 2 * ROW_PADDING - 5 * COLUMN_GAP
    : defaults.date + defaults.cat + defaults.amount + (one ? defaults.balance : defaults.acct);
  const { widths: { date, cat, acct, amount, balance }, free: freeWidth } = useMemo(() => fitColumnWidths(room, [
    { key: 'date', min: MIN_DATE, preferred: preferredWidths.date ?? defaults.date },
    { key: 'cat', min: MIN_CATEGORY, preferred: preferredWidths.category ?? defaults.cat },
    { key: 'acct', min: one ? 0 : MIN_ACCOUNT, preferred: one ? 0 : preferredWidths.account ?? defaults.acct },
    { key: 'amount', min: MIN_AMOUNT, preferred: preferredWidths.amount ?? defaults.amount },
    { key: 'balance', min: one ? MIN_AMOUNT : 0, preferred: one ? preferredWidths.balance ?? defaults.balance : 0 },
  ]), [defaults, one, preferredWidths, room]);
  // A pane resize can change grip limits without changing the cells. Keep those rows memoized.
  const columns = useMemo(() => ({ ...defaults, date, cat, acct, amount, balance }), [defaults, date, cat, acct, amount, balance]);
  const canResize = Platform.OS === 'web' && paneWidth > 0;
  const [query, setQuery] = useState('');
  const [uncleared, setUncleared] = useState(false);
  const [filingId, setFilingId] = useState<string | null>(null);
  const filter = useMemo(
    () => ({ ...EMPTY_TXN_FILTER, query, status: uncleared ? 'uncleared' as const : 'any' as const }),
    [query, uncleared],
  );
  const table = useMemo(() => prepareLedgerTable(txns, accounts, account), [txns, accounts, account]);
  const { rows, foot } = useMemo(() => table(filter), [table, filter]);
  const filing = readOnly || filingId === null ? undefined : txns.find((t) => t.id === filingId && t.splits === undefined);
  const latest = useRef({ onSelect, onCleared, onAcceptCategory });
  latest.current = { onSelect, onCleared, onAcceptCategory };
  const stable = useMemo(() => ({
    onSelect: (t: Txn) => latest.current.onSelect(t),
    onCleared: (t: Txn, v: boolean) => latest.current.onCleared(t, v),
    onAcceptCategory: (t: Txn) => latest.current.onAcceptCategory(t),
    onFile: (t: Txn) => setFilingId(t.id),
  }), []);
  // The table is drawn in slices (see `useProgressive`), so it opens at once.
  const drawn = useProgressive(rows.length);
  const acctName = (id: string) => accounts.find((a) => a.id === id)?.name ?? '';
  const catName = (id: string | null) => id === null ? null : id === INCOME ? INCOME_NAME : choices.find((c) => c.id === id)?.name ?? null;
  const head = one ? acctName(account) : 'All accounts';
  const year = today().slice(0, 4);

  return (
    <View style={styles.fill} testID="wide-transactions">
      <View style={styles.col} testID="wide-col">
      <View style={styles.head} testID="wide-head">
        {/* Which account: the pane's own line under the top bar's "Transactions". */}
        <Text style={styles.h1} numberOfLines={1} testID="wide-head-account">{head}</Text>
        <View style={styles.grow} />
        <TextInput
          value={query} onChangeText={setQuery} placeholder="Search" placeholderTextColor={T.faint}
          accessibilityLabel="Search transactions" style={styles.search} testID="wide-search"
        />
        <Pressable
          onPress={() => setUncleared((u) => !u)} accessibilityRole="button" accessibilityState={{ selected: uncleared }}
          style={[styles.toggle, uncleared && styles.toggleOn]} testID="wide-uncleared"
        >
          <Text style={styles.toggleText}>Uncleared only</Text>
        </Pressable>
        {!readOnly && <Btn label="New transaction" primary onPress={onNew} testID="wide-new" />}
      </View>

      {filing !== undefined && (
        <CategoryMenu
          wide categories={categories} lines={choices}
          onPick={(category) => {
            if (category !== filing.category) onChangeCategory(filing, category);
          }}
          onClose={() => setFilingId(null)}
        />
      )}

      <View style={styles.table} testID="wide-table">
        <ScrollView style={styles.grow} contentContainerStyle={styles.tbody} stickyHeaderIndices={[0]}>
          <View style={[styles.row, styles.thead]} testID="wide-thead" onLayout={(event) => setPaneWidth(event.nativeEvent.layout.width)}>
            <View style={{ width: columns.date }} testID="col-date">
              <Text style={styles.th}>Date</Text>
              {canResize && (
                <ColumnGrip label="Date" testID="wide-resize-date" edge="right" width={columns.date}
                  min={MIN_DATE} max={columns.date + freeWidth} lineColor={T.dim} activeColor={T.accent}
                  onChange={(date) => onPreferredWidths({ ...preferredWidths, date })}
                />
              )}
            </View>
            <Text style={[styles.th, styles.grow]}>Name</Text>
            <View style={{ width: columns.cat }} testID="col-category">
              <Text style={styles.th}>Category</Text>
              {canResize && (
                <ColumnGrip label="Category" testID="wide-resize-category" width={columns.cat}
                  min={MIN_CATEGORY} max={columns.cat + freeWidth} lineColor={T.dim} activeColor={T.accent}
                  onChange={(category) => onPreferredWidths({ ...preferredWidths, category })}
                />
              )}
            </View>
            {!one && (
              <View style={{ width: columns.acct }} testID="col-account">
                <Text style={styles.th}>Account</Text>
                {canResize && (
                  <ColumnGrip label="Account" testID="wide-resize-account" width={columns.acct}
                    min={MIN_ACCOUNT} max={columns.acct + freeWidth} lineColor={T.dim} activeColor={T.accent}
                    onChange={(account) => onPreferredWidths({ ...preferredWidths, account })}
                  />
                )}
              </View>
            )}
            <View style={{ width: columns.amount }} testID="col-amount">
              <Text style={[styles.th, styles.num]}>Amount</Text>
              {canResize && (
                <ColumnGrip label="Amount" testID="wide-resize-amount" width={columns.amount}
                  min={MIN_AMOUNT} max={columns.amount + freeWidth} lineColor={T.dim} activeColor={T.accent}
                  onChange={(amount) => onPreferredWidths({ ...preferredWidths, amount })}
                />
              )}
            </View>
            {one && (
              <View style={{ width: columns.balance }} testID="col-balance">
                <Text style={[styles.th, styles.num]}>Balance</Text>
                {canResize && (
                  <ColumnGrip label="Balance" testID="wide-resize-balance" width={columns.balance}
                    min={MIN_AMOUNT} max={columns.balance + freeWidth} lineColor={T.dim} activeColor={T.accent}
                    onChange={(balance) => onPreferredWidths({ ...preferredWidths, balance })}
                  />
                )}
              </View>
            )}
            <Text style={[styles.th, styles.mid, { width: columns.cleared }]}>Cleared</Text>
          </View>

          {!readOnly && (
            <QuickRow
              account={one ? account : quickAccount} accounts={accounts} choices={choices} rules={rules} mode={mode}
              showAccount={!one} showBalance={one} columns={columns} onAdd={onQuickAdd}
            />
          )}
          {(rows.length > drawn ? rows.slice(0, drawn) : rows).map(({ txn, balance }) => {
            // A split row says so, and which lines: core's `splitLabel`.
            const cat = splitLabel(txn, (id) => catName(id) ?? 'Uncategorized') ?? catName(txn.category);
            return (
              <WideRow
                key={txn.id} txn={txn} year={year} balance={balance} cat={cat} one={one} readOnly={readOnly}
                acct={one ? '' : acctName(txn.account)} selected={txn.id === selectedId} columns={columns} h={stable}
              />
            );
          })}
          {rows.length === 0 && <Text style={styles.empty} testID="wide-empty">No transactions.</Text>}
        </ScrollView>
      </View>
      </View>

      {/* The band spans the pane; its line sits in the table's column. */}
      <View style={styles.foot} testID="wide-foot">
        <View style={styles.footIn} testID="wide-foot-in">
        <Text style={styles.footText} numberOfLines={1}>
          {foot.count} {foot.count === 1 ? 'transaction' : 'transactions'}
          {' · in '}<Text style={styles.pos}>{formatAmount(foot.moneyIn)}</Text>
          {' · out '}{formatAmount(foot.moneyOut)}
          {' · net '}<Text style={styles.bold}>{formatAmount(foot.net)}</Text>
        </Text>
        </View>
      </View>
    </View>
  );
}

/**
 * One table row, memoised, so a click that concerns one row re-renders one row (props: primitives and stable
 * handlers only). `year` is the clock's one input: the date leaves the current year off (`formatDay`), so a
 * row memoised across New Year's Eve would keep the old reading unless it is a prop.
 */
const WideRow = memo(function WideRow({ txn, year, balance, cat, one, readOnly, acct, selected, columns, h }: {
  txn: Txn; year: string; balance: number | null; cat: string | null; one: boolean; readOnly: boolean; acct: string; selected: boolean;
  columns: Columns;
  h: {
    onSelect: (t: Txn) => void;
    onCleared: (t: Txn, v: boolean) => void;
    onAcceptCategory: (t: Txn) => void;
    onFile: (t: Txn) => void;
  };
}) {
  const open = () => h.onSelect(txn);
  const canFile = !readOnly && txn.splits === undefined;
  const category = cat ?? 'Uncategorized';
  return (
    <View
      style={[styles.row, styles.trow, !txn.categoryNeedsReview && OFFSCREEN_ROW, selected && { backgroundColor: SELECTED_ROW }]}
      testID="wide-row"
    >
      <Pressable onPress={open} tabIndex={-1} style={[styles.rowCell, { width: columns.date }]} testID="wide-row-date">
        <Text style={[styles.td, styles.dim]} numberOfLines={1}>{formatDay(txn.date, `${year}-01-01`)}</Text>
      </Pressable>
      <Pressable
        onPress={open} accessibilityRole="button" accessibilityLabel={`Open transaction ${txn.name}`}
        style={[styles.rowCell, styles.grow]}
      >
        <Text style={[styles.td, styles.name]} numberOfLines={1} testID="wide-row-name">{txn.name}</Text>
      </Pressable>
      <View style={[styles.categoryCell, { width: columns.cat }]}>
        <Pressable
          onPress={canFile ? () => h.onFile(txn) : open}
          accessibilityRole={canFile ? 'button' : undefined}
          accessibilityLabel={canFile ? `Change category for ${txn.name}, ${category}` : undefined}
          tabIndex={canFile ? 0 : -1}
          style={({ pressed }) => [styles.categoryButton, canFile && pressed && styles.categoryPressed]}
          testID={canFile ? 'wide-row-category-pick' : undefined}
        >
          <Text style={[styles.td, styles.grow, cat === null && styles.dim]} numberOfLines={1} testID="wide-row-category">{category}</Text>
          {canFile && <View style={styles.chevron}><Arrow size={9} /></View>}
        </Pressable>
        {!readOnly && txn.categoryNeedsReview && cat !== null && (
          <AcceptCategory name={txn.name} category={cat} onPress={() => h.onAcceptCategory(txn)} />
        )}
      </View>
      <Pressable onPress={open} tabIndex={-1} style={styles.amountCells}>
        {!one && <Text style={[styles.td, styles.dim, { width: columns.acct }]} numberOfLines={1} testID="wide-row-account">{acct}</Text>}
        <Text style={[styles.td, styles.num, txn.amount > 0 && styles.pos, { width: columns.amount }]} numberOfLines={1} testID="wide-row-amount">
          {txn.amount > 0 ? '+' : ''}{formatAmount(txn.amount)}
        </Text>
        {one && <Text style={[styles.td, styles.num, { width: columns.balance }]} numberOfLines={1} testID="wide-row-balance">{formatAmount(balance ?? 0)}</Text>}
      </Pressable>
      <View style={[styles.mid, { width: columns.cleared }]}>
        {readOnly ? (
          txn.cleared === true && <CheckMark size={13} color={T.positive} />
        ) : (
          <Pressable
            onPress={() => h.onCleared(txn, txn.cleared !== true)} accessibilityRole="checkbox"
            accessibilityState={{ checked: txn.cleared === true }} accessibilityLabel="Cleared"
            style={[CHECK.box, txn.cleared === true && CHECK.boxOn]} testID="wide-row-cleared"
          >
            {txn.cleared === true && <CheckMark size={11} color={T.accentInk} />}
          </Pressable>
        )}
      </View>
    </View>
  );
});

/**
 * The quick-entry row: date, name, category, amount. Return adds it through
 * core's `quickDraft` (Draft + validateDraft), then focus goes back to the name
 * for the next one. ⌘N (Ctrl+N elsewhere) focuses it.
 */
function QuickRow({ account, accounts, choices, rules, mode, showAccount, showBalance, columns, onAdd }: {
  account: string; accounts: readonly Account[]; choices: readonly CategoryChoice[]; rules: readonly CategoryRule[]; mode: AmountMode;
  showAccount: boolean; showBalance: boolean; columns: Columns; onAdd: (draft: Draft) => void;
}) {
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const nameRef = useRef<TextInput>(null);
  const acct = showAccount ? pick ?? account : account;
  // Not the date or the account: they stay for the next entry.
  useUnsaved([name, category, amount].some((text) => text.trim() !== ''));

  const focus = useCallback(() => { nameRef.current?.focus(); }, []);
  useEffect(() => {
    if (Platform.OS !== 'web') return undefined;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focus]);

  const submit = () => {
    const { draft, errors } = quickDraft({ date, name, category, amount }, { account: acct, choices, rules, mode, today: today() });
    const first = Object.values(errors)[0];
    if (first !== undefined) { setError(first); return; }
    setError(null);
    onAdd(draft);
    setName(''); setCategory(''); setAmount('');
    // Keep the date: a run of entries is usually one day.
    requestAnimationFrame(focus);
  };
  const common = { onSubmitEditing: submit, placeholderTextColor: T.faint, returnKeyType: 'done' as const };
  const cycle = () => {
    const ids = accounts.map((a) => a.id);
    setPick(ids[(ids.indexOf(acct) + 1) % ids.length] ?? acct);
  };
  return (
    <View style={styles.quickWrap} testID="quick-entry">
      <View style={[styles.row, styles.quick]}>
        <TextInput {...common} value={date} onChangeText={setDate} placeholder="Today" accessibilityLabel="Date"
          style={[styles.cell, { width: columns.date }]} testID="quick-date" />
        <TextInput {...common} ref={nameRef} value={name} onChangeText={setName} placeholder="Name" accessibilityLabel="Name"
          style={[styles.cell, styles.grow]} testID="quick-name" />
        <TextInput {...common} value={category} onChangeText={setCategory} placeholder="Category" accessibilityLabel="Category"
          style={[styles.cell, { width: columns.cat }]} testID="quick-category" />
        {showAccount && (
          <Pressable onPress={cycle} style={[styles.cell, styles.acctCell, { width: columns.acct }]} accessibilityRole="button"
            accessibilityLabel="Account" testID="quick-account">
            <Text style={styles.td} numberOfLines={1}>{accounts.find((a) => a.id === acct)?.name ?? ''}</Text>
          </Pressable>
        )}
        <TextInput {...common} value={amount} onChangeText={setAmount} placeholder="−0.00" accessibilityLabel="Amount"
          style={[styles.cell, styles.num, { width: columns.amount }]} testID="quick-amount" />
        {showBalance && <Text style={[styles.hint, { width: columns.balance }]} testID="quick-balance">Return adds it</Text>}
        <View style={{ width: columns.cleared }} />
      </View>
      {error !== null && <Text style={styles.error} testID="quick-error">{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  grow: { flex: 1, minWidth: 0 },
  col: { flex: 1, minHeight: 0 },
  table: { flex: 1, minHeight: 0 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 0, paddingBottom: 10, flexWrap: 'wrap' },
  h1: { color: T.text, fontSize: 15, fontWeight: '500', flexShrink: 1 },
  search: {
    width: 180, minHeight: 32, borderRadius: 16, paddingHorizontal: ringPad(12), color: T.text, fontSize: 14,
    backgroundColor: T.card, borderWidth: RING, borderColor: T.faint,
  },
  toggle: { minHeight: 32, paddingHorizontal: ringPad(14), borderRadius: 16, justifyContent: 'center', borderWidth: RING, borderColor: T.faint },
  toggleOn: { backgroundColor: 'rgba(10,132,255,0.28)', borderColor: T.accent },
  toggleText: { color: T.text, fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: ROW_PADDING, gap: COLUMN_GAP },
  thead: { backgroundColor: T.bg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.cardEdge, paddingVertical: 6 },
  th: { color: T.dim, fontSize: 12, fontWeight: '500' },
  tbody: { paddingBottom: 8 },
  trow: { minHeight: 38, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.lineSoft },
  td: { color: T.text, fontSize: 14 },
  rowCell: { alignSelf: 'stretch', justifyContent: 'center' },
  categoryCell: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch' },
  categoryButton: { flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', gap: 4, alignItems: 'center', borderRadius: 4 },
  categoryPressed: { backgroundColor: T.card },
  chevron: { paddingRight: 3 },
  amountCells: { flexDirection: 'row', gap: COLUMN_GAP, alignItems: 'center', alignSelf: 'stretch' },
  name: { fontWeight: '500' },
  dim: { color: T.dim },
  num: { textAlign: 'right', fontVariant: ['tabular-nums'] },
  mid: { alignItems: 'center', justifyContent: 'center' },
  pos: { color: T.positive },
  bold: { fontWeight: '600', color: T.text },
  empty: { color: T.dim, padding: 24, textAlign: 'center' },
  foot: { paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: T.cardEdge, backgroundColor: T.card },
  footIn: { paddingHorizontal: 16 },
  footText: { color: T.dim, fontSize: 13, fontVariant: ['tabular-nums'] },
  quickWrap: { backgroundColor: 'rgba(10,132,255,0.08)', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.accent },
  quick: { minHeight: 44 },
  cell: {
    minHeight: 30, borderRadius: 6, paddingHorizontal: ringPad(8), color: T.text, fontSize: 14,
    backgroundColor: T.bg, borderWidth: RING, borderColor: T.faint,
  },
  acctCell: { justifyContent: 'center' },
  hint: { color: T.dim, fontSize: 12 },
  error: { color: T.danger, fontSize: 12, paddingHorizontal: 16, paddingBottom: 6 },
});
