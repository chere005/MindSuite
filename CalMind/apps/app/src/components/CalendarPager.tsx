import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../Typography';
import { themed, T } from '../theme';
import { CircleBtn, Pill } from '../ui';

export const VIEWS = ['month', 'week', 'list'] as const;
export type CalView = typeof VIEWS[number];
const labels = { month: 'Month', week: 'Week', list: 'List' };
const capBox = Platform.OS === 'web' ? { textBox: 'trim-both cap alphabetic' } : {};

export function CalendarPager({ ym, wide, view, onView, onPage, onToday }: {
  ym: string;
  wide: boolean;
  view: CalView;
  onView: (view: CalView) => void;
  onPage: (direction: -1 | 1) => void;
  onToday: () => void;
}) {
  const month = new Date(`${ym}-15T12:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  return (
    <View style={[s.row, wide && s.wide]}>
      <View style={[s.dates, wide && s.wideDates]}>
        <CircleBtn testID="cal-prev" glyph="‹" label="Previous" size={32} onPress={() => onPage(-1)} />
        <Pressable accessibilityRole="button" accessibilityLabel={`${month}, go to today`} onPress={onToday} hitSlop={6} style={s.monthButton}>
          <Text step="heading" testID="cal-ym" style={[s.month, wide && s.wideMonth]}>{month}</Text>
        </Pressable>
        <CircleBtn testID="cal-next" glyph="›" label="Next" size={32} onPress={() => onPage(1)} />
        {wide && <Pill testID="cal-today" label="Today" onPress={onToday} />}
      </View>
      {/* Compact uses the same view order through swipe gestures. Reserve the
          underline on every tab so the labels never move on selection. */}
      {wide && (
        <View style={s.views}>
          {VIEWS.map((v) => {
            const selected = v === view;
            return (
              <Pressable key={v} testID={`cal-view-${v}`} accessibilityRole="button"
                {...(Platform.OS === 'web' ? { 'aria-pressed': selected } : { 'aria-selected': selected })}
                onPress={() => onView(v)} style={({ pressed }) => [s.tab, pressed && s.pressed]}>
                <Text step="small" style={[s.label, selected && s.active]}>{labels[v]}</Text>
                <View style={[s.indicator, selected && s.underline]} />
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', paddingBottom: 4 },
  wide: { flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 8, paddingHorizontal: 16 },
  dates: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  // Align the arrows and month with the words above the indicator.
  wideDates: { paddingBottom: 6 },
  // Keep the arrows still as the abbreviated month changes.
  monthButton: { minHeight: 32, justifyContent: 'center' },
  month: { color: T.text, fontSize: 15, fontWeight: '600', minWidth: 150, textAlign: 'center' },
  wideMonth: { minWidth: 88, fontSize: 17, ...capBox },
  views: { flexDirection: 'row' },
  tab: {
    minWidth: 56, minHeight: 44, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center',
    // Source Sans ascenders extend above the trimmed cap box.
    ...(Platform.OS === 'web' ? { gap: 5, paddingTop: 1 } : { gap: 1 }),
  },
  label: { color: T.dim, fontSize: 15, fontWeight: '600', includeFontPadding: false, ...capBox },
  active: { color: T.accent },
  indicator: { height: 2, width: 22, borderRadius: 1 },
  underline: { backgroundColor: T.accent },
  pressed: { opacity: 0.6 },
}));
