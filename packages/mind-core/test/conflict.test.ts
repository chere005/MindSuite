/**
 * Two devices change the same record before either has seen the other's change. Nothing written on either may vanish:
 * what does not clash is merged, and what does is kept beside it as a record of its own.
 *
 * The server here is app.php's rule (newest stamp, a tie with new content taken, a tail past the cursor), so it
 * overwrites as the real one does. With `merges` it is today's: what a push had not seen is handed back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SyncEngine, type Snapshot, type Transport } from '../src/sync';
import { OTHER_VERSION, conflictCopy, covers, mergeRecords, sameRecord, sharedEdit } from '../src/conflict';
import { noteFromRecipe, recipeFromNote } from '../src/recipe';
import type { AnyRec, Rec, RecType } from '../src/index';

function server(merges = true) {
  const rows = new Map<string, AnyRec & { seq: number }>();
  let seq = 0;
  /** PHP's round trip: an empty object comes back as an empty array. */
  const php = (v: unknown): unknown => Array.isArray(v) ? v.map(php) : v && typeof v === 'object'
    ? (Object.keys(v).length ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, php(x)])) : []) : v;
  const sync: Transport = async (req) => {
    const unseen: string[] = [];
    for (const c of req.changes) {
      const cur = rows.get(c.id);
      const incoming = { ...structuredClone(c), payload: php(c.payload) } as AnyRec;
      if (merges && cur && cur.seq > req.cursor && !sameRecord(cur, incoming)) { unseen.push(c.id); continue; }
      if (!cur || c.updated > cur.updated || (c.updated === cur.updated && !sameRecord(cur, incoming))) rows.set(c.id, { ...incoming, seq: ++seq });
    }
    return { cursor: seq, ...(merges ? { unseen } : {}), changes: [...rows.values()].filter((r) => r.seq > req.cursor).map(({ seq: _s, ...r }) => structuredClone(r) as AnyRec) };
  };
  return { sync, rows };
}

const note = (id: string, more: Partial<Rec<'note'>['payload']> = {}): Rec<'note'> => ({
  id, type: 'note', updated: 0,
  payload: { title: 'Pasta', body: 'boil water', date: null, folderId: 'f', sectionId: 's', ord: 'V', ...more },
});
const row = (id: string, more: Partial<Rec<'reminder'>['payload']> = {}): Rec<'reminder'> => ({
  id, type: 'reminder', updated: 0,
  payload: { text: '2 eggs', due: null, time: null, done: false, repeat: null, folderId: 'f', sectionId: 's', indent: 0, ord: 'V', ...more },
});
const notes = (e: SyncEngine) => e.all().filter((r): r is Rec<'note'> => r.type === 'note');
const change = <T extends RecType>(e: SyncEngine, id: string, more: Partial<Rec<T>['payload']>, now: number) => {
  const r = e.get(id) as Rec<T>;
  return e.put({ ...r, payload: { ...r.payload, ...more } } as AnyRec, now);
};
const reload = (e: SyncEngine) => SyncEngine.fromSnapshot(JSON.parse(JSON.stringify(e.toSnapshot())) as Snapshot);

/** Which server the pair syncs through: both, one after the other (the two describes at the end run on today's alone). */
let newServer = true;

/** Two devices holding the same synced records. */
async function pair(...recs: AnyRec[]) {
  const sv = server(newServer), a = new SyncEngine(), b = new SyncEngine();
  for (const r of recs) a.put(r, 1000);
  await a.sync(sv.sync);
  await b.sync(sv.sync);
  return { sv, a, b };
}
async function settle(sv: ReturnType<typeof server>, ...es: SyncEngine[]) {
  for (let i = 0; i < 3; i++) for (const e of es) await e.sync(sv.sync);
  const say = (e: SyncEngine) => e.all().map((r) => JSON.stringify([r.id, r.updated, conflictCopy(r).id])).sort();
  for (const e of es) {
    expect(e.hasPending()).toBe(false);
    expect(say(e), 'every device ends up holding the same').toEqual(say(es[0]!));
  }
}

