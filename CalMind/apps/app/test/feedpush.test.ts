import { expect, test } from 'vitest';
import { feedStale, NO_FEED_STATE, stampFeed } from '../src/feedpush';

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

// The widget weighs the push's `at` against its own pull (HomeWidget.swift pickSource), and lays the owed edits over
// that pull. `at` is when the app's view of the server was last current — the end of its last sync — never the moment
// the feed was built: a launch pushes its cache before its first sync.
const tag = (owed: { id: string; updated: number }[]) => owed.map((r) => `${r.id}:${r.updated}`).join(',');

test('`at` is the last sync, not the build time; no sync yet means no `at`', () => {
  const built = stampFeed({ days: [] }, { dirty: false, owed: [], syncedAt: 1700.25, user: 'u' }, tag);
  expect(built.feed.at).toBe(1700.25);
  expect('at' in stampFeed({ days: [] }, { dirty: false, owed: [], syncedAt: null, user: 'u' }, tag).feed).toBe(false);
});

test('the owed edits go to the widget as {user, recs}, and their tag rides on the push', () => {
  const owed = [{ id: 'r1', updated: 9 }];
  const s = stampFeed({ days: [] }, { dirty: true, owed, syncedAt: 1, user: 'u' }, tag);
  expect(JSON.parse(s.owedJSON)).toEqual({ user: 'u', recs: owed });
  expect(s.feed).toEqual({ days: [], dirty: true, owed: 'r1:9', at: 1 });
});

test('nothing owed, or nobody signed in: nothing handed over', () => {
  expect(stampFeed({}, { dirty: false, owed: [], syncedAt: 1, user: 'u' }, tag).owedJSON).toBe('');
  expect(stampFeed({}, { dirty: true, owed: [{ id: 'r1', updated: 1 }], syncedAt: null, user: null }, tag).owedJSON).toBe('');
  expect(stampFeed({}, NO_FEED_STATE, tag).feed).toEqual({ dirty: false, owed: '' });
});
