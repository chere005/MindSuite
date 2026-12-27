/**
 * How a list page is laid out (the owner, 2026-12-23): each level one small step inside the one above it, from the folder
 * arrow's center F — the section arrow's center at F + 9, its name 12 further, the item's name 6 past that, and an item's
 * circle under the section arrow. On a phone folder, section and item differ by one size each; on a computer an item is a size smaller still, the day
 * list's 16 (the owner, 2026-12-27).
 *
 * Positions are in CSS px at the usual text setting and do not move with it; text and circles do. The day list on the
 * calendar is denser and has one level, so it has its own two sizes.
 */
import { Platform, useWindowDimensions } from 'react-native';
import { fittedSize, usePhoneText } from './Typography';

/** The drawn box of a collapse arrow, and the place every item's circle is centred in. */
export const ARROW = 20;
/** A section arrow's box starts this far right of the folder arrow's: centre to centre. */
export const SECTION_IN = 9;

type Size = { fontSize: number; lineHeight: number };

/**
 * The text sizes, to be drawn with `step="keep"`: `wide` as written, `onPhone` on a phone layout, brought back toward the
 * wide one past a 1.2 text setting as every phone size is (Typography's fittedSize). `written` is the size a phone is brought
 * back toward when that is not the wide one. The line is the least iOS draws whole, 1.26.
 */
export function useListText() {
  const phone = usePhoneText();
  const scale = useWindowDimensions().fontScale || 1;
  const size = (wide: number, onPhone: number, most?: number, written = wide): Size => {
    const fontSize = phone ? fittedSize(onPhone, written, scale, most) : wide;
    return { fontSize, lineHeight: Math.ceil(fontSize * 1.26) };
  };
  const folder = size(19, 20);
  return {
    phone,
    scale,
    folder,
    /**
     * A folder pill's corners: half of ONE line's pill (its line at this text setting, and 3 above and below), so a
     * pill of one line is fully round and a taller one keeps its letters whole.
     */
    folderPill: { borderRadius: Math.ceil((folder.lineHeight * scale) / 2) + 3 },
    section: size(18, 19),
    item: size(16, 18, undefined, 17),
    /** A habit's name, which grows no further than 1.2 (Habits' maxFontSizeMultiplier). */
    habit: size(17, 18, 1.2),
    dayHeading: size(17, 19),
    dayItem: size(16, 18),
  };
}

export type CircleKind = 'list' | 'day';

/**
 * A done circle: as tall as the capitals beside it (11 by 16px text, 13 by 18), growing with the text. `raise`
 * lifts it from the middle of the line box to the middle of the capitals: measured on each platform's own drawing, since
 * iOS sets the capitals higher in the line than a browser does.
 */
export function useCircle(kind: CircleKind) {
  const { phone, scale, item, dayItem } = useListText();
  const text = kind === 'day' ? dayItem : item;
  const base = phone ? { circle: 13, text: 18 } : { circle: 11, text: 16 };
  // How far the circle's center stands from its words, and the target it had.
  const [target, room] = kind === 'day' ? [32, 16] : [40, 18];
  // Never so wide that it reaches the words: past about twice the usual text it stops growing, 4 short of them.
  const size = Math.min(Math.round(base.circle * (text.fontSize * scale) / base.text), 2 * (room - (kind === 'day' ? 3 : 4)));
  // The same reach on every side, unless that runs into the words (the browser's take-over child starts inside the 2px
  // outline, so 2 past them here is level with them there); then the other side makes up the whole target.
  const rest = Math.max(0, (target - size) / 2);
  const right = Math.max(0, Math.min(rest, room + 2 - size / 2));
  // The capitals' middle is a shade above the line's. In a browser: by the font's own measure, and up to a pixel more as
  // a baseline lands on whole pixels. On iOS: 0.08 of the size the text is drawn at (simulator screenshots, 2026-12-23).
  const raise = Platform.OS === 'ios' ? -0.08 * text.fontSize * scale : -(0.4 + 0.018 * text.fontSize * scale);
  return { size, raise, slop: { top: rest, bottom: rest, left: Math.max(0, target - size - right), right } };
}
