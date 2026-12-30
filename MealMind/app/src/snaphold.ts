/**
 * The account snapshot a read was REFUSED for, held rather than saved over.
 * Copied down from CalMind's store (openAccountCache / holdAccountRef and the
 * retry in persistNow); here it is a module of its own so the unit suite can
 * drive it without React.
 *
 * A sign-in or launch whose snapshot read storage refused used to start an
 * empty engine, and the save after the first sync wrote that engine over the
 * unread bytes, unsent edits and all. Now:
 *  - openAccountCache: a refused read leaves the engine empty AND holds the
 *    key; refused launches are counted under `refusedKey` (one is a hiccup, a
 *    climbing count is a refusal that will not clear, such as an Android row
 *    too big for its CursorWindow) and a working read resets the count.
 *  - retryHeld: before each save the held key is read again; once it reads,
 *    its bytes are merged into the engine and the hold lifts, so that save
 *    writes the union.
 *  - writeAccountSnapshot: every write to a held key is refused, which the
 *    store reports as persistFailed.
 *  - persistAccount: the store's account save (retry, re-serialise after a
 *    merge, gated write) on the hold and engine taken when the save was
 *    QUEUED. A sign-out or sign-in swaps the store's refs while a save waits;
 *    read late, an unheld replacement hold let the save write over the unread
 *    bytes, and the retry could merge one account's bytes into the next one's.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SyncEngine, salvageSnapshot } from '@calmind/core';
import { dropSpent, makeRoom } from './damagedcache';
import { readCachedSnapshot } from './storage';

/** `damaged`: the line about damaged bytes met here. `opened`: held damaged bytes whose readable part this engine started from, so it is not merged in twice. */
export type AccountHold = { held: boolean; damaged?: string; opened?: string };

export const HELD_ERROR = 'held: unread snapshot';

export async function openAccountCache(
  key: string,
  refusedKey: string,
  hold: AccountHold,
  warn: (msg: string) => void = (msg) => console.warn(msg),
): Promise<SyncEngine> {
  const read = await readCachedSnapshot(key);
  hold.held = read.unreadable;
  hold.damaged = read.damaged;
  hold.opened = read.unreadable ? read.raw : undefined;
  if (read.unreadable) {
    const prior = Number(await AsyncStorage.getItem(refusedKey).catch(() => null)) || 0;
    const count = prior + 1;
    await AsyncStorage.setItem(refusedKey, String(count)).catch(() => {});
    warn(`mealmind: storage refused to read the account snapshot (${count} launch${count === 1 ? '' : 'es'} in a row); holding it unsaved`);
  } else {
    await AsyncStorage.removeItem(refusedKey).catch(() => {});
  }
  return SyncEngine.fromSnapshot(read.snap);
}

/** Read a held key again; true when it read and was merged into `engine`. */
export async function retryHeld(key: string, refusedKey: string, hold: AccountHold, engine: SyncEngine): Promise<boolean> {
  if (!hold.held) return false;
  const read = await readCachedSnapshot(key);
  if (read.unreadable) return false;
  if (read.snap && !(read.raw !== undefined && read.raw === hold.opened)) engine.recover(read.snap);
  hold.held = false;
  hold.damaged = read.damaged ?? hold.damaged;
  await AsyncStorage.removeItem(refusedKey).catch(() => {});
  return true;
}

export function writeAccountSnapshot(key: string, json: string, hold: AccountHold): Promise<void> {
  return hold.held ? Promise.reject(new Error(HELD_ERROR)) : AsyncStorage.setItem(key, json);
}

/** The records read out of damaged bytes that `engine` holds, as new or newer. */
export const savedFrom = (engine: SyncEngine) => async (raw: string): Promise<Set<string>> => {
  const here = new Map(engine.toSnapshot().recs.map((r) => [r.id, r.updated]));
  return new Set(salvageSnapshot(raw).recs.filter((r) => (here.get(r.id) ?? -1) >= r.updated).map((r) => r.id));
};

/** `save`, and once more without the damaged copies nothing is left in when storage refuses it. Rejects as `save` does. */
export async function saveMakingRoom(key: string, engine: SyncEngine, save: () => Promise<void>): Promise<void> {
  await save().catch(async (e: unknown) => {
    const room = await makeRoom(async () => (await dropSpent(key, AsyncStorage, savedFrom(engine))).gone, () => save().then(() => true, () => false), AsyncStorage);
    if (!room) throw e;
  });
}

/**
 * One account save: retry a held key, re-serialise `engine` when that merged,
 * then the gated write. `hold` and `engine` are the ones captured when the save
 * was queued, never re-read from the store's refs. `onMerged` runs after a
 * merge and before the write (the store refreshes and asks for a sync there).
 * Rejects with HELD_ERROR while the key stays held.
 */
export async function persistAccount(
  key: string,
  refusedKey: string,
  hold: AccountHold,
  engine: SyncEngine,
  snapshotJson: string,
  onMerged: () => void = () => {},
): Promise<{ merged: boolean }> {
  let json = snapshotJson;
  const merged = await retryHeld(key, refusedKey, hold, engine);
  if (merged) {
    json = JSON.stringify(engine.toSnapshot());
    onMerged();
  }
  if (hold.held) throw new Error(HELD_ERROR);
  await saveMakingRoom(key, engine, () => writeAccountSnapshot(key, json, hold));
  return { merged };
}
