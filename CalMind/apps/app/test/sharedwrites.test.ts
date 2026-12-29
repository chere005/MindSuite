import { describe, expect, test } from 'vitest';
import { newId, sharedEdit, type AnyRec, type Rec } from '@calmind/core';
import { MERGE_SENDS, SharedWrites } from '../src/sharedwrites';

// A partner's shared lists with a fake API that decides, per request, WHEN it
// answers and WHETHER it fails: every reply is held until the test releases it,
// in whatever order the test likes.

type R = { id: string; deleted?: boolean; updated?: number; payload: { done?: boolean; title?: string } };
type Held = { arg: unknown; ok: () => void; fail: () => void; lose?: (applied: boolean, status?: number) => void };

function setup(serverRows: R[] = []) {
  const server = new Map(serverRows.map((r) => [r.id, r]));
  const putCalls: Array<Held & { rec: R }> = [];
  const pullCalls: Array<Held & { snapshot: R[] }> = [];
  const views: R[][] = [];
  const troubles: number[] = [];
  const recovered: number[] = [];
  const unconfirmed: number[] = [];
  const who = { partner: 'p' };
  const w = new SharedWrites<R, string>(
    {
      put: (_partner, rec) => new Promise<void>((ok, fail) => {
        const apply = () => { if (rec.deleted) server.delete(rec.id); else server.set(rec.id, rec); };
        putCalls.push({ arg: rec, rec, ok: () => { apply(); ok(); }, fail: () => fail(Object.assign(new Error('refused'), { status: 403 })),
          lose: (applied, status = 0) => { if (applied) apply(); fail(Object.assign(new Error('reply lost'), { status })); } });
      }),
      merge: () => { throw new Error('nothing here was changed by the partner'); },
      pull: () => new Promise((ok, fail) => {
        // The server's state AT THE MOMENT THE PULL IS SENT is what it will answer with.
        const snapshot = Array.from(server.values());
        pullCalls.push({ arg: null, snapshot, ok: () => ok({ partners: [who.partner], partner: who.partner, records: snapshot }), fail: () => fail(new Error('down')) });
      }),
    },
    { onView: (v) => views.push(v), onPulled: () => {}, onTrouble: () => troubles.push(views.length), onRecovered: () => recovered.push(views.length), onUnconfirmed: () => unconfirmed.push(views.length) },
  );
  return { w, who, putCalls, pullCalls, views, troubles, recovered, unconfirmed, server };
}

const row = (id: string, done = false, title = id): R => ({ id, updated: 1, payload: { done, title } });
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const done = (w: SharedWrites<R, string>, id: string) => w.view().find((r) => r.id === id)?.payload.done;

describe('(a) a write is drawn in the same task', () => {
  test('a changed record shows before any request has been answered', async () => {
    const t = setup([row('a')]);
    const p = t.w.pull(); t.pullCalls[0].ok(); await p;
    void t.w.put('p', { ...row('a'), payload: { done: true, title: 'a' } });
    expect(done(t.w, 'a')).toBe(true);
    expect(t.views.at(-1)!.find((r) => r.id === 'a')!.payload.done).toBe(true);
  });

  test('a new record appears and a deleted one leaves, at once', async () => {
    const t = setup([row('a')]);
    const p = t.w.pull(); t.pullCalls[0].ok(); await p;
    void t.w.put('p', row('new'));
    expect(t.w.view().map((r) => r.id).sort()).toEqual(['a', 'new']);
    void t.w.put('p', { ...row('a'), deleted: true });
    expect(t.w.view().map((r) => r.id)).toEqual(['new']);
  });
});

