import type { CellMark } from '@calmind/core';
import Svg, { Path, Rect } from 'react-native-svg';
import { T } from '../theme';

// Draw at the month grid's actual size. Scaling the larger legend icons
// down to 11px leaves their straight edges between pixels at 1×.
export function CalendarMark({ mark }: { mark: CellMark }) {
  const done = mark.kind === 'reminder' && mark.state === 'done';
  // Keep the folder colour even when overdue. Only completed marks fade.
  const color = done ? mark.color + '77' : mark.color;
  return (
    <Svg width={11} height={11} viewBox="0 0 11 11">
      {mark.kind === 'note' ? (
        <>
          <Rect x={1.5} y={0.5} width={8} height={10} rx={1.5} fill="none" stroke={color} strokeWidth={1} />
          <Path d="M3 3.5H8 M3 6.5H7" stroke={color} strokeWidth={1} />
        </>
      ) : (
        <>
          <Rect x={1} y={1} width={9} height={9} rx={mark.kind === 'event' ? 2 : 3}
            fill={done ? color : 'none'} stroke={color} strokeWidth={2} />
          {mark.kind === 'event' && <Path d="M1 4.5H10" stroke={color} strokeWidth={1} />}
          {done && <Path d="M3 5.5L4.7 7.2L8 3.8" stroke={T.bg} strokeWidth={1.5}
            fill="none" strokeLinecap="round" strokeLinejoin="round" />}
        </>
      )}
    </Svg>
  );
}
