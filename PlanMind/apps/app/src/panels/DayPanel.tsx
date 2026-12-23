import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { PHONE_TABS, dayView, type DayTab } from '@planmind/core';
import { useHeld } from '../inplace/quiet';
import { useCtx } from '../store';
import { T, themed } from '../theme';
import { ui, useUi } from '../ui-state';
import { Box, focusFree, isWeb } from '../ui';
import { focusChosenTabNext } from './chores/ChoresTabBar';
import { RightColGrip } from './RightColGrip';
import { dayRight, useRightColWidth } from './right-col-width';
import { ChoresSection } from './day/ChoresSection';
import { DayNotes } from './day/DayNotes';
import { DayTabs } from './day/DayTabs';
import { edits } from './day/edits';
import { makeKit } from './day/kit';
import * as priorities from './day/PrioritiesSection';
import { ScheduleSection } from './day/ScheduleSection';
import * as todo from './day/TodoSection';
import { isCarrying, watchCarrying } from './day/todoDrop';
import { orphanDrafts } from './week/noteDraft';

/**
 * The Day panel (the DOM app's panels/DayPanel.ts): a composition of the schedule, priorities, to-do and notes sections. On a desktop they
 * sit in two columns (schedule and notes, priorities and to-do). On a phone they are the bottom tabs of PHONE_TABS.day (ui-state's tab):
 * Schedule, To-do (the priorities over the to-dos, one screen), Notes; the Chores tab turns Chores on and the shell then draws its Chores
 * view. On a desktop the Schedule's Chores switch (ctx.chores) swaps the To-do section for the day's chores (ChoresSection).
 *
 * Who a new item is for comes from the top picker (newOwners); an edit never changes it. Every item is edited where it stands (day/edits.ts
 * holds the one that is open). The lists draw the day as it is at quiet moments (inplace/quiet.ts): nothing moves under a pressed pointer,
 * a held key or a focused field; what a section asks for itself (an edit opened or closed) is drawn at once.
 */
