/** Two devices on one wifi, some of them of another version: what is taken, what is sent, and what the person is told. */
import { describe, expect, it } from 'vitest';
import { PEER_ASK, PEER_MAX_BYTES, PEER_REFUSED, PEER_TOO_LARGE, STORE_VERSION, addTxn, parseStore, peerLink, peerNotice, planSync, serialize } from '../src/index';
import type { Store, Txn } from '../src/index';

const NOW = 2_000_000_000_000;
const ACCT = { id: 'a1', name: 'Account', color: '#4c8bf0', order: 0, created: 0, updated: 0 };
const txn = (id: string): Txn => ({
  id, name: id, description: '', amount: 100, date: '2026-08-20', created: 1, updated: NOW - 1000, account: 'a1', category: null, order: 0,
});
const store = (...ids: string[]): Store =>
  ({ v: STORE_VERSION, txns: ids.map(txn), accounts: [ACCT], categories: [], lines: [], budgets: [], settings: [] });
const ids = (s: Store): string => s.txns.map((t) => t.id).sort().join(' ');

/** This build with `local`, connected to nobody yet. */
function device(local: Store | null) {
  const d = { local, out: [] as [string, string][], told: [] as (string | null)[], fits: true };
  const link = peerLink({
    current: () => d.local,
    merged: (s) => { d.local = s; },
    send: (peer, frame) => { if (d.fits) d.out.push([peer, frame]); return d.fits; },
    report: (p) => { d.told.push(p.join('+') || null); },
    now: () => NOW,
  });
  const taken = () => d.out.splice(0).map(([, frame]) => frame);
  return Object.assign(d, { link, taken, edit(id: string) { d.local = addTxn(d.local!, txn(id)); link.publish(); } });
}
type Dev = ReturnType<typeof device>;

/** Carry frames between two until neither has any; how many went. */
function talk(a: Dev, b: Dev): number {
  let n = 0;
  while (a.out.length + b.out.length > 0) {
    for (const f of a.taken()) { n++; b.link.frame('a', f); }
    for (const f of b.taken()) { n++; a.link.frame('b', f); }
    if (n > 50) throw new Error('they never stop talking');
  }
  return n;
}
const meet = (a: Dev, b: Dev) => { a.link.ready('b'); b.link.ready('a'); return talk(a, b); };

/** What a later AcctMind sends: a new format, or this one with a field this build does not know. */
const NEWER = {
  'a newer format': JSON.stringify({ v: STORE_VERSION + 1, txns: [], ledger: {} }),
  'a field this build does not know': JSON.stringify({ ...store('theirs'), txns: [{ ...txn('theirs'), payee: 'A shop' }] }),
};

describe('two devices of this version', () => {
  it('end with both ledgers, say nothing, and stop talking', () => {
    const [a, b] = [device(store('p')), device(store('m'))];
    expect(meet(a, b)).toBeLessThan(6);
    expect([ids(a.local!), ids(b.local!)]).toEqual(['m p', 'm p']);
    a.edit('more');
    expect(talk(a, b)).toBe(1);
    expect(ids(b.local!)).toBe('m more p');
    expect([a.told, b.told]).toEqual([[], []]);
  });

  it('a ledger that came while this one was being opened is taken in then', () => {
    const [a, b] = [device(null), device(store('m'))];
    meet(a, b);
    a.local = store('p');
    a.link.publish();
    talk(a, b);
    expect([ids(a.local), ids(b.local!)]).toEqual(['m p', 'm p']);
  });

  it('a frame that did not go is not taken for sent', () => {
    const a = device(store('p'));
    a.fits = false;
    a.link.ready('b');
    a.fits = true;
    a.link.publish();
    expect(a.taken()).toEqual([serialize(store('p'))]);
  });
});

