/**
 * What to do when a remote copy shows up — decided here, performed elsewhere.
 *
 * `planSync` is a pure function of (what this device holds, what the remote
 * says) and returns three answers: what to hold now, whether that differs
 * from what was on the disk, and what — if anything — to publish. All the
 * iCloud machinery lives in the app; none of the RULES do, so they can be
 * tested without a device, an Apple account, or a network.
 *
 * The three rules, and the failure each one prevents:
 *
 *  1. **An absent remote is not an empty ledger.** The first device to sync
 *     finds nothing up there. Treating that as "the remote says zero
 *     transactions" and merging it would be harmless today — merging cannot
 *     delete — but it is one refactor away from being catastrophic, and it
 *     reads as though the ledger was checked when it never was.
 *  2. **Publish only when the result is news.** Otherwise each device answers
 *     every notification with a write, each write wakes the others, and two
 *     devices talk for ever about a ledger nobody changed.
 *  3. **A remote we cannot read in full is left alone.** Until 2026-12-28 our
 *     ledger was published over it, to heal it, and that destroyed what a
 *     newer AcctMind, or rows this build could not read, held up there. Now
 *     nothing is published: rows that do read are taken in, the person is
 *     told, and only their confirmed press replaces it (sharedfile.ts). A
 *     file holding a field this build does not know is a newer AcctMind's
 *     whatever its version says: a new field does not raise the version, and
 *     merging would write the file back without it.
 */
import { copyVersion } from './copy';
import { mergeStores, prune, sameStore } from './merge';
import { mendRefs, readRows, serialize, untouched } from './store';
import { STORE_VERSION, type Store } from './types';

export type SyncPlan = {
  /** What this device should hold from now on. */
  store: Store;
  /** True when that differs from what was passed in — so save it. */
  save: boolean;
  /** The bytes to publish, or null: the remote is already correct, or is not ours to write over. */
  publish: string | null;
  /** Why, for the app to act on and a log or a test to read. */
  reason: 'no-remote' | 'newer-remote' | 'unreadable-remote' | 'partial-remote' | 'merged' | 'already-agreed';
  /** How many of the remote's rows could not be read in full (`partial-remote`). */
  unread: number;
};

export function planSync(local: Store, remoteRaw: string | null, now: number): SyncPlan {
  // Rule 1.
  if (remoteRaw === null) {
    // A new device with nothing in it has nothing to share. The file may only be one iCloud has not listed here yet, and an empty one would stand in its place.
    return { store: local, save: false, publish: untouched(local) ? null : serialize(local), reason: 'no-remote', unread: 0 };
  }

  // Rule 3. On a device's own disk an empty text is a new install; from
  // somewhere else it is a file caught mid-write or cut short, since no
  // AcctMind ever writes one.
  const rows = remoteRaw.trim() === '' ? null : readRows(remoteRaw);
  const unread = rows?.ok === true ? rows.dropped + rows.altered : 0;
  const unknown = rows?.ok === true && rows.unknown.length > 0;
  // Damage in an OLD format counts as unreadable whole: its upgrade files
  // transactions by the very category rows that may be what is missing. So
  // does an unknown field there: no newer AcctMind writes an old format, so
  // "update" would never clear it, and a confirmed press can.
  if (rows === null || !rows.ok || unknown || (unread > 0 && rows.migrated)) {
    // The first key too, for a newer file that is also cut short.
    const newer = (rows?.ok === false && rows.newer === true) || (copyVersion(remoteRaw) ?? 0) > STORE_VERSION
      || (unknown && !rows.migrated);
    return { store: local, save: false, publish: null, reason: newer ? 'newer-remote' : 'unreadable-remote', unread: 0 };
  }
  if (unread > 0) {
    // Merged first and mended after: see `mendRefs`.
    const store = prune(mendRefs(mergeStores(local, rows.store)), now);
    return { store, save: !sameStore(store, local), publish: null, reason: 'partial-remote', unread };
  }
  const remote = mendRefs(rows.store);

  const merged = prune(mergeStores(local, remote), now);

  // Rule 2. Compared against the REMOTE, not against the local copy: the
  // question "does the remote need updating?" is not the same question as
  // "did anything change here?", and answering the second one instead is
  // what starts the ping-pong.
  const remoteIsCurrent = sameStore(merged, remote);

  return {
    store: merged,
    save: !sameStore(merged, local),
    publish: remoteIsCurrent ? null : serialize(merged),
    reason: remoteIsCurrent ? 'already-agreed' : 'merged',
    unread: 0,
  };
}