for (const today of [true, false]) describe(today ? "with today's server" : 'with a server from before `merges`', () => {
beforeAll(() => { newServer = today; });
afterAll(() => { newServer = true; });

describe('changes that do not clash are both kept', () => {
  for (const later of ['the text', 'the date'] as const) {
    it(`text on one device, the date on another, ${later} being the later`, async () => {
      const { sv, a, b } = await pair(note('n'));
      change<'note'>(a, 'n', { body: 'boil water, then salt it' }, later === 'the text' ? 9000 : 2000);
      change<'note'>(b, 'n', { date: '2027-01-02' }, 5000);
      await b.sync(sv.sync);
      await settle(sv, a, b);
      expect(notes(b).map((n) => [n.payload.body, n.payload.date])).toEqual([['boil water, then salt it', '2027-01-02']]);
    });
  }

  it('still so when the app was closed and opened before it could send', async () => {
    const { sv, a, b } = await pair(note('n'));
    change<'note'>(a, 'n', { body: 'boil water, then salt it' }, 2000);
    change<'note'>(b, 'n', { date: '2027-01-02' }, 5000);
    await b.sync(sv.sync);
    const again = reload(a);
    await settle(sv, again, b);
    expect(notes(b).map((n) => [n.payload.body, n.payload.date])).toEqual([['boil water, then salt it', '2027-01-02']]);
  });

  it('a shopping row ticked here and reworded there', async () => {
    const { sv, a, b } = await pair(row('r'));
    change<'reminder'>(a, 'r', { done: true }, 9000);
    change<'reminder'>(b, 'r', { text: '3 eggs' }, 5000);
    await b.sync(sv.sync);
    await settle(sv, a, b);
    expect(a.all().map((r) => (r as Rec<'reminder'>).payload)).toMatchObject([{ text: '3 eggs', done: true }]);
  });

  it('settings: each device changed a different one, inside a map too', async () => {
    const pref: AnyRec = { id: 'prefs_notes', type: 'pref', updated: 0, payload: { hidden: ['x'], sharedColors: {}, folderModes: { p: 'all' } } };
    const { sv, a, b } = await pair(pref);
    change<'pref'>(a, 'prefs_notes', { hidden: ['x', 'y'], folderModes: { p: 'all', q: 'none' } }, 2000);
    change<'pref'>(b, 'prefs_notes', { hidden: [], theme: 'dawn', folderModes: { p: 'dated' } }, 5000);
    await b.sync(sv.sync);
    await settle(sv, a, b);
    expect(a.all()).toHaveLength(1);
    expect(a.get('prefs_notes')!.payload).toMatchObject({ hidden: ['y'], theme: 'dawn', folderModes: { p: 'dated', q: 'none' } });
  });

  it('a daily log card added on each device, and variants the same', async () => {
    const card = (id: string, food: string) => ({ id, date: '2027-01-01', food, exercise: '', mood: '' });
    const { sv, a, b } = await pair(note('n', { logCards: [card('1', 'soup')] }));
    change<'note'>(a, 'n', { logCards: [card('1', 'soup'), card('2', 'rice')] }, 2000);
    change<'note'>(b, 'n', { logCards: [card('1', 'soup and bread')], variants: [{ id: 'v', name: 'Spicy', sections: [] }] }, 5000);
    await b.sync(sv.sync);
    await settle(sv, a, b);
    expect(notes(a)).toHaveLength(1);
    expect(notes(a)[0]!.payload.logCards!.map((c) => c.food)).toEqual(['soup and bread', 'rice']);
    expect(notes(a)[0]!.payload.variants).toHaveLength(1);
  });

  it('a move keeps its folder and section together', async () => {
    const { sv, a, b } = await pair(note('n'));
    change<'note'>(a, 'n', { sectionId: 's2' }, 9000);
    change<'note'>(b, 'n', { folderId: 'f3', sectionId: 's3', body: 'moved' }, 5000);
    await b.sync(sv.sync);
    await settle(sv, a, b);
    expect(notes(a).map((n) => n.payload)).toMatchObject([{ folderId: 'f', sectionId: 's2', body: 'moved' }]);
  });
});

describe('writing that clashes is kept as a second record', () => {
  for (const [who, mine, theirs] of [['the unsent one older', 2000, 5000], ['the unsent one newer', 9000, 5000], ['the same stamp', 5000, 5000]] as const) {
    it(`both texts survive, ${who}`, async () => {
      const { sv, a, b } = await pair(note('n'));
      change<'note'>(a, 'n', { body: 'written on A' }, mine);
      change<'note'>(b, 'n', { body: 'written on B' }, theirs);
      await b.sync(sv.sync);
      await settle(sv, a, b);
      for (const e of [a, b]) {
        expect(notes(e).map((n) => n.payload.body).sort()).toEqual(['written on A', 'written on B']);
        expect(notes(e).map((n) => n.payload.title).sort()).toEqual(['Pasta', `Pasta ${OTHER_VERSION}`]);
      }
    });
  }

  it('two rewordings of a shopping row', async () => {
    const { sv, a, b } = await pair(row('r'));
    change<'reminder'>(a, 'r', { text: '3 eggs' }, 2000);
    change<'reminder'>(b, 'r', { text: '4 eggs' }, 5000);
    await b.sync(sv.sync);
    await settle(sv, a, b);
    expect(a.all().map((r) => (r as Rec<'reminder'>).payload.text).sort()).toEqual(['3 eggs', '4 eggs']);
  });

  it('after an update from a build that remembered no starting version, both are kept', async () => {
    const { sv, a, b } = await pair(note('n'));
    change<'note'>(a, 'n', { body: 'written on A' }, 2000);
    change<'note'>(b, 'n', { body: 'written on B' }, 5000);
    await b.sync(sv.sync);
    const { base: _b, sent: _s, ...old } = a.toSnapshot();
    const a2 = SyncEngine.fromSnapshot(old);
    await settle(sv, a2, b);
    expect(notes(b).map((n) => n.payload.body).sort()).toEqual(['written on A', 'written on B']);
  });

  it('two people typing in one note at once end with both texts, not a copy for every pause', async () => {
    const { sv, a, b } = await pair(note('n'));
    let seenA = a.get('n')!, seenB = b.get('n')!, textA = 'boil water', textB = 'boil water';
    for (let i = 0; i < 40; i++) {
      textA += ` a${i}`; textB += ` b${i}`;
      seenA = a.edit({ ...seenA, payload: { ...seenA.payload, body: textA } } as AnyRec, seenA, 2000 + i);
      seenB = b.edit({ ...seenB, payload: { ...seenB.payload, body: textB } } as AnyRec, seenB, 2000 + i);
      await a.sync(sv.sync);
      if (i % 3) await b.sync(sv.sync);
    }
    await settle(sv, a, b);
    const all = notes(a).map((n) => n.payload.body);
    expect(all).toContain(textA);
    expect(all).toContain(textB);
    expect(all.length).toBeLessThanOrEqual(3);
  });

  it('no copy of a text the other one holds whole', async () => {
    const { sv, a, b } = await pair(note('n'));
    change<'note'>(a, 'n', { body: 'boil water, salt it, wait' }, 2000);
    change<'note'>(b, 'n', { body: 'boil water, wait' }, 5000);
    await b.sync(sv.sync);
    await settle(sv, a, b);
    expect(notes(b).map((n) => n.payload.body)).toEqual(['boil water, salt it, wait']);
  });

  it('half a word in common is not the same text', async () => {
    const { sv, a, b } = await pair(row('r', { text: '2 cups' }));
    change<'reminder'>(a, 'r', { text: '11 cups' }, 2000);
    change<'reminder'>(b, 'r', { text: '1 cups' }, 5000);
    await b.sync(sv.sync);
    await settle(sv, a, b);
    expect(a.all().map((r) => (r as Rec<'reminder'>).payload.text).sort()).toEqual(['1 cups', '11 cups']);
  });

  it('a copy that was deleted stays deleted', async () => {
    const { sv, a, b } = await pair(note('n'));
    change<'note'>(a, 'n', { body: 'A' }, 2000);
    change<'note'>(b, 'n', { body: 'B' }, 5000);
    await b.sync(sv.sync);
    await settle(sv, a, b);
    const copy = notes(b).find((n) => n.id !== 'n')!;
    b.del(copy.id, 9000);
    await settle(sv, a, b);
    expect(notes(a).map((n) => n.payload.body)).toEqual(['A']);
  });
});

describe('no copy where there is nothing to keep', () => {
  it('the same words on both devices', async () => {
    const { sv, a, b } = await pair(note('n'));
    change<'note'>(a, 'n', { body: 'same' }, 2000);
    change<'note'>(b, 'n', { body: 'same' }, 5000);
    await b.sync(sv.sync);
    await settle(sv, a, b);
    expect(notes(a)).toHaveLength(1);
  });

  for (const how of ['kept running', 'was closed and opened'] as const) {
    it(`a push whose answer was lost, then more typing (the app ${how})`, async () => {
      const { sv, a, b } = await pair(note('n'));
      change<'note'>(a, 'n', { body: 'one' }, 2000);
      let calls = 0;
      await a.sync(async (req) => { const res = await sv.sync(req); if (++calls === 2) throw new Error('lost'); return res; }).catch(() => {});
      expect(calls).toBe(2);
      const again = how === 'kept running' ? a : reload(a);
      change<'note'>(again, 'n', { body: 'one two' }, 3000);
      await settle(sv, again, b);
      expect(notes(b).map((n) => n.payload.body)).toEqual(['one two']);
    });
  }

  it('typing while a push is in flight', async () => {
    const { sv, a, b } = await pair(note('n'));
    change<'note'>(a, 'n', { body: 'one' }, 2000);
    let typed = 0;
    await a.sync(async (req) => { const res = await sv.sync(req); if (req.changes.length && !typed++) change<'note'>(a, 'n', { body: 'one two' }, 2500); return res; });
    await settle(sv, a, b);
    expect(notes(b).map((n) => n.payload.body)).toEqual(['one two']);
  });

  it('one device after the other, each having seen the last', async () => {
    const { sv, a, b } = await pair(note('n'));
    for (let i = 0; i < 6; i++) {
      const e = i % 2 ? a : b;
      await e.sync(sv.sync);
      change<'note'>(e, 'n', { body: `turn ${i}` }, 2000 - i); // whatever the clocks say
      await e.sync(sv.sync);
    }
    await settle(sv, a, b);
    expect(notes(a).map((n) => n.payload.body)).toEqual(['turn 5']);
  });
});

describe('another device gets in between the pull and the push', () => {
  it('when its change is the later, it is merged in the same sync', async () => {
    const { sv, a, b } = await pair(note('n'));
    change<'note'>(a, 'n', { body: 'written on A' }, 2000);
    change<'note'>(b, 'n', { body: 'written on B' }, 5000);
    await a.sync(async (req) => { if (req.changes.length) await b.sync(sv.sync); return sv.sync(req); });
    expect(a.hasPending()).toBe(false);
    await settle(sv, a, b);
    expect(notes(b).map((n) => n.payload.body).sort()).toEqual(['written on A', 'written on B']);
  });
});

describe('delete against edit', () => {
  for (const [deleter, del, edit] of [['the later', 9000, 5000], ['the earlier', 2000, 5000]] as const) {
    for (const unsent of ['delete', 'edit'] as const) {
      it(`a rewritten recipe outlives a delete that had not seen it (${deleter}; the ${unsent} unsent)`, async () => {
        const { sv, a, b } = await pair(note('n'));
        const [d, w] = unsent === 'delete' ? [a, b] : [b, a];
        d.del('n', del);
        change<'note'>(w, 'n', { body: 'rewritten' }, edit);
        await b.sync(sv.sync);
        await settle(sv, a, b);
        expect(notes(a).map((n) => n.payload.body)).toEqual(['rewritten']);
      });
      it(`a row that was only ticked stays deleted (${deleter}; the ${unsent} unsent)`, async () => {
        const { sv, a, b } = await pair(row('r'));
        const [d, w] = unsent === 'delete' ? [a, b] : [b, a];
        d.del('r', del);
        change<'reminder'>(w, 'r', { done: true }, edit);
        await b.sync(sv.sync);
        await settle(sv, a, b);
        expect(a.all()).toEqual([]);
      });
    }
  }
});

describe('an open field whose record moved on under it (SyncEngine.edit)', () => {
  it('keeps what the other device wrote, and what is being typed', async () => {
    const { sv, a, b } = await pair(note('n'));
    let seen = a.get('n')!;
    const type = (body: string, now: number) => { seen = a.edit({ ...seen, payload: { ...seen.payload, body } } as AnyRec, seen, now); };
    type('half a sentence', 2000);
    await a.sync(sv.sync);
    await b.sync(sv.sync);
    change<'note'>(b, 'n', { body: 'from B', date: '2027-01-02' }, 5000);
    await b.sync(sv.sync);
    await a.sync(sv.sync);
    type('half a sentence, finished', 6000);
    type('half a sentence, finished.', 6001);
    await settle(sv, a, b);
    expect(notes(b).map((n) => [n.payload.body, n.payload.date]).sort()).toEqual([['from B', '2027-01-02'], ['half a sentence, finished.', '2027-01-02']]);
  });

  it('does not put back what another device changed in a part it did not touch', async () => {
    const { sv, a, b } = await pair(note('n'));
    let seen = a.get('n')!;
    const page = { ...seen.payload } as Rec<'note'>['payload']; // all the page shows, title and text, as it opened
    const save = (body: string, now: number) => { page.body = body; seen = a.edit({ ...seen, payload: { ...page } } as AnyRec, seen, now); };
    change<'note'>(b, 'n', { title: "Grandma's pasta" }, 2000);
    await b.sync(sv.sync);
    await a.sync(sv.sync);
    save('boil water, salt', 3000);
    save('boil water, salt, wait', 3001);
    await settle(sv, a, b);
    expect(notes(b).map((n) => [n.payload.title, n.payload.body])).toEqual([["Grandma's pasta", 'boil water, salt, wait']]);
  });

  it('typing back to where it began does not hand the field to the other version', async () => {
    const { sv, a, b } = await pair(note('n'));
    let seen = a.get('n')!;
    const type = (body: string, now: number) => { seen = a.edit({ ...seen, payload: { ...seen.payload, body } } as AnyRec, seen, now); };
    change<'note'>(b, 'n', { body: 'from B' }, 2000);
    await b.sync(sv.sync);
    await a.sync(sv.sync);
    for (const [i, t] of ['boil water!', 'boil water', 'boil water?'].entries()) type(t, 3000 + i);
    await settle(sv, a, b);
    const all = notes(b).map((n) => n.payload.body);
    expect(all).toContain('from B');
    expect(all).toContain('boil water?');
  });

  it('is an ordinary put when nothing moved', () => {
    const a = new SyncEngine();
    const seen = a.put(note('n'), 1000);
    a.edit({ ...seen, payload: { ...seen.payload, body: 'x' } } as AnyRec, seen, 2000);
    expect(notes(a).map((n) => [n.payload.body, n.updated])).toEqual([['x', 2000]]);
  });
});

describe('a snapshot read late (SyncEngine.recover)', () => {
  it('an unsent edit older than what this device has since is merged, not dropped', async () => {
    const { sv, a, b } = await pair(note('n'), note('m', { body: 'm' }));
    change<'note'>(a, 'n', { body: 'unsent on A' }, 2000);
    const held = a.toSnapshot();
    change<'note'>(b, 'n', { body: 'from B' }, 5000);
    await b.sync(sv.sync);
    const late = new SyncEngine();
    await late.sync(sv.sync);
    late.recover(held);
    await settle(sv, late, b);
    expect(notes(b).map((n) => n.payload.body).sort()).toEqual(['from B', 'm', 'unsent on A']);
  });

  it('an unsent delete in it, whatever its stamp, does not take what was written since', async () => {
    const { sv, a, b } = await pair(note('n'));
    a.put({ ...a.get('n')!, deleted: true } as AnyRec, 9000);
    const held = a.toSnapshot();
    change<'note'>(b, 'n', { body: 'from B' }, 5000);
    await b.sync(sv.sync);
    const late = new SyncEngine();
    await late.sync(sv.sync);
    late.recover(held);
    await settle(sv, late, b);
    for (const e of [late, b]) expect(notes(e).map((n) => n.payload.body)).toEqual(['from B']);
  });
});

describe('two tabs of one browser, and a phone', () => {
  /** Tab a and tab b of one device; the phone. */
  async function tabs() {
    const { sv, a, b: phone } = await pair(note('n'));
    return { sv, a, b: reload(a), phone };
  }

  it("the other tab takes the phone's change while this one is being typed in: both are kept", async () => {
    for (const phoneAt of [2500, 9000]) {
      const { sv, a, b, phone } = await tabs();
      change<'note'>(phone, 'n', { body: 'from the phone' }, phoneAt);
      await phone.sync(sv.sync);
      change<'note'>(b, 'n', { body: 'typed in b' }, 5000);
      await a.sync(sv.sync); // before it heard of what b was typing
      b.mergeSnapshot(a.toSnapshot());
      await settle(sv, b, phone);
      expect(notes(phone).map((n) => n.payload.body).sort()).toEqual(['from the phone', 'typed in b']);
    }
  });

  it('typing in one tab while the other pushes it makes no copy', async () => {
    for (const heard of [false, true]) {
      const { sv, a, b, phone } = await tabs();
      for (let i = 1; i <= 100; i++) {
        change<'note'>(b, 'n', { body: 'x'.repeat(i) }, 2000 + i);
        const shared = b.toSnapshot(); // every keystroke is saved
        if (i % 10) continue;
        a.mergeSnapshot(shared);
        await a.sync(sv.sync);
        if (heard) b.mergeSnapshot(a.toSnapshot());
        else if (i === 50) await b.sync(sv.sync);
      }
      await settle(sv, a, b, phone);
      expect(notes(phone).map((n) => n.payload.body)).toEqual(['x'.repeat(100)]);
    }
  });

  it('a tab that is behind changes nothing in one that is ahead', async () => {
    const { sv, a, b, phone } = await tabs();
    change<'note'>(phone, 'n', { body: 'from the phone' }, 2000);
    await phone.sync(sv.sync);
    await b.sync(sv.sync);
    change<'note'>(b, 'n', { body: 'from the phone, and more' }, 5000);
    b.mergeSnapshot(a.toSnapshot());
    await settle(sv, a, b, phone);
    expect(notes(phone).map((n) => n.payload.body)).toEqual(['from the phone, and more']);
  });
});

});

