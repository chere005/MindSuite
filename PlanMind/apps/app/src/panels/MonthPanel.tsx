import { useEffect, useReducer, useRef } from 'react';
import { Platform, StyleSheet, useWindowDimensions } from 'react-native';
import { monthChoreCells, monthView } from '@planmind/core';
import { useHeld } from '../inplace/quiet';
import { useCtx } from '../store';
import { T, themed } from '../theme';
import { ui, useUi } from '../ui-state';
import { Box } from '../ui';
import { PeriodTabBar } from './chores/ChoresTabBar';
import { MonthChoresList } from './chores/MonthChores';
import { DayCell, Dows, PhoneDays } from './month/MonthGrid';
import { WEEKS, notesFrom } from './month/notesFrom';
import { NoteBlocks, dropOrphanDrafts, type NoteSpec } from './NoteSection';
import { PeriodTodos, unsent } from './week/PeriodTodos';
import { usePhoneTab } from './week/PhoneTabs';
import { PanelSection, PhoneBody } from './WeekPanel';

/**
 * Month (the DOM app's panels/MonthPanel.ts): a six-row Monday-first calendar of the month's chores (the same ones, whoever the picker shows:
 * chores are always for both of us) with Priorities and To-do in a column on its left and Notes in the leftover cells of the sixth row (Thursday
 * to Sunday, after the muted next-month days, as the wireframe draws it). Seven equal columns and six equal rows (88px at least): the side column
 * and the Notes take their rows' height and never make them taller. A phone shows one of Calendar, Priorities, To-do, Notes and Chores at a time
 * behind the bottom tabs; its Calendar tab draws a bar for each chore in its cell and, under the grid, the month's chores as the Chores page lists
 * them, all in one scroll. Priorities and Notes are a text block for each lane, stacked in the narrow places.
 */
const HEAD = 29;
const ROW_MIN = 88;

