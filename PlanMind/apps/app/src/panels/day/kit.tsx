import { Platform, StyleSheet } from 'react-native';
import type { DayView, Lane, ListRecord } from '@planmind/core';
import { tone } from '../../colors';
import { badColor } from '../../inplace/Inline';
import type { PanelContext } from '../../store';
import { T, themed } from '../../theme';
import { Box, Txt } from '../../ui';

/**
 * What the Day's sections share (the DOM app's DayPanel Kit): the view they draw (held at quiet moments, inplace/quiet.ts), the lane header,
 * the counters and the gutter. The sections get it from DayPanel instead of importing each other.
 */
export type Kit = {
  readonly phone: boolean;
  /** The day as the panel draws it now. */
  readonly view: DayView;
  nameOf(listId: string): string;
  /** Draws the panel again with what the state holds now: the redraw a section asks for itself (an edit opened or closed), never held back. */
  rerender(): void;
};

export const GUT = 34;
export const listName = (lists: readonly ListRecord[], id: string) => lists.find(l => l.id === id)?.name ?? 'That list';
export const makeKit = (ctx: PanelContext, view: DayView, rerender: () => void): Kit => ({
  phone: ctx.phone, view, nameOf: id => listName(ctx.lists, id), rerender,
});

/** A list's swatch: the small dot in its color. */
export function Swatch({ color }: { color: Lane['color'] }) {
  return <Box className="day-sw" style={[ks.sw, { backgroundColor: tone(color).line }]} />;
}

/** The lane names row (aria-hidden); `corner` is a small word over the hour labels. */
export function LaneHead({ lanes, phone, corner }: { lanes: readonly Lane[]; phone: boolean; corner?: string }) {
  return (
    <Box className="day-lanehead" data={{ n: lanes.length }} aria-hidden style={[ks.head, phone && ks.headPhone]}>
      {corner ? <Txt className="day-corner" data={{ corner }} style={ks.corner}>{corner}</Txt> : null}
      {lanes.map(l => (
        <Box key={l.listId} className="day-lane" data={{ c: l.color }} style={ks.lane}>
          <Swatch color={l.color} />
          <Txt numberOfLines={1} style={[ks.laneName, phone && ks.laneNamePhone]}>{`${l.name}${l.you ? ' · you' : ''}`}</Txt>
        </Box>
      ))}
    </Box>
  );
}

/** A "14 / 18" or "2 of 13" counter. */
export function Count({ text, over, kind, style }: { text: string; over: boolean; kind?: string; style?: object }) {
  return <Txt className="day-count" data={{ kind, over: String(over) }} style={[ks.count, over && { color: badColor() }, style, !text && ks.gone]}>{text}</Txt>;
}

export const nowrap = Platform.select({ web: { whiteSpace: 'nowrap' } as object, default: {} });
export const ellipsis = Platform.select({ web: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as object, default: { overflow: 'hidden' } });

export const ks = themed(() => StyleSheet.create({
  label: { fontSize: 12, fontWeight: '500', color: T.dim, marginBottom: 4 },
  labelPhone: { marginBottom: 1, fontSize: 11, lineHeight: 14 },
  sw: { width: 8, height: 8, borderRadius: 4, marginRight: 5, flexShrink: 0 },
  count: { fontSize: 11, color: T.dim, ...nowrap },
  gone: { display: 'none' },
  head: { position: 'relative', flexDirection: 'row', gap: 4, paddingLeft: GUT, marginBottom: 4 },
  headPhone: { marginBottom: 2 },
  corner: { position: 'absolute', left: 0, top: 0, width: GUT, fontSize: 11, fontWeight: '600', letterSpacing: 0.4, color: T.dim, pointerEvents: 'none' },
  lane: { flexGrow: 1, flexShrink: 1, flexBasis: 0, flexDirection: 'row', alignItems: 'center', minWidth: 0 },
  // The desktop's line is the font's own (the DOM app's line-height normal), the phone's 16px.
  laneName: { fontSize: 12, color: T.dim, flexShrink: 1, minWidth: 0, ...ellipsis },
  laneNamePhone: { lineHeight: 16 },
}));
