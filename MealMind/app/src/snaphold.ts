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
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SyncEngine } from '@calmind/core';
import { readCachedSnapshot } from './storage';

export type AccountHold = { held: boolean };

export const HELD_ERROR = 'held: unread snapshot';

export async function openAccountCache(
  key: string,
  refusedKey: string,
  hold: AccountHold,
  warn: (msg: string) => void = (msg) => console.warn(msg),
): Promise<SyncEngine> {
  const read = await readCachedSnapshot(key);
  hold.held = read.unreadable;
  if (read.unreadable) {
    const prior = Number(await AsyncStorage.getItem(refusedKey).catch(() => null)) || 0;
    const count = prior + 1;
    await AsyncStorage.setItem(refusedKey, String(count)).catch(() => {});
    warn(`mealmind: storage refused to read the account snapshot (${count} launch${count === 1 ? '' : 'es'} in a row); holding it unsaved`);
  } else {
    await AsyncStorage.removeItem(refusedKey).catch(() => {});
  }
  return SyncEngine.fromSnapshot(read.snap as never);
}

/** Read a held key again; true when it read and was merged into `engine`. */
export async function retryHeld(key: string, refusedKey: string, hold: AccountHold, engine: SyncEngine): Promise<boolean> {
  if (!hold.held) return false;
  const read = await readCachedSnapshot(key);
  if (read.unreadable) return false;
  const snap = read.snap as { recs?: unknown } | null;
  if (snap && Array.isArray(snap.recs)) engine.mergeSnapshot(snap as never);
  hold.held = false;
  await AsyncStorage.removeItem(refusedKey).catch(() => {});
  return true;
}

export function writeAccountSnapshot(key: string, json: string, hold: AccountHold): Promise<void> {
  return hold.held ? Promise.reject(new Error(HELD_ERROR)) : AsyncStorage.setItem(key, json);
}
