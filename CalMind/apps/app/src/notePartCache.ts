import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { notePartHash } from '@calmind/core';

/**
 * The device's cache of immutable note parts, by content hash, per account scope.
 *
 * A hash names a FILE on native, so it is checked before any path is built from it: a manifest from the server or a
 * damaged snapshot must never become `../` (isNotePartHash). Bytes are checked against their hash on every read; a
 * file that fails (a torn write, disk damage) is deleted and reads as missing, so the next fetch or write repairs it.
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
      const request = indexedDB.open('CalMindNoteDocuments', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('parts');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    database.catch(() => { database = undefined; });
  }
  return database;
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
    if (bytes && notePartHash(bytes) === hash) return bytes;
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
  await deleteWebPart(db, scope, hash).catch(() => {});
  return null;
}

function deleteWebPart(db: IDBDatabase, scope: string, hash: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('parts', 'readwrite');
    tx.objectStore('parts').delete([scope, hash]);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export async function writeNotePart(scope: string, hash: string, bytes: Uint8Array): Promise<void> {
  checked(hash);
  if (notePartHash(bytes) !== hash) throw new Error('A note document part does not match its hash.');
  if (Platform.OS !== 'web') {
    const directory = nativeDirectory(scope);
    directory.create({ intermediates: true, idempotent: true });
    const file = new File(directory, hash);
    // An existing file is kept only when it is whole; a damaged one is replaced.
    if (file.exists && await readNotePart(scope, hash)) return;
    const temporary = new File(directory, `${hash}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    try {
      temporary.write(bytes);
      if (!file.exists) temporary.move(file);
    } finally {
      if (temporary.exists && temporary.uri !== file.uri) temporary.delete();
    }
    return;
  }
  const db = await webDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('parts', 'readwrite');
    tx.objectStore('parts').put(bytes, [scope, hash]);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export async function deleteNoteParts(scope: string): Promise<void> {
  if (Platform.OS !== 'web') {
    const directory = nativeDirectory(scope);
    if (directory.exists) directory.delete();
    return;
  }
  const db = await webDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('parts', 'readwrite');
    const store = tx.objectStore('parts');
    const keys = store.getAllKeys(IDBKeyRange.bound([scope], [scope, []]));
    keys.onsuccess = () => {
      for (const key of keys.result) store.delete(key);
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}
