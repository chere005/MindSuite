/**
 * Carry-over, fuzzed: 300 seeded random accounts, each judged from a today on a
 * DST day, a leap day, or a month or year end. The oracle below is written
 * straight from the invariants in day.ts's CARRY-OVER header, not from
 * dayItems; occurrences come from repeatDates, which spec/repeats.json pins.
 * dayItems, dayItemsRange and widgetDays must all agree with it over a 40-day
 * window around today.
 */
import { describe, expect, it } from 'vitest';
import { addDays, dayItems, dayItemsRange } from '../src/day';
import { repeatDates } from '../src/repeats';
import { widgetDays } from '../src/watch';
import type { AnyRec, FolderMode, Repeat } from '../src/types';
import { caseRecs, frozen, type FolderTuple, type ReminderTuple, type Row } from './carryover-vectors';

const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

const TODAYS = [
  '2026-03-08', '2026-03-09', '2026-11-01', '2026-11-02', // Chicago DST: 23 h and 25 h days, and the day after
  '2028-02-29', '2028-03-01', '2027-02-28', '2024-02-29',
  '2026-12-31', '2027-01-01', '2026-01-31', '2026-02-01', '2026-04-30', '2026-12-18',
];

type Gen = { folders: FolderTuple[]; modes: Record<string, FolderMode>; reminders: ReminderTuple[]; today: string };

function generate(seed: number): Gen {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const today = pick(TODAYS);
  const folders: FolderTuple[] = [];
  const modes: Record<string, FolderMode> = {};
  const nf = 1 + Math.floor(r() * 4);
  for (let i = 0; i < nf; i++) {
    const id = `f${i}`;
    folders.push([id, r() < 0.5, r() < 0.1 ? 'notes' : null, r() < 0.08]);
    if (r() < 0.4) modes[id] = pick(['all', 'dated', 'none'] as const);
  }
  const reminders: ReminderTuple[] = [];
  const n = Math.floor(r() * 14);
  for (let i = 0; i < n; i++) {
    const shape = r();
    const due =
      shape < 0.2 ? null
      : shape < 0.3 ? addDays(today, -Math.floor(r() * 4000)) // years late
      : addDays(today, Math.floor(r() * 80) - 50);
    let repeat: Repeat | null = null;
    if (due && r() < 0.4) {
      repeat = { n: pick([1, 1, 2, 3]), unit: pick(['day', 'week', 'month', 'year'] as const) };
      if (r() < 0.3) repeat.until = addDays(due, Math.floor(r() * 120));
    }
    const time = r() < 0.4 ? pick(['00:00', '07:30', '12:00', '23:59']) : null;
    // Distinct ords: the day's order then depends on nothing but the rule.
    const ord = `o${String(i).padStart(2, '0')}`;
    const folderId = r() < 0.07 ? 'gone' : pick(folders)[0];
    reminders.push([`r${i}`, due, time, r() < 0.25, folderId, ord, repeat, r() < 0.07]);
  }
  return { folders, modes, reminders, today };
}

/** The invariants, as code: what one reminder is on `date`, or null. */
function oracleRow(g: Gen, rem: ReminderTuple, date: string): Row | null {
  const [id, due, , done, folderId, , repeat, deleted] = rem;
  if (deleted) return null;
  const f = g.folders.find((x) => x[0] === folderId && !x[3] && (x[2] ?? 'reminders') === 'reminders');
  const mode: FolderMode = f ? g.modes[folderId] ?? (f[1] ? 'all' : 'dated') : 'dated'; // unknown folder = 'dated'
  if (mode === 'none') return null; // I7
  if (!due) return mode === 'all' && date === g.today ? [id, false, false, true] : null; // I6
  if (!done && date < g.today) return null; // I3: moved, on no day before today
  const occurrence = repeatDates(due, repeat ?? null, date, date).length > 0; // I1
  const carried = due < g.today && date === g.today; // I2, I3
  if (!occurrence && !carried) return null;
  return [id, carried && !done, carried && !occurrence, false]; // I2, I5, I8
}

function oracleDay(g: Gen, date: string): Row[] {
  const out: { row: Row; key: string; ord: string }[] = [];
  for (const rem of g.reminders) {
    const row = oracleRow(g, rem, date);
    if (row) out.push({ row, key: `${rem[1] ?? ''}\u0000${rem[2] ?? ''}`, ord: rem[5] });
  }
  // I9: due ('' first), time ('' first), ord.
  out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.ord < b.ord ? -1 : a.ord > b.ord ? 1 : 0));
  return out.map((x) => x.row);
}

const rowsOf = (list: readonly { rec: { id: string }; overdue: boolean; late: boolean; rider: boolean }[]): Row[] =>
  list.map((r) => [r.rec.id, r.overdue, r.late, r.rider]);

describe('carry-over property: dayItems, dayItemsRange and widgetDays equal the invariants', () => {
  it('300 seeded accounts, 40-day windows around DST, leap and month/year-end todays', () => {
    let carried = 0;
    let moved = 0;
    let checked = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const g = generate(seed);
      const recs: AnyRec[] = frozen(caseRecs({ folders: g.folders, modes: g.modes, reminders: g.reminders }));
      const modes = Object.keys(g.modes).length ? g.modes : undefined;
      const dates = Array.from({ length: 40 }, (_, i) => addDays(g.today, i - 20));
      const win = dayItemsRange(recs, dates, g.today, modes);
      const feed = widgetDays(recs, g.today);
      for (const d of dates) {
        const want = oracleDay(g, d);
        const ctx = `seed ${seed} today ${g.today} date ${d}`;
        expect(rowsOf(dayItems(recs, d, g.today, modes).reminders), ctx).toEqual(want);
        expect(rowsOf(win.get(d)!.reminders), `range ${ctx}`).toEqual(want);
        if (d >= g.today && d <= addDays(g.today, 13)) {
          const t = (id: string) => g.reminders.find((x) => x[0] === id)![2] ?? '';
          const open = want.filter(([id]) => !g.reminders.find((x) => x[0] === id)![3]);
          const byTime = open.map((x, i) => ({ x, i })).sort((a, b) => (t(a.x[0]) < t(b.x[0]) ? -1 : t(a.x[0]) > t(b.x[0]) ? 1 : a.i - b.i));
          const lines = (feed.find((w) => w.date === d)?.lines ?? []).filter((l) => l.isReminder).map((l) => [l.id, l.overdue]);
          expect(lines, `widget ${ctx}`).toEqual(byTime.map(({ x }) => [x[0], x[1]]));
        }
        if (d === g.today) carried += want.filter((w) => w[2]).length;
        if (d < g.today) {
          moved += g.reminders.filter(([, due, , done, , , repeat, deleted]) => !done && !deleted && due && due <= d && repeatDates(due, repeat ?? null, d, d).length > 0).length;
        }
        checked++;
      }
    }
    expect(checked).toBe(300 * 40);
    // The generator must actually exercise the rule it is fuzzing.
    expect(carried).toBeGreaterThan(100);
    expect(moved, 'open late rows whose past occurrence the move empties').toBeGreaterThan(100);
  });
});
