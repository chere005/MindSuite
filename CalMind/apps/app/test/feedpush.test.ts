import { expect, test } from 'vitest';
import { feedStale } from '../src/feedpush';

// Carry-over on the wrist/widget: a feed built yesterday keeps yesterday's
// reminders off today's page, so a new day is a reason to push again.
test('the first foreground pushes', () => {
  expect(feedStale({ cals: null, today: null }, { cals: '[]', today: '2026-12-18' })).toBe(true);
});

test('same selection, same day: no push', () => {
  expect(feedStale({ cals: '["a"]', today: '2026-12-18' }, { cals: '["a"]', today: '2026-12-18' })).toBe(false);
});

test('the day rolled since the last push: push, even with the same selection', () => {
  expect(feedStale({ cals: '["a"]', today: '2026-12-17' }, { cals: '["a"]', today: '2026-12-18' })).toBe(true);
  expect(feedStale({ cals: '[]', today: '2026-12-31' }, { cals: '[]', today: '2027-01-01' })).toBe(true);
});

test('the widget selection moved: push', () => {
  expect(feedStale({ cals: '["a"]', today: '2026-12-18' }, { cals: '["b"]', today: '2026-12-18' })).toBe(true);
});
