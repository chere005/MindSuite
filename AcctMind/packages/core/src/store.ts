/**
 * The local store: reading it, writing it, and the difference between empty
 * and broken.
 *
 * AcctMind keeps everything on the device. There is no server copy to fall
 * back on, which makes one distinction the most important thing in this file:
 * **a store that will not parse is not an empty store.** Returning `[]` for a
 * damaged file reads as "you have no transactions", and the very next write
 * saves that emptiness over the only copy. So a damaged read is an error the
 * caller has to handle, and `save()` must never run on top of one.
 */

import {
  DEFAULT_ACCOUNT_NAME, DEFAULT_CATEGORY_NAME, INCOME, STORE_VERSION,
  type Account, type BudgetAmount, type Category, type Line, type Record_, type Setting,
  type SplitPart, type Store, type Txn,
} from './types';
import { isDay } from './day';
import { PALETTE } from './palette';
import { sameValue, tombstone, touch } from './merge';
import { patchTxn, splitProblem } from './txn';

/** A load either produced a store, or failed and must not be written over. */
export type LoadResult =
  | {
      ok: true; store: Store;
      /** Records left out: malformed, or a second one with the same id. */
      dropped: number;
      /** Transactions kept without their split, which could not be read. */
      altered: number;
      /** Fields and lists this build does not know (`tags`, `txns.payee`), so they are not in `store`. */
      unknown: string[];
      migrated: boolean;
    }
  | {
      ok: false; error: string;
      /** A newer AcctMind wrote it: nothing is damaged, this build is too old to read it. */
      newer?: true;
    };

/** Versions this build can READ. It writes STORE_VERSION and nothing else. */
export const READABLE_VERSIONS = [1, 2, 3, STORE_VERSION] as const;

export function emptyStore(): Store {
  return { v: STORE_VERSION, txns: [], accounts: [], categories: [], lines: [], budgets: [], settings: [] };
}

/**
 * Every field of every kind of record. What is not here does not come along
 * (the normalizers build a record from named fields), so a file that holds
 * something else was written by a newer AcctMind and must be known for one.
 * Typed so that a new field does not compile until it is listed.
 */
const RECORD: Record<keyof Record_, true> = { id: true, created: true, updated: true, deleted: true };
const FIELDS: { [K in Exclude<keyof Store, 'v'>]-?: Record<keyof NonNullable<Store[K]>[number], true> } = {
  txns: {
    ...RECORD, name: true, description: true, amount: true, date: true, account: true, order: true,
    category: true, categoryNeedsReview: true, cleared: true, splits: true,
  },
  accounts: { ...RECORD, name: true, color: true, order: true },
  categories: { ...RECORD, name: true, color: true, order: true },
  lines: { ...RECORD, name: true, category: true, budget: true, needs: true, snoozed: true, order: true },
  budgets: { ...RECORD, set: true, line: true, amount: true },
  settings: { ...RECORD, value: true },
};
const PART: Record<keyof SplitPart, true> = { category: true, amount: true };
/**
 * What released builds wrote and this one no longer has: named views, and the
 * money a category held before v4. No other field was ever retired (checked
 * 2026-12-28 against every version of types.ts since the first).
 */
const RETIRED = new Set(['views', 'categories.budget']);

/** The fields of `file` this build does not know, each once. */
function unknownFields(file: Record<string, unknown>): string[] {
  const found = new Set<string>();
  const look = (row: unknown, known: object, where: string) => {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) return;
    for (const k of Object.keys(row)) if (!Object.hasOwn(known, k) && !RETIRED.has(where + k)) found.add(where + k);
  };
  look(file, { v: true, ...FIELDS }, '');
  for (const [kind, known] of Object.entries(FIELDS)) {
    const rows = file[kind];
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      look(row, known, `${kind}.`);
      const parts = kind === 'txns' ? (row as Partial<Txn> | null)?.splits : undefined;
      if (Array.isArray(parts)) for (const part of parts) look(part, PART, 'txns.splits.');
    }
  }
  return [...found];
}

/** Serialize for the device. Compact — nothing reads this by eye but us. */
export function serialize(store: Store): string {
  return JSON.stringify(store);
}

