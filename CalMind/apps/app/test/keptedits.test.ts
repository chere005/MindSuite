import { describe, expect, it } from 'vitest';
import { conflictCopy, sharedEdit, type AnyRec, type Rec } from '@calmind/core';
import type { Kv } from '../src/damagedcache';
import { asOwnNote, canSend, carriesWriting, dropKept, KeptEdits, keptKey, listName, readKept, recWords } from '../src/keptedits';

const SAM = keptKey('calmind', 'sam', 'x');

function device() {
  const at = new Map<string, string>(), refuse = { set: false, get: false, remove: false };
  const kv: Kv = {
    getItem: async (k) => { if (refuse.get) throw new Error('refused'); return at.get(k) ?? null; },
    // As on the web: written, or thrown, before it returns.
    setItem: (k, v) => { if (refuse.set) return Promise.reject(new Error('full')); at.set(k, v); return Promise.resolve(); },
    removeItem: async (k) => { if (refuse.remove) throw new Error('refused'); at.delete(k); },
    getAllKeys: async () => [...at.keys()],
  };
  let clock = 1000;
  const open = async (prefix = SAM) => { const k = new KeptEdits(prefix, kv, () => {}, () => clock); await k.load(); return k; };
  const later = (ms: number) => { clock += ms; };
  return { at, refuse, kv, open, later, stored: () => [...at.values()].map((v) => JSON.parse(v) as { rec: Rec<'note'>; from?: Rec<'note'> }) };
}
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const note = (body: string, more: Partial<Rec<'note'>['payload']> = {}, updated = 1): Rec<'note'> =>
  ({ id: 'n1', type: 'note', updated, payload: { title: 'plans', body, date: null, folderId: 'f', sectionId: 's', ord: 'a', ...more } });
const reminder = (more: Partial<Rec<'reminder'>['payload']> = {}): Rec<'reminder'> =>
  ({ id: 'r1', type: 'reminder', updated: 1, payload: { text: 'milk', due: '2026-12-29', time: null, done: false, repeat: null, folderId: 'f', sectionId: 's', indent: 0, ord: 'a', ...more } });
const bodies = (k: KeptEdits) => k.shown().map((e) => (e.rec as Rec<'note'>).payload.body);

describe('what is kept', () => {
  it('is what people write, and not a tick, a move, a delete or a copy of the partner\'s version', () => {
    expect(carriesWriting(note('new'), undefined)).toBe(true);
    expect(carriesWriting(note('b'), note('a'))).toBe(true);
    expect(carriesWriting(note('a'), note('a longer')), 'a cut too').toBe(true);
    expect(carriesWriting(reminder({ time: '09:00' }), reminder())).toBe(true);
    expect(carriesWriting(reminder({ done: true }), reminder())).toBe(false);
    expect(carriesWriting(note('a', { sectionId: 't', ord: 'b' }), note('a'))).toBe(false);
    expect(carriesWriting({ ...note('b'), deleted: true }, note('a'))).toBe(false);
    expect(carriesWriting(conflictCopy(note('theirs')), undefined)).toBe(false);
    expect(carriesWriting({ id: 's', type: 'section', updated: 1, payload: { name: 'x', folderId: 'f', ord: 'a' } }, undefined)).toBe(false);
  });
});

