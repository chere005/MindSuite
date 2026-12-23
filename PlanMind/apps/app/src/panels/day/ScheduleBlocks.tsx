import { RING, useRingPx } from '../../ring';
import React, { useEffect, useRef } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { TextInput } from '../../Typography';
import { textLimit, timeLabel, type EventCell } from '@planmind/core';
import { tone } from '../../colors';
import { useDrag, type DragHandlers } from '../../gesture';
import { Icon } from '../../icons';
import { T } from '../../theme';
import { Btn, Box, Txt, isWeb } from '../../ui';
import { usePhoneText } from '../../Typography';
import { cls } from '../../web';
import { Tag, useDomBits } from './scheduleDom';
import { fieldName, type DaySession } from './entryEdit';
import { INSET, QUARTERS, halfLine, onGrid, shape, spoken, type Win } from './scheduleGeom';
import { editTokens, s, webOnly, GRID_SCALE } from './scheduleStyles';

/**
 * The blocks of the schedule: a stored entry (a button), the entry being edited (its title a field, a handle at each edge) and an entry's
 * Delete. Each sits on the grid by its quarter-hour rows (data-q, data-n) and its lane (l0..l3, w2), in pixels of the lanes box it is drawn in.
 */
export type Frame = { width: number; height: number; lanes: number; phone: boolean; win: Win };
/** Where a block is drawn in the lanes box (px), with the 1px inset on every side. */
export function placeOf(f: Frame, lane: number, span: number, q: number, n: number) {
  const qh = f.height / QUARTERS, lw = f.width / Math.max(1, f.lanes);
  return { left: lane * lw + INSET, top: (q - 1) * qh + INSET, width: span * lw - 2 * INSET, height: n * qh - 2 * INSET };
}
/** The look of a block at its height: compact below a 1008px grid, a quarter-hour chip below 1232px. */
export const compactOf = (f: Frame) => ({ compact: f.height < 1008, short: f.height < 1232 });
export const laneCls = (lane: number, span: 1 | 2 = 1) => `l${lane}${span === 2 ? ' w2' : ''}`;

type At = NonNullable<ReturnType<typeof shape>>;

