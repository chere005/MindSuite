/** Two devices on one wifi, some of them of another version: what is taken, what is sent, and what the person is told. */
import { describe, expect, it } from 'vitest';
import { PEER_ASK, PEER_REFUSED, STORE_VERSION, addTxn, parseStore, peerLink, peerNotice, planSync, serialize } from '../src/index';
import type { PeerProblem, Store, Txn } from '../src/index';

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
  const d = { local, out: [] as [string, string][], told: [] as (PeerProblem | null)[], fits: true };
  const link = peerLink({
    current: () => d.local,
    merged: (s) => { d.local = s; },
    send: (peer, frame) => { if (d.fits) d.out.push([peer, frame]); return d.fits; },
    report: (p) => { d.told.push(p); },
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
    for (const frame of [PEER_REFUSED, PEER_ASK]) {
      expect(parseStore(frame).ok).toBe(false);
      expect(planSync(store('p'), frame, NOW)).toMatchObject({ save: false, publish: null, reason: 'unreadable-remote' });
    }
  });
});

it('nonsense changes nothing and says nothing', () => {
  const a = device(store('p'));
  for (const f of ['', '{"v":2,"txns":[', '{"acctmind":"a note from later"}', '[]']) a.link.frame('b', f);
  expect([a.told, a.out, ids(a.local!)]).toEqual([[], [], 'p']);
});

it('the words say which device to update and where the changes are', () => {
  expect(peerNotice('newer')).toContain('Update AcctMind here');
  expect(peerNotice('older')).toContain('Update AcctMind there');
  for (const p of ['newer', 'older'] as const) expect(peerNotice(p)).toContain('Your changes are saved on this device.');
});