describe('(b) writes go out in order, each from the latest picture', () => {
  test('the second write waits for the first and carries a later stamp', async () => {
    const t = setup([row('a')]);
    const p = t.w.pull(); t.pullCalls[0].ok(); await p;
    void t.w.put('p', { ...row('a'), payload: { done: true } });
    void t.w.put('p', { ...row('a'), payload: { done: false } });
    expect(t.putCalls).toHaveLength(1);
    // The second tap already acts on, and shows, what the first made.
    expect(done(t.w, 'a')).toBe(false);
    t.putCalls[0].ok(); await settle();
    expect(t.putCalls).toHaveLength(2);
    expect(t.putCalls[1].rec.updated!).toBeGreaterThan(t.putCalls[0].rec.updated!);
    expect(t.putCalls[0].rec.payload.done).toBe(true);
    expect(t.putCalls[1].rec.payload.done).toBe(false);
  });

  test('two writes in one millisecond still go out with increasing stamps', async () => {
    const sent: number[] = [];
    const w = new SharedWrites<R, string>(
      { put: async (_p, rec) => { sent.push(rec.updated!); }, merge: () => [], pull: () => new Promise(() => {}) },
      { onView: () => {}, onPulled: () => {}, onTrouble: () => {}, onRecovered: () => {} }, () => 1000);
    void w.put('p', row('a'));
    void w.put('p', row('b'));
    await settle();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBeGreaterThan(sent[0]);
  });
});

describe('(c) a pull never overturns a newer write', () => {
  test('a pull sent before a write and answered after it leaves the write in place', async () => {
    const t = setup([row('a')]);
    const first = t.w.pull(); t.pullCalls[0].ok(); await first;
    const stale = t.w.pull(); // a background pull, sent before the write
    void t.w.put('p', { ...row('a'), payload: { done: true } });
    t.putCalls[0].ok(); await settle();           // acknowledged...
    t.pullCalls[1].ok(); await stale;             // ...and only then does the old pull land
    expect(done(t.w, 'a')).toBe(true);
    // the re-read sent after the acknowledgement settles it
    t.pullCalls[2].ok(); await settle();
    expect(done(t.w, 'a')).toBe(true);
    expect(t.w.unsettled()).toBe(0);
  });

  test('while the write is in flight a pull cannot bring the old copy back', async () => {
    const t = setup([row('a')]);
    const first = t.w.pull(); t.pullCalls[0].ok(); await first;
    void t.w.put('p', { ...row('a'), payload: { done: true } });
    const pulled = t.w.pull(); t.pullCalls[1].ok(); await pulled; // old server copy
    expect(done(t.w, 'a')).toBe(true);
  });

  test('replies arriving out of order: the older pull is dropped', async () => {
    const t = setup([row('a', false)]);
    const older = t.w.pull();
    t.server.set('a', row('a', true));
    const newer = t.w.pull();
    t.pullCalls[1].ok(); await newer;
    t.pullCalls[0].ok(); await older;
    expect(done(t.w, 'a')).toBe(true);
  });

  test('once a pull sent after the acknowledgement lands, the server copy is what is drawn', async () => {
    const t = setup([row('a')]);
    const first = t.w.pull(); t.pullCalls[0].ok(); await first;
    void t.w.put('p', { ...row('a'), payload: { done: true } });
    t.putCalls[0].ok(); await settle();
    // the partner changes it again before the re-read
    t.pullCalls[1].snapshot[0] = { ...row('a'), updated: 9e15, payload: { done: false, title: 'theirs' } };
    t.pullCalls[1].ok(); await settle();
    expect(t.w.view()[0].payload.title).toBe('theirs');
  });
});

