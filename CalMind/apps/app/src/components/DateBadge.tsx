import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, G, Path } from 'react-native-svg';
import { Text } from '../Typography';
import { T } from '../theme';
import { dateFigures } from './dateFigures';
import { contrast } from './panecolors';

// Both layouts reserve the same space for every day, marked or plain.
const DATE_SLOT = 22;
const RING_WIDTH = 2;
/** The month grid is a fixed shape: its numbers follow the text setting only this far. */
export const GRID_SCALE = 1.35;

function slotForScale(fontScale: number) {
  return Math.max(DATE_SLOT, Math.ceil(20 * Math.min(fontScale, GRID_SCALE)) + RING_WIDTH);
}

export function useDateSlot() {
  return slotForScale(useWindowDimensions().fontScale);
}

const figureBox = Platform.OS === 'web' ? { textBox: 'trim-both cap alphabetic' } : {};

// Use one origin for the circle and the actual glyph bounds. This avoids
// rounding a browser line box and a border to different pixel rows.
function MarkedDate({ day, today, selected }: {
  day: number; today: boolean; selected: boolean;
}) {
  const fontScale = Math.min(useWindowDimensions().fontScale, GRID_SCALE);
  const diameter = slotForScale(fontScale) + RING_WIDTH;
  const radius = diameter / 2;
  // A 648-unit numeral spans ten pixels at the default size, keeping
  // its top and baseline on whole pixel rows at 1×.
  const scale = (10 / 648) * fontScale;
  // In Sage the accent is strong enough for the ring but too light for
  // small numerals on the tinted fill.
  const ink = today && contrast(T.accent, T.accentSoft) >= 4.5 ? T.accent : T.text;
  return (
    <View testID={today ? "cal-today" : "cal-picked-date"} pointerEvents="box-none" style={styles.badge}>
      {/* Retain the date as text for screen readers and text lookup. */}
      <Text step="min" maxFontSizeMultiplier={GRID_SCALE} style={styles.label}>{day}</Text>
      <Svg accessible={false} aria-hidden pointerEvents="none" style={styles.mark} width={diameter} height={diameter}
        viewBox={`${-radius} ${-radius} ${diameter} ${diameter}`}>
        <Circle cx={0} cy={0} r={radius - RING_WIDTH / 2} fill={today ? T.accentSoft : 'none'}
          stroke={selected ? T.accent : 'none'} strokeWidth={RING_WIDTH} />
        <G transform={`scale(${scale} ${-scale})`} fill={ink}>
          {dateFigures(day).map(({ path, x, y }, i) => (
            <Path key={i} d={path} transform={`translate(${x} ${y})`} />
          ))}
        </G>
      </Svg>
    </View>
  );
}

export function DateBadge({ date, today, selected, outside, wide = false }: {
  date: string; today: boolean; selected: boolean; outside: boolean; wide?: boolean;
}) {
  const day = Number(date.slice(8));
  if (today || selected) return <MarkedDate day={day} today={today} selected={selected} />;
  return (
    <View pointerEvents="box-none" style={styles.badge}>
      <Text maxFontSizeMultiplier={GRID_SCALE} style={{
        fontSize: 13, fontWeight: wide ? '600' : '400',
        ...figureBox,
        color: outside ? T.muted : T.text,
        opacity: outside ? (wide ? 0.75 : 0.55) : 1,
        fontVariant: ['tabular-nums'], includeFontPadding: false,
      }}>{day}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { minWidth: DATE_SLOT, minHeight: DATE_SLOT, alignItems: 'center', justifyContent: 'center' },
  label: { opacity: 0, fontSize: 13, includeFontPadding: false },
  mark: { position: 'absolute' },
});
