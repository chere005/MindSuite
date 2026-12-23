import type React from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { PHONE_TABS, type View as PlanView } from '@planmind/core';
import { T, themed } from '../../theme';
import { useTurnSpot } from '../day/todoDrop';
import { Box, Btn, Txt, focusSoon, isWeb } from '../../ui';

/**
 * A period's phone tab bar at the bottom of the page, as the planner's panels draw it (the DOM app's day/DayTabs.ts for the Day: four tabs,
 * every label shown; week/PhoneTabs.ts for the Week, three tabs with labels, and the Month, five tabs with the chosen one's label alone). The
 * Chores view draws it with Chores chosen, so the bar looks the same on both and a tap on another tab goes back to the planner. Its look is the
 * DOM app's .day-tabs / .wm-tabs; the planner's bars (DayTabs, PhoneTabs) are meant to draw the same.
 *
 * A tab names a section only when that section is on the page (aria-controls): the planner's Chores tab leads to a page of its own and controls
 * none; the Chores view's bar controls just the Chores page.
 */
/** After a tab hands the page over (the planner to the Chores view or back), the keyboard goes to the chosen tab of the bar drawn next (focusSoon). */
export const focusChosenTabNext = () => focusSoon(() => document.querySelector<HTMLElement>('#period-panel [role=tab][aria-selected=true]'));

export const LABEL: Record<string, string> = { schedule: 'Schedule', todo: 'To-do', notes: 'Notes', chores: 'Chores', calendar: 'Calendar', priorities: 'Priorities' };

const stroke = { fill: 'none', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const HOUSE = 'M4 11.5 12 4.5l8 7M6 10v9.5h12V10M10 19.5v-5h4v5';
/** The DOM app's tab icons (DayTabs.ts at 22px, PhoneTabs.ts at 20px). */
function TabIcon({ tab, day, color }: { tab: string; day: boolean; color: string }) {
  const size = day ? 22 : 20;
  const body: Record<string, React.ReactNode> = day ? {
    schedule: <><Circle cx={12} cy={12} r={8.5} /><Path d="M12 7.5V12l3 2" /></>,
    todo: <Path d="m4 6.5 1.5 1.5L8 5.5M4 12.5l1.5 1.5L8 11.5M4 18.5 5.5 20 8 17.5M11 7h9M11 13h9M11 19h9" />,
    notes: <><Path d="M7 3.5h8l4 4v13H7z" /><Path d="M15 3.5V8h4M10.5 12.5h6M10.5 16.5h6" /></>,
    chores: <Path d={HOUSE} />,
  } : {
    calendar: <><Rect x={4} y={5} width={16} height={16} rx={3} /><Path d="M8 3v4m8-4v4M4 10h16" /></>,
    priorities: <Path d="M5 21V4m0 0h11l-2 4 2 4H5" />,
    todo: <Path d="m4 7 2 2 3-3M4 17l2 2 3-3M13 8h7M13 18h7" />,
    notes: <Path d="M6 3h8l5 5v13H6zM14 3v5h5M9 13h7M9 17h5" />,
    chores: <Path d={HOUSE} />,
  };
  return <Svg width={size} height={size} viewBox="0 0 24 24" stroke={color} {...stroke} aria-hidden>{body[tab]}</Svg>;
}

/** The bar of `view` with `active` chosen. `select` is called with a tab the person chose (a press, or the arrow keys, Home and End). */
export function PeriodTabBar({ view, active, select }: { view: PlanView; active: string; select: (tab: string, keyboard: boolean) => void }) {
  const tabs = PHONE_TABS[view] as readonly string[];
  const day = view === 'day', many = !day && tabs.length >= 4;
  const insets = useSafeAreaInsets();
  // A to-do held over the Day's Schedule tab turns to it (day/todoDrop.ts): the tab's box, measured by its own layout on web and native.
  const turn = useTurnSpot('schedule', day && active !== 'schedule' && active !== 'chores');
  const controls = (tab: string) => ((active === 'chores') === (tab === 'chores') ? (day ? 'day-tabpanel' : `wm-sec-${tab}`) : undefined);
  const key = (i: number) => (e: { nativeEvent: { key: string }; preventDefault?: () => void }) => {
    const k = e.nativeEvent.key;
    const to = k === 'ArrowRight' ? (i + 1) % tabs.length : k === 'ArrowLeft' ? (i + tabs.length - 1) % tabs.length : k === 'Home' ? 0 : k === 'End' ? tabs.length - 1 : -1;
    if (to < 0) { return; }
    e.preventDefault?.();
    select(tabs[to]!, true);
  };
  return (
    <Box className={day ? 'day-tabs' : 'wm-tabs'} role="tablist" aria-label={`${day ? 'Day' : view === 'week' ? 'Week' : 'Month'} sections`} data={{ n: day ? undefined : tabs.length }}
      style={[s.bar, !day && s.barWm, { paddingBottom: Math.max(day ? 6 : 8, insets.bottom) }]}>
      {tabs.map((tab, i) => {
        const on = tab === active;
        const color = on ? T.text : T.dim;
        return (
          <Btn key={tab} role="tab" id={day ? `day-tab-${tab}` : `wm-tab-${tab}`} className={day ? 'day-tab' : undefined} data={{ tab }}
            label={day ? undefined : LABEL[tab]} aria={{ selected: String(on), controls: controls(tab) }} tabIndex={on ? 0 : -1}
            onPress={() => select(tab, false)} {...(isWeb ? { onKeyDown: key(i) } as object : {})} {...(day && tab === 'schedule' ? { ref: turn.ref, onLayout: turn.onLayout } : {})}
            style={[s.tab, !day && s.tabWm, on && many && s.wide, isWeb && ({ color } as ViewStyle)]}>
            <TabIcon tab={tab} day={day} color={color} />
            <Txt style={[s.labelBox, many && !on && s.hidden]}><Txt style={[s.label, { color }]}>{LABEL[tab]}</Txt></Txt>
            {on ? <View aria-hidden style={s.line} /> : null}
          </Btn>
        );
      })}
    </Box>
  );
}

const s = themed(() => StyleSheet.create({
  bar: { flexDirection: 'row', flexShrink: 0, paddingTop: 4, paddingHorizontal: 4, borderTopWidth: 1, borderTopColor: T.lineSoft, backgroundColor: T.surface },
  barWm: { gap: 2 },
  tab: { flex: 1, flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1, minHeight: 48, paddingVertical: 3, borderRadius: 16, backgroundColor: 'transparent' },
  tabWm: { gap: 2, paddingVertical: 4 },
  // The suite's chosen tab: a short rounded line under the label, no filled block.
  line: { position: 'absolute', bottom: 0, alignSelf: 'center', width: 22, height: 2, borderRadius: 1, backgroundColor: T.accent },
  wide: { flex: 1.8 },
  // The label's own size and line: a shorter line here would cut its top on iOS.
  labelBox: { fontSize: 11, lineHeight: 14 },
  label: { fontSize: 11, lineHeight: 14 },
  // The Month's five tabs show the chosen one's label alone; the others keep theirs as their name (aria-label) and in the page, hidden.
  hidden: { display: 'none' },
}));
