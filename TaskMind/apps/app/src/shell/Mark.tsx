import Svg, { Path, Rect } from 'react-native-svg';

/**
 * The suite-style monogram: TM in one stroke. The same drawing as server/public/TaskMind/icon.svg and assets/logo.svg (keep the path and colour
 * equal by hand); the suite's tools/check-icons.mjs checks the short M and that this copy matches assets/logo.svg.
 */
export function Mark({ size = 72 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 96 96" aria-hidden>
      <Rect width="96" height="96" rx="20" fill="#111111" />
      <Path d="M 14 26 H 46 M 30 26 V 70 M 58 70 L 58 40 L 68 54 L 78 40 L 78 70" fill="none" stroke="#d58dee" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}
