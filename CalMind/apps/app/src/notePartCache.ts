import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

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
  if (Platform.OS !== 'web') {
    const file = new File(nativeDirectory(scope), hash);
    return file.exists ? file.bytes() : null;
  }
  const db = await webDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction('parts').objectStore('parts').get([scope, hash]);
    request.onsuccess = () => resolve(request.result instanceof Uint8Array ? request.result : null);
    request.onerror = () => reject(request.error);
  });
}

export async function writeNotePart(scope: string, hash: string, bytes: Uint8Array): Promise<void> {
  if (Platform.OS !== 'web') {
    const directory = nativeDirectory(scope);
    directory.create({ intermediates: true, idempotent: true });
    const file = new File(directory, hash);
    if (file.exists) return;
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