/**
 * Read what a device handed back.
 *
 * `null` or `''` means the app has never saved here — a genuinely new
 * install, and an empty store is the right answer. Anything else that fails
 * to parse is damage, and says so.
 *
 * Individual records that are malformed are DROPPED rather than failing the
 * whole load, and the count comes back so the caller can say so. One bad row
 * should not cost someone the other four hundred. Fields this build does not
 * know are left out too, and named in `unknown`. A caller that then WRITES
 * is writing over all of that: persist.ts keeps the original first, and
 * `planSync` refuses.
 */
export function parseStore(raw: string | null | undefined): LoadResult {
  const read = readRows(raw);
  return read.ok ? { ...read, store: mendRefs(read.store) } : read;
}

/** `parseStore` without the mending: the records exactly as the text has them. */
export function readRows(raw: string | null | undefined): LoadResult {
  if (raw === null || raw === undefined || raw.trim() === '') {
    return { ok: true, store: emptyStore(), dropped: 0, altered: 0, unknown: [], migrated: false };
  }

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'the saved data is not readable JSON' };
  }

  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return { ok: false, error: 'the saved data is not a store' };
  }

  const obj = data as Record<string, unknown>;
  const version = obj['v'];
  // OLDER is upgraded; NEWER is refused. The asymmetry is the point: a v1
  // store is a real ledger on a real device and refusing it would strand it,
  // while a v3 store is one this build cannot understand, and the only thing
  // worse than not showing it is overwriting it with a downgrade.
  if (!READABLE_VERSIONS.includes(version as 1 | 2 | 3 | typeof STORE_VERSION)) {
    return {
      ok: false,
      error: `the saved data is version ${String(version)}, and this app reads ${READABLE_VERSIONS.join(' and ')}`,
      ...(typeof version === 'number' && version > STORE_VERSION ? { newer: true as const } : {}),
    };
  }
  const migrated = version !== STORE_VERSION;
  if (!Array.isArray(obj['txns'])) {
    return { ok: false, error: 'the saved data has no transaction list' };
  }

  let dropped = 0;
  let altered = 0;
  /** Read a list of records, dropping the unreadable and the duplicated. */
  const readAll = <R extends { id: string }>(
    raw: unknown, one: (row: unknown) => R | null,
  ): R[] => {
    if (raw === undefined) return [];
    // There, and not a list: whatever it holds is not coming along.
    if (!Array.isArray(raw)) { dropped++; return []; }
    const out: R[] = [];
    const seen = new Set<string>();
    for (const row of raw) {
      const r = one(row);
      // A duplicate id is damage too — it makes deletes ambiguous. Keep the
      // first and count the rest, rather than letting a delete remove two.
      if (r === null || seen.has(r.id)) { dropped++; continue; }
      seen.add(r.id);
      out.push(r);
    }
    return out;
  };

  const accounts = readAll(obj['accounts'], normalizeAccount);
  const categories = readAll(obj['categories'], normalizeCategory);
  const lines = readAll(obj['lines'], normalizeLine);
  // Additive: a store written before budgets-by-month has no such key, and
  // readAll answers [] for anything that is not an array.
  //
  // A `views` key is READ BY NOTHING and that is deliberate rather than an
  // omission — named views were dropped on 2026-09-21. A file that carries
  // one loads exactly as it always did, the key is left out of what we save
  // next, and no row is reported as damaged for it: those records were
  // fine, the feature is what went.
  const budgets = readAll(obj['budgets'], normalizeBudgetAmount);
  // Additive in the same way, and later: most files on disk have none.
  const settings = readAll(obj['settings'], normalizeSetting);
  const txns = readAll(obj['txns'], (row) => {
    const t = normalizeTxn(row);
    if (t !== null && t.splits === undefined && hasSplits(row)) altered++;
    return t;
  });

  /*
   * v4: the money moved off the category and onto a line underneath it.
   *
   * Only for a store that predates lines — decided by the VERSION on the
   * file, never by `lines.length`. A v4 store with categories and no lines is
   * a perfectly ordinary empty budget, and inventing lines for it on every
   * load would resurrect a line the moment someone deleted their last one.
   */
  if (typeof version === 'number' && version < 4) {
    lines.push(...migrateLines(obj['categories'], categories, txns));
  }

  return {
    ok: true,
    store: { v: STORE_VERSION, txns, accounts, categories, lines, budgets, settings },
    dropped,
    altered,
    unknown: unknownFields(obj),
    migrated,
  };
}

