/**
 * Which calendars close hours on the request page (the owner, 2026-12-30). The server's half is meetreq_choice in
 * app.php, pinned by server/tools/test.php: the two must read an absent, an empty and a dead choice alike.
 */
import { describe, expect, it } from 'vitest';
import { acceptCalendarId, busyCalendars, busyChoice, busyToggle } from '../src/meetreq';
import type { AnyRec, RequestBusy, Shared } from '../src/index';

const rec = (id: string, type: string, payload: object, deleted = false): AnyRec => ({ id, type, updated: 1, deleted, payload } as unknown as AnyRec);
const cal = (id: string, ord: string, deleted = false) => rec(id, 'calendar', { name: id, color: '#fff', ord }, deleted);
const prefs = (payload: object) => rec('prefs_calendar', 'pref', payload);
const mine = [cal('work', 'a'), cal('fun', 'b'), rec('feed', 'calsub', { name: 'Feed', url: 'https://example.com/a.ics', color: '#fff', ord: 'a' })];
const shared: Shared = { partner: 'sam', recs: [cal('both', 'a')], pulled: true };
const choice = (requestBusy: Partial<RequestBusy>, more: object = {}) => [...mine, prefs({ ...more, requestBusy })];

describe('the calendars that block requests', () => {
  it('lists mine, the partner\'s and the imported ones apart', () => {
    const c = busyCalendars(mine, shared);
    expect([c.mine, c.shared, c.subs].map((l) => l.map((r) => r.id))).toEqual([['work', 'fun'], ['both'], ['feed']]);
  });

  it('nothing chosen is every calendar of mine, hidden or not, and no other', () => {
    expect(busyChoice(mine, shared)).toEqual({ mine: ['work', 'fun'], shared: [], subs: [] });
    expect(busyChoice([...mine, prefs({ hidden: ['work'] })], shared).mine).toEqual(['work', 'fun']);
  });

  it('the first untick keeps the rest, and leaves the other prefs alone', () => {
    const put = busyToggle([...mine, prefs({ hidden: ['fun'], defaultCalendarId: 'work' })], 'mine', 'fun', shared);
    expect(put).toMatchObject({ id: 'prefs_calendar', payload: { hidden: ['fun'], defaultCalendarId: 'work', requestBusy: { mine: ['work'], shared: [], subs: [] } } });
  });

  it('ticks a partner\'s and an imported one', () => {
    const one = busyToggle(choice({ mine: ['work'] }), 'shared', 'both', shared);
    const two = busyToggle([...mine, one], 'subs', 'feed', shared);
    expect(two.payload.requestBusy).toEqual({ mine: ['work'], shared: ['both'], subs: ['feed'] });
  });

  it('none ticked is none, not all', () => {
    const last = busyToggle(choice({ mine: ['work'], shared: [], subs: [] }), 'mine', 'work', shared);
    expect(busyChoice([...mine, last], shared)).toEqual({ mine: [], shared: [], subs: [] });
  });

  it('unticking the last one left does not bring a deleted one\'s fallback back', () => {
    const last = busyToggle(choice({ mine: ['work', 'gone'], shared: [], subs: [] }), 'mine', 'work', shared);
    expect(last.payload.requestBusy).toEqual({ mine: [], shared: [], subs: [] });
  });

  it('a choice with nothing left of it is every calendar of mine again', () => {
    expect(busyChoice(choice({ mine: ['gone'], shared: ['gone'], subs: ['gone'] }), shared).mine).toEqual(['work', 'fun']);
  });

  it('a partner\'s is not taken for gone before their list has come', () => {
    const recs = choice({ mine: [], shared: ['both'], subs: [] });
    const waiting: Shared = { partner: 'sam', recs: [], pulled: false };
    expect(busyChoice(recs, waiting)).toEqual({ mine: [], shared: ['both'], subs: [] });
    expect(busyToggle(recs, 'mine', 'work', waiting).payload.requestBusy).toEqual({ mine: ['work'], shared: ['both'], subs: [] });
  });
});

describe('where an accepted request lands', () => {
  it('the default calendar while it blocks', () => {
    expect(acceptCalendarId(mine)).toBe('work');
    expect(acceptCalendarId([...mine, prefs({ defaultCalendarId: 'fun' })])).toBe('fun');
    expect(acceptCalendarId(choice({ mine: ['work', 'fun'] }, { defaultCalendarId: 'fun' }))).toBe('fun');
  });
  it('one that blocks when the default does not, or the hour would be offered again', () => {
    expect(acceptCalendarId(choice({ mine: ['fun'] }, { defaultCalendarId: 'work' }))).toBe('fun');
  });
  it('the default when none of mine is ticked, and nowhere without a calendar', () => {
    expect(acceptCalendarId(choice({ mine: [], subs: ['feed'] }, { defaultCalendarId: 'fun' }))).toBe('fun');
    expect(acceptCalendarId([])).toBeNull();
  });
});