describe('two devices syncing at the same instant', () => {
  for (const [who, at] of [['the later', 2000], ['the earlier', 9000]] as const) {
    it(`neither text is lost when the other device's change is ${who}`, async () => {
      const { sv, a, b } = await pair(note('n'));
      change<'note'>(a, 'n', { body: 'shopping: milk' }, at);
      change<'note'>(b, 'n', { body: 'shopping: eggs' }, 5000);
      let raced = false;
      await b.sync(async (req) => {
        if (req.changes.length && !raced) { raced = true; await a.sync(sv.sync); }
        return sv.sync(req);
      });
      expect(raced).toBe(true);
      await settle(sv, a, b);
      expect(notes(a).map((n) => n.payload.body).sort()).toEqual(['shopping: eggs', 'shopping: milk']);
    });
  }

  it('another tab got there first with an older version of our own: ours is still sent', async () => {
    const { sv, a } = await pair(note('n'));
    change<'note'>(a, 'n', { body: 'one' }, 2000);
    const tab = reload(a);
    change<'note'>(a, 'n', { body: 'one two' }, 3000);
    let raced = false;
    await a.sync(async (req) => {
      if (req.changes.length && !raced) { raced = true; await tab.sync(sv.sync); }
      return sv.sync(req);
    });
    await settle(sv, a, tab);
    expect(notes(tab).map((n) => n.payload.body)).toEqual(['one two']);
  });
});

