import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { notePartHash } from '@calmind/core';

/**
 * The device's cache of immutable note parts, by content hash, per account scope.
 *
 * A hash names a FILE on native, so it is checked before any path is built from it: a manifest from the server or a
 * damaged snapshot must never become `../` (isNotePartHash). Bytes are checked against their hash on every read; a
 * file that fails (a torn write, disk damage) is deleted and reads as missing, so the next fetch or write repairs it.
 *
 * Parts are collected (collectNoteParts in noteDocuments.ts) through listNoteParts/deleteNotePart. On the web several
 * tabs share one store, so each part's write time is kept beside it and a tab only collects at once what IT wrote;
 * another tab's parts must also be older than a grace period.
 */
export function isNotePartHash(hash: unknown): hash is string {
  return typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash);
}

function checked(hash: string): string {
  if (!isNotePartHash(hash)) throw new Error('A note document names an invalid part.');
  return hash;
}

let database: Promise<IDBDatabase> | undefined;
function webDatabase(): Promise<IDBDatabase> {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('CalMindNoteDocuments', 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('parts')) db.createObjectStore('parts');
        if (!db.objectStoreNames.contains('times')) db.createObjectStore('times');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    database.catch(() => { database = undefined; });
  }
  return database;
}

/** Parts known whole on disk this process (native only: one process owns the directory), so a write can skip them. */
const known = new Set<string>();
/** Parts this process wrote: collected as soon as nothing names them (other web tabs' only after a grace period). */
const ownWrites = new Set<string>();
/** New parts written per scope since the last collection. */
const newWrites = new Map<string, number>();
const key = (scope: string, hash: string) => `${scope}\n${hash}`;

export function notePartsWrittenSince(scope: string): number {
  return newWrites.get(scope) ?? 0;
}

function forget(scope: string, hash: string) {
  known.delete(key(scope, hash));
  ownWrites.delete(key(scope, hash));
}

function nativeDirectory(scope: string): Directory {
  return new Directory(Paths.document, 'CalMind Note Documents', encodeURIComponent(scope));
}

export async function readNotePart(scope: string, hash: string): Promise<Uint8Array | null> {
  checked(hash);
  if (Platform.OS !== 'web') {
    const file = new File(nativeDirectory(scope), hash);
    if (!file.exists) return null;
    let bytes: Uint8Array | null = null;
    try { bytes = await file.bytes(); } catch { bytes = null; }
    if (bytes && notePartHash(bytes) === hash) {
      known.add(key(scope, hash));
      return bytes;
    }
    forget(scope, hash);
    try { file.delete(); } catch { /* still reads as missing; the next write replaces it */ }
    return null;
  }
  const db = await webDatabase();
  const bytes = await new Promise<Uint8Array | null>((resolve, reject) => {
    const request = db.transaction('parts').objectStore('parts').get([scope, hash]);
    request.onsuccess = () => resolve(request.result instanceof Uint8Array ? request.result : null);
    request.onerror = () => reject(request.error);
  });
  if (!bytes || notePartHash(bytes) === hash) return bytes;
  forget(scope, hash);
  await deleteWebPart(db, scope, hash).catch(() => {});
  return null;
}

function deleteWebPart(db: IDBDatabase, scope: string, hash: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['parts', 'times'], 'readwrite');
    tx.objectStore('parts').delete([scope, hash]);
    tx.objectStore('times').delete([scope, hash]);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

