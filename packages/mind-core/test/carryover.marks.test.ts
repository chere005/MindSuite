/**
 * Carry-over on the month grid: the cell marks and the legend are built from
 * the same rows as the day panel (spec/carryover.json `marks`). A carried open
 * row makes today's cell overdue; a done-late row (collected onto today only so
 * the tick grace can hold it) is never a mark or a chip on today (I5).
 */
import { describe, expect, it } from 'vitest';
import { cellMarks, cellMarksRange, monthLegend } from '../src/day';
import { carrySpec, caseRecs, frozen } from './carryover-vectors';

const spec = carrySpec();

describe('carry-over marks and legend: spec/carryover.json', () => {
  it('has mark cases', () => expect(spec.marks.length).toBeGreaterThan(0));

  for (const c of spec.marks) {
    it(c.name, () => {
      const recs = frozen(caseRecs(c));
      const range = cellMarksRange(recs, c.dates, c.today, c.modes);
      for (const [d, want] of Object.entries(c.cells)) {
        const marks = (m: { kind: string; color: string; state?: string }[]) =>
          m.filter((x) => x.kind === 'reminder').map((x) => [x.kind, x.color, x.state]);
        expect(marks(cellMarks(recs, d, c.today, c.modes)), `cellMarks ${d}`).toEqual(want);
        expect(marks(range.get(d) ?? []), `cellMarksRange ${d}`).toEqual(want);
      }
      for (const l of c.legend) {
        const chips = monthLegend(recs, l.dates, c.today, c.modes, l.showDone).filter((r) => r.kind === 'reminder').map((r) => r.id);
        expect(chips, `legend showDone=${l.showDone} ${l.dates.join(',')}`).toEqual(l.expect);
      }
    });
  }
});