it('an unsent id with no record does not stop the rest', async () => {
  const sv = server();
  const e = SyncEngine.fromSnapshot({ cursor: 0, recs: [{ ...note('n'), updated: 5 }], dirty: ['ghost', 'n'] });
  await e.sync(sv.sync);
  expect([sv.rows.has('n'), e.hasPending()]).toEqual([true, false]);
});

it('a repeating reminder ticked on two devices is one reminder still', async () => {
  const { sv, a, b } = await pair(row('r', { text: 'vitamins', due: '2027-01-01', repeat: { n: 1, unit: 'day' } }));
  change<'reminder'>(a, 'r', { due: '2027-01-02' }, 2000);
  change<'reminder'>(b, 'r', { due: '2027-01-03' }, 5000);
  await b.sync(sv.sync);
  await settle(sv, a, b);
  expect(a.all().map((r) => (r as Rec<'reminder'>).payload.due)).toEqual(['2027-01-03']);
});

it('…and stays at the later day when the device that is behind ticks last', async () => {
  const { sv, a, b } = await pair(row('r', { text: 'vitamins', due: '2027-01-01', repeat: { n: 1, unit: 'day' } }));
  change<'reminder'>(a, 'r', { due: '2027-01-03' }, 2000);
  change<'reminder'>(b, 'r', { due: '2027-01-02' }, 5000);
  await b.sync(sv.sync);
  await settle(sv, a, b);
  for (const e of [a, b]) expect(e.all().map((r) => (r as Rec<'reminder'>).payload.due)).toEqual(['2027-01-03']);
});

