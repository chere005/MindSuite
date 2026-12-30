/**
 * Every kind of record, with every field filled in, through every path that saves, sends, imports or copies it, and out the same. `FULL` names every
 * field, so a new one does not compile until it is here; the last test does the same for a new kind of record.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  applyDraft, applyImport, budgetCsv, csvCell, draftOf, duplicateTxn, mergeStores, parseDelimited, parseStore, peerLink, planImport, planSync, prune, readCsv, serialize,
  setCleared, sharedFile, toCsv, tombstone, touch, txnText, undoTo, withAmount,
} from '../src/index';
import type { Account, BudgetAmount, Category, Line, Setting, SharedRead, SplitPart, Store, Txn } from '../src/index';

const NOW = 2_000_000_000_000;
const TEXT = 'He said "5\' pipe", — $5 & €3, 50% <b>#tag</b>;\ttab 👩‍🍳 é\u0301 a\\b';
const at = { created: 5, updated: NOW - 1000 };
/** `deleted` is a tombstone's: such a record is checked on its own below. */
type Full<R> = Required<Omit<R, 'deleted'>>;
/** `Full` does not reach inside a list, so the parts of a split are spelled out here. */
const parts: Full<SplitPart>[] = [{ category: 'l1', amount: -1000 }, { category: null, amount: -50 }];

const account: Full<Account> = { id: 'a1', name: TEXT, color: '#ea5853', order: 1024, ...at };
const category: Full<Category> = { id: 'c1', name: TEXT, color: '#9e5ce0', order: 2048, ...at };
const line: Full<Line> = { id: 'l1', name: TEXT, category: 'c1', budget: 12345, needs: 6789, snoozed: true, order: 1024, ...at };
const filed: Full<Omit<Txn, 'splits'>> = {
  id: 't1', name: TEXT, description: `${TEXT} 2`, amount: -1050, date: '2026-08-20', account: 'a1', order: 3072, category: 'l1', categoryNeedsReview: true, cleared: true, ...at,
};
const split: Full<Omit<Txn, 'categoryNeedsReview'>> = {
  id: 't2', name: TEXT, description: TEXT, amount: -1050, date: '2026-08-21', account: 'a1', order: 4096, category: null, cleared: true,
  splits: parts, ...at,
};
const budget: Full<BudgetAmount> = { id: '2026-08:l1', set: '2026-08', line: 'l1', amount: 4321, ...at };
const setting: Full<Setting> = { id: 'budget-start', value: '2026-08', ...at };

const FULL: Required<Omit<Store, 'v'>> = {
  txns: [filed, split], accounts: [account], categories: [category], lines: [line], budgets: [budget], settings: [setting],
};
const KINDS = Object.keys(FULL) as (keyof typeof FULL)[];
const full = (): Store => ({ v: 4, ...structuredClone(FULL) });
const none = (): Store => ({ v: 4, txns: [], accounts: [], categories: [], lines: [], budgets: [], settings: [] });
const read = (text: string | null): Store => {
  const r = parseStore(text);
  if (!r.ok) throw new Error(r.error);
  expect([r.dropped, r.altered, r.unknown]).toEqual([0, 0, []]);
  return r.store;
};

/** Each path takes the ledger in and gives it back. Saving, the shared file, another device on the wifi and the CloudKit copy all carry `serialize`. */
const PATHS: Record<string, (s: Store) => Store | Promise<Store>> = {
  'saved and opened again': (s) => read(serialize(s)),
  'merged into a device with nothing': (s) => mergeStores(none(), read(serialize(s))),
  'merged with an older copy of itself': (s) => {
    const older = full();
    for (const k of KINDS) for (const r of older[k]!) { r.updated -= 500; if ('name' in r) r.name = 'old'; }
    return mergeStores(older, s);
  },
  'published to the shared file and read by another device': (s) => planSync(none(), planSync(s, null, NOW).publish, NOW).store,
  'through the shared file, edit and all': async (s) => {
    let disk: string | null = null;
    const on = async (mine: Store) => {
      let local = mine;
      await sharedFile({
        available: async () => true, read: async (): Promise<SharedRead> => (disk === null ? { kind: 'none' } : { kind: 'text', text: disk }),
        write: async (text, base) => { if (disk !== base) return 'moved'; disk = text; return 'ok'; }, current: () => local, merged: (x) => { local = x; },
        report: (p) => expect(p).toBeNull(), now: () => NOW,
      }).sync();
      return local;
    };
    await on(s);
    return on(none());
  },
  "from iCloud's second copy of the shared file": async (s) => {
    let local = none();
    let disk = serialize(none());
    let copies = [{ id: 'c', text: serialize(s) }];
    await sharedFile({
      available: async () => true, read: async () => ({ kind: 'text', text: disk, copies }), write: async (text) => { disk = text; return 'ok'; },
      settle: async () => { copies = []; }, current: () => local, merged: (x) => { local = x; }, report: (p) => expect(p).toBeNull(), now: () => NOW,
    }).sync();
    expect(copies).toEqual([]);
    return read(disk);
  },
  'over the wifi to another device': (s) => {
    let there = none();
    const other = peerLink({ current: () => there, merged: (x) => { there = x; }, send: () => true, report: (p) => expect(p).toEqual([]), now: () => NOW });
    peerLink({ current: () => s, merged: () => {}, send: (_, f) => { other.frame('a', f); return true; }, report: () => {}, now: () => NOW }).ready('b');
    return there;
  },
  'pruned': (s) => prune(s, NOW),
  'taken back by Undo': (s) => {
    const edited = { ...full(), txns: s.txns.map((t) => touch({ ...t, name: 'changed', amount: t.splits ? t.amount : 1 }, NOW)) };
    return undoTo(edited, s, NOW);
  },
};

