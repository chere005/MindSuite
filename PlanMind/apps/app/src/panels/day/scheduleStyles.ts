import { RING, ringPad } from '../../ring';
import { Platform, StyleSheet, type TextStyle, type ViewStyle } from 'react-native';
import { tone, isLight, type Tone } from '../../colors';
import { T, themed } from '../../theme';
import { FONT } from '../../ui';
import { GUT, INSET } from './scheduleGeom';

/**
 * The schedule's look: the DOM app's day.css schedule rules as StyleSheets. Colors come from the theme (T) and a color key's tone; the
 * CSS color-mix() mixes of the old sheet are worked out here (mix), so web and native draw the same.
 */
const web = Platform.OS === 'web';
const hex = (c: string) => { const m = /^#?([0-9a-f]{6})$/i.exec(c.trim()); const h = m ? m[1]! : '000000'; return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
const toHex = (c: number[]) => '#' + c.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
/** color-mix(in srgb, a share, b): `share` of `a` over `b`. */
/** How far the timetable's words follow the text setting: its hours are a fixed shape (at 1.2 they are as large as main's at 1.35). */
export const GRID_SCALE = 1.2;

export const mix = (a: string, share: number, b: string) => { const x = hex(a), y = hex(b); return toHex(x.map((v, i) => v * share + y[i]! * (1 - share))); };
/** A color at an alpha (color-mix with transparent). */
export const alpha = (a: string, share: number) => { const [r, g, b] = hex(a); return `rgba(${r}, ${g}, ${b}, ${share})`; };
export const isHex = (c: string | undefined): c is string => !!c && /^#[0-9a-f]{6}$/i.test(c);
/** The web-only CSS a style may carry (RN Web passes it to the element; native ignores it). */
/** Lifts a one-line label drawn over a quarter-hour card to the card's middle: half its 15px line, and its outline (ring.ts) less the pixel it always sat low by. */
export const SHORT_UP = (web ? 'calc(-6.5px - var(--ring, 1px))' : -7.5) as number;
export const webOnly = <S extends object>(style: S): S => (web ? style : {} as S);

/** The coral of the current-time line: a mix with the theme's text so stronger ink stays legible under the stroke. */
export const nowColor = () => mix('#cb5d4d', 0.64, T.text);

/** The tokens of an entry being written: the same block, lifted (day.css .day-ev.day-editing, the light-dark refinement). */
export function editTokens(t: Tone) {
  const light = isLight();
  const edge = light ? mix(t.line, 0.25, t.fg) : mix(t.line, 0.76, t.fg);
  return {
    edge,
    fill: light ? mix(t.bg, 0.62, '#ffffff') : mix(t.bg, 0.88, t.fg),
    ink: mix(t.fg, 0.35, T.text),
    ring: light ? alpha(t.line, 0.35) : 'transparent',
    glow: light ? 'transparent' : alpha(t.line, 0.34),
    shadow: light ? alpha(t.fg, 0.42) : 'rgba(0, 0, 0, 0.7)',
    chip: alpha(t.line, 0.26),
    caret: mix(T.accent, 0.5, mix(t.fg, 0.35, T.text)),
    grip: mix(edge, 0.16, T.bg),
    halo: alpha(T.accent, 0.38),
  };
}

/** A CalMind card's paint: opaque, a tint of the calendar's color over the page, its stripe on the left. */
export function calPaint(cal: string | undefined, key: string | undefined) {
  const base = isHex(cal) ? cal : tone(key as never).line;
  return { bg: mix(base, 0.14, T.bg), border: mix(base, 0.45, T.bg), stripe: base, ink: mix(T.text, 0.72, T.bg) };
}

export const s = themed(() => StyleSheet.create({
  sec: { minWidth: 0, flexGrow: 1, flexShrink: 1, flexBasis: 0, flexDirection: 'column', minHeight: 0 },
  // A desktop's section is never shorter than its heading, lane names and the timeline's least height (the DOM app's min-height auto): in the one
  // column of 761 to 900px the Notes under it start below it and the page host scrolls, instead of the timeline running under the Notes.
  secWide: webOnly({ minHeight: 'auto' } as object),
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  srOnly: { position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', opacity: 0 },
  label: { fontSize: 12, fontWeight: '500', color: T.dim, marginBottom: 4, fontFamily: FONT },
  skip: { position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', borderWidth: 0 },
  // Shown where it is while it has the focus, over the heading's line (it takes no room: a press elsewhere that takes its focus away moves nothing under the pointer).
  skipFocus: { position: 'absolute', left: 64, top: 0, zIndex: 5, width: 'auto' as never, height: 'auto' as never, margin: 0, paddingVertical: ringPad(2), paddingHorizontal: ringPad(8), borderWidth: RING, borderColor: T.line, borderRadius: 6, backgroundColor: T.surface },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
  pillBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 24, paddingHorizontal: ringPad(9), borderWidth: RING, borderColor: T.line, borderRadius: 999, backgroundColor: T.surface },
  pillOn: { backgroundColor: T.accentSoft, borderColor: T.accent },
  pillText: { fontSize: 12, color: T.dim, fontFamily: FONT },
  pillTextOn: { color: T.text },
  half: { flexDirection: 'row', flexShrink: 0, padding: ringPad(1), borderWidth: RING, borderColor: T.line, borderRadius: 999, backgroundColor: T.surface },
  halfBtn: { minWidth: 40, height: 22, paddingHorizontal: 10, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  halfOn: { backgroundColor: T.accentSoft, borderWidth: RING, borderColor: T.accent, paddingHorizontal: ringPad(9) },
  halfText: { fontSize: 12, color: T.dim, fontFamily: FONT },

  lanehead: { position: 'relative', flexDirection: 'row', gap: 4, paddingLeft: GUT, marginBottom: 4 },
  laneheadPhone: { marginBottom: 2 },
  corner: { position: 'absolute', left: 0, top: 0, width: GUT, fontSize: 11, fontWeight: '600', letterSpacing: 0.44, color: T.dim, fontFamily: FONT, lineHeight: 16 },
  lane: { flex: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0 },
  sw: { width: 8, height: 8, borderRadius: 4, marginRight: 5, flexShrink: 0 },
  // The desktop's line is the font's own (the DOM app's line-height normal: 14.5px of Inter at 12px), the phone's 16px.
  laneText: { fontSize: 12, color: T.dim, fontFamily: FONT, flexShrink: 1, minWidth: 0 },
  laneTextPhone: { lineHeight: 16 },

  timeline: { flexGrow: 1, flexShrink: 1, flexBasis: 0, ...webOnly({ overscrollBehavior: 'contain', scrollbarWidth: 'thin', scrollPaddingBlock: 48 } as object) },
  timelineContent: { flexGrow: 1, paddingVertical: 5 },
  barOver: { paddingRight: 16 },
  grid: { flexGrow: 1, flexShrink: 0, flexDirection: 'row', minHeight: 14 * 32 + 1, borderBottomWidth: 1, borderBottomColor: T.line },
  hours: { width: GUT, flexDirection: 'column' },
  hour: { position: 'absolute', left: 0, right: 0, paddingTop: 2, fontSize: 11, color: T.dim, fontFamily: FONT, lineHeight: 13, overflow: 'hidden', ...webOnly({ display: 'block', boxSizing: 'border-box' } as object) },
  hourPhone: { fontSize: 11, lineHeight: 14 },
  lanes: { position: 'relative', flex: 1, minWidth: 0 },
  layer: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  layerNone: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, pointerEvents: 'none' },
  layerBoxNone: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, pointerEvents: 'box-none' },
  slot: { position: 'absolute', padding: 0, borderTopWidth: 1, borderTopColor: T.line, borderLeftWidth: 1, borderLeftColor: T.lineSoft, backgroundColor: 'transparent', ...webOnly({ cursor: 'cell' } as object) },
  slotMid: { position: 'absolute', left: 0, right: 0, top: '50%', height: 1, marginTop: -0.5, backgroundColor: T.lineSoft },
  now: { position: 'absolute', zIndex: 4, left: 0, right: 0, height: 2, marginTop: -1, borderRadius: 999, opacity: 0.72, ...webOnly({ pointerEvents: 'none' } as object) },
  nowDot: { position: 'absolute', left: 0, top: -2.5, width: 7, height: 7, borderRadius: 3.5 },

  ev: { position: 'absolute', zIndex: 1, ...webOnly({ fontSize: 13 } as object), flexDirection: 'row', alignItems: 'baseline', gap: 7, overflow: 'hidden', minHeight: 0, paddingVertical: ringPad(4), paddingHorizontal: ringPad(7), borderRadius: 5, borderWidth: RING,
    ...webOnly({ touchAction: 'pan-y', cursor: 'grab', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none', textAlign: 'left', boxSizing: 'border-box' } as object) },
  evStored: { overflow: 'visible' },
  evPhone: { paddingHorizontal: ringPad(6) },
  evCompact: { paddingVertical: ringPad(2) },
  // A phone's words are larger: the padding gives way, so that an hour still holds two lines of them.
  evTight: { paddingVertical: 0 },
  evN1: { paddingVertical: ringPad(1) },
  evHalfCompact: { alignItems: 'center', paddingVertical: 0 },
  // A phone app keeps the baseline the other cards use: centred boxes of two sizes put the time below the name.
  evHalfNative: { alignItems: 'baseline' },
  evShort: { paddingVertical: 0, borderRadius: 3, zIndex: 'auto' as never },
  evMoving: { zIndex: 5, ...webOnly({ boxShadow: '0 6px 18px rgba(0,0,0,.35)', filter: 'brightness(1.12)' } as object) },
  evSwiped: { paddingRight: ringPad(58) },
  clipTop: { borderTopLeftRadius: 0, borderTopRightRadius: 0 },
  clipBottom: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  evTime: { flexShrink: 0, color: T.dim, fontSize: 11, lineHeight: 16, fontFamily: FONT, ...webOnly({ fontVariantNumeric: 'tabular-nums' } as object) },
  evText: { flexShrink: 1, flexGrow: 0, minWidth: 0, fontSize: 13, lineHeight: 16, fontFamily: FONT, overflow: 'hidden', ...webOnly({ overflowWrap: 'anywhere', display: '-webkit-box', WebkitBoxOrient: 'vertical' } as object) },
  evTextOne: { lineHeight: 14, ...webOnly({ display: 'block', whiteSpace: 'nowrap', textOverflow: 'ellipsis' } as object) },
  // iOS cuts the letters' tops in a line under about 1.26 times their size, so a phone's one-line blocks take a taller line.
  evTextOnePhone: { fontSize: 13, lineHeight: 16 },
  evTimeHalfPhone: { fontSize: 11, lineHeight: 15 },
  shortStripe: { position: 'absolute', zIndex: 2, left: 0, top: 0, bottom: 0, width: 4, borderTopLeftRadius: 3, borderBottomLeftRadius: 3 },
  shortText: { position: 'absolute', zIndex: 2, top: '50%', marginTop: SHORT_UP, right: 3, paddingHorizontal: ringPad(5), borderRadius: 3, lineHeight: 15, borderWidth: RING, ...webOnly({ display: 'block', whiteSpace: 'nowrap', textOverflow: 'ellipsis', maxWidth: 'calc(100% - 10px)' } as object) },
  shortTextPhone: { fontSize: 13, lineHeight: 16 },

  editing: { zIndex: 3, overflow: 'visible' },
  input: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto' as never, minWidth: 0, padding: 0, margin: 0, borderWidth: 0, backgroundColor: 'transparent', fontSize: 13, lineHeight: 16, fontFamily: FONT,
    ...webOnly({ outlineStyle: 'none', boxShadow: 'none', cursor: 'text', height: 'auto' } as object) },
  inputPhone: { fontSize: 16, lineHeight: 20 },
  inputHalfPhone: { height: 44 },
  editTime: { paddingHorizontal: 3, marginHorizontal: -3, borderRadius: 4, ...webOnly({ cursor: 'grab' } as object) },
  handle: { position: 'absolute', left: '50%', width: 56, height: 20, marginLeft: -28, zIndex: 4, flexDirection: 'row', justifyContent: 'center', ...webOnly({ touchAction: 'none', cursor: 'ns-resize' } as object) },
  handleFinger: { height: 44 },
  grip: { position: 'relative', width: 28, height: 8, borderRadius: 999, borderWidth: RING, ...webOnly({ display: 'block', boxSizing: 'border-box' } as object) },
  gripLines: { position: 'absolute', left: '50%', top: '50%', width: 10, height: 4, marginLeft: -5, marginTop: -2, borderTopWidth: 1, borderBottomWidth: 1 },

  bubble: { zIndex: 60, paddingVertical: 2, paddingHorizontal: 10, borderRadius: 999, backgroundColor: T.accent, ...webOnly({ pointerEvents: 'none', whiteSpace: 'nowrap', boxShadow: '0 4px 14px rgba(0,0,0,.35)' } as object) },
  bubbleText: { color: T.accentInk, fontSize: 12, lineHeight: 18, fontFamily: FONT, ...webOnly({ whiteSpace: 'nowrap' } as object) },
  when: { position: 'absolute', zIndex: 6, height: (web ? 'calc(14px + 2 * var(--ring, 1px))' : 16) as number, paddingHorizontal: ringPad(7), borderRadius: 999, borderWidth: RING, fontSize: 11, lineHeight: 14, fontFamily: FONT,
    ...webOnly({ pointerEvents: 'none', whiteSpace: 'nowrap', boxSizing: 'border-box', boxShadow: '0 2px 6px rgba(0,0,0,.22)' } as object) },
  preview: { position: 'absolute', flexDirection: 'row', alignItems: 'flex-start', minHeight: 0, paddingVertical: ringPad(2), paddingHorizontal: ringPad(7), borderRadius: 5, borderWidth: RING, fontSize: 11, lineHeight: 16, fontFamily: FONT,
    ...webOnly({ pointerEvents: 'none', whiteSpace: 'nowrap', boxSizing: 'border-box' } as object) },
  del: { position: 'absolute', zIndex: 2, width: 54, minHeight: 44, padding: 0, alignItems: 'center', justifyContent: 'center', borderTopRightRadius: 5, borderBottomRightRadius: 5, backgroundColor: '#d6453d' },
  delPhone: { borderTopRightRadius: 4, borderBottomRightRadius: 4 },

  cal: { position: 'absolute', ...webOnly({ pointerEvents: 'none', userSelect: 'none', WebkitUserSelect: 'none', boxSizing: 'border-box' } as object) },
  calIn: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, flexDirection: 'row', alignItems: 'baseline', columnGap: 7, overflow: 'hidden', paddingTop: ringPad(2), paddingBottom: ringPad(2), paddingLeft: 5, paddingRight: ringPad(7),
    borderWidth: RING, borderLeftWidth: 3, borderRadius: 5, ...webOnly({ boxSizing: 'border-box' } as object) },
  calTime: { flexShrink: 0, fontSize: 11, lineHeight: 16, opacity: 0.8, fontFamily: FONT, ...webOnly({ fontVariantNumeric: 'tabular-nums' } as object) },
  calText: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, fontSize: 13, lineHeight: 16, fontFamily: FONT, overflow: 'hidden', ...webOnly({ overflowWrap: 'anywhere', display: '-webkit-box', WebkitBoxOrient: 'vertical' } as object) },
  calTextOne: { lineHeight: 14, ...webOnly({ display: 'block', whiteSpace: 'nowrap', textOverflow: 'ellipsis' } as object) },
  calTextOnePhone: { fontSize: 13, lineHeight: 16 },

  allday: { flexDirection: 'row', marginBottom: 3 },
  alldayGut: { width: GUT, alignSelf: 'flex-start', paddingTop: 4, fontSize: 10, lineHeight: 12, color: T.dim, fontFamily: FONT },
  alldayChips: { flex: 1, position: 'relative', minWidth: 0 },
  ad: { position: 'absolute', height: 20, ...webOnly({ userSelect: 'none', WebkitUserSelect: 'none', cursor: 'default', boxSizing: 'border-box' } as object) },
  adIn: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', overflow: 'hidden', paddingLeft: 5, paddingRight: ringPad(7), borderWidth: RING, borderLeftWidth: 3, borderRadius: 5,
    ...webOnly({ boxSizing: 'border-box' } as object) },
  adMoreIn: { borderLeftWidth: RING, justifyContent: 'center', paddingHorizontal: ringPad(4) },
  adText: { flex: 1, minWidth: 0, fontSize: 12, lineHeight: 14, fontFamily: FONT, ...webOnly({ whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden', display: 'block' } as object) },
  adTextPhone: { fontSize: 12, lineHeight: 15 },
  adMoreText: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' as never, ...webOnly({ fontVariantNumeric: 'tabular-nums' } as object) },
}));

export const textOf = (st: TextStyle) => st;
export const viewOf = (st: ViewStyle) => st;
export const ENTRY_INSET = INSET;