describe('text made shorter stays shorter', () => {
  for (const [who, at] of [['the later', 9000], ['the earlier', 2000]] as const) {
    it(`when the other device only dated the note, and the cut is ${who} change`, async () => {
      const { sv, a, b } = await pair(note('n', { title: 'Soup', body: 'boil water then add salt' }));
      change<'note'>(a, 'n', { title: '', body: 'boil water' }, at);
      change<'note'>(b, 'n', { date: '2027-01-02' }, 5000);
      await b.sync(sv.sync);
      await settle(sv, a, b);
      for (const e of [a, b]) {
        expect(notes(e).map(({ payload: p }) => [p.title, p.body, p.date])).toEqual([['', 'boil water', '2027-01-02']]);
      }
    });
  }

  it('a row reworded shorter here and ticked there', async () => {
    const { sv, a, b } = await pair(row('r', { text: '2 eggs free range' }));
    change<'reminder'>(a, 'r', { text: '2 eggs' }, 2000);
    change<'reminder'>(b, 'r', { done: true }, 5000);
    await b.sync(sv.sync);
    await settle(sv, a, b);
    for (const e of [a, b]) expect(e.all().map((r) => { const p = (r as Rec<'reminder'>).payload; return [p.text, p.done]; })).toEqual([['2 eggs', true]]);
  });

  it('in a field that is open while the other device dates the note', async () => {
    const { sv, a, b } = await pair(note('n', { body: 'boil water then add salt' }));
    let seen = a.get('n')!;
    change<'note'>(b, 'n', { date: '2027-01-02' }, 2000);
    await b.sync(sv.sync);
    await a.sync(sv.sync);
    for (const [i, body] of ['boil water then add', 'boil water then', 'boil water then wait'].entries()) {
      seen = a.edit({ ...seen, payload: { ...seen.payload, body } } as AnyRec, seen, 3000 + i);
      expect((a.get('n') as Rec<'note'>).payload.body).toBe(body);
    }
    await settle(sv, a, b);
    expect(notes(b).map((n) => [n.payload.body, n.payload.date])).toEqual([['boil water then wait', '2027-01-02']]);
  });

  it('when the other device wrote on from the whole text: the cut stands, and the other text is kept beside it', async () => {
    const { sv, a, b } = await pair(note('n', { body: 'boil water then add salt' }));
    change<'note'>(a, 'n', { body: 'boil water' }, 2000);
    change<'note'>(b, 'n', { body: 'boil water then add salt and wait' }, 5000);
    await b.sync(sv.sync);
    await settle(sv, a, b);
    expect(notes(b).map((n) => n.payload.body).sort()).toEqual(['boil water', 'boil water then add salt and wait']);
  });
});

describe('a cut is never undone without a copy', () => {
  const at = (body: string, updated: number, title = 'Soup') => ({ ...note('n', { title, body }), updated });
  const said = (r: AnyRec | null) => (r as Rec<'note'> | null)?.payload.body;

  it('with no starting version known', () => {
    const { rec, lost } = mergeRecords(undefined, at('salt pepper', 2), at('salt pepper oil garlic', 3));
    expect([said(rec), said(lost)]).toEqual(['salt pepper', 'salt pepper oil garlic']);
  });

  it('when both cut, one of them further', () => {
    const { rec, lost } = mergeRecords(at('tea milk rice', 1), at('tea', 2), at('tea milk', 3));
    expect([said(rec), said(lost)]).toEqual(['tea', 'tea milk']);
  });

  it('a title cleared here and reworded there', () => {
    const { rec, lost } = mergeRecords(at('x', 1, 'Soup'), at('x', 2, ''), at('x', 3, 'Stew'));
    expect([(rec as Rec<'note'>).payload.title, (lost as Rec<'note'>).payload.title]).toEqual(['', 'Stew']);
  });

  it('cut twice, the answer to the first push lost, and only dated on the other device', async () => {
    const { sv, a, b } = await pair(note('n', { body: 'salt pepper oil' }));
    change<'note'>(a, 'n', { body: 'salt oil' }, 2000);
    await a.sync(async (req) => { const r = await sv.sync(req); if (req.changes.length) throw new Error('lost'); return r; }).catch(() => {});
    await b.sync(sv.sync);
    change<'note'>(b, 'n', { date: '2027-01-02' }, 5000);
    await b.sync(sv.sync);
    change<'note'>(a, 'n', { body: 'salt' }, 6000);
    await settle(sv, a, b);
    const n = (b.get('n') as Rec<'note'>).payload;
    expect([n.body, n.date]).toEqual(['salt', '2027-01-02']);
  });
});