describe('the other device has a newer AcctMind', () => {
  for (const [what, frame] of Object.entries(NEWER)) {
    it(`${what}: nothing is taken or sent, both can say so, and it clears once a ledger reads`, () => {
      const a = device(store('p'));
      a.link.ready('b');
      a.taken();
      a.link.frame('b', frame);
      expect(a.told).toEqual(['newer']);
      expect(a.taken()).toEqual([PEER_REFUSED]);
      expect(ids(a.local!)).toBe('p');

      a.edit('mine');
      expect(a.taken()).toEqual([]);
      a.link.frame('b', frame);
      expect(a.told).toEqual(['newer']); // once, not once a frame

      a.taken();
      a.link.frame('b', serialize(store('theirs')));
      expect(a.told).toEqual(['newer', null]);
      expect(ids(a.local!)).toBe('mine p theirs');
      expect(a.taken().map((f) => ids(JSON.parse(f) as Store))).toEqual(['mine p theirs']);
    });
  }

  it('it goes and comes back under another name: still said, and asked for its ledger before it gets one', () => {
    const a = device(store('p'));
    a.link.ready('b');
    a.link.frame('b', NEWER['a newer format']);
    a.link.gone('b');
    expect(a.told).toEqual(['newer']);
    a.taken();
    a.link.ready('b2');
    expect(a.taken()).toEqual([PEER_ASK]);
    a.link.frame('b2', NEWER['a newer format']);
    expect(a.taken()).toEqual([PEER_REFUSED]);
    expect(a.told).toEqual(['newer']);
  });

  it('two that have each met it still find each other', () => {
    const [a, b] = [device(store('p')), device(store('m'))];
    for (const d of [a, b]) { d.link.ready('c'); d.link.frame('c', NEWER['a newer format']); d.link.gone('c'); d.taken(); }
    meet(a, b);
    expect([ids(a.local!), ids(b.local!)]).toEqual(['m p', 'm p']);
    expect([a.told, b.told]).toEqual([['newer', null], ['newer', null]]);
  });

  it('one that was only asked gets this ledger with whatever it says first', () => {
    const damaged = JSON.stringify({ ...store('theirs'), txns: [txn('theirs'), { ...txn('bad'), amount: 'ten' }] });
    for (const first of [PEER_TOO_LARGE, damaged, '{"v":4,"txns":[', serialize(store('p')), PEER_REFUSED]) {
      const a = device(store('p'));
      a.link.ready('b');
      a.link.frame('b', NEWER['a newer format']);
      a.link.gone('b');
      a.taken();
      a.link.ready('c');
      expect(a.taken()).toEqual([PEER_ASK]);
      a.link.frame('c', first);
      expect(a.taken().filter((f) => f !== PEER_ASK).map((f) => ids(JSON.parse(f) as Store)), first.slice(0, 40)).toEqual([first === damaged ? 'p theirs' : 'p']);
    }
  });

  it('a third device of this version syncs on, and does not clear it', () => {
    const [a, b] = [device(store('p')), device(store('m'))];
    a.link.ready('c');
    a.link.frame('c', NEWER['a newer format']);
    a.taken();
    meet(a, b);
    expect([ids(a.local!), ids(b.local!)]).toEqual(['m p', 'm p']);
    expect(a.told).toEqual(['newer']);
  });

  it('unpairing clears it', () => {
    const a = device(store('p'));
    a.link.frame('b', NEWER['a newer format']);
    a.link.reset();
    expect(a.told).toEqual(['newer', null]);
  });
});

describe('the other device has an older AcctMind', () => {
  it('one that says it refused: said here, its own ledger still taken in, and cleared by its next one', () => {
    const a = device(store('p'));
    a.link.ready('b');
    a.link.frame('b', serialize(store('theirs')));
    a.link.frame('b', PEER_REFUSED);
    expect(a.told).toEqual(['older']);
    expect(ids(a.local!)).toBe('p theirs');
    a.taken();
    a.edit('mine'); // it may read this one
    expect(a.taken()).toHaveLength(1);
    a.link.frame('b', serialize(store('theirs')));
    expect(a.told).toEqual(['older', null]);
  });

  it('one whose ledger is in an older format cannot read this one, whatever it says', () => {
    const a = device(store('p'));
    a.link.ready('b');
    a.link.frame('b', JSON.stringify({ v: 3, txns: [txn('theirs')], accounts: [ACCT], categories: [] }));
    expect(a.told).toEqual(['older']);
    expect(ids(a.local!)).toBe('p theirs');
  });

  it('a released build makes nothing of the notes: no ledger, nothing saved or sent', () => {
    // What every build does with a frame: `planSync`, and the store it names. A field on the ledger instead would be refused as newer.
    for (const frame of [PEER_REFUSED, PEER_ASK, PEER_TOO_LARGE]) {
      expect(parseStore(frame).ok).toBe(false);
      expect(planSync(store('p'), frame, NOW)).toMatchObject({ save: false, publish: null, reason: 'unreadable-remote' });
    }
  });
});

