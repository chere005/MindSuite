/**
 * The sync plan — the three rules, each tested by the failure it prevents.
 *
 * Pure: no device, no Apple account, no network. That is the point of having
 * `planSync` in core rather than in the app.
 */
import { describe, expect, it } from 'vitest';
import { INCOME, STORE_VERSION, emptyStore, ensureAccount, parseStore, planSync, serialize } from '../src/index';
import type { Store, Txn } from '../src/index';

const txn = (id: string, updated: number, name = id, dead = false): Txn => ({
  id, name, description: '', amount: 100, date: '2026-08-20', created: 1, updated,
  account: 'a1', category: null, order: 0,
  ...(dead ? { deleted: true as const } : {}),
});
const ACCT = {
  id: 'a1', name: 'Account', color: '#4c8bf0', order: 0, created: 0, updated: 0,
};
const store = (txns: Txn[]): Store =>
  ({ v: STORE_VERSION, txns, accounts: [ACCT], categories: [], lines: [], budgets: [] });
const NOW = 2_000_000_000_000;

describe('rule 1 — an absent remote is not an empty ledger', () => {
  it('publishes the local ledger and changes nothing here', () => {
    const local = store([txn('a', 100), txn('b', 200)]);
    const plan = planSync(local, null, NOW);
    expect(plan.reason).toBe('no-remote');
    expect(plan.save).toBe(false);
    expect(plan.store).toEqual(local);
    // The whole ledger goes up, not an empty one.
    expect(plan.publish).toBe(serialize(local));
  });

  it('and does the same from a device with no transactions — the remote still gets seeded', () => {
    const plan = planSync({ ...store([]), accounts: [{ ...ACCT, name: 'Joint' }] }, null, NOW);
    expect(plan.publish).not.toBeNull();
  });

  it('but a new device with nothing at all publishes nothing: the file may be one iCloud has not listed yet', () => {
    // As the app starts: it makes the one account a ledger always has before it first asks.
    const started = ensureAccount(emptyStore(), 'acct-x', NOW);
    for (const local of [emptyStore(), started]) expect(planSync(local, null, NOW)).toMatchObject({ publish: null, save: false, reason: 'no-remote' });
    // Anything the person did is worth sharing.
    expect(planSync({ ...started, accounts: [{ ...started.accounts[0]!, name: 'Joint', updated: NOW + 1 }] }, null, NOW).publish).not.toBeNull();
    expect(planSync({ ...started, txns: [txn('a', 100)] }, null, NOW).publish).not.toBeNull();
  });
});

describe('rule 2 — publish only when the result is news', () => {
  it('publishes nothing when the remote already agrees', () => {
    // The echo of our own write. If this published, the other device would
    // wake, publish back, and the two would never stop.
    const local = store([txn('a', 100)]);
    const plan = planSync(local, serialize(local), NOW);
    expect(plan.reason).toBe('already-agreed');
    expect(plan.publish).toBeNull();
    expect(plan.save).toBe(false);
  });

  it('publishes nothing when the remote agrees but lists records in another order', () => {
    // Two devices that merged from opposite directions hold the same ledger
    // in a different array order. Comparing raw JSON would call that a change
    // and start the ping-pong anyway.
    const local = store([txn('a', 100), txn('b', 100)]);
    const remote = store([txn('b', 100), txn('a', 100)]);
    expect(planSync(local, serialize(remote), NOW).publish).toBeNull();
  });

  it('publishes when we hold something the remote does not', () => {
    const local = store([txn('a', 100), txn('b', 200)]);
    const remote = store([txn('a', 100)]);
    const plan = planSync(local, serialize(remote), NOW);
    expect(plan.reason).toBe('merged');
    expect(plan.publish).not.toBeNull();
    expect(plan.save).toBe(false);        // nothing new arrived FOR us
  });

  it('saves when the remote holds something we do not', () => {
    const local = store([txn('a', 100)]);
    const remote = store([txn('a', 100), txn('b', 200)]);
    const plan = planSync(local, serialize(remote), NOW);
    expect(plan.save).toBe(true);
    expect(plan.store.txns).toHaveLength(2);
    expect(plan.publish).toBeNull();      // the remote is already correct
  });

  it('both saves and publishes when each side had news', () => {
    const plan = planSync(
      store([txn('a', 100), txn('mine', 300)]),
      serialize(store([txn('a', 100), txn('theirs', 300)])),
      NOW,
    );
    expect(plan.save).toBe(true);
    expect(plan.publish).not.toBeNull();
    expect(plan.store.txns.map((t) => t.id).sort()).toEqual(['a', 'mine', 'theirs']);
  });
});