/** A stored entry: a button on the grid (a tap opens it, a press and move drags it, a swipe shows its Delete). */
export function EntryBlock({ cell, at, who, f, lines, onLines, drag, onPress, swiped, moving }: {
  cell: EventCell; at: At; who: string; f: Frame; lines: number; onLines(id: string, lines: number, width: number): void; drag: DragHandlers;
  onPress(): void; swiped: boolean; moving: boolean;
}) {
  const ref = useRef<View>(null);
  const phoneText = usePhoneText();
  // The words' line height as drawn: a phone's 13px words are 15px, their 16px line 18.
  const larger = Math.min(Math.max(1, useWindowDimensions().fontScale || 1), GRID_SCALE);
  const lineOf = (written: number) => phoneText ? Math.round(written * 15 / 13) * larger : written;
  const { item } = cell, text = item.text || 'New entry';
  const t = tone(cell.color);
  const place = placeOf(f, cell.lane, cell.span, at.q, at.n);
  const { compact, short } = compactOf(f);
  const one = at.n === 1 && short, half = at.n === 2 && compact;
  const narrow = place.width < 78;
  const g = useDrag(drag);
  useDomBits(ref, { '--lines': String(lines) }, { title: item.text, type: 'button' });
  const clip = at.clip.split(' ');
  // A phone app's half-hour card: time and name on one baseline, lifted so their tails stay inside its two 1pt borders.
  const line = Math.round(16 * 15 / 13);
  const tight = !isWeb && f.phone && half ? halfLine(place.height - 2, line, larger, GRID_SCALE) : null;
  // Each box is as high as its line: held to a lower card's height, the time's box cut the tail of its "p".
  const lifted = tight ? { height: Math.ceil(line * Math.min(larger, tight.cap)), transform: [{ translateY: tight.lift }] } : null;
  return (
    <Btn ref={ref} className={`day-ev ${laneCls(cell.lane, cell.span)}`} label={spoken(text, cell.start, cell.end, who)} title={item.text}
      data={{ c: cell.color, id: item.id, key: `event:${item.id}`, who, q: at.q, n: at.n, clip: at.clip, swiped: swiped || null, moving: moving || null }}
      style={[s.ev, s.evStored, f.phone && s.evPhone, compact && s.evCompact, f.phone && compact && at.n > 1 && s.evTight, at.n === 1 && s.evN1, half && [s.evHalfCompact, { borderWidth: RING }], tight && s.evHalfNative, one && s.evShort,
        onGrid({ left: place.left, top: place.top - (clip.includes('top') ? INSET : 0), width: place.width, height: place.height + (clip.includes('top') ? INSET : 0) + (clip.includes('bottom') ? INSET : 0) }, f.width, f.height),
        { backgroundColor: t.bg, borderColor: t.line, ...webOnly({ color: t.fg } as object) },
        clip.includes('top') && s.clipTop, clip.includes('bottom') && s.clipBottom, swiped && s.evSwiped, moving && s.evMoving, webOnly({ cursor: 'grab' } as object)]}
      onLayout={e => { const { height, width } = e.nativeEvent.layout; const pad = one || half ? 0 : at.n === 1 ? 2 : compact ? (f.phone ? 2 : 4) : 8; onLines(item.id, Math.max(1, Math.floor((height - 2 - pad + 0.5) / lineOf(half ? 14 : 16))), width); }}
      onPress={() => { if (!g.didDrag()) { onPress(); } }}
      {...g.props}>
      {one && <View style={[s.shortStripe, { backgroundColor: t.line }]} />}
      <Txt maxFontSizeMultiplier={tight?.cap ?? GRID_SCALE} className="day-ev-time" style={[s.evTime, tight && s.evTimeHalfPhone, lifted, (narrow || one) && { display: 'none' }]}>{timeLabel(cell.start)}</Txt>
      <Txt maxFontSizeMultiplier={tight?.cap ?? GRID_SCALE} className="day-ev-text" style={[s.evText, { color: t.fg }, lifted, half && s.evTextOne, tight && s.evTextOnePhone, one && [s.shortText, !isWeb && f.phone && s.shortTextPhone, { backgroundColor: t.bg, borderColor: t.line }], webOnly({ WebkitLineClamp: lines, lineClamp: lines } as object)]}
        // The web clamps by the style above; a phone app ends a cut title in an ellipsis only when told the lines.
        numberOfLines={isWeb ? undefined : one || half ? 1 : lines}>{text}</Txt>
    </Btn>
  );
}

/** The way to Delete for a screen reader (a swipe or a key is not one): hidden, and not in the tab order. */
export function HiddenDelete({ cell, onPress }: { cell: EventCell; onPress(): void }) {
  const text = cell.item.text || 'New entry';
  return (
    <Btn className="sr-only" tabIndex={-1} data={{ 'del-for': cell.item.id }} style={s.srOnly} onPress={onPress}>
      <Txt style={s.srOnly}>{`Delete ${text}, ${timeLabel(cell.start)} to ${timeLabel(cell.end)}${cell.linked ? ', for both of us' : ''}`}</Txt>
    </Btn>
  );
}

/** An entry's Delete: over the right end of its block, a finger-sized target however short the block is. */
export const DeleteButton = React.forwardRef<View, { cell: EventCell; at: At; f: Frame; label: string; onPress(): void }>(function DeleteButton({ cell, at, f, label, onPress }, ref) {
  const place = placeOf(f, cell.lane, cell.span, at.q, at.n);
  return (
    <Btn ref={ref} className={`day-ev-del ${laneCls(cell.lane, cell.span)}`} label={label} data={{ writes: true }} onPress={onPress}
      style={[s.del, f.phone && s.delPhone, onGrid({ left: place.left + place.width - 54, top: place.top }, f.width, f.height), { height: Math.max(44, place.height) }]}>
      <Icon name="trash" color="#ffffff" size={20} />
    </Btn>
  );
});