it('a field only one side changed is exactly as that side left it, whatever the change', () => {
  const words = ['boil', 'water', 'then', 'add', 'salt', ''];
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const text = () => Array.from({ length: rnd(6) }, () => words[rnd(words.length)]).join(' ');
  for (let i = 0; i < 5000; i++) {
    const was = { title: text(), body: text() }, title = text(), body = text();
    const base = { ...note('n', was), updated: 1 };
    const mine = { ...note('n', { ...was, title }), updated: 2 + rnd(5) }, theirs = { ...note('n', { ...was, body }), updated: 2 + rnd(5) };
    const { rec, lost } = mergeRecords(base, mine, theirs);
    const p = (rec as Rec<'note'>).payload;
    expect([p.title, p.body, lost], JSON.stringify([was, title, body])).toEqual([title, body, null]);
  }
});

describe('sharing', () => {
  it('a folder un-shared on one device stays un-shared when the other shares another', () => {
    const share = (folders: string[], updated: number): AnyRec => ({ id: 'share', type: 'share', updated, payload: { partners: ['p'], calendars: [], folders, notefolders: [] } });
    const { rec } = mergeRecords(share(['a', 'b'], 1), share(['b'], 2), share(['a', 'b', 'c'], 3));
    expect((rec as Rec<'share'>).payload.folders.slice().sort()).toEqual(['b', 'c']);
  });
});

describe('every kind of record', () => {
  // One clash per type. A new type must be given its row here, and so a decision: is it written in, or only set?
  const kinds: Record<RecType, 'both kept' | 'the later wins'> = {
    note: 'both kept', reminder: 'both kept', event: 'both kept', folder: 'the later wins', section: 'the later wins',
    calendar: 'the later wins', habit: 'the later wins', habitsection: 'the later wins', tick: 'the later wins', pref: 'the later wins',
    share: 'the later wins', calsub: 'the later wins', meetreq: 'the later wins', meetavail: 'the later wins',
  };
  for (const [type, rule] of Object.entries(kinds)) {
    it(`${type}: ${rule}`, () => {
      const key = type === 'note' ? 'body' : 'text';
      const of = (v: string, updated: number) => ({ id: 'x', type, updated, payload: { title: 't', [key]: v } }) as unknown as AnyRec;
      const { rec, lost } = mergeRecords(of('0', 1), of('mine', 2), of('theirs', 3));
      const says = (r: AnyRec | null) => (r?.payload as unknown as Record<string, string> | undefined)?.[key];
      expect([says(rec), says(lost)]).toEqual(rule === 'both kept' ? ['mine', 'theirs'] : ['theirs', undefined]);
    });
  }
});

describe('nothing written is ever lost', () => {
  it('holds over 400 random walks of three devices that edit, move, delete, drop answers, restart and sync', async () => {
    let seed = 20261228;
    const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return Math.floor((seed / 0x80000000) * n); };
    for (let walk = 0; walk < 400; walk++) {
      const sv = server();
      const devices = [new SyncEngine(), new SyncEngine(), new SyncEngine()];
      const skew = [0, 500, -500];
      devices[0]!.put(note('n0', { body: '' }), 1000);
      devices[0]!.put(note('n1', { body: '' }), 1000);
      for (const d of devices) await d.sync(sv.sync);
      const written = new Set<string>();
      let clock = 2000;
      for (let step = 0; step < 24; step++) {
        const i = rnd(3), e = devices[i]!, live = notes(e), n = live[rnd(live.length)];
        const now = (clock += rnd(40)) + skew[i]!;
        const act = rnd(10);
        if (n && act < 4) {
          const word = `w${walk}_${step}.`;
          written.add(word);
          change<'note'>(e, n.id, { body: n.payload.body + word }, now);
        } else if (n && act === 4) change<'note'>(e, n.id, { date: `2027-01-0${1 + rnd(9)}` }, now);
        else if (n && act === 5) change<'note'>(e, n.id, { sectionId: `s${rnd(4)}` }, now);
        else if (n && act === 6 && rnd(3) === 0) {
          // Deleting is choosing to lose what this device can see, and only that.
          e.del(n.id, now);
          for (const w of n.payload.body.match(/w\d+_\d+\./g) ?? []) if (!notes(e).some((o) => o.payload.body.includes(w))) written.delete(w);
        } else if (act === 7) devices[i] = reload(e);
        else if (act === 8) {
          const drop = 1 + rnd(2);
          let calls = 0;
          await e.sync(async (req) => { const res = await sv.sync(req); if (++calls === drop) throw new Error('lost'); return res; }).catch(() => {});
        } else {
          // Now and then the others sync between this one's pull and its push.
          let others = rnd(3) === 0;
          await e.sync(async (req) => {
            if (others && req.changes.length) { others = false; for (const o of devices) if (o !== e) await o.sync(sv.sync); }
            return sv.sync(req);
          });
        }
      }
      await settle(sv, ...devices);
      const all = notes(devices[0]!).map((o) => o.payload.body).join('\n');
      for (const w of written) expect(all.includes(w), `walk ${walk}: ${w} is on no device`).toBe(true);
    }
  });
});

