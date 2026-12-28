/** The wide Calendar's sidebar navigator (src/eventsahead.ts). */
import { describe, expect, it } from 'vitest';
import { aheadByCalendar, aheadByWeek, aheadWhen, eventsAhead, type AheadGroup } from '../src/eventsahead';
import { dayItems } from '../src/day';
import type { AnyRec, Rec } from '../src/types';

const cal = (id: string, extra: object = {}) => ({ id, type: 'calendar', updated: 1, payload: { name: id.toUpperCase(), color: `#${id}`, ord: 'a' }, ...extra }) as unknown as Rec<'calendar'>;
const event = (id: string, date: string, more: object = {}, extra: object = {}) =>
  ({ id, type: 'event', updated: 1, payload: { text: id, date, time: null, repeat: null, calendarId: 'c1', ord: id, ...more }, ...extra }) as unknown as AnyRec;
const every = (n: number, unit: string, until?: string) => ({ repeat: { n, unit, ...(until ? { until } : {}) } });
const [c1, c2] = [cal('c1'), cal('c2')];
const ahead = (recs: AnyRec[], today: string, calendars = [c1, c2]) => eventsAhead([{ recs, calendars }], today);
const said = (groups: AheadGroup[]) => groups.map((g) => [g.name, ...g.rows.map((r) => `${r.title} ${r.when}`)]);
const weeks = (recs: AnyRec[], today: string) => said(aheadByWeek(ahead(recs, today).events, today));

// A Tuesday; its week ends on Saturday the 9th.
const TODAY = '2027-01-05';

