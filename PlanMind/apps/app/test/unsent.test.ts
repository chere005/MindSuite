import { describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { createEdits, type Held } from '../src/inplace/session';
import { AGAIN_MS, createKeeper, KEEP_MS, MISSES, type Holder, type Left, type Vault } from '../src/unsent/keeper';
import { createNativeVault, createWebVault, PIECE, type SmallStore } from '../src/unsent/vault';

// Unsent words outlive the app (unsent/keeper.ts, vault.ts, inplace/session.ts). Every word here is made up.
const words = 'Buy milk “naïve” 🥛\nline two \\ "quoted"';
const box = (name = 'box') => {
  const held = new Map<string, unknown>();
  const holder: Holder = { name, held: () => Object.fromEntries(held), take(key, entry) { if (held.has(key)) { return JSON.stringify(held.get(key)) === JSON.stringify(entry); } held.set(key, entry); return true; } };
  return { held, holder };
};
/** The device's storage, shared by every page of a browser, and the locks its running pages hold. */
function browser() {
  const map = new Map<string, string>();
  const storage = { get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); } } as unknown as Storage;
  const locks = new Set<string>();
  /** A page: `end` is what a crash, a quit or closing the tab does. */
  const page = (key: string) => {
    const mine: string[] = [];
    const request = async (name: string, a: unknown, b?: unknown) => {
      const fn = (b ?? a) as (lock: unknown) => Promise<unknown>;
      if (locks.has(name)) { return fn(null); }
      locks.add(name); mine.push(name);
      try { return await fn({ name }); } finally { locks.delete(name); }
    };
    return { vault: createWebVault(key, { storage, crypto: webcrypto as unknown as Crypto, locks: { request } as unknown as LockManager }), end: () => { mine.forEach(n => locks.delete(n)); } };
  };
  return { map, page };
}
const KEY = 'A'.repeat(43), OTHER = 'B'.repeat(43);

describe('a browser', () => {
  it('gives back every word after the page is gone, and nothing readable lies in its storage', async () => {
    const b = browser(), first = b.page(KEY), one = box();
    one.held.set('n', { text: words, revision: 3 });
    expect(await createKeeper([one.holder], first.vault).flush()).toBe(true);
    expect([...b.map.values()].join()).not.toMatch(/milk|quoted|box|text/);
    first.end();
    const two = box(), keeper = createKeeper([two.holder], b.page(KEY).vault);
    await keeper.restore();
    expect(two.held.get('n')).toEqual({ text: words, revision: 3 });
    expect(b.map.size).toBe(1); // now this page's own
    two.held.clear();
    await keeper.flush();
    expect(b.map.size).toBe(0);
  });
  it('leaves a running tab its words, and another account\'s and a damaged blob untouched', async () => {
    const b = browser(), open = box(), theirs = box();
    open.held.set('a', 'mine, still open'); theirs.held.set('a', 'theirs');
    await createKeeper([open.holder], b.page(KEY).vault).flush();
    const other = b.page(OTHER);
    await createKeeper([theirs.holder], other.vault).flush();
    other.end();
    b.map.set('planmind.unsent.broken', 'v1.AAAA');
    const before = new Map(b.map), next = box(), keeper = createKeeper([next.holder], b.page(KEY).vault);
    await keeper.restore(); await keeper.flush();
    expect(next.held.size).toBe(0);
    expect(b.map).toEqual(before);
  });
  it('two dead tabs with different words for one place lose neither', async () => {
    const b = browser();
    for (const text of ['older words', 'newer words']) { const p = b.page(KEY), h = box(); h.held.set('add', text); await createKeeper([h.holder], p.vault, () => text === 'older words' ? 1 : 2).flush(); p.end(); }
    const p = b.page(KEY), now = box(), keeper = createKeeper([now.holder], p.vault);
    await keeper.restore();
    expect(now.held.get('add')).toBe('newer words');
    now.held.clear(); // saved
    await keeper.flush(); p.end();
    const later = box();
    await createKeeper([later.holder], b.page(KEY).vault).restore();
    expect(later.held.get('add')).toBe('older words');
  });
});

