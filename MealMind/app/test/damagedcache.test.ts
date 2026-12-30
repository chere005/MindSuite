import { describe, expect, it } from 'vitest';
import type { AnyRec } from '@calmind/core';
import { damagedKey } from '../src/accountmode';
import { DAMAGED_KEPT, damagedCopies, damagedLine, dropDamaged, dropSpent, isSpent, kindCounts, makeRoom, owedIn, readCopies, setAside, unreadLine, type Kv } from '../src/damagedcache';

const KEY = 'calmind.snapshot.sam@x';

function memory(refuse: { get?: boolean; set?: boolean; keys?: number } = {}) {
  const at = new Map<string, string>();
  const kv: Kv = {
    getItem: async (k) => { if (refuse.get) throw new Error('refused'); return at.get(k) ?? null; },
    setItem: async (k, v) => { if (refuse.set || (!at.has(k) && at.size >= (refuse.keys ?? Infinity))) throw new Error('full'); at.set(k, v); },
    removeItem: async (k) => { at.delete(k); },
    getAllKeys: async () => [...at.keys()],
  };
  return { at, kv, refuse };
}

describe('setAside', () => {
  it('keeps the exact bytes, once', async () => {
    const { at, kv } = memory();
    const copy = await setAside(KEY, '{{{', kv, 100);
    expect(copy).toBe(damagedKey(KEY, 100));
    expect(at.get(copy!)).toBe('{{{');
    expect(await setAside(KEY, '{{{', kv, 200)).toBe(copy);
    expect(at.size).toBe(1);
  });

  it('is bounded only by the copies that owed nothing, and drops those only once a newer copy is on disk', async () => {
    const { at, kv, refuse } = memory();
    const spent = (i: number) => `{"cursor":${i},"dirty":[],"recs":[{{{`;
    for (let i = 0; i < DAMAGED_KEPT + 2; i++) await setAside(KEY, spent(i), kv, 100 + i);
    expect([...at.values()]).toEqual(Array.from({ length: DAMAGED_KEPT }, (_, i) => spent(i + 2)));
    refuse.set = true;
    expect(await setAside(KEY, 'one more', kv, 999)).toBeNull();
  });

  it('never drops one that may hold an edit nobody read, however many there are', async () => {
    const { at, kv } = memory();
    const all = Array.from({ length: DAMAGED_KEPT + 3 }, (_, i) => (i % 2 ? `bad ${i}` : `{"dirty":["r${i}"],"recs":[{{{`));
    for (const [i, raw] of all.entries()) await setAside(KEY, raw, kv, 100 + i);
    expect([...at.values()]).toEqual(all);
  });

  it('never writes two over each other in one millisecond, and leaves other accounts alone', async () => {
    const { at, kv } = memory();
    at.set(damagedKey('calmind.snapshot.sam@x2', 5), 'other');
    await setAside(KEY, 'a', kv, 5);
    await setAside(KEY, 'b', kv, 5);
    expect((await damagedCopies(KEY, kv)).map((k) => at.get(k))).toEqual(['a', 'b']);
    await dropDamaged(KEY, kv);
    expect([...at.values()]).toEqual(['other']);
  });

  it('says no when storage refuses, so the caller holds the key', async () => {
    expect(await setAside(KEY, 'x', memory({ set: true }).kv, 1)).toBeNull();
  });
});

const owing = (...ids: string[]) => `{"cursor":4,"dirty":${JSON.stringify(ids)},"recs":[{{{`;

describe('room for a new copy', () => {
  it('drops one that owed nothing before an older one that did', async () => {
    const { at, kv } = memory();
    const all = [owing('a'), owing(), ...Array.from({ length: DAMAGED_KEPT - 1 }, (_, i) => owing(`m${i}`))];
    for (const [i, raw] of all.entries()) await setAside(KEY, raw, kv, 100 + i);
    expect([...at.values()]).toEqual(all.filter((raw) => raw !== owing()));
  });
  it('when storage is full, gives up only those that owed nothing', async () => {
    const { at, kv, refuse } = memory();
    await setAside(KEY, owing('a'), kv, 100);
    refuse.keys = 1;
    expect(await setAside(KEY, 'new', kv, 101)).toBeNull();
    expect([...at.values()]).toEqual([owing('a')]);
    refuse.keys = 2;
    await setAside(KEY, owing(), kv, 102);
    expect(await setAside(KEY, 'new', kv, 103)).toBe(damagedKey(KEY, 103));
    expect([...at.values()]).toEqual([owing('a'), 'new']);
  });
});

