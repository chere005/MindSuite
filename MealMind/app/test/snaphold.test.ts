import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, expect, test, vi } from 'vitest';
import { SyncEngine, type AnyRec } from '@calmind/core';

import { HELD_ERROR, openAccountCache, persistAccount, writeAccountSnapshot, type AccountHold } from '../src/snaphold';

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() },
}));

const values = new Map<string, string>();
const refused = new Set<string>();
const key = 'mealmind.snapshot.alex@prod';
const refusedKey = 'mealmind.snapRefused.alex@prod';
const former = 'chef' + 'mind.snapshot.alex@prod';

const rec = (id: string, text: string, updated: number): AnyRec =>
  ({ id, type: 'reminder', updated, payload: { text } } as unknown as AnyRec);

/** On disk: a snapshot whose `unsent` edit the server never received. */
const unsent = JSON.stringify({ cursor: 5, recs: [rec('unsent', 'buy saffron', 100)], dirty: ['unsent'] });

beforeEach(() => {
  values.clear();
  refused.clear();
  vi.mocked(AsyncStorage.getItem).mockImplementation(async (k) => {
    if (refused.has(k)) throw new Error('CursorWindow: row too big');
    return values.get(k) ?? null;
  });
  vi.mocked(AsyncStorage.setItem).mockImplementation(async (k, v) => { values.set(k, v); });
  vi.mocked(AsyncStorage.removeItem).mockImplementation(async (k) => { values.delete(k); });
});

test('a refused read is held: the empty engine never saves over the unread bytes, and the edit comes back', async () => {
  values.set(key, unsent);
  refused.add(key);
  const hold: AccountHold = { held: false };
  const warn = vi.fn();

  const engine = await openAccountCache(key, refusedKey, hold, warn);
  expect(engine.all()).toEqual([]);
  expect(hold.held).toBe(true);
  expect(values.get(refusedKey)).toBe('1');
  expect(warn).toHaveBeenCalledOnce();

  // The first sync fills the engine from the server (its cursor past the
  // disk's 5); the store's save after it must not land.
  engine.mergeSnapshot({ cursor: 9, recs: [rec('server', 'from the server', 200)], dirty: [] });
  const onMerged = vi.fn();
  await expect(persistAccount(key, refusedKey, hold, engine, JSON.stringify(engine.toSnapshot()), onMerged))
    .rejects.toThrow(HELD_ERROR);
  expect(onMerged).not.toHaveBeenCalled();
  expect(values.get(key)).toBe(unsent);

  // A second refused launch is counted, not reset.
  await openAccountCache(key, refusedKey, { held: false }, warn);
  expect(values.get(refusedKey)).toBe('2');

  // Storage reads again: the next save merges the unread bytes in, lifts the
  // hold and writes the union (not the stale json it was handed), the unsent
  // edit still owed to the server.
  refused.delete(key);
  const stale = JSON.stringify(engine.toSnapshot());
  expect(await persistAccount(key, refusedKey, hold, engine, stale, onMerged)).toEqual({ merged: true });
  expect(onMerged).toHaveBeenCalledOnce();
  expect(hold.held).toBe(false);
  expect(values.has(refusedKey)).toBe(false);
  const written = JSON.parse(values.get(key)!);
  expect(written.recs.map((r: AnyRec) => r.id).sort()).toEqual(['server', 'unsent']);
  expect(written.dirty).toContain('unsent');
  expect(written.cursor).toBe(9); // the higher cursor, not the disk's 5

  // Unheld now: a later save writes what it is handed, no retry.
  const later = JSON.stringify(engine.toSnapshot());
  expect(await persistAccount(key, refusedKey, hold, engine, later, onMerged)).toEqual({ merged: false });
  expect(onMerged).toHaveBeenCalledOnce();
  expect(values.get(key)).toBe(later);
});

test('a save queued while held stays held when sign-out swaps the refs mid-read', async () => {
  values.set(key, unsent);
  refused.add(key);
  // The store's refs; sign-out replaces both with fresh, unheld ones.
  const refs = { hold: { held: false } as AccountHold, engine: new SyncEngine() };
  refs.engine = await openAccountCache(key, refusedKey, refs.hold, vi.fn());
  refs.engine.put(rec('server', 'from the server', 200), 200);

  // The retry's read is still in flight when sign-out lands.
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  vi.mocked(AsyncStorage.getItem).mockImplementationOnce(async () => {
    await gate;
    throw new Error('CursorWindow: row too big');
  });
  const save = persistAccount(key, refusedKey, refs.hold, refs.engine, JSON.stringify(refs.engine.toSnapshot()));
  refs.hold = { held: false };
  refs.engine = new SyncEngine();
  release();
  await expect(save).rejects.toThrow(HELD_ERROR);
  expect(values.get(key)).toBe(unsent);
  expect(refs.engine.all()).toEqual([]);
});

test('bytes that will not parse are a dropped damaged cache, not a hold', async () => {
  values.set(key, '{not json');
  values.set(refusedKey, '3');
  const hold: AccountHold = { held: false };
  const engine = await openAccountCache(key, refusedKey, hold, vi.fn());
  expect(engine.all()).toEqual([]);
  expect(hold.held).toBe(false);
  expect(values.has(refusedKey)).toBe(false);
  await writeAccountSnapshot(key, JSON.stringify(engine.toSnapshot()), hold);
  expect(values.get(key)).not.toBe('{not json');
});

test('a readable snapshot opens with its edits and saves normally', async () => {
  values.set(key, unsent);
  const hold: AccountHold = { held: false };
  const engine = await openAccountCache(key, refusedKey, hold, vi.fn());
  expect(engine.toSnapshot().dirty).toEqual(['unsent']);
  expect(hold.held).toBe(false);
});

test('a refused read of the pre-rename key is held too, not taken for nothing there', async () => {
  values.set(former, unsent);
  refused.add(former);
  const hold: AccountHold = { held: false };
  await openAccountCache(key, refusedKey, hold, vi.fn());
  expect(hold.held).toBe(true);
  await expect(writeAccountSnapshot(key, '{}', hold)).rejects.toThrow(HELD_ERROR);
  expect(values.has(key)).toBe(false);
});
