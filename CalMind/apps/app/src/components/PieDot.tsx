/**
 * The picker button's face — the suite's rule: viewing ONE thing shows its
 * colour; viewing several shows a little pie of every visible colour, which
 * with everything switched on is the full rainbow.
 */
import { View, StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { themed, T } from '../theme';

/** The suite's exact All-rainbow: conic-gradient(#60a5fa, accent, #facc15,
 *  #f472b6, #60a5fa) — an ANGULAR sweep. SVG has no conic primitive, so it
 *  renders as 48 interpolated slices, indistinguishable at dot size and
 *  identical on web, iOS and Android. */
const RAINBOW_ANCHORS = ['#60a5fa', '#34d399', '#facc15', '#f472b6', '#60a5fa'];
function conicColor(t: number): string {
  const seg = Math.min(3, Math.floor(t * 4));
  const f = t * 4 - seg;
  const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const [r0, g0, b0] = hex(RAINBOW_ANCHORS[seg]!);
  const [r1, g1, b1] = hex(RAINBOW_ANCHORS[seg + 1]!);
  const mix = (a: number, b: number) => Math.round(a + (b - a) * f);
  return `rgb(${mix(r0!, r1!)},${mix(g0!, g1!)},${mix(b0!, b1!)})`;
}

/**
 * Wedges run past the rim and ONE round clip cuts them. Each used to end on
 * the rim itself, so its softened edge was drawn again by its neighbour's
 * overlap and the circle came out jagged.
 */
export function PieDot({ colors, size = 22, rainbow = false }: { colors: string[]; size?: number; rainbow?: boolean }) {
  const r = size / 2;
  const round = { width: size, height: size, borderRadius: r };
  if (!rainbow && colors.length === 0) return <View style={[s.ring, round]} />;
  if (!rainbow && colors.length === 1) return <View style={[round, { backgroundColor: colors[0] }]} />;
  const n = rainbow ? 48 : colors.length;
  const at = (turn: number, over: number) => {
    const a = turn * 2 * Math.PI - Math.PI / 2 + over;
    return `${r + size * Math.cos(a)} ${r + size * Math.sin(a)}`;
  };
  return (
    <View style={[round, s.clip]}>
      <Svg width={size} height={size}>
        {Array.from({ length: n }, (_, i) => (
          <Path
            key={i}
            d={`M ${r} ${r} L ${at(i / n, -0.02)} A ${size} ${size} 0 0 1 ${at((i + 1) / n, 0.02)} Z`}
            fill={rainbow ? conicColor((i + 0.5) / n) : colors[i]}
          />
        ))}
      </Svg>
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  ring: { borderWidth: 2, borderColor: T.dim },
  clip: { overflow: 'hidden' },
}));
