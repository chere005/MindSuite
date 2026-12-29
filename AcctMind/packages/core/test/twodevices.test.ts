/**
 * Two devices writing the shared file at the same moment, in every order their steps can fall.
 * Each ends with both devices' edits, in its own ledger and in the file, each once.
 */
import { describe, expect, it } from 'vitest';
import { STORE_VERSION, addTxn, parseStore, serialize, sharedFile } from '../src/index';
import type { SharedCopy, SharedIO, Store, Txn } from '../src/index';

const NOW = 2_000_000_000_000;
const ACCT = { id: 'a1', name: 'Account', color: '#4c8bf0', order: 0, created: 0, updated: 0 };
const txn = (id: string): Txn => ({
  id, name: id, description: '', amount: 100, date: '2026-08-20', created: 1, updated: NOW - 1000, account: 'a1', category: null, order: 0,
});
const store = (...ids: string[]): Store =>
  ({ v: STORE_VERSION, txns: ids.map(txn), accounts: [ACCT], categories: [], lines: [], budgets: [], settings: [] });
/** Not a set: a transaction that is there twice shows twice. */
const ids = (text: string | null): string => {
  const r = parseStore(text);
  if (!r.ok || r.dropped > 0) throw new Error('the file does not read whole');
  return r.store.txns.map((t) => t.id).sort().join(' ');
};
/** What the app is asked to do has been asked by now; nothing here waits on a clock. */
const settled = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

/** What a device reads and writes. */
type Disk = { text: string | null; copies: SharedCopy[] };

/** A device whose every step at the file waits for `step()`. */
class Device {
  local = store('a');
  waiting: (() => void)[] = [];
  steps = 0;
  /** Edits made as the numbered step begins. */
  edits: Record<number, string> = {};
  file: ReturnType<typeof sharedFile>;

  /** `compares: false` is a MindSuite from before a write named what it was planned from. */
  constructor(public disk: Disk, compares = true) {
    const gate = <T>(run: () => T) => new Promise<T>((done) => { this.waiting.push(() => done(run())); });
    const io: SharedIO = {
      available: async () => true,
      read: () => gate(() => (this.disk.text === null ? { kind: 'none' } : { kind: 'text', text: this.disk.text, copies: [...this.disk.copies] })),
      write: (text, base) => gate(() => {
        if (compares && this.disk.text !== base) return 'moved';
        this.disk.text = text;
        return 'ok';
      }),
      settle: (gone) => gate(() => { this.disk.copies = this.disk.copies.filter((c) => !gone.includes(c.id)); }),
      current: () => this.local,
      merged: (s) => { this.local = s; },
      report: (p) => expect(p).toBeNull(),
      now: () => NOW,
    };
    this.file = sharedFile(io);
  }

  edit(id: string) { this.local = addTxn(this.local, txn(id)); void this.file.sync(); }
  async step(): Promise<boolean> {
    const next = this.waiting.shift();
    if (next === undefined) return false;
    const id = this.edits[++this.steps];
    if (id !== undefined) this.edit(id);
    next();
    await settled();
    return true;
  }
  async finish() { while (await this.step()) { /* to the end */ } }
  async sync() { void this.file.sync(); await settled(); await this.finish(); }
}

/** Run `play` once for every order: it asks `pick` which of two goes next. */
async function everyOrder(play: (pick: () => boolean) => Promise<void>): Promise<number> {
  let plays = 0;
  let turns: boolean[] = [];
  for (;;) {
    let at = 0;
    await play(() => { if (at === turns.length) turns.push(false); return turns[at++]!; });
    plays++;
    while (turns.at(-1) === true) turns.pop();
    if (turns.length === 0) return plays;
    turns = [...turns.slice(0, -1), true];
  }
}

/** Both edit, one of them again meanwhile, and their steps fall as `pick` says. */
async function together(a: Device, b: Device, pick: () => boolean) {
  a.edits = { 2: 'phone2' };
  a.edit('phone');
  b.edit('mac');
  await settled();
  while (a.waiting.length > 0 || b.waiting.length > 0) {
    const first = b.waiting.length === 0 || (a.waiting.length > 0 && pick());
    await (first ? a : b).step();
  }
}
const ALL = 'a mac phone phone2';

