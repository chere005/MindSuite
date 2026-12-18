/**
 * CARRY-OVER GATE, CalMind's own half. Run before every CalMind upload by
 * tools/carryover-gate.sh, with packages/mind-core/test/carryover.gate.test.ts.
 *
 * Through CalMind's barrel (what the app imports), over the same vectors
 * (../../../../packages/mind-core/spec/carryover.json):
 *   - the barrel's dayItems/dayItemsRange/widgetDays ARE mind-core's (one rule);
 *   - the Reminders pane (remindersAhead) agrees with the calendar's today (I10);
 *   - ticking a carried row (reminderToggle) finishes it or rolls it past
 *     today, so it is never carried again by mistake (I11).
 */
import { describe, expect, it } from 'vitest';
import * as mindDay from '@mind/core/day';
import * as mindWatch from '@mind/core/watch';
import * as mindRules from '@mind/core/rules';
import { dayItems, dayItemsRange, dayReminderVisible, folderMode, reminderToggle, remindersAhead, remoteTick, widgetDays, type Reminder } from '../src/index';
import { carrySpec, caseRecs, frozen, reminderDone } from '../../../../packages/mind-core/test/carryover-vectors';

const spec = carrySpec();

describe('carry-over gate (CalMind barrel)', () => {
  it('the barrel draws from the one rule in @mind/core', () => {
    expect(dayItems).toBe(mindDay.dayItems);
    expect(dayItemsRange).toBe(mindDay.dayItemsRange);
    expect(widgetDays).toBe(mindWatch.widgetDays);
    expect(reminderToggle).toBe(mindRules.reminderToggle);
  });

  for (const c of spec.cases) {
    it(`Reminders pane agrees with today: ${c.name}`, () => {
      const recs = frozen(caseRecs(c));
      // remindersAhead follows the list's folders and ignores the calendar's
      // tri-state, so it is asked for exactly the folders the calendar shows.
      const liveFolders = new Map(c.folders.filter((f) => !f[3] && (f[2] ?? 'reminders') === 'reminders').map((f) => [f[0], f]));
      const shown = new Set(
        c.reminders
          .map((r) => r[4])
          .filter((id) => {
            const f = liveFolders.get(id);
            return !f || folderMode({ rideAlong: f[1] }, id, c.modes) !== 'none';
          }),
      );
      const pane = remindersAhead(recs, c.today, { folders: shown });
      const open = dayItems(recs, c.today, c.today, c.modes).reminders.filter((r) => !r.rec.payload.done && !r.rider);
      const due = (r: { rec: { payload: { due: string | null } } }) => r.rec.payload.due!;
      expect(pane.overdue.map((r) => r.id), 'overdue').toEqual(open.filter((r) => due(r) < c.today).map((r) => r.rec.id));
      expect(pane.today.map((r) => r.id), 'today').toEqual(open.filter((r) => due(r) === c.today).map((r) => r.rec.id));
      // Every open carried row is painted overdue, and nothing else is.
      for (const r of open) expect(r.overdue, r.rec.id).toBe(due(r) < c.today);
    });
  }
});