/**
 * Give every record that points at one that is not there somewhere to be.
 *
 * Every transaction must have an account that exists. Three ways it might not:
 * an older store that predates accounts, a row whose account was dropped as
 * damaged just now, or a merge that delivered transactions before the account
 * record caught up. All three end the same way — rows with nowhere to be
 * drawn — so a home is made for them rather than dropping the rows, which
 * would lose real money over a bookkeeping detail.
 *
 * Separate from `readRows`, and it changes nothing it is given, because a
 * partly damaged SHARED file has to be merged before it is mended (sync.ts): a
 * line whose category did not parse THERE would come out deleted, tie with the
 * live line here, and win.
 */
export function mendRefs(store: Store): Store {
  const known = new Set(store.accounts.map((a) => a.id));
  let accounts = store.accounts;
  let home = '';
  if (store.txns.some((t) => !known.has(t.account))) {
    const fallback = accounts.find((a) => a.deleted !== true) ?? adoptAccount(store.txns);
    if (!known.has(fallback.id)) accounts = [...accounts, fallback];
    home = fallback.id;
  }

  // A category that has gone is forgotten rather than fabricated: unlike an
  // account, "no category" is a state the model already has.
  const cats = new Set(store.categories.map((c) => c.id));
  const lines = store.lines.map((l) => (cats.has(l.category) ? l : { ...l, deleted: true as const }));
  // The same for a transaction pointing at a line that is not there. `null`
  // is a state the model already has, so there is nothing to fabricate.
  // INCOME is there without a record — see its note in types.ts.
  const knownLines = new Set([INCOME, ...lines.map((l) => l.id)]);
  const gone = (category: string | null) => category !== null && !knownLines.has(category);
  const txns = store.txns.map((txn) => {
    let t = known.has(txn.account) ? txn : { ...txn, account: home };
    if (gone(t.category)) {
      const { categoryNeedsReview: _review, ...rest } = t;
      t = { ...rest, category: null };
    }
    // And for each PART of a split, the same rule one level down: the part
    // goes unfiled, its money and the other parts' filing stay where they are.
    if (t.splits?.some((p) => gone(p.category)) === true) {
      t = { ...t, splits: t.splits.map((p) => (gone(p.category) ? { ...p, category: null } : p)) };
    }
    return t;
  });
  return { ...store, txns, accounts, lines };
}

/** What a load left out: rows, splits, and fields only a newer build knows. */
export type Unread = Pick<Extract<LoadResult, { ok: true }>, 'dropped' | 'altered' | 'unknown'>;

/** Did the load bring everything along? If not, a save writes over what it left out. */
export const readWhole = (r: Unread): boolean => r.dropped + r.altered + r.unknown.length === 0;

/** What a load could not read, in words for the banner; null when it read everything. */
export function unreadNotice({ dropped, altered, unknown }: Unread, original: boolean): string | null {
  const said: string[] = [];
  if (dropped > 0) said.push(`${dropped} saved ${dropped === 1 ? 'row' : 'rows'} could not be read and ${dropped === 1 ? 'was' : 'were'} skipped.`);
  if (altered > 0) said.push(`${altered} ${altered === 1 ? 'split' : 'splits'} could not be read.`);
  if (unknown.length > 0) said.push('Some saved details are from a newer AcctMind and are not shown.');
  if (said.length === 0) return null;
  return [...said, ...(original ? ['The original is kept on this device.'] : [])].join(' ');
}

/**
 * Give every pre-v4 category one line, and re-file its transactions onto it.
 *
 * THE ID IS DERIVED FROM THE CATEGORY'S, and that is the whole of the design.
 * A random id here would mean a phone and a Mac upgrading the same ledger
 * independently — which is exactly what happens when both are opened after an
 * update — produce two different lines holding the same money, and the next
 * merge shows every budget twice with no way to tell which is which. v3's
 * `adoptAccount` learned this; deriving is the same answer.
 *
 * The budget is read from the RAW row rather than the normalized category,
 * because `normalizeCategory` deliberately stopped carrying it — this is the
 * one place that still needs the old value, and it is needed exactly once.
 */
