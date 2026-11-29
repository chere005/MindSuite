import AsyncStorage from '@react-native-async-storage/async-storage';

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
 * will not parse are a damaged cache: dropped, at the cost of a resync, never
 * a login and never the app. A read storage REFUSED is not that. The bytes
 * may be fine and may hold edits the server never received, so it comes back
 * `unreadable` and the caller holds every write to that key (snaphold.ts)
 * rather than save the engine it started empty over them. Copied down from
 * CalMind's readCachedSnapshot.
 */
export async function readCachedSnapshot(key: string): Promise<{ snap: unknown; unreadable: boolean }> {
  let raw: string | null;
  try {
    raw = await readMealStorageOrThrow(key);
  } catch {
    return { snap: null, unreadable: true };
  }
  try {
    return { snap: raw ? JSON.parse(raw) : null, unreadable: false };
  } catch {
    return { snap: null, unreadable: false };
  }
}

export async function forgetMealStorage(key: string): Promise<void> {
  // Clear both keys so a failed migration cannot restore a signed-out session
  // or a deleted account's snapshot on the next launch.
  for (const storedKey of [formerMealStorageKey(key), key]) {
    await AsyncStorage.removeItem(storedKey)
      .catch(() => AsyncStorage.setItem(storedKey, 'null').catch(() => {}));
  }
}
