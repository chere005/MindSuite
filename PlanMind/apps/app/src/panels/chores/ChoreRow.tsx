import { RING, ringPad } from '../../ring';
import type React from 'react';
import { useEffect, useRef } from 'react';
import { CIRCLE_STROKE, checkCircle } from '@mind/core/checkcircle';
import { StyleSheet, View, useWindowDimensions, type TextStyle, type ViewStyle } from 'react-native';
import { choreMark, choreTurns, isSolo, type ChoreRow, type ChoreRowKind, type ChoreSection, type ChoreTap } from '@planmind/core';
import { tone, type Tone, onLine } from '../../colors';
import { useCtx, type PanelContext } from '../../store';
import { T, themed } from '../../theme';
import { Box, Btn, Dom, Txt, isWeb } from '../../ui';
import { cls } from '../../web';
import { CheckMark } from '../../components/CheckMark';
import { usePhoneText } from '../../Typography';

/**
 * The one chore row of the Chores view (Day, Week and Month), and how a tap on it is written (the DOM app's panels/chores/ChoreRow.ts). A row
 * is a turn (a rule on a date) as core chores.ts describes it: an open row has a circle (done / not done) and its title, which is a button that
 * hands that one turn to the next owner; a missed row also has "Fri" (send it to the catch-up Friday) and "Let go"; a catch-up row says where it
 * is from and has "Let go"; a row sent away or let go by hand is dim with a chip that takes that back; a done row is crossed out. A write in
 * flight never disables a tap. The colour of the circle is the owner's (data-c). Which turn a row is comes from its rule and date, read again
 * from the snapshot at tap time, so a row drawn from an older snapshot still writes against the revision held now. The Day's rows say how often
 * they come in a quiet badge ("Weekly", "Week A", "Week B", "Monthly"; none on a daily chore) before their other chips. The Month's rows are
 * chips tinted by their owner (data-state says missed, for its left edge): in the phone's list (MonthChores.tsx) and in the calendar's cells
 * (ChoreChip, drawn by the Month grid); the date chip of the list opens that Day.
 *
 * "Dim" is the dim text colour, never an opacity, so words keep their contrast in every theme (a done or let go chip fades its tint, not its
 * words). Every element the e2e contrast checks read carries its own text colour on web (react-native-web paints words on the inner text, the
 * check reads the element itself).
 */

/** Where the row is drawn, which sets its size and the reach of its small targets (the DOM app's per-page rules of chores.css, day.css, weekmonth.css). */
export type RowSize = 'desk' | 'dayPhone' | 'big' | 'cell';
export type RowOptions = {
  /** The Day's cadence badge (core's `badge`), in place of the bare A / B chip. */
  badge?: boolean;
  /** The phone's month list: a chip with the day of the turn ("Thu 12"), a button that opens that Day. */
  date?: boolean;
  /** Week A / Week B chip; the Month's week groups and the calendar's gutter already say it. */
  letter?: boolean;
  /** The whole title as a tooltip: the calendar's chips are narrow and end a long title in an ellipsis. */
  tip?: boolean;
  /** The Month's look: the row is a chip tinted by its owner. */
  chip?: boolean;
  size?: RowSize;
};

/** What a screen reader hears on the title button: who the turn is for, and what a tap does. */
const titleName = (row: ChoreRow) => (isSolo() ? row.title : `${row.title}, for ${row.ownerName}. Tap to make it for ${row.nextOwnerName}`);

/** The turn a row or a grid cell is, read from the snapshot held now. */
export function turnAt(ctx: PanelContext, rule: string, date: string) {
  return choreTurns(ctx.choreInput.data, ctx.today, date).find(turn => turn.rule.id === rule) ?? null;
}
/** The one write of a tap: the circle (check), the title (owner), Fri (move), Let go and their undo chips; optimistic, as the DOM app's. */
export function writeTurn(ctx: PanelContext, rule: string, date: string, kind: ChoreRowKind | undefined, tap: ChoreTap) {
  const turn = turnAt(ctx, rule, date);
  if (turn) { void ctx.send(choreMark({ ...turn, kind }, tap), { optimistic: true }); }
}