function migrateLines(rawCategories: unknown, categories: Category[], txns: Txn[]): Line[] {
  const legacy = new Map<string, number>();
  if (Array.isArray(rawCategories)) {
    for (const row of rawCategories) {
      if (typeof row !== 'object' || row === null) continue;
      const r = row as Record<string, unknown>;
      const id = r['id'];
      const budget = r['budget'];
      if (typeof id === 'string' && typeof budget === 'number' && Number.isSafeInteger(budget)) {
        legacy.set(id, budget);
      }
    }
  }

  const made: Line[] = [];
  for (const c of categories) {
    const line: Line = {
      id: lineIdFor(c.id),
      name: c.name,
      category: c.id,
      budget: legacy.get(c.id) ?? 0,
      // No target and not snoozed: a v3 store had nowhere to say either.
      needs: 0,
      snoozed: false,
      order: 0,
      created: c.created,
      // The category's own clock, not `now`: the line IS the category's money,
      // moved. Stamping it with the upgrade time would make whichever device
      // was opened second win a merge it has no new information for.
      updated: c.updated,
      ...(c.deleted === true ? { deleted: true as const } : {}),
    };
    made.push(line);
    // Everything filed under the category is now filed under its line.
    for (const t of txns) if (t.category === c.id) t.category = line.id;
  }
  return made;
}

/** The line id a migrated category gets. Derived, never generated. */
export function lineIdFor(categoryId: string): string {
  return `line-${categoryId}`;
}

/**
 * The account a store without one gets.
 *
 * Its id is derived from the oldest transaction rather than randomly, so that
 * two devices migrating the SAME v2 ledger independently — which is exactly
 * what happens when an old phone and an old Mac both update — arrive at the
 * same id and merge into one account instead of two identical ones nobody
 * can tell apart. With no transactions at all there is nothing to derive
 * from and nothing to be inconsistent about.
 */
function adoptAccount(txns: readonly Txn[]): Account {
  const oldest = txns.reduce<Txn | null>(
    (best, t) => (best === null || t.created < best.created ? t : best), null);
  const created = oldest?.created ?? 0;
  return {
    id: `acct-${oldest?.id ?? 'first'}`,
    name: DEFAULT_ACCOUNT_NAME,
    color: PALETTE[0],
    order: 0,
    created,
    updated: created,
  };
}

/** The shared part of every record: id, clocks, tombstone. */
function normalizeRecord(r: Record<string, unknown>): Record_ | null {
  const id = r['id'];
  if (typeof id !== 'string' || id === '') return null;
  const created = r['created'];
  const createdN = typeof created === 'number' && Number.isFinite(created) ? created : 0;
  const updated = r['updated'];
  const updatedN = typeof updated === 'number' && Number.isFinite(updated) ? updated : createdN;
  return {
    id,
    created: createdN,
    updated: updatedN,
    ...(r['deleted'] === true ? { deleted: true as const } : {}),
  };
}

/** A colour we recognise, or the palette's first. Never an arbitrary string. */
function normalizeColor(v: unknown): string {
  return typeof v === 'string' && (PALETTE as readonly string[]).includes(v) ? v : PALETTE[0];
}

export function normalizeAccount(row: unknown): Account | null {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) return null;
  const r = row as Record<string, unknown>;
  const base = normalizeRecord(r);
  if (base === null) return null;
  const name = r['name'];
  if (typeof name !== 'string') return null;
  const order = r['order'];
  return {
    ...base,
    name,
    color: normalizeColor(r['color']),
    order: typeof order === 'number' && Number.isFinite(order) ? order : 0,
  };
}

export function normalizeCategory(row: unknown): Category | null {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) return null;
  const r = row as Record<string, unknown>;
  const base = normalizeRecord(r);
  if (base === null) return null;
  const name = r['name'];
  if (typeof name !== 'string') return null;
  // A pre-v4 category carries `budget`. It is still VALIDATED here — a float
  // is a file written by something that did not follow the rule, not a
  // rounding question — but it is not kept: the money lives on the lines now,
  // and `migrateLines` is what moves it there.
  const budget = r['budget'];
  if (budget !== undefined && (typeof budget !== 'number' || !Number.isSafeInteger(budget))) {
    return null;
  }
  const order = r['order'];
  return {
    ...base,
    name,
    color: normalizeColor(r['color']),
    order: typeof order === 'number' && Number.isFinite(order) ? order : 0,
  };
}

/** Coerce one unknown row into a budget line, or reject it. */

/**
 * One amount in one set.
 *
 * `set` and `line` are structural — an amount that does not say which set or
 * which line it belongs to is not an amount, it is damage — and the amount
 * itself is an integer like every other, so a float is dropped rather than
 * rounded into somebody's budget.
 */
