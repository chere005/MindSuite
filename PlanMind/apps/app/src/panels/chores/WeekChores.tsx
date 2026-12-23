import type React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { choreDayLabel, weekChores, type ChoreGridCell, type ChoreGridRow, type WeekChores as Week } from '@planmind/core';
import { tone } from '../../colors';
import type { PanelContext } from '../../store';
import { T, themed } from '../../theme';
import { Box, Btn, Txt, isWeb } from '../../ui';
import { usePhoneText } from '../../Typography';
import { cls } from '../../web';
import { Sections, webColor, writeTurn } from './ChoreRow';

/**
 * The Week's chores, a phone's Chores tab (the DOM app's WeekChores.ts): "Week A" or "Week B", the grid of the daily chores (a cell for each
 * day, a tap on today's or an earlier day's toggles done), then a group for each day with that day's other turns. It lists the days that have
 * rows (Friday and Saturday always). A desktop has no Chores page: the Week there carries none.
 */

const DAY_FULL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const STATE_WORD: Record<ChoreGridCell['state'], string> = { off: 'day off', done: 'done', letgo: 'let go', upcoming: 'coming up', today: 'to do today', missed: 'missed', moved: 'sent to Friday' };

/** A table element on web (the e2e reads thead / th / td), a View on native. */
function El({ tag, className, style, children, ...rest }: { tag: string; className?: string | false; style?: StyleProp<ViewStyle>; children?: React.ReactNode; [k: string]: unknown }) {
  if (!isWeb) { return <View style={style}>{children}</View>; }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { unstable_createElement } = require('react-native-web');
  return unstable_createElement(tag, { ...rest, children, style: [cls(className || undefined), s.reset, style] });
}

function Cell({ ctx, row, cell }: { ctx: PanelContext; row: ChoreGridRow; cell: ChoreGridCell }) {
  const name = `${row.title}, ${choreDayLabel(cell.date)}: ${STATE_WORD[cell.state]}`;
  const strong = cell.state === 'done' || cell.state === 'today' || cell.state === 'missed' || cell.today;
  const color = strong ? T.text : T.dim;
  return (
    <El tag="td" className={`ch-cell ch-s-${cell.state}${cell.today ? ' today' : ''}`} style={[s.cell, cell.today && s.todayCol, webColor(color)]}>
      {cell.canToggle
        ? <Btn className="ch-gbtn" data={{ act: 'cell', cell: true, rule: row.rule.id, date: cell.date }} label={`${name}. Tap to mark it ${cell.state === 'done' ? 'not done' : 'done'}`}
            onPress={() => writeTurn(ctx, row.rule.id, cell.date, undefined, 'check')} style={[s.gbtn, webColor(color)]}><Txt style={[s.sym, { color }]}>{cell.symbol}</Txt></Btn>
        : <Box className="ch-gsym" role="img" aria-label={name} style={s.gbtn}><Txt style={[s.sym, { color }]}>{cell.symbol}</Txt></Box>}
    </El>
  );
}

function Grid({ ctx, week }: { ctx: PanelContext; week: Week }) {
  const phone = usePhoneText();
  if (!week.grid.length) { return null; }
  return (
    <El tag="table" className="ch-grid" style={s.grid}>
      <El tag="caption" className="sr-only" style={s.srOnly}><Txt>Daily chores</Txt></El>
      <El tag="thead" style={s.group}>
        <El tag="tr" style={s.tr}>
          <El tag="td" style={s.nameCol} />
          {week.columns.map((column, i) => (
            <El key={column.date} tag="th" scope="col" className={`ch-gcol${column.today ? ' today' : ''}`} style={[s.gcol, column.today && s.todayCol, webColor(column.today ? T.text : T.dim)]}>
              <Txt aria-hidden style={[s.gcolText, { color: column.today ? T.text : T.dim }]}>{column.label}</Txt>
              <Txt className="sr-only" style={s.srOnly}>{DAY_FULL[i]}</Txt>
            </El>
          ))}
        </El>
      </El>
      <El tag="tbody" style={s.group}>
        {week.grid.map((row, r) => (
          <El key={row.rule.id} tag="tr" dataSet={{ c: row.color }} style={[s.tr, r > 0 && s.trLine]}>
            <El tag="th" scope="row" className="ch-gname" style={[s.nameCol, s.gname]}>
              <View aria-hidden style={[s.dot, { backgroundColor: tone(row.color).line }]} />
              <Txt numberOfLines={phone ? 2 : 1} style={s.gnameText}>{row.title}</Txt>
            </El>
            {row.cells.map(cell => <Cell key={cell.date} ctx={ctx} row={row} cell={cell} />)}
          </El>
        ))}
      </El>
    </El>
  );
}

