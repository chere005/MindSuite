/**
 * The Calendar right pane's height budget (components/panecards.ts) and the
 * colours its cards stand out in (components/panecolors.ts).
 *
 * The owner, 2026-11-22: editing an event is "another card" in the pane and the
 * day and Coming up cards stay "esp. when there's plenty of space". The rule is
 * priority — Add, editor, day, Coming up — with the lower cards shrinking to a
 * minimum before anything is dropped, and Coming up then the day dropped only
 * when their minimums do not fit. The screens have no browser harness for
 * every height, so this is the teeth for the rule itself; e2e/panecards.spec.ts
 * drives the real pane at three window sizes.
 */
import { describe, expect, test } from 'vitest';
import { DAY_MIN, DAY_SHARE, EDITOR_MIN, PANE_GAP, UPCOMING_MIN, UPCOMING_SLACK, planPane, upcomingMin, type PanePlanInput } from '../src/components/panecards';
import { contrast, luminance, mixHex, paneColors } from '../src/components/panecolors';
import { THEMES } from '../src/theme';

const ADD = 143;
const base = {
  gap: PANE_GAP,
  add: ADD,
  day: { min: DAY_MIN, natural: 280 },
  upcoming: { min: UPCOMING_MIN, natural: 430 },
};
const withEditor = (avail: number, natural: number | null = 529): PanePlanInput => ({ ...base, avail, editor: { min: EDITOR_MIN, natural } });
const resting = (avail: number): PanePlanInput => ({ ...base, avail, editor: null });

/** The column height the plan will use: what each shown card is, at most, and the gaps. */
function total(i: PanePlanInput) {
  const p = planPane(i);
  const editor = i.editor ? Math.min(i.editor.natural ?? Infinity, p.editorMax) : 0;
  const cards = 1 + (p.showEditor ? 1 : 0) + (p.showDay ? 1 : 0) + (p.showUpcoming ? 1 : 0);
  return { p, sum: i.add + editor + p.dayMax + p.upcomingMax + i.gap * (cards - 1) };
}