it("an event's end kept on a reminder stays whole when two devices change it", () => {
  const was = row('r', { due: '2027-01-02', time: '08:30' });
  const mine = { ...row('r', { due: '2027-01-02', time: '08:30', end: '09:30', endFrom: { date: '2027-01-02', time: '08:30' } }), updated: 5 };
  const theirs = { ...row('r', { due: '2027-01-02', time: '08:30', end: '11:00', endDate: '2027-01-04', endFrom: { date: '2027-01-02', time: '10:00' } }), updated: 9 };
  const { rec, lost } = mergeRecords(was, mine, theirs);
  const got = rec.payload as Rec<'reminder'>['payload'];
  expect([got.end, got.endDate, got.endFrom]).toEqual(['09:30', undefined, { date: '2027-01-02', time: '08:30' }]);
  expect(lost?.payload).toEqual(theirs.payload); // an end is writing too: the other one is kept
});

describe("a reminder's kept end goes with its day", () => {
  const ends = { end: '09:30', endDate: '2027-01-03', endFrom: { date: '2027-01-02', time: '08:30' } };
  const was = row('r', { due: '2027-01-02', time: '08:30', repeat: { n: 1, unit: 'week' }, ...ends });
  const with_ = (more: Partial<Rec<'reminder'>['payload']>, updated: number) => ({ ...was, updated, payload: { ...was.payload, ...more } }) as AnyRec;

  it('the day moved on one device and the end on the other: both are kept, neither mixed', () => {
    const mine = with_({ due: '2027-02-02', time: '10:00' }, 5), theirs = with_({ end: '11:00' }, 9);
    const { rec, lost } = mergeRecords(was, mine, theirs);
    expect([rec.payload, lost?.payload]).toEqual([mine.payload, theirs.payload]);
  });

  it('a repeat ticked on both devices makes no copy', () => {
    const { rec, lost } = mergeRecords(was, with_({ due: '2027-01-09' }, 5), with_({ due: '2027-01-16' }, 9));
    expect([(rec.payload as Rec<'reminder'>['payload']).due, lost]).toEqual(['2027-01-16', null]);
    expect(rec.payload).toMatchObject(ends);
  });
  it('a day somebody chose is not a tick: it stands, whichever device it came from and however late the tick', () => {
    const chosen = with_({ due: '2027-01-05' }, 5), ticked = with_({ due: '2027-01-09' }, 9);
    for (const [mine, theirs] of [[chosen, ticked], [ticked, chosen]] as const) {
      const { rec, lost } = mergeRecords(was, mine, theirs);
      expect([(rec.payload as Rec<'reminder'>['payload']).due, lost]).toEqual(['2027-01-05', null]);
    }
  });
  it('two days chosen are both kept', () => {
    const { rec, lost } = mergeRecords(was, with_({ due: '2027-01-05' }, 5), with_({ due: '2027-01-20' }, 9));
    expect([rec, lost].map((r) => (r!.payload as Rec<'reminder'>['payload']).due)).toEqual(['2027-01-05', '2027-01-20']);
  });
  it('two days chosen that fall on the repeat\'s own steps are both kept too; ticks made that day, or a day late, are ticks', () => {
    const daily = { ...was, payload: { ...was.payload, due: '2027-03-01', repeat: { n: 1, unit: 'day' } } } as AnyRec;
    const on = (due: string, when: string) => ({ ...daily, updated: Date.parse(when), payload: { ...daily.payload, due } }) as AnyRec;
    const due = (r: AnyRec | null) => (r?.payload as Rec<'reminder'>['payload'] | undefined)?.due;
    const both = mergeRecords(daily, on('2027-03-05', '2027-03-01T10:00:00Z'), on('2027-03-20', '2027-03-01T12:00:00Z'));
    expect([due(both.rec), due(both.lost)].sort()).toEqual(['2027-03-05', '2027-03-20']);
    const late = mergeRecords(daily, on('2027-03-02', '2027-03-01T10:00:00Z'), on('2027-03-09', '2027-03-08T12:00:00Z'));
    expect([due(late.rec), late.lost]).toEqual(['2027-03-09', null]);
    for (const updated of [0, 8.64e15, Number.MAX_SAFE_INTEGER]) expect(due(mergeRecords(daily, { ...on('2027-03-02', '2027-03-01T10:00:00Z'), updated }, on('2027-03-02', '2027-03-01T12:00:00Z')).rec)).toBe('2027-03-02');
    for (const updated of [0, 8.64e15, Number.MAX_SAFE_INTEGER]) expect(due(mergeRecords(daily, { ...on('2027-03-02', '2027-03-01T10:00:00Z'), updated }, on('2027-03-03', '2027-03-01T12:00:00Z')).rec)).toBe('2027-03-03');
  });
  it("a month's last day ticked twice, a step at a time, is still a tick", () => {
    const month = { ...was, payload: { ...was.payload, due: '2027-01-31', repeat: { n: 1, unit: 'month' } } } as AnyRec;
    const on = (due: string, updated: number) => ({ ...month, updated, payload: { ...month.payload, due } }) as AnyRec;
    const { rec, lost } = mergeRecords(month, on('2027-02-28', 5), on('2027-03-28', 9));
    expect([(rec.payload as Rec<'reminder'>['payload']).due, lost]).toEqual(['2027-03-28', null]);
  });
});

it("two writes from the open Recipe page keep another device's line (RecipeEditor.write)", async () => {
  const { sv, a, b } = await pair(note('n', { body: noteFromRecipe({ before: '', ingredients: ['2 eggs', '1 cup flour'], steps: ['Mix.'], after: '' }), recipe: true, noteType: 'recipe' }));
  let seen = a.get('n') as Rec<'note'>;
  const page = recipeFromNote(seen.payload.body); // the page's own copy, read once as it opened
  const write = (steps: string[], now: number) => {
    const body = noteFromRecipe({ ...page, steps });
    seen = a.edit({ ...seen, payload: { ...seen.payload, title: 'Pasta', body, recipe: true, noteType: 'recipe' } }, seen, now) as Rec<'note'>;
  };
  const theirs = noteFromRecipe({ ...page, ingredients: [...page.ingredients, 'a pinch of THEIR SALT'] });
  change<'note'>(b, 'n', { body: theirs, date: '2027-01-02' }, 2000);
  await b.sync(sv.sync);
  await a.sync(sv.sync);
  write(['Mix.', 'Rest.'], 3000);
  write(['Mix.', 'Rest.', 'Fry.'], 3001);
  await settle(sv, a, b);
  const all = notes(b).map((n) => n.payload.body);
  expect(all.some((t) => t.includes('THEIR SALT'))).toBe(true);
  expect(all.some((t) => t.includes('Fry.'))).toBe(true);
  expect(notes(b).every((n) => n.payload.date === '2027-01-02')).toBe(true);
});

