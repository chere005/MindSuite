import type { DayTab } from '@planmind/core';
import { PeriodTabBar } from '../chores/ChoresTabBar';

/**
 * The Day's phone bottom bar (PHONE_TABS.day; the DOM app's day/DayTabs.ts). It is the one period tab bar the Chores view draws too
 * (chores/ChoresTabBar.tsx PeriodTabBar), so the bar looks the same on both, position for position; a tap on another tab goes back to the planner.
 * Arrow keys, Home and End move along it as in Week and Month.
 */
export function DayTabs({ active, onPick }: { active: DayTab; onPick(tab: DayTab): void }) {
  return <PeriodTabBar view="day" active={active} select={tab => onPick(tab as DayTab)} />;
}
