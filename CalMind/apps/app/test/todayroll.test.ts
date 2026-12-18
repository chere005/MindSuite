// The DST cases below are America/Chicago's; the app suite has no config of
// its own to pin the zone, so this file pins it (each file runs in its own
// worker process) and asserts the pin took.
process.env.TZ = 'America/Chicago';

import { expect, test } from 'vitest';
import { followToday, msUntilNextMidnight } from '../src/todayroll';

test('ms until next midnight lands one second past local midnight', () => {
  expect(msUntilNextMidnight(new Date(2026, 11, 10, 23, 58, 0))).toBe(121_000);
  expect(msUntilNextMidnight(new Date(2026, 11, 10, 0, 0, 0))).toBe(24 * 3600_000 + 1000);
  expect(msUntilNextMidnight(new Date(2026, 11, 31, 23, 59, 59, 500))).toBe(1_500);
});

test('a selection on the old today follows to the new today; another day stays', () => {
  expect(followToday('2026-12-10', '2026-12-10', '2026-12-11')).toBe('2026-12-11');
  expect(followToday('2026-12-20', '2026-12-10', '2026-12-11')).toBe('2026-12-20');
  expect(followToday('2026-12-11', '2026-12-11', '2026-12-11')).toBe('2026-12-11');
});

test('the zone pin took (else the DST cases below prove nothing)', () => {
  expect(new Date(2026, 2, 8, 12).getTimezoneOffset()).toBe(300); // CDT
  expect(new Date(2026, 2, 7, 12).getTimezoneOffset()).toBe(360); // CST
});

// Carry-over at midnight (I12): the roll must land on the real local midnight
// on a 23-hour and a 25-hour day too, or the overdue reminders move an hour late.
test('a 23-hour day (spring forward, 2026-03-08) is measured to its real midnight', () => {
  expect(msUntilNextMidnight(new Date(2026, 2, 8, 0, 0, 0))).toBe(23 * 3600_000 + 1000);
  expect(msUntilNextMidnight(new Date(2026, 2, 7, 23, 0, 0))).toBe(3600_000 + 1000);
  const at = new Date(new Date(2026, 2, 8, 0, 30).getTime() + msUntilNextMidnight(new Date(2026, 2, 8, 0, 30)));
  expect([at.getDate(), at.getHours(), at.getMinutes(), at.getSeconds()]).toEqual([9, 0, 0, 1]);
});

test('a 25-hour day (fall back, 2026-11-01) is measured to its real midnight', () => {
  expect(msUntilNextMidnight(new Date(2026, 10, 1, 0, 0, 0))).toBe(25 * 3600_000 + 1000);
  const at = new Date(new Date(2026, 10, 1, 0, 30).getTime() + msUntilNextMidnight(new Date(2026, 10, 1, 0, 30)));
  expect([at.getDate(), at.getHours(), at.getMinutes(), at.getSeconds()]).toEqual([2, 0, 0, 1]);
});

test('the last millisecond of a day waits a second and a millisecond; month and year ends roll', () => {
  expect(msUntilNextMidnight(new Date(2026, 11, 18, 23, 59, 59, 999))).toBe(1_001);
  const yearEnd = new Date(2026, 11, 31, 23, 59, 59, 999);
  const at = new Date(yearEnd.getTime() + msUntilNextMidnight(yearEnd));
  expect([at.getFullYear(), at.getMonth(), at.getDate()]).toEqual([2027, 0, 1]);
  const febEnd = new Date(2028, 1, 29, 12, 0, 0);
  const at2 = new Date(febEnd.getTime() + msUntilNextMidnight(febEnd));
  expect([at2.getMonth(), at2.getDate(), at2.getHours()]).toEqual([2, 1, 0]);
});

test('a resting selection follows across month and year ends', () => {
  expect(followToday('2026-12-31', '2026-12-31', '2027-01-01')).toBe('2027-01-01');
  expect(followToday('2026-01-31', '2026-01-31', '2026-02-01')).toBe('2026-02-01');
});
