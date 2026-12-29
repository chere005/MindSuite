import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, expect, test, vi } from 'vitest';
import { SyncEngine, parseSnapshot, type AnyRec, type Rec } from '@calmind/core';

import { forgetMealStorage } from '../src/storage';
import { HELD_ERROR, openAccountCache, persistAccount, writeAccountSnapshot, type AccountHold } from '../src/snaphold';

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn(), getAllKeys: vi.fn() },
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
  vi.mocked(AsyncStorage.getAllKeys).mockImplementation(async () => [...values.keys()]);
});

const aside = () => [...values.keys()].filter((k) => k.startsWith(`${key}.damaged.`));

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

test('a cache cut short opens with every record still whole, the unsent one still owed, and its bytes are kept', async () => {
  const before = new SyncEngine();
  before.mergeSnapshot({ cursor: 5, recs: [rec('synced', 'a "quoted" {brace} \\', 50), rec('unsent', 'buy safron', 60)], dirty: [] });
  before.put(rec('unsent', 'buy saffron', 0), 100);
  before.mergeSnapshot({ cursor: 5, recs: [rec('last', 'cut off here', 70)], dirty: [] });
  const raw = JSON.stringify(before.toSnapshot());
  const cut = raw.slice(0, raw.indexOf('cut off'));
  expect(parseSnapshot(cut).kind).toBe('damaged');
  values.set(key, cut);

  const hold: AccountHold = { held: false };
  const engine = await openAccountCache(key, refusedKey, hold, vi.fn());
  expect(hold.held).toBe(false);
  expect(aside().map((k) => values.get(k))).toEqual([cut]);
  expect(engine.all().map((r) => [r.id, (r as Rec<'reminder'>).payload.text])).toEqual([['synced', 'a "quoted" {brace} \\'], ['unsent', 'buy saffron']]);
  expect(engine.toSnapshot().dirty).toEqual(['unsent']);
  // The next pull is a whole one, so the record that was cut off comes back.
  expect(engine.toSnapshot().cursor).toBe(0);
  expect((engine.toSnapshot().base![0] as Rec<'reminder'>).payload.text).toBe('buy safron');
});

test('one bad row does not cost the others, and with no list of what was unsent all are offered', async () => {
  values.set(key, JSON.stringify({ cursor: 5, recs: [rec('a', 'x', 1), { id: 7 }, null, rec('b', 'y', 2)] }));
  const engine = await openAccountCache(key, refusedKey, { held: false }, vi.fn());
  expect(engine.toSnapshot().dirty).toEqual(['a', 'b']);
  expect(aside()).toHaveLength(1);
});

test('damaged bytes that cannot be moved aside are held, and recovered once they can be', async () => {
  const cut = unsent.slice(0, unsent.lastIndexOf('],"dirty"'));
  values.set(key, cut);
  vi.mocked(AsyncStorage.setItem).mockImplementation(async (k, v) => {
    if (k.includes('.damaged.')) throw new Error('quota');
    values.set(k, v);
  });
  const hold: AccountHold = { held: false };
  const engine = await openAccountCache(key, refusedKey, hold, vi.fn());
  expect(hold.held).toBe(true);
  await expect(persistAccount(key, refusedKey, hold, engine, '{}')).rejects.toThrow(HELD_ERROR);
  expect(values.get(key)).toBe(cut);
  vi.mocked(AsyncStorage.setItem).mockImplementation(async (k, v) => { values.set(k, v); });
  expect(await persistAccount(key, refusedKey, hold, engine, '{}')).toEqual({ merged: true });
  expect(engine.get('unsent')).toBeDefined();
});

test('forgetting the account forgets what was moved aside', async () => {
  values.set(key, '{not json');
  await openAccountCache(key, refusedKey, { held: false }, vi.fn());
  expect(aside()).toHaveLength(1);
  await forgetMealStorage(key);
  expect(aside()).toEqual([]);
});

test('bytes past any reading are moved aside, not a hold', async () => {
  values.set(key, '{not json');
  values.set(refusedKey, '3');
  const hold: AccountHold = { held: false };
  const engine = await openAccountCache(key, refusedKey, hold, vi.fn());
  expect(engine.all()).toEqual([]);
  expect(hold.held).toBe(false);
  expect(values.has(refusedKey)).toBe(false);
  await writeAccountSnapshot(key, JSON.stringify(engine.toSnapshot()), hold);
  expect(values.get(key)).not.toBe('{not json');
  expect(aside().map((k) => values.get(k))).toEqual(['{not json']);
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
