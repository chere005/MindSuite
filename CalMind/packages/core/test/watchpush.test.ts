/** The watch/widget push dedupe and the complication gate (src/watchpush.ts), over core's real watchFeed. */
import { describe, it, expect } from 'vitest';
import { normalize, watchFeed, type AnyRec } from '../src';
import { owedTag, planWatchPush, watchPushKey } from '../src/watchpush';

function store(): AnyRec[] {
  const recs: AnyRec[] = [];
  const { added } = normalize(recs);
  return [...recs, ...added];
}
const event = (id: string, date: string, text: string): AnyRec => ({
  id, type: 'event', updated: 1,
  payload: { text, date, time: '09:00', calendarId: 'c1', repeat: null, ord: 'a' },
} as unknown as AnyRec);
const reminder = (id: string, text: string, folderId: string, sectionId: string): AnyRec => ({
  id, type: 'reminder', updated: 1,
  payload: { text, due: null, time: null, done: false, repeat: null, folderId, sectionId, indent: 0, ord: 'a' },
} as unknown as AnyRec);

describe('watch push plan', () => {
  const base = store();
  const today = '2026-12-18';
  const key = (recs: AnyRec[], day = today) => watchPushKey(watchFeed(recs, day) as never);

  it('the first push of a process always goes, face included', () => {
    expect(planWatchPush(null, key(base))).toEqual({ send: true, complication: true });
  });

  it('a refresh that changed nothing pushes nothing (the 30 s poll, a keystroke in a note)', () => {
    expect(planWatchPush(key(base), key(structuredClone(base)))).toEqual({ send: false, complication: false });
  });

  it('a reminder added elsewhere pushes the list but leaves the face alone (it draws events)', () => {
    const sec = base.find((r) => r.type === 'section')!;
    const withRem = [...base, reminder('r1', 'buy milk', (sec.payload as { folderId: string }).folderId, sec.id)];
    expect(planWatchPush(key(base), key(withRem))).toEqual({ send: true, complication: false });
  });

  it('an event added elsewhere pushes and wakes the face', () => {
    expect(planWatchPush(key(base), key([...base, event('e1', today, 'dentist')]))).toEqual({ send: true, complication: true });
  });

  it('midnight pushes when the feed changes with the day (today\'s event leaves), and only then', () => {
    const recs = [...base, event('e1', today, 'today')];
    expect(planWatchPush(key(recs), key(recs, '2026-12-19'))).toEqual({ send: true, complication: true });
    const later = [...base, event('e2', '2026-12-25', 'later')];
    expect(planWatchPush(key(later), key(later, '2026-12-19')).send).toBe(key(later).json !== key(later, '2026-12-19').json);
  });
});

describe('the stamps the widget chooses by (HomeWidget.swift pickSource)', () => {
  const base = store();
  const today = '2026-12-18';
  const stamped = (dirty: boolean, at: number) => watchPushKey({ ...watchFeed(base, today), dirty, at } as never);

  it('a new `at` alone is the same feed: no push', () => {
    expect(planWatchPush(stamped(false, 1000), stamped(false, 2000))).toEqual({ send: false, complication: false });
  });

  it('dirty to clean (the sync landed) is a push, so the widget weighs the fresh `at`', () => {
    expect(planWatchPush(stamped(true, 1000), stamped(false, 2000))).toEqual({ send: true, complication: false });
    expect(planWatchPush(stamped(false, 1000), stamped(true, 2000)).send).toBe(true);
  });

  it('what is sent still carries `at`', () => {
    expect(JSON.parse(stamped(false, 1234).json).at).toBe(1234);
  });
});

describe('owedTag: which edits are owed is part of the push', () => {
  const base = store();
  const today = '2026-12-18';
  const pushed = (owed: { id: string; updated: number }[]) =>
    watchPushKey({ ...watchFeed(base, today), dirty: owed.length > 0, owed: owedTag(owed), at: 1 } as never);
  const x = { id: 'x', updated: 5 };
  const y = { id: 'y', updated: 7 };

  it('one of two owed edits landing is a push, though `dirty` stays true and the drawn feed is the same', () => {
    expect(planWatchPush(pushed([x, y]), pushed([y]))).toEqual({ send: true, complication: false });
  });

  it('a newer stamp on the same record is a new tag; the order of the list is not', () => {
    expect(owedTag([x])).not.toBe(owedTag([{ id: 'x', updated: 6 }]));
    expect(owedTag([x, y])).toBe(owedTag([y, x]));
    expect(planWatchPush(pushed([x, y]), pushed([y, x])).send).toBe(false);
  });
});
