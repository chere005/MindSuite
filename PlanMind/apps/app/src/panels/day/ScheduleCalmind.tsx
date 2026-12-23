import { RING, ringPad } from '../../ring';
import React, { useRef, useState } from 'react';
import { StyleSheet, type View, useWindowDimensions } from 'react-native';
import { useDomBits } from './scheduleDom';
import { itemColor, spanBox, timeLabel, type AllDayChip, type CalmindCell, type DayView } from '@planmind/core';
import type { PanelContext } from '../../store';
import { Box, Txt, isWeb } from '../../ui';
import { INSET, halfLine, onGrid, type Win } from './scheduleGeom';
import { SHORT_UP, calPaint, s, GRID_SCALE } from './scheduleStyles';

/**
 * CalMind's events on the Day: faint, under the planner's own entries, and never a control (a tap or a hover goes through a card to the
 * slot under it, so an entry can be put on top of it; the owner, 2026-11-09). A card's place is a fraction of the window and of the lanes
 * (core spanBox and calmindCells), since CalMind's times are not on the quarter hours; overlapping ones share their lane's width. The
 * all-day ones are a read-only strip above the timeline (#171), outside the grid, so nothing in it moves a timed card or a slot.
 */
/** How far the all-day chips' words, and their rows, follow the text setting. */
const ROW_SCALE = 1.35;