describe('from the write to its answer', () => {
  it('is on disk before made() returns, not shown while the answer is out, and gone once it landed', async () => {
    const d = device(), k = await d.open();
    const answer = k.made('p', { rec: note('mine'), from: note('a') }, 'Letters')!;
    expect(d.stored()).toHaveLength(1);
    expect(k.shown()).toEqual([]);
    expect(answer(true)).toBe(false);
    await settle();
    expect(d.at.size).toBe(0);
  });

  it('refused, it is kept and shown, and is still there for the next launch, which is told once', async () => {
    const d = device(), k = await d.open();
    expect(k.made('p', { rec: note('mine'), from: note('a') }, 'Letters')!(false, note('a'))).toBe(true);
    expect(k.shown()[0]).toMatchObject({ partner: 'p', list: 'Letters', unsaved: false, sending: false });
    expect(k.pulled('p', [note('a')]), 'its notice came with the refusal').toBe(false);
    const next = await d.open();
    expect(bodies(next)).toEqual(['mine']);
    expect(next.pulled('p', [note('a')])).toBe(true);
    next.told();
    await settle();
    expect((await d.open()).pulled('p', [note('a')])).toBe(false);
  });

  it('never answered because the app closed: kept, unless the list has it by then', async () => {
    const d = device();
    (await d.open()).made('p', { rec: note('mine'), from: note('a') });
    const next = await d.open();
    expect(bodies(next)).toEqual(['mine']);
    expect(next.pulled('p', [note('a')])).toBe(true);
    expect(next.pulled('p', [note('mine, and more')])).toBe(false);
    await settle();
    expect([next.shown(), d.at.size]).toEqual([[], 0]);
  });

  it('a refused cut, all of which their list still says, leaves nothing', async () => {
    const d = device(), k = await d.open();
    expect(k.made('p', { rec: note('one'), from: note('one two') })!(false, note('one two'))).toBe(false);
    await settle();
    expect(d.at.size).toBe(0);
  });

  it('several edits of one record are one entry: the latest words, the earliest version', async () => {
    const d = device(), k = await d.open();
    const a = k.made('p', { rec: note('b'), from: note('a') })!;
    const b = k.made('p', { rec: note('c'), from: note('a'), over: note('b') })!;
    expect(d.stored()).toMatchObject([{ rec: { payload: { body: 'c' } }, from: { payload: { body: 'a' } } }]);
    expect([a(false, note('a')), b(false, note('a'))]).toEqual([false, true]);
    expect(bodies(k)).toEqual(['c']);
  });

  it('the first of two landed and the second refused: the second is kept, made on the first', async () => {
    const d = device(), k = await d.open();
    const a = k.made('p', { rec: note('b'), from: note('a') })!, b = k.made('p', { rec: note('c'), from: note('b') })!;
    a(true); b(false, note('b'));
    expect(d.stored()).toMatchObject([{ rec: { payload: { body: 'c' } }, from: { payload: { body: 'b' } } }]);
  });

  it('words typed into the note opened afresh do not replace those kept from before', async () => {
    const d = device(), k = await d.open();
    k.made('p', { rec: note('first try'), from: note('a') })!(false, note('a'));
    d.later(5);
    k.made('p', { rec: note('second'), from: note('a') })!(false, note('a'));
    expect(bodies(k)).toEqual(['second', 'first try']);
    expect(d.at.size).toBe(2);
  });

  it('the same words written twice, as a closing window may, are one entry', async () => {
    const d = device(), k = await d.open();
    const a = k.made('p', { rec: note('mine'), from: note('a') })!, b = k.made('p', { rec: note('mine'), from: note('a') })!;
    expect(d.at.size).toBe(1);
    a(false, note('a')); b(false, note('a'));
    expect(bodies(k)).toEqual(['mine']);
  });

  it('sent again, it is shown as being sent, and stays when it is refused again', async () => {
    const d = device(), k = await d.open();
    k.made('p', { rec: note('mine'), from: note('a') })!(false, note('a'));
    const id = k.shown()[0]!.id, answer = k.again(id)!;
    expect(k.shown()[0]!.sending).toBe(true);
    expect(k.again(id), 'not twice at once').toBeNull();
    expect(answer(false, note('a'))).toBe(true);
    expect(k.shown()[0]!.sending).toBe(false);
    k.again(id)!(true);
    await settle();
    expect(d.at.size).toBe(0);
  });

  it('saved again over what they wrote meanwhile, both versions stand', () => {
    const [copy, mine] = sharedEdit(note('MINE'), note('first'), note('THEIRS', { title: 'plans for May' }, 9)) as Rec<'note'>[];
    expect([copy!.payload.body, mine!.payload.body, mine!.payload.title]).toEqual(['THEIRS', 'MINE', 'plans for May']);
  });
});

describe('storage', () => {
  it('that refuses is said, the words stay in memory, and they are stored once it takes them', async () => {
    const d = device(), k = await d.open();
    d.refuse.set = true;
    k.made('p', { rec: note('mine'), from: note('a') })!(false, note('a'));
    await settle();
    expect([k.unsaved(), k.shown()[0]!.unsaved, d.at.size]).toEqual([1, true, 0]);
    d.refuse.set = false;
    await k.saveAgain();
    expect([k.unsaved(), d.at.size]).toEqual([0, 1]);
  });

  it('that would not delete says so', async () => {
    const d = device(), k = await d.open();
    k.made('p', { rec: note('mine'), from: note('a') })!(false, note('a'));
    d.refuse.remove = true;
    expect(await k.remove(k.shown()[0]!.id)).toBe(false);
  });

  it('that would not be read at launch is read at the next pull', async () => {
    const d = device();
    (await d.open()).made('p', { rec: note('mine'), from: note('a') });
    d.refuse.get = true;
    const k = await d.open();
    expect(k.shown()).toEqual([]);
    d.refuse.get = false;
    k.pulled('p', [note('a')]);
    await settle();
    expect(bodies(k)).toEqual(['mine']);
  });

  it('an entry of a later version, or of no version, is neither shown nor deleted', async () => {
    const d = device(), odd = [JSON.stringify({ v: 2, id: 'z', partner: 'p', rec: note('later'), at: 1 }), '{{{', JSON.stringify({ v: 1, id: 'y', partner: 'p', rec: { id: 'q', type: 'poem', payload: {} }, at: 1 })];
    odd.forEach((v, i) => d.at.set(`${SAM}${'zyx'[i]}`, v));
    const k = await d.open();
    k.made('p', { rec: note('mine'), from: note('a') })!(true);
    k.pulled('p', [note('later')]);
    await settle();
    expect(k.shown()).toEqual([]);
    expect([...d.at.values()]).toEqual(odd);
    expect(readKept('z', null)).toBeNull();
  });

  it('is one account\'s: another never sees it, and only its own deletion takes it, whole', async () => {
    const d = device();
    (await d.open()).made('p', { rec: note('mine'), from: note('a') });
    for (const [user, tag] of [['sam2', 'x'], ['sa', 'x'], ['sam', 'x2']] as const) {
      const other = keptKey('calmind', user, tag);
      expect((await d.open(other)).shown()).toEqual([]);
      await dropKept(other, d.kv);
    }
    expect(d.at.size).toBe(1);
    d.at.set(`${SAM}later`, '{"v":9}');
    await dropKept(SAM, d.kv);
    expect(d.at.size).toBe(0);
  });

  it('after sign-out an answer that comes changes nothing, and nothing more is stored', async () => {
    const d = device(), k = await d.open();
    const answer = k.made('p', { rec: note('mine'), from: note('a') })!;
    k.close();
    expect(answer(false, note('a'))).toBe(false);
    expect(k.made('p', { rec: note('b'), from: note('a') })).toBeNull();
    await settle();
    expect(bodies(await d.open())).toEqual(['mine']);
  });
});

