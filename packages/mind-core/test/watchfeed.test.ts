import { describe, it, expect } from 'vitest';
import { eventLeave, sharedForWatch, sharedRecolored, watchFeed, widgetDays, widgetFeedFrom, widgetOwed, withOwed, WIDGET_DAYS } from '../src/watch';
import { addDays } from '../src/day';
import type { AnyRec } from '../src/index';
import { owedEdits, widgetStore } from './widget-fuzz';

describe("an event's leave time — the owner, 2026-08-19: gone after the end, or an hour past a bare start", () => {
  it('resolves the four shapes', () => {
    expect(eventLeave('14:00', '15:30')).toBe('15:30'); // a real end is respected
    expect(eventLeave('14:00', null)).toBe('15:00');    // no end: an hour
    expect(eventLeave('14:00')).toBe('15:00');
    expect(eventLeave(null)).toBe(null);                // timeless: never leaves
    expect(eventLeave('23:30')).toBe(null);             // the hour crosses midnight: stays
    expect(eventLeave('22:00', '01:00')).toBe(null);    // an end in the small hours: stays
  });

  it('travels on both feed shapes, resolved', () => {
    const recs: AnyRec[] = [
      { id: 'c1', type: 'calendar', updated: 1, payload: { name: 'P', color: '#111111', ord: 'a' } } as AnyRec,
      { id: 'e1', type: 'event', updated: 1, payload: { text: 'capped', date: '2026-08-20', time: '14:00', repeat: null, calendarId: 'c1', ord: 'a' } } as AnyRec,
      { id: 'e2', type: 'event', updated: 1, payload: { text: 'long', date: '2026-08-20', time: '14:00', end: '17:00', repeat: null, calendarId: 'c1', ord: 'b' } } as AnyRec,
      { id: 'e3', type: 'event', updated: 1, payload: { text: 'timeless', date: '2026-08-20', time: null, repeat: null, calendarId: 'c1', ord: 'c' } } as AnyRec,
    ];
    const feed = watchFeed(recs, '2026-08-20');
    const byId = new Map(feed.events.map((e) => [e.id, e.end]));
    expect(byId.get('e1')).toBe('15:00');
    expect(byId.get('e2')).toBe('17:00');
    expect(byId.get('e3')).toBe(null);
    const lines = new Map(feed.days[0]!.lines.map((l) => [l.id, l.end]));
    expect(lines.get('e1')).toBe('15:00');
    expect(lines.get('e2')).toBe('17:00');
    expect(lines.get('e3')).toBe(null);
  });
});

describe("the widget's midnight: `roll` is tomorrow as tomorrow will draw it", () => {
  const stores = Array.from({ length: 200 }, (_, i) => widgetStore(i));

  it('is widgetDays for tomorrow with today = tomorrow, empty lines when tomorrow is empty', () => {
    let empty = 0;
    for (const s of stores) {
      const shared = s.shared ? sharedForWatch(s.recs, s.shared.partner, s.shared.recs) : null;
      const feed = watchFeed(s.recs, s.today, shared);
      const tomorrow = addDays(s.today, 1);
      expect(feed.roll.date).toBe(tomorrow);
      expect(feed.roll.lines).toEqual(widgetDays(s.recs, tomorrow, { days: 1, sharedRecs: shared?.recs })[0]?.lines ?? []);
      if (feed.roll.lines.length === 0) empty++;
    }
    expect(empty).toBeGreaterThan(0); // the empty-tomorrow shape is exercised
  });

  it('days after tomorrow read the same from either today, so [roll] + the rest IS tomorrow\'s feed', () => {
    for (const s of stores) {
      const shared = s.shared ? sharedForWatch(s.recs, s.shared.partner, s.shared.recs) : null;
      const a = watchFeed(s.recs, s.today, shared);
      const t1 = addDays(s.today, 1);
      const b = watchFeed(s.recs, t1, shared);
      const rolled = [...(a.roll.lines.length ? [a.roll] : []), ...a.days.filter((d) => d.date > t1)];
      const last = addDays(s.today, WIDGET_DAYS - 1);
      expect(rolled).toEqual(b.days.filter((d) => d.date <= last));
    }
  });
});