export function normalizeBudgetAmount(row: unknown): BudgetAmount | null {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) return null;
  const r = row as Record<string, unknown>;
  const base = normalizeRecord(r);
  if (base === null) return null;
  const set = r['set'];
  if (typeof set !== 'string' || set === '') return null;
  const line = r['line'];
  if (typeof line !== 'string' || line === '') return null;
  const amount = r['amount'];
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) return null;
  return { ...base, set, line, amount };
}

/** One ledger setting, or null. The value is a string or it is damage. */
export function normalizeSetting(row: unknown): Setting | null {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) return null;
  const r = row as Record<string, unknown>;
  const base = normalizeRecord(r);
  if (base === null) return null;
  const value = r['value'];
  if (typeof value !== 'string') return null;
  return { ...base, value };
}

/** Update one ledger setting with the same clock rules as other records. */
export function putSetting(
  store: { settings?: readonly Setting[] | undefined }, id: string, value: string, now: number,
): Setting[] {
  const settings = store.settings ?? [];
  const had = settings.find((r) => r.id === id);
  if (had === undefined) return [...settings, { id, value, created: now, updated: now }];
  const row = touch({ id, value, created: had.created, updated: had.updated }, now);
  return settings.map((r) => r.id === id ? row : r);
}

export function normalizeLine(row: unknown): Line | null {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) return null;
  const r = row as Record<string, unknown>;
  const base = normalizeRecord(r);
  if (base === null) return null;
  const name = r['name'];
  if (typeof name !== 'string') return null;
  const category = r['category'];
  // A line with no category has nowhere to be drawn. Unlike a transaction's
  // category — where null is a real state — this one is structural.
  if (typeof category !== 'string' || category === '') return null;
  const budget = r['budget'];
  if (budget !== undefined && (typeof budget !== 'number' || !Number.isSafeInteger(budget))) {
    return null;
  }
  /*
   * `needs` and `snoozed` are ADDITIVE, and default rather than migrate.
   *
   * Nothing moves, so there is no v5: a line written before 2026-09-15 simply
   * has no target and is not snoozed, which is exactly what absence means.
   * Bumping STORE_VERSION would have been the heavier answer and the worse
   * one — `parseStore` REFUSES a version newer than it reads, so a device on
   * the old build would stop loading the whole ledger over two optional
   * fields rather than ignoring them.
   *
   * This function rebuilds the record from named fields, so an old build that
   * re-saves a store drops a field it does not know. Since 2026-12-28 it is
   * told so first (`unknownFields`): it keeps its original and leaves the
   * shared file alone.
   */
  const needs = r['needs'];
  const snoozed = r['snoozed'];
  const order = r['order'];
  return {
    ...base,
    name,
    category,
    budget: budget ?? 0,
    needs: typeof needs === 'number' && Number.isSafeInteger(needs) ? needs : 0,
    snoozed: snoozed === true,
    order: typeof order === 'number' && Number.isFinite(order) ? order : 0,
  };
}

/**
 * Coerce one unknown row into a transaction, or reject it.
 *
 * Strict about the things arithmetic depends on — the amount must be a safe
 * integer, the date must be a real day — and forgiving about the rest, where
 * a missing description is just an empty one.
 */
