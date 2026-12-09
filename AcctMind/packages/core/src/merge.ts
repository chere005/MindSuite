/**
 * Merging two copies of the ledger.
 *
 * AcctMind syncs between a phone and a Mac, with no
 * server anywhere. Nothing arbitrates, so the rule has to be one that gives
 * the same answer whichever device applies it, in whatever order things
 * arrive, however many times they arrive:
 *
 *   **per-record last-write-wins on `updated`, ties settled by content.**
 *
 * That makes merging commutative, associative and idempotent — the three
 * properties that let a device apply an update it has already seen, or apply
 * two updates in the wrong order, and still land where every other device
 * lands. `spec/merge.json` pins all three as cases, because they are exactly
 * the ones a plausible-looking implementation gets wrong.
 *
 * What this deliberately does NOT do is merge two edits to the SAME
 * transaction field by field. If the phone renames a row while the Mac
 * changes its amount, one of them wins whole. Field-level merging needs a
 * per-field clock, and for a ledger someone edits by hand on one device at a
 * time, that is a large amount of machinery to prevent a rare and visible
 * loss rather than a common and silent one.
 */
import type { Record_, Store } from './types';
import { STORE_VERSION } from './types';

/**
 * The winner between two versions of one record.
 *
 * A tie between IDENTICAL copies is an echo of our own write and keeps the
 * incumbent, so hearing it back is a no-op rather than news.
 *
 * A tie between DIFFERENT copies is settled by content, the same way on every
 * device: the copy with more fields, then the larger canonical text. It
 * happens when a build that did not know a field dropped it on load without
 * moving the clock — the phone held 705 rows without `categoryNeedsReview`
 * that the Mac had (the owner, 2026-12-08: "appears to be behind again").
 * Keeping the incumbent there left each device on its own copy, each finding
 * the shared file "not current" and overwriting it in turn, for ever. More
 * fields first, because the copy that kept a field is the one that did not
 * lose it.
 */
export function pickTxn<R extends Record_>(mine: R, theirs: R): R {
  if (theirs.updated !== mine.updated) return theirs.updated > mine.updated ? theirs : mine;
  return tieWinner(mine, theirs);
}

function tieWinner<R extends Record_>(mine: R, theirs: R): R {
  if (mine === theirs) return mine;
  const a = stable(mine);
  const b = stable(theirs);
  if (a === b) return mine;
  const fields = (r: R) => Object.values(r).filter((v) => v !== undefined).length;
  const fa = fields(mine);
  const fb = fields(theirs);
  if (fa !== fb) return fb > fa ? theirs : mine;
  return b > a ? theirs : mine;
}

/**
 * Merge one collection of records by id.
 *
 * Generic over the record shape because the merge reads only `id` and
 * `updated` — accounts and categories need exactly the same treatment as
 * transactions, and writing it three times would be three chances to get the
 * tie rule subtly different on one of them.
 */
export function mergeRecords<R extends Record_>(mine: readonly R[], theirs: readonly R[]): R[] {
  const byId = new Map<string, R>();
  for (const r of mine) byId.set(r.id, r);
  for (const r of theirs) {
    const have = byId.get(r.id);
    byId.set(r.id, have === undefined ? r : pickTxn(have, r));
  }
  return [...byId.values()];
}

/**
 * Merge two stores into the one both devices will agree on.
 *
 * Order-independent: `merge(a, b)` and `merge(b, a)` are the same store,
 * ties included — see `pickTxn`.
 */
export function mergeStores(mine: Store, theirs: Store): Store {
  return {
    v: STORE_VERSION,
    txns: mergeRecords(mine.txns, theirs.txns),
    // Accounts, categories and lines merge too, and must: a transaction points
    // at an account and a line by id, so a record that reached only one device
    // would leave its rows with nowhere to be drawn on the other.
    accounts: mergeRecords(mine.accounts, theirs.accounts),
    categories: mergeRecords(mine.categories, theirs.categories),
    lines: mergeRecords(mine.lines, theirs.lines),
    // A month's amounts merge per record, which is the whole reason an
    // amount IS a record rather than a map per month — see views.ts.
    budgets: mergeRecords(mine.budgets, theirs.budgets),
    settings: mergeRecords(mine.settings ?? [], theirs.settings ?? []),
  };
}

/** What the screens show: everything that is not a tombstone. */
export function live<R extends Record_>(recs: readonly R[]): R[] {
  return recs.filter((r) => r.deleted !== true);
}