describe('sharedForWatch / widgetFeedFrom: the partner as the widget sees them', () => {
  const mine: AnyRec[] = [
    { id: 'prefs_calendar', type: 'pref', updated: 1, payload: { sharedColors: { '@sam:pc': '#00aa55', '@sam:pf': '#123123' } } } as AnyRec,
    { id: 'share', type: 'share', updated: 1, payload: { partners: ['sam'], calendars: [], folders: [], notefolders: [], labels: { sam: 'Sammy' } } } as AnyRec,
  ];
  const theirs: AnyRec[] = [
    { id: 'pc', type: 'calendar', updated: 1, payload: { name: 'Theirs', color: '#ff00aa', ord: 'a' } } as AnyRec,
    { id: 'pc2', type: 'calendar', updated: 1, payload: { name: 'Other', color: '#ff0000', ord: 'b' } } as AnyRec,
    { id: 'pf', type: 'folder', updated: 1, payload: { name: 'F', color: '#999999', ord: 'a', app: 'reminders' } } as AnyRec,
    { id: 'pe', type: 'event', updated: 1, payload: { text: 'x', date: '2026-12-18', time: null, repeat: null, calendarId: 'pc', ord: 'a' } } as AnyRec,
  ];

  it('applies my calendar overrides and my label; nothing shared is null', () => {
    const s = sharedForWatch(mine, 'sam', theirs)!;
    expect(s.partner).toBe('Sammy');
    const col = new Map(s.recs.map((r) => [r.id, (r.payload as { color?: string }).color]));
    expect(col.get('pc')).toBe('#00aa55');
    expect(col.get('pc2')).toBe('#ff0000');
    // A reminders folder's override lives in prefs_reminders, not prefs_calendar.
    expect(col.get('pf')).toBe('#999999');
    expect(sharedForWatch(mine, 'sam', [])).toBe(null);
    expect(sharedForWatch(mine, null, theirs)).toBe(null);
    expect(sharedForWatch([], 'sam', theirs)!.partner).toBe('sam');
    expect(sharedRecolored(mine, null, theirs)).toBe(theirs);
  });

  it('widgetFeedFrom is watchFeed over the same partner, for every fuzzed store', () => {
    for (let i = 0; i < 100; i++) {
      const s = widgetStore(i);
      const shared = s.shared ? sharedForWatch(s.recs, s.shared.partner, s.shared.recs) : null;
      expect(widgetFeedFrom({ recs: s.recs, shared: s.shared }, s.today)).toEqual(watchFeed(s.recs, s.today, shared));
    }
    const f = widgetFeedFrom({ recs: mine, shared: { partner: 'sam', recs: theirs } }, '2026-12-18');
    expect(f.calendars.find((c) => c.id === 'pc')).toEqual({ id: 'pc', name: 'Theirs', color: '#00aa55', sharedFrom: 'Sammy' });
    expect(f.days[0]!.lines.find((l) => l.id === 'pe')!.color).toBe('#00aa55');
  });
});

describe('withOwed / widgetOwed: the phone\'s unsent edits over the widget\'s own pull', () => {
  const rec = (id: string, updated: number, extra: Record<string, unknown> = {}) =>
    ({ id, type: 'reminder', updated, payload: { text: id }, ...extra }) as unknown as AnyRec;

  it('an owed copy replaces the server\'s, unless the server\'s is strictly newer; a tombstone removes; new ones append', () => {
    const server = [rec('a', 1), rec('b', 9), rec('c', 1), rec('d', 1)];
    const owed = [rec('a', 5), rec('b', 5), rec('c', 3, { deleted: true }), rec('n', 2), rec('gone', 2, { deleted: true })];
    expect(withOwed(server, owed).map((r) => `${r.id}${r.updated}`)).toEqual(['a5', 'b9', 'd1', 'n2']);
    const tie = rec('a', 1);
    expect(withOwed(server, [tie])[0]).toBe(tie); // a tie is mine: it is about to be sent
    expect(withOwed(server, [])).toBe(server);
  });

  it('widgetOwed: dirty, unrefused, and only the types the feed reads', () => {
    const recs = [rec('a', 1), rec('b', 1), { id: 'n', type: 'note', updated: 1, payload: {} } as unknown as AnyRec, rec('z', 1)];
    expect(widgetOwed(recs, ['a', 'b', 'n'], ['b']).map((r) => r.id)).toEqual(['a']);
  });

  it('the widget\'s pull with the owed edits laid over draws what the app draws, for every fuzzed store, today and tomorrow', () => {
    let edits = 0;
    for (let i = 0; i < 150; i++) {
      const s = widgetStore(3000 + i);
      const { server, owed, after } = owedEdits(s, i);
      edits += owed.length;
      for (const day of [s.today, addDays(s.today, 1)]) {
        expect(widgetFeedFrom({ recs: server, shared: s.shared }, day, owed)).toEqual(widgetFeedFrom({ recs: after, shared: s.shared }, day));
      }
    }
    expect(edits).toBeGreaterThan(150);
  });
});