// ---- colour helpers (the DOM app's color-mix() rules) ----
const hex = (c: string) => { const h = c.replace('#', ''); const f = h.length === 3 ? [...h].map(x => x + x).join('') : h; return [0, 2, 4].map(i => parseInt(f.slice(i, i + 2), 16)); };
/** `share` of `a` over `b` (CSS color-mix(in srgb, a share, b)). */
export const mixHex = (a: string, b: string, share: number) => '#' + hex(a).map((v, i) => Math.round(v * share + hex(b)[i] * (1 - share)).toString(16).padStart(2, '0')).join('');
export const alpha = (c: string, a: number) => { const [r, g, b] = hex(c); return `rgba(${r}, ${g}, ${b}, ${a})`; };
const luminance = (c: string) => hex(c).map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
/** WCAG contrast ratio, 1 to 21. */
export const contrast = (a: string, b: string) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** The DOM app's --warn: a red leaned toward the theme's text. */
export const warn = () => mixHex('#e5534b', T.text, 0.55);
/** A text colour on a web element that is not a Text (a button, a list item): the e2e contrast checks read the element's own colour. */
export const webColor = (color: string): ViewStyle | null => (isWeb ? { color } as ViewStyle : null);

/** A target wider than what is drawn (the DOM app's ::before): an invisible box hanging out of its control, which a press on it reaches. */
export function Reach({ v, h }: { v: number; h: number }) {
  return <View style={[s.reach, { top: -v, bottom: -v, left: -h, right: -h }]} />;
}

/** The suite's check circle, in every row: what a row decides is the room it stands in and how tall and wide its target is. */
const CIRCLE = checkCircle();
const CIRCLE_TARGET: Record<RowSize, [number, number]> = { desk: [30, 46], dayPhone: [34, 48], big: [48, 48], cell: [22, 22] };
const circleBox = (size: RowSize) => ({ width: CIRCLE.size, height: CIRCLE.size, borderRadius: CIRCLE.size / 2, borderWidth: CIRCLE.ring, marginHorizontal: ((size === 'cell' ? 14 : 22) - CIRCLE.size) / 2 });
const BTN_REACH: Record<RowSize, [number, number]> = { desk: [3, 6], dayPhone: [3, 6], big: [8, 4], cell: [3, 6] };
const CHIP_REACH: Record<RowSize, [number, number]> = { desk: [6, 4], dayPhone: [6, 4], big: [8, 4], cell: [6, 4] };

/** The circle: a checkbox in the owner's colour (on a chip, the chip's text colour), filled with a tick once done. */
function Circle({ row, size, chip, t, onPress }: { row: ChoreRow; size: RowSize; chip: boolean; t: Tone; onPress: () => void }) {
  const [v, h] = CIRCLE_TARGET[size].map(target => (target - CIRCLE.size) / 2) as [number, number];
  const ring = chip ? t.fg : t.line, fill = ring, tick = chip ? t.bg : onLine();
  const label = `${row.done ? 'Reopen' : 'Complete'} ${row.title}`;
  if (isWeb) {
    // On the web the page's own checkbox, as the Day's to-do circle is (app.css draws it: round, its reach and its tick from these variables).
    return <Dom tag="input" type="checkbox" aria-label={label} checked={row.done} onChange={onPress}
      style={[cls('ch-circle'), circleBox(size), { borderColor: ring, backgroundColor: row.done ? fill : 'transparent',
        '--circle-fg': tick, '--reach-v': `${v}px`, '--reach-h': `${h}px`, '--tick': `${CIRCLE.tick}px` }]} />;
  }
  return (
    <Btn className="ch-circle" role="checkbox" aria={{ checked: String(row.done) }} label={`${row.done ? 'Reopen' : 'Complete'} ${row.title}`}
      hitSlop={{ top: v, bottom: v, left: h, right: h }} onPress={onPress}
      style={[s.circle, circleBox(size), { borderColor: ring }, row.done && { backgroundColor: fill }]}>
      {row.done ? <CheckMark size={CIRCLE.tick} stroke={CIRCLE_STROKE} color={tick} /> : null}
      {isWeb ? <Reach v={v} h={h} /> : null}
    </Btn>
  );
}