describe('(d) a refused write takes back exactly its own change', () => {
  test('the row returns to what the server holds, and the person is told once', async () => {
    const t = setup([row('a')]);
    const p = t.w.pull(); t.pullCalls[0].ok(); await p;
    void t.w.put('p', { ...row('a'), payload: { done: true } });
    expect(done(t.w, 'a')).toBe(true);
    t.putCalls[0].fail(); await settle();
    expect(done(t.w, 'a')).toBe(false);
    expect(t.troubles).toHaveLength(1);
  });

  test('a failed new record vanishes; a failed delete comes back', async () => {
    const t = setup([row('a')]);
    const p = t.w.pull(); t.pullCalls[0].ok(); await p;
    void t.w.put('p', row('new'));
    t.putCalls[0].fail(); await settle();
    expect(t.w.view().map((r) => r.id)).toEqual(['a']);
    void t.w.put('p', { ...row('a'), deleted: true });
    expect(t.w.view().map((r) => r.id)).toEqual([]);
    t.putCalls[1].fail(); await settle();
    expect(t.w.view().map((r) => r.id)).toEqual(['a']);
    expect(t.troubles).toHaveLength(2);
  });

  test('a write built on a failed one on ANOTHER record is taken back and never sent (section then reminder)', async () => {
    const t = setup([row('list')]);
    const p = t.w.pull(); t.pullCalls[0].ok(); await p;
    void t.w.put('p', row('section'));
    void t.w.put('p', { ...row('reminder'), payload: { title: 'in the section' } });
    expect(t.w.view().map((r) => r.id).sort()).toEqual(['list', 'reminder', 'section']);
    t.putCalls[0].fail(); await settle();
    expect(t.w.view().map((r) => r.id)).toEqual(['list']);
    expect(t.putCalls).toHaveLength(1); // the reminder was never sent
    expect(t.troubles).toHaveLength(1);
  });

  test('later queued writes for the partner are all taken back, same record or not; later ones go out', async () => {
    const t = setup([row('a'), row('b')]);
    const p = t.w.pull(); t.pullCalls[0].ok(); await p;
    void t.w.put('p', { ...row('a'), payload: { done: true } });
    void t.w.put('p', { ...row('b'), payload: { done: true } });
    void t.w.put('p', { ...row('a'), payload: { done: false, title: 'edited' } });
    t.putCalls[0].fail(); await settle();
    expect(done(t.w, 'a')).toBe(false);
    expect(t.w.view().find((r) => r.id === 'a')!.payload.title).toBe('a');
    expect(done(t.w, 'b')).toBe(false); // the unrelated record went too: same list, same cause
    expect(t.putCalls).toHaveLength(1);
    // a write made after the take-back is sent normally
    void t.w.put('p', { ...row('b'), payload: { done: true } });
    expect(t.putCalls).toHaveLength(2);
    expect(done(t.w, 'b')).toBe(true);
  });

  test('a write already acknowledged on another record survives the failure', async () => {
    const t = setup([row('a'), row('b')]);
    const p = t.w.pull(); t.pullCalls[0].ok(); await p;
    void t.w.put('p', { ...row('b'), payload: { done: true } });
    t.putCalls[0].ok(); await settle();
    void t.w.put('p', { ...row('a'), payload: { done: true } });
    t.putCalls[1].fail(); await settle();
    expect(done(t.w, 'b')).toBe(true);
    expect(done(t.w, 'a')).toBe(false);
  });

  test('an earlier acknowledged write on the same record survives a later failure', async () => {
    const t = setup([row('a')]);
    const p = t.w.pull(); t.pullCalls[0].ok(); await p;
    void t.w.put('p', { ...row('a'), payload: { done: true } });
    t.putCalls[0].ok(); await settle();
    void t.w.put('p', { ...row('a'), payload: { done: false } });
    t.putCalls[1].fail(); await settle();
    expect(done(t.w, 'a')).toBe(true);
  });
});

