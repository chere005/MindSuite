/**
 * Carry-over is READ-TIME ONLY (I4): an overdue reminder sits on today because
 * dayItems puts it there when the day is drawn, never because something moved
 * its `due`. Nothing on the way in or out — normalize, the sync engine, the
 * local snapshot merge — may touch `due`, `done` or `repeat` of a late
 * reminder; only a tick (reminderToggle/remoteTick) or an edit does.
 */
import { describe, expect, it } from 'vitest';
import { dayItems } from '../src/day';
import { normalize, SUITE_SEEDS } from '../src/normalize';
import { SyncEngine, type SyncRequest, type SyncResponse } from '../src/sync';
import { mergeLocalInto, parseSnapshot } from '../src/localmerge';
import type { AnyRec, Rec } from '../src/types';
import { frozen } from './carryover-vectors';

const TODAY = '2026-12-18';
const late = (id: string, due: string, extra: Partial<Rec<'reminder'>['payload']> = {}): Rec<'reminder'> => ({
  id, type: 'reminder', updated: 1000,
  payload: { text: id, due, time: '09:15', done: false, repeat: null, folderId: 'f', sectionId: 's', indent: 0, ord: 'k', ...extra },
});
const account = (): AnyRec[] => [
  { id: 'f', type: 'folder', updated: 1000, payload: { name: 'Mine', color: '#123456', ord: 'V', app: 'reminders' } },
  { id: 's', type: 'section', updated: 1000, payload: { name: 'General', folderId: 'f', ord: 'V' } },
  late('old', '2021-12-18', { repeat: { n: 1, unit: 'week' }, ord: 'a0' }),
  late('yday', '2026-12-17'),
  late('ended', '2026-12-01', { repeat: { n: 1, unit: 'day', until: '2026-12-05' } }),
  late('doneLate', '2026-12-10', { done: true }),
] as AnyRec[];

const fields = (recs: readonly AnyRec[]) =>
  recs
    .filter((r): r is Rec<'reminder'> => r.type === 'reminder')
    .map((r) => JSON.stringify([r.id, r.payload.due, r.payload.time, r.payload.done, r.payload.repeat, r.payload.ord]))
    .sort();

function fakeServer() {
  const recs = new Map<string, AnyRec & { seq: number }>();
  let seq = 0;
  return async (req: SyncRequest): Promise<SyncResponse> => {
    for (const c of req.changes) {
      const cur = recs.get(c.id);
      if (!cur || c.updated > cur.updated) recs.set(c.id, { ...JSON.parse(JSON.stringify(c)), seq: ++seq });
    }
    const changes = [...recs.values()].filter((r) => r.seq > req.cursor).map(({ seq: _s, ...r }) => r as AnyRec);
    return { cursor: seq, changes };
  };
}

describe('carry-over is read-time only (I4)', () => {
  it('dayItems carries the late rows without writing to its (frozen) input', () => {
    const recs = frozen(account());
    const before = JSON.stringify(recs);
    const today = dayItems(recs, TODAY, TODAY).reminders.map((r) => [r.rec.id, r.overdue, r.late]);
    expect(today).toEqual([['old', true, true], ['ended', true, true], ['doneLate', false, true], ['yday', true, true]]);
    expect(JSON.stringify(recs)).toBe(before);
  });

  it('normalize edits no reminder, late or not', () => {
    const recs = account();
    const { added, edited } = normalize(recs, SUITE_SEEDS);
    expect(edited.filter((r) => r.type === 'reminder')).toEqual([]);
    expect(added.filter((r) => r.type === 'reminder')).toEqual([]);
    expect(fields(recs)).toEqual(fields(account()));
  });

  it('a sync round trip to a fresh device and back leaves due/done/repeat identical', async () => {
    const server = fakeServer();
    const a = new SyncEngine();
    for (const r of account()) a.put(r, 1000);
    await a.sync(server);
    const b = new SyncEngine();
    await b.sync(server);
    expect(fields(b.all())).toEqual(fields(account()));
    // An unrelated later write does not disturb the late rows.
    b.put({ ...account()[0]!, payload: { ...(account()[0] as Rec<'folder'>).payload, name: 'Renamed' } } as AnyRec, 5000);
    await b.sync(server);
    await a.sync(server);
    expect(fields(a.all())).toEqual(fields(account()));
    // The day after: still nothing written, and the rows are still carried.
    expect(a.hasPending()).toBe(false);
    expect(dayItems(a.all(), '2026-12-19', '2026-12-19').reminders.filter((r) => r.overdue).map((r) => r.rec.id).sort()).toEqual(['ended', 'old', 'yday']);
  });

  it('the local snapshot survives JSON and a merge into an account engine unchanged', () => {
    const a = new SyncEngine();
    for (const r of account()) a.put(r, 1000);
    const parsed = parseSnapshot(JSON.stringify(a.toSnapshot()));
    expect(parsed.kind).toBe('ok');
    const b = SyncEngine.fromSnapshot(parsed.kind === 'ok' ? parsed.snap : null);
    expect(fields(b.all())).toEqual(fields(account()));
    const c = new SyncEngine();
    mergeLocalInto(c, a.toSnapshot());
    expect(fields(c.all())).toEqual(fields(account()));
  });
});