/** One row. `ctx` is the panel's (the screen reads useCtx() once; its rows share it). */
export function ChoreRowView({ row, ctx, options = {} }: { row: ChoreRow; ctx: PanelContext; options?: RowOptions }) {
  // Phone text is larger: on the narrowest phones a title takes a second line rather than being cut.
  const narrow = useWindowDimensions().width < 360;
  const phone = usePhoneText() && narrow;
  const size = options.size ?? 'desk', chip = !!options.chip, t = tone(row.color);
  const write = (tap: ChoreTap) => writeTurn(ctx, row.rule.id, row.date, row.kind, tap);
  const faded = row.kind === 'done' || row.kind === 'moved' || row.kind === 'letgo';
  const big = size === 'big', cell = size === 'cell', list = chip && !cell;
  const titleColor = row.kind === 'done' || row.kind === 'moved' || row.kind === 'letgo' ? T.dim : chip ? t.fg : T.text;
  const titleText: TextStyle = { fontSize: big ? 15 : cell ? 12.5 : 14, lineHeight: cell ? 16 : undefined, color: titleColor, textDecorationLine: row.kind === 'done' ? 'line-through' : 'none' };
  const tip = options.tip ? row.title : undefined;
  const [bv, bh] = BTN_REACH[size], [cv, ch] = CHIP_REACH[size];

  const chipBox = (key: string, words: string, extra?: { className?: string; cadence?: string; label?: string }) => (
    <Txt key={key} className={['ch-chip', extra?.className].filter(Boolean).join(' ')} data={{ cadence: extra?.cadence }} {...(extra?.label ? { 'aria-label': extra.label } as object : {})}
      style={[s.chip, cell && s.chipCell]}>{words}</Txt>
  );
  const chipButton = (key: string, words: string, className: string, label: string, onPress: () => void, date = false) => {
    const tinted = date && !faded;
    const [v, h] = date && big ? [12, 6] : [cv, ch];
    return (
      <Btn key={key} className={`ch-chip ${className}`} label={label} hitSlop={{ top: v, bottom: v, left: h, right: h }} onPress={onPress}
        style={[s.chipBtn, cell && s.chipBtnCell, date && s.date, date && { borderColor: tinted ? t.line : T.line }, className === 'ch-undo' && cell && s.undoCell, webColor(date ? (tinted ? t.fg : T.dim) : T.text)]}>
        <Txt style={[s.chipBtnText, cell && s.chipBtnTextCell, date && s.dateText, { color: date ? (tinted ? t.fg : T.dim) : T.text }]}>{words}</Txt>
        {isWeb ? <Reach v={v} h={h} /> : null}
      </Btn>
    );
  };
  const smallButton = (key: string, words: string, act: string, label: string, tap: ChoreTap) => (
    <Btn key={key} className="ch-btn" data={{ act }} label={label} hitSlop={{ top: bv, bottom: bv, left: bh, right: bh }} onPress={() => write(tap)} style={[s.btn, webColor(T.text)]}>
      <Txt style={s.btnText}>{words}</Txt>
      {isWeb ? <Reach v={bv} h={bh} /> : null}
    </Btn>
  );

  const chips: React.ReactNode[] = [];
  if (options.badge && row.badge) { chips.push(chipBox('badge', row.badge, { className: 'ch-badge', cadence: row.cadence })); }
  if (options.letter !== false && row.chip) { chips.push(chipBox('letter', row.chip, { label: `Week ${row.chip}` })); }
  if (row.from) { chips.push(chipBox('from', `from ${row.from}`)); }
  if (options.date) { chips.push(chipButton('date', row.dateLabel, 'ch-date', `Open ${row.dateLabel}`, () => ctx.openDay(row.date, ctx.view), true)); }

  const rowStyle = [
    s.row,
    size === 'desk' && s.rowDesk,
    size === 'dayPhone' && s.rowDayPhone,
    big && s.rowBig,
    cell && s.rowCell,
    chip && [s.rowChip, { backgroundColor: faded ? alpha(t.bg, 0.35) : t.bg }, row.state === 'missed' && { boxShadow: `inset 3px 0 0 ${warn()}` } as ViewStyle],
    list && s.rowList,
    cell && (row.kind === 'moved' || row.kind === 'letgo') && s.rowWrap,
    webColor(chip ? t.fg : T.text),
  ];
  const data = { id: row.id, rule: row.rule.id, date: row.date, kind: row.kind, state: row.state, c: row.color };
  // The tooltip is the title element's title attribute (web), which react-native-web does not draw from a prop.
  const box = useRef<View>(null);
  useEffect(() => {
    if (!isWeb || !tip) { return; }
    (box.current as unknown as HTMLElement | null)?.querySelector('.ch-title')?.setAttribute('title', tip);
  });
  const className = `ch-row ch-${row.kind}`;

  // Sent to Friday, or let go by hand: no circle, the row is dim and its chip takes the choice back.
  if (row.kind === 'moved' || row.kind === 'letgo') {
    const moved = row.kind === 'moved';
    return (
      <Box ref={box} role="listitem" className={className} data={data} style={rowStyle}>
        <View aria-hidden style={[s.ghost, circleBox(size), { borderColor: chip ? t.fg : t.line }]} />
        <Txt className="ch-title" numberOfLines={phone ? 2 : 1}
          style={[s.title, s.titlePlain, cell && s.titleCell, cell && s.titleWrapCell, titleText]}>{row.title}</Txt>
        {chips}
        {chipButton('undo', moved ? '→ Fri' : 'Let go', 'ch-undo', `${row.title} was ${moved ? 'sent to Friday' : 'let go'}. Undo`, () => write(moved ? 'unmove' : 'unletgo'))}
      </Box>
    );
  }
  return (
    <Box ref={box} role="listitem" className={className} data={data} style={rowStyle}>
      <Circle row={row} size={size} chip={chip} t={t} onPress={() => write('check')} />
      <Btn className="ch-title" data={{ act: 'owner' }} label={titleName(row)} disabled={isSolo()} onPress={() => write('owner')}
        style={[s.title, s.titleBtn, list ? s.titleList : phone ? null : s.titleOneLine, cell && s.titleCell, webColor(titleColor), isWeb && ({ textDecorationLine: titleText.textDecorationLine } as ViewStyle)]}>
        <Txt numberOfLines={isWeb || list || phone ? undefined : 1} style={[titleText, isWeb && !list && !phone && s.nowrap, isWeb && (list || phone) && s.wrapAnywhere]}>{row.title}</Txt>
      </Btn>
      {chips}
      {row.kind === 'missed' ? [smallButton('move', 'Fri', 'move', `Move ${row.title} to Friday`, 'move'), smallButton('letgo', 'Let go', 'letgo', `Let go of ${row.title}`, 'letgo')] : null}
      {row.kind === 'catchup' ? smallButton('letgo', 'Let go', 'letgo', `Let go of ${row.title}`, 'letgo') : null}
    </Box>
  );
}