describe('a lost reply is reconciled before claiming that the write was not saved', () => {
  test.each([0, 500])('an applied write with a lost reply (status %s) is kept, with dependent writes paused until the pull confirms it', async status => {
    const t = setup([row('a')]);
    const first = t.w.pull(); t.pullCalls[0].ok(); await first;
    void t.w.put('p', row('section'));
    void t.w.put('p', row('child'));
    t.putCalls[0].lose!(true, status); await settle();
    expect(t.troubles).toHaveLength(0);
    expect(t.unconfirmed).toHaveLength(1);
    expect(t.w.view().map(r => r.id)).toEqual(['a', 'section', 'child']);
    expect(t.putCalls).toHaveLength(1);
    t.pullCalls[1].ok(); await settle();
    expect(t.putCalls).toHaveLength(2);
    expect(t.recovered).toHaveLength(1);
    t.putCalls[1].ok(); await settle();
    t.pullCalls[2].ok(); await settle();
    expect(t.w.unsettled()).toBe(0);
    expect(t.troubles).toHaveLength(0);
  });

  test('a failed re-read keeps the change unconfirmed without retrying; a later pull proving it absent takes back the queue', async () => {
    const t = setup([row('a')]);
    const first = t.w.pull(); t.pullCalls[0].ok(); await first;
    void t.w.put('p', row('section'));
    void t.w.put('p', row('child'));
    t.putCalls[0].lose!(false); await settle();
    t.pullCalls[1].fail(); await settle();
    expect(t.troubles).toHaveLength(0);
    expect(t.w.view().map(r => r.id)).toEqual(['a', 'section', 'child']);
    void t.w.put('p', row('later'));
    expect(t.putCalls).toHaveLength(1);
    const pulled = t.w.pull(); t.pullCalls[2].ok(); await pulled; await settle();
    expect(t.troubles).toHaveLength(1);
    expect(t.w.inTrouble()).toBe(true);
    expect(t.w.view().map(r => r.id)).toEqual(['a']);
    expect(t.putCalls).toHaveLength(1);
  });

  test('a pull sent before the lost reply cannot decide whether it landed', async () => {
    const t = setup([row('a')]);
    const first = t.w.pull(); t.pullCalls[0].ok(); await first;
    const old = t.w.pull();
    void t.w.put('p', { ...row('a'), payload: { done: true } });
    t.putCalls[0].lose!(true); await settle();
    t.pullCalls[1].ok(); await old;
    expect(t.troubles).toHaveLength(0);
    expect(done(t.w, 'a')).toBe(true);
    t.pullCalls[2].ok(); await settle();
    expect(t.recovered).toHaveLength(1);
    expect(t.troubles).toHaveLength(0);
  });

  test('an applied deletion is confirmed by its absence', async () => {
    const t = setup([row('a')]);
    const first = t.w.pull(); t.pullCalls[0].ok(); await first;
    void t.w.put('p', { ...row('a'), deleted: true });
    t.putCalls[0].lose!(true); await settle();
    t.pullCalls[1].ok(); await settle();
    expect(t.w.view()).toEqual([]);
    expect(t.troubles).toHaveLength(0);
    expect(t.recovered).toHaveLength(1);
  });

  test('an ended share cannot prove a lost write absent', async () => {
    const t = setup([row('a')]);
    const first = t.w.pull(); t.pullCalls[0].ok(); await first;
    void t.w.put('p', row('new'));
    t.putCalls[0].lose!(true); await settle();
    t.who.partner = 'q';
    t.pullCalls[1].ok(); await settle();
    expect(t.troubles).toHaveLength(0);
    expect(t.unconfirmed).toHaveLength(1);
    expect(t.putCalls).toHaveLength(1);
  });

  test.each([false, true])('another partner’s acknowledged write cannot confirm an old lost reply (partner changed before loss: %s)', async changedBeforeLoss => {
    const t = setup([row('a')]);
    const first = t.w.pull(); t.pullCalls[0].ok(); await first;
    void t.w.put('p', row('new'));
    if (changedBeforeLoss) {
      t.who.partner = 'q';
      const changed = t.w.pull(); t.pullCalls[1].ok(); await changed;
    }
    t.putCalls[0].lose!(true); await settle();
    t.who.partner = 'q';
    t.pullCalls.at(-1)!.ok(); await settle();
    void t.w.put('q', row('q-change'));
    t.putCalls[1].ok(); await settle();
    t.pullCalls.at(-1)!.ok(); await settle();
    expect(t.recovered).toHaveLength(0);
    void t.w.put('q', row('q-refused'));
    t.putCalls[2].fail(); await settle();
    expect(t.troubles).toHaveLength(0); // the unresolved outcome remains the notice
    t.w.dismissTrouble();
    expect(t.recovered).toHaveLength(0);
    t.w.reset();
    expect(t.recovered).toHaveLength(1);
  });

  test('reset prevents an old reconciliation from changing the next account', async () => {
    const t = setup([row('a')]);
    const first = t.w.pull(); t.pullCalls[0].ok(); await first;
    void t.w.put('p', row('new'));
    t.putCalls[0].lose!(true); await settle();
    t.w.reset();
    t.pullCalls[1].ok(); await settle();
    expect(t.w.view()).toEqual([]);
    expect(t.troubles).toHaveLength(0);
    expect(t.recovered).toHaveLength(1);
  });
});

