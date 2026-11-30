import type React from 'react';
import Svg, { Path, Rect } from 'react-native-svg';
import { T } from './theme';

/** The DOM app's inline icons (panelContext.ts `icons`), drawn in `color` (the words' color by default). */
type Shape = { size: number; body: React.ReactNode };
const p = (d: string) => <Path d={d} />;
const SHAPES = {
  menu: { size: 20, body: p('M4 6h16M4 12h16M4 18h16') },
  left: { size: 20, body: p('m14 6-6 6 6 6') },
  right: { size: 20, body: p('m10 6 6 6-6 6') },
  close: { size: 20, body: p('m6 6 12 12M18 6 6 18') },
  calendar: { size: 20, body: <><Rect x={4} y={5} width={16} height={16} rx={3} />{p('M8 3v4m8-4v4M4 10h16')}</> },
  calmind: { size: 14, body: <><Rect x={4} y={5} width={16} height={16} rx={3} />{p('M8 3v4m8-4v4M4 10h16')}</> },
  chores: { size: 16, body: p('M4 11.5 12 4.5l8 7M6 10v9.5h12V10M10 19.5v-5h4v5') },
  check: { size: 25, body: p('m5 12 5 5 9-10') },
  done: { size: 18, body: p('M20 6 9 17l-5-5') },
  chevronDown: { size: 14, body: p('m6 9 6 6 6-6') },
  up: { size: 20, body: p('m6 14 6-6 6 6') },
  down: { size: 20, body: p('m6 10 6 6 6-6') },
  trash: { size: 16, body: p('M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10.5 10.5v6M13.5 10.5v6') },
  sidebar: { size: 20, body: <><Rect x={3.5} y={4.5} width={17} height={15} rx={2.5} />{p('M9.5 4.5v15')}</> },
} satisfies Record<string, Shape>;
export type IconName = keyof typeof SHAPES;

export function Icon({ name, color, size, strokeWidth = 1.7 }: { name: IconName; color?: string; size?: number; strokeWidth?: number }) {
  const shape = SHAPES[name];
  const px = size ?? shape.size;
  return (
    <Svg width={px} height={px} viewBox="0 0 24 24" fill="none" stroke={color ?? T.text} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden pointerEvents="none">
      {shape.body}
    </Svg>
  );
}
