import { PHONE_TABS } from '@planmind/core';
import type { PanelContext } from '../../store';
import { ui } from '../../ui-state';
import { isWeb } from '../../ui';

/**
 * The phone tab of the Week and Month panels (the DOM app's week/PhoneTabs.ts; the bar itself is chores/ChoresTabBar.tsx PeriodTabBar). The
 * tab stays chosen while the period changes or the panel redraws (ui-state). On a desktop the bar is not drawn and every section shows; on a
 * phone the chosen tab's section alone is shown, the others stay on the page, hidden. The Chores tab is not a section of the panel: it hands
 * the page to the Chores view, and the keyboard goes to that view's own bar.
 */
export function usePhoneTab(ctx: PanelContext, view: 'week' | 'month'): [string, (tab: string, keyboard: boolean) => void] {
  let tab = ui.tab(view);
  if (!(PHONE_TABS[view] as readonly string[]).includes(tab) || tab === 'chores') { tab = PHONE_TABS[view][0]; }
  const select = (next: string, keyboard: boolean) => {
    if (next === 'chores') {
      ctx.setChores(true);
      if (isWeb) { setTimeout(() => document.querySelector<HTMLElement>('#period-panel [role=tab][aria-selected=true]')?.focus(), 0); }
      return;
    }
    ui.setTab(view, next);
    if (keyboard && isWeb) { setTimeout(() => document.getElementById(`wm-tab-${next}`)?.focus(), 0); }
  };
  return [tab, select];
}