export function DayPanel() {
  const ctx = useCtx();
  useUi();
  const { width } = useWindowDimensions();
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const forced = useRef(false);
  const [colsWidth, setColsWidth] = useState(0);
  const rightPx = useRightColWidth(dayRight, colsWidth, COLS_GAP);
  // A to-do held over the Schedule tab carries the phone there: the To-do tab stays mounted, hidden, until that drag ends (day/todoDrop.ts).
  useEffect(() => watchCarrying(bump), []);
  const rerender = () => { forced.current = true; bump(); };
  const phone = ctx.phone;
  const fresh = dayView(ctx.input, ctx.date);
  const view = useHeld(ctx, fresh, forced.current);
  forced.current = false;
  const kit = makeKit(ctx, view, rerender);
  // An edit belongs to its day and to an item that is on the page: another day, or a list chosen that hides it, puts it away.
  edits.page(ctx.date);
  const choresShown = !phone && ctx.chores;
  const visible = new Set([...(choresShown ? [] : todo.keys(view)), ...priorities.keys(view), ...view.schedule.map(c => `event:${c.item.id}`)]);
  edits.prune(key => visible.has(key));

  // Words that were not saved (the add field, an item put away with its save refused, a note's draft) hold back a reload for a new release
  // and make leaving the page ask, from any view (the shell's check, panels/unsent.ts). Drafts of lists that no longer exist cannot be saved
  // or seen: they are dropped.
  useEffect(() => {
    const ids = () => new Set(ctx.lists.map(l => l.id));
    for (const key of orphanDrafts(ctx.drafts.keys(), ids())) { ctx.drafts.delete(key); }
    return undefined;
  });

  // After Enter or Escape on a row the keyboard goes back to that item's button (the render that follows a save has made it again). A to-do whose
  // day was changed is not in this list any more: the keyboard goes to the add field instead, or the first to-do when the list is full.
  const refocusTab = useRef(false);
  useLayoutEffect(() => {
    if (!isWeb) { return; }
    const back = edits.takeBack();
    if (back && focusFree()) {
      const panel = document.querySelector('.day-panel');
      const to = panel?.querySelector<HTMLElement>(`:is(button,input)[data-key="${CSS.escape(back)}"]`)
        ?? (back.startsWith('todo:') ? panel?.querySelector<HTMLElement>('[data-key="todo:add"]') ?? panel?.querySelector<HTMLElement>('.day-todo .day-task-title') : null);
      to?.focus({ preventScroll: true });
    }
    if (refocusTab.current) { refocusTab.current = false; document.getElementById(`day-tab-${ui.tab('day')}`)?.focus(); }
  });

  if (!phone) {
    const one = width > 760 && width <= 900;
    const sized = isWeb && !one && colsWidth > 0;
    return (
      <Box className="day-panel" data={{ panel: 'day', layout: 'wide' }} style={ds.wide}>
        <Box className="day-cols" style={[ds.cols, one && ds.colsOne]} onLayout={(e: any) => setColsWidth(Math.round(e.nativeEvent.layout.width))}>
          <Box className="day-col" style={[ds.col, one && ds.colOneFirst, sized && ds.colLeft]}><ScheduleSection /><DayNotes kit={kit} /></Box>
          <Box className="day-col" style={[ds.col, one && ds.colOne, sized && { flexGrow: 0, flexBasis: rightPx }]}><priorities.PrioritiesSection kit={kit} />{choresShown ? <ChoresSection /> : <todo.TodoSection kit={kit} />}</Box>
          {sized ? <RightColGrip col={dayRight} containerWidth={colsWidth} gap={COLS_GAP} width={rightPx} testID="day-cols-grip" /> : null}
        </Box>
      </Box>
    );
  }
  let tab = ui.tab('day') as DayTab;
  if (!(PHONE_TABS.day as readonly string[]).includes(tab) || tab === 'chores') { tab = 'schedule'; }
  // Chores is not a section of this panel: its tab hands the page to the Chores view.
  const pick = (next: DayTab) => {
    if (next === 'chores') {
      ctx.setChores(true);
      // The keyboard goes to the Chores view's own bar, drawn next, on its chosen tab (as ChoresView's leave does the other way).
      focusChosenTabNext();
      return;
    }
    refocusTab.current = true;
    ui.setTab('day', next);
  };
  // The To-do tab's sections are in a box of their own, so they stay the same elements (the held row and its pointer) when a to-do drag turns to the Schedule tab.
  const todoShown = tab === 'todo', todoKept = todoShown || (tab === 'schedule' && isCarrying());
  const body = <>
    {tab === 'schedule' ? <ScheduleSection key="schedule" /> : null}
    {todoKept ? <Box key="todo" className="day-todotab" style={[ds.todoTab, !todoShown && ds.kept]}><priorities.PrioritiesSection kit={kit} /><todo.TodoSection kit={kit} /></Box> : null}
    {tab === 'notes' ? <DayNotes key="notes" kit={kit} /> : null}
  </>;
  return (
    <Box className="day-panel" data={{ panel: 'day', layout: 'phone', tab }} style={ds.phone}>
      <Box className="day-body" role="tabpanel" id="day-tabpanel" aria-labelledby={`day-tab-${tab}`} style={ds.body}>{body}</Box>
      <DayTabs active={tab} onPick={pick} />
    </Box>
  );
}

const COLS_GAP = 24;

const ds = themed(() => StyleSheet.create({
  // As tall as the host, or as its content at its smallest when that is more: then the host (#period-panel) scrolls, as the DOM app's did.
  wide: { flexGrow: 1, flexShrink: 0, flexBasis: 'auto', minWidth: 0 },
  cols: { flexGrow: 1, flexDirection: 'row', gap: COLS_GAP, position: 'relative' },
  colLeft: { flexGrow: 1, flexBasis: 0 },
  colsOne: { flexDirection: 'column' },
  // One column (761 to 900px): the DOM app's grid rows, minmax(min-content, 1fr) then auto: each column at least as tall as its content, the first
  // taking what is left; the page host scrolls when they are more than the window.
  colOne: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
  colOneFirst: { flexGrow: 1, flexShrink: 0, flexBasis: 'auto' },
  col: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, minHeight: 0, flexDirection: 'column' },
  phone: { flexGrow: 1, flexShrink: 1, minHeight: 0, flexDirection: 'column', backgroundColor: T.bg },
  body: { flexGrow: 1, flexShrink: 1, minHeight: 0, flexDirection: 'column', overflow: 'hidden', paddingTop: 6, paddingHorizontal: 12, paddingBottom: 4 },
  todoTab: { flexGrow: 1, flexShrink: 1, minHeight: 0, flexDirection: 'column' },
  kept: { display: 'none' },
}));
