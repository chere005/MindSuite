/**
 * How a list page is laid out (the owner, 2026-12-23), as CalMind's: from the folder arrow's center F, the section arrow's
 * center at F + 9, its name 12 further, a recipe's name 6 past that, and a recipe's circle under the section arrow.
 * Folder, section and recipe differ by one size each. Shopping is a checklist: a 15px box, then the words.
 *
 * Positions are in CSS px at the usual text setting and do not move with it; text, circles and boxes do.
 */
import { Platform, useWindowDimensions } from 'react-native';
import { fittedSize, usePhoneText } from './Typography';

/** The drawn box of a collapse arrow, and the place a recipe's circle is centred in. */
export const ARROW = 20;
/** A section arrow's box starts this far right of the folder arrow's: centre to centre. */
export const SECTION_IN = 9;

type Size = { fontSize: number; lineHeight: number };

/**
 * The text sizes, to be drawn with `step="keep"`: `wide` as written, `onPhone` on a phone layout, brought back toward the
 * wide one past a 1.2 text setting as every phone size is (Typography's fittedSize). The line is the least iOS draws whole, 1.26.
 */
export function useListText() {
  const phone = usePhoneText();
  const scale = useWindowDimensions().fontScale || 1;
  const size = (wide: number, onPhone: number): Size => {
    const fontSize = phone ? fittedSize(onPhone, wide, scale) : wide;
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
    item: size(17, 18),
    /** Shopping's aisle heading and its lines. */
    aisle: size(12, 16),
    line: size(16, 18),
  };
}

export type Mark = {
  size: number;
  /** Lifts the mark from the middle of the line box to the middle of the capitals. */
  raise: number;
};

/**
 * A recipe's circle (12 by 17px text, 13 by 18) or a shopping line's box (15 beside its text), growing with the text. A
 * circle stands in a place of its own, so it stops growing before it reaches the words; a box pushes them along.
 */
export function useMark(kind: 'circle' | 'box'): Mark {
  const { phone, scale, item, line } = useListText();
  const text = kind === 'box' ? line : item;
  const base = kind === 'box' ? { mark: 15, text: phone ? 18 : 16 } : { mark: phone ? 13 : 12, text: phone ? 18 : 17 };
  const size = Math.min(Math.round(base.mark * (text.fontSize * scale) / base.text), kind === 'box' ? 34 : 28);
  // The capitals' middle above the line's: a browser's measure, and on iOS 0.08 of the size the text is drawn at
  // (simulator screenshots, 2026-12-23), since iOS sets the capitals higher in the line.
  const raise = Platform.OS === 'ios' ? -0.08 * text.fontSize * scale : -(0.4 + 0.018 * text.fontSize * scale);
  return { size, raise };
}