export function normalizeTxn(row: unknown): Txn | null {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) return null;
  const r = row as Record<string, unknown>;

  const id = r['id'];
  if (typeof id !== 'string' || id === '') return null;

  const name = r['name'];
  if (typeof name !== 'string') return null;

  const amount = r['amount'];
  // A float here is not a rounding question, it is a file written by
  // something that did not follow the rule. Reject it rather than trunc it.
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) return null;

  const date = r['date'];
  if (!isDay(date)) return null;

  const created = r['created'];
  const createdN = typeof created === 'number' && Number.isFinite(created) ? created : 0;

  // A v1 record has no merge clock. Seeding it from `created` is the only
  // honest choice: it is the last moment we KNOW the record was written, so
  // an edit made on any device afterwards outranks it, which is the answer
  // we want. Seeding from `now` instead would make every device's copy of
  // every old row claim to be the newest, and the first merge would be a
  // coin toss between two full ledgers.
  const updated = r['updated'];
  const updatedN = typeof updated === 'number' && Number.isFinite(updated) ? updated : createdN;

  const description = r['description'];

  const account = r['account'];
  const splits = normalizeSplits(r['splits'], amount);
  const rawCategory = r['category'];
  const category = splits === null && typeof rawCategory === 'string' && rawCategory !== '' ? rawCategory : null;

  return {
    id,
    name,
    description: typeof description === 'string' ? description : '',
    amount,
    date,
    // An older store has no account. Left as '' it fails the "does this
    // account exist" check in parseStore and is adopted there, which is the
    // one place that can see the whole store and choose a home.
    account: typeof account === 'string' ? account : '',
    // Null beside a split, whatever was stored there — see Txn.splits.
    category,
    ...(category !== null && r['categoryNeedsReview'] === true ? { categoryNeedsReview: true as const } : {}),
    // Absent in every store before custom ordering existed. Zero is not a
    // fallback here, it is the real value for "never dragged".
    order: typeof r['order'] === 'number' && Number.isFinite(r['order']) ? r['order'] : 0,
    created: createdN,
    updated: updatedN,
    // Only the literal `true` is a tombstone; anything else is a live record.
    ...(r['deleted'] === true ? { deleted: true as const } : {}),
    // And only the literal `true` is cleared — see Txn.cleared. Anything
    // else (a stray string, `false`, an old store with no key) reads as not.
    ...(r['cleared'] === true ? { cleared: true as const } : {}),
    // No key at all for a row that is not split — see Txn.splits.
    ...(splits === null ? {} : { splits }),
  };
}

/**
 * A stored split, or null for none.
 *
 * A split that is not one — parts that do not add up, a part with a float or
 * the wrong sign, fewer than two — is DROPPED, not the row: the transaction's
 * own amount is what the ledger's arithmetic rests on and it is fine, so the
 * row stays and reads as unfiled (its category beside a split was null), which
 * is a thing a person can see and fix. Dropping the row would lose real money
 * over a bookkeeping detail; the store's rule everywhere else.
 */
function normalizeSplits(raw: unknown, amount: number): SplitPart[] | null {
  if (!Array.isArray(raw)) return null;
  const parts: SplitPart[] = [];
  for (const row of raw) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) return null;
    const r = row as Record<string, unknown>;
    const category = r['category'];
    const cents = r['amount'];
    if (typeof cents !== 'number' || !Number.isSafeInteger(cents)) return null;
    parts.push({ category: typeof category === 'string' && category !== '' ? category : null, amount: cents });
  }
  return splitProblem(amount, parts) === null ? parts : null;
}

/** Does a stored row say it is split, readably or not? An empty list says nothing. */
function hasSplits(row: unknown): boolean {
  const raw = (row as Record<string, unknown>)['splits'];
  return raw !== undefined && raw !== null && !(Array.isArray(raw) && raw.length === 0);
}

/** Add one, returning a new store. Nothing here mutates what it is given. */
export function addTxn(store: Store, txn: Txn): Store {
  return { ...store, txns: [...store.txns, txn] };
}

/** Replace one in place, by id. Used by an edit; a miss changes nothing. */
export function updateTxn(store: Store, txn: Txn): Store {
  return { ...store, txns: store.txns.map((t) => (t.id === txn.id ? txn : t)) };
}

/**
 * Change one transaction as it is NOW. A control is drawn from the ledger as
 * it was, and a day picker can stay open for minutes: writing back the record
 * it was opened on would put every other field of it back too, and bring back
 * a row another device has deleted. `edit` gets the current record, or is not
 * called when the row has gone; null means nothing to change.
 */
export function editTxn(store: Store, id: string, edit: (txn: Txn) => Txn | null): Store {
  const now = store.txns.find((t) => t.id === id && !t.deleted);
  const next = now === undefined ? null : edit(now);
  return next === null ? store : updateTxn(store, next);
}

/**
 * Delete SEVERAL, from the pick bar — one tombstone each, one clock for all.
 *
 * A tombstone rather than a removal, for the reason `tombstone` gives: a row
 * dropped here is perfectly gone on this device and comes straight back on
 * the next merge, because every other device still has it and nothing said
 * it had gone.
 *
 * ONE PASS, not one `updateTxn` per id: folding the store twelve times is
 * twelve copies of the whole ledger, and the intermediate eleven are states
 * no reader should ever be able to observe — a save racing that fold would
 * write a half-finished delete.
 *
 * One `now` for the whole batch, deliberately. They were deleted by one
 * press, so they carry one clock, and a merge that orders them against
 * another device's edits orders them together.
 *
 * Ids that name nothing are skipped rather than counted: a selection can
 * outlive its rows (see `selectedTotal`, which has the same rule), and a
 * bulk delete must not resurrect a row as a fresh tombstone.
 */