describe('the keeper', () => {
  const memory = (lefts: string[] = []) => { const w: (string | null)[] = []; let fail = false; const dropped: number[] = [];
    const vault: Vault = { left: async () => lefts.map((text, i): Left => ({ text, drop: () => { dropped.push(i); }, free() {} })), write: async t => { if (fail) { throw new Error('full'); } w.push(t); } };
    return { vault, w, dropped, fail: (on: boolean) => { fail = on; } }; };
  it('writes within a second of a change, once, and nothing while nothing is held', async () => {
    vi.useFakeTimers();
    try {
      const m = memory(), h = box(), keeper = createKeeper([h.holder], m.vault);
      keeper.start();
      await vi.advanceTimersByTimeAsync(5 * KEEP_MS);
      expect(m.w).toEqual([]);
      h.held.set('a', 'x');
      await vi.advanceTimersByTimeAsync(5 * KEEP_MS);
      expect(m.w).toHaveLength(1);
      void keeper.stop();
      h.held.clear(); // the view is emptied after the session ended
      await vi.advanceTimersByTimeAsync(5 * KEEP_MS);
      expect(m.w).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });
  it('drops an earlier blob only once its words are written again, and tries a refused write again', async () => {
    const m = memory([JSON.stringify({ v: 1, at: 1, held: { box: { a: 'x' } } })]), h = box(), keeper = createKeeper([h.holder], m.vault);
    m.fail(true);
    await keeper.restore();
    expect(m.dropped).toEqual([]);
    m.fail(false);
    expect(await keeper.flush()).toBe(true);
    expect(m.w[0]).toContain('"a":"x"');
  });
  it('an earlier blob whose first write failed goes with the first one that works, so its words never come back a second time', async () => {
    const m = memory([JSON.stringify({ v: 1, at: 1, held: { box: { a: 'x' } } })]), h = box(), keeper = createKeeper([h.holder], m.vault);
    m.fail(true);
    await keeper.restore();
    m.fail(false);
    h.held.clear(); // saved
    await keeper.flush();
    expect(m.dropped).toEqual([0]);
  });
  it('asks a store that refuses to be read until it answers, and says so when nothing can be written', async () => {
    vi.useFakeTimers();
    try {
      let locked = 3, trouble = 0;
      const w: (string | null)[] = [], h = box();
      const vault: Vault = { left: async () => { if (locked-- > 0) { throw new Error('locked'); } return [{ text: JSON.stringify({ v: 1, at: 1, held: { box: { old: 'words' } } }), drop() {}, free() {} }]; }, write: async t => { if (locked >= 0) { throw new Error('not read yet'); } w.push(t); } };
      const keeper = createKeeper([h.holder], vault), back: string[] = [];
      await keeper.restore().catch(() => {});
      keeper.start(taken => { back.push(...taken.map(t => String(t.entry))); }, () => { trouble++; });
      h.held.set('new', 'typed');
      await vi.advanceTimersByTimeAsync(4 * AGAIN_MS);
      expect(back).toContain('words');
      expect(w.at(-1)).toContain('typed');
      expect(trouble).toBe(0);
      locked = 1000;
      const full = createKeeper([h.holder], vault);
      full.start(undefined, () => { trouble++; });
      await vi.advanceTimersByTimeAsync(3 * MISSES * KEEP_MS);
      expect(trouble).toBe(1);
      void keeper.stop(); void full.stop();
    } finally { vi.useRealTimers(); }
  });
  it('keeps what no screen of this version can take', async () => {
    const m = memory([JSON.stringify({ v: 1, at: 1, held: { voice: { a: [1, 2] } } })]), keeper = createKeeper([box().holder], m.vault);
    await keeper.restore();
    expect(JSON.parse(m.w[0]!).strays).toEqual([{ holder: 'voice', key: 'a', entry: [1, 2] }]);
    expect(m.dropped).toEqual([0]);
  });
  it('leaves a newer version\'s blob alone', async () => {
    const m = memory([JSON.stringify({ v: 2, held: {} })]);
    await createKeeper([box().holder], m.vault).restore();
    expect(m.dropped).toEqual([]);
  });
});

describe('a phone', () => {
  const secure = () => { const map = new Map<string, string>(); let left = Infinity;
    const store: SmallStore = {
      getItemAsync: async k => map.get(k) ?? null,
      setItemAsync: async (k, v) => { if (left-- <= 0) { throw new Error('ended'); } if (v.length > 2048 || !/^[\w.-]+$/.test(k)) { throw new Error('refused'); } map.set(k, v); },
      deleteItemAsync: async k => { if (left-- <= 0) { throw new Error('ended'); } map.delete(k); },
    };
    return { map, store, endAfter: (n: number) => { left = n; } }; };
  const vaultOf = (s: ReturnType<typeof secure>) => createNativeVault('alex', async () => s.store);
  it('keeps long words in small pieces and gives them back whole; nothing held leaves nothing', async () => {
    const s = secure(), v = vaultOf(s), long = JSON.stringify({ t: words.repeat(400) });
    await v.left(); await v.write(long);
    expect(s.map.size).toBeGreaterThan(long.length / PIECE);
    const again = vaultOf(s);
    expect(JSON.parse((await again.left())[0]!.text)).toEqual(JSON.parse(long));
    await again.write(null);
    expect(s.map.size).toBe(0);
  });
  it('an app ended anywhere in a write comes back with the old words or the new, never half', async () => {
    const texts = [JSON.stringify({ t: 'old '.repeat(1200) }), JSON.stringify({ t: 'new '.repeat(1500) })];
    for (let n = 0; n < 12; n++) {
      const s = secure(), v = vaultOf(s);
      await v.left(); await v.write(texts[0]!);
      s.endAfter(n);
      await v.write(texts[1]!).catch(() => {});
      expect(texts, `ended after ${n}`).toContain((await vaultOf(s).left())[0]!.text);
    }
  });
  it('writes nothing before it could read what is there', async () => {
    const s = secure(), v = vaultOf(s);
    await v.left(); await v.write('{"t":"kept"}');
    const locked = createNativeVault('alex', async () => ({ ...s.store, getItemAsync: async () => { throw new Error('locked'); } }));
    await expect(locked.left()).rejects.toThrow();
    await expect(locked.write('{"t":"other"}')).rejects.toThrow();
    expect((await vaultOf(s).left())[0]!.text).toBe('{"t":"kept"}');
  });
});

describe('edits', () => {
  type F = { text: string; date: string };
  const base: F = { text: '', date: '2026-12-28' };
  const open = (text: string, key = 'todo:new:3') => { const e = createEdits<F, { id: string }>(); e.page('2026-12-28'); const s = e.open(key, key.includes(':new') ? base : { ...base, text: 'Milk' }, { id: 'x' }); s.draft.text = text; return { e, s }; };
  it('a new item typed and not saved is held, and is open again on its own page after a restart', () => {
    const held = JSON.parse(JSON.stringify(open('Buy eggs').e.held())) as Held<F, { id: string }>[];
    const e = createEdits<F, { id: string }>();
    e.page('2026-12-29');
    expect(e.take(held[0]!)).toBe(true);
    e.page('2026-12-29');
    expect(e.current).toBeNull();
    expect(e.unsent).toBe(true);
    e.page('2026-12-28');
    expect(e.current).toMatchObject({ key: 'todo:new:3', meta: { id: 'x' }, draft: { text: 'Buy eggs' }, restored: true });
  });
  it('a new item whose add fails after its row was left is not lost; one that lands is not kept', () => {
    const { e, s } = open('Buy eggs');
    s.saving = true; e.page('2026-12-29');
    expect(e.held()).toHaveLength(1); // on its way
    s.saving = false; e.keep(s);
    expect(e.unsent).toBe(true);
    e.page('2026-12-28');
    expect(e.current?.draft.text).toBe('Buy eggs');
    const two = open('Buy tea');
    two.s.saving = true; two.e.page('2026-12-29'); two.s.saving = false; two.e.forget(two.s);
    expect(two.e.unsent).toBe(false);
  });
  it('an empty new item, an unchanged stored one and a cancelled one hold nothing', () => {
    expect(open(' ').e.held()).toEqual([]);
    expect(open('Milk', 'todo:7').e.unsent).toBe(false);
    const { e, s } = open('Buy eggs'); e.close(s.key);
    expect(e.unsent).toBe(false);
  });
  it('a stored item\'s words come back when it is opened, and never over other words', () => {
    const { e } = open('Oat milk', 'todo:7'), held = e.held()[0]!;
    expect(e.unsent).toBe(true);
    const f = createEdits<F, { id: string }>();
    expect(f.take(held)).toBe(true);
    expect(f.take({ ...held, draft: { ...held.draft, text: 'Soy milk' } })).toBe(false);
    expect(f.open('todo:7', { ...base, text: 'Milk' }, { id: 'x' })).toMatchObject({ restored: true, draft: { text: 'Oat milk' } });
  });
});