describe('(d2) the trouble stands until something true clears it', () => {
  const fail1 = async () => {
    const t = setup([row('a')]);
    const p = t.w.pull(); t.pullCalls[0].ok(); await p;
    void t.w.put('p', { ...row('a'), payload: { done: true } });
    t.putCalls[0].fail(); await settle();
    return t;
  };

  test('it is set by a take-back, and a pull alone does not clear it', async () => {
    const t = await fail1();
    expect(t.w.inTrouble()).toBe(true);
    t.pullCalls[1].ok(); await settle();
    expect(t.w.inTrouble()).toBe(true);
    expect(t.recovered).toHaveLength(0);
  });

  test('the next acknowledged write clears it, once', async () => {
    const t = await fail1();
    void t.w.put('p', { ...row('a'), payload: { done: true } });
    expect(t.w.inTrouble()).toBe(true); // made, not yet acknowledged
    t.putCalls[1].ok(); await settle();
    expect(t.w.inTrouble()).toBe(false);
    expect(t.recovered).toHaveLength(1);
  });

  test('a second failure while troubled tells again and still needs one acknowledgement', async () => {
    const t = await fail1();
    void t.w.put('p', row('x'));
    t.putCalls[1].fail(); await settle();
    expect(t.troubles).toHaveLength(2);
    expect(t.w.inTrouble()).toBe(true);
  });

  test('reset clears it', async () => {
    const t = await fail1();
    t.w.reset();
    expect(t.w.inTrouble()).toBe(false);
    expect(t.recovered).toHaveLength(1);
  });

  test('a known refusal can be dismissed without resetting the partner list', async () => {
    const t = await fail1();
    const before = t.w.view();
    t.w.dismissTrouble();
    expect(t.w.inTrouble()).toBe(false);
    expect(t.w.view()).toEqual(before);
    expect(t.recovered).toHaveLength(1);
  });

  test('a pull that shows a different partner (several mutual partners) does not clear it', async () => {
    const t = await fail1();
    t.who.partner = 'q';
    t.pullCalls[1].ok(); await settle();
    expect(t.w.inTrouble()).toBe(true);
    expect(t.recovered).toHaveLength(0);
    const p2 = t.w.pull();
    t.pullCalls[2].ok(); await p2;
    expect(t.w.inTrouble()).toBe(true);
  });

  test('a pull that shows no partner (sharing ended) does not clear it', async () => {
    const t = await fail1();
    t.who.partner = null as unknown as string;
    t.pullCalls[1].ok(); await settle();
    expect(t.w.inTrouble()).toBe(true);
    expect(t.recovered).toHaveLength(0);
  });

  test('no trouble reported: nothing to clear', async () => {
    const t = setup([row('a')]);
    void t.w.put('p', row('a'));
    t.putCalls[0].ok(); await settle();
    expect(t.recovered).toHaveLength(0);
  });
});