/** $hashed: the caller has just computed $hash from these very bytes (a save splitting its text), so it is not redone. */
export async function writeNotePart(scope: string, hash: string, bytes: Uint8Array, hashed = false): Promise<void> {
  checked(hash);
  // Known whole this process: not read back and hashed again (each save of a long note offers every part).
  if (Platform.OS !== 'web' && known.has(key(scope, hash))) return;
  if (!hashed && notePartHash(bytes) !== hash) throw new Error('A note document part does not match its hash.');
  if (Platform.OS !== 'web') {
    const directory = nativeDirectory(scope);
    directory.create({ intermediates: true, idempotent: true });
    const file = new File(directory, hash);
    // An existing file is kept only when it is whole; a damaged one is replaced.
    if (file.exists && await readNotePart(scope, hash)) return;
    const temporary = new File(directory, `${hash}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const temporaryUri = temporary.uri;
    let moveFailure: unknown = null;
    try {
      temporary.write(bytes);
      // move() is an ASYNC native function (expo-file-system AsyncFunction("move"), iOS and Android): it runs on
      // another queue. Not awaited, the cleanup below raced it: deleting the temp before the move (the part never
      // landed, yet was marked known) or after it (`path does not exist` thrown, so every save of the account snapshot
      // failed and the device said it cannot save its copy).
      if (!file.exists) {
        try { await temporary.move(file); } catch (e) { moveFailure = e; }
      }
    } finally {
      // Only the temp's own path is cleaned up, and a cleanup failure never fails the write: the part is judged below.
      const left = new File(temporaryUri);
      try { if (left.exists) left.delete(); } catch { /* a stray temp name is never a part (isNotePartHash) */ }
    }
    // Landed (here, or by another writer of the same part that won the move: written whole the same way). Anything
    // else is a failure, never a part marked known that is not on disk.
    if (!new File(directory, hash).exists) {
      throw moveFailure instanceof Error ? moveFailure : new Error('A note document part could not be written.');
    }
    wrote(scope, hash);
    return;
  }
  const db = await webDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['parts', 'times'], 'readwrite');
    tx.objectStore('parts').put(bytes, [scope, hash]);
    tx.objectStore('times').put(Date.now(), [scope, hash]);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  wrote(scope, hash);
}

function wrote(scope: string, hash: string) {
  if (!known.has(key(scope, hash)) && !ownWrites.has(key(scope, hash))) newWrites.set(scope, (newWrites.get(scope) ?? 0) + 1);
  if (Platform.OS !== 'web') known.add(key(scope, hash));
  ownWrites.add(key(scope, hash));
}

/**
 * Delete every part of $scope that $keep does not name and that may go: one this process wrote at once, another web
 * tab's only once it is older than $graceMs (that tab may be about to save a snapshot naming it). Returns how many
 * parts are left.
 */
export async function collectUnnamedParts(scope: string, keep: Set<string>, graceMs: number, now = Date.now()): Promise<number> {
  newWrites.set(scope, 0);
  let left = 0;
  if (Platform.OS !== 'web') {
    const directory = nativeDirectory(scope);
    if (!directory.exists) return 0;
    for (const entry of directory.list()) {
      if (!(entry instanceof File) || !isNotePartHash(entry.name)) continue;
      if (keep.has(entry.name)) { left++; continue; }
      forget(scope, entry.name);
      try { entry.delete(); } catch { left++; }
    }
    return left;
  }
  const db = await webDatabase();
  const times = await new Promise<Map<string, number>>((resolve, reject) => {
    const store = db.transaction('times').objectStore('times');
    const out = new Map<string, number>();
    const cursor = store.openCursor(IDBKeyRange.bound([scope], [scope, []]));
    cursor.onsuccess = () => {
      const at = cursor.result;
      if (!at) return resolve(out);
      out.set((at.key as [string, string])[1], Number(at.value));
      at.continue();
    };
    cursor.onerror = () => reject(cursor.error);
  });
  const hashes = await new Promise<string[]>((resolve, reject) => {
    const request = db.transaction('parts').objectStore('parts').getAllKeys(IDBKeyRange.bound([scope], [scope, []]));
    request.onsuccess = () => resolve((request.result as [string, string][]).map((k) => k[1]));
    request.onerror = () => reject(request.error);
  });
  for (const hash of hashes) {
    const mine = ownWrites.has(key(scope, hash));
    if (keep.has(hash) || (!mine && (times.get(hash) ?? 0) > now - graceMs)) { left++; continue; }
    forget(scope, hash);
    await deleteWebPart(db, scope, hash).catch(() => { left++; });
  }
  return left;
}

export async function deleteNoteParts(scope: string): Promise<void> {
  for (const k of [...known, ...ownWrites]) if (k.startsWith(`${scope}\n`)) { known.delete(k); ownWrites.delete(k); }
  newWrites.delete(scope);
  if (Platform.OS !== 'web') {
    const directory = nativeDirectory(scope);
    if (directory.exists) directory.delete();
    return;
  }
  const db = await webDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['parts', 'times'], 'readwrite');
    const range = IDBKeyRange.bound([scope], [scope, []]);
    tx.objectStore('parts').delete(range);
    tx.objectStore('times').delete(range);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}