describe('one file, two writers', () => {
  it('holds both, whatever the order', async () => {
    const lost: string[] = [];
    const plays = await everyOrder(async (pick) => {
      const disk: Disk = { text: serialize(store('a')), copies: [] };
      const [a, b] = [new Device(disk), new Device(disk)];
      await together(a, b, pick);
      if (ids(disk.text) !== ALL) lost.push(ids(disk.text));
      await a.sync();
      await b.sync();
      expect([ids(disk.text), ids(serialize(a.local)), ids(serialize(b.local))]).toEqual([ALL, ALL, ALL]);
    });
    expect(plays).toBeGreaterThan(100);
    expect(lost).toEqual([]);
  });

  it('the first two ledgers ever, where there was no file', async () => {
    await everyOrder(async (pick) => {
      const disk: Disk = { text: null, copies: [] };
      await together(new Device(disk), new Device(disk), pick);
      expect(ids(disk.text)).toBe(ALL);
    });
  });

  it('beside an older MindSuite, which does not compare: what it wrote over is back once both have synced', async () => {
    let over = 0;
    await everyOrder(async (pick) => {
      const disk: Disk = { text: serialize(store('a')), copies: [] };
      const [a, b] = [new Device(disk), new Device(disk, false)];
      await together(a, b, pick);
      if (ids(disk.text) !== ALL) over++;
      for (const d of [a, b, a]) await d.sync();
      expect([ids(disk.text), ids(serialize(a.local)), ids(serialize(b.local))]).toEqual([ALL, ALL, ALL]);
    });
    expect(over).toBeGreaterThan(0);
  });
});

/** iCloud: each device has its own file, and the one that arrives second is set aside as a copy on both. */
class Cloud {
  private rev = 0;
  private text = serialize(store('a'));
  private had = new Map<Device, { rev: number; text: string | null }>();
  private made = 0;
  constructor(private devices: Device[]) { for (const d of devices) this.had.set(d, { rev: 0, text: d.disk.text }); }

  carry(d: Device) {
    const had = this.had.get(d)!;
    if (d.disk.text !== had.text) {
      if (had.rev === this.rev) { this.text = d.disk.text!; this.rev++; } else {
        const copy = { id: `copy${++this.made}`, text: d.disk.text! };
        for (const each of this.devices) each.disk.copies.push(copy);
      }
    }
    d.disk.text = this.text;
    this.had.set(d, { rev: this.rev, text: this.text });
  }
}

describe('two devices that cannot see each other', () => {
  /** Each runs to its end; iCloud carries each one's file after the numbered step of it. */
  const apart = async (after: [number, number], firstUp: 0 | 1): Promise<[Device, Device, Cloud]> => {
    const pair: [Device, Device] = [new Device({ text: serialize(store('a')), copies: [] }), new Device({ text: serialize(store('a')), copies: [] })];
    const cloud = new Cloud(pair);
    pair[0].edits = { 2: 'phone2' };
    pair[0].edit('phone');
    pair[1].edit('mac');
    await settled();
    for (const i of firstUp === 0 ? [0, 1] as const : [1, 0] as const) {
      const d = pair[i];
      while (d.steps < after[i] && await d.step()) { /* up to there */ }
      cloud.carry(d);
      await d.finish();
    }
    return [...pair, cloud];
  };
  const STEPS = 9;
  const cases: [[number, number], 0 | 1][] = [];
  for (let i = 0; i <= STEPS; i++) for (let j = 0; j <= STEPS; j++) cases.push([[i, j], 0], [[i, j], 1]);

  it('agree once both are back, wherever iCloud cut in', async () => {
    let copied = 0;
    for (const [after, firstUp] of cases) {
      const [a, b, cloud] = await apart(after, firstUp);
      copied += a.disk.copies.length + b.disk.copies.length > 0 ? 1 : 0;
      for (let round = 0; round < 4; round++) for (const d of [a, b]) { cloud.carry(d); await d.sync(); cloud.carry(d); }
      expect([a, b].flatMap((d) => [ids(d.disk.text), ids(serialize(d.local))]), `${after} ${firstUp}`).toEqual([ALL, ALL, ALL, ALL]);
      expect(a.disk.copies.length + b.disk.copies.length, `${after} ${firstUp}`).toBe(0);
    }
    expect(copied).toBeGreaterThan(0);
  });

  it('and when the one whose file was set aside never comes back, its edits do', async () => {
    let checked = 0;
    for (const [after, firstUp] of cases) {
      const pair = await apart(after, firstUp);
      const [a, b, cloud] = pair;
      const [gone, stays] = firstUp === 0 ? [b, a] : [a, b];
      cloud.carry(gone); // its last file has reached iCloud, as the current one or as a copy
      const wrote = ids(gone.disk.copies.at(-1)?.text ?? gone.disk.text).split(' ');
      for (let round = 0; round < 3; round++) { cloud.carry(stays); await stays.sync(); }
      expect(ids(serialize(stays.local)).split(' '), `${after} ${firstUp}`).toEqual(expect.arrayContaining(wrote));
      checked += wrote.length > 1 ? 1 : 0;
    }
    expect(checked).toBeGreaterThan(0);
  });
});