export type GripState = { start: number; end: number; outset: { start: number; end: number } };

/** The entry being edited: its time, its title (a field in the primary block, words in the others) and a handle at each edge. */
export function EditBlock({ cell, at, who, primary, sess, f, finger, grips, dragEdge, moving, drag, handleDrag, inputRef, blockRef, onKey, onText, onBlur, pressInField }: {
  cell: EventCell; at: At; who: string; primary: boolean; sess: DaySession; f: Frame; finger: boolean; grips: GripState; dragEdge: 'start' | 'end' | null; moving: boolean;
  drag: DragHandlers; handleDrag: Record<'start' | 'end', DragHandlers>; inputRef: React.RefObject<TextInput | null>; blockRef: React.RefObject<View | null>;
  onKey(e: { nativeEvent: KeyboardEvent & { key: string }; preventDefault(): void; stopPropagation(): void }): void; onText(text: string): void; onBlur(e: unknown): void;
  pressInField: React.MutableRefObject<boolean>;
}) {
  const t = tone(cell.color), k = editTokens(t);
  const place = placeOf(f, cell.lane, cell.span, at.q, at.n);
  const { compact, short } = compactOf(f);
  const clip = at.clip.split(' ');
  const g = useDrag(drag);
  const own = useRef<View>(null);
  const ref = (primary ? blockRef : own) as React.RefObject<View>;
  const lift = moving
    ? `0 0 0 3px ${k.ring}, 0 0 12px 1px ${k.glow}, 0 16px 28px -10px ${k.shadow}, 0 2px 4px -1px ${k.shadow}`
    : `0 0 0 3px ${k.ring}, 0 0 12px 1px ${k.glow}, 0 10px 20px -8px ${k.shadow}, 0 2px 4px -1px ${k.shadow}`;
  const clipPath = clip.includes('top') && clip.includes('bottom') ? 'inset(0 -28px)' : clip.includes('top') ? 'inset(0 -28px -50px)' : clip.includes('bottom') ? 'inset(-50px -28px 0)' : undefined;
  const text = sess.draft.text;
  const limit = textLimit('event', 'day', cell.linked);
  // A value set on the field from code (not typed) still reaches the draft on web: React's own onChange skips an input event whose value it
  // was not told about, the page's native one does not.
  const liveText = useRef(onText); liveText.current = onText;
  useEffect(() => {
    if (!isWeb || !primary) { return; }
    const el = inputRef.current as unknown as HTMLInputElement | null;
    if (!el?.addEventListener) { return; }
    const on = () => { if (el.value !== sess.draft.text) { liveText.current(el.value); } };
    el.addEventListener('input', on);
    return () => el.removeEventListener('input', on);
  }, [primary, sess]); // eslint-disable-line react-hooks/exhaustive-deps
  const onPointerDown = (e: { target: unknown; nativeEvent: PointerEvent }) => {
    pressInField.current = isWeb && !!(e.target as HTMLElement | null)?.closest?.('input');
    (g.props.onPointerDown as ((ev: unknown) => void) | undefined)?.(e);
  };
  return (
    <Box ref={ref} className={`day-ev day-editing ${laneCls(cell.lane, cell.span)}`}
      data={{ editing: true, primary: primary || null, c: cell.color, id: cell.item.id, key: sess.key, who, q: at.q, n: at.n, clip: at.clip, drag: dragEdge, moving: moving || null, error: sess.error ? true : null, saving: sess.saving || null }}
      style={[s.ev, s.editing, f.phone && s.evPhone, compact && s.evCompact, f.phone && compact && at.n > 1 && s.evTight, at.n === 1 && s.evN1, (at.n === 1 && short) && { alignItems: 'center', paddingVertical: 0 }, (finger && at.n === 2) && { alignItems: 'center', paddingVertical: 0 },
        onGrid({ left: place.left, top: place.top - (clip.includes('top') ? INSET : 0), width: place.width, height: place.height + (clip.includes('top') ? INSET : 0) + (clip.includes('bottom') ? INSET : 0) }, f.width, f.height),
        { backgroundColor: k.fill, borderColor: k.edge },
        clip.includes('top') && s.clipTop, clip.includes('bottom') && s.clipBottom, moving && { zIndex: 5 },
        webOnly({ boxShadow: lift, clipPath } as object)]}
      {...g.props}
      {...(isWeb ? { onPointerDown, onMouseDown: (e: { target: HTMLElement; preventDefault(): void }) => { if (!e.target.closest('input,select,textarea,label,option')) { e.preventDefault(); } } } as object : {})}>
      <Txt maxFontSizeMultiplier={GRID_SCALE} className="day-ev-time" style={[s.evTime, s.editTime, { color: k.ink, backgroundColor: k.chip }]}>{timeLabel(cell.start)}</Txt>
      {primary
        ? <TextInput maxFontSizeMultiplier={GRID_SCALE} ref={inputRef} value={text} onChangeText={onText} onBlur={onBlur as never} onKeyPress={onKey as never} maxLength={limit} editable={!sess.saving}
            aria-label={sess.meta.stored ? fieldName('Edit entry', sess.base.text) : 'New entry'} autoComplete="off" autoCapitalize="sentences" autoCorrect={false} spellCheck={false} enterKeyHint="done"
            submitBehavior="submit" selectionColor={T.accent}
            {...(isWeb ? { dataSet: { ip: 'text' } } as object : {})}
            style={[cls('ip-input day-ev-input'), s.input, { color: k.ink }, finger && s.inputPhone, (finger && at.n === 2) && s.inputHalfPhone, webOnly({ caretColor: k.caret } as object)] as never} />
        : <Txt maxFontSizeMultiplier={GRID_SCALE} className="day-ev-text" style={[s.evText, { color: k.ink }]}>{text.trim() || 'New entry'}</Txt>}
      {(['start', 'end'] as const).map(edge => (
        <Handle key={edge} edge={edge} hidden={clip.includes(edge === 'start' ? 'top' : 'bottom')} finger={finger} shift={grips[edge]} outset={grips.outset[edge]}
          active={dragEdge === edge} k={k} drag={handleDrag[edge]} />
      ))}
    </Box>
  );
}

