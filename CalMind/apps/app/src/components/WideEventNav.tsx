/**
 * The navigator of the Calendar: the events ahead on the calendars that show,
 * by week and month or by calendar (core's eventsahead.ts), with a switch
 * between the two above the list. A click on one goes to its day and opens it;
 * it stays marked for as long as it is open, however it was opened.
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { aheadByCalendar, aheadByWeek, eventsAhead, type AheadGroup, type AheadRow, type AheadSource } from '@calmind/core';
import { RING, ringPad } from '../ring';
import { themed, T } from '../theme';
import { Text } from '../Typography';
import { navScroll, putSearchAway, setCurrentSection, setNavigator, useHoldsCurrent, useIsCurrentSection, useKeptIds } from './navpane';
import { NavHeading, NavList, NavRow } from './WideNavRows';

type Grouping = 'week' | 'calendar';
/** Kept on the device, as Month, Week or List is: a set that holds the grouping when it is not the usual one. */
function useGrouping(): [Grouping, (by: Grouping) => void] {
  const [kept, keep] = useKeptIds('calmind.navGrouping');
  return [kept.has('calendar') ? 'calendar' : 'week', (by) => keep('calendar', by === 'calendar')];
}

type Ahead = ReturnType<typeof eventsAhead> & { today: string };
type Doors = { open: (id: string, day: string) => void; go: (day: string) => void };

/** The Calendar screen's half. On a phone it is off. */
export function useEventNav({ on, sources, today, openId, onOpen, onDay }: {
  on: boolean;
  sources: readonly AheadSource[];
  today: string;
  /** The event open in the pane. */
  openId: string | null;
  onOpen: (id: string, day: string) => void;
  onDay: (day: string) => void;
}) {
  // By content: the records are new on every write, whatever it was to.
  const listed = useMemo(() => (on ? JSON.stringify({ ...eventsAhead(sources, today), today }) : null), [on, sources, today]);
  const live = useRef({ onOpen, onDay });
  live.current = { onOpen, onDay };
  const doors = useMemo<Doors>(() => ({
    open: (id, day) => { putSearchAway(); live.current.onOpen(id, day); },
    go: (day) => { putSearchAway(); live.current.onDay(day); },
  }), []);
  const body = useMemo(() => (listed === null ? null : <EventNav ahead={JSON.parse(listed) as Ahead} doors={doors} />), [listed, doors]);
  useEffect(() => { if (body) setNavigator({ section: 'calendar', body, head: <GroupSwitch /> }); }, [body]);
  useEffect(() => (on ? () => setNavigator(null) : undefined), [on]);
  useEffect(() => { if (on) setCurrentSection(openId); }, [on, openId]);
}

function EventNav({ ahead, doors }: { ahead: Ahead; doors: Doors }) {
  const [by] = useGrouping();
  const [shut, setShut] = useKeptIds('calmind.navFolded.calendar');
  const groups = useMemo(() => (by === 'week' ? aheadByWeek(ahead.events, ahead.today) : aheadByCalendar(ahead.events, ahead.calendars, ahead.today)), [by, ahead]);
  // The other grouping starts at its top. Before the marked row brings itself into view, which is a later effect.
  useLayoutEffect(() => { navScroll.current?.scrollTo({ y: 0, animated: false }); }, [by]);
  return (
    <NavList section="calendar" style={s.list}>
      {groups.length === 0 && <Text style={s.none}>Nothing ahead</Text>}
      {/* One flat list, so an event that moves to another group is the same row, and keeps the focus. */}
      <View key={by} style={s.list}>
        {groups.flatMap((g, i) => {
          const fold = { open: !shut.has(g.key), onPress: () => setShut(g.key, !shut.has(g.key)) };
          return [
            <View key={g.key} style={i > 0 && s.next}>
              <GroupHeading group={g} fold={fold} onPress={() => (g.day === null ? fold.onPress() : doors.go(g.day))} />
            </View>,
            ...(fold.open ? g.rows.map((r) => <EventRow key={r.key} row={r} level={g.color === undefined ? 0 : 1} open={doors.open} />) : []),
          ];
        })}
      </View>
    </NavList>
  );
}

function GroupHeading({ group: g, fold, onPress }: { group: AheadGroup; fold: { open: boolean; onPress: () => void }; onPress: () => void }) {
  const holds = useHoldsCurrent(g.rows);
  return <NavHeading name={g.name} {...(g.color === undefined ? {} : { color: g.color })} from={g.from} on={holds && !fold.open} fold={fold} onPress={onPress} />;
}

