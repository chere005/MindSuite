/**
 * CARRY-OVER GATE — CalMind's most critical rule, replayed from
 * spec/carryover.json. Every CalMind deploy and release path runs this file
 * through CalMind/tools/carryover-gate.sh before it uploads anything; a red
 * test here stops the deploy.
 *
 * Each case goes through the three readers every surface draws from:
 *   dayItems      one day (day panel, wide cell lines, beside pane)
 *   dayItemsRange a window (month grid, list view) — must equal dayItems per date
 *   widgetDays    the widget/watch feed — its reminder lines are dayItems' open rows
 *
 * Imports only long-stable exports from '../src/index', so the same file runs
 * against a pinned tree (carryover-gate.sh --core-of DIR). Never edit a
 * replay to match code: amend the vector, on the owner's word only.
 */
import { describe, expect, it } from 'vitest';
import { addDays, dayItems, dayItemsRange, todayStr, widgetDays } from '../src/index';
import { carrySpec, caseRecs, frozen, reminderDone, reminderTime, type CarryCase, type Row } from './carryover-vectors';

const spec = carrySpec();

type DayRow = { rec: { id: string }; overdue: boolean; late: boolean; rider: boolean };
const rows = (list: readonly DayRow[]): Row[] => list.map((r) => [r.rec.id, r.overdue, r.late, r.rider]);
const want = (c: CarryCase, d: string): Row[] => c.expect[d] ?? [];

describe('carry-over gate: spec/carryover.json', () => {
  it('has cases (an empty vector file is a broken gate, not a pass)', () => {
    expect(spec.cases.length).toBeGreaterThanOrEqual(30);
    for (const c of spec.cases) for (const d of Object.keys(c.expect)) expect(c.dates, `${c.name}: expect names ${d}`).toContain(d);
  });

  // `today` is the device's local date (todayStr). Were it UTC, an evening in
  // Chicago would already be tomorrow and carry today's reminders a day early.
  it('today is the local date, not UTC: 23:30 in Chicago is still that day', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone, 'the suite runs pinned to America/Chicago').toBe('America/Chicago');
    expect(todayStr(new Date('2026-12-19T05:30:00Z')), 'CST').toBe('2026-12-18');
    expect(todayStr(new Date('2026-03-09T04:30:00Z')), 'CDT, the spring-forward day').toBe('2026-03-08');
    expect(todayStr(new Date('2027-01-01T05:59:59.999Z')), 'the last instant of the year').toBe('2026-12-31');
    expect(todayStr(new Date('2027-01-01T06:00:00Z')), 'local midnight').toBe('2027-01-01');
  });

  for (const c of spec.cases) {
    it(`carry-over: ${c.name}`, () => {
      const recs = frozen(caseRecs(c));
      const modes = c.modes;

      // dayItems, one date at a time: reminders and events together (I1-I9).
      for (const d of c.dates) {
        const items = dayItems(recs, d, c.today, modes);
        expect(rows(items.reminders), `dayItems ${d}`).toEqual(want(c, d));
        if (c.expectEvents) expect(items.events.map((e) => e.id), `dayItems events ${d}`).toEqual(c.expectEvents[d] ?? []);
      }

      // dayItemsRange over the window equals dayItems per date (I10).
      const win = dayItemsRange(recs, c.dates, c.today, modes);
      for (const d of c.dates) {
        const items = win.get(d);
        expect(items, `dayItemsRange has ${d}`).toBeDefined();
        expect(rows(items!.reminders), `dayItemsRange ${d}`).toEqual(want(c, d));
        if (c.expectEvents) expect(items!.events.map((e) => e.id), `dayItemsRange events ${d}`).toEqual(c.expectEvents[d] ?? []);
      }

      // widgetDays: the open rows of each asked day within its two weeks, with
      // the same overdue flags; the feed sorts a day's lines by time only (I10, I13).
      const feed = widgetDays(recs, c.today);
      const last = addDays(c.today, 13);
      for (const d of c.dates) {
        if (d < c.today || d > last) continue;
        const day = feed.find((w) => w.date === d);
        const got = (day?.lines ?? []).filter((l) => l.isReminder).map((l) => [l.id, l.overdue]);
        const open = want(c, d)
          .filter(([id]) => !reminderDone(c, id))
          .map(([id, overdue]) => ({ id, overdue, t: reminderTime(c, id) }));
        const sorted = open.map((x, i) => ({ ...x, i })).sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : a.i - b.i));
        expect(got, `widgetDays ${d}`).toEqual(sorted.map((x) => [x.id, x.overdue]));
      }
    });
  }
});
