/**
 * How a list page is laid out (the owner, 2026-12-23), as CalMind's: from the folder arrow's center F, the section arrow's
 * center at F + 9, its name 12 further, a recipe's name 6 past that, and a recipe's circle under the section arrow.
 * Folder, section and recipe differ by one size each. Shopping is a checklist: a 15px box, then the words.
 *
 * Positions are in CSS px at the usual text setting and do not move with it; text, circles and boxes do.
 */
import { Platform, useWindowDimensions } from 'react-native';
import { capitalsRaise, checkCircle } from '@mind/core/checkcircle';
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
  /** Its outline, and the box its tick is drawn in. */
  ring: number;
  tick: number;
  /** Lifts the mark from the middle of the line box to the middle of the capitals. */
  raise: number;
};

/**
 * A recipe's circle (the suite's, @mind/core/checkcircle) or a shopping line's box (15 beside its text), growing with the
 * text. A circle stands in a place of its own, so it stops growing before it reaches the words; a box pushes them along.
 */
export function useMark(kind: 'circle' | 'box'): Mark {
  const { phone, scale, item, line } = useListText();
  const text = kind === 'box' ? line : item;
  const grown = (text.fontSize * scale) / (phone ? 18 : kind === 'box' ? 16 : 17);
  const box = Math.min(Math.round(15 * grown), 34);
  const mark = kind === 'box' ? { size: box, ring: 2, tick: box - 3 } : checkCircle(grown);
  return { ...mark, raise: capitalsRaise(text.fontSize * scale, Platform.OS === 'ios') };
}
