import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { subOccurrences } from '../src/calsub';

type Case = { name: string; from: string; to: string; events: string[][]; drawn: [string, string | null][]; busy: Record<string, [number, number][]> };
const spec = JSON.parse(readFileSync(fileURLToPath(new URL('../../../spec/calbusy.json', import.meta.url)), 'utf8')) as { zone: string; cases: Case[] };

/** The Calendar's half; the request page's (`busy`) is replayed by server/tools/test.php. */
describe('spec/calbusy.json — the days an imported calendar is drawn on', () => {
  for (const c of spec.cases) {
    it(c.name, () => {
      const ics = ['BEGIN:VCALENDAR', ...c.events.flatMap((lines) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
      expect(subOccurrences(ics, spec.zone, c.from, c.to).map((o) => [o.date, o.time])).toEqual(c.drawn);
    });
  }
  it('no day is closed for an event that is not drawn, save the later days of a timed one', () => {
    for (const c of spec.cases) {
      const first = Object.keys(c.busy).filter((d) => c.busy[d]!.some(([from]) => from > 0));
      for (const d of first) expect(c.drawn.map(([on]) => on), `${c.name}: ${d}`).toContain(d);
    }
  });
});