it('a note from later changes nothing and says nothing', () => {
  const a = device(store('p'));
  a.link.frame('b', '{"acctmind":"a note from later"}');
  expect([a.told, a.out, ids(a.local!)]).toEqual([[], [], 'p']);
});

describe('something that came could not be read', () => {
  const partly = JSON.stringify({ ...store('theirs', 'bad'), txns: [txn('theirs'), { ...txn('bad'), amount: 'ten' }] });

  it('a row: what reads is taken in, the rest is said, once, until a ledger reads whole', () => {
    const a = device(store('p'));
    a.link.ready('b');
    a.link.frame('b', partly);
    a.link.frame('b', partly);
    expect(a.told).toEqual(['unread']);
    expect(ids(a.local!)).toBe('p theirs');
    a.link.gone('b');
    expect(a.told).toEqual(['unread']); // a phone that locks has mended nothing
    a.link.ready('b');
    a.link.frame('b', serialize(store('theirs')));
    expect(a.told).toEqual(['unread', null]);
  });

  it('it goes, and an edit goes to another device: still said', () => {
    for (const [said, frame] of [['unread', partly], ['newer', NEWER['a newer format']], ['older', PEER_REFUSED], ['large-there', PEER_TOO_LARGE]] as const) {
      const a = device(store('p'));
      a.link.ready('b');
      a.link.ready('c');
      a.link.frame('b', frame);
      a.link.gone('b');
      a.edit('mine');
      expect(a.told).toEqual([said]);
      a.link.frame('c', serialize(store('theirs')));
      expect(a.told).toEqual([said, null]);
    }
  });

  for (const f of ['{"v":2,"txns":[', '[]', 'x']) {
    it(`a whole ledger (${f}): nothing changes here, and it is said`, () => {
      const a = device(store('p'));
      a.link.frame('b', f);
      expect([a.told, a.out, ids(a.local!)]).toEqual([['unread'], [], 'p']);
    });
  }

  it('mended from this side: cleared, though the other device has nothing to add', () => {
    const [a, b] = [device(store('p')), device(store('p'))];
    const bad = { ...txn('q'), amount: 'ten', updated: NOW - 2000 } as unknown as Txn;
    b.local = { ...store('p'), txns: [txn('p'), bad] };
    meet(a, b);
    expect(a.told).toEqual(['unread']);
    a.edit('q');
    expect(talk(a, b)).toBeLessThan(6);
    expect(b.local!.txns).toEqual(a.local!.txns);
    expect(a.told).toEqual(['unread', null]);
  });

  it('many quick edits ask it to say its ledger again once, until it answers', () => {
    const a = device(store('p'));
    a.link.ready('b');
    a.link.frame('b', partly);
    a.taken();
    for (let i = 0; i < 20; i++) a.edit(`e${i}`);
    expect(a.taken().filter((f) => f === PEER_ASK)).toHaveLength(1);
    a.link.frame('b', partly);
    a.edit('more');
    expect(a.taken().filter((f) => f === PEER_ASK)).toHaveLength(1);
  });

  it('one that came while this ledger was being opened is said then', () => {
    const a = device(null);
    a.link.ready('b');
    a.link.frame('b', partly);
    expect(a.told).toEqual([]);
    a.local = store('p');
    a.link.publish();
    expect(a.told).toEqual(['unread']);
  });
});

