/** The wide Month grid, rolled a week at a time by the wheel (src/monthplace.ts). */
import { describe, expect, it } from 'vitest';
import { addDays, monthGridFilled } from '../src/day';
import { monthPlace, placeCells, placeShowing, rollPlace, titleMonth, weekFold, type MonthPlace } from '../src/monthplace';

const roll = (p: MonthPlace, n: number) => {
  let at = p;
  for (let i = 0; i < Math.abs(n); i++) at = rollPlace(at, n < 0 ? -1 : 1);
  return at;
};
const ends = (p: MonthPlace) => { const c = placeCells(p); return [c[0], c[c.length - 1]]; };
const MONTHS = Array.from({ length: 72 }, (_, i) => `${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`);

describe('rollPlace', () => {
  it('drops the top week and brings the next one in, and back again', () => {
    // December 2026 starts on a Tuesday: Nov 29 to Jan 2.
    const dec = monthPlace('2026-12');
    expect(ends(dec)).toEqual(['2026-11-29', '2027-01-02']);
    const on = rollPlace(dec, 1);
    expect(ends(on)).toEqual(['2026-12-06', '2027-01-09']);
    expect(placeCells(on).slice(0, 28)).toEqual(placeCells(dec).slice(7));
    expect(rollPlace(on, -1)).toEqual(dec);
    expect(ends(rollPlace(dec, -1))).toEqual(['2026-11-22', '2026-12-26']);
  });
  it('keeps the rows the grid had when rolling began, whatever the months it passes have', () => {
    for (const [ym, rows] of [['2026-02', 4], ['2026-12', 5], ['2026-08', 6]] as const) {
      expect(placeCells(monthPlace(ym)).length).toBe(rows * 7);
      for (const dir of [-1, 1] as const) {
        let at = monthPlace(ym);
        for (let i = 0; i < 60; i++) { at = rollPlace(at, dir); expect(placeCells(at)).toHaveLength(rows * 7); }
      }
    }
  });
  it('comes back to the very same place from every month, and stands on whole weeks in between', () => {
    for (const ym of MONTHS) {
      const start = monthPlace(ym);
      for (const n of [1, 7, 53]) {
        const there = roll(start, n);
        const cells = placeCells(there);
        expect(cells[0]).toBe(addDays(placeCells(start)[0]!, 7 * n));
        expect(new Date(`${cells[0]}T00:00:00Z`).getUTCDay()).toBe(0);
        expect(there.ym).toBe(titleMonth(cells));
        expect(roll(there, -n)).toEqual(start);
      }
    }
  });
  it("is no longer rolled once it stands on a month's own grid", () => {
    // Four weeks on from December's grid is January's Dec 27, but with a row fewer than January's six.
    expect(roll(monthPlace('2026-12'), 4).rolled).toEqual({ top: '2026-12-27', rows: 5 });
    // From March 2027 (Feb 28, five rows) four weeks on is April's own grid (Mar 28, five rows).
    expect(roll(monthPlace('2027-03'), 4)).toEqual(monthPlace('2027-04'));
  });
});

describe('titleMonth', () => {
  it("names a month's own grid after that month", () => {
    for (const ym of MONTHS) expect(titleMonth(monthGridFilled(Number(ym.slice(0, 4)), Number(ym.slice(5))))).toBe(ym);
  });
  it('is the month most of the days belong to, over a year end too', () => {
    // From Dec 13 (19 days of December, 16 of January) to Dec 20 (12 and 23).
    expect(roll(monthPlace('2026-12'), 2).ym).toBe('2026-12');
    expect(roll(monthPlace('2026-12'), 3).ym).toBe('2027-01');
  });
  it('is the earlier month when two have as many days', () => {
    // February 2026 is four rows from Sunday the 1st: two weeks on, 14 days each.
    const even = roll(monthPlace('2026-02'), 2);
    expect(ends(even)).toEqual(['2026-02-15', '2026-03-14']);
    expect(even.ym).toBe('2026-02');
    expect(rollPlace(even, 1).ym).toBe('2026-03');
  });
});

describe('placeShowing', () => {
  const rolled = roll(monthPlace('2026-12'), 2); // Dec 13 to Jan 16
  it('keeps the very same grid for a day it shows, a neighbour month\'s too', () => {
    for (const d of ['2026-12-13', '2027-01-16']) expect(placeShowing(rolled, d)).toBe(rolled);
    const dec = monthPlace('2026-12');
    expect(placeShowing(dec, '2027-01-02')).toBe(dec);
  });
  it("goes to the day's own month for one it does not", () => {
    expect(placeShowing(rolled, '2026-12-12')).toEqual(monthPlace('2026-12'));
    expect(placeShowing(rolled, '2027-01-17')).toEqual(monthPlace('2027-01'));
  });
});

describe('weekFold', () => {
  it("from a month's own grid: the selected day in the month, else the month's first", () => {
    const dec = monthPlace('2026-12');
    expect(weekFold(dec, '2026-12-27')).toEqual({ anchor: '2026-12-27', ym: '2026-12' });
    expect(weekFold(dec, '2027-01-01')).toEqual({ anchor: '2026-12-01', ym: '2026-12' });
  });
  it('from a rolled grid: the selected day when it is showing, in either month', () => {
    const at = roll(monthPlace('2026-12'), 2);
    expect(weekFold(at, '2026-12-20')).toEqual({ anchor: '2026-12-20', ym: '2026-12' });
    expect(weekFold(at, '2027-01-12')).toEqual({ anchor: '2027-01-12', ym: '2027-01' });
  });
  it('and the first showing row when it is not, titled for a month those two weeks hold', () => {
    const at = roll(monthPlace('2026-12'), 2);
    expect(weekFold(at, '2026-12-01')).toEqual({ anchor: '2026-12-13', ym: '2026-12' });
    // January by a majority, over two first rows that are all December.
    const jan = roll(monthPlace('2026-12'), 3);
    expect([jan.ym, weekFold(jan, '2026-06-01')]).toEqual(['2027-01', { anchor: '2026-12-20', ym: '2027-01' }]);
    const late = { ym: '2027-01', rolled: { top: '2026-12-13', rows: 6 } };
    expect(weekFold(late, '2026-06-01')).toEqual({ anchor: '2026-12-13', ym: '2026-12' });
  });
});