export function tombstoneMany(store: Store, ids: readonly string[], now: number): Store {
  const want = new Set(ids);
  if (want.size === 0) return store;
  return {
    ...store,
    txns: store.txns.map((t) => (want.has(t.id) ? tombstone(t, now) : t)),
  };
}


/**
 * Put the ledger back the way it was, as an EDIT rather than a rewind.
 *
 * The owner, 2026-09-21: an "Undo last action" button beside the pencil. What
 * `before` is, is the store as it stood when the last `commit` was made;
 * what this returns is a store holding those records again.
 *
 * NOT `before` ITSELF, and that is the whole of this function. Restoring the
 * snapshot wholesale works perfectly on this device and is undone by the
 * next merge: the record it puts back carries the OLD `updated`, the other
 * device is holding the newer version, and `pickTxn` keeps the newer one.
 * Undo a delete on the Mac and the phone quietly deletes it again — which
 * is the shape of bug this repo has already paid for once, in `tombstone`
 * (see its note on ties). So every record that actually differs is written
 * back with a FRESH clock, and the undo travels like any other edit.
 *
 * A record that exists NOW and not in the snapshot was made by the action
 * being undone, so it is TOMBSTONED rather than dropped — dropping it works
 * on this device and comes straight back from any other, for exactly the
 * reason `tombstone` exists.
 *
 * A record that is unchanged is left alone, clock and all. Touching every
 * record in the store would make one undo look like four hundred edits to
 * every other device, and would win every merge race for rows nobody
 * touched.
 *
 * `prune` can drop an old tombstone that the snapshot still holds; such a
 * record is appended back, touched, rather than being silently lost.
 */
export function undoTo(current: Store, before: Store, now: number): Store {
  return {
    ...current,
    txns: restore(current.txns, before.txns, now),
    accounts: restore(current.accounts, before.accounts, now),
    categories: restore(current.categories, before.categories, now),
    lines: restore(current.lines, before.lines, now),
    budgets: restore(current.budgets, before.budgets, now),
    settings: restore(current.settings ?? [], before.settings ?? [], now),
  };
}

/** One collection, put back. See `undoTo` for every decision here. */
function restore<R extends Record_>(now_: readonly R[], then: readonly R[], now: number): R[] {
  const was = new Map(then.map((r) => [r.id, r]));
  const out = now_.map((r) => {
    const old = was.get(r.id);
    was.delete(r.id);
    // Made by the action being undone: a tombstone, not a removal.
    if (old === undefined) return r.deleted === true ? r : tombstone(r, now);
    return same(old, r) ? r : touch(old, now);
  });
  // Anything the snapshot had that the store no longer does — `prune` is the
  // only thing that removes a row, so this is an expired tombstone.
  for (const old of was.values()) out.push(touch(old, now));
  return out;
}

/**
 * Are these the same record, ignoring the clock?
 *
 * `updated` is excluded deliberately: it is what this comparison exists to
 * DECIDE, and including it would make every record differ from itself the
 * moment anything else in the store changed.
 */
function same<R extends Record_>(a: R, b: R): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => k !== 'updated'));
  // By VALUE, not identity: a split's parts are an array, and the same parts
  // rebuilt by a load are a different array — compared with `!==` every split
  // row would look edited and be stamped and sent to every device on an undo.
  for (const k of keys) {
    if (!sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  }
  return true;
}

/**
 * A store guaranteed to have somewhere to put a transaction.
 *
 * The invariant every screen depends on: there is ALWAYS at least one live
 * account. Without it a fresh install has no section to draw, the + has no
 * account to hand the form, and `validateDraft` refuses every transaction
 * with "Pick an account" — a dead end reached by doing nothing wrong.
 *
 * Returns the store unchanged when one already exists, so it is safe to call
 * on every load rather than only on the ones that need it.
 */
export function ensureAccount(store: Store, id: string, now: number): Store {
  if (store.accounts.some((a) => a.deleted !== true)) return store;
  return {
    ...store,
    accounts: [...store.accounts, {
      id,
      name: DEFAULT_ACCOUNT_NAME,
      color: PALETTE[0],
      order: 0,
      created: now,
      updated: now,
    }],
  };
}

