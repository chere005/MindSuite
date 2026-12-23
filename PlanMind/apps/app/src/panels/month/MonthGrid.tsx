import { Pressable, StyleSheet, type ViewStyle } from 'react-native';
import { choreBars, dayLabel, type MonthChoreCell } from '@planmind/core';
import { tone } from '../../colors';
import { useCtx, type PanelContext } from '../../store';
import { T, themed } from '../../theme';
import { Box, Btn, Txt, isWeb } from '../../ui';
import { alpha, ChoreChip, contrast, mixHex } from '../chores/ChoreRow';
import { WEEKS } from './notesFrom';

/**
 * The Month calendar (the DOM app's month/MonthGrid.ts): 42 cells (six Monday-first rows) that show the month's chores, and nothing else that is
 * planned. A cell is a plain box with the date number as its button (it opens that day, with Back to this month in the top bar) and, on a desktop,
 * that day's chores as the owner-tinted chips of the Chores page (ChoreChip: the circle checks it, the title hands that turn to the next owner); on a
 * phone a thin bar in the owner's color for each of the first three turns and "+n" for the rest, with the whole list under the grid (MonthChoresList).
 * The empty part of a cell opens its day too (a mouse or a finger; the number is the keyboard's way in); a chip does its own work and never opens the
 * day. Week A rows are the tinted ones, Week B rows plain; a Saturday is hatched, in the month or not. monthChoreCells decides all of that; this file
 * only draws it.
 *
 * The desktop layout (the side column, the Notes in the sixth row) is MonthPanel's: it draws the weekday heads and the rows with `Dows` and `DayCell`.
 */
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKDAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const FULL = { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' } as const;

/** The weekday heads: the short name on a desktop, the letter on a phone (the name stays for a screen reader). */
export function Dows({ phone }: { phone: boolean }) {
  return <>{DAYS.map((d, i) => (
    <Box key={d} className="wm-dow" style={[gs.dow, phone && gs.dowPhone]}>
      <Txt className="wm-dow-full" style={[gs.dowText, phone && srOnly]}>{d}</Txt>
      <Txt className="wm-dow-letter" aria-hidden style={[gs.dowText, gs.dowLetter, !phone && gs.gone]}>{WEEKDAY[i]![0]}</Txt>
    </Box>
  ))}</>;
}

/** One day. `covered`: a cell the desktop Notes block takes (never a day of the month): on the page, not drawn. */
export function DayCell({ c, phone, covered }: { c: MonthChoreCell; phone: boolean; covered: boolean }) {
  const ctx = useCtx();
  const today = c.date === ctx.today;
  // The accent on its own tint where it reads as small text (4.5 to 1), else the text color, as CalMind's date marks.
  const ink = today ? (contrast(T.accent, T.accentSoft) >= 4.5 ? T.accent : T.text) : c.inMonth ? T.text : T.dim;
  const label = `${dayLabel(c.date, FULL)}${phone && c.rows.length ? `, ${c.rows.length} ${c.rows.length === 1 ? 'chore' : 'chores'}` : ''}`;
  const open = () => ctx.openDay(c.date, 'month');
  const base = !c.inMonth ? T.bg : c.letter === 'A' ? mixHex(T.surface2, T.bg, 0.55) : T.bg;
  const hatch = c.saturday && !today && isWeb ? ({ backgroundImage: `repeating-linear-gradient(135deg, transparent 0 5px, ${alpha(T.text, 0.09)} 5px 6px)` } as ViewStyle) : null;
  const className = `wm-day${c.inMonth ? '' : ' out'}${today ? ' today' : ''}`;
  const data = { date: c.date, letter: c.letter, sat: c.saturday || null, covered: covered || null };
  const style = [gs.day, phone ? gs.dayPhone : gs.dayDesk, { backgroundColor: base }, hatch, covered && !phone && gs.gone, isWeb && ({ color: c.inMonth || today ? T.text : T.dim } as ViewStyle)];
  const body = (
    <>
      <Btn className="wm-day-num" data={{ date: c.date }} label={label} aria={{ current: today ? 'date' : undefined }} onPress={open}
        style={hovered => [gs.num, phone && gs.numPhone, today ? gs.numToday : hovered ? gs.numHover : null, isWeb && ({ color: ink } as ViewStyle)]}>
        {/* The number's circle is a fixed shape: past 1.2 of the text setting its figures would be cut by it. */}
        <Txt maxFontSizeMultiplier={phone ? 1.2 : undefined} style={[gs.numText, phone && gs.numTextPhone, !c.inMonth && gs.numOut, { color: ink }]}>{String(Number(c.date.slice(8)))}</Txt>
      </Btn>
      <Turns c={c} phone={phone} ctx={ctx} />
    </>
  );
  if (!isWeb) {
    return <Pressable accessible={false} onPress={open} style={style as never}>{body}</Pressable>;
  }
  // The empty part of the cell opens the day too; a chip, a button or a field inside it does its own work.
  const onClick = (e: { target: EventTarget }) => { if ((e.target as HTMLElement).closest('.ch-row, button, input')) { return; } open(); };
  return <Box className={className} data={data} style={style} {...{ onClick } as object}>{body}</Box>;
}

/** What the cell holds below its number: the chips of a desktop, the bars of a phone (hidden from a screen reader; the number's name says how many). */
function Turns({ c, phone, ctx }: { c: MonthChoreCell; phone: boolean; ctx: PanelContext }) {
  if (!c.rows.length) { return null; }
  if (phone) {
    const { bars, more } = choreBars(c.rows);
    return (
      <Box className="wm-bars" aria-hidden style={gs.bars}>
        {bars.map(row => <Box key={row.id} className="wm-bar" data={{ c: row.color, state: row.state }} style={[gs.bar, { backgroundColor: tone(row.color).fg }, (row.state === 'done' || row.state === 'letgo' || row.state === 'moved') && gs.faded]} />)}
        {more ? <Txt className="wm-more" style={gs.more}>{`+${more}`}</Txt> : null}
      </Box>
    );
  }
  void ctx;
  return (
    <Box role="list" className="ch-list wm-chores" aria-label={`Chores, ${dayLabel(c.date, { weekday: 'long', month: 'long', day: 'numeric' })}`} style={gs.chores}>
      {c.rows.map(row => <ChoreChip key={row.id} row={row} />)}
    </Box>
  );
}

/** The phone's calendar: the weekday letters and the 42 cells in a seven-column grid (the Calendar tab). */
export function PhoneDays({ cells }: { cells: readonly MonthChoreCell[] }) {
  return (
    <Box className="wm-days" id="wm-sec-calendar" data={{ sec: 'calendar' }} aria-label="Calendar" style={gs.phoneDays}>
      <Box style={gs.row}><Dows phone /></Box>
      {Array.from({ length: WEEKS }, (_, w) => (
        <Box key={w} style={gs.row}>{cells.slice(w * 7, w * 7 + 7).map(c => <DayCell key={c.date} c={c} phone covered={false} />)}</Box>
      ))}
    </Box>
  );
}

const srOnly: ViewStyle = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 };