export function CalCard({ cell, color, win, width, height, phone }: { cell: CalmindCell; color: string; win: Win; width: number; height: number; phone: boolean }) {
  const larger = Math.min(Math.max(1, useWindowDimensions().fontScale || 1), GRID_SCALE);
  const { event } = cell;
  // The same function that seats the planner's own entries, so the two cannot drift apart.
  const at = spanBox(event.start, event.length, win);
  if (!at) { return null; }
  const end = event.start + event.length;
  const clip = at.clip.split(' ');
  const top = clip.includes('top') ? 0 : INSET, bottom = clip.includes('bottom') ? 0 : INSET;
  const box = { left: cell.x * width + INSET, top: at.y * height + top, width: cell.w * width - 2 * INSET, height: at.h * height - top - bottom };
  const paint = calPaint(event.color, color);
  const roomy = height >= 1008;
  const h = box.height;
  // The look follows the card's height (the DOM app's container queries): a chip for a quarter hour, one line for a half hour, more lines when they fit.
  const chip = h < 13, oneLine = h < 20 || (!roomy && at.n === 2 && h >= 20);
  const steps = h >= 138 ? 8 : h >= 122 ? 7 : h >= 106 ? 6 : h >= 90 ? 5 : h >= 74 ? 4 : h >= 58 ? 3 : h >= 42 ? 2 : 1;
  // The planner's own entries give up their padding on a compact phone (scheduleStyles' evTight), so the words here start where theirs do.
  const pad = roomy ? 4 : phone && at.n > 1 ? 0 : 2;
  // A phone's lines are 18px: no more of them than the card holds.
  const lines = phone ? Math.max(1, Math.min(steps, Math.floor((h - 2 - 2 * pad) / (18 * larger)))) : steps;
  const hideTime = phone || box.width < 96 || chip;
  // A phone app's one-line card: the line ends inside its two 1pt borders, as the planner's half-hour cards do. A browser cuts
  // no letters in a shorter line, so it keeps that one.
  const tight = !isWeb && phone && oneLine && !chip ? halfLine(h - 2, 18, larger, GRID_SCALE) : null;
  const lifted = tight ? { transform: [{ translateY: tight.lift }] } : null;
  return (
    <Box className="day-cal" role="listitem" data={{ c: color, span: cell.span, cal: event.color, clip: at.clip, n: at.n, y: at.y, h: at.h, x: cell.x, w: cell.w }}
      aria-label={`CalMind${cell.owners.length === 2 ? ', both of you' : ''}: ${event.text}, ${timeLabel(event.start)} to ${timeLabel(end)}`}
      style={[s.cal, onGrid(box, width, height), phone && { paddingHorizontal: 6 }]}>
      <Box className="day-cal-in" style={[inline(s.calIn), { backgroundColor: paint.bg, borderColor: paint.border, borderLeftColor: paint.stripe, paddingTop: ringPad(pad), paddingBottom: ringPad(pad) },
        clip.includes('top') && { borderTopLeftRadius: 0, borderTopRightRadius: 0 }, clip.includes('bottom') && { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
        oneLine && !chip && { alignItems: 'center', paddingTop: 0, paddingBottom: 0 }, tight && s.evHalfNative, chip && { overflow: 'visible' }]}>
        <Txt maxFontSizeMultiplier={tight?.cap ?? GRID_SCALE} className="day-cal-time" style={[s.calTime, { color: paint.ink }, hideTime && { display: 'none' }]}>{timeLabel(event.start)}</Txt>
        <Txt maxFontSizeMultiplier={tight?.cap ?? GRID_SCALE} className="day-cal-text" style={[s.calText, { color: paint.ink, WebkitLineClamp: lines } as object, lifted, oneLine && s.calTextOne, oneLine && phone && !isWeb && s.calTextOnePhone,
          chip && { position: 'absolute', top: '50%', marginTop: SHORT_UP, right: 3, flexGrow: 0, flexBasis: 'auto', paddingHorizontal: ringPad(5), borderRadius: 3, backgroundColor: paint.bg, borderWidth: RING, borderColor: paint.border, lineHeight: phone && !isWeb ? 16 : 15 }]}
          numberOfLines={isWeb ? undefined : oneLine || chip ? 1 : lines}>{event.text}</Txt>
      </Box>
    </Box>
  );
}

/** The strip of CalMind's all-day events above the timeline: absent (no element at all) when the day has none. A lane with more than fits ends in a "+N" that lists what it hides. */
export function AllDayStrip({ chips, view, ctx, barOver }: { chips: readonly AllDayChip[]; view: DayView; ctx: PanelContext; barOver: boolean }) {
  const larger = Math.min(Math.max(1, useWindowDimensions().fontScale || 1), ROW_SCALE);
  const [width, setWidth] = useState(0);
  if (!chips.length) { return null; }
  // The all-day rows grow with the text setting, as far as their words do.
  const row = Math.round(22 * larger);
  const rows = Math.max(...chips.map(c => c.row)) + 1;
  const n = Math.min(Math.max(view.lanes.length, 1), 4), lw = width / n;
  return (
    <Box className="day-allday" data={{ rows }} style={[s.allday, barOver && s.barOver]}>
      <Txt maxFontSizeMultiplier={GRID_SCALE} className="day-allday-gut" aria-hidden style={s.alldayGut}>all day</Txt>
      <Box className={`day-allday-chips n${n}`} role="list" aria-label="CalMind all-day events" style={[s.alldayChips, { height: rows * row }]} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
        {chips.map((chip, i) => {
          const box = { left: chip.lane * lw + 1, top: chip.row * row + 1, width: Math.max(0, chip.span * lw - 2) };
          const where = { row: chip.row, lane: chip.lane, span: chip.span };
          if (!chip.cell) {
            const names = chip.hidden.map(h => h.text).join(', ');
            const paint = calPaint(undefined, view.lanes[chip.lane]!.color);
            return (
              <Titled key={`more:${chip.lane}:${chip.row}`} title={names} className="day-ad day-ad-more" role="listitem" data={{ ...where, c: view.lanes[chip.lane]!.color }} aria-label={`${chip.more} more CalMind all-day events: ${names}`}
                style={[s.ad, box, larger > 1 && { height: row - 2 }]}>
                <Box className="day-ad-in" style={[inline(s.adIn), inline(s.adMoreIn), { backgroundColor: paint.bg, borderColor: paint.border, borderLeftColor: paint.border }]}>
                  <Txt maxFontSizeMultiplier={ROW_SCALE} className="day-ad-text" style={[s.adText, ctx.phone && s.adTextPhone, s.adMoreText, { color: paint.ink }]}>{`+${chip.more}`}</Txt>
                </Box>
              </Titled>
            );
          }
          const { item, owners } = chip.cell;
          const color = owners.length === 2 ? itemColor(owners, ctx.lists, ctx.settings) : view.lanes[chip.lane]!.color;
          const paint = calPaint(item.color, color);
          return (
            <Titled key={`${item.id}:${i}`} title={item.text} className="day-ad" role="listitem" data={{ ...where, c: color, cal: item.color }} aria-label={`CalMind all day${owners.length === 2 ? ', both of you' : ''}: ${item.text}`}
              style={[s.ad, box, larger > 1 && { height: row - 2 }]}>
              <Box className="day-ad-in" style={[inline(s.adIn), { backgroundColor: paint.bg, borderColor: paint.border, borderLeftColor: paint.stripe }]}>
                <Txt maxFontSizeMultiplier={ROW_SCALE} className="day-ad-text" style={[s.adText, ctx.phone && s.adTextPhone, { color: paint.ink }]} numberOfLines={isWeb ? undefined : 1}>{item.text}</Txt>
              </Box>
            </Titled>
          );
        })}
      </Box>
    </Box>
  );
}

/** A box with a tooltip (React Native Web does not forward `title`). */
function Titled({ title, ...props }: { title: string } & React.ComponentProps<typeof Box>) {
  const ref = useRef<View>(null);
  useDomBits(ref, {}, { title });
  return <Box ref={ref} {...props} />;
}

/** A style drawn inline, not as React Native Web's atomic classes: the inner box's own class (day-cal-in, day-ad-in) stays the last of its classes, which the e2e suite finds it by. */
const inline = <S,>(style: S) => ({ ...(StyleSheet.flatten(style as never) as object) });