describe('planPane', () => {
  test('plenty of room: all four cards at their natural height, nothing dropped', () => {
    // 143 + 529 + 280 + 430 and three gaps is 1418.
    const { p, sum } = total(withEditor(1500));
    expect(p).toMatchObject({ showEditor: true, showDay: true, showUpcoming: true });
    expect(p.editorMax).toBeGreaterThanOrEqual(529);
    expect(p.dayMax).toBe(280);
    expect(p.upcomingMax).toBe(430);
    expect(sum).toBeLessThanOrEqual(1500);
  });

  test('the lower cards shrink to their minimums before anything is dropped, the editor taking the rest', () => {
    // 529 + 280 + 430 + 143 + 36 does not fit in 1100, but the minimums do.
    const { p, sum } = total(withEditor(1100, null));
    expect(p).toMatchObject({ showEditor: true, showDay: true, showUpcoming: true });
    expect(p.dayMax).toBe(DAY_MIN);
    expect(p.upcomingMax).toBe(UPCOMING_MIN);
    expect(p.editorMax).toBe(1100 - ADD - 3 * PANE_GAP - DAY_MIN - UPCOMING_MIN);
    expect(sum).toBe(1100);
  });

  test('a form shorter than its room leaves the difference to the day, then Coming up', () => {
    const tall = total(withEditor(1100, 529));
    // 1100 - 143 - 36 - 529 = 392 left. Coming up keeps its minimum, so the day gets the rest of it
    // (short of the 280 it wants), and the whole 392 is used.
    expect(tall.p.dayMax).toBe(392 - UPCOMING_MIN);
    expect(tall.p.upcomingMax).toBe(UPCOMING_MIN);
    expect(tall.sum).toBe(1100);
    // With more room the day gets all of its 280 first, and Coming up the rest.
    const taller = total(withEditor(1250, 529));
    expect(taller.p.dayMax).toBe(280);
    expect(taller.p.upcomingMax).toBe(1250 - ADD - 3 * PANE_GAP - 529 - 280);
  });

  test('too short for every minimum: Coming up gives way first, then the day, never the editor', () => {
    const need = (day: boolean, up: boolean) => ADD + EDITOR_MIN + (day ? DAY_MIN : 0) + (up ? UPCOMING_MIN : 0) + PANE_GAP * (1 + (day ? 1 : 0) + (up ? 1 : 0));
    const all = need(true, true);
    const noUp = need(true, false);
    expect(planPane(withEditor(all))).toMatchObject({ showDay: true, showUpcoming: true });
    expect(planPane(withEditor(all - 1))).toMatchObject({ showDay: true, showUpcoming: false });
    expect(planPane(withEditor(noUp))).toMatchObject({ showDay: true, showUpcoming: false });
    expect(planPane(withEditor(noUp - 1))).toMatchObject({ showDay: false, showUpcoming: false, showEditor: true });
    // The editor keeps what is left, even when that is below its minimum.
    const tiny = planPane(withEditor(400));
    expect(tiny.showEditor).toBe(true);
    expect(tiny.editorMax).toBe(400 - ADD - PANE_GAP);
  });

  test('at a 1280x820 window the day stays beside the editor only if the editor still has its minimum', () => {
    // Pane column height at 820 is about 796 (window minus the well's padding).
    const p = planPane(withEditor(796));
    expect(p.showDay).toBe(false);
    expect(p.editorMax).toBe(796 - ADD - PANE_GAP);
    expect(p.editorMax).toBeGreaterThanOrEqual(529);
  });

  test('a short item (read-only event, reminder) reserves only its own height, so the day and Coming up stay', () => {
    // A read-only imported event, about 340 tall, at a 1280x820 window: Add, it, the day's minimum and a
    // gap are 657 of the 796, so the day stays (it was just clicked); all four minimums are 801, so
    // Coming up gives way here, but not at 876.
    const ro = { ...withEditor(796, 340), upcoming: { min: UPCOMING_MIN, natural: 300 } };
    const p = planPane(ro);
    expect(p).toMatchObject({ showEditor: true, showDay: true, showUpcoming: false });
    expect(p.editorMax).toBeGreaterThanOrEqual(340);
    expect(p.dayMax).toBe(280);
    expect(planPane({ ...ro, avail: 876 })).toMatchObject({ showDay: true, showUpcoming: true });
    expect(planPane({ ...ro, avail: ADD + 340 + DAY_MIN + UPCOMING_MIN + 3 * PANE_GAP })).toMatchObject({ showDay: true, showUpcoming: true });
    expect(planPane({ ...ro, avail: ADD + 340 + DAY_MIN + UPCOMING_MIN + 3 * PANE_GAP - 1 })).toMatchObject({ showDay: true, showUpcoming: false });
    expect(planPane({ ...ro, avail: ADD + 340 + DAY_MIN + 2 * PANE_GAP - 1 })).toMatchObject({ showDay: false, showUpcoming: false });
    // A reminder's form, 446 tall, at the same window: the day fits beside it (143 + 446 + 150 + 24 = 763).
    const rem = planPane(withEditor(796, 446));
    expect(rem).toMatchObject({ showDay: true, showUpcoming: false });
    expect(rem.editorMax).toBeGreaterThanOrEqual(446);
    // Not yet measured, an item counts as an event form: the day gives way to it at that window.
    expect(planPane(withEditor(796, null))).toMatchObject({ showDay: false });
  });

  test('an item is never cut below its own height to make room for a card under it', () => {
    for (const natural of [200, 315, 340, 446, 519, 520, 529, 700]) {
      for (let avail = ADD + 40; avail <= 2200; avail += 3) {
        const p = planPane(withEditor(avail, natural));
        if (p.showDay) expect(p.editorMax, `natural ${natural}, avail ${avail}`).toBeGreaterThanOrEqual(Math.min(natural, EDITOR_MIN));
      }
    }
  });

  test('nothing open: the day takes what it needs first, capped so Coming up is not starved', () => {
    const roomy = planPane(resting(1000));
    expect(roomy).toMatchObject({ showEditor: false, showDay: true, showUpcoming: true, editorMax: 0 });
    expect(roomy.dayMax).toBe(280);
    expect(roomy.upcomingMax).toBe(430);
    // A very busy day cannot take more than its share while Coming up has something to show.
    const busy = planPane({ ...resting(1000), day: { min: DAY_MIN, natural: 900 } });
    expect(busy.dayMax).toBe(Math.floor(1000 * DAY_SHARE));
    expect(busy.upcomingMax).toBe(1000 - ADD - 2 * PANE_GAP - Math.floor(1000 * DAY_SHARE) < 430
      ? 1000 - ADD - 2 * PANE_GAP - Math.floor(1000 * DAY_SHARE) : 430);
  });

  test('without Coming up the day may take all it needs', () => {
    const p = planPane({ ...resting(1000), day: { min: DAY_MIN, natural: 700 }, upcoming: null });
    expect(p).toMatchObject({ showUpcoming: false, upcomingMax: 0 });
    expect(p.dayMax).toBe(700);
  });

  test('Reminders with nothing late or due today: no first card, and Coming up has the room it left', () => {
    // The owner, 2026-11-28: Reminders' pane is the Calendar's column, its first card Today, absent when empty.
    const p = planPane({ ...resting(1000), day: null });
    expect(p).toMatchObject({ showDay: false, showUpcoming: true, dayMax: 0, upcomingMax: 430 });
    // Beside an open reminder, Coming up keeps its place while its minimum fits, and is dropped after.
    const fits = ADD + 446 + UPCOMING_MIN + 2 * PANE_GAP;
    expect(planPane({ ...withEditor(fits, 446), day: null })).toMatchObject({ showEditor: true, showDay: false, showUpcoming: true, upcomingMax: UPCOMING_MIN });
    expect(planPane({ ...withEditor(fits - 1, 446), day: null })).toMatchObject({ showEditor: true, showDay: false, showUpcoming: false });
    // Nothing to rest at all: the editor alone, below Add.
    const bare = planPane({ ...withEditor(796, 446), day: null, upcoming: null });
    expect(bare).toMatchObject({ showDay: false, showUpcoming: false });
    expect(bare.editorMax).toBe(796 - ADD - PANE_GAP);
  });

  test('a card with less content than its minimum is as tall as its content', () => {
    const p = planPane({ ...resting(1000), day: { min: DAY_MIN, natural: 90 }, upcoming: { min: UPCOMING_MIN, natural: 80 } });
    expect(p.dayMax).toBe(90);
    expect(p.upcomingMax).toBe(80);
    // And the empty day does not force Coming up out of a short column.
    const short = planPane({ ...resting(ADD + 90 + 80 + 2 * PANE_GAP), day: { min: DAY_MIN, natural: 90 }, upcoming: { min: UPCOMING_MIN, natural: 80 } });
    expect(short).toMatchObject({ showDay: true, showUpcoming: true });
  });

  test('every plan fits its column, and a card that is shown at one height is shown at any taller one', () => {
    for (const editor of [false, true]) {
      for (const natural of [null, 300, 340, 446, 529, 900]) {
        let day = false;
        let up = false;
        for (let avail = ADD + 40; avail <= 2200; avail += 7) {
          const i = editor ? withEditor(avail, natural) : resting(avail);
          const { p, sum } = total(i);
          expect(sum, `avail ${avail}, natural ${natural}`).toBeLessThanOrEqual(avail);
          if (editor) expect(p.showEditor).toBe(true);
          if (day) expect(p.showDay, `day stays at ${avail}`).toBe(true);
          if (up) expect(p.showUpcoming, `Coming up stays at ${avail}`).toBe(true);
          day = day || p.showDay;
          up = up || p.showUpcoming;
          // A card shown is never below its minimum.
          if (p.showDay) expect(p.dayMax).toBeGreaterThanOrEqual(DAY_MIN);
          if (p.showUpcoming) expect(p.upcomingMax).toBeGreaterThanOrEqual(UPCOMING_MIN);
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

describe("Coming up's minimum follows its first day as drawn", () => {
  test('unmeasured, or measured as on a Mac (127), it is the old 132', () => {
    expect(upcomingMin(null)).toBe(UPCOMING_MIN);
    expect(upcomingMin(undefined)).toBe(UPCOMING_MIN);
    expect(upcomingMin(127)).toBe(132);
    expect(upcomingMin(90)).toBe(UPCOMING_MIN);
  });
  test("taller fonts (Windows' Segoe UI drew 133.4) keep the same slack below the second row", () => {
    expect(upcomingMin(133.4)).toBe(134 + UPCOMING_SLACK);
  });
});
