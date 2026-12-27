/**
 * The wide right pane's height budget (components/panecards.ts) and the
 * colours its cards stand out in (components/panecolors.ts).
 *
 * The owner, 2026-12-27: no Coming up card, and the editor sits under the
 * day's summary. So the day never goes and never moves when an item opens: it
 * keeps its minimum right under Add, and the editor takes the rest and scrolls
 * inside itself. And the editor's top never moves because of its form, however
 * tall that is or becomes. This is the teeth for the rule at every height;
 * e2e/panecards.spec.ts drives the real pane.
 */
import { describe, expect, test } from 'vitest';
import { DAY_HEAD, DAY_MIN, EDITOR_MIN, EDITOR_ROOM, PANE_GAP, planPane, rowOffset, type PanePlanInput } from '../src/components/panecards';
import { contrast, luminance, mixHex, paneColors } from '../src/components/panecolors';
import { THEMES } from '../src/theme';

const ADD = 143;
const EVENT = 514; // an event's form with its Time and End rows, as drawn
const REMINDER = 462;
const base = { gap: PANE_GAP, add: ADD, day: { natural: 280 } };
const open = (avail: number, day = 280): PanePlanInput => ({ ...base, avail, editor: true, day: { natural: day } });
const resting = (avail: number): PanePlanInput => ({ ...base, avail, editor: false });

/** The column as drawn with a form this tall in the editor (null: not measured yet, so as tall as it may be). */
function column(i: PanePlanInput, form: number | null) {
  const p = planPane(i);
  const day = i.day ? Math.min(i.day.natural, p.dayMax) : 0;
  const editor = Math.min(form ?? Infinity, p.editorMax);
  const editorTop = i.add + i.gap + (i.day ? day + i.gap : 0);
  return { day, editor, editorTop, bottom: editorTop + editor };
}

