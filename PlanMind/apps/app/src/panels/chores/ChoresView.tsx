import { StyleSheet, ScrollView, type ViewStyle } from 'react-native';
import { useCtx } from '../../store';
import { themed } from '../../theme';
import { ui } from '../../ui-state';
import { Box, isWeb } from '../../ui';
import { PeriodTabBar } from './ChoresTabBar';
import { DayChores } from './DayChores';
import { MonthChoresList } from './MonthChores';
import { WeekChores } from './WeekChores';

/**
 * The Chores view (the DOM app's ChoresView.ts): the household chart as a page of a phone's own, drawn by the shell instead of the Day, Week
 * or Month panel while `ctx.choresPage`. The planner's panels know nothing of it beyond their Chores tab, and chores ignore the picker: both of
 * us see every chore. It shows the open period (ctx.view and ctx.date), so the drawer, the arrows and the date sheet keep working; it draws
 * that period's bar at the bottom with Chores chosen, and leaves by another tab of it (that tab becomes the planner panel's, and has the
 * focus). A desktop never draws it: there the Day swaps its To-do list for the chores (day/ChoresSection.tsx) and the Month carries them.
 * The picker in the top bar is a grey locked house meanwhile (ListPicker reads ctx.choresPage).
 */
const BAR = {
  day: { panel: 'day-tabpanel', labelled: 'day-tab-chores' },
  week: { panel: 'wm-sec-chores', labelled: 'wm-tab-chores' },
  month: { panel: 'wm-sec-chores', labelled: 'wm-tab-chores' },
} as const;

export function ChoresView() {
  const ctx = useCtx();
  const view = ctx.view, bar = BAR[view];
  const leave = (tab: string) => {
    if (tab === 'chores') { return; }
    ui.setTab(view, tab);
    ctx.setChores(false);
    // The keyboard goes to the chosen tab of the planner's bar, drawn next.
    if (isWeb) { setTimeout(() => document.querySelector<HTMLElement>('#period-panel [role=tab][aria-selected=true]')?.focus(), 0); }
  };
  const body = view === 'day'
    ? <Box className="ch-day" style={s.day}><DayChores ctx={ctx} phone /></Box>
    : view === 'week' ? <WeekChores ctx={ctx} /> : <MonthChoresList />;
  const panelProps = { id: bar.panel, role: 'tabpanel', 'aria-labelledby': bar.labelled } as const;
  return (
    <Box className="ch-view" data={{ panel: 'chores', layout: 'phone', period: view, tab: view }} style={s.view}>
      {view === 'day'
        ? <Box className="ch-body" {...panelProps} style={[s.body, s.bodyDay]}>{body}</Box>
        : isWeb
          ? <Box key={view} className="ch-body ch-scroll" {...panelProps} style={[s.body, s.bodyScroll, s.webScroll]}>{body}</Box>
          : <ScrollView style={s.body} contentContainerStyle={s.bodyScroll} {...panelProps}>{body}</ScrollView>}
      <PeriodTabBar view={view} active="chores" select={leave} />
    </Box>
  );
}

const s = themed(() => StyleSheet.create({
  view: { flex: 1, minWidth: 0, minHeight: 0, flexDirection: 'column' },
  body: { flex: 1, minWidth: 0, minHeight: 0 },
  // The Day: rows 34px, shrinking to 30px; past that the list scrolls inside itself and nothing else does.
  bodyDay: { flexDirection: 'column', overflow: 'hidden', paddingTop: 6, paddingHorizontal: 12, paddingBottom: 4 },
  day: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minHeight: 0, flexDirection: 'column' },
  // The Week and the Month scroll with their body.
  bodyScroll: { paddingTop: 14, paddingHorizontal: 16, paddingBottom: 20 },
  webScroll: { overflowY: 'auto', overflowX: 'hidden', WebkitOverflowScrolling: 'touch' } as unknown as ViewStyle,
}));
