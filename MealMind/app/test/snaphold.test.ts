import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, expect, test, vi } from 'vitest';
import type { AnyRec } from '@calmind/core';

import { HELD_ERROR, openAccountCache, retryHeld, writeAccountSnapshot, type AccountHold } from '../src/snaphold';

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

  // The first sync fills the engine from the server; its save must not land.
  engine.put(rec('server', 'from the server', 200), 200);
  expect(await retryHeld(key, refusedKey, hold, engine)).toBe(false);
  await expect(writeAccountSnapshot(key, JSON.stringify(engine.toSnapshot()), hold)).rejects.toThrow(HELD_ERROR);
  expect(values.get(key)).toBe(unsent);

  // A second refused launch is counted, not reset.
  await openAccountCache(key, refusedKey, { held: false }, warn);
  expect(values.get(refusedKey)).toBe('2');

  // Storage reads again: the unread bytes merge in, still owed to the server.
  refused.delete(key);
  expect(await retryHeld(key, refusedKey, hold, engine)).toBe(true);
  expect(hold.held).toBe(false);
  expect(values.has(refusedKey)).toBe(false);
  const snap = engine.toSnapshot();
  expect(snap.recs.map((r) => r.id).sort()).toEqual(['server', 'unsent']);
  expect(snap.dirty).toContain('unsent');
  expect(snap.cursor).toBe(5);
  await writeAccountSnapshot(key, JSON.stringify(snap), hold);
  expect(JSON.parse(values.get(key)!).recs.map((r: AnyRec) => r.id).sort()).toEqual(['server', 'unsent']);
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
