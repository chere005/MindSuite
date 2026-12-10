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