/** A ledger nothing was ever put into: at most the account `ensureAccount` made, as it made it. */
export function untouched(store: Store): boolean {
  const { v: _v, accounts, ...rest } = store;
  return Object.values(rest).every((list) => !Array.isArray(list) || list.length === 0)
    && (accounts.length === 0 || (accounts.length === 1 && accounts.every((a) => a.name === DEFAULT_ACCOUNT_NAME && a.color === PALETTE[0] && a.created === a.updated && a.deleted !== true)));
}

/** Show live budget categories, hiding the old starter until it has a line. */
export function budgetCategories(store: { categories: readonly Category[]; lines: readonly Line[] }): Category[] {
  const usedCategories = new Set(store.lines.map((line) => line.category));
  return store.categories.filter((category) => {
    if (category.deleted) return false;
    const untouchedStarter = category.name === DEFAULT_CATEGORY_NAME && category.color === PALETTE[1]
      && category.created === category.updated && category.order === 0
      && /^cat-[0-9a-z]{9}-[0-9a-z]{8}$/.test(category.id);
    return !untouchedStarter || usedCategories.has(category.id);
  });
}

/** Add, replace and remove for the other two record kinds. */
export function putAccount(store: Store, account: Account): Store {
  const has = store.accounts.some((a) => a.id === account.id);
  return {
    ...store,
    accounts: has
      ? store.accounts.map((a) => (a.id === account.id ? account : a))
      : [...store.accounts, account],
  };
}

export function putLine(store: Store, line: Line): Store {
  const has = store.lines.some((l) => l.id === line.id);
  return {
    ...store,
    lines: has ? store.lines.map((l) => (l.id === line.id ? line : l)) : [...store.lines, line],
  };
}

/** `editTxn` for a budget line. */
export function editLine(store: Store, id: string, edit: (line: Line) => Line | null): Store {
  const now = store.lines.find((l) => l.id === id && !l.deleted);
  const next = now === undefined ? null : edit(now);
  return next === null ? store : putLine(store, next);
}

export function putCategory(store: Store, category: Category): Store {
  const has = store.categories.some((c) => c.id === category.id);
  return {
    ...store,
    categories: has
      ? store.categories.map((c) => (c.id === category.id ? category : c))
      : [...store.categories, category],
  };
}

/**
 * Delete a category, and everything that only existed because of it.
 *
 * Three records deep, and the depth is the whole point. A transaction does
 * not name its category — since v4 it names a LINE, and the line names the
 * category. So removing a category by itself leaves its lines pointing at
 * nothing and its transactions filed against lines that no longer exist:
 * money that is neither in a category nor visibly uncategorised, which is the
 * worst of the three states to be in.
 *
 * So: the category is tombstoned, every line in it is tombstoned, and every
 * transaction filed against one of those lines goes back to `category: null`
 * — the owner, 2026-09-15, "all transactions from a section would by default go to
 * the no category category". The money is never touched. Losing a
 * transaction because a bookkeeping label went would be the wrong trade, and
 * `categories.spec.ts` has held that door shut since v4.
 *
 * Tombstones rather than deletions, like every removal here: a row that
 * merely vanishes from this device comes straight back on the next merge.
 */
export function removeCategoryDeep(store: Store, categoryId: string, now: number): Store {
  const doomed = new Set(
    store.lines.filter((l) => l.category === categoryId).map((l) => l.id),
  );
  return {
    ...store,
    categories: store.categories.map((c) => (c.id === categoryId ? tombstone(c, now) : c)),
    lines: store.lines.map((l) => (doomed.has(l.id) ? tombstone(l, now) : l)),
    // touch(), not a bare field write: re-filing a transaction is an edit, and
    // an edit that does not move the merge clock is an edit another device
    // will overwrite with its own stale copy.
    txns: store.txns.map((t) => {
      if (t.category !== null && doomed.has(t.category)) return patchTxn(t, { category: null }, now);
      // A split's parts the same way, one by one: the part that was filed
      // here goes to no category, and the others stay filed where they were.
      if (t.splits?.some((p) => p.category !== null && doomed.has(p.category)) === true) {
        return touch({
          ...t,
          splits: t.splits.map((p) => (p.category !== null && doomed.has(p.category) ? { ...p, category: null } : p)),
        }, now);
      }
      return t;
    }),
  };
}