describe('(e) the grace: undo after the pull has landed', () => {
  test('tick, pull lands, tick again: the row is never missing and ends undone', async () => {
    const t = setup([row('a')]);
    const p = t.w.pull(); t.pullCalls[0].ok(); await p;
    const before = t.w.view()[0];
    void t.w.put('p', { ...before, payload: { ...before.payload, done: true } });
    t.putCalls[0].ok(); await settle();
    t.pullCalls[1].ok(); await settle(); // the re-read has landed: server says done
    expect(done(t.w, 'a')).toBe(true);
    // the undo tap, inside the grace: drawn undone in the same task
    void t.w.put('p', { ...before });
    expect(t.w.view().map((r) => r.id)).toEqual(['a']);
    expect(done(t.w, 'a')).toBe(false);
    t.putCalls[1].ok(); await settle();
    t.pullCalls[2].ok(); await settle();
    expect(done(t.w, 'a')).toBe(false);
  });
});

describe('reset', () => {
  test('a reply to a request from before a sign-out is ignored', async () => {
    const t = setup([row('a')]);
    const p = t.w.pull();
    t.w.reset();
    t.pullCalls[0].ok(); await p;
    expect(t.w.view()).toEqual([]);
  });
});

/** The partner's store as shared_put keeps it: `base` older than what is there, and nothing is written. `old`: a server from before that. */
function partnerStore(old = false) {
  const rows = new Map<string, AnyRec>();
  const says = (r: AnyRec) => JSON.stringify([!!r.deleted, r.payload]);
  const state = { rows, sends: 0, lose: 0, refuse: 0, before: [] as (() => void)[], troubles: 0, unconfirmed: 0, view: [] as AnyRec[] };
  const theirs = (r: AnyRec) => rows.set(r.id, structuredClone(r));
  const w = new SharedWrites<AnyRec, string>({
    put: async (_p, rec, base) => {
      state.sends++;
      state.before.shift()?.();
      if (state.refuse > 0) { state.refuse--; throw Object.assign(new Error('refused'), { status: 403 }); }
      const lost = state.lose > 0 && !!state.lose--;
      const cur = rows.get(rec.id);
      const unseen = !old && cur && cur.updated > base && says(cur) !== says(rec);
      if (!unseen && (!cur || rec.updated > cur.updated)) theirs(rec);
      if (lost) throw new Error('reply lost');
      return unseen ? structuredClone(cur) : undefined;
    },
    merge: sharedEdit,
    pull: async () => ({ partners: ['p'], partner: 'p', records: [...rows.values()].filter((r) => !r.deleted).map((r) => structuredClone(r)) }),
  }, {
    onView: (v) => { state.view = v; }, onPulled: () => {}, onTrouble: () => { state.troubles++; }, onRecovered: () => {}, onUnconfirmed: () => { state.unconfirmed++; },
  }, () => 1000);
  return { ...state, state, w, theirs, bodies: () => [...rows.values()].filter((r) => !r.deleted).map((r) => (r as Rec<'note'>).payload.body).sort() };
}
const note = (body: string, updated: number, more: Partial<Rec<'note'>['payload']> = {}): Rec<'note'> => ({ id: 'n', type: 'note', updated, payload: { title: 'T', body, date: null, folderId: 'f', sectionId: 's', ord: 'V', ...more } });
const tick = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };

