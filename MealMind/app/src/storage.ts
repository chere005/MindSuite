import AsyncStorage from '@react-native-async-storage/async-storage';
import { parseSnapshot, salvageSnapshot, type Snapshot } from '@calmind/core';
import { damagedKey } from './accountmode';

/** The rename changed the first word of the app's storage prefix. */
export const formerMealStorageKey = (key: string): string => key.replace(/^meal(?=mind\.)/, 'chef');

/**
 * readMealStorage, except that a read storage REFUSED throws instead of
 * coming back null: null says "nothing there", and a refusal does not know
 * that. The migration's own write failing is not a refused read (the old
 * copy stays where it was and is returned).
 */
async function readMealStorageOrThrow(key: string): Promise<string | null> {
  const current = await AsyncStorage.getItem(key);
  if (current !== null) return current;
  const oldKey = formerMealStorageKey(key);
  const previous = await AsyncStorage.getItem(oldKey);
  if (previous !== null) {
    await AsyncStorage.setItem(key, previous)
      .then(() => AsyncStorage.removeItem(oldKey))
      .catch(() => {});
  }
  return previous;
}

/** Carry forward this installation's session and pending edits on first read. */
export async function readMealStorage(key: string): Promise<string | null> {
  try {
    return await readMealStorageOrThrow(key);
  } catch {
    return null;
  }
}

/**
 * An account's cached snapshot, migrated like readMealStorage. Bytes that
 * will not parse are a damaged cache, never a login and never the app: they
 * are moved aside whole and what can still be read of them opens, unsent
 * edits first of all. A read storage REFUSED is not that. The bytes
 * may be fine and may hold edits the server never received, so it comes back
 * `unreadable` and the caller holds every write to that key (snaphold.ts)
 * rather than save the engine it started empty over them; so do damaged bytes
 * that could not be moved.
 */
export async function readCachedSnapshot(key: string): Promise<{ snap: Snapshot | null; unreadable: boolean }> {
  let raw: string | null;
  try {
    raw = await readMealStorageOrThrow(key);
  } catch {
    return { snap: null, unreadable: true };
  }
  if (!raw || raw === 'null') return { snap: null, unreadable: false }; // 'null' is what forgetMealStorage leaves
  const parsed = parseSnapshot(raw);
  if (parsed.kind === 'ok') return { snap: parsed.snap, unreadable: false };
  const moved = await AsyncStorage.setItem(damagedKey(key, Date.now()), raw).then(() => true, () => false);
  return moved ? { snap: salvageSnapshot(raw), unreadable: false } : { snap: null, unreadable: true };
}

export async function forgetMealStorage(key: string): Promise<void> {
  const aside = (await AsyncStorage.getAllKeys().catch(() => [])).filter((k) => k.startsWith(damagedKey(key, 0).slice(0, -1)));
  for (const k of aside) await AsyncStorage.removeItem(k).catch(() => {});
  // Clear both keys so a failed migration cannot restore a signed-out session
  // or a deleted account's snapshot on the next launch.
  for (const storedKey of [formerMealStorageKey(key), key]) {
    await AsyncStorage.removeItem(storedKey)
      .catch(() => AsyncStorage.setItem(storedKey, 'null').catch(() => {}));
  }
}
