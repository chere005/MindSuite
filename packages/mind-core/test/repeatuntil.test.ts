/**
 * A series that ENDS, and the event that looked like one.
 *
 * The owner, 2026-12-10: "I changed the end date of an event that's every 2
 * weeks, and now it's showing up daily." The editor's end date is the day ONE
 * occurrence ends on; set weeks out on a fortnightly event, every occurrence
 * spanned the gap to the next and the event covered every day. Repeats now
 * carry their own `until`, and a stored event in the overlapping shape is read
 * as the series end it was meant to be.
 */
import { describe, it, expect } from 'vitest';
import {
  carryEnd, carrySpan, parseWhenFromText, dayItems, dayItemsRange, eventChip, eventSeries, reminderToggle, repeatLabel, repeatNext,
  type AnyRec, type Event, type Reminder,
} from '../src/index';

const ev = (p: Partial<Event>): AnyRec => ({
  id: 'e1', type: 'event', updated: 1,
  payload: { text: 'Team sync', date: '2026-12-03', time: '10:00', end: '11:00', endDate: null, repeat: null, calendarId: 'c1', ord: 'a0', ...p },
} as AnyRec);
const cal: AnyRec = { id: 'c1', type: 'calendar', updated: 1, payload: { name: 'Personal', color: '#0379f6', ord: 'a0' } } as AnyRec;
const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => {
  const d = new Date(`${from}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10);
});
const on = (recs: AnyRec[], window: string[]) => {
  const w = dayItemsRange(recs, window, '2026-12-10');
  return window.filter((d) => w.get(d)!.events.length > 0);
};

describe('the fortnightly event whose end date was moved', () => {
  const recs = [cal, ev({ repeat: { n: 2, unit: 'week' }, endDate: '2027-02-25' })];
  const dec = days('2026-12-01', 92);

  it('draws every other week until the end date, not every day', () => {
    expect(on(recs, dec)).toEqual([
      '2026-12-03', '2026-12-17', '2026-12-31', '2027-01-14', '2027-01-28', '2027-02-11', '2027-02-25',
    ]);
  });

  it('dayItems (one day at a time) agrees', () => {
    expect(dec.filter((d) => dayItems(recs, d, '2026-12-10').events.length > 0)).toEqual(on(recs, dec));
  });

  it('reads the end date as the series end and each occurrence as one day', () => {
    expect(eventSeries({ date: '2026-12-03', endDate: '2027-02-25', repeat: { n: 2, unit: 'week' } }))
      .toEqual({ endDate: null, repeat: { n: 2, unit: 'week', until: '2027-02-25' } });
  });

  it('chips each occurrence as its own time range', () => {
    const e = recs[1]!.payload as Event;
    expect(eventChip(e, '2026-12-17')).toBe('10am–11am');
  });
});

describe('a genuine multi-day span that repeats is left alone', () => {
  // A 3-day conference every month: the span is shorter than the step.
  const recs = [cal, ev({ date: '2026-12-07', time: '09:00', end: '17:00', endDate: '2026-12-09', repeat: { n: 1, unit: 'month' } })];

  it('keeps its span', () => {
    expect(eventSeries(recs[1]!.payload as Event).endDate).toBe('2026-12-09');
    expect(on(recs, days('2026-12-01', 45))).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2027-01-07', '2027-01-08', '2027-01-09']);
  });

  it('chips a LATER occurrence from its own start, not the series start', () => {
    const e = recs[1]!.payload as Event;
    expect(eventChip(e, '2027-01-07')).toBe('9am →');
    expect(eventChip(e, '2027-01-08')).toBe('→');
    expect(eventChip(e, '2027-01-09')).toBe('→ 5pm');
  });
});

describe('until on reminders and labels', () => {
  const r: Reminder = { text: 'Bins', due: '2026-12-10', time: null, done: false, repeat: { n: 1, unit: 'week', until: '2026-12-17' }, folderId: 'f', sectionId: 's', indent: 0, ord: 'a0' };

  it('rolls while the series has occurrences left', () => {
    expect(reminderToggle(r, '2026-12-10')).toMatchObject({ due: '2026-12-17', done: false });
  });

  it('finishes on the last occurrence instead of rolling past the end', () => {
    expect(reminderToggle({ ...r, due: '2026-12-17' }, '2026-12-17')).toMatchObject({ due: '2026-12-17', done: true });
  });

  it('repeatNext offers nothing past the end', () => {
    expect(repeatNext('2026-12-10', { n: 1, unit: 'week', until: '2026-12-17' }, '2026-12-17')).toBe('2026-12-10');
  });

  it('says when the series ends', () => {
    expect(repeatLabel({ n: 2, unit: 'week', until: '2027-03-04' })).toBe('Every 2 weeks until Mar 4');
    expect(repeatLabel({ n: 1, unit: 'day' })).toBe('Every day');
  });
});

describe('a series years old keeps going', () => {
  it('rolls an overdue daily reminder from over a year ago instead of finishing it', () => {
    const r: Reminder = { text: 'Pills', due: '2025-06-01', time: null, done: false, repeat: { n: 1, unit: 'day' }, folderId: 'f', sectionId: 's', indent: 0, ord: 'a0' };
    expect(reminderToggle(r, '2026-12-10')).toMatchObject({ due: '2026-12-11', done: false });
  });
  it('repeatNext finds the step after a date far past the 400th', () => {
    expect(repeatNext('2016-01-04', { n: 1, unit: 'week' }, '2026-12-10')).toBe('2026-12-14');
  });
});

describe('moving an event carries its end along', () => {
  it('retiming the start keeps the length', () => {
    expect(carryEnd('14:00', '15:00', '16:00')).toBe('17:00');
    expect(carryEnd('23:00', '01:00', '22:30')).toBe('00:30');
    expect(carryEnd('14:00', null, '16:00')).toBe(null);
    expect(carryEnd(null, '15:00', '16:00')).toBe('15:00');
  });
  it('moving the start day keeps the span', () => {
    expect(carrySpan('2026-12-07', '2026-12-09', '2026-12-14')).toBe('2026-12-16');
    expect(carrySpan('2026-12-30', '2027-01-02', '2027-02-27')).toBe('2027-03-02');
    expect(carrySpan('2026-12-07', null, '2026-12-14')).toBe(null);
  });
});

describe('a typed m/d span', () => {
  const p = (s: string) => parseWhenFromText(s, '2026-12-10', '09:00');
  it('reads "Trip 12/24-12/26" as a three-day span', () => {
    expect(p('Trip 12/24-12/26')).toEqual(['Trip', '2026-12-24', null, null, '2026-12-26']);
  });
  it('crosses New Year and reads "to"', () => {
    expect(p('Ski 12/30 to 1/2 9am')).toEqual(['Ski', '2026-12-30', '09:00', null, '2027-01-02']);
  });
  it('leaves a single m/d alone', () => {
    expect(p('Vet 12/24')).toEqual(['Vet', '2026-12-24', null, null, null]);
  });
});

describe('ticking a later occurrence finishes everything up to it', () => {
  const r: Reminder = { text: 'Bins', due: '2026-12-10', time: null, done: false, repeat: { n: 1, unit: 'week' }, folderId: 'f', sectionId: 's', indent: 0, ord: 'a0' };
  it('rolls past the ticked row, not one step', () => {
    expect(reminderToggle(r, '2026-12-10', '2026-12-24')).toMatchObject({ due: '2026-12-31', done: false });
  });
  it('a row on or before the due date ticks as before', () => {
    expect(reminderToggle(r, '2026-12-10', '2026-12-10')).toMatchObject({ due: '2026-12-17' });
  });
  it('the last occurrence of an ending series finishes it', () => {
    expect(reminderToggle({ ...r, repeat: { n: 1, unit: 'week', until: '2026-12-24' } }, '2026-12-10', '2026-12-24')).toMatchObject({ done: true });
  });
});