const EventRow = React.memo(function EventRow({ row: r, level, open }: { row: AheadRow; level: 0 | 1; open: Doors['open'] }) {
  const on = useIsCurrentSection(r.key);
  return <NavRow testID="nav-event" level={level} label={r.title} edge={r.when} on={on} onPress={() => open(r.key, r.day)}
    lead={<View style={[s.mark, r.repeats && s.repeats, { backgroundColor: r.color }]} />} />;
}, (a, b) => a.level === b.level && a.open === b.open && a.row.key === b.row.key && a.row.title === b.row.title
  && a.row.when === b.row.when && a.row.day === b.row.day && a.row.color === b.row.color && a.row.repeats === b.row.repeats);

const GROUPINGS: { id: Grouping; label: string; icon: React.ComponentType<{ color: string }> }[] = [
  { id: 'week', label: 'Group by week', icon: WeekIcon },
  { id: 'calendar', label: 'Group by calendar', icon: CalendarsIcon },
];

function GroupSwitch() {
  const [by, setBy] = useGrouping();
  const halves = useRef<Partial<Record<Grouping, View | null>>>({});
  const keys = (id: Grouping) => (Platform.OS === 'web' ? {
    onKeyDown(ev: React.KeyboardEvent) {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      // React Native Web answers Enter on a radio, not Space. An arrow goes to the other one, and must not page the calendar too.
      const arrow = ev.key.startsWith('Arrow');
      if (ev.key !== ' ' && !arrow) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.repeat) return;
      const to: Grouping = !arrow ? id : id === 'week' ? 'calendar' : 'week';
      setBy(to);
      (halves.current[to] as unknown as HTMLElement | null)?.focus();
    },
  } : {});
  return (
    <View testID="nav-grouping" accessibilityRole="radiogroup" accessibilityLabel="Group events" style={s.group}>
      {GROUPINGS.map(({ id, label, icon: Icon }) => (
        <Pressable
          key={id}
          {...keys(id)}
          testID={`nav-by-${id}`}
          accessibilityRole="radio"
          aria-checked={by === id}
          accessibilityLabel={label}
          // RNW drops `title`; set the web hover title on the node.
          ref={(el: View | null) => { halves.current[id] = el; (el as unknown as { setAttribute?: (n: string, v: string) => void } | null)?.setAttribute?.('title', label); }}
          onPress={() => setBy(id)}
          style={[s.half, by === id && s.halfOn]}
        >
          <Icon color={by === id ? T.accent : T.dim} />
        </Pressable>
      ))}
    </View>
  );
}

/** A calendar page with one week filled. */
function WeekIcon({ color }: { color: string }) {
  return (
    <Svg width={18} height={18} viewBox="0 0 18 18">
      <Rect x={2} y={3} width={14} height={13} rx={3} fill="none" stroke={color} strokeWidth={2} />
      <Path d="M 6 1.5 V 4 M 12 1.5 V 4" stroke={color} strokeWidth={2} strokeLinecap="round" />
      <Rect x={5} y={8} width={8} height={4} rx={1} fill={color} />
    </Svg>
  );
}

/** Two calendars' squares, each with its line. */
function CalendarsIcon({ color }: { color: string }) {
  return (
    <Svg width={18} height={18} viewBox="0 0 18 18">
      <Rect x={2} y={2.5} width={5} height={5} rx={1.5} fill={T.kindNote} />
      <Rect x={2} y={10.5} width={5} height={5} rx={1.5} fill={T.folderBlue} />
      <Path d="M 10.5 5 H 16 M 10.5 13 H 16" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

const s = themed(() => StyleSheet.create({
  list: { gap: 2 },
  next: { marginTop: 4 },
  none: { color: T.dim, fontSize: 16, lineHeight: 24, textAlign: 'center', paddingVertical: 5 },
  // The heading's square, a little smaller; round when it repeats.
  mark: { width: 10, height: 10, borderRadius: 3 },
  repeats: { borderRadius: 5 },
  // One outlined capsule with the chosen half as a round pill inside it, 3 in on every side.
  // Its own room below: rows scroll away under the head, not against the capsule.
  group: { flexDirection: 'row', gap: 2, marginBottom: 6, padding: ringPad(2), borderWidth: RING, borderColor: T.line, borderRadius: 999, backgroundColor: T.bg },
  half: { width: 40, height: 30, borderRadius: 999, alignItems: 'center', justifyContent: 'center', outlineOffset: -2 },
  halfOn: { backgroundColor: T.accentSoft },
}));