/**
 * Mark a record dead. The row stays, so the delete can travel.
 *
 * The payload is kept rather than blanked. A tombstone is bigger that way,
 * which `prune` answers, and the gain is that a delete arriving on a device
 * that never saw the record still produces a complete row — so a later
 * undelete, or a person reading the raw store, has something to look at.
 */
export function tombstone<R extends Record_>(txn: R, now: number): R {
  // Through `touch`, not `now`. A delete is an edit and needs the same clock
  // guarantee: `pickTxn` settles a tie by content, not by recency, so a delete
  // stamped with the same millisecond the record was last written ties with
  // the LIVE copy on another device, and a delete must win on its clock, not
  // on a tie-break (when the tie kept the incumbent, the row came back with
  // nothing reporting a failure). Written as `updated: now` this was a real
  // hole, found while making delete a thing a person can actually tap.
  return { ...touch(txn, now), deleted: true };
}

/** Bump the merge clock. Every edit goes through here or it will not travel. */
export function touch<R extends Record_>(txn: R, now: number): R {
  // `Math.max(now, txn.updated + 1)`, not `now`: two edits inside the same
  // millisecond would otherwise tie, and a tie is settled by content, not by
  // which came last — so the second edit could be dropped by the next merge. A clock that
  // went backwards (a device with the wrong time, or one that just corrected
  // itself) would do the same thing for longer.
  return { ...txn, updated: Math.max(now, txn.updated + 1) };
}

/**
 * How long a tombstone is kept: 90 days.
 *
 * They cannot be kept for ever — iCloud's key-value store is one megabyte for
 * the whole ledger, and a tombstone costs nearly what a live row costs. They
 * also cannot be dropped promptly: a device that has been in a drawer since
 * before the delete will re-upload the record as new, and the deletion
 * un-happens. Ninety days is the bet that no device is offline longer than a
 * season; a device that IS gets its old rows back, which is wrong but visible,
 * rather than losing rows, which is wrong and silent.
 */
export const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export function prune(store: Store, now: number, ttl: number = TOMBSTONE_TTL_MS): Store {
  const fresh = <R extends Record_>(recs: readonly R[]): R[] =>
    recs.filter((r) => r.deleted !== true || now - r.updated < ttl);
  return {
    ...store,
    txns: fresh(store.txns),
    accounts: fresh(store.accounts),
    categories: fresh(store.categories),
    lines: fresh(store.lines),
    budgets: fresh(store.budgets),
    settings: fresh(store.settings ?? []),
  };
}

/**
 * The same store, in a form two devices will serialize identically.
 *
 * Merging builds its result from a Map, so record ORDER depends on which side
 * was iterated first — two devices that agree completely would still produce
 * different JSON. That matters because "has anything actually changed?" is
 * answered by comparing serialized stores, and without this every merge would
 * look like a change and every device would re-publish on every sync, for
 * ever.
 */
export function canonical(store: Store): Store {
  const byId = <R extends Record_>(recs: readonly R[]): R[] =>
    [...recs].sort((a, b) => a.id.localeCompare(b.id));
  return {
    ...store,
    txns: byId(store.txns),
    accounts: byId(store.accounts),
    categories: byId(store.categories),
    lines: byId(store.lines),
    budgets: byId(store.budgets),
    settings: byId(store.settings ?? []),
  };
}

/**
 * A store as text, with record order AND key order settled.
 *
 * `JSON.stringify` writes keys in insertion order, so the same account built
 * by a literal and by `normalizeTxn`'s spread serialize differently while
 * being the same account. Comparing those strings answers "has anything
 * changed?" with yes, for ever: each device sees the other's copy as news,
 * publishes, and is answered. Sorting the keys is what stops that, and it is
 * the same fix CalMind's `canon()` carries, for the same reason.
 */
function stable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  const o = v as Record<string, unknown>;
  return '{' + Object.keys(o).sort()
    .filter((k) => o[k] !== undefined)
    .map((k) => JSON.stringify(k) + ':' + stable(o[k])).join(',') + '}';
}

/** Are two field values the same, by value — a split's parts as much as a name. */
export function sameValue(a: unknown, b: unknown): boolean {
  return a === b || (typeof a === 'object' && typeof b === 'object' && stable(a) === stable(b));
}

/** Do these two hold the same ledger? Order-insensitive, by construction. */
export function sameStore(a: Store, b: Store): boolean {
  return stable(canonical(a)) === stable(canonical(b));
}