/** A group label (Missed, Catch-up) as an item of the flat list the page draws. */
export function ChoreLabel({ kind, label, size }: { kind: string; label: string; size: RowSize }) {
  return (
    <Box role="listitem" className="ch-label" data={{ kind }} style={[s.labelBox, size === 'desk' && s.labelDesk, size === 'dayPhone' && s.labelDayPhone, webColor(T.dim)]}>
      <Txt style={s.labelText}>{label}</Txt>
    </Box>
  );
}

/** Groups of rows, flat: each group's label (Missed, Catch-up) as an item of its own when it has one. */
export function Sections({ sections, ctx, options = {}, labels = true }: { sections: readonly ChoreSection[]; ctx: PanelContext; options?: RowOptions; labels?: boolean }) {
  return <>{sections.map(section => [
    section.label && labels ? <ChoreLabel key={`label-${section.kind}`} kind={section.kind} label={section.label} size={options.size ?? 'desk'} /> : null,
    ...section.rows.map(row => <ChoreRowView key={row.id} row={row} ctx={ctx} options={options} />),
  ])}</>;
}

/**
 * A chip of the Month (the calendar's cells, drawn by the Month grid inside its `.wm-chores` list; with `date`, a row of the phone's month list):
 * the owner's soft tint behind the row, its circle drawn in the chip's text colour and filled once done. Done, sent away and let go fade the tint,
 * never the words; a missed turn keeps its colour and gains a warning left edge. In a cell the title is one line ending in an ellipsis, with the
 * whole title as its tooltip. `letter` is off by default (the calendar's rows and the list's week groups say it).
 */