describe('two tabs', () => {
  it('neither drops the other\'s, and each sees what the other stored or removed', async () => {
    const d = device(), one = await d.open(), two = await d.open();
    one.made('p', { rec: note('from one'), from: note('a') })!(false, note('a'));
    two.made('p', { rec: note('from two'), from: note('a') })!(false, note('a'));
    expect(d.at.size).toBe(2);
    for (const [k, v] of d.at) { one.otherTab(k, v); two.otherTab(k, v); }
    expect([bodies(one).sort(), bodies(two).sort()]).toEqual([['from one', 'from two'], ['from one', 'from two']]);
    expect(two.pulled('p', [note('a')]), 'the other tab may only be waiting').toBe(false);
    const gone = two.shown().find((e) => (e.rec as Rec<'note'>).payload.body === 'from one')!.id;
    await two.remove(gone);
    one.otherTab(SAM + gone, null);
    expect(bodies(one)).toEqual(['from two']);
    expect(one.otherTab('calmind.snapshot.sam@x', '{}')).toBe(false);
  });

  it('one waiting for its answer here is stored again when another tab removed it and the answer is no', async () => {
    const d = device(), k = await d.open();
    const answer = k.made('p', { rec: note('mine'), from: note('a') })!, [key] = [...d.at.keys()];
    d.at.delete(key!);
    k.otherTab(key!, null);
    answer(false, note('a'));
    expect(d.at.size).toBe(1);
  });
});

describe('what the window offers', () => {
  const recs = [
    { id: 'f', type: 'folder', updated: 1, payload: { name: 'Notes', color: '#fff', ord: 'a', app: 'notes' } },
    { id: 's2', type: 'section', updated: 1, payload: { name: 'Later', folderId: 'f', ord: 'b' } },
    { id: 's', type: 'section', updated: 1, payload: { name: 'Letters', folderId: 'f', ord: 'a' } },
    { ...note('there'), id: 'there' },
  ] as AnyRec[];
  const kept = (rec: AnyRec) => ({ v: 1 as const, id: 'k', partner: 'p', rec, at: 1 });

  it('their list only while it is shared and holds the note or its section', () => {
    expect(listName(note('x'), recs)).toBe('Notes, Letters');
    expect(canSend(kept(note('x')), 'p', recs)).toBe(true);
    expect(canSend(kept(note('x')), 'q', recs)).toBe(false);
    expect(canSend(kept(note('x', { sectionId: 'gone' })), 'p', recs)).toBe(false);
    expect(canSend(kept(note('x', { sectionId: 'gone' })), 'p', [note('a')])).toBe(true);
  });

  it('all the words, and a note of my own without their files', () => {
    const document = { version: 1 as const, text: { bytes: 1, parts: [] }, attachments: [{ name: 'plan.pdf', mime: 'application/pdf', bytes: 1, parts: ['0'] }] };
    const log = note('intro', { date: '2026-12-29', document, noteType: 'daily-log', logCards: [{ id: 'c', date: '2026-12-29', food: 'soup', exercise: 'walk', mood: 'good' }] });
    const { name, text } = recWords(log);
    expect(name).toBe('plans');
    for (const part of ['2026-12-29', 'intro', 'soup', 'walk', 'good', 'plan.pdf']) expect(text).toContain(part);
    const own = asOwnNote(log, recs)!;
    expect(own.payload).toMatchObject({ title: 'plans', body: 'intro', sectionId: 's', folderId: 'f', logCards: [{ food: 'soup' }] });
    expect(own.payload.document).toBeUndefined();
    expect(own.payload.ord < 'a' && own.id !== log.id).toBe(true);
    expect(asOwnNote(reminder({ time: '09:00' }), recs)!.payload).toMatchObject({ title: 'milk', date: '2026-12-29', body: '9am' });
    expect(asOwnNote(log, [])).toBeNull();
  });
});
