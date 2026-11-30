import type React from 'react';
import { ScrollView, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { dayChores } from '@planmind/core';
import type { PanelContext } from '../../store';
import { T, themed } from '../../theme';
import { Box, Txt, isWeb } from '../../ui';
import { Sections } from './ChoreRow';

/**
 * A box that scrolls inside itself (the DOM app's overflow-y:auto list). On web it is the element itself, so the e2e reads its
 * scrollTop and computed overflow; on native a ScrollView.
 */
export function ScrollBox({ className, label, role, style, children, id, aria }: {
  className: string; label?: string; role?: string; style?: StyleProp<ViewStyle>; children: React.ReactNode; id?: string; aria?: Record<string, string>;
}) {
  if (isWeb) {
    return <Box id={id} className={className} role={role as never} aria-label={label} {...aria} style={[style, s.webScroll]}>{children}</Box>;
  }
  return <ScrollView style={style} aria-label={label}>{children}</ScrollView>;
}

/**
 * The Day's chores (the DOM app's DayChores.ts): today's open turns, then what the week missed (Missed, or Catch-up on a Friday), turns moved
 * or let go, and the done pile at the bottom; a weekly, Week A / Week B or monthly row says so in a badge. Saturday is a day off and has
 * nothing else. A phone fits it on one screen (rows 34px, shrinking to 30px, and the list scrolling inside itself past that); a desktop draws
 * the same list in the box of the Day's To-do list while the Schedule's Chores switch is on (day/ChoresSection.tsx).
 */
export function DayChores({ ctx, phone }: { ctx: PanelContext; phone: boolean }) {
  const day = dayChores(ctx.choreInput, ctx.date);
  if (day.dayOff) { return <Txt className="ch-off" role="paragraph" style={[s.off, phone ? s.offPhone : s.offDesk]}>Day off</Txt>; }
  return (
    <ScrollBox className="ch-list ch-scroll" role="list" label="Chores" style={phone ? s.listPhone : s.listDesk}>
      <Sections sections={day.sections} ctx={ctx} options={{ badge: true, letter: false, size: phone ? 'dayPhone' : 'desk' }} />
    </ScrollBox>
  );
}

const s = themed(() => StyleSheet.create({
  webScroll: { overflowX: 'hidden', overflowY: 'auto', overscrollBehavior: 'contain' } as unknown as ViewStyle,
  // The list is a scroll area, which clips what hangs outside it: its padding (taken back by the margin, so the rows keep their places) leaves the circle's grab area whole.
  listPhone: { position: 'relative', flexGrow: 0, flexShrink: 1, flexBasis: 'auto', minHeight: 0, paddingHorizontal: 12, marginHorizontal: -12 },
  listDesk: { position: 'relative', flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: 13 * 28, paddingHorizontal: 3, marginHorizontal: -3 },
  off: { margin: 0, fontSize: 13, color: T.dim },
  offPhone: { paddingVertical: 10, paddingHorizontal: 2 },
  offDesk: { position: 'relative', flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: 13 * 28, paddingVertical: 6, paddingHorizontal: 3, marginHorizontal: -3, fontSize: 14 },
}));
