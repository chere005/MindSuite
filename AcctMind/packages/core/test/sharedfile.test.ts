/** The one path to the shared file, against a fake file that can be slow, damaged, newer or unreadable. */
import { describe, expect, it } from 'vitest';
import { STORE_VERSION, parseStore, serialize, sharedFile, sharedNotice, tombstone, addTxn } from '../src/index';
import type { SharedCopy, SharedProblem, SharedRead, Store, Txn } from '../src/index';

const NOW = 2_000_000_000_000;
const ACCT = { id: 'a1', name: 'Account', color: '#4c8bf0', order: 0, created: 0, updated: 0 };
const txn = (id: string, updated = NOW - 1000): Txn => ({
  id, name: id, description: '', amount: 100, date: '2026-08-20', created: 1, updated, account: 'a1', category: null, order: 0,
});
const store = (...ids: string[]): Store =>
  ({ v: STORE_VERSION, txns: ids.map((id) => txn(id)), accounts: [ACCT], categories: [], lines: [], budgets: [], settings: [] });
const ids = (text: string | null): string[] => {
  const r = parseStore(text);
  if (!r.ok) throw new Error(r.error);
  return r.store.txns.map((t) => t.id).sort();
};

/** A device: its ledger, and how it reaches `disk`. */
function device(disk: { text: string | null; copies?: SharedCopy[] }, local: Store | null) {
  const d = {
    local, fails: false, full: false, on: true, writes: [] as { text: string; replace: boolean }[],
    reads: 0, problem: null as SharedProblem | null, during: null as (() => void) | null, duringWrite: null as (() => void) | null,
    edit(id: string) { d.local = addTxn(d.local!, txn(id)); return file.sync(); },
  };
  const tick = () => new Promise<void>((r) => { setTimeout(r, 1); });
  const file = sharedFile({
    available: async () => d.on,
    read: async (): Promise<SharedRead> => {
      d.reads++;
      const text = disk.text;
      await tick();
      const during = d.during;
      d.during = null;
      during?.();
      if (d.fails) return { kind: 'failed' };
      return text === null ? { kind: 'none' } : { kind: 'text', text, copies: disk.copies ?? [] };
    },
    write: async (text, base, replace) => {
      await tick();
      if (d.full) return 'failed';
      const during = d.duringWrite;
      d.duringWrite = null;
      during?.();
      if (disk.text !== base) return 'moved';
      disk.text = text;
      d.writes.push({ text, replace });
      return 'ok';
    },
    settle: async (ids) => { disk.copies = (disk.copies ?? []).filter((c) => !ids.includes(c.id)); },
    current: () => d.local,
    merged: (s) => { d.local = s; },
    report: (p) => { d.problem = p; },
    now: () => NOW,
  });
  return Object.assign(d, { file });
}

describe('an edit goes through the file, never over it', () => {
  it('keeps what another device wrote since the last read', async () => {
    const disk = { text: serialize(store('a')) as string | null };
    const mac = device(disk, store('a'));
    await mac.file.sync();
    disk.text = serialize(store('a', 'phone'));
    await mac.edit('mac');
    expect(ids(disk.text)).toEqual(['a', 'mac', 'phone']);
    expect(ids(serialize(mac.local!))).toEqual(['a', 'mac', 'phone']);
  });

  it('two quick edits, and one made while the file is being read, all land', async () => {
    const disk = { text: serialize(store('a')) as string | null };
    const mac = device(disk, store('a'));
    mac.during = () => { void mac.edit('during'); };
    void mac.edit('one');
    await mac.edit('two');
    expect(ids(disk.text)).toEqual(['a', 'during', 'one', 'two']);
    expect(ids(serialize(mac.local!))).toEqual(['a', 'during', 'one', 'two']);
  });

  it('an edit during a merge is not lost to the merge', async () => {
    const disk = { text: serialize(store('theirs')) as string | null };
    const mac = device(disk, store('a'));
    mac.during = () => { mac.local = addTxn(mac.local!, txn('during')); };
    await mac.file.sync();
    expect(ids(serialize(mac.local!))).toEqual(['a', 'during', 'theirs']);
    expect(ids(disk.text)).toEqual(['a', 'during', 'theirs']);
  });

  it('leaves a file alone that holds a field this device does not know, whatever is edited here', async () => {
    const newer = JSON.stringify({ ...store('a', 'theirs'), tags: [{ id: 'x' }] });
    const disk = { text: newer as string | null };
    const mac = device(disk, store('a'));
    await mac.file.sync();
    await mac.edit('mac');
    await mac.file.replace();
    expect(mac.problem).toEqual({ kind: 'newer' });
    expect(disk.text).toBe(newer);
    expect(ids(serialize(mac.local!))).toEqual(['a', 'mac']);
  });

  it('a delete reaches the file through the unchanged-file shortcut', async () => {
    const disk = { text: null as string | null };
    const mac = device(disk, store('a', 'b'));
    await mac.file.sync();
    mac.local = { ...mac.local!, txns: mac.local!.txns.map((t) => (t.id === 'b' ? tombstone(t, NOW) : t)) };
    await mac.file.sync();
    const r = parseStore(disk.text);
    expect(r.ok && r.store.txns.find((t) => t.id === 'b')?.deleted).toBe(true);
  });

  it('two devices settle, and then neither writes again', async () => {
    const disk = { text: null as string | null };
    const a = device(disk, store('p'));
    const b = device(disk, store('m'));
    for (let i = 0; i < 3; i++) { await a.file.sync(); await b.file.sync(); }
    const [wa, wb] = [a.writes.length, b.writes.length];
    for (let i = 0; i < 3; i++) { await a.file.sync(); await b.file.sync(); }
    expect([a.writes.length, b.writes.length]).toEqual([wa, wb]);
    expect(ids(disk.text)).toEqual(['m', 'p']);
    expect(ids(serialize(a.local!))).toEqual(['m', 'p']);
  });
});