export function MonthPanel() {
  const ctx = useCtx();
  useUi();
  const { width } = useWindowDimensions();
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const forced = useRef(false);
  const rerender = () => { forced.current = true; bump(); };
  const view = useHeld(ctx, monthView(ctx.input, ctx.date), forced.current);
  forced.current = false;
  dropOrphanDrafts(ctx);
  useEffect(() => ui.unsent(unsent), []);
  const phone = ctx.phone;
  const [tab, select] = usePhoneTab(ctx, 'month');
  const cells = monthChoreCells(ctx.choreInput, ctx.date);
  const from = notesFrom(view.grid);
  const spec: Record<'priorities' | 'notes', NoteSpec> = {
    priorities: { scope: 'month', period: ctx.date, field: 'priorities', label: 'priorities', placeholder: 'What matters this month…' },
    notes: { scope: 'month', period: ctx.date, field: 'notes', label: 'notes', placeholder: 'Ideas, plans, things to remember…' },
  };
  const priorities = (style?: unknown) => (
    <PanelSection sec="priorities" title="Priorities" phone={phone} hidden={phone && tab !== 'priorities'} style={style} labelStyle={ms.sideLabel}>
      <NoteBlocks spec={spec.priorities} lanes={view.priorities} look={phone ? 'phone' : 'fit'} />
    </PanelSection>
  );
  const todo = (style?: unknown, list?: unknown) => (
    <PanelSection sec="todo" title="To-do" phone={phone} hidden={phone && tab !== 'todo'} style={style} labelStyle={ms.sideLabel}>
      <PeriodTodos scope="month" open={view.todosOpen} done={view.todosDone} rerender={rerender} style={list as object} />
    </PanelSection>
  );
  const notes = (style?: unknown) => (
    <PanelSection sec="notes" title="Notes" phone={phone} hidden={phone && tab !== 'notes'} style={style} labelStyle={ms.notesLabel} data={{ from }}>
      <NoteBlocks spec={spec.notes} lanes={view.notes} look={phone ? 'phone' : 'cue'} />
    </PanelSection>
  );

  if (phone) {
    return (
      <Box className="wm-panel wm-month" data={{ panel: 'month', tab }} style={ms.panel}>
        <PhoneBody>
          <Box style={tab !== 'calendar' && ms.gone}>
            <PhoneDays cells={cells} />
            <Box className="wm-chorelist" style={ms.chorelist}><MonthChoresList /></Box>
          </Box>
          {priorities()}{todo()}{notes()}
        </PhoneBody>
        <PeriodTabBar view="month" active={tab} select={select} />
      </Box>
    );
  }

  const side = width <= 1000 ? 190 : 250;
  const rows = Array.from({ length: WEEKS }, (_, w) => {
    const week = cells.slice(w * 7, w * 7 + 7);
    const last = w === WEEKS - 1;
    return (
      <Box key={w} style={ms.row}>
        {week.map((c, d) => <DayCell key={c.date} c={c} phone={false} covered={last && d >= from - 1} />)}
        {last ? notes([ms.notes, { width: `${((8 - from) * 100) / 7}%` }]) : null}
      </Box>
    );
  });
  return (
    <Box className="wm-panel wm-month" data={{ panel: 'month', tab }} style={ms.panel}>
      <Box className="wm-body" style={ms.body}>
        <Box className="wm-grid" style={ms.grid}>
          <Box style={[ms.left, { width: side }]}>
            <Box className="wm-corner" aria-hidden style={ms.corner} />
            <Box style={ms.sideHost}>
              <Box className="wm-side" style={ms.side}>
                {priorities(ms.prioritiesSec)}
                {todo(ms.todoSec, ms.todoList)}
              </Box>
            </Box>
          </Box>
          <Box className="wm-days" id="wm-sec-calendar" data={{ sec: 'calendar' }} aria-label="Calendar" style={ms.days}>
            <Box style={ms.head}><Dows phone={false} /></Box>
            {rows}
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

const ms = themed(() => StyleSheet.create({
  panel: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minHeight: 0, minWidth: 0, flexDirection: 'column' },
  gone: { display: 'none' },
  sideLabel: { flexShrink: 0, marginBottom: 6 },
  notesLabel: { alignSelf: 'flex-start', marginBottom: 0, paddingTop: 6, paddingLeft: 2 },
  chorelist: { paddingTop: 6 },
  body: { flexGrow: 1, flexShrink: 0, flexBasis: 'auto', minHeight: 0, flexDirection: 'column' },
  grid: { flexGrow: 1, flexShrink: 0, flexBasis: 'auto', minHeight: HEAD + WEEKS * ROW_MIN, flexDirection: 'row', borderTopWidth: 1, borderLeftWidth: 1, borderColor: T.line },
  left: { flexShrink: 0, flexDirection: 'column' },
  corner: { height: HEAD, flexShrink: 0, borderRightWidth: 1, borderBottomWidth: 1, borderColor: T.line },
  sideHost: { position: 'relative', flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: 0 },
  // The side column is as tall as the calendar's rows, whatever it holds: it scrolls inside itself instead of making the calendar scroll with it.
  side: {
    position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, flexDirection: 'column', gap: 14, paddingVertical: 10, paddingHorizontal: 12,
    borderRightWidth: 1, borderBottomWidth: 1, borderColor: T.line, ...Platform.select({ web: { overflowY: 'auto', overscrollBehavior: 'contain' } as object, default: { overflow: 'hidden' } }),
  },
  // Priorities are as tall as their words, at most two thirds of the column; To-do has the rest, its list scrolling inside itself.
  prioritiesSec: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', minHeight: 0, maxHeight: '66.667%', flexDirection: 'column' },
  todoSec: { flexGrow: 0, flexShrink: 1, flexBasis: 'auto', minHeight: 0, flexDirection: 'column' },
  todoList: { flexGrow: 0, flexShrink: 1, flexBasis: 'auto', minHeight: 108, marginHorizontal: -3, paddingHorizontal: 3, ...Platform.select({ web: { overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain', scrollPaddingBlock: 3 } as object, default: {} }) },
  days: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, flexDirection: 'column' },
  head: { flexDirection: 'row', flexShrink: 0, height: HEAD },
  row: { flexDirection: 'row', flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: ROW_MIN, minWidth: 0 },
  // The Notes take the cells of the sixth row the last day leaves over, and no height from it.
  notes: { flexGrow: 0, flexShrink: 0, minWidth: 0, minHeight: 0, flexDirection: 'row', columnGap: 8, paddingVertical: 4, paddingHorizontal: 6, overflow: 'hidden', borderRightWidth: 1, borderBottomWidth: 1, borderColor: T.line },
}));
