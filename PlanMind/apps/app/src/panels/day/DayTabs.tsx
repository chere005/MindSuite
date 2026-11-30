import { Platform, StyleSheet } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { PHONE_TABS, type DayTab } from '@planmind/core';
import { T, themed } from '../../theme';
import { Box, Btn, Txt, isWeb } from '../../ui';

/**
 * The Day's phone bottom bar (PHONE_TABS.day; the DOM app's day/DayTabs.ts). The Day panel draws it with the chosen tab's section above it;
 * the Chores view draws it again with Chores chosen (`<DayTabs active="chores" onPick={…} />`), so the bar looks the same on both and a tap
 * on another tab goes back to the planner. Arrow keys, Home and End move along it as in Week and Month.
 */
const TAB_LABEL: Record<DayTab, string> = { schedule: 'Schedule', todo: 'To-do', notes: 'Notes', chores: 'Chores' };
const p = (d: string) => <Path d={d} />;
const TAB_ICON: Record<DayTab, React.ReactNode> = {
  schedule: <><Circle cx={12} cy={12} r={8.5} />{p('M12 7.5V12l3 2')}</>,
  todo: p('m4 6.5 1.5 1.5L8 5.5M4 12.5l1.5 1.5L8 11.5M4 18.5 5.5 20 8 17.5M11 7h9M11 13h9M11 19h9'),
  notes: <>{p('M7 3.5h8l4 4v13H7z')}{p('M15 3.5V8h4M10.5 12.5h6M10.5 16.5h6')}</>,
  chores: p('M4 11.5 12 4.5l8 7M6 10v9.5h12V10M10 19.5v-5h4v5'),
};
/** The Chores tab is not a section of the Day panel: only the other tabs control its tab panel (week/PhoneTabs controlsSection). */
const controlsSection = (tab: string, active: string) => (active === 'chores') === (tab === 'chores');

export function DayTabs({ active, onPick, bottomInset = 0 }: { active: DayTab; onPick(tab: DayTab): void; bottomInset?: number }) {
  const tabs = PHONE_TABS.day;
  const keys = isWeb ? {
    onKeyDown: (e: any) => {
      const i = tabs.indexOf(active);
      const to = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i + tabs.length - 1) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
      if (to >= 0) { e.preventDefault(); onPick(tabs[to]!); }
    },
  } : {};
  return (
    <Box role="tablist" aria-label="Day sections" className="day-tabs" style={[ts.bar, { paddingBottom: Math.max(6, bottomInset) }]} {...keys as object}>
      {tabs.map(tab => {
        const on = tab === active;
        return (
          <Btn key={tab} role="tab" id={`day-tab-${tab}`} className="day-tab" data={{ tab }} tabIndex={on ? 0 : -1}
            aria={{ selected: String(on), controls: controlsSection(tab, active) ? 'day-tabpanel' : undefined }} onPress={() => onPick(tab)} style={[ts.tab, on && ts.on]}>
            <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={on ? T.text : T.dim} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden pointerEvents="none">{TAB_ICON[tab]}</Svg>
            <Txt style={[ts.label, on && { color: T.text }]}>{TAB_LABEL[tab]}</Txt>
          </Btn>
        );
      })}
    </Box>
  );
}

const ts = themed(() => StyleSheet.create({
  bar: { flexDirection: 'row', flexShrink: 0, paddingTop: 4, paddingHorizontal: 4, borderTopWidth: 1, borderTopColor: T.lineSoft, backgroundColor: T.surface },
  tab: { flexGrow: 1, flexBasis: 0, alignItems: 'center', justifyContent: 'center', gap: 1, minHeight: 48, paddingVertical: 3, borderRadius: 8 },
  on: { backgroundColor: T.accentSoft, ...Platform.select({ web: { boxShadow: `inset 0 2px 0 ${T.accent}` } as object, default: { borderTopWidth: 2, borderTopColor: T.accent } }) },
  label: { fontSize: 11, color: T.dim },
}));