describe('planPane', () => {
  test('plenty of room: the day and the editor whole', () => {
    expect(planPane(open(1200)).dayMax).toBe(280);
    expect(column(open(1200), EVENT)).toMatchObject({ day: 280, editor: EVENT });
  });

  test('less room: the day gives way, and the tallest usual form is still whole', () => {
    // 1440x900: 876 in the column, 709 after Add and the gaps.
    expect(planPane(open(876))).toEqual({ dayMax: 709 - EDITOR_ROOM, editorMax: EDITOR_ROOM });
    expect(column(open(876), EVENT)).toMatchObject({ editor: EVENT, bottom: 876 });
  });

  test('a short window: the day keeps its minimum and the editor scrolls in what is left', () => {
    // 1280x820: 796 in the column.
    const p = planPane(open(796));
    expect(p).toEqual({ dayMax: DAY_MIN, editorMax: 796 - ADD - 2 * PANE_GAP - DAY_MIN });
    expect(p.editorMax).toBeLessThan(EVENT);
    expect(p.editorMax).toBeGreaterThanOrEqual(REMINDER);
  });

  test('the editor starts at the same place for every form, before it is measured, and as it grows and shrinks', () => {
    for (const day of [60, 90, 280, 900]) {
      for (let avail = 0; avail <= 2200; avail += 7) {
        const i = open(avail, day);
        const tops = [null, 1, 100, 337, REMINDER, 510, EVENT, 565, 900, 4000].map((form) => column(i, form).editorTop);
        expect(new Set(tops).size, `day ${day}, avail ${avail}`).toBe(1);
      }
    }
    // A form shorter than its allowance leaves the well empty under it; the day does not take the room back.
    expect(column(open(876), REMINDER)).toMatchObject({ day: 709 - EDITOR_ROOM, bottom: 876 - (EDITOR_ROOM - REMINDER) });
  });

  test('a form taller than its allowance uses the room the day has no use for', () => {
    expect(column(open(1200, 90), 900)).toMatchObject({ day: 90, editor: 900 });
  });

  test('only a window too short for a strip of the form takes the day below its minimum, down to its header', () => {
    const both = ADD + 2 * PANE_GAP + DAY_MIN + EDITOR_MIN;
    expect(planPane(open(both))).toEqual({ dayMax: DAY_MIN, editorMax: EDITOR_MIN });
    expect(planPane(open(both - 40))).toEqual({ dayMax: DAY_MIN - 40, editorMax: EDITOR_MIN });
    expect(planPane(open(ADD + 2 * PANE_GAP + 100))).toEqual({ dayMax: DAY_HEAD, editorMax: 100 - DAY_HEAD });
    // Nothing goes negative, whatever the window.
    expect(planPane(open(60))).toEqual({ dayMax: 0, editorMax: 0 });
  });

  test('a day with less in it than its minimum is as tall as its content, and the editor has the rest', () => {
    expect(planPane(open(796, 90))).toEqual({ dayMax: 90, editorMax: 796 - ADD - 2 * PANE_GAP - 90 });
  });

  test('nothing open: the resting card has all it needs, up to the whole column', () => {
    expect(planPane(resting(1000))).toEqual({ dayMax: 280, editorMax: 0 });
    expect(planPane({ ...resting(796), day: { natural: 900 } }).dayMax).toBe(796 - ADD - PANE_GAP);
  });

  test('Reminders with nothing late or due today: no card, and the editor is right under Add', () => {
    expect(planPane({ ...open(796), day: null })).toEqual({ dayMax: 0, editorMax: 796 - ADD - PANE_GAP });
    expect(planPane({ ...resting(796), day: null })).toEqual({ dayMax: 0, editorMax: 0 });
  });

  test('at every height: the plan fits its column, the day is there, and it never shrinks as the window grows', () => {
    for (const day of [60, 90, 280, 900]) {
      let last = 0;
      for (let avail = ADD + 2 * PANE_GAP + DAY_HEAD; avail <= 2200; avail += 7) {
        const i = open(avail, day);
        const p = planPane(i);
        const at = `day ${day}, avail ${avail}`;
        expect(column(i, null).bottom, at).toBeLessThanOrEqual(avail);
        expect(p.dayMax, at).toBeGreaterThanOrEqual(Math.min(DAY_HEAD, day));
        expect(p.dayMax, `${at}: the day`).toBeGreaterThanOrEqual(last);
        if (p.dayMax > DAY_MIN) expect(p.editorMax, `${at}: the day is over its minimum only past the allowance`).toBeGreaterThanOrEqual(EDITOR_ROOM);
        last = p.dayMax;
      }
    }
  });
});

describe('rowOffset: the opened row, in a card cut short', () => {
  const row = { height: 29, view: 100 };
  test('a row that shows whole is left alone', () => {
    expect(rowOffset({ ...row, top: 40, offset: 0 })).toBeNull();
    expect(rowOffset({ ...row, top: 71, offset: 0 })).toBeNull();
    expect(rowOffset({ ...row, top: 200, offset: 200 })).toBeNull();
  });
  test('one under or over the cut comes just into view, no further', () => {
    expect(rowOffset({ ...row, top: 72, offset: 0 })).toBe(1);
    expect(rowOffset({ ...row, top: 300, offset: 0 })).toBe(229);
    expect(rowOffset({ ...row, top: 150, offset: 200 })).toBe(150);
  });
  test('a row clicked at the cut is still under the pointer once it has moved', () => {
    for (let top = 72; top < 100; top++) {
      const pointer = 99; // the last line that shows
      const now = rowOffset({ ...row, top, offset: 0 })!;
      expect(pointer + now).toBeGreaterThanOrEqual(top);
      expect(pointer + now).toBeLessThan(top + row.height);
    }
  });
  test('a card with no room, or less than a row', () => {
    expect(rowOffset({ ...row, top: 72, offset: 0, view: 0 })).toBeNull();
    expect(rowOffset({ ...row, top: 72, offset: 0, view: 10 })).toBe(72);
    expect(rowOffset({ ...row, top: 72, offset: 72, view: 10 })).toBeNull();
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
