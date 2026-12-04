import { RECONCILE_NAME } from './budget';
import { touch } from './merge';
import { parseAmount } from './money';
import { putSetting, updateTxn } from './store';
import { DESC_MAX, txnParts } from './txn';
import { INCOME, INCOME_NAME, type Line, type Store, type Txn } from './types';

export type CategoryChoice = Pick<Line, 'id' | 'name' | 'category'>;

type HasCategoryLines = Pick<Store, 'categories' | 'lines'>;

function selectableLines(store: HasCategoryLines): Line[] {
  const groups = new Set(store.categories.filter((category) => !category.deleted).map((category) => category.id));
  return store.lines.filter((line) => !line.deleted && groups.has(line.category));
}

/** Rank choices by live transactions across the ledger, preserving the input order for ties. */
export function categoryChoices(store: HasCategoryLines & Pick<Store, 'txns'>): CategoryChoice[] {
  const counts = new Map<string, number>();
  for (const txn of store.txns) {
    if (txn.deleted) continue;
    // A split row is one use of EACH line it is filed under (once each, however
    // many of its parts name the same line).
    for (const category of new Set(txnParts(txn).map((p) => p.category))) {
      if (category !== null) counts.set(category, (counts.get(category) ?? 0) + 1);
    }
  }
  const count = (choice: CategoryChoice) => counts.get(choice.id) ?? 0;
  return [{ id: INCOME, name: INCOME_NAME, category: '' }, ...selectableLines(store)]
    .sort((a, b) => count(b) - count(a));
}

const RULE_PREFIX = 'categoryMatch:';
export const normalizeCategoryMatch = (text: string): string => text.trim().toLowerCase();

export type CategoryRule = { match: string; category: string };

export function categoryRules(store: HasCategoryLines & Pick<Store, 'settings'>): CategoryRule[] {
  const targets = new Set([INCOME, ...selectableLines(store).map((line) => line.id)]);
  return (store.settings ?? [])
    .filter((row) => !row.deleted && row.id.startsWith(RULE_PREFIX) && targets.has(row.value))
    .map((row) => ({ match: row.id.slice(RULE_PREFIX.length), category: row.value }))
    .filter((rule) => rule.match !== '')
    .sort((a, b) => b.match.length - a.match.length || (a.match < b.match ? -1 : 1));
}

/** A row or a draft — only whether it is split matters here, not what its parts hold. */
type Matchable = Pick<Txn, 'name' | 'description' | 'category' | 'deleted'> & {
  splits?: readonly unknown[] | undefined;
  amount?: string | number;
};

function canAutoCategorize(txn: Matchable): boolean {
  return !txn.deleted && txn.category === null && txn.splits === undefined && txn.name.trim() !== RECONCILE_NAME;
}

/**
 * The rule that would file this row, if any. Only an UNFILED row is ever
 * filed by a rule — and a SPLIT row is never unfiled in that sense, whatever
 * its null `category` says: a person divided it by hand, and a rule that
 * "filed" it would put the whole amount under one line and throw the split
 * away (a category and parts are never held together, see `patchTxn`).
 */
function matchingRule(txn: Matchable, rules: readonly CategoryRule[]): CategoryRule | undefined {
  if (!canAutoCategorize(txn)) return undefined;
  const name = normalizeCategoryMatch(txn.name);
  const description = normalizeCategoryMatch(txn.description);
  return rules.find(({ match }) => name.includes(match) || description.includes(match));
}

export function autoCategory(txn: Matchable, rules: readonly CategoryRule[]): string | null {
  return autoCategoryAssignment(txn, rules).category;
}

export function autoCategoryAssignment(
  txn: Matchable, rules: readonly CategoryRule[],
): Pick<Txn, 'category' | 'categoryNeedsReview'> {
  const rule = matchingRule(txn, rules);
  if (rule !== undefined) return { category: rule.category, categoryNeedsReview: true };
  const amount = typeof txn.amount === 'string' ? parseAmount(txn.amount) : txn.amount;
  return { category: canAutoCategorize(txn) && (amount ?? 0) > 0 ? INCOME : txn.category };
}

/** Accept the displayed suggestion only if it is still pending on the current row. */
export function acceptCategory(store: Store, shown: Pick<Txn, 'id' | 'category'>, now: number): Store {
  const txn = store.txns.find((row) => row.id === shown.id);
  if (txn?.categoryNeedsReview !== true || txn.deleted || txn.category !== shown.category) return store;
  const { categoryNeedsReview: _pending, ...accepted } = txn;
  return updateTxn(store, touch(accepted, now));
}

const CARD_PREFIX = /^(?:pos purchase|debit card purchase|checkcard)\s+(?:(?:\d{4}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s+)?/i;
const PROCESSOR_PREFIX = /^(?:sq|sp|tst|paypal)\s*\*\s*/i;
const RECEIPT_SUFFIXES = [
  /\s+(?:store\s*#|(?:ref(?:erence)?|order|auth)\b\s*#?)\s*[a-z]*\d[\da-z-]*$/i,
  /\s+#\s*\d+$/,
  /\s+\d{1,4}[/-]\d{1,2}(?:[/-]\d{1,4})?(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/i,
  /\s+(?!(?:19|20)\d{2}$)\d{4,}$/,
  /\s*\*\s*(?=[a-z\d]*\d[a-z\d]*\d)[a-z\d]{6,}$/i,
];

/** Suggest a literal substring, omitting recognizable bank and receipt metadata. */
export function suggestCategoryMatch(name: string): string {
  const original = name.trim();
  let phrase = original.replace(CARD_PREFIX, '').replace(PROCESSOR_PREFIX, '');
  let previous: string;
  do {
    previous = phrase;
    for (const suffix of RECEIPT_SUFFIXES) phrase = phrase.replace(suffix, '');
    if (phrase !== previous) phrase = phrase.replace(/\s+[-–—]\s*$/, '').trimEnd();
  } while (phrase !== previous);
  return /\p{L}/u.test(phrase) ? phrase : original;
}

export function canSaveCategoryRule(text: string, category: string | null): boolean {
  const match = normalizeCategoryMatch(text);
  return match !== '' && match.length <= DESC_MAX && category !== null;
}

/** Saving a rule also files existing unassigned rows that this rule wins. */
export function saveCategoryRule(store: Store, text: string, category: string, now: number): Store {
  if (!canSaveCategoryRule(text, category)) return store;
  if (category !== INCOME && !selectableLines(store).some((line) => line.id === category)) return store;
  const match = normalizeCategoryMatch(text);
  const next = { ...store, settings: putSetting(store, RULE_PREFIX + match, category, now) };
  const rules = categoryRules(next);
  return {
    ...next,
    txns: store.txns.map((txn) => matchingRule(txn, rules)?.match === match
      ? touch({ ...txn, category, categoryNeedsReview: true }, now)
      : txn),
  };
}

export function removeCategoryRule(store: Store, match: string, now: number): Store {
  return { ...store, settings: putSetting(store, RULE_PREFIX + match, '', now) };
}
