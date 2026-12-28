/**
 * The wide layout's month (and fortnight) grid: every cell fills its share of
 * the window and lists what is on its day as TEXT — the phone's cells only
 * have room for marks. A line opens its item; the bare cell selects the day.
 * Pure layout: Calendar builds the lines from the same core calls the day
 * panel uses, so the two cannot disagree about what is on a day.
 */
import { DateBadge, useDateSlot } from './DateBadge';
import { useState } from 'react';
import { Pressable, StyleSheet, View, type GestureResponderHandlers } from 'react-native';
import { Text } from '../Typography';
import { themed, T } from '../theme';
import { CalGlyph, ChefHatGlyph, PageGlyph, TickBoxGlyph } from './KindIcons';

export type CellLine = {
  key: string;
  kind: 'event' | 'reminder' | 'note' | 'recipe' | 'sub';
  text: string;
  /** The time, drawn before the words ("9:00am"). */
  time?: string | null;
  color: string;
  done?: boolean;
  overdue?: boolean;
  onPress: () => void;
  /** Reminders only: the box ticks it. */
  onTick?: () => void;
};

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LINE_H = 18;
/** The weekday names' row, above the weeks. */
export const DOW_H = 28;
const CELL_INSET = 6;

export function WideMonth({ cells, ym, day, today, weekMode, lines, picked, onDay, panHandlers }: {
  cells: string[]; ym: string; day: string; today: string; weekMode: boolean;
  lines: Map<string, CellLine[]>;
  /** The open event's line: tinted on every day it is on, and never left under "+n more". */
  picked: string | null;
  onDay: (d: string) => void; panHandlers?: GestureResponderHandlers;
}) {
  const [h, setH] = useState(0);
  const [showTimes, setShowTimes] = useState(true);
  const rows: string[][] = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
  const dateSlot = useDateSlot();
  const rowH = h > 0 ? (h - DOW_H) / rows.length : 90;
  // As many lines as the cell is tall enough for, the last one giving way to
  // "+n more" when the day holds more.
  const cap = Math.max(1, Math.floor((rowH - dateSlot - 8) / LINE_H));
  return (
    <View testID="cal-grid" style={s.grid} onLayout={({ nativeEvent: { layout } }) => {
      setH(layout.height);
      // A narrow pane can otherwise show only a cut-off time. Preserve the
      // title first and keep the full time in the day panel and spoken label.
      setShowTimes(layout.width / 7 >= 84);
    }} {...panHandlers}>
      <View style={s.dowRow}>
        {WEEKDAYS.map((w) => (
          <View key={w} style={s.column}><Text style={[s.dow, { width: dateSlot + 2 * CELL_INSET }]}>{w}</Text></View>
        ))}
      </View>
      {rows.map((row) => (
        <View key={row[0]} style={s.row}>
          {row.map((d) => {
            const all = lines.get(d) ?? [];
            const over = all.length > cap;
            const shown = over ? all.slice(0, Math.max(0, cap - 1)) : all;
            const hidden = over && picked !== null ? all.slice(shown.length).find((l) => l.key === picked) : undefined;
            // In the last line's place: the others stay where they are.
            if (hidden) shown.splice(-1, 1, hidden);
            const other = !weekMode && !d.startsWith(ym);
            return (
              <Pressable key={d} testID="cal-cell" onPress={() => onDay(d)} aria-selected={d === day} style={s.cell}>
                <View style={[s.numSlot, { height: dateSlot, width: dateSlot }]}>
                  <DateBadge date={d} today={d === today} selected={d === day} outside={other} wide />
                </View>
                {shown.map((l) => (
                  <View key={l.key} style={[s.line, l.key === picked && s.picked, l.key === picked && { backgroundColor: `${l.color}52` }]}>
                    {l.kind === 'reminder' ? (
                      <Pressable testID="cell-tick" accessibilityRole="button" accessibilityLabel="Tick" onPress={l.onTick} style={s.tickHit}>
                        <TickBoxGlyph size={12} color={l.overdue ? T.overdue : l.color} done={l.done} />
                      </Pressable>
                    ) : l.kind === 'event' || l.kind === 'sub' ? (
                      <CalGlyph size={12} color={l.color} />
                    ) : l.kind === 'recipe' ? (
                      <ChefHatGlyph size={12} color={T.accent} />
                    ) : (
                      <PageGlyph size={12} color={l.color} />
                    )}
                    <Pressable testID="cell-line" aria-current={l.key === picked ? 'true' : undefined} style={s.lineBody} onPress={l.onPress}
                      accessibilityLabel={l.time ? `${l.time} ${l.text}` : l.text}>
                      <Text numberOfLines={1} style={[s.lineText, other && s.outsideLine, l.done && s.lineDone, l.key === picked && s.pickedText]}>
                        {showTimes && l.time ? <Text style={s.lineTime}>{l.time} </Text> : null}{l.text}
                      </Text>
                    </Pressable>
                  </View>
                ))}
                {over && shown.length < cap && <Text style={s.more}>+{all.length - shown.length} more</Text>}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  grid: { flex: 1, minHeight: 0, userSelect: 'none', borderTopWidth: 1, borderTopColor: T.lineSoft },
  dowRow: { flexDirection: 'row', height: DOW_H, alignItems: 'center' },
  column: { flex: 1 },
  // Align the weekday with the centre of the date, including its cell inset.
  dow: { textAlign: 'center', color: T.muted, fontSize: 12, fontWeight: '500' },
  row: { flex: 1, flexDirection: 'row', minHeight: 0 },
  cell: { flex: 1, minWidth: 0, overflow: 'hidden', paddingHorizontal: CELL_INSET, paddingTop: 4, paddingBottom: 4, gap: 1, borderRightWidth: 1, borderBottomWidth: 1, borderColor: T.lineSoft },
  numSlot: { justifyContent: 'center', alignItems: 'center' },
  // A real 24px target round the 12px glyph (hitSlop does nothing on web); the
  // negative margin gives the padding back so the line keeps its layout.
  tickHit: { padding: 6, margin: -6 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 5, height: LINE_H },
  // Its calendar's colour at a third, 3 past the line on each side.
  picked: { marginHorizontal: -3, paddingHorizontal: 3, borderRadius: 4 },
  pickedText: { color: T.text, opacity: 1, fontWeight: '600' },
  lineBody: { flex: 1, minWidth: 0 },
  outsideLine: { color: T.muted, opacity: 0.75 },
  lineText: { color: T.text, fontSize: 12 },
  lineTime: { color: T.dim },
  lineDone: { color: T.dim, textDecorationLine: 'line-through' },
  more: { color: T.dim, fontSize: 11, paddingTop: 1 },
}));