export const gs = themed(() => StyleSheet.create({
  gone: { display: 'none' },
  row: { flexDirection: 'row', minWidth: 0 },
  phoneDays: { borderTopWidth: 1, borderLeftWidth: 1, borderColor: T.line },
  dow: { width: `${100 / 7}%`, flexGrow: 0, flexShrink: 0, minWidth: 0, height: 29, paddingVertical: 6, alignItems: 'center', justifyContent: 'center', borderRightWidth: 1, borderBottomWidth: 1, borderColor: T.line },
  dowPhone: { height: 'auto' as never, paddingVertical: 4 },
  dowText: { fontSize: 12, lineHeight: 16, color: T.dim, textAlign: 'center' },
  dowLetter: { fontSize: 11 },
  // Seven equal columns: a seventh of the row each (padding and borders inside it), so the Notes block lines up with the weekday heads.
  day: { position: 'relative', width: `${100 / 7}%`, flexGrow: 0, flexShrink: 0, minWidth: 0, flexDirection: 'column', alignItems: 'stretch', gap: 1, borderRightWidth: 1, borderBottomWidth: 1, borderColor: T.line, ...(isWeb ? { cursor: 'pointer' } as object : {}) },
  dayDesk: { minHeight: 0, overflow: 'hidden', paddingTop: 4, paddingHorizontal: 5, paddingBottom: 2 },
  dayPhone: { minHeight: 64, paddingTop: 3, paddingHorizontal: 4, paddingBottom: 4 },
  num: { flexShrink: 0, alignSelf: 'flex-start', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, marginLeft: -1, padding: 0, borderRadius: 12 },
  numPhone: { width: 22, height: 22, borderRadius: 11 },
  numHover: { backgroundColor: T.surface2 },
  numToday: { backgroundColor: T.accentSoft },
  // Trimmed to the figures' own height, so a number centres in its circle whatever the font's line box.
  numText: { fontSize: 13, fontWeight: '600', lineHeight: 13, ...(isWeb ? { textBox: 'trim-both cap alphabetic' } as object : { includeFontPadding: false }) },
  numTextPhone: { fontSize: 13, lineHeight: 13 },
  numOut: { fontWeight: '400' },
  chores: {
    flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minHeight: 0, flexDirection: 'column', gap: 1, paddingHorizontal: 3, marginHorizontal: -3,
    ...(isWeb ? { overflowX: 'hidden', overflowY: 'auto', overscrollBehavior: 'contain', scrollbarWidth: 'thin', scrollPaddingBlock: 3 } as object : { overflow: 'hidden' }),
  },
  bars: { flexDirection: 'column', gap: 3, paddingTop: 3, paddingHorizontal: 2 },
  bar: { height: 5, borderRadius: 3 },
  faded: { opacity: 0.4 },
  more: { alignSelf: 'flex-end', fontSize: 10, lineHeight: 10, color: T.dim },
}));
