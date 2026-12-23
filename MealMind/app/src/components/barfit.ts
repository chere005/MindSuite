/**
 * The page title's size on a phone (the owner, 2026-12-23): a title is never cut, and an app's tabs share one size. It is the
 * largest of 28, 24 and 20 at which every tab's title fits beside that tab's controls, at this width and text size setting.
 * Where not even 20 fits (five 44pt controls on a 320 screen), the title stands above the controls instead.
 */
export type BarFit = {
  /** Every tab's title, with the number of 44pt controls on its right, the account control not counted. */
  tabs: { title: string; controls: number }[];
  /** The number of 44pt controls left of the title (Back, a menu). */
  left: number;
  /** The name in the account pill; absent when the account control is a 44pt circle. */
  name?: string | undefined;
};

export const TITLE_SIZE = 28;
export const PILL_NAME_SIZE = 15;
const SIZES = [TITLE_SIZE, 24, 20];
const TARGET = 44;
/** The bar's usual gap between controls, and the closer one it takes to make room. The targets stay 44. */
const GAPS = [8, 2];
const SIDES = 32; // the bar's 16 either side
const PILL_AROUND_NAME = 38; // padding, gap, chevron and outline
const LEAST_NAME = 20;

export type BarTitle = { size: number; gap: number; nameWidth: number; /** The title takes a line of its own. */ stacked: boolean };

/**
 * `titles` are the tabs' titles as drawn at TITLE_SIZE, in order; `name` the pill's name as drawn, or null. The largest size
 * that fits wins, closing the gaps before stepping down. When 20 does not fit either, the pill's name gives up the difference;
 * when that is not enough, every tab's title moves to a line of its own, at full size. `handed` is the size a chosen one is written
 * as: less than it where the text setting is large enough to take back part of a phone's larger size (Typography.tsx).
 */
export function fitBarTitle(width: number, fit: BarFit, titles: number[], name: number | null, nameLimit: number, least = LEAST_NAME, handed: (size: number) => number = (size) => size): BarTitle {
  const full = name === null ? null : Math.min(name, nameLimit);
  const pill = full === null ? TARGET : Math.max(TARGET, full + PILL_AROUND_NAME);
  const short = (size: number, gap: number) => Math.max(0, ...fit.tabs.map((tab, i) =>
    Math.ceil(titles[i]! * handed(size) / TITLE_SIZE) + 1 - (width - SIDES - fit.left * (TARGET + gap) - gap - tab.controls * (TARGET + gap) - pill)));
  for (const size of SIZES) {
    for (const gap of GAPS) if (short(size, gap) === 0) return { size, gap, nameWidth: nameLimit, stacked: false };
  }
  const size = SIZES[SIZES.length - 1]!;
  const gap = GAPS[GAPS.length - 1]!;
  const missing = short(size, gap);
  if (full !== null && full - missing >= least) return { size, gap, nameWidth: full - missing, stacked: false };
  return { size: TITLE_SIZE, gap: GAPS[0]!, nameWidth: nameLimit, stacked: true };
}
