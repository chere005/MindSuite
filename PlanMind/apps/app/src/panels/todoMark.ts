/**
 * The to-do lists' circle and text (the owner, 2026-12-23): the suite's check circle (@mind/core/checkcircle) with its middle on the capitals'
 * beside it, the words 17 right of its middle. Day, Week and Month share it; priorities and notes keep their own.
 */
import { Platform, type TextStyle, type ViewStyle } from 'react-native';
import { CHECK_PATH, CIRCLE_STROKE, checkCircle } from '@mind/core/checkcircle';
import { useTextScale } from '../Typography';

/** The circle's middle, from the row's content edge. */
const MIDDLE = 11;
/** The words' start, past the circle's middle, and the row's gap between the two. */
const WORDS = 17;
const GAP = 10;
/** A circle grown with the text takes some of that gap before it pushes the words along: down to this much. */
const CLOSER = 6;
/** How far the area that takes a tap reaches left of the circle's middle. */
const LEFT = 27;

// The web page's circles are the browser's own checkboxes, whose tick app.css draws through this mask.
if (Platform.OS === 'web' && typeof document !== 'undefined') {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'><path d='${CHECK_PATH}' fill='none' stroke='#000' stroke-width='${CIRCLE_STROKE}' stroke-linecap='round' stroke-linejoin='round'/></svg>`;
  document.documentElement.style.setProperty('--check', `url("data:image/svg+xml,${encodeURIComponent(svg)}")`);
}

export type TodoMark = {
  /** The circle's size; its place in the row; its reach (native's hitSlop, the web's pseudo element reads --d); the tick inside. */
  size: number;
  circle: ViewStyle;
  web: Record<string, string>;
  hitSlop: { top: number; bottom: number; left: number; right: number };
  tick: number;
};

/** How far under the capitals' middle a row's own centring puts a circle, per point of the words (measured on the drawn page). */
const DROP = { phone: 0.047, computer: 0.029 };
/** The drop stops growing with large text: the font's own rounding takes the rest. */
const MOST_DROP = 1.25;

/** An iPhone lays the words higher in their line, and more so as they grow: measured there (at large and accessibility sizes), with no stop. */
const IOS_DROP = 0.08;

/** `phone` picks the words' size it stands beside; `tall` is the height that takes a tap on a phone's own screen. */
export function useTodoMark(phone: boolean, tall: number): TodoMark {
  const scale = useTextScale();
  const { size, ring, tick } = checkCircle(scale);
  const drop = Platform.OS === 'ios' ? IOS_DROP * 16 * scale : Math.min(DROP.phone * 16 * scale, MOST_DROP);
  const left = Math.max(0, MIDDLE - size / 2);
  const around = Math.max(0, (tall - size) / 2);
  return {
    size,
    circle: {
      width: size, height: size, borderRadius: size / 2, borderWidth: ring, position: 'relative', top: phone ? -drop : -DROP.computer * 15,
      marginLeft: left, marginRight: Math.max(CLOSER - GAP, MIDDLE + WORDS - GAP - left - size),
    },
    web: Platform.OS === 'web' ? { '--d': `${size}px`, '--tick': `${tick}px` } : {},
    hitSlop: { top: around, bottom: around, left: Math.max(0, LEFT - size / 2), right: Math.max(0, WORDS - size / 2) },
    tick,
  };
}

/** A to-do's words: 16 on a phone, kept as written there, and 15 on a computer. Use with `step={phone ? 'keep' : undefined}`. */
export const todoWords = (phone: boolean): TextStyle => phone ? { fontSize: 16, lineHeight: 21 } : { fontSize: 15, lineHeight: 19 };
/** The To-do heading: 14 on a phone, 13 on a computer. */
export const todoHeading = (phone: boolean): TextStyle => phone ? { fontSize: 14, lineHeight: 18 } : { fontSize: 13, lineHeight: 17 };