describe('a daily log written on two devices', () => {
  const day = (food: string, mood = '') => note('n', { noteType: 'daily-log', logCards: [{ id: 'c', date: '2027-01-02', food, exercise: '', mood, graffirmations: '' }] });
  it('typing in one field of a day in turns makes no copy at every sync', async () => {
    const { sv, a, b } = await pair(day(''));
    let [seenA, seenB] = [a.get('n')!, b.get('n')!];
    let [textA, textB] = ['', ''];
    const type = (e: SyncEngine, seen: AnyRec, text: string, now: number) => e.edit({ ...seen, payload: { ...seen.payload, logCards: day(text).payload.logCards } } as AnyRec, seen, now);
    for (let i = 0; i < 6; i++) {
      seenA = type(a, seenA, textA += ` a${i}`, 2000 + i);
      seenB = type(b, seenB, textB += ` b${i}`, 2000 + i);
      await a.sync(sv.sync);
      await b.sync(sv.sync);
    }
    await settle(sv, a, b);
    const all = JSON.stringify(notes(a));
    expect([all.includes(textA), all.includes(textB)]).toEqual([true, true]);
    expect(notes(a).length).toBeLessThanOrEqual(3);
  });
  it('no copy of a day the other one holds whole, and one where a word is missing', () => {
    expect(covers(day('peasoup'), day('soup'))).toBe(false);
    expect(covers(day('soup and bread', 'fine'), day('soup', 'fine'))).toBe(true);
    expect(covers(day('soup and bread'), day('soup', 'fine'))).toBe(false);
    expect(covers(day('soup'), note('n', { noteType: 'daily-log', logCards: [...day('soup').payload.logCards!, { ...day('eggs').payload.logCards![0]!, id: 'd' }] }))).toBe(false);
  });
});

describe('a recipe note: above the recipe, the recipe and below it are separate writings', () => {
  const body = (before: string, ingredient: string, after: string) => noteFromRecipe({ before, ingredients: [ingredient], steps: ['Mix.'], after });
  const made = (text: string) => note('n', { body: text, recipe: true, noteType: 'recipe' });
  it('one device writes above it, another below it and in it: one note with all three', async () => {
    const { sv, a, b } = await pair(made(body('Sunday', '2 eggs', 'Serve warm')));
    change<'note'>(a, 'n', { body: body('Sunday lunch', '2 eggs', 'Serve warm') }, 2000);
    change<'note'>(b, 'n', { body: body('Sunday', '3 eggs', 'Serve cold') }, 3000);
    await b.sync(sv.sync);
    await settle(sv, a, b);
    expect(notes(a).map((n) => n.payload.body)).toEqual([body('Sunday lunch', '3 eggs', 'Serve cold')]);
  });
  it('both write above it: mine stays there, with their recipe, and their note is kept beside it', () => {
    const { rec, lost } = mergeRecords(made(body('', '2 eggs', '')), { ...made(body('mine', '2 eggs', '')), updated: 5 }, { ...made(body('theirs', '3 eggs', '')), updated: 9 });
    expect([rec, lost].map((r) => (r as Rec<'note'>).payload.body)).toEqual([body('mine', '3 eggs', ''), body('theirs', '3 eggs', '')]);
  });
});

describe("an edit in a partner's list (sharedEdit)", () => {
  const seen = { ...note('n'), updated: 100 };
  const to = (more: Partial<Rec<'note'>['payload']>, updated = seen.updated) => ({ ...seen, updated, payload: { ...seen.payload, ...more } }) as AnyRec;
  const says = (recs: AnyRec[]) => recs.map((r) => [(r as Rec<'note'>).payload.title, (r as Rec<'note'>).payload.body]);

  it('is sent as it is when nothing moved, and when the record is not there', () => {
    expect(sharedEdit(to({ body: 'x' }), seen, { ...seen, updated: 200 })).toEqual([to({ body: 'x' })]);
    expect(sharedEdit(to({ body: 'x' }), seen, undefined)).toEqual([to({ body: 'x' })]);
  });
  it('takes along what the partner changed elsewhere in it', () => {
    expect(says(sharedEdit(to({ title: 'Mine' }), seen, to({ body: 'theirs' }, 200)))).toEqual([['Mine', 'theirs']]);
  });
  it("keeps the partner's words beside mine where both wrote, and sends theirs first", () => {
    const sent = sharedEdit(to({ body: 'mine' }), seen, to({ body: 'theirs' }, 200));
    expect(says(sent)).toEqual([[`Pasta ${OTHER_VERSION}`, 'theirs'], ['Pasta', 'mine']]);
    expect(sent.map((r) => r.id === 'n')).toEqual([false, true]);
  });
  it('sends nothing when the list already says it', () => {
    expect(sharedEdit(to({ body: 'x' }), seen, to({ body: 'x' }, 200))).toEqual([]);
  });
  it('a copy of the other version that was deleted there is not made again, and a rewritten note is', () => {
    const copy = conflictCopy(to({ body: 'theirs' }, 200));
    expect(sharedEdit(copy, undefined, { ...copy, updated: 300, deleted: true } as AnyRec)).toEqual([]);
    expect(says(sharedEdit(to({ body: 'mine' }), seen, { ...seen, updated: 300, deleted: true }))).toEqual([['Pasta', 'mine']]);
  });
});