function Handle({ edge, hidden, finger, shift, outset, active, k, drag }: { edge: 'start' | 'end'; hidden: boolean; finger: boolean; shift: number; outset: number; active: boolean; k: ReturnType<typeof editTokens>; drag: DragHandlers }) {
  const ref = useRef<View>(null);
  const g = useDrag(drag);
  const h = finger ? 44 : 20;
  // The handle is placed from the inside of the entry's outline, which is as wide as ring.ts makes it.
  const out = useRingPx() - 1;
  useDomBits(ref, { '--shift': `${shift}px`, '--field-outset': `${outset}px` });
  const place = edge === 'start' ? { top: -(h + 2) - outset + shift + 1 - out, alignItems: 'flex-end' as const } : { bottom: -(h + 2) - outset + shift + 1 - out, alignItems: 'flex-start' as const };
  const onPointerDown = (e: { preventDefault(): void; stopPropagation(): void }) => {
    // The handle is the drag: the entry under it does not also start to move, and the page does not select text or move the focus.
    e.preventDefault(); e.stopPropagation();
    (g.props.onPointerDown as ((ev: unknown) => void) | undefined)?.(e);
  };
  return (
    <Box ref={ref} className="day-handle" data={{ edge }} aria-hidden
      style={[s.handle, finger && s.handleFinger, place, hidden && { display: 'none' }]}
      {...g.props}
      {...(isWeb ? { onPointerDown } as object : { onStartShouldSetResponderCapture: () => true })}>
      <Tag tag="i" style={[s.grip, { backgroundColor: active ? T.accent : k.grip, borderColor: active ? T.accent : k.edge }, edge === 'start' ? { marginBottom: 3 } : { marginTop: 3 }, active && webOnly({ boxShadow: `0 0 0 4px ${k.halo}` } as object)]}>
        <View style={[s.gripLines, { borderColor: active ? T.accentInk : k.edge }]} />
      </Tag>
    </Box>
  );
}