describe('a ledger too large for the wifi', { timeout: 60_000 }, () => { // megabytes, read and written many times
  /** A ledger whose text is exactly `bytes` long, in letters of `width` bytes each. */
  const sized = (bytes: number, letter = 'x'): Store => {
    const s = store('p');
    const width = new TextEncoder().encode(letter).length;
    const room = bytes - new TextEncoder().encode(serialize(s)).length;
    s.txns[0]!.description = letter.repeat(Math.floor(room / width)) + 'x'.repeat(room % width);
    expect(new TextEncoder().encode(serialize(s)).length).toBe(bytes);
    return s;
  };

  for (const letter of ['x', 'é', '—', '👩']) {
    it(`goes at the limit and not one byte past it, in ${letter}`, () => {
      const fits = device(sized(PEER_MAX_BYTES, letter));
      fits.link.ready('b');
      expect([fits.told, fits.taken().length]).toEqual([[], 1]);
      const over = device(sized(PEER_MAX_BYTES + 1, letter));
      over.link.ready('b');
      expect([over.told, over.taken()]).toEqual([['large'], [PEER_TOO_LARGE]]);
    });
  }

  it('both devices say so; the other one\'s still arrives; an edit adds no second note; and it clears on both', () => {
    const [a, b] = [device(sized(PEER_MAX_BYTES + 1)), device(store('m'))];
    meet(a, b);
    expect([a.told, b.told]).toEqual([['large'], ['large-there']]);
    expect([ids(a.local!), ids(b.local!)]).toEqual(['m p', 'm']);
    a.edit('more');
    expect(a.taken()).toEqual([]);
    b.edit('new');
    talk(a, b);
    expect(ids(a.local!)).toBe('m more new p');
    expect([a.told, b.told]).toEqual([['large'], ['large-there']]);

    a.local = { ...a.local!, txns: a.local!.txns.map((t) => ({ ...t, description: '', updated: NOW - 500 })) };
    a.link.publish();
    talk(a, b);
    expect([a.told, b.told]).toEqual([['large', null], ['large-there', null]]);
    expect(ids(b.local!)).toBe('m more new p');
  });

  it('a device that comes back is told again', () => {
    const a = device(sized(PEER_MAX_BYTES + 1));
    for (const peer of ['b', 'b2']) { a.link.ready(peer); expect(a.taken()).toEqual([PEER_TOO_LARGE]); a.link.gone(peer); }
    expect(a.told).toEqual(['large']);
  });

  it('nobody connected, or never paired: nothing to say', () => {
    const a = device(sized(PEER_MAX_BYTES + 1));
    a.link.publish();
    a.edit('more');
    expect([a.told, a.out]).toEqual([[], []]);
  });

  it('with three, one makes it smaller: the third gets it too, and nobody goes on saying it', () => {
    const big = sized(PEER_MAX_BYTES + 1);
    big.txns.push(txn('mine'));
    const d = { a: device(big), b: device(store('p')), c: device(store('p')) };
    for (const x of ['b', 'c'] as const) d[x].local!.txns[0]!.updated = NOW - 2000;
    /** Every frame to the device it is for, until none is left. */
    const talkAll = () => {
      for (let n = 0; ;) {
        const all = Object.entries(d).flatMap(([from, x]) => x.out.splice(0).map(([to, f]) => [from, to as keyof typeof d, f] as const));
        if (all.length === 0) return;
        for (const [from, to, f] of all) { if (++n > 50) throw new Error('they never stop talking'); d[to].link.frame(from, f); }
      }
    };
    for (const x of ['a', 'b', 'c'] as const) for (const y of ['a', 'b', 'c'] as const) if (x !== y) d[x].link.ready(y);
    talkAll();
    expect([d.a.told, d.c.told]).toEqual([['large'], ['large-there']]);
    d.b.local = { ...d.b.local!, txns: d.b.local!.txns.map((t) => ({ ...t, name: 'short', updated: NOW - 500 })) };
    d.b.link.publish();
    talkAll();
    for (const x of Object.values(d)) { expect(ids(x.local!)).toBe('mine p'); expect(x.told.at(-1)).toBe(null); }
  });

  it('made smaller with nobody connected: cleared', () => {
    const a = device(sized(PEER_MAX_BYTES + 1));
    a.link.ready('b');
    a.link.gone('b');
    a.edit('more');
    expect(a.told).toEqual(['large']);
    a.local = store('p');
    a.link.publish();
    expect(a.told).toEqual(['large', null]);
  });

  it('what a merge made too large is said too', () => {
    const half = Math.ceil(PEER_MAX_BYTES * 0.6);
    const theirs = sized(half); theirs.txns[0]!.id = 'q';
    const [a, b] = [device(sized(half)), device(theirs)];
    meet(a, b);
    expect([ids(a.local!), ids(b.local!)]).toEqual(['p q', 'p q']);
    expect([a.told, b.told].map((t) => t.at(-1))).toEqual(['large+large-there', 'large+large-there']);
  });

  it('the other device makes the shared row smaller: cleared on both, and both hold the same', () => {
    const [a, b] = [device(sized(PEER_MAX_BYTES + 1)), device(store('p'))];
    b.local!.txns[0]!.updated = NOW - 2000;
    meet(a, b);
    expect([a.told, b.told]).toEqual([['large'], ['large-there']]);
    b.local = { ...b.local!, txns: b.local!.txns.map((t) => ({ ...t, name: 'short', updated: NOW - 500 })) };
    b.link.publish();
    talk(a, b);
    expect([a.told, b.told]).toEqual([['large', null], ['large-there', null]]);
    expect(a.local!.txns).toEqual(b.local!.txns);
    expect(a.local!.txns[0]!.name).toBe('short');
  });

  it('notes and ledgers that came while this one was being opened are taken in the order they came', () => {
    const last = (...frames: string[]) => {
      const a = device(null);
      a.link.ready('b');
      for (const f of frames) a.link.frame('b', f);
      a.local = store('p');
      a.link.publish();
      expect(ids(a.local)).toBe('p theirs');
      return a.told.at(-1) ?? null;
    };
    const theirs = serialize(store('theirs'));
    expect(last(theirs, PEER_TOO_LARGE)).toBe('large-there');
    expect(last(theirs, PEER_REFUSED)).toBe('older');
    expect(last(theirs, PEER_REFUSED, PEER_TOO_LARGE)).toBe('older+large-there');
    expect(last(PEER_TOO_LARGE, theirs)).toBe(null);
  });

  it('made too large by a ledger that was read only partly: said at once', () => {
    const half = Math.ceil(PEER_MAX_BYTES * 0.6);
    const theirs = sized(half); theirs.txns[0]!.id = 'q';
    const a = device(sized(half));
    a.link.ready('b');
    a.link.frame('b', JSON.stringify({ ...theirs, txns: [...theirs.txns, { ...txn('bad'), amount: 'ten' }] }));
    expect(a.told.at(-1)).toBe('large+unread');
  });

  it('unpairing clears it', () => {
    const a = device(sized(PEER_MAX_BYTES + 1));
    a.link.ready('b');
    a.link.reset();
    expect(a.told).toEqual(['large', null]);
  });
});

it('the words say which device to update and where the changes are', () => {
  expect(peerNotice([])).toBeNull();
  expect(peerNotice(['newer'])).toContain('Update AcctMind here to');
  expect(peerNotice(['older'])).toContain('Update AcctMind there to');
  expect(peerNotice(['newer', 'older'])).toContain('Update AcctMind here and there to');
  expect(peerNotice(['unread'])).toContain('could not be read');
  for (const p of ['newer', 'older', 'large', 'large-there', 'unread'] as const) expect(peerNotice([p])).toContain('Your changes are saved on this device.');
  expect(peerNotice(['large', 'large-there'])).toBe('This ledger is too large to send to your other devices over wifi. Another device here has a ledger too large to send over wifi, so its changes do not arrive that way. Your changes are saved on this device.');
});
