/**
 * The picker's face: one colour when one thing is selected, the full rainbow
 * when everything is.
 *
 * CalMind's rule and CalMind's exact conic sweep, rendered the same way it is
 * there — SVG, 48 interpolated slices. This was 24 rotated Views for a while,
 * to avoid a dependency; that was optimising for the wrong thing. The whole
 * point of the mark is that it matches the app sitting next to it on the same
 * phone, and "close enough" is precisely what fails that.
 */
import { View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { rainbowAt } from '@acctmind/core';
import { T } from './theme';

/** 48 slices: indistinguishable from a gradient at dot size, on every surface. */
const SLICES = 48;

export function Dot({ colors, size = 16, testID }: {
  colors: readonly string[];
  size?: number;
  testID?: string | undefined;
}) {
  const r = size / 2;

  // No colours at all is not an error — a section with nothing in it yet.
  const one = colors.length === 0 ? T.faint : colors.length === 1 ? colors[0] : null;
  if (one !== undefined && one !== null) {
    return (
      <Svg width={size} height={size} testID={testID}>
        <Circle cx={r} cy={r} r={r} fill={one} />
      </Svg>
    );
  }

  // Several: a pie of every colour, which with everything on is the rainbow.
  const n = colors.length >= 6 ? SLICES : colors.length;
  return <Wheel size={size} testID={testID} fills={Array.from({ length: n }, (_, i) => (n === SLICES ? rainbowAt((i + 0.5) / n) : (colors[i] ?? T.faint)))} />;
}

/** Every colour there is — what "all of them" looks like. */
export function RainbowDot({ size = 16, testID }: { size?: number; testID?: string }) {
  return <Wheel size={size} testID={testID} fills={Array.from({ length: SLICES }, (_, i) => rainbowAt((i + 0.5) / SLICES))} />;
}

/**
 * Equal slices from 12 o'clock. The seams overlap by a hair: without it,
 * antialiasing leaves a paler hairline between every pair and the dot looks
 * cross-hatched. The slices run past the rim and ONE round clip cuts them:
 * ending each on the rim drew its softened edge twice where they overlap,
 * and the circle came out jagged.
 */
function Wheel({ fills, size, testID }: { fills: readonly string[]; size: number; testID?: string | undefined }) {
  const r = size / 2;
  const n = fills.length;
  const at = (turn: number, over: number) => {
    const a = turn * 2 * Math.PI - Math.PI / 2 + over;
    return `${r + size * Math.cos(a)} ${r + size * Math.sin(a)}`;
  };
  return (
    <View style={{ width: size, height: size, borderRadius: r, overflow: 'hidden' }}>
      <Svg width={size} height={size} testID={testID}>
        {fills.map((fill, i) => (
          <Path key={i} fill={fill} d={`M ${r} ${r} L ${at(i / n, -0.02)} A ${size} ${size} 0 0 1 ${at((i + 1) / n, 0.02)} Z`} />
        ))}
      </Svg>
    </View>
  );
}