describe('every kind of record comes out as it went in', () => {
  for (const [name, path] of Object.entries(PATHS)) {
    it(name, async () => {
      const out = await path(full());
      for (const k of KINDS) {
        const same = (r: object) => ({ ...r, updated: 0 }); // Undo is a new edit, so its clock moves on
        expect(out[k]!.map(same), k).toEqual(FULL[k].map(same));
      }
    });
  }

  it('a deleted one stays deleted, with what it held', () => {
    const s = full();
    for (const k of KINDS) (s as Record<string, unknown>)[k] = s[k]!.map((r) => tombstone(r, NOW));
    const out = mergeStores(full(), read(serialize(s)));
    for (const k of KINDS) for (const r of out[k]!) expect(r.deleted, k).toBe(true);
  });
});

describe('an edit or a copy keeps the fields it is not about', () => {
  const TXN: Record<string, (t: Txn) => { got: Txn; not: (keyof Txn)[] }> = {
    'opened in the editor and saved': (t) => ({ got: applyDraft(t, draftOf(t), NOW), not: ['updated'] }),
    'duplicated': (t) => ({ got: duplicateTxn(t, 'new', NOW), not: ['id', 'created', 'updated', 'order', 'cleared'] }), // a new purchase the bank has not seen
    'uncleared and cleared': (t) => ({ got: setCleared(setCleared(t, false, NOW), true, NOW), not: ['updated'] }),
    'given another amount and its own again': (t) => ({ got: withAmount(withAmount(t, -9999), t.amount), not: ['updated'] }),
  };
  for (const [name, run] of Object.entries(TXN)) {
    it(name, () => {
      for (const t of [filed, split] as Txn[]) {
        const { got, not } = run(structuredClone(t));
        for (const k of (Object.keys(t) as (keyof Txn)[]).filter((x) => !not.includes(x))) expect(got[k], `${t.id}.${k}`).toEqual(t[k]);
      }
    });
  }

  it('the bank settling a charge keeps its name, filing and split', () => {
    const s = full();
    const row = { date: '2026-08-25', description: split.description, amount: split.amount, cleared: true };
    const plan = { ...planImport(s, 'a1', [], 'add'), missing: [], updating: [{ txn: s.txns[1]!, row }] } as ReturnType<typeof planImport>;
    const got = applyImport(s, 'a1', plan, NOW).txns.find((t) => t.id === 't2')!;
    expect(got).toEqual({ ...split, date: '2026-08-25', updated: got.updated });
  });
});

describe('text that leaves the app', () => {
  it('a budget export reads back cell for cell', () => {
    const csv = budgetCsv([{ category: TEXT, line: `${TEXT}\nsecond line`, assigned: 12345, spent: -50, available: 0 }]);
    expect(parseDelimited(csv)[1]).toEqual([TEXT, `${TEXT}\nsecond line`, '123.45', '-0.50', '0.00']);
    expect(parseDelimited(toCsv([['a', TEXT]]))).toEqual([['a', TEXT]]);
  });
  it('a bank file is read whole or its rows are named', () => {
    const got = readCsv(`Date,Description,Amount\n08/20/2026,${csvCell(TEXT)},-10.50\nnot a date,x,1.00\n`);
    expect(got.rows.map((r) => [r.description, r.amount])).toEqual([[TEXT.replace(/\s+/g, ' '), -1050]]); // a bank pads its columns
    expect(got.problems).toHaveLength(1);
  });
  it('a copied transaction has its date, name, description and amount', () => {
    for (const part of [filed.date, filed.name, filed.description, '10.50']) expect(txnText(filed)).toContain(part);
  });
});

describe('names every kind there is, and every field of it', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/types.ts', import.meta.url)), 'utf8');
  /** A type's fields as types.ts declares them: [name, type]. */
  const declared = (type: string): [string, string][] => {
    const body = new RegExp(`export type ${type} = (?:Record_ & )?\\{([\\s\\S]*?)\\n\\};`).exec(src)![1]!.replace(/\/\*[\s\S]*?\*\//g, '');
    return [...body.matchAll(/^\s*(\w+)\??: ([^;]+);/gm)].map((m) => [m[1]!, m[2]!]);
  };
  const lists = declared('Store').filter(([, type]) => type.endsWith('[]'));
  it('kinds', () => { expect(lists.map(([k]) => k).sort()).toEqual([...KINDS].sort()); });
  for (const [kind, type] of [...lists, ['parts', 'SplitPart']] as [string, string][]) {
    it(type, () => {
      const rows: object[] = kind === 'parts' ? parts : FULL[kind as keyof typeof FULL];
      const want = [...(kind === 'parts' ? [] : declared('Record_')), ...declared(type.replace('[]', ''))].map(([k]) => k);
      expect([...new Set([...rows.flatMap((r) => Object.keys(r)), ...(kind === 'parts' ? [] : ['deleted'])])].sort()).toEqual(want.sort());
    });
  }
});