describe('the file moves while this device writes', () => {
  it('is merged again, never written over', async () => {
    const disk = { text: serialize(store('a')) as string | null };
    const mac = device(disk, store('a'));
    mac.duringWrite = () => { disk.text = serialize(store('a', 'phone')); };
    await mac.edit('mac');
    expect(ids(disk.text)).toEqual(['a', 'mac', 'phone']);
    expect(ids(serialize(mac.local!))).toEqual(['a', 'mac', 'phone']);
    expect(mac.problem).toBeNull();
  });

  it('to a newer one: left alone, and said', async () => {
    const newer = JSON.stringify({ v: STORE_VERSION + 1, txns: [] });
    const disk = { text: serialize(store('a')) as string | null };
    const mac = device(disk, store('a'));
    mac.duringWrite = () => { disk.text = newer; };
    await mac.edit('mac');
    expect(disk.text).toBe(newer);
    expect(mac.problem).toEqual({ kind: 'newer' });
  });

  it('is read back: one replaced straight after the write is merged too', async () => {
    const disk = { text: serialize(store('a')) as string | null };
    const mac = device(disk, store('a'));
    const theirs = serialize(store('a', 'phone'));
    let put = false;
    const push = mac.writes.push.bind(mac.writes);
    mac.writes.push = (w) => { if (!put) { put = true; disk.text = theirs; } return push(w); };
    await mac.edit('mac');
    expect(ids(disk.text)).toEqual(['a', 'mac', 'phone']);
  });

  it('every time: it gives up and says so, and the next sync tries again', async () => {
    const disk = { text: null as string | null };
    const mac = device(disk, store('mine'));
    let n = 0;
    const move = () => { disk.text = serialize(store('a', `x${++n}`)); if (n < 100) mac.duringWrite = move; };
    mac.duringWrite = move;
    await mac.file.sync();
    expect(mac.problem).toEqual({ kind: 'unwritten' });
    expect(n).toBeLessThan(20);
    mac.duringWrite = null;
    await mac.file.sync();
    expect(mac.problem).toBeNull();
    expect(ids(disk.text)).toEqual(ids(serialize(mac.local!)));
    expect(ids(disk.text)).toHaveLength(n + 2);
  });
});

describe("iCloud's second copy of the file", () => {
  const copy = (text: string): SharedCopy => ({ id: `c${text.length}`, text });

  it('is merged into the file and then let go, and twice the same makes nothing twice', async () => {
    const disk = { text: serialize(store('a', 'mac')) as string | null, copies: [copy(serialize(store('a', 'phone'))), copy(serialize(store('a', 'mac', 'ipad')))] };
    const mac = device(disk, store('a', 'mac'));
    await mac.file.sync();
    expect(ids(disk.text)).toEqual(['a', 'ipad', 'mac', 'phone']);
    expect(ids(serialize(mac.local!))).toEqual(['a', 'ipad', 'mac', 'phone']);
    expect(disk.copies).toEqual([]);
    expect(mac.writes).toHaveLength(1);
  });

  it('that holds nothing the file does not: let go without a write', async () => {
    const disk = { text: serialize(store('a', 'b')) as string | null, copies: [copy(serialize(store('a')))] };
    const mac = device(disk, store('a', 'b'));
    await mac.file.sync();
    expect([mac.writes.length, disk.copies.length]).toEqual([0, 0]);
  });

  it('is kept while the file could not be written', async () => {
    const disk = { text: serialize(store('a')) as string | null, copies: [copy(serialize(store('phone')))] };
    const mac = device(disk, store('a'));
    mac.full = true;
    await mac.file.sync();
    expect(disk.copies).toHaveLength(1);
    expect(ids(serialize(mac.local!))).toEqual(['a', 'phone']);
  });

  it('from a newer AcctMind: copy and file are both left alone', async () => {
    const newer = JSON.stringify({ ...store('phone'), tags: [] });
    const text = serialize(store('a'));
    const disk = { text: text as string | null, copies: [copy(newer)] };
    const mac = device(disk, store('a'));
    await mac.edit('b');
    await mac.file.replace();
    expect([disk.text, disk.copies]).toEqual([text, [copy(newer)]]);
    expect(mac.problem).toEqual({ kind: 'newer' });
  });

  it('that is damaged: kept until a person says so', async () => {
    const disk = { text: serialize(store('a')) as string | null, copies: [copy('{"v":4,"txns":[')] };
    const mac = device(disk, store('a'));
    await mac.edit('b');
    expect(mac.problem).toEqual({ kind: 'damaged' });
    expect(disk.copies).toHaveLength(1);
    await mac.file.replace();
    expect(ids(disk.text)).toEqual(['a', 'b']);
    expect(disk.copies).toEqual([]);
    expect(mac.problem).toBeNull();
  });
});

