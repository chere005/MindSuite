import { CHECK_PATH } from '@mind/core/checkcircle';
import Svg, { Path } from 'react-native-svg';

/** The suite's one drawn check. A font's ✓ sits on its text baseline, so it rides off centre in a box or a ring. */
export function CheckMark({ size, color, stroke = 1.9 }: { size: number; color: string; stroke?: number }) {
  return (
    <Svg accessible={false} aria-hidden width={size} height={size} viewBox="0 0 12 12">
      <Path d={CHECK_PATH} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}
