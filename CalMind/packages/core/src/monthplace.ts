/**
 * Where the wide Month grid stands (the owner, 2026-12-27: "scrolling scrolls
 * by week not by month"). A month has its own grid, monthGridFilled's; the
 * wheel rolls that grid a week at a time, so its top row can be any week. The
 * phone, and Week and List view, only ever hold a month's own grid.
 */
import { addDays, monthGridFilled, twoWeeksFrom } from './day';

export type MonthPlace = {
  /** The month the title names and the other days are dimmed against, 'YYYY-MM'. */
  ym: string;
  /** Null on the month's own grid; else the Sunday the grid starts on, and the rows it had when rolling began. */
  rolled: { top: string; rows: number } | null;
};

/** A month's own grid. */
export const monthPlace = (ym: string): MonthPlace => ({ ym, rolled: null });

/** The grid's days, whole weeks from its top row. */
export function placeCells(p: MonthPlace): string[] {
  if (!p.rolled) return monthGridFilled(Number(p.ym.slice(0, 4)), Number(p.ym.slice(5, 7)));
  const { top, rows } = p.rolled;
  return Array.from({ length: rows * 7 }, (_, i) => addDays(top, i));
}

/** The month most of these days belong to; of two with as many, the earlier. `cells` are in date order. */
export function titleMonth(cells: readonly string[]): string {
  const days = new Map<string, number>();
  for (const d of cells) days.set(d.slice(0, 7), (days.get(d.slice(0, 7)) ?? 0) + 1);
  let best = '';
  for (const [ym, n] of days) if (n > (days.get(best) ?? 0)) best = ym;
  return best;
}

/** One week on (1) or back (-1), with as many rows as before. Back on a month's own grid it is no longer rolled. */
export function rollPlace(p: MonthPlace, dir: -1 | 1): MonthPlace {
  const was = placeCells(p);
  const rolled = { top: addDays(was[0]!, 7 * dir), rows: was.length / 7 };
  const own = monthPlace(titleMonth(placeCells({ ym: p.ym, rolled })));
  const grid = placeCells(own);
  return grid[0] === rolled.top && grid.length === was.length ? own : { ym: own.ym, rolled };
}

/** The grid with this day on it: the same one when it is showing already, else its month's own. */
export function placeShowing(p: MonthPlace, date: string): MonthPlace {
  return placeCells(p).includes(date) ? p : monthPlace(date.slice(0, 7));
}

/**
 * Folding to Week view: the day its two weeks start from, and the month they
 * are titled. Folding must never yank the view somewhere else, so it lands on
 * the selected day when that is on screen, and otherwise on the start of what
 * is. On a month's own grid, "on screen" is the month itself, not the
 * neighbours' days at its edges.
 */
export function weekFold(p: MonthPlace, day: string): { anchor: string; ym: string } {
  if (!p.rolled) return { anchor: day.startsWith(p.ym) ? day : `${p.ym}-01`, ym: p.ym };
  const anchor = placeCells(p).includes(day) ? day : p.rolled.top;
  // The title keeps its month while the two weeks hold a day of it.
  return { anchor, ym: twoWeeksFrom(anchor).some((d) => d.startsWith(p.ym)) ? p.ym : anchor.slice(0, 7) };
}