export function ChoreChip({ row, date, letter }: { row: ChoreRow; date?: boolean; letter?: boolean }) {
  const ctx = useCtx();
  return <ChoreRowView row={row} ctx={ctx} options={date ? { chip: true, date: true, letter: letter ?? true, size: 'big' } : { chip: true, letter: letter ?? false, tip: true, size: 'cell' }} />;
}

export const choreStyles = themed(() => StyleSheet.create({
  list: { margin: 0, padding: 0 },
  off: { margin: 0, paddingVertical: 6, fontSize: 13, color: T.dim },
}));

const s = themed(() => StyleSheet.create({
  reach: { position: 'absolute' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0, minHeight: 34, borderBottomWidth: 1, borderBottomColor: T.line },
  rowDesk: { minHeight: 32 },
  rowDayPhone: { flexGrow: 0, flexShrink: 1, flexBasis: 34, minHeight: 30 },
  rowBig: { minHeight: 46 },
  rowChip: { borderBottomWidth: 0, borderRadius: 8 },
  rowList: { minHeight: 46, paddingLeft: 8, paddingRight: 10 },
  rowCell: { flexShrink: 0, gap: 4, minHeight: 18, paddingHorizontal: 5 },
  rowWrap: { flexWrap: 'wrap', rowGap: 0 },
  circle: { position: 'relative', zIndex: 1, flexShrink: 0, backgroundColor: 'transparent', alignItems: 'center', justifyContent: 'center', padding: 0 },
  ghost: { flexShrink: 0, opacity: 0.45 },
  title: { flex: 1, minWidth: 0, paddingVertical: 3 },
  titlePlain: {},
  titleBtn: { alignItems: 'flex-start', justifyContent: 'center', backgroundColor: 'transparent', borderWidth: 0, paddingHorizontal: 0 },
  // A web button lays its words out as a line of text, so that its own overflow ends them in an ellipsis (the check reads the button).
  titleOneLine: isWeb ? ({ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' } as unknown as ViewStyle) : {},
  titleList: { alignSelf: 'stretch', paddingVertical: 6 },
  titleCell: { paddingVertical: 0 },
  titleWrapCell: { flexGrow: 1, flexShrink: 1, flexBasis: 54 },
  nowrap: { whiteSpace: 'nowrap' } as unknown as TextStyle,
  // The month list's title wraps, a long word anywhere, rather than run under the date chip.
  wrapAnywhere: { maxWidth: '100%', overflowWrap: 'anywhere', wordBreak: 'break-word' } as unknown as TextStyle,
  chip: { flexShrink: 0, fontSize: 11, lineHeight: 14, color: T.dim, paddingVertical: ringPad(1), paddingHorizontal: ringPad(6), borderWidth: RING, borderColor: T.line, borderRadius: 999, ...(isWeb ? { whiteSpace: 'nowrap' } as object : {}) },
  chipCell: {},
  chipBtn: { position: 'relative', flexShrink: 0, paddingVertical: ringPad(3), paddingHorizontal: ringPad(8), borderWidth: RING, borderColor: T.line, borderRadius: 999, backgroundColor: 'transparent' },
  chipBtnCell: { paddingVertical: 0, paddingHorizontal: ringPad(6) },
  undoCell: { marginLeft: 'auto' },
  chipBtnText: { fontSize: 11, lineHeight: 14, color: T.text, ...(isWeb ? { whiteSpace: 'nowrap' } as object : {}) },
  chipBtnTextCell: { fontSize: 11, lineHeight: 14 },
  date: { marginLeft: 'auto', paddingVertical: 3, paddingHorizontal: 9 },
  dateText: { fontSize: 12 },
  btn: { position: 'relative', flexShrink: 0, alignSelf: 'stretch', marginVertical: 3, paddingHorizontal: ringPad(8), minWidth: 36, borderWidth: RING, borderColor: T.line, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
  btnText: { fontSize: 12, color: T.text },
  labelBox: { margin: 0, paddingTop: 8, paddingBottom: 3 },
  labelDesk: { paddingTop: 10, paddingBottom: 2 },
  labelDayPhone: { flexShrink: 0, paddingTop: 5, paddingBottom: 1 },
  labelText: { fontSize: 12, fontWeight: '500', lineHeight: 16, color: T.dim },
}));
