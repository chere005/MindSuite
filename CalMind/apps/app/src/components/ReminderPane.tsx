/**
 * The wide Reminders pane's resting cards (the owner, 2026-11-28: "add the
 * sidebar from calendar to reminders"): Today, holding what is late and what is
 * due today, and Coming up, the next few dates with a reminder due. They are
 * the Calendar's day and Coming up cards in the same column (WideShell stacks
 * them under Add and the open reminder's editor, panecards.ts budgets them),
 * built from core's remindersAhead. A row opens its reminder in the editor
 * card, as a Coming up row does on the Calendar.
 *
 * The cards are memoised on what they show, so the store hands WideShell the
 * same object while the list re-renders around it (an inline edit, a drag) and
 * the pane does not rebuild them.
 */
import { useEffect, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { dayHeading, remindersAhead, timeLabel, type Rec, type RemindersAhead } from '@calmind/core';
import { themed, T } from '../theme';
import { Scroll } from '../ui';
import { CalGlyph, TickBoxGlyph } from './KindIcons';
import { PaneCard } from './PaneCard';
import { setRestingPane, type PaneCards } from './restpane';

type ReminderRec = Rec<'reminder'>;

/**
 * Hands WideShell the Reminders' resting cards while `on` (the pane sits
 * beside the list), and takes them back when it goes off or the screen leaves.
 */
export function useReminderPane({ on, recs, folders, today, clock24, onOpen }: {
  on: boolean;
  recs: readonly unknown[];
  /** The folders the list is showing. */
  folders: readonly Rec<'folder'>[];
  today: string;
  clock24: boolean;
  onOpen: (r: ReminderRec) => void;
}) {
  // Reached through a ref: the screen's handler is a new closure every render.
  const open = useRef(onOpen);
  open.current = onOpen;
  const ahead = useMemo<RemindersAhead | null>(
    () => (on ? remindersAhead(recs as Parameters<typeof remindersAhead>[0], today, { folders: folders.map((f) => f.id) }) : null),
    [on, recs, folders, today],
  );
  const cards = useMemo<PaneCards | null>(() => {
    if (!ahead) return null;
    const row = (r: ReminderRec, up: boolean, chip: string, late = false) => (
      <Pressable key={r.id} testID={up ? 'rem-up-row' : 'rem-today-row'} onPress={() => open.current(r)} style={s.row}>
        <TickBoxGlyph size={14} color={late ? T.overdue : T.dim} />
        <Text numberOfLines={1} style={s.rowText}>{r.payload.text}</Text>
        {chip !== '' && <Text style={[s.chip, late && s.chipLate]}>{chip}</Text>}
      </Pressable>
    );
    const shortDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const when = (r: ReminderRec, withDate: boolean) =>
      [withDate ? shortDate(r.payload.due!) : '', timeLabel(r.payload.time, clock24)].filter(Boolean).join(' ');
    const both = ahead.overdue.length > 0 && ahead.today.length > 0;
    const head = (label: string, late: boolean) => (
      <View testID={late ? 'rem-today-head-late' : 'rem-today-head-due'} style={s.head}>
        <Text style={[s.headText, late && s.headLate]}>{label}</Text>
      </View>
    );
    const todayCount = ahead.overdue.length + ahead.today.length;
    return {
      section: 'reminders',
      day: todayCount > 0 ? (
        <PaneCard
          id="day"
          testID="rem-pane-today"
          headProps={{ testID: 'rem-pane-today-head' }}
          header={<>
            <TickBoxGlyph color={T.accent} size={16} />
            <Text accessibilityRole="header" style={s.title}>Today</Text>
            <Text style={s.count}>{todayCount}</Text>
          </>}
        >
          {(onContent) => (
            <Scroll
              testID="rem-today-scroll"
              style={s.scroll}
              contentContainerStyle={s.inner}
              onContentSizeChange={(_w: number, h: number) => onContent(h)}
            >
              {ahead.overdue.length > 0 && (
                <View style={s.group}>
                  {head('OVERDUE', true)}
                  {ahead.overdue.map((r) => row(r, false, when(r, true), true))}
                </View>
              )}
              {ahead.today.length > 0 && (
                <View style={s.group}>
                  {both && head('DUE TODAY', false)}
                  {ahead.today.map((r) => row(r, false, when(r, false)))}
                </View>
              )}
            </Scroll>
          )}
        </PaneCard>
      ) : null,
      upcoming: ahead.later.length > 0 ? (
        <PaneCard
          id="upcoming"
          testID="rem-pane-upcoming"
          headProps={{ testID: 'rem-pane-upcoming-head' }}
          header={<>
            <CalGlyph color={T.accent} size={16} />
            <Text accessibilityRole="header" style={s.title}>Coming up</Text>
          </>}
        >
          {(onContent) => (
            <Scroll
              testID="rem-up-scroll"
              style={s.scroll}
              contentContainerStyle={s.inner}
              onContentSizeChange={(_w: number, h: number) => onContent(h)}
            >
              {ahead.later.map(({ date, reminders }) => (
                <View key={date} testID="rem-up-day" style={s.group}>
                  <View testID="rem-up-head" style={s.head}>
                    <Text style={s.headText}>{dayHeading(date, today)}</Text>
                  </View>
                  {reminders.map((r) => row(r, true, when(r, false)))}
                </View>
              ))}
            </Scroll>
          )}
        </PaneCard>
      ) : null,
    };
  }, [ahead, today, clock24]);
  useEffect(() => { setRestingPane(cards); }, [cards]);
  useEffect(() => () => setRestingPane(null), []);
}

const s = themed(() => StyleSheet.create({
  // The Calendar's Coming up card, line for line: header label, day headings, rows.
  title: { color: T.text, fontSize: 15, fontWeight: '700' },
  count: { color: T.dim, fontSize: 13, fontVariant: ['tabular-nums'], marginLeft: 'auto' },
  scroll: { flexGrow: 0, flexShrink: 1 },
  inner: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 16, gap: 8 },
  group: { gap: 2 },
  head: { paddingTop: 10, paddingBottom: 4, borderBottomWidth: 1, borderBottomColor: T.lineSoft },
  headText: { color: T.muted, fontSize: 12, fontWeight: '700', letterSpacing: 0.6 },
  headLate: { color: T.overdue },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 3, paddingLeft: 8 },
  rowText: { color: T.text, fontSize: 15, flex: 1 },
  chip: { color: T.dim, fontSize: 12 },
  chipLate: { color: T.overdue },
}));