describe('dropSpent', () => {
  it('drops a copy whose owed records are all safe, and never one that may hold more', async () => {
    const { at, kv } = memory();
    const keep = [owing('a', 'lost'), '{"cursor":4,"recs":[', '{"dirty":["a'];
    for (const [i, raw] of [owing('a'), ...keep.slice(0, 2)].entries()) at.set(damagedKey(KEY, i + 1), raw);
    expect(await dropSpent(KEY, kv, async () => new Set(['a']))).toEqual({ gone: [[damagedKey(KEY, 1), owing('a')]], left: 2 });
    expect([...at.values()]).toEqual(keep.slice(0, 2));
    expect(owedIn(keep[2]!), 'a list cut short is not a list').toBeNull();
    expect([owedIn(owing()), owedIn(owing('a'))]).toEqual([[], ['a']]);
  });
  it('keeps one it could not read', async () => {
    const { at, kv, refuse } = memory();
    at.set(damagedKey(KEY, 1), owing());
    refuse.get = true;
    expect(await dropSpent(KEY, kv, async () => new Set())).toEqual({ gone: [], left: 1 });
    expect(at.size).toBe(1);
  });
});

describe('isSpent', () => {
  it('only when every record the bytes owed came out of them', async () => {
    const got = async () => new Set(['a', 'b']);
    expect(await isSpent('{"dirty":["a","b"],"recs":[', got)).toBe(true);
    expect(await isSpent('{"dirty":["a","c"],"recs":[', got)).toBe(false);
    expect(await isSpent('{"dirty":[],"recs":[', async () => { throw new Error('not asked'); })).toBe(true);
    expect(await isSpent('{"recs":[', got), 'what it owed cannot be read').toBe(false);
  });
});

describe('makeRoom', () => {
  const full = () => { const m = memory(); m.at.set(damagedKey(KEY, 1), owing('a')); return m; };
  const drop = (kv: Kv) => async () => (await dropSpent(KEY, kv, async () => new Set(['a']))).gone;
  it('gives the copies up for a save that then lands', async () => {
    const { at, kv } = full();
    expect(await makeRoom(drop(kv), async () => { at.set(KEY, 'saved'); return true; }, kv)).toBe(true);
    expect([...at.values()]).toEqual(['saved']);
  });
  it('puts them back when it still fails', async () => {
    const { at, kv } = full();
    expect(await makeRoom(drop(kv), async () => false, kv)).toBe(false);
    expect([...at.values()]).toEqual([owing('a')]);
  });
});

it('the line says what came back', () => {
  expect(damagedLine(1, false), 'no copy, none claimed').not.toContain('A copy was kept');
  expect(damagedLine()).toBe('The lists saved on this device were damaged. A copy was kept.');
  expect(damagedLine(1)).toContain('1 unsent change was brought back.');
  expect(damagedLine(2)).toContain('2 unsent changes were brought back.');
});

describe('what a kept copy says', () => {
  const rec = (id: string, type = 'reminder') => ({ id, type, updated: 1, payload: { text: id } }) as unknown as AnyRec;
  const salvage = (recs: AnyRec[]) => async () => ({ cursor: 0, recs, dirty: [] });
  it('names what was unsent, counts what could not be read, and shows the same bytes once', async () => {
    const { at, kv } = memory();
    for (const [i, raw] of [owing('a', 'b', 'c'), owing('a', 'b', 'c'), owing(), '{"recs":[{{{'].entries()) at.set(damagedKey(KEY, 10 + i), raw);
    const got = await readCopies(KEY, kv, salvage([rec('a'), rec('b', 'note'), rec('sent')]));
    expect(got.map((c) => [c.at, c.keys.length, c.unsent.map((r) => r.id), c.unread])).toEqual([[13, 1, [], null], [12, 1, [], 0], [10, 2, ['a', 'b'], 1]]);
    expect(got[2]!.raw).toBe(owing('a', 'b', 'c'));
    expect((await readCopies(KEY, kv, salvage([]), true)).every((c) => c.unread === 0 && c.unsent.length === 0), 'lists this app only reads').toBe(true);
  });
  it('in plain words', () => {
    expect(kindCounts([rec('a'), rec('b'), rec('c', 'note'), rec('d', 'pref'), { ...rec('e'), deleted: true }])).toBe('2 reminders, 1 note, 1 setting');
    expect(kindCounts([])).toBeNull();
    expect(unreadLine({ unread: 0 })).toBeNull();
    expect(unreadLine({ unread: 1 })).toBe('1 unsent change could not be read. It is only in this copy.');
    expect(unreadLine({ unread: 2 })).toContain('2 unsent changes could not be read');
    expect(unreadLine({ unread: null })).toContain('could not be read');
  });
});