describe('a copy that lost a field at the same stamp catches up', () => {
  // 2026-12-08, the owner: "appears to be behind again (transactions look
  // wrong)". A build that did not know `categoryNeedsReview` dropped it on
  // load without moving the clock, so the phone held 705 rows equal in
  // `updated` to the Mac's but without the flag. A tie kept the incumbent:
  // each device stayed on its own copy and overwrote the file in turn.
  const filed = (flag: boolean): Txn => ({
    ...txn('a', 500), category: INCOME, ...(flag ? { categoryNeedsReview: true as const } : {}),
  });
  const phone = store([filed(false)]);
  const mac = store([filed(true)]);

  it('the phone adopts the copy that kept the field, and the file needs nothing', () => {
    const plan = planSync(phone, serialize(mac), NOW);
    expect(plan.store.txns[0]?.categoryNeedsReview).toBe(true);
    expect(plan.save).toBe(true);
    expect(plan.publish).toBeNull();
  });

  it('the Mac keeps its copy and puts it back in a file the phone overwrote', () => {
    const plan = planSync(mac, serialize(phone), NOW);
    expect(plan.store.txns[0]?.categoryNeedsReview).toBe(true);
    expect(plan.save).toBe(false);
    expect(plan.publish).not.toBeNull();
    // ...and the phone reading that file then agrees: the ping-pong ends.
    const after = parseStore(plan.publish);
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    const again = planSync(phone, plan.publish!, NOW);
    expect(again.store.txns[0]?.categoryNeedsReview).toBe(true);
    expect(again.publish).toBeNull();
  });
});

describe('rule 3 — a remote we cannot read in full is left alone', () => {
  const local = store([txn('a', 100)]);

  // The same version number, and a field or a list this build has never heard of.
  const theirs = { ...store([txn('b', 200)]), lines: [], settings: [] };
  const part = { category: null, amount: 50 };
  for (const [what, file] of Object.entries({
    'a list': { ...theirs, tags: [{ id: 'x' }] },
    'a field of a transaction': { ...theirs, txns: [{ ...txn('b', 200), payee: 'x' }] },
    'a field of a deleted one': { ...theirs, txns: [{ ...txn('b', 200, 'b', true), payee: 'x' }] },
    'a field of an account': { ...theirs, accounts: [{ ...ACCT, bank: 'x' }] },
    'a field of a split part': { ...theirs, txns: [{ ...txn('b', 200), splits: [part, { ...part, note: 'x' }] }] },
    'a field, beside a row that is damaged': { ...theirs, txns: [{ ...txn('b', 200), payee: 'x' }, null] },
  })) {
    it(`a newer AcctMind's file holding ${what} is not merged or written over`, () => {
      const plan = planSync(local, JSON.stringify(file), NOW);
      expect(plan.reason).toBe('newer-remote');
      expect(plan.store).toBe(local);
      expect(plan.save).toBe(false);
      expect(plan.publish).toBeNull();
    });
  }

  it('in an older format an unknown field is damage: no newer AcctMind writes that format', () => {
    const plan = planSync(local, JSON.stringify({ v: 3, txns: [], accounts: [ACCT], categories: [], extra: 1 }), NOW);
    expect([plan.reason, plan.save, plan.publish]).toEqual(['unreadable-remote', false, null]);
  });

  for (const bad of ['{"v":2,"txns":[', 'null', '[]', 'not json at all', '', ' \n', '{"txns":[]}', '\uFFFD']) {
    it(`never publishes over ${JSON.stringify(bad.slice(0, 20))}`, () => {
      const plan = planSync(local, bad, NOW);
      expect(plan.reason).toBe('unreadable-remote');
      expect(plan.store).toEqual(local);
      expect(plan.save).toBe(false);
      expect(plan.publish).toBeNull();
    });
  }

  // A newer AcctMind wrote it: the rows are fine, this device is what is old.
  for (const newer of [
    `{"v":${STORE_VERSION + 1},"txns":[]}`,
    `{"txns":[],"v":${STORE_VERSION + 5}}`,
    `{"v":${STORE_VERSION + 1},"ledger":{}}`,
    `{"v":${STORE_VERSION + 1},"txns":[`,
  ]) {
    it(`never publishes over a newer file: ${newer}`, () => {
      const plan = planSync(local, newer, NOW);
      expect(plan.reason).toBe('newer-remote');
      expect(plan.store).toEqual(local);
      expect(plan.save).toBe(false);
      expect(plan.publish).toBeNull();
    });
  }

  it('takes in the readable rows of a partly damaged file, and never publishes over the rest', () => {
    const remote = { ...store([txn('theirs', 300)]), txns: [txn('theirs', 300), { id: 'odd', name: 'Odd', amount: 4.5 }] };
    const plan = planSync(local, JSON.stringify(remote), NOW);
    expect(plan.reason).toBe('partial-remote');
    expect(plan.unread).toBe(1);
    expect(plan.store.txns.map((t) => t.id)).toEqual(['a', 'theirs']);
    expect(plan.save).toBe(true);
    expect(plan.publish).toBeNull();
    // Taken in once: the same file again changes nothing.
    const again = planSync(plan.store, JSON.stringify(remote), NOW);
    expect(again.save).toBe(false);
    expect(again.publish).toBeNull();
  });

  it('a split it cannot read, and a list that is not one, also make the file partly read', () => {
    const odd = { ...txn('s', 300), splits: [{ category: null, amount: 1 }] };
    expect(planSync(local, JSON.stringify(store([odd])), NOW).reason).toBe('partial-remote');
    expect(planSync(local, JSON.stringify({ ...store([]), budgets: { x: 1 } }), NOW).reason).toBe('partial-remote');
  });

  it('a damaged account, category or line row in the file never touches what hangs from it here', () => {
    const line = { id: 'l1', name: 'Food', category: 'c1', budget: 0, needs: 0, snoozed: false, order: 0, created: 1, updated: 1 };
    const cat = { id: 'c1', name: 'Home', color: '#4c8bf0', order: 0, created: 1, updated: 1 };
    const mine: Store = { ...store([{ ...txn('a', 100), category: 'l1' }]), categories: [cat], lines: [line] };
    for (const key of ['accounts', 'categories', 'lines'] as const) {
      const damaged = { ...mine, [key]: mine[key].map(({ id }) => ({ id })) };
      const plan = planSync(mine, JSON.stringify(damaged), NOW);
      expect(plan.reason, key).toBe('partial-remote');
      expect(plan.store, key).toEqual({ ...mine, settings: [] });
    }
  });
});