describe('eventsAhead', () => {
  it('is what is not over before today, by day, then time, then the list\'s order', () => {
    const recs = [event('b', '2027-01-08'), event('late', '2027-01-08', { time: '17:00' }), event('early', '2027-01-08', { time: '09:00' }), event('a', '2027-01-08'),
      event('past', '2027-01-04'), event('today', TODAY), event('gone', '2027-01-09', {}, { deleted: true }), event('nodate', '')];
    expect(ahead(recs, TODAY).events.map((e) => e.key)).toEqual(['today', 'a', 'b', 'early', 'late']);
  });
  it('leaves out what is on a calendar that is not shown', () => {
    const recs = [event('on', TODAY), event('off', TODAY, { calendarId: 'c2' }), event('lost', TODAY, { calendarId: 'nowhere' })];
    expect(ahead(recs, TODAY, [c1]).events.map((e) => e.key)).toEqual(['on']);
    expect(ahead(recs, TODAY).events.map((e) => [e.key, e.color, e.calendar])).toEqual([['off', '#c2', 'c2'], ['on', '#c1', 'c1']]);
  });
  it('keeps an event that is running, to its last day, and goes to today for it', () => {
    const trip = [event('trip', '2027-01-02', { endDate: '2027-01-06' })];
    expect(ahead(trip, TODAY).events[0]).toMatchObject({ date: '2027-01-02', endDate: '2027-01-06', day: TODAY });
    expect(ahead(trip, '2027-01-06').events).toHaveLength(1);
    expect(ahead(trip, '2027-01-07').events).toEqual([]);
    expect(ahead(trip, '2027-01-01').events[0]!.day, 'before it starts, its first day').toBe('2027-01-02');
  });
  it('lists a repeating event once, at its next day: today itself, its very first, or none when it has ended', () => {
    const next = (p: object, date = '2026-12-01', today = TODAY) => ahead([event('r', date, p)], today).events.map((e) => [e.date, e.repeats]);
    expect(next(every(1, 'week'))).toEqual([[TODAY, true]]);
    expect(next(every(1, 'week'), '2026-12-02')).toEqual([['2027-01-06', true]]);
    expect(next(every(1, 'month'), '2027-03-31')).toEqual([['2027-03-31', true]]);
    expect(next(every(1, 'week', '2027-01-04'))).toEqual([]);
    expect(next(every(1, 'week', TODAY))).toEqual([[TODAY, true]]);
    expect(next(every(1, 'day'), '1999-01-01')).toEqual([[TODAY, true]]);
    expect(next(every(0, 'week')), 'a rule that never moves is one event, and it is over').toEqual([]);
    expect(next(every(0, 'week'), TODAY)).toEqual([[TODAY, false]]);
  });
  it('a repeating event of several days is at the one that is running', () => {
    const [e] = ahead([event('camp', '2026-12-05', { endDate: '2026-12-07', ...every(1, 'month') })], '2027-01-06').events;
    expect(e).toMatchObject({ date: '2027-01-05', endDate: '2027-01-07', day: '2027-01-06' });
    expect(ahead([event('camp', '2026-12-05', { endDate: '2026-12-07', ...every(1, 'month') })], '2027-01-08').events[0]!.date).toBe('2027-02-05');
  });
  it('an end date as long as the step is the end of the series, as the grid reads it', () => {
    const recs = [event('standup', '2026-12-01', { endDate: '2027-01-20', ...every(1, 'week') })];
    expect(ahead(recs, TODAY).events[0]).toMatchObject({ date: TODAY, endDate: null });
    expect(ahead(recs, '2027-01-20').events).toEqual([]);
  });
  it('agrees with the calendar: the day it goes to has the event on it, and no earlier one from today has', () => {
    const units = ['day', 'week', 'month', 'year'];
    for (let i = 0; i < 240; i++) {
      const start = `20${25 + (i % 3)}-${String((i * 5) % 12 + 1).padStart(2, '0')}-${String((i * 7) % 28 + 1).padStart(2, '0')}`;
      const end = i % 4 === 0 ? { endDate: `${start.slice(0, 8)}${String(Math.min(28, Number(start.slice(8)) + 3)).padStart(2, '0')}` } : {};
      const e = event('x', start, { ...end, ...(i % 5 === 0 ? {} : every((i % 3) + 1, units[i % 4]!, i % 7 === 0 ? '2027-06-01' : undefined)) });
      const on = (d: string) => dayItems([e], d, TODAY).events.length > 0;
      const found = ahead([e], TODAY).events[0];
      const days = Array.from({ length: 60 }, (_, n) => new Date(Date.UTC(2027, 0, 5 + n)).toISOString().slice(0, 10));
      const first = days.find(on);
      if (first) expect(found?.day, JSON.stringify(e.payload)).toBe(first);
      else if (found) { expect(on(found.day)).toBe(true); expect(found.day > days.at(-1)!).toBe(true); }
    }
  });
  it('a store that is not mine keeps its own calendars, even under the same id', () => {
    const { events, calendars } = eventsAhead([{ recs: [event('mine', TODAY)], calendars: [c1] }, { recs: [event('theirs', TODAY)], calendars: [c1], prefix: 'sh:', from: 'Sam' }], TODAY);
    expect(calendars).toEqual([{ key: 'c1', name: 'C1', color: '#c1' }, { key: 'sh:c1', name: 'C1', color: '#c1', from: 'Sam' }]);
    expect(aheadByCalendar(events, calendars, TODAY).map((g) => [g.key, g.from, g.rows.map((r) => r.key)])).toEqual([['cal:c1', undefined, ['mine']], ['cal:sh:c1', 'Sam', ['theirs']]]);
  });
});

describe('aheadWhen', () => {
  const when = (date: string, endDate: string | null = null, year = false) => aheadWhen({ date, endDate }, TODAY, year);
  it('says today, a weekday within the week, then the date', () => {
    expect([TODAY, '2027-01-06', '2027-01-11', '2027-01-12'].map((d) => when(d))).toEqual(['Today', 'Wed', 'Mon', 'Jan 12']);
  });
  it('says both ends of several days, and the second month when there is one', () => {
    expect(when('2027-01-15', '2027-01-18')).toBe('Jan 15–18');
    expect(when('2027-01-30', '2027-02-02')).toBe('Jan 30–Feb 2');
    expect(when('2027-12-30', '2028-01-02')).toBe('Dec 30–Jan 2');
    expect(when('2027-01-04', '2027-01-06'), 'already running').toBe('Jan 4–6');
  });
  it('says the year only when asked, and only a year off', () => {
    expect([when('2027-12-31', null, true), when('2028-01-01', null, true), when('2028-01-01')]).toEqual(['Dec 31', 'Jan 1, 2028', 'Jan 1']);
    expect(when('2028-01-15', '2028-01-18', true)).toBe('Jan 15–18, 2028');
  });
});

