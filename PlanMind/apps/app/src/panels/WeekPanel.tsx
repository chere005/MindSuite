import type React from 'react';
import { useReducer, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, useWindowDimensions, type ViewStyle } from 'react-native';
import { weekView } from '@planmind/core';
import { useHeld } from '../inplace/quiet';
import { useCtx } from '../store';
import { T, themed } from '../theme';
import { useUi } from '../ui-state';
import { Box, Txt, isWeb } from '../ui';
import { PeriodTabBar } from './chores/ChoresTabBar';
import { NoteBlocks, dropOrphanDrafts, type NoteSpec } from './NoteSection';
import { RightColGrip } from './RightColGrip';
import { useRightColWidth, weekRight } from './right-col-width';
import { PeriodTodos } from './week/PeriodTodos';
import { usePhoneTab } from './week/PhoneTabs';
import { todoHeading } from './todoMark';

/**
 * Week (the DOM app's panels/WeekPanel.ts): Priorities (a text block for each lane) and To-do (one reminder list for the week). Desktop shows
 * both side by side, filling the workspace below the date header, each column scrolling inside itself; a phone shows one at a time behind the
 * bottom tabs and scrolls inside the panel. The lists draw the week as it is at quiet moments (inplace/quiet.ts).
 */
export function WeekPanel() {
  const ctx = useCtx();
  useUi();
  const { width } = useWindowDimensions();
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const forced = useRef(false);
  const rerender = () => { forced.current = true; bump(); };
  const view = useHeld(ctx, weekView(ctx.input, ctx.date), forced.current);
  forced.current = false;
  dropOrphanDrafts(ctx);
  const phone = ctx.phone;
  const [tab, select] = usePhoneTab(ctx, 'week');
  const [bodyWidth, setBodyWidth] = useState(0);
  const gap = Math.round(Math.min(28, Math.max(12, width * 0.02)));
  const rightPx = useRightColWidth(weekRight, bodyWidth, gap);
  const sized = isWeb && !phone && bodyWidth > 0;
  const spec: NoteSpec = { scope: 'week', period: ctx.date, field: 'priorities', label: 'priorities', placeholder: 'What matters this week…' };

  const sections = (
    <>
      <PanelSection sec="priorities" title="Priorities" phone={phone} hidden={phone && tab !== 'priorities'} style={!phone && ws.col}>
        <NoteBlocks spec={spec} lanes={view.priorities} look={phone ? 'phone' : 'tall'} />
      </PanelSection>
      <PanelSection sec="todo" title="To-do" phone={phone} hidden={phone && tab !== 'todo'} style={!phone && [ws.col, sized && { flexGrow: 0, flexBasis: rightPx }]}>
        <PeriodTodos scope="week" open={view.todosOpen} done={view.todosDone} rerender={rerender} style={phone ? undefined : ws.todosDesk} />
      </PanelSection>
    </>
  );
  if (!phone) {
    return (
      <Box className="wm-panel wm-week" data={{ panel: 'week', tab }} style={ws.panel}>
        <Box className="wm-body" style={[ws.bodyDesk, { gap }]} onLayout={(e: any) => setBodyWidth(Math.round(e.nativeEvent.layout.width))}>
          {sections}
          {sized ? <RightColGrip col={weekRight} containerWidth={bodyWidth} gap={gap} width={rightPx} testID="week-cols-grip" /> : null}
        </Box>
      </Box>
    );
  }
  return (
    <Box className="wm-panel wm-week" data={{ panel: 'week', tab }} style={ws.panel}>
      <PhoneBody>{sections}</PhoneBody>
      <PeriodTabBar view="week" active={tab} select={select} />
    </Box>
  );
}

/** A section of a Week or Month panel: its label (screen-reader text on a phone) over what it holds. */
export function PanelSection({ sec, title, phone, hidden, style, labelStyle, children, data }: {
  sec: string; title: string; phone: boolean; hidden?: boolean; style?: unknown; labelStyle?: unknown; children: React.ReactNode; data?: Record<string, string | number>;
}) {
  return (
    <Box role="region" className={sec === 'notes' ? 'wm-sec wm-notes' : 'wm-sec'} id={`wm-sec-${sec}`} data={{ sec, ...data }} {...{ 'aria-labelledby': `wm-h-${sec}` } as object}
      style={[ws.sec, style as ViewStyle, hidden && ws.gone]}>
      <Txt heading={2} className="panel-label" id={`wm-h-${sec}`} style={[ws.label, labelStyle as object, sec === 'todo' && !phone && todoHeading(false), phone && ws.srOnly]}>{title}</Txt>
      {children}
    </Box>
  );
}

/** The phone's panel body: it scrolls inside the panel, above the tab bar. */
export function PhoneBody({ children }: { children: React.ReactNode }) {
  if (isWeb) { return <Box className="wm-body" style={[ws.bodyPhone, ws.bodyPad, ws.webScroll]}>{children}</Box>; }
  return <ScrollView style={ws.bodyPhone} contentContainerStyle={ws.bodyPad}>{children}</ScrollView>;
}

export const ws = themed(() => StyleSheet.create({
  panel: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minHeight: 0, minWidth: 0, flexDirection: 'column' },
  bodyDesk: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: 0, flexDirection: 'row', alignItems: 'stretch', position: 'relative' },
  col: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, minHeight: 0, flexDirection: 'column' },
  todosDesk: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: 0, ...Platform.select({ web: { overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain', scrollbarWidth: 'thin', scrollPaddingBlock: 4 } as object, default: {} }) },
  bodyPhone: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: 0, backgroundColor: T.bg },
  bodyPad: { paddingTop: 14, paddingHorizontal: 16, paddingBottom: 20 },
  // No scroll anchoring: a row that moves above the view (a done row reopened) must not scroll the body; the DOM app redrew the list, which had none.
  webScroll: { overflowY: 'auto', overflowX: 'hidden', WebkitOverflowScrolling: 'touch', overflowAnchor: 'none' } as unknown as ViewStyle,
  sec: { minWidth: 0 },
  label: { fontSize: 12, fontWeight: '500', lineHeight: 16, color: T.dim, marginBottom: 10 },
  srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
  gone: { display: 'none' },
}));