describe('the loop settles', () => {
  it('two devices reach agreement and then go quiet', () => {
    // A real round: each has one record the other lacks.
    let phone = store([txn('p', 100, 'phone')]);
    let mac = store([txn('m', 200, 'mac')]);
    let cloud: string | null = null;

    // Six passes, alternating. The assertion is that it goes quiet, not just
    // that it converges — a converging loop that keeps publishing is still a
    // loop.
    const published: boolean[] = [];
    for (let i = 0; i < 6; i++) {
      const device = i % 2 === 0 ? phone : mac;
      const plan = planSync(device, cloud, NOW);
      if (plan.publish !== null) cloud = plan.publish;
      published.push(plan.publish !== null);
      if (i % 2 === 0) phone = plan.store; else mac = plan.store;
    }

    expect(phone.txns.map((t) => t.id).sort()).toEqual(['m', 'p']);
    expect(mac.txns.map((t) => t.id).sort()).toEqual(['m', 'p']);
    // The last two passes published nothing: the conversation ended.
    expect(published.slice(-2)).toEqual([false, false]);
  });

  it('a tombstone reaches the other device and stays dead', () => {
    // Timestamps NEAR now, deliberately. Written with small numbers this
    // failed, and correctly: prune drops a tombstone older than ninety days,
    // and `updated: 500` is 1970. Worth keeping in mind when writing any
    // fixture that survives a prune.
    const recent = NOW - 1000;
    const phone = store([txn('a', recent), txn('gone', recent)]);
    let cloud: string | null = serialize(phone);

    // The Mac deletes one.
    const macAfterDelete = store([txn('a', recent), txn('gone', NOW - 500, 'gone', true)]);
    const macPlan = planSync(macAfterDelete, cloud, NOW);
    cloud = macPlan.publish ?? cloud;

    // The phone hears about it.
    const phonePlan = planSync(phone, cloud, NOW);
    expect(phonePlan.save).toBe(true);
    expect(phonePlan.store.txns.find((t) => t.id === 'gone')?.deleted).toBe(true);

    // And the phone does NOT hand the record back on the next pass.
    const again = planSync(phonePlan.store, cloud, NOW);
    expect(again.publish).toBeNull();
  });
});
