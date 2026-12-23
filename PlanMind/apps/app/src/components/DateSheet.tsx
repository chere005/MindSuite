import { RING, ringPad } from '../ring';
import { useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { dayLabel, monthGrid, periodStart, shiftPeriod, type View as PlanView } from '@planmind/core';
import { weekRange } from '../dates';
import { Icon, type IconName } from '../icons';
import { useCtx, type PanelContext } from '../store';
import { T, themed } from '../theme';
import { Box, Btn, FONT, Txt, focusSoon, isWeb } from '../ui';
import { Dialog } from './Dialog';

/**
 * The phone's date selector (approved wireframes): the sheet the date in the top bar opens. A calendar on Day, a Monday-to-Sunday list on
 * Week, a month grid on Month. Picking a date closes the sheet and opens that period; the sheet's own browsing (which month, which weeks)
 * never moves the page until something is picked. Arrow keys move between dates, PageUp and PageDown change month or year, Escape closes.
 * Every style is a sheet style (no inline styles: e2e checks it).
 */
const FIRST = '2000-01-01', LAST = '2099-12-31';
const inRange = (date: string) => date >= FIRST && date <= LAST;
type Cell = { date: string; text: string; small?: string; label: string; out?: boolean };

type Browse = {
  heading: string; today: string; prev: string; next: string; icons: [IconName, IconName];
  title(cursor: string): string;
  /** The cursor after stepping, or null at the end of the range. */
  step(cursor: string, direction: 1 | -1): string | null;
  cells(cursor: string, ctx: PanelContext): Cell[];
  /** The cursor that puts `date` on screen. */
  reveal(cursor: string, date: string): string;
  /** The date an arrow key or page key leads to from `date`, or null. */
  key(key: string, date: string): string | null;
  cursorOf(date: string): string;
  todayOf(ctx: PanelContext): string;
};

const dayBrowse: Browse = {
  heading: 'Choose a day', today: 'Today', prev: 'Previous month', next: 'Next month', icons: ['left', 'right'],
  title: cursor => dayLabel(cursor, { month: 'long', year: 'numeric' }),
  step: (cursor, direction) => { const next = shiftPeriod(cursor, direction, 'month'); return next >= FIRST && next <= '2099-12-01' ? next : null; },
  cells: (cursor, ctx) => monthGrid(cursor).map(({ date, inMonth }) => ({
    date, text: String(Number(date.slice(8))), out: !inMonth,
    label: dayLabel(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) + (date === ctx.today ? ', Today' : ''),
  })),
  reveal: (cursor, date) => date.startsWith(cursor.slice(0, 7)) ? cursor : periodStart(date, 'month'),
  key(key, date) {
    const to = key === 'ArrowLeft' ? shiftPeriod(date, -1, 'day') : key === 'ArrowRight' ? shiftPeriod(date, 1, 'day') : key === 'ArrowUp' ? shiftPeriod(date, -7, 'day') : key === 'ArrowDown' ? shiftPeriod(date, 7, 'day')
      : key === 'PageUp' ? shiftPeriod(date, -1, 'month') : key === 'PageDown' ? shiftPeriod(date, 1, 'month') : null;
    return to && inRange(to) ? to : null;
  },
  cursorOf: date => periodStart(date, 'month'),
  todayOf: ctx => ctx.today,
};

const WEEKS = 5;
const weekBrowse: Browse = {
  heading: 'Choose a week', today: 'This week', prev: 'Earlier weeks', next: 'Later weeks', icons: ['up', 'down'],
  title: () => 'Choose a week',
  step: (cursor, direction) => { const next = shiftPeriod(cursor, direction * WEEKS, 'week'); return inRange(next) ? next : null; },
  cells(cursor, ctx) {
    const thisWeek = periodStart(ctx.today, 'week');
    return Array.from({ length: WEEKS }, (_, i) => shiftPeriod(cursor, i - Math.floor(WEEKS / 2), 'week')).map(monday => ({
      date: monday, text: weekRange(monday),
      small: monday === thisWeek ? 'This week' : monday.slice(0, 4) === ctx.today.slice(0, 4) ? '' : monday.slice(0, 4),
      label: `${weekRange(monday)}, ${monday.slice(0, 4)}, Monday to Sunday${monday === thisWeek ? ', This week' : ''}`,
    }));
  },
  reveal(cursor, date) {
    const first = shiftPeriod(cursor, -Math.floor(WEEKS / 2), 'week'), last = shiftPeriod(cursor, Math.floor(WEEKS / 2), 'week');
    return date < first ? shiftPeriod(date, Math.floor(WEEKS / 2), 'week') : date > last ? shiftPeriod(date, -Math.floor(WEEKS / 2), 'week') : cursor;
  },
  key(key, date) {
    const to = key === 'ArrowUp' ? shiftPeriod(date, -1, 'week') : key === 'ArrowDown' ? shiftPeriod(date, 1, 'week') : null;
    return to && inRange(to) ? to : null;
  },
  cursorOf: date => periodStart(date, 'week'),
  todayOf: ctx => periodStart(ctx.today, 'week'),
};

const monthBrowse: Browse = {
  heading: 'Choose a month', today: 'This month', prev: 'Previous year', next: 'Next year', icons: ['left', 'right'],
  title: cursor => cursor.slice(0, 4),
  step: (cursor, direction) => { const next = shiftPeriod(cursor, direction * 12, 'month'); return inRange(next) ? next : null; },
  cells: (cursor, ctx) => Array.from({ length: 12 }, (_, i) => `${cursor.slice(0, 4)}-${String(i + 1).padStart(2, '0')}-01`).map(first => ({
    date: first, text: dayLabel(first, { month: 'short' }),
    label: dayLabel(first, { month: 'long', year: 'numeric' }) + (first === periodStart(ctx.today, 'month') ? ', This month' : ''),
  })),
  reveal: (cursor, date) => date.startsWith(cursor.slice(0, 4)) ? cursor : `${date.slice(0, 4)}-01-01`,
  key(key, date) {
    const to = key === 'ArrowLeft' ? shiftPeriod(date, -1, 'month') : key === 'ArrowRight' ? shiftPeriod(date, 1, 'month') : key === 'ArrowUp' ? shiftPeriod(date, -3, 'month') : key === 'ArrowDown' ? shiftPeriod(date, 3, 'month')
      : key === 'PageUp' ? shiftPeriod(date, -12, 'month') : key === 'PageDown' ? shiftPeriod(date, 12, 'month') : null;
    return to && inRange(to) ? to : null;
  },
  cursorOf: date => `${date.slice(0, 4)}-01-01`,
  todayOf: ctx => periodStart(ctx.today, 'month'),
};
const BROWSE: Record<PlanView, Browse> = { day: dayBrowse, week: weekBrowse, month: monthBrowse };
const WEEKDAYS = Array.from({ length: 7 }, (_, i) => dayLabel(shiftPeriod('2024-01-01', i, 'day'), { weekday: 'narrow' }));
const chunk = <X,>(list: X[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

export function DateSheet({ close }: { close: () => void }) {
  const ctx = useCtx();
  // The view and the browse are those the sheet opened on.
  const [view] = useState(ctx.view);
  const browse = BROWSE[view];
  const [cursor, setCursor] = useState(() => browse.cursorOf(ctx.date));
  /** The date a key moved to: it takes the one Tab stop and the focus after the draw. */
  const [keyed, setKeyed] = useState<string | null>(null);
  const body = useRef<View>(null);
  const cells = browse.cells(cursor, ctx);
  const today = browse.todayOf(ctx);
  // One stop in the grid for Tab: the date a key moved to, else the open date, else the first one that can be picked.
  const stop = (keyed && cells.find(c => c.date === keyed)) || cells.find(c => c.date === ctx.date) || cells.find(c => inRange(c.date) && !c.out);

  useLayoutEffect(() => {
    if (!isWeb) { return; }
    const root = body.current as unknown as HTMLElement | null;
    const target = keyed ? root?.querySelector<HTMLElement>(`[data-date="${keyed}"]`) : null;
    if (target) { target.focus(); return; }
  }, [keyed, cursor]);
  // The sheet opens with the focus on its stop in the grid, else Close.
  useLayoutEffect(() => {
    if (!isWeb) { return; }
    const root = body.current as unknown as HTMLElement | null;
    focusSoon(() => root?.querySelector<HTMLElement>('[data-date][tabindex="0"]') ?? document.querySelector<HTMLElement>('.date-sheet [data-close]'));
  }, []);

  const pick = (date: string) => { close(); ctx.go(date, true); };
  const onKey = (date: string) => (e: { nativeEvent: KeyboardEvent; preventDefault(): void }) => {
    const to = browse.key(e.nativeEvent.key, date);
    if (!to) { return; }
    e.preventDefault();
    setCursor(c => browse.reveal(c, to));
    setKeyed(to);
  };
  const dateBtn = (cell: Cell, kind: 'ds-day' | 'ds-week' | 'ds-month', style: object) => {
    const current = cell.date === ctx.date, isToday = cell.date === today;
    return (
      <Btn key={cell.date} className={`${kind}${cell.out ? ' out' : ''}`} data={{ date: cell.date, today: isToday }} label={cell.label}
        aria={{ current: current ? 'date' : 'false' }} disabled={!inRange(cell.date)} tabIndex={cell === stop ? 0 : -1}
        style={(hovered: boolean) => [style, isToday && s.today, hovered && !current && inRange(cell.date) && s.hover, current && s.current, !inRange(cell.date) && s.disabled]}
        onPress={() => pick(cell.date)} {...(isWeb ? { onKeyDown: onKey(cell.date) } as object : {})}>
        {kind === 'ds-week'
          ? <><Txt style={[s.text, current && s.currentText]}>{cell.text}</Txt><Txt style={[s.small, current && s.currentText]}>{cell.small}</Txt></>
          : <Txt style={[s.text, cell.out && s.outText, current && s.currentText]}>{cell.text}</Txt>}
      </Btn>
    );
  };

  const grid = view === 'day'
    ? <Box className="ds-days" role="group" aria-label={dayLabel(cursor, { month: 'long', year: 'numeric' })} style={s.days}>
        <View style={s.gridRow}>{WEEKDAYS.map((w, i) => <Txt key={i} className="ds-weekday" aria-hidden style={s.weekday}>{w}</Txt>)}</View>
        {chunk(cells, 7).map((week, i) => <View key={i} style={s.dayRow}>{week.map(c => dateBtn(c, 'ds-day', s.day))}</View>)}
      </Box>
    : view === 'week'
      ? <Box className="ds-weeks" role="group" aria-label="Weeks" style={s.weeks}>{cells.map(c => dateBtn(c, 'ds-week', s.week))}</Box>
      : <Box className="ds-months" role="group" aria-label={cursor.slice(0, 4)} style={s.months}>
          {chunk(cells, 3).map((row, i) => <View key={i} style={s.monthRow}>{row.map(c => dateBtn(c, 'ds-month', s.month))}</View>)}
        </Box>;

  const stepBtn = (direction: 1 | -1) => {
    const to = browse.step(cursor, direction);
    return (
      <Btn className="icon-button" data={{ step: direction }} label={direction < 0 ? browse.prev : browse.next} disabled={to === null}
        style={(hovered: boolean) => [s.icon, hovered && to !== null && s.hover, to === null && s.disabled]}
        onPress={() => { if (to) { setKeyed(null); setCursor(to); } }}>
        <Icon name={browse.icons[direction < 0 ? 0 : 1]} color={T.dim} />
      </Btn>
    );
  };

  return (
    <Dialog className="sheet date-sheet" label={browse.heading} place="bottom" onClose={close} style={s.sheet}>
      <Box className="sheet-head" style={s.head}>
        {stepBtn(-1)}
        <Txt className="sheet-title" heading={2} style={s.title}>{browse.title(cursor)}</Txt>
        {stepBtn(1)}
      </Box>
      <Box ref={body} className="sheet-body">{grid}</Box>
      <Box className="sheet-actions" style={s.actions}>
        <Btn className="quiet-button" data={{ today: true }} style={(hovered: boolean) => [s.quiet, hovered && s.hover]} onPress={() => pick(ctx.today)}>
          <Txt style={s.quietText}>{browse.today}</Txt>
        </Btn>
        <View style={s.grow} />
        <Btn className="text-button" data={{ close: true }} style={s.textBtn} onPress={close}>
          {(hovered: boolean) => <Txt style={[s.textBtnText, hovered && s.currentHover]}>Close</Txt>}
        </Btn>
      </Box>
    </Dialog>
  );
}

const s = themed(() => StyleSheet.create({
  sheet: { maxHeight: '88%', borderWidth: 0, borderTopWidth: RING, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingTop: ringPad(14), paddingHorizontal: 16, paddingBottom: 16, ...(isWeb ? { overflowY: 'auto' } as object : {}) },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  title: { fontSize: 15, fontWeight: '500', color: T.text, fontFamily: FONT },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  hover: { backgroundColor: T.surface2 },
  disabled: { opacity: 0.3, ...(isWeb ? { cursor: 'default' } as object : {}) },
  days: { gap: 2 },
  gridRow: { flexDirection: 'row' },
  dayRow: { flexDirection: 'row', justifyContent: 'space-around' },
  weekday: { flex: 1, textAlign: 'center', fontSize: 11, color: T.dim, paddingVertical: 4 },
  day: { width: 40, height: 40, borderWidth: RING, borderColor: 'transparent', borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  weeks: { gap: 3 },
  week: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, paddingHorizontal: ringPad(16), borderWidth: RING, borderColor: 'transparent', borderRadius: 999 },
  months: { gap: 6 },
  monthRow: { flexDirection: 'row', gap: 6 },
  month: { flex: 1, minWidth: 0, minHeight: 44, borderWidth: RING, borderColor: 'transparent', borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  today: { borderColor: T.accent },
  current: { backgroundColor: T.accent, borderColor: T.accent },
  text: { fontSize: 14, color: T.text, fontFamily: FONT },
  small: { fontSize: 12, color: T.text, fontFamily: FONT },
  outText: { color: T.dim },
  currentText: { color: T.accentInk },
  actions: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
  grow: { flex: 1 },
  quiet: { borderWidth: RING, borderColor: T.line, borderRadius: 999, paddingVertical: ringPad(7), paddingHorizontal: ringPad(16), minHeight: 44, justifyContent: 'center' },
  quietText: { fontSize: 12, color: T.text, fontFamily: FONT },
  textBtn: { minHeight: 44, paddingHorizontal: 5, justifyContent: 'center' },
  textBtnText: { fontSize: 12, color: T.dim, fontFamily: FONT },
  currentHover: { color: T.text },
}));