// The screens' one filter over a day's rows (Calendar.tsx: day panel, list
// view, wide cell lines, beside pane). Without it a done-late row, which
// dayItems keeps on today for the tick grace, would draw every past completion
// on today under Completed (I5).
describe('carry-over gate: what the calendar draws (I5)', () => {
  it('truth table', () => {
    const row = (done: boolean, late: boolean) => ({ rec: { payload: { done } }, late }) as Parameters<typeof dayReminderVisible>[0];
    const cases: [done: boolean, late: boolean, showDone: boolean, held: boolean, shown: boolean][] = [
      [false, false, false, false, true],
      [false, true, false, false, true],
      [false, true, true, false, true],
      [true, false, false, false, false],
      [true, false, true, false, true],
      [true, true, false, false, false],
      [true, true, true, false, false],
      [true, true, false, true, true],
      [true, false, false, true, true],
    ];
    for (const [done, late, showDone, held, shown] of cases) {
      expect(dayReminderVisible(row(done, late), { showDone, held }), JSON.stringify({ done, late, showDone, held })).toBe(shown);
    }
  });

  it('every vector day: open rows always, done rows under Completed only on their own day', () => {
    let doneLate = 0;
    for (const c of spec.cases) {
      const recs = frozen(caseRecs(c));
      for (const d of c.dates) {
        const day = dayItems(recs, d, c.today, c.modes).reminders;
        const want = c.expect[d] ?? [];
        doneLate += want.filter(([id, , late]) => late && reminderDone(c, id)).length;
        const shown = (showDone: boolean) => day.filter((r) => dayReminderVisible(r, { showDone, held: false })).map((r) => r.rec.id);
        expect(shown(false), `${c.name} ${d} Completed off`).toEqual(want.filter(([id]) => !reminderDone(c, id)).map(([id]) => id));
        expect(shown(true), `${c.name} ${d} Completed on`).toEqual(want.filter(([id, , late]) => !(late && reminderDone(c, id))).map(([id]) => id));
      }
    }
    // The vectors must hold done-late rows, or this proves nothing.
    expect(doneLate).toBeGreaterThan(0);
  });
});

const rem = (p: Partial<Reminder>): Reminder => ({
  text: 'x', due: null, time: null, done: false, repeat: null, folderId: 'f', sectionId: 's', indent: 0, ord: 'm', ...p,
});
const rec = (p: Reminder) => frozen([{ id: 'a', type: 'reminder' as const, updated: 1, payload: p }]);
const onToday = (p: Reminder, today: string) => dayItems(rec(p), today, today).reminders;

describe('carry-over gate: ticking a carried row (I11)', () => {
  const today = '2026-12-18';

  it('a carried one-off: done, then still listed on today only as done-late (grace), never overdue', () => {
    const before = rem({ due: '2026-12-10' });
    expect(onToday(before, today).map((r) => [r.overdue, r.late])).toEqual([[true, true]]);
    const after = reminderToggle(before, today);
    expect(after).toEqual({ ...before, done: true });
    expect(onToday(after, today).map((r) => [r.overdue, r.late])).toEqual([[false, true]]);
    expect(dayItems(rec(after), '2026-12-19', today).reminders).toEqual([]);
  });

  it('a carried weekly repeat rolls to its first occurrence after today, and is no longer carried', () => {
    const before = rem({ due: '2026-12-14', repeat: { n: 1, unit: 'week' } });
    const after = reminderToggle(before, today);
    expect(after.due).toBe('2026-12-21');
    expect(after.done).toBe(false);
    expect(onToday(after, today)).toEqual([]);
    expect(dayItems(rec(after), '2026-12-21', today).reminders.map((r) => r.overdue)).toEqual([false]);
  });

  it('a carried weekly repeat whose occurrence is today rolls past today, not onto it', () => {
    const after = reminderToggle(rem({ due: '2026-12-11', repeat: { n: 1, unit: 'week' } }), today);
    expect(after.due).toBe('2026-12-25');
    expect(onToday(after, today)).toEqual([]);
  });

  it('a carried daily repeat years late rolls to tomorrow in one tick', () => {
    const after = reminderToggle(rem({ due: '2020-03-01', repeat: { n: 1, unit: 'day' } }), today);
    expect(after.due).toBe('2026-12-19');
  });

  it('a carried repeat whose series has ended finishes instead of rolling', () => {
    const before = rem({ due: '2026-12-01', repeat: { n: 1, unit: 'week', until: '2026-12-10' } });
    const after = reminderToggle(before, today);
    expect(after.due).toBe('2026-12-01');
    expect(after.done).toBe(true);
    expect(onToday(after, today).map((r) => [r.overdue, r.late])).toEqual([[false, true]]);
  });

  it('a widget/watch tick of a carried row completes it, and never reopens a done one', () => {
    expect(remoteTick(rem({ due: '2026-12-10' }), today)?.done).toBe(true);
    expect(remoteTick(rem({ due: '2026-12-10', done: true }), today)).toBeNull();
    expect(remoteTick(rem({ due: '2026-12-14', repeat: { n: 1, unit: 'week' } }), today)?.due).toBe('2026-12-21');
  });
});