export function WeekChores({ ctx }: { ctx: PanelContext }) {
  const week = weekChores(ctx.choreInput, ctx.date);
  return (
    <Box className="ch-week">
      <Txt className="ch-weekhead" role="paragraph" style={s.head}>{week.label}</Txt>
      <Grid ctx={ctx} week={week} />
      <Box className="ch-days" style={s.days}>
        {week.columns.map(column => {
          const group = week.days.find(day => day.date === column.date);
          // A day with nothing to show is nothing.
          if (!group) { return null; }
          const hasRows = group.sections.some(section => section.rows.length);
          return (
            <Box key={group.date} className={`ch-dg${group.today ? ' today' : ''}`} data={{ date: group.date }}>
              <Box className="ch-label" role="heading" aria-level={3} style={[s.label, webColor(group.today ? T.text : T.dim)]}>
                <Txt style={[s.labelText, group.today && { color: T.text }]}>{group.label}</Txt>
                {group.today ? <Txt className="ch-today" style={[s.labelText, s.todayWord]}>today</Txt> : null}
              </Box>
              {group.dayOff
                ? <Txt className="ch-off" role="paragraph" style={s.off}>Day off</Txt>
                : hasRows ? <Box className="ch-list" role="list"><Sections sections={group.sections} ctx={ctx} labels={false} options={{ size: 'big' }} /></Box> : null}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

const s = themed(() => StyleSheet.create({
  reset: { borderWidth: 0, borderStyle: 'solid', margin: 0, padding: 0, minWidth: 0, boxSizing: 'border-box' } as ViewStyle,
  head: { marginBottom: 6, fontSize: 13, fontWeight: '600', color: T.text },
  grid: { width: '100%', flexDirection: 'column', ...(isWeb ? { display: 'flex' } : {}) },
  group: { flexDirection: 'column', ...(isWeb ? { display: 'flex' } : {}) },
  tr: { flexDirection: 'row', alignItems: 'stretch', ...(isWeb ? { display: 'flex' } : {}) },
  trLine: { borderTopWidth: 1, borderTopColor: T.line },
  nameCol: { flex: 1, minWidth: 0 },
  gname: { flexDirection: 'row', alignItems: 'center', ...(isWeb ? { display: 'flex', textAlign: 'left', fontWeight: '400' } as object : {}) },
  gnameText: { flexShrink: 1, fontSize: 13, color: T.text },
  dot: { width: 9, height: 9, borderRadius: 5, marginRight: 7, flexShrink: 0 },
  gcol: { width: 30, height: 22, alignItems: 'center', justifyContent: 'center', ...(isWeb ? { display: 'flex', fontWeight: '400' } as object : {}) },
  gcolText: { fontSize: 11 },
  todayCol: { backgroundColor: T.accentSoft },
  cell: { width: 30, minHeight: 44, ...(isWeb ? { display: 'flex' } : {}) },
  gbtn: { flex: 1, width: '100%', minHeight: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
  sym: { fontSize: 15, lineHeight: 15 },
  srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
  days: { marginTop: 10 },
  label: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, paddingTop: 8, paddingBottom: 3 },
  labelText: { fontSize: 12, fontWeight: '500', lineHeight: 16, color: T.dim },
  todayWord: { fontWeight: '400', color: T.text },
  off: { margin: 0, paddingVertical: 6, fontSize: 13, color: T.dim },
}));
