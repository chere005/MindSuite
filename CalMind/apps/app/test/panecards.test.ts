/**
 * The wide right pane's height budget (components/panecards.ts) and the
 * colours its cards stand out in (components/panecolors.ts).
 *
 * The owner, 2026-12-27: no Coming up card, and the editor sits under the
 * day's summary. So the day never goes and never moves when an item opens: it
 * keeps its minimum right under Add, and the editor takes the rest and scrolls
 * inside itself. This is the teeth for the rule at every height;
 * e2e/panecards.spec.ts drives the real pane.
 */
import { describe, expect, test } from 'vitest';
import { DAY_HEAD, DAY_MIN, EDITOR_MIN, PANE_GAP, planPane, type PanePlanInput } from '../src/components/panecards';
import { contrast, luminance, mixHex, paneColors } from '../src/components/panecolors';
import { THEMES } from '../src/theme';

const ADD = 143;
const EVENT = 529; // an event's whole form
const base = { gap: PANE_GAP, add: ADD, day: { natural: 280 } };
const withEditor = (avail: number, natural: number | null = EVENT): PanePlanInput => ({ ...base, avail, editor: { natural } });
const resting = (avail: number): PanePlanInput => ({ ...base, avail, editor: null });

/** The column height the plan will use: what each card is, at most, and the gaps. */
function total(i: PanePlanInput) {
  const p = planPane(i);
  const editor = i.editor ? Math.min(i.editor.natural ?? Infinity, p.editorMax) : 0;
  return i.add + editor + p.dayMax + i.gap * ((i.day ? 1 : 0) + (i.editor ? 1 : 0));
}

describe('planPane', () => {
  test('plenty of room: the day and the editor whole', () => {
    const p = planPane(withEditor(1200));
    expect(p.dayMax).toBe(280);
    expect(p.editorMax).toBeGreaterThanOrEqual(EVENT);
    expect(total(withEditor(1200))).toBeLessThanOrEqual(1200);
  });

  test('less room: the editor stays whole while the day shrinks towards its minimum', () => {
    // 1440x900: 876 in the column, 709 after Add and the gaps.
    const p = planPane(withEditor(876));
    expect(p.dayMax).toBe(709 - EVENT);
    expect(p.editorMax).toBeGreaterThanOrEqual(EVENT);
    expect(total(withEditor(876))).toBe(876);
  });

  test('a short window: the day keeps its minimum and the editor scrolls in what is left', () => {
    // 1280x820: 796 in the column. The event form would need 50 more than it gets.
    const p = planPane(withEditor(796));
    expect(p.dayMax).toBe(DAY_MIN);
    expect(p.editorMax).toBe(796 - ADD - 2 * PANE_GAP - DAY_MIN);
    expect(p.editorMax).toBeLessThan(EVENT);
    // A reminder's form fits there whole, and the day has what it leaves.
    const rem = planPane(withEditor(796, 446));
    expect(rem.editorMax).toBeGreaterThanOrEqual(446);
    expect(rem.dayMax).toBe(796 - ADD - 2 * PANE_GAP - 446);
  });

  test('only a window too short for a strip of the form takes the day below its minimum, down to its header', () => {
    const both = ADD + 2 * PANE_GAP + DAY_MIN + EDITOR_MIN;
    expect(planPane(withEditor(both))).toEqual({ dayMax: DAY_MIN, editorMax: EDITOR_MIN });
    expect(planPane(withEditor(both - 40))).toEqual({ dayMax: DAY_MIN - 40, editorMax: EDITOR_MIN });
    expect(planPane(withEditor(ADD + 2 * PANE_GAP + 100))).toEqual({ dayMax: DAY_HEAD, editorMax: 100 - DAY_HEAD });
    // Nothing goes negative, whatever the window.
    expect(planPane(withEditor(60))).toEqual({ dayMax: 0, editorMax: 0 });
  });

  test('a day with less in it than its minimum is as tall as its content, and the editor has the rest', () => {
    const p = planPane({ ...withEditor(796), day: { natural: 90 } });
    expect(p.dayMax).toBe(90);
    expect(p.editorMax).toBe(796 - ADD - 2 * PANE_GAP - 90);
  });

  test('an item not measured yet counts as tall: the day keeps its minimum and nothing overflows', () => {
    expect(planPane(withEditor(876, null))).toEqual({ dayMax: DAY_MIN, editorMax: 709 - DAY_MIN });
  });

  test('nothing open: the resting card has all it needs, up to the whole column', () => {
    expect(planPane(resting(1000))).toEqual({ dayMax: 280, editorMax: 0 });
    expect(planPane({ ...resting(796), day: { natural: 900 } }).dayMax).toBe(796 - ADD - PANE_GAP);
  });

  test('Reminders with nothing late or due today: no card, and the editor is right under Add', () => {
    expect(planPane({ ...withEditor(796, 446), day: null })).toEqual({ dayMax: 0, editorMax: 796 - ADD - PANE_GAP });
    expect(planPane({ ...resting(796), day: null })).toEqual({ dayMax: 0, editorMax: 0 });
  });

  test('at every height: the plan fits its column, the day is there, and neither card shrinks as the window grows', () => {
    for (const natural of [null, 100, 340, 446, EVENT, 900]) {
      for (const day of [60, 90, 280, 900]) {
        let last = { dayMax: 0, editorMax: 0 };
        for (let avail = ADD + 2 * PANE_GAP + DAY_HEAD; avail <= 2200; avail += 7) {
          const i = { ...withEditor(avail, natural), day: { natural: day } };
          const p = planPane(i);
          const at = `natural ${natural}, day ${day}, avail ${avail}`;
          expect(total(i), at).toBeLessThanOrEqual(avail);
          expect(p.dayMax, at).toBeGreaterThanOrEqual(Math.min(DAY_HEAD, day));
          expect(p.dayMax, `${at}: the day`).toBeGreaterThanOrEqual(last.dayMax);
          expect(p.editorMax, `${at}: the editor`).toBeGreaterThanOrEqual(last.editorMax);
          last = p;
        }
      }
    }
  });
});

describe('paneColors', () => {
  test('hex mixing and WCAG contrast', () => {
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixHex('#102030', '#102030', 0.7)).toBe('#102030');
    expect(luminance('#ffffff')).toBeCloseTo(1, 5);
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#777777')).toBe(1);
  });

  for (const [name, theme] of Object.entries(THEMES)) {
    test(`${name}: the well, the cards and their edges all read`, () => {
      const c = paneColors(theme);
      // The card is a distinct surface on the well; the edge is a clear line against both.
      expect(contrast(c.card, c.pane), 'card against the well').toBeGreaterThanOrEqual(1.15);
      expect(contrast(c.edge, c.pane), 'edge against the well').toBeGreaterThanOrEqual(2);
      expect(contrast(c.edge, c.card), 'edge against the card').toBeGreaterThanOrEqual(2);
      // The rule under a header is lighter than the edge but still a visible line.
      expect(contrast(c.rule, c.card), 'header rule against the card').toBeGreaterThanOrEqual(1.4);
      expect(contrast(c.rule, c.card)).toBeLessThan(contrast(c.edge, c.card));
      // The page's text stays readable on the card.
      expect(contrast(theme.text, c.card)).toBeGreaterThanOrEqual(7);
    });
  }
});