describe('(f) the partner changed the record and this device has not pulled it', () => {
  test('what they changed elsewhere in it stays, and what I wrote is in it', async () => {
    const t = partnerStore();
    t.theirs(note('first', 100));
    await t.w.pull();
    t.theirs(note('first', 200, { title: 'Their title', date: '2027-01-02' }));
    const landed = t.w.put('p', note('mine', 0));
    await tick();
    expect(await landed).toBe(true);
    expect(t.rows.get('n')!.payload).toMatchObject({ title: 'Their title', date: '2027-01-02', body: 'mine' });
    expect(t.state.view.map((r) => r.payload)).toEqual([t.rows.get('n')!.payload]);
    expect(t.state.troubles).toBe(0);
  });

  test('where both wrote, their words are kept beside mine, before mine go over them', async () => {
    const t = partnerStore();
    t.theirs(note('first', 100));
    await t.w.pull();
    t.theirs(note('theirs', 200));
    t.state.before = [() => {}, () => { t.state.refuse = 1; }]; // the first record of the merge does not get through
    void t.w.put('p', note('mine', 0));
    await tick();
    expect(t.bodies(), 'nothing of theirs is gone').toEqual(['theirs']);
    expect(t.state.troubles).toBe(1);
    void t.w.put('p', note('mine', 0), note('first', 100));
    await tick();
    expect(t.bodies()).toEqual(['mine', 'theirs']);
  });

  test('two writes in a row, the second made on the first: neither goes over theirs', async () => {
    const t = partnerStore();
    t.theirs(note('first', 100));
    await t.w.pull();
    t.theirs(note('first', 200, { title: 'Their title' }));
    void t.w.put('p', note('mine', 0));
    void t.w.put('p', note('mine and more', 0));
    await tick();
    expect(t.rows.get('n')!.payload).toMatchObject({ title: 'Their title', body: 'mine and more' });
    expect(t.rows.size).toBe(1);
    expect(t.w.unsettled()).toBe(0);
  });

  test('…and when theirs already said the first of them', async () => {
    const t = partnerStore();
    t.theirs(note('first', 100));
    await t.w.pull();
    t.theirs(note('mine', 200, { title: 'Their title' }));
    void t.w.put('p', note('mine', 0));
    void t.w.put('p', note('mine and more', 0));
    await tick();
    expect(t.rows.get('n')!.payload).toMatchObject({ title: 'Their title', body: 'mine and more' });
  });

  test('a delete does not take what they have since written; one only ticked goes', async () => {
    const t = partnerStore();
    t.theirs(note('first', 100));
    await t.w.pull();
    t.theirs(note('rewritten', 200));
    void t.w.put('p', { ...note('first', 100), deleted: true });
    await tick();
    expect(t.bodies()).toEqual(['rewritten']);
    expect(t.state.view.length).toBe(1);
    t.theirs(note('rewritten', 9000, { ord: 'X' }));
    void t.w.put('p', { ...t.state.view[0]!, deleted: true });
    await tick();
    expect(t.bodies()).toEqual([]);
  });

  test('what I write into a note they deleted meanwhile is there', async () => {
    const t = partnerStore();
    t.theirs(note('first', 100));
    await t.w.pull();
    t.theirs({ ...note('first', 200), deleted: true, payload: null } as unknown as AnyRec);
    void t.w.put('p', note('mine', 0));
    await tick();
    expect(t.bodies()).toEqual(['mine']);
  });

  test('a reply that was lost while theirs was the newer: merged once a pull shows it, not taken for sent', async () => {
    const t = partnerStore();
    t.theirs(note('first', 100));
    await t.w.pull();
    t.theirs(note('first', 5000, { title: 'Their title' })); // their clock is ahead of mine
    t.state.lose = 1;
    void t.w.put('p', note('mine', 0));
    await tick();
    expect(t.state.unconfirmed).toBe(1);
    expect(t.rows.get('n')!.payload).toMatchObject({ title: 'Their title', body: 'mine' });
    expect(t.state.troubles).toBe(0);
  });

  test('a clock ahead of mine does not make my write the older one, and is not caught by later writes', async () => {
    const t = partnerStore();
    t.theirs(note('first', 90_000));
    await t.w.pull();
    void t.w.put('p', note('mine', 0));
    void t.w.put('p', { ...note('another', 0), id: 'n2' });
    await tick();
    expect(t.rows.get('n')).toMatchObject({ updated: 90_001, payload: { body: 'mine' } });
    expect(t.rows.get('n2')!.updated).toBeLessThan(2000);
  });

  test('a partner who writes without end is not chased without end: it is taken back and said', async () => {
    const t = partnerStore();
    t.theirs(note('first', 100));
    await t.w.pull();
    let n = 0;
    t.state.before = Array.from({ length: 50 }, () => () => { t.theirs(note('first', 10_000 + ++n, { title: `T${n}` })); });
    const landed = t.w.put('p', note('mine', 0));
    await tick();
    expect(await landed).toBe(false);
    expect(t.state.sends).toBe(MERGE_SENDS + 1);
    expect(t.state.troubles).toBe(1);
  });

  test('an answer for a partner no longer shown sends nothing more', async () => {
    let answer!: (theirs: AnyRec) => void;
    const sent: string[] = [];
    let partner = 'p';
    const w = new SharedWrites<AnyRec, string>({
      put: (_p, rec) => { sent.push(rec.id); return new Promise((ok) => { answer = ok; }); },
      merge: sharedEdit,
      pull: async () => ({ partners: [partner], partner, records: partner === 'p' ? [note('first', 100)] : [] }),
    }, { onView: () => {}, onPulled: () => {}, onTrouble: () => {}, onRecovered: () => {} }, () => 1000);
    await w.pull();
    const landed = w.put('p', note('mine', 0));
    partner = 'q';
    await w.pull();
    void w.put('q', { ...note('for q', 0), id: 'q1' });
    answer(note('theirs', 200));
    await tick();
    expect(await landed).toBe(false);
    expect(sent).toEqual(['n', 'q1']);
  });

  test('a server from before `base` takes the later write, as ever', async () => {
    const t = partnerStore(true);
    t.theirs(note('first', 100));
    await t.w.pull();
    t.theirs(note('theirs', 200));
    expect(await t.w.put('p', note('mine', 0))).toBe(true);
    await tick();
    expect(t.bodies()).toEqual(['mine']);
  });

  test('every kind a partner may write keeps every field, whichever of the two wrote it', async () => {
    const text = 'He said "{[\\n]}" — $5 👩‍🍳\n  two  spaces ';
    const repeat = { n: 2, unit: 'week', until: '2027-06-01' } as const;
    const kinds: { [K in 'reminder' | 'event' | 'note']: [mine: Partial<Rec<K>['payload']>, theirs: Partial<Rec<K>['payload']>] } = {
      reminder: [{ text, due: '2027-01-02', time: '08:30', repeat, end: '09:30', endDate: '2027-01-03', endFrom: { date: '2027-01-02', time: '08:30' } },
        { done: true, folderId: 'f', sectionId: 's', indent: 1, ord: 'V' }],
      event: [{ text, date: '2027-01-02', time: '08:30', end: '09:30', endDate: '2027-01-03', repeat }, { calendarId: 'c', ord: 'V' }],
      note: [{ title: text, body: text, logCards: [{ id: 'c', date: '2027-01-02', food: text, exercise: text, mood: text, graffirmations: text }] },
        { date: '2027-01-02', folderId: 'f', sectionId: 's', ord: 'V', recipe: true, noteType: 'recipe', variants: [{ id: 'v', name: text, sections: [text] }] }],
    };
    for (const [type, [mine, theirs]] of Object.entries(kinds)) {
      const t = partnerStore();
      const rec = (updated: number, payload: object) => ({ id: newId(), type, updated, payload }) as unknown as AnyRec;
      const was = rec(100, {});
      t.theirs(was);
      await t.w.pull();
      t.theirs({ ...was, updated: 200, payload: theirs } as unknown as AnyRec);
      void t.w.put('p', { ...was, payload: mine } as unknown as AnyRec);
      await tick();
      expect([...t.rows.values()].map((r) => r.payload), type).toEqual([{ ...mine, ...theirs }]);
    }
  });
});