describe('what cannot be read in full is not written over', () => {
  const newer = JSON.stringify({ v: STORE_VERSION + 1, txns: [], more: 'rows' });
  const damaged = serialize(store('theirs')).slice(0, -30);
  const partial = JSON.stringify({ ...store('theirs'), txns: [txn('theirs'), { id: 'odd' }] });

  for (const [kind, text] of [['newer', newer], ['damaged', damaged], ['damaged', ''], ['partial', partial]] as const) {
    it(`${kind}: ${JSON.stringify(text.slice(0, 12))} survives syncs and edits, and the person is told`, async () => {
      const disk = { text: text as string | null };
      const mac = device(disk, store('a'));
      await mac.file.sync();
      await mac.edit('b');
      expect(disk.text).toBe(text);
      expect(mac.writes).toEqual([]);
      expect(mac.problem?.kind).toBe(kind);
      expect(ids(serialize(mac.local!))).toEqual(kind === 'partial' ? ['a', 'b', 'theirs'] : ['a', 'b']);
    });
  }

  it('a failed read is not an absent file, and the next good one catches up', async () => {
    const disk = { text: serialize(store('theirs')) as string | null };
    const mac = device(disk, store('a'));
    mac.fails = true;
    await mac.edit('b');
    await mac.file.replace();
    expect(mac.writes).toEqual([]);
    expect(mac.problem).toEqual({ kind: 'unread' });
    mac.fails = false;
    await mac.file.sync();
    expect(ids(disk.text)).toEqual(['a', 'b', 'theirs']);
    expect(mac.problem).toBeNull();
  });

  it('a failed write is said, and tried again', async () => {
    const disk = { text: null as string | null };
    const mac = device(disk, store('a'));
    mac.full = true;
    await mac.file.sync();
    expect(mac.problem).toEqual({ kind: 'unwritten' });
    mac.full = false;
    await mac.file.sync();
    expect(mac.problem).toBeNull();
    expect(ids(disk.text)).toEqual(['a']);
  });

  it('nothing happens while the ledger here is unreadable, or iCloud is off', async () => {
    const disk = { text: serialize(store('theirs')) as string | null };
    const blocked = device(disk, null);
    await blocked.file.sync();
    const off = device(disk, store('a'));
    off.on = false;
    await off.file.sync();
    expect([blocked.reads, off.reads, blocked.writes.length, off.writes.length]).toEqual([0, 0, 0, 0]);
  });
});

describe('replacing it', () => {
  const partial = JSON.stringify({ ...store('theirs'), txns: [txn('theirs'), { id: 'odd' }] });

  it('writes this ledger, with the rows that did read, once a person says so', async () => {
    const disk = { text: partial as string | null };
    const mac = device(disk, store('a'));
    await mac.file.sync();
    await mac.file.replace();
    expect(mac.writes.map((w) => w.replace)).toEqual([true]);
    expect(ids(disk.text)).toEqual(['a', 'theirs']);
    expect(mac.problem).toBeNull();
    await mac.edit('b');
    expect(mac.writes.map((w) => w.replace)).toEqual([true, false]);
  });

  it('only the file the person was told about, and never a newer one', async () => {
    const disk = { text: 'damaged' as string | null };
    const mac = device(disk, store('a'));
    await mac.file.sync();
    disk.text = partial;
    await mac.file.replace();
    expect(disk.text).toBe(partial);
    expect(mac.problem).toEqual({ kind: 'partial', unread: 1 });
    const newer = JSON.stringify({ v: STORE_VERSION + 1, txns: [] });
    disk.text = newer;
    await mac.file.sync();
    await mac.file.replace();
    expect(disk.text).toBe(newer);
    expect(mac.problem).toEqual({ kind: 'newer' });
  });

  it('is offered for damage only, and says what it loses', () => {
    expect(sharedNotice({ kind: 'newer' }).action).toBeNull();
    expect(sharedNotice({ kind: 'newer' }).text).toContain('Update AcctMind');
    expect(sharedNotice({ kind: 'unread' }).action).toBe('retry');
    expect(sharedNotice({ kind: 'unwritten' }).action).toBe('retry');
    expect(sharedNotice({ kind: 'damaged' })).toMatchObject({ action: 'replace', confirm: expect.stringContaining('lost') });
    expect(sharedNotice({ kind: 'partial', unread: 2 }).confirm).toContain('The 2 rows that could not be read are lost');
  });
});
