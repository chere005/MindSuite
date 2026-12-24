/**
 * The to-do lists' circle and text (the owner, 2026-12-23): the circle as tall as the capitals beside it with its middle on theirs, the words 17 right
 * of its middle, one point larger than before. Day, Week and Month share it; chores, priorities and notes keep their own.
 */
import { Platform, type TextStyle, type ViewStyle } from 'react-native';
import { useTextScale } from '../Typography';

/** The circle's middle, from the row's content edge: where the 18 circle had it. */
const MIDDLE = 11;
/** The words' start, past the circle's middle, and the row's gap between the two. */
const WORDS = 17;
const GAP = 10;
/** How far the area that takes a tap reaches left of the circle's middle. */
const LEFT = 27;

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

/** `phone` picks the sizes (12 beside 16px words, 11 beside 15px on a computer); `tall` is the height that takes a tap on a phone's own screen. */
export function useTodoMark(phone: boolean, tall: number, most = Infinity): TodoMark {
  const scale = useTextScale();
  const size = Math.min((phone ? 12 : 11) * scale, most);
  const drop = Platform.OS === 'ios' ? IOS_DROP * 16 * scale : Math.min(DROP.phone * 16 * scale, MOST_DROP);
  const left = Math.max(0, MIDDLE - size / 2);
  const around = Math.max(0, (tall - size) / 2);
  return {
    size,
    circle: {
      width: size, height: size, borderRadius: size / 2, position: 'relative', top: phone ? -drop : -DROP.computer * 15,
      marginLeft: left, marginRight: Math.max(0, MIDDLE + WORDS - GAP - left - size),
    },
    web: Platform.OS === 'web' ? { '--d': `${size}px`, '--tick': `${Math.round(size * 0.67)}px` } : {},
    hitSlop: { top: around, bottom: around, left: Math.max(0, LEFT - size / 2), right: Math.max(0, WORDS - size / 2) },
    tick: Math.round(size * 0.67),
  };
}

/** A to-do's words: 16 on a phone, kept as written there, and 15 on a computer. Use with `step={phone ? 'keep' : undefined}`. */
export const todoWords = (phone: boolean): TextStyle => phone ? { fontSize: 16, lineHeight: 21 } : { fontSize: 15, lineHeight: 19 };
/** The To-do heading: 14 on a phone, 13 on a computer. */
export const todoHeading = (phone: boolean): TextStyle => phone ? { fontSize: 14, lineHeight: 18 } : { fontSize: 13, lineHeight: 17 };