describe('aheadByWeek', () => {
  it('is this week, next week, the rest of that month, the months after it, and last what repeats', () => {
    const recs = [event('sat', '2027-01-09'), event('sun', '2027-01-10'), event('sat2', '2027-01-16'), event('sun2', '2027-01-17'), event('end', '2027-01-31'),
      event('feb', '2027-02-01'), event('dec', '2027-12-31'), event('far', '2028-01-01'), event('off', '2027-01-30', { endDate: '2027-02-02' }),
      event('gym', '2026-12-31', every(1, 'week')), event('rent', '2026-02-01', every(1, 'month')), event('trip', '2027-01-01', { endDate: '2027-01-05' })];
    expect(weeks(recs, TODAY)).toEqual([
      ['This week', 'trip Jan 1–5', 'sat Sat'],
      ['Next week', 'sun Sun', 'sat2 Jan 16'],
      ['Later in January', 'sun2 Jan 17', 'off Jan 30–Feb 2', 'end Jan 31'],
      ['February', 'feb Feb 1'],
      ['December', 'dec Dec 31'],
      ['January 2028', 'far Jan 1'],
      ['Repeating', 'gym Thu', 'rent Feb 1'],
    ]);
  });
  it('draws no group with nothing in it', () => {
    expect(aheadByWeek([], TODAY)).toEqual([]);
    expect(weeks([event('gym', TODAY, every(1, 'week'))], TODAY)).toEqual([['Repeating', 'gym Today']]);
  });
  it('a Sunday begins its week and a Saturday ends it', () => {
    const recs = [event('a', '2027-01-09'), event('b', '2027-01-10'), event('c', '2027-01-17')];
    expect(weeks(recs, '2027-01-09').map((g) => g[0])).toEqual(['This week', 'Next week', 'Later in January']);
    expect(weeks(recs, '2027-01-10')).toEqual([['This week', 'b Today'], ['Next week', 'c Jan 17']]);
  });
  it('"later in" is said only of a month the two weeks have entered', () => {
    // Tuesday January 19: next week ends on the 30th, so January still has its 31st. Two weeks on, February is whole.
    expect(weeks([event('a', '2027-01-31'), event('b', '2027-02-20')], '2027-01-19')).toEqual([['Later in January', 'a Jan 31'], ['February', 'b Feb 20']]);
    expect(weeks([event('b', '2027-02-20')], '2027-01-26')).toEqual([['Later in February', 'b Feb 20']]);
    // August 1, 2027 is a Sunday.
    expect(weeks([event('c', '2027-08-20')], '2027-07-20')).toEqual([['August', 'c Aug 20']]);
  });
  it('each group knows the day it begins, never one behind, and keeps its key as the weeks pass', () => {
    const groups = (today: string) => aheadByWeek(ahead([event('a', TODAY), event('b', '2027-01-12'), event('c', '2027-01-20'), event('d', '2027-02-20'), event('e', '2027-03-01', every(1, 'year'))], today).events, today).map((g) => [g.key, g.day]);
    expect(groups(TODAY)).toEqual([['week:this', TODAY], ['week:next', '2027-01-10'], ['month:2027-01', '2027-01-17'], ['month:2027-02', '2027-02-01'], ['repeating', null]]);
    expect(groups('2027-02-02')).toEqual([['month:2027-02', '2027-02-14'], ['repeating', null]]);
  });
});

describe('aheadByCalendar', () => {
  it('is a group a calendar in the order given, by day, what repeats among the rest; an empty one is left out', () => {
    const recs = [event('b', '2027-01-20', { calendarId: 'c2' }), event('gym', '2026-12-31', { calendarId: 'c2', ...every(1, 'week') }), event('a', '2028-03-01')];
    const { events, calendars } = ahead(recs, TODAY, [c2, cal('c3'), c1]);
    const groups = aheadByCalendar(events, calendars, TODAY);
    expect(said(groups)).toEqual([['C2', 'gym Thu', 'b Jan 20'], ['C1', 'a Mar 1, 2028']]);
    expect(groups.map((g) => [g.color, g.day])).toEqual([['#c2', null], ['#c1', null]]);
  });
});
