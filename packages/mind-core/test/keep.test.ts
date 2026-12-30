/**
 * The server keeps the other version of a clash for an app too old to do it (CalMind/server/lib/keep.php), by core's rules
 * and under core's id. spec/keep.json holds both to the same answers: this file and server/tools/test.php read it.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { conflictCopy, covers } from '../src/conflict';
import { KNOWS, knownKey } from '../src/fields';
import { KNOWN_BEFORE, SyncEngine, type SyncRequest, type SyncResponse } from '../src/sync';
import type { AnyRec } from '../src/types';

const read = <T>(name: string): T => JSON.parse(readFileSync(fileURLToPath(new URL(`../spec/${name}`, import.meta.url)), 'utf8')) as T;
type Case = { name: string; type: string; stands: object; other: object; covers: boolean; copy: { id: string; payload: object } };
const { cases } = read<{ cases: Case[] }>('keep.json');
const rec = (type: string, payload: object) => ({ id: 'r1', type, updated: 1, payload }) as unknown as AnyRec;

describe('the version kept beside another', () => {
  for (const c of cases) {
    it(c.name, () => {
      const copy = conflictCopy(rec(c.type, c.other));
      expect(covers(rec(c.type, c.stands), rec(c.type, c.other))).toBe(c.covers);
      expect({ id: copy.id, payload: copy.payload }).toEqual(c.copy);
    });
  }
});

describe('fields an older build does not know', () => {
  const spec = read<{ fieldsBefore: Record<string, string[]> }>('protocol.json');

  it('a build that does not say is taken at the contract\'s word', () => {
    expect(KNOWN_BEFORE).toBe(knownKey(spec.fieldsBefore));
    for (const [type, names] of Object.entries(spec.fieldsBefore)) expect(KNOWS[type], type).toEqual(expect.arrayContaining(names));
  });

  /** A server that shows a client its own write without the field it did not send, and everybody's record whole on a pull from 0. */
  const whole = { id: 'r1', type: 'reminder', updated: 5, payload: { text: 'call', due: null, time: null, done: false, repeat: null, folderId: 'f', sectionId: 's', indent: 0, ord: 'V', end: '09:30' } } as unknown as AnyRec;
  const bare = { ...whole, payload: Object.fromEntries(Object.entries(whole.payload).filter(([k]) => k !== 'end')) } as unknown as AnyRec;
  const server = (seen: SyncRequest[]) => async (req: SyncRequest): Promise<SyncResponse> => {
    seen.push(req);
    return { cursor: 9, changes: req.cursor === 0 ? [structuredClone(whole)] : [] };
  };

  it('after an update that knows more fields, everything is pulled once more', async () => {
    const e = SyncEngine.fromSnapshot({ cursor: 9, recs: [bare], dirty: [], knows: 'reminder:text' });
    const seen: SyncRequest[] = [];
    await e.sync(server(seen));
    expect((e.get('r1')!.payload as { end?: string }).end).toBe('09:30');
    await e.sync(server(seen));
    expect(seen.map((r) => r.cursor)).toEqual([0, 9, 9]);
    await SyncEngine.fromSnapshot(e.toSnapshot()).sync(server(seen));
    expect(seen.at(-1)!.cursor).toBe(9);
  });

  it('with an unsent edit, the edit and the field are both there', async () => {
    const e = SyncEngine.fromSnapshot({ cursor: 9, recs: [bare], dirty: [], knows: 'reminder:text' });
    e.put({ ...bare, payload: { ...bare.payload, text: 'call Mo' } } as AnyRec, 50);
    const seen: SyncRequest[] = [];
    await SyncEngine.fromSnapshot(e.toSnapshot()).sync(server(seen));
    expect(seen.at(-1)!.changes[0]!.payload).toMatchObject({ text: 'call Mo', end: '09:30' });
  });

  it('an unsent reminder from a build that dropped its end without knowing gets it back, and keeps an end of its own', async () => {
    const old = (p: object, id = 'r1') => ({ ...bare, id, updated: 60, payload: { ...bare.payload, ...p } }) as unknown as AnyRec;
    const seen: SyncRequest[] = [];
    await SyncEngine.fromSnapshot({ cursor: 9, recs: [old({ text: 'call Mo' })], dirty: ['r1'] }).sync(server(seen));
    expect(seen.at(-1)!.changes[0]!.payload).toMatchObject({ text: 'call Mo', end: '09:30' });
    await SyncEngine.fromSnapshot({ cursor: 9, recs: [old({ end: '10:00' })], dirty: ['r1'] }).sync(server(seen));
    expect(seen.at(-1)!.changes[0]!.payload).toMatchObject({ end: '10:00' });
    // Saved and opened again before it could sync, twice.
    let e2 = SyncEngine.fromSnapshot({ cursor: 9, recs: [old({ text: 'call Mo' })], dirty: ['r1'] });
    for (let i = 0; i < 2; i++) {
      await e2.sync(async () => { throw new Error('offline'); }).catch(() => {});
      e2 = SyncEngine.fromSnapshot(JSON.parse(JSON.stringify(e2.toSnapshot())));
    }
    await e2.sync(server(seen));
    expect(seen.at(-1)!.changes[0]!.payload).toMatchObject({ text: 'call Mo', end: '09:30' });
    expect(e2.toSnapshot()).not.toHaveProperty('bare');
    // Put away on another device meanwhile: its end is not carried into the folder this one lies in.
    const away = async (req: SyncRequest): Promise<SyncResponse> => {
      seen.push(req);
      return { cursor: 12, changes: req.cursor < 12 ? [{ ...whole, updated: 55, payload: { ...whole.payload, folderId: 'private' } } as unknown as AnyRec] : [] };
    };
    const apart = SyncEngine.fromSnapshot({ cursor: 9, recs: [old({ done: true })], dirty: ['r1'] });
    await apart.sync(away);
    for (const r of apart.all()) if ((r.payload as { folderId?: string }).folderId === 'f') expect(r.payload).not.toHaveProperty('end');
    expect(apart.all().some((r) => (r.payload as { end?: string }).end === '09:30')).toBe(true);
    // This build's own: an end taken away stays away.
    const e = SyncEngine.fromSnapshot({ ...new SyncEngine().toSnapshot(), cursor: 9, recs: [whole] });
    e.put(old({ text: 'no end' }));
    await SyncEngine.fromSnapshot(e.toSnapshot()).sync(server(seen));
    expect(seen.at(-1)!.changes[0]!.payload).not.toHaveProperty('end');
  });

  it('a store saved by this build is not pulled again', async () => {
    const seen: SyncRequest[] = [];
    await SyncEngine.fromSnapshot({ ...new SyncEngine().toSnapshot(), cursor: 9 }).sync(server(seen));
    expect(seen.map((r) => r.cursor)).toEqual([9]);
  });
});
