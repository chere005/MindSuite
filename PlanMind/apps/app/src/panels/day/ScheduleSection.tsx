import { randomUUID } from 'expo-crypto';
import { usePhoneText } from '../../Typography';
import React, { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Keyboard, ScrollView, View, type GestureResponderEvent } from 'react-native';
import { TextInput } from '../../Typography';
import {
  CAPS, SCHEDULE_ROWS, alldayCells, alldayStrip, blankThirds, calmindCells, counter, dayView, eventCells, findEventOverlap, fitNewEntry, freeSpanNear, itemColor, moveAim, moveEvent,
  newOwners, resizeBoundary, resizeEvent, shiftPeriod, slotStart, stepAim, stepEvent, textLimit, todoEntry,
  type BoundaryResize, type EventCell, type HandleEdge, type Lane, type Owners, type ScheduleEvent,
} from '@planmind/core';
import { tone } from '../../colors';
import type { DragHandlers, Point } from '../../gesture';
import { Icon } from '../../icons';
import { useCtx, type PanelContext } from '../../store';
import { T } from '../../theme';
import { ui, useUi } from '../../ui-state';
import { Box, Btn, Txt, focusFree, isWeb } from '../../ui';
import { edits, NONE } from './edits';
import { told } from '../../inplace/session';
import { RESTORED, cancel, commit, idle, takeBack, type DaySession, type Host, type Plan } from './entryEdit';
import { AllDayStrip, CalCard } from './ScheduleCalmind';
import { DeleteButton, EditBlock, EntryBlock, HiddenDelete, laneCls, placeOf, type Frame, type GripState } from './ScheduleBlocks';
import { Tag, nodeOf, useRect, type Rect } from './scheduleDom';
import { GUT, HOURS, INSET, QUARTERS, WINDOWS, grabShifts, hourLabelBox, minuteAt, onGrid, shape, spanLabel, type Half, type Win } from './scheduleGeom';
import { mix, nowColor, s, webOnly } from './scheduleStyles';
import { attachTodoDrop, useTurnSpot, type TodoDropTarget, type TodoLanding } from './todoDrop';
import { isLight } from '../../colors';
import { cls } from '../../web';

/**
 * The Day's schedule (the DOM app's ScheduleSection, EventDrag, EventHandles, EventDelete and Gesture's bubble, on React Native):
 * - the 7a–7a planner day in an AM page (7a to 9p) and a PM page (9p to 7a), `ui.half`; a desktop has the AM/PM switch and the CalMind button on
 *   the Schedule heading's line, a phone has them in the drawer (the shell's Sidebar);
 * - half-hour creation slots (the tap's quarter hour decides the start, core slotStart and fitNewEntry), and in the Both view with the two lanes the
 *   width cut in thirds (left lane, an entry for both, right lane) with a hover ghost of what a tap would make;
 * - an entry edited where it stands: its title is the one field, its time is set by dragging the block or a start or end handle (or Alt+Up/Down,
 *   Alt+Shift+Up/Down), a shared boundary moves both entries in one editEvents write, a pill says the span while it is edited;
 * - a stored entry dragged to move it (mouse or pen press-move, finger hold-then-drag; across the thirds in Both), Alt+Up/Down and Alt+Left/Right
 *   on a focused one, a swipe to the left then a tap on its Delete (the keyboard: Delete or Backspace, then Enter);
 * - CalMind's events faint and inert under the entries, and its all-day ones in a strip above the timeline;
 * - an open to-do dragged here from the To-do list (day/todoDrop.ts): the hover preview's box where core todoEntry puts it, the span in the
 *   bubble, and on the release one add of a half-hour entry with its words for its owners, as a tap's new entry is added.
 * Writes are exactly the DOM app's: add, edit and editEvents for an entry, edit for a move, delete with confirm.
 */
type Moving = { id: string; start: number; owners: Owners } | null;

// ---- the bubble that follows a drag ------------------------------------------------------------------------------------------

/** The "10:45a – 11:15a" label that floats above the pointer while an entry moves, clear of the finger. One at a time, drawn by the section. */
let bubble: { text: string; x: number; y: number } | null = null;
const bubbleWatch = new Set<() => void>();
const showBubble = (text: string, x: number, y: number) => { bubble = { text, x, y }; bubbleWatch.forEach(fn => fn()); };
const hideBubble = () => { if (bubble) { bubble = null; bubbleWatch.forEach(fn => fn()); } };
function Bubble({ origin }: { origin: () => { x: number; y: number } }) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [width, setWidth] = useState(0);
  useEffect(() => { bubbleWatch.add(bump); return () => { bubbleWatch.delete(bump); }; }, []);
  if (!bubble) { return null; }
  const vw = isWeb ? window.innerWidth : 10000;
  const x = Math.round(Math.min(Math.max(8, bubble.x - width / 2), vw - width - 8)), y = Math.round(Math.max(8, bubble.y - 64));
  const o = isWeb ? { x: 0, y: 0 } : origin();
  return (
    <Box className="day-bubble" aria-hidden style={[s.bubble, { position: (isWeb ? 'fixed' : 'absolute') as 'absolute', left: x - o.x, top: y - o.y }]} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <Txt style={s.bubbleText}>{bubble.text}</Txt>
    </Box>
  );
}

// ---- what outlives a draw ----------------------------------------------------------------------------------------------------

const keyOf = (id: string) => `event:${id}`;
const NEW_KEY = 'event:new';
/** The entry the keyboard returns to after a key moved it (Alt+arrows): its block may stand in another lane then. */
let focusAfter: string | null = null;
/** What an entry's editor last put in the shell's banner (kept across draws, so the one who said it can take it back). */
let said = '';
/** The entry that shows Delete. It outlives a draw (a poll): the new one shows Delete on it again while it is there and not being edited. */
let swiped: string | null = null;
let swipedFocus = false;

/** The entry as the open edit holds it now: what the block shows and what the handles and the drag move. */
const draftOf = (s: DaySession, ctx: PanelContext): ScheduleEvent => ({
  id: s.meta.id, date: ctx.date, owners: s.meta.owners, text: s.draft.text.trim(), start: s.draft.start, length: s.draft.length,
  revision: s.meta.revision, createdBy: ctx.me, updatedBy: ctx.me, createdAt: '', updatedAt: '', ak: '',
});
/** The day's entries with the spans the open edit gives the entries that border it (a shared boundary dragged), before they are saved. */
function withLinked(events: readonly ScheduleEvent[], s: DaySession | null): readonly ScheduleEvent[] {
  const linked = s?.meta.linked;
  if (!linked?.length) { return events; }
  return events.map(e => { const l = linked.find(x => x.id === e.id); return l ? { ...e, start: l.start, length: l.length } : e; });
}
/** A stored entry's cell at the span the open edit gives it, when it borders the entry being edited and their boundary was dragged. */
function pendingCell(cell: EventCell, open: DaySession | null): EventCell {
  const l = open?.meta.linked?.find(x => x.id === cell.item.id);
  return l ? { ...cell, item: { ...cell.item, start: l.start, length: l.length }, start: l.start, end: l.start + l.length } : cell;
}
const listName = (ctx: PanelContext, id: string) => ctx.lists.find(l => l.id === id)?.name ?? 'That list';
const openEvent = () => edits.current?.meta.kind === 'event' ? edits.current : null;

/** The lane names row; `corner` is a small word over the hour labels (the half of the day the schedule shows, on a phone). */
export function LaneHead({ lanes, corner = '', phone, barOver = false }: { lanes: readonly Lane[]; corner?: string; phone: boolean; barOver?: boolean }) {
  return (
    <Box className={`day-lanehead n${Math.min(Math.max(lanes.length, 1), 4)}`} aria-hidden style={[s.lanehead, phone && s.laneheadPhone, barOver && s.barOver]}>
      {corner ? <Txt className="day-corner" data={{ corner }} style={s.corner}>{corner}</Txt> : null}
      {lanes.map(l => (
        <Box key={l.listId} className="day-lane" data={{ c: l.color }} style={s.lane}>
          <Tag tag="i" className="day-sw" style={[s.sw, { backgroundColor: tone(l.color).line }]} />
          <Txt style={[s.laneText, phone && s.laneTextPhone]} numberOfLines={1}>{`${l.name}${l.you ? ' · you' : ''}`}</Txt>
        </Box>
      ))}
    </Box>
  );
}

// ---- the section -------------------------------------------------------------------------------------------------------------

export function ScheduleSection() {
  const ctx = useCtx();
  useUi();
  const [tick, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => edits.subscribe(bump), []);
  // The answer to a write the screen waited for (a save) is drawn at once, even under an open edit; only the other person's changes wait.
  useEffect(() => ctx.state.subscribe(change => { if (change === 'busy') { bump(); } }), [ctx]);
  const phone = ctx.phone;

  // An edit belongs to its day and to an entry that is on the page (the Day panel does the same for all its sections).
  useLayoutEffect(() => { edits.page(ctx.date); }, [ctx.date]);

  // The page is drawn from the snapshot, but never under an entry being edited: the other person's change comes in once the edit is done
  // (the DOM app's shell did not redraw under a focused field). The edit's own changes always draw.
  const fresh = { view: dayView(ctx.input, ctx.date), cal: ctx.state.calmindEvents, allday: ctx.state.calmindAllDay, hidden: ctx.state.calmindHidden };
  const heldRef = useRef<{ tick: number; date: string; data: typeof fresh } | null>(null);
  const opened = openEvent();
  if (!opened || !heldRef.current || heldRef.current.tick !== tick || heldRef.current.date !== ctx.date) { heldRef.current = { tick, date: ctx.date, data: fresh }; }
  const { view, cal: calEvents, allday: calAllDay, hidden } = heldRef.current.data;

  useLayoutEffect(() => {
    const open = openEvent();
    if (open) { const keys = new Set(view.schedule.map(c => keyOf(c.item.id))); edits.prune(key => !key.startsWith('event:') || keys.has(key)); }
  });

  // ---- the half of the day ----
  const open = openEvent();
  let half: Half = ui.half;
  // The entry being edited stays on the screen: a page that has none of it gives way to the page it is on.
  // (A save on its way decides it: the page asked for is drawn, and the entry, saved, is on the other one.)
  if (open && !open.saving && !shape(open.draft.start, open.draft.start + open.draft.length, WINDOWS[half])) { half = half === 'am' ? 'pm' : 'am'; }
  const win: Win = WINDOWS[half];
  const seenHalf = useRef(ui.half);
  useEffect(() => ui.subscribe(() => {
    // Another half asked for (the phone's menu): the entry being edited is saved first, as for the desktop switch.
    if (ui.half !== seenHalf.current) { seenHalf.current = ui.half; edits.current?.release?.(); }
  }), []);
  useEffect(() => { if (ui.half !== win.half) { seenHalf.current = win.half; ui.setHalf(win.half); } });

  // ---- the grid's size ----
  const lanesRect = useRect<View>();
  const timelineRef = useRef<ScrollView>(null);
  const sectionRect = useRect<View>();
  /** The timeline's scrolling element on web (React Native Web's ScrollView ref may be the component, not the element). */
  const timelineNode = (): HTMLElement | null => {
    if (!isWeb) { return null; }
    const r = timelineRef.current as unknown as { getScrollableNode?(): HTMLElement } | null;
    return (r?.getScrollableNode?.() ?? (r as unknown as HTMLElement | null)) || null;
  };
  const [size, setSize] = useState({ width: 0, height: 0 });
  const laneCount = view.lanes.length;
  // On web the box is read as soon as it is drawn (onLayout comes a frame or a timer later; the first tap may come before it).
  useLayoutEffect(() => {
    const el = nodeOf(lanesRect.ref);
    if (!el) { return; }
    const width = el.clientWidth, height = el.clientHeight;
    if (width && height && (width !== size.width || height !== size.height)) { setSize({ width, height }); }
  });
  /** The timeline scrolls and its scroll bar lies over it: such a bar (Safari's) takes the pointer without taking any width, so its strip is left clear of cards and lane names. */
  const [barOver, setBarOver] = useState(false);
  const fitBar = () => { const el = timelineNode(); setBarOver(!phone && !!el && el.scrollHeight > el.clientHeight && el.offsetWidth === el.clientWidth); };
  useLayoutEffect(fitBar);
  const f: Frame = { width: size.width, height: size.height, lanes: Math.max(1, laneCount), phone, win };
  const finger = phone || (isWeb && typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches) || !isWeb;
  const [lines, setLines] = useState<Record<string, number>>({});
  const onLines = (id: string, n: number) => setLines(was => was[id] === n ? was : { ...was, [id]: n });

  // ---- the open edit ----
  const byId = (id: string | undefined) => ctx.session.events.find(e => e.id === id) ?? null;
  const inputRef = useRef<TextInput>(null);
  const blockRef = useRef<View>(null);
  const pressInField = useRef(false);
  const [dragEdge, setDragEdge] = useState<HandleEdge | null>(null);
  const [moving, setMoving] = useState<Moving>(null);
  const [lifted, setLifted] = useState<string | null>(null);
  const [grips, setGrips] = useState<GripState>({ start: 0, end: 0, outset: { start: 0, end: 0 } });
  const [pill, setPill] = useState<{ x: number; y: number } | null>(null);
  const [preview, setPreview] = useState<{ lane: number; span: 1 | 2; q: number; n: number; color: string; text: string } | null>(null);
  /** Where a to-do held over the schedule would land (the hover preview's look). */
  const [dropBox, setDropBox] = useState<{ lane: number; span: 1 | 2; q: number; n: number; color: string; text: string } | null>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  const host: Host | null = open ? makeHost(open) : null;
  function makeHost(s: DaySession): Host {
    const { id, stored } = s.meta;
    const owners = () => s.meta.owners;
    const day = () => withLinked(ctx.session.events, s);
    const verdict = () => {
      const text = s.draft.text.trim();
      const size = counter(text, textLimit('event', 'day', owners().length > 1));
      const clash = findEventOverlap(day(), ctx.date, owners(), s.draft.start, s.draft.length, id);
      const message = size.over ? `Keep it to ${size.max} characters.` : clash ? `Overlaps “${clash.text}” (${spanLabel(clash.start, clash.length)}).` : '';
      return { message, ok: text !== '' && message === '' };
    };
    const plan = (): Plan => {
      const text = s.draft.text.trim(), v = verdict(), now = byId(id);
      if (stored && !now) { return { kind: 'gone' }; }
      if (text === '') { return { kind: 'empty' }; }
      if (!v.ok) { return { kind: 'invalid', message: v.message }; }
      if (!now) { return { kind: 'send', said: 'Saved.', focusKey: keyOf(id), mutation: { action: 'add', kind: 'event', id, date: ctx.date, owners: owners(), text, start: s.draft.start, length: s.draft.length } }; }
      // The entries that border it and moved with a dragged boundary (one that is gone since is left out: its room is free).
      const moved = (s.meta.linked ?? []).flatMap(l => {
        const e = byId(l.id);
        return e && (e.start !== l.start || e.length !== l.length) ? [{ id: e.id, revision: s.stale ? e.revision : l.revision, date: e.date, owners: e.owners, text: e.text, start: l.start, length: l.length }] : [];
      });
      if (!moved.length && text === now.text && s.draft.start === now.start && s.draft.length === now.length && owners().join() === now.owners.join()) { return { kind: 'none' }; }
      // Text, owners, start and length go in one write, so the handles and the words cannot disagree.
      const self = { id, revision: s.stale ? now.revision : s.meta.revision, date: now.date, owners: owners(), text, start: s.draft.start, length: s.draft.length };
      // With the entries of a shared boundary, all of them in one write that is taken or refused whole.
      if (moved.length) { return { kind: 'send', said: 'Saved.', mutation: { action: 'editEvents', edits: [self, ...moved] } }; }
      return { kind: 'send', said: 'Saved.', mutation: { action: 'edit', kind: 'event', ...self } };
    };
    const h: Host = { ctx, s, plan, button: stored ? keyOf(id) : s.meta.viaButton ? NEW_KEY : '', emptyMessage: 'Type something, or press Escape to leave it as it was.' };
    s.release = () => void commit(h, 'leave');
    return h;
  }
  const touched = (s: DaySession) => { s.error = ''; s.restored = false; edits.changed(); };
  const step = (s: DaySession, direction: 1 | -1) => {
    const next = stepEvent(withLinked(ctx.session.events, s), draftOf(s, ctx), direction);
    if (next.ok && !shape(next.start, next.start + s.draft.length, win)) { ctx.announce(`Cannot move ${direction > 0 ? 'later' : 'earlier'} on this half of the day: switch to ${win.half === 'am' ? 'PM' : 'AM'}.`); return; }
    if (next.ok) { s.draft.start = next.start; touched(s); ctx.announce(spanLabel(next.start, s.draft.length)); }
    else { ctx.announce(next.reason === 'window' ? `Cannot move ${direction > 0 ? 'later' : 'earlier'}: it is at the ${direction > 0 ? 'end' : 'start'} of the schedule.` : `Cannot move ${direction > 0 ? 'later' : 'earlier'}: it would overlap ${next.with.text}.`); }
  };
  /** A handle's result: the entry's new span, and the new spans of the entries that border it when their shared boundary moved. A span with none of the entry on this half of the day is not taken. */
  const resized = (s: DaySession, next: BoundaryResize): boolean => {
    if (!shape(next.start, next.start + next.length, win)) { return false; }
    s.draft.start = next.start; s.draft.length = next.length;
    if (next.linked.length) {
      const kept = (s.meta.linked ?? []).filter(l => !next.linked.some(n => n.id === l.id));
      s.meta.linked = [...kept, ...next.linked.map(n => ({ ...n, revision: (s.meta.linked ?? []).find(l => l.id === n.id)?.revision ?? byId(n.id)?.revision ?? 0 }))];
    }
    touched(s);
    return true;
  };
  /** The keyboard's way to drag the bottom handle: a quarter hour longer or shorter (it stops at a bordering entry; only a handle's drag moves a shared boundary). */
  const lengthen = (s: DaySession, direction: 1 | -1) => {
    const draft = draftOf(s, ctx), next: BoundaryResize = { ...resizeEvent(withLinked(ctx.session.events, s), draft, 'end', draft.start + draft.length + direction * CAPS.eventStep), linked: [] };
    const word = direction > 0 ? 'longer' : 'shorter';
    if (next.length === draft.length) { ctx.announce(`Cannot make it ${word}.`); }
    else if (!resized(s, next)) { ctx.announce(`Cannot make it ${word} on this half of the day: switch to ${win.half === 'am' ? 'PM' : 'AM'}.`); }
    else { ctx.announce(spanLabel(next.start, next.length)); }
  };

  // The row has no room for a message: a refused or stale save is said in the shell's banner (and read out), once, and taken back when the draft changes.
  // The state's own words for a refusal are in the banner with the same draw that first has the error here.
  useLayoutEffect(() => { told(openEvent()); });
  const toldRestored = useRef<DaySession | null>(null);
  useEffect(() => {
    const o = openEvent();
    const message = o?.error ?? '';
    if (message && message !== said) { ctx.report(message); said = message; }
    else if (!message && said) { ctx.report(''); said = ''; }
    if (o?.restored && toldRestored.current !== o) { toldRestored.current = o; ctx.announce(RESTORED); }
  });

  // ---- focus after a draw ----
  useLayoutEffect(() => {
    const o = openEvent();
    if (o?.focus) {
      o.focus = false;
      const field = inputRef.current;
      field?.focus();
      if (isWeb) { const el = nodeOf(inputRef); (el as HTMLInputElement | null)?.setSelectionRange?.(o.draft.text.length, o.draft.text.length); }
    }
    if (!isWeb) { return; }
    const root = nodeOf(sectionRect.ref);
    const back = takeBack();
    if (back && root && focusFree()) { root.querySelector<HTMLElement>(`[data-key="${back}"]`)?.focus({ preventScroll: true }); }
    if (focusAfter && root) {
      const again = Array.from(root.querySelectorAll<HTMLElement>('.day-ev:not(.day-editing)')).find(b => b.dataset.id === focusAfter);
      focusAfter = null;
      again?.focus({ preventScroll: true });
    }
    if (swipedFocus && root) { swipedFocus = false; root.querySelector<HTMLElement>('.day-ev-del')?.focus(); }
  });

  // ---- the handles' places and the edit's pill (web: from the page's boxes, as the DOM app did) ----
  const room = () => {
    const box = timelineNode()?.getBoundingClientRect();
    const frame = isWeb ? document.querySelector('#period-panel')?.getBoundingClientRect() : null;
    if (!box) { return { top: 0, bottom: 1e6 }; }
    return { top: Math.max(box.top, frame?.top ?? -1e6), bottom: Math.min(box.bottom, frame?.bottom ?? 1e6) };
  };
  const fit = () => {
    if (!isWeb) { return; }
    const block = nodeOf(blockRef), evs = nodeOf(evsRef);
    if (!block || !evs) { if (pill) { setPill(null); } return; }
    const box = block.getBoundingClientRect();
    const field = block.querySelector('.day-ev-input')?.getBoundingClientRect();
    const reach = { top: Math.min(box.top, field?.top ?? box.top), bottom: Math.max(box.bottom, field?.bottom ?? box.bottom) };
    const zones = Array.from(block.querySelectorAll<HTMLElement>('.day-handle'));
    const zone = (edge: string) => zones.find(z => z.dataset.edge === edge);
    const sizeOf = (edge: string) => zone(edge)?.offsetHeight ?? 0;
    const shift = grabShifts(room(), reach, { start: sizeOf('start'), end: sizeOf('end') });
    const next: GripState = { ...shift, outset: { start: Math.round(box.top - reach.top), end: Math.round(reach.bottom - box.bottom) } };
    if (next.start !== grips.start || next.end !== grips.end || next.outset.start !== grips.outset.start || next.outset.end !== grips.outset.end) { setGrips(next); return; }
    // The pill keeps clear of the block and its grips as they are drawn now; any block being lifted hides it (the drag's bubble is the one label then).
    const r = room();
    const hiddenNow = !!evs.querySelector('.day-ev[data-moving], .day-ev[data-drag]') || box.bottom <= r.top || box.top >= r.bottom;
    if (hiddenNow) { if (pill) { setPill(null); } return; }
    const whenEl = evs.querySelector<HTMLElement>('.day-when');
    const w = whenEl?.offsetWidth ?? 80, h = whenEl?.offsetHeight ?? 16;
    let top = box.top, bottom = box.bottom;
    for (const grip of Array.from(block.querySelectorAll<HTMLElement>('.day-handle i'))) { const g = grip.getBoundingClientRect(); if (g.width > 0 && g.height > 0) { top = Math.min(top, g.top); bottom = Math.max(bottom, g.bottom); } }
    const grid = evs.getBoundingClientRect();
    const up = top - 2 - h, down = bottom + 2;
    const y = up >= Math.max(grid.top, r.top) ? up : down + h <= r.bottom ? down : Math.max(up, r.top);
    const left = Math.min(Math.max(2, block.offsetLeft + block.offsetWidth / 2 - w / 2), Math.max(2, evs.clientWidth - w - 2));
    const at = { x: Math.round(left), y: Math.round(y - grid.top) };
    if (!pill || pill.x !== at.x || pill.y !== at.y) { setPill(at); }
  };
  useLayoutEffect(fit);
  useEffect(() => {
    if (!isWeb || !open) { return; }
    const settle = () => { fit(); redraw(); };
    const scrollers = [timelineNode(), document.querySelector('#period-panel')].filter(Boolean) as HTMLElement[];
    scrollers.forEach(el => el.addEventListener('scroll', settle, { passive: true }));
    window.addEventListener('resize', settle);
    return () => { scrollers.forEach(el => el.removeEventListener('scroll', settle)); window.removeEventListener('resize', settle); };
  });
  const evsRef = useRef<View>(null);

  // ---- writes ----
  /** One write that moves a stored entry to a new start, and to other owners when it was dragged across the Both view's thirds. */
  const moveTo = (event: ScheduleEvent, start: number, owners: Owners = event.owners) =>
    ctx.send({ action: 'edit', kind: 'event', id: event.id, revision: event.revision, date: event.date, owners, text: event.text, start, length: event.length }, { optimistic: true });
  const forWhom = (owners: Owners) => owners.length > 1 ? 'both of you' : owners[0] === ctx.me ? 'you' : listName(ctx, owners[0]!);

  /** A stored entry keeps its owners and the revision it was opened on. */
  function openStored(event: ScheduleEvent) {
    edits.open(keyOf(event.id), { ...NONE, text: event.text, start: event.start, length: event.length }, { kind: 'event', id: event.id, stored: true, owners: event.owners, listId: '', line: 0, viaButton: false, revision: event.revision });
  }
  /** A new entry: the id is made once, so a retried add is the same add. */
  function openNew(owners: Owners, start: number, length: number, viaButton = false) {
    edits.open(NEW_KEY, { ...NONE, start, length }, { kind: 'event', id: randomUUID(), stored: false, owners, listId: '', line: 0, viaButton, revision: 0 });
  }

  /** The day's entries as a new one has to fit around them: the open entry counts at its draft's span (a new one only once it has words). */
  function occupied(): readonly ScheduleEvent[] {
    const o = openEvent();
    if (!o) { return ctx.session.events; }
    const rest = withLinked(ctx.session.events, o).filter(e => e.id !== o.meta.id);
    return o.meta.stored || o.draft.text.trim() ? [...rest, draftOf(o, ctx)] : rest;
  }
  /** What a new entry for these owners has to fit around: the day's entries and the other half of the day as a wall, so a new entry is never cut at the page's edge. */
  function around(owners: Owners): ScheduleEvent[] {
    const wall = (from: number, to: number): ScheduleEvent[] => to > from
      ? [{ id: `wall:${from}`, date: ctx.date, owners, text: '', start: from, length: to - from, revision: 0, createdBy: ctx.me, updatedBy: ctx.me, createdAt: '', updatedAt: '', ak: '' }] : [];
    return [...occupied(), ...wall(CAPS.eventStartMin, win.from), ...wall(win.to, CAPS.eventEndMin)];
  }
  /**
   * Where a tap on a slot starts a new entry: the precise hit time (core slotStart) and the half-hour placement core gives an entry there. With
   * two lanes and the Both view, the width is cut in thirds: the outer ones are the lanes, the middle one an entry for both of us.
   */
  function landing(laneIndex: number, hour: number, x: number, y: number) {
    const lane = ctx.lanes[laneIndex];
    const grid = lanesRect.get();
    if (!lane || !grid || !size.height) { return null; }
    const wide = ctx.lanes.length === 2 && newOwners(ctx.selection, ctx.lists, ctx.settings).owners.length === 2;
    const across = grid.width ? (x - grid.left) / grid.width : 0;
    const linked = wide && across >= 1 / 3 && across < 2 / 3;
    const { owners, color } = linked ? newOwners(ctx.selection, ctx.lists, ctx.settings) : newOwners(ctx.selection, ctx.lists, ctx.settings, lane.listId);
    const hourH = grid.height / HOURS, row = (CAPS.eventStartMin + hour * 60 - win.from) / 60;
    const fraction = hourH ? (y - (grid.top + row * hourH)) / hourH : 0;
    return { lane, laneIndex, linked, owners, color, found: fitNewEntry(around(owners), ctx.date, owners, slotStart(hour, Math.min(Math.max(fraction, 0), 0.9999))) };
  }
  const part = win.half === 'am' ? ' before 9p' : ' after 9p';
  const awayTap = useRef(false);
  function tapSlot(laneIndex: number, hour: number, x: number, y: number) {
    const away = awayTap.current;
    awayTap.current = false;
    // A tap on an empty slot while something was being edited only puts that edit away, and the keyboard with it (the owner, 2026-11-01).
    if (away) {
      edits.current?.release?.();
      if (isWeb) { (document.activeElement as HTMLElement | null)?.blur?.(); } else { Keyboard.dismiss(); }
      setPreview(null);
      return;
    }
    const landed = landing(laneIndex, hour, x, y);
    if (!landed) { return; }
    const { lane, linked, owners, found } = landed;
    if (!found) { ctx.report(linked ? `There is no room left${part}.` : `${lane.name} has no room left${part}.`); } else { openNew(owners, found.start, found.length); }
  }
  function addEntry() {
    const { owners } = newOwners(ctx.selection, ctx.lists, ctx.settings);
    const found = freeSpanNear(around(owners), ctx.date, owners, Math.min(Math.max(9 * 60, win.from), win.to - CAPS.eventDefaultLength));
    if (!found) { ctx.report(`There is no room left${part}.`); } else { openNew(owners, found.start, found.length, true); }
  }
  function chooseHalf(next: Half) {
    // Leaving the entry being edited saves it first; then the other half is drawn.
    edits.current?.release?.();
    seenHalf.current = next;
    ui.setHalf(next);
  }

  // ---- Delete ----
  const [, swipedTick] = useReducer((n: number) => n + 1, 0);
  const closeDelete = (refocus = false) => {
    const was = swiped;
    if (!was) { return; }
    swiped = null; swipedTick();
    if (refocus && isWeb) { nodeOf(sectionRect.ref)?.querySelector<HTMLElement>(`.day-ev[data-id="${was}"]:not(.day-editing)`)?.focus({ preventScroll: true }); }
  };
  const openDelete = (id: string, focus = false) => {
    const event = byId(id);
    if (!event || openEvent()?.meta.id === id) { return; }
    if (swiped === id) { if (focus) { swipedFocus = true; swipedTick(); } return; }
    swiped = event.id; swipedFocus = focus; swipedTick();
  };
  async function remove() {
    const event = swiped ? byId(swiped) : null;
    if (!event) { closeDelete(); return; }
    // A write is in flight: Delete stays for another tap.
    if (ctx.busy) { ctx.announce('Still saving. Try again in a moment.'); return; }
    // The Delete that had the keyboard goes with the entry: the keyboard goes back to the schedule's own button.
    if (isWeb && (document.activeElement as HTMLElement | null)?.closest?.('.day-ev-del')) { nodeOf(sectionRect.ref)?.querySelector<HTMLElement>('.day-addentry')?.focus({ preventScroll: true }); }
    closeDelete();
    const result = await ctx.send({ action: 'delete', id: event.id, revision: event.revision, confirm: true });
    if (result.ok) { ctx.announce(`Deleted ${event.text || 'the entry'}.`); }
  }
  // A swiped entry that is gone or being edited shows no Delete.
  if (swiped && (!view.schedule.some(c => c.item.id === swiped) || openEvent()?.meta.id === swiped)) { swiped = null; }
  useEffect(() => {
    if (!isWeb || !swiped) { return; }
    const root = nodeOf(sectionRect.ref);
    if (!root) { return; }
    const abort = new AbortController(), on = { signal: abort.signal };
    const block = () => root.querySelector<HTMLElement>(`.day-ev[data-swiped]`);
    // One Delete at a time, and only until the person does something else.
    document.addEventListener('pointerdown', down => {
      const t = down.target as HTMLElement;
      if (!t.closest('.day-ev-del') && t.closest('.day-ev') !== block()) { closeDelete(); }
    }, { capture: true, ...on });
    // A tap on the entry that shows Delete only puts Delete away; it does not open the editor.
    root.addEventListener('click', e => { if ((e.target as HTMLElement).closest('.day-ev') === block() && block()) { e.stopPropagation(); e.preventDefault(); closeDelete(); } }, { capture: true, ...on });
    document.addEventListener('keydown', key => {
      if (key.key !== 'Escape') { return; }
      const del = root.querySelector('.day-ev-del');
      const own = key.target === del || key.target === block();
      if (own) { key.preventDefault(); key.stopPropagation(); }
      closeDelete(own);
    }, { capture: true, ...on });
    root.addEventListener('focusout', e => {
      const to = e.relatedTarget as Node | null, b = block(), del = root.querySelector('.day-ev-del');
      if (!(to && ((b && b.contains(to)) || (del && del.contains(to))))) { closeDelete(); }
    }, on);
    document.querySelector('#period-panel')?.addEventListener('scroll', () => closeDelete(), { passive: true, ...on });
    timelineNode()?.addEventListener('scroll', () => closeDelete(), { passive: true, ...on });
    return () => abort.abort();
  });

  // ---- keys on a stored entry (web): Alt+Up/Down moves it a quarter hour, Alt+Left/Right in the thirds changes whom it is for, Delete shows Delete ----
  const line = useRef<{ p: Promise<void>; waiting: number; generation: number }>({ p: Promise.resolve(), waiting: 0, generation: 0 });
  const live = useRef({ ctx, win, byId, moveTo, forWhom, openDelete });
  live.current = { ctx, win, byId, moveTo, forWhom, openDelete };
  useEffect(() => {
    if (!isWeb) { return; }
    const root = nodeOf(sectionRect.ref);
    if (!root) { return; }
    const L = line.current;
    async function stepKey(id: string, later: boolean, turn: number) {
      const { ctx, win, byId, moveTo } = live.current;
      const event = byId(id);
      if (!event || turn !== L.generation) { return; }
      const st = stepEvent(ctx.session.events, event, later ? 1 : -1);
      const name = event.text || 'The entry';
      if (st.ok && !shape(st.start, st.start + event.length, win)) { L.generation++; ctx.announce(`${name} cannot move ${later ? 'later' : 'earlier'} on this half of the day: switch to ${win.half === 'am' ? 'PM' : 'AM'}.`); return; }
      if (!st.ok) { L.generation++; ctx.announce(st.reason === 'window' ? `${name} cannot move ${later ? 'later' : 'earlier'}: it is at the ${later ? 'end' : 'start'} of the schedule.` : `${name} cannot move ${later ? 'later' : 'earlier'}: it would overlap ${st.with.text}.`); return; }
      focusAfter = id;
      const result = await moveTo(event, st.start);
      if (!result.ok) { L.generation++; focusAfter = null; } else { redraw(); }
      ctx.announce(result.ok ? `${name} moved to ${spanLabel(st.start, event.length)}.` : result.skipped ? '' : result.message);
    }
    async function sideKey(id: string, direction: -1 | 1, turn: number) {
      const { ctx, win, byId, moveTo, forWhom } = live.current;
      const event = byId(id);
      if (!event || turn !== L.generation) { return; }
      const name = event.text || 'The entry';
      const aim = stepAim(ctx.selection, ctx.lists, ctx.settings, ctx.lanes, event.owners, direction);
      if (!aim) { L.generation++; ctx.announce(`${name} is for ${forWhom(event.owners)}: it cannot go further ${direction < 0 ? 'left' : 'right'}.`); return; }
      const start = moveEvent(ctx.session.events, event, event.start, aim.owners);
      if (start === null) { L.generation++; ctx.announce(`${name} cannot be for ${forWhom(aim.owners)}: there is no room.`); return; }
      if (!shape(start, start + event.length, win)) { L.generation++; ctx.announce(`${name} cannot be for ${forWhom(aim.owners)} on this half of the day: switch to ${win.half === 'am' ? 'PM' : 'AM'}.`); return; }
      focusAfter = id;
      const result = await moveTo(event, start, aim.owners);
      if (!result.ok) { L.generation++; focusAfter = null; } else { redraw(); }
      ctx.announce(result.ok ? `${name} is for ${forWhom(aim.owners)}, ${spanLabel(start, event.length)}.` : result.skipped ? '' : result.message);
    }
    const onKey = (key: KeyboardEvent) => {
      const { ctx, byId, openDelete } = live.current;
      const target = key.target as HTMLElement;
      const block = target.closest<HTMLElement>('.day-ev:not(.day-editing)');
      if (block && block === target && (key.key === 'Delete' || key.key === 'Backspace') && !key.altKey && !key.ctrlKey && !key.metaKey) { key.preventDefault(); openDelete(block.dataset.id ?? '', true); return; }
      const sideways = key.key === 'ArrowLeft' || key.key === 'ArrowRight';
      if (!block || !key.altKey || (key.key !== 'ArrowUp' && key.key !== 'ArrowDown' && !sideways)) { return; }
      const id = block.dataset.id;
      // Outside the Both view's thirds the keys are not ours (Alt+Left is the browser's Back on some systems).
      if (sideways && !blankThirds(ctx.selection, ctx.lists, ctx.settings, ctx.lanes)) { return; }
      key.preventDefault();
      if (!id || !byId(id)) { return; }
      if (ctx.busy && L.waiting === 0) { ctx.announce('Still saving. Try again in a moment.'); return; }
      const turn = L.generation;
      L.waiting++;
      const run = sideways ? () => sideKey(id, key.key === 'ArrowRight' ? 1 : -1, turn) : () => stepKey(id, key.key === 'ArrowDown', turn);
      L.p = L.p.then(run).catch(() => { L.generation++; }).finally(() => { L.waiting--; });
    };
    root.addEventListener('keydown', onKey);
    return () => root.removeEventListener('keydown', onKey);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the hover ghost (web, a pointer only) and the tap away ----
  const previewAt = useRef('');
  const liveLanding = useRef(landing); liveLanding.current = landing;
  useEffect(() => {
    if (!isWeb) { return; }
    const root = nodeOf(sectionRect.ref);
    if (!root) { return; }
    const hide = () => { previewAt.current = ''; setPreview(null); };
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || event.buttons !== 0 || phone || !matchMedia('(hover: hover)').matches) { hide(); return; }
      const slot = (event.target as HTMLElement).closest<HTMLElement>('.day-slot');
      const landed = slot ? liveLanding.current(Number(slot.dataset.lane), Number(slot.dataset.hour), event.clientX, event.clientY) : null;
      const found = landed?.found;
      if (!slot || !landed || !found) { hide(); return; }
      const at = `${landed.linked ? 'both' : slot.dataset.lane}:${found.start}:${found.length}`;
      if (at === previewAt.current) { return; }
      previewAt.current = at;
      const w = WINDOWS[(root.dataset.half as Half) || 'am'];
      setPreview({ lane: landed.linked ? 0 : landed.laneIndex, span: landed.linked ? 2 : 1, q: (found.start - w.from) / CAPS.eventStep + 1, n: found.length / CAPS.eventStep, color: landed.color, text: spanLabel(found.start, found.length) });
    };
    const down = (d: PointerEvent) => { hide(); awayTap.current = !!edits.current && !!(d.target as HTMLElement).closest('.day-slot'); };
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerleave', hide);
    root.addEventListener('pointerdown', down, { capture: true });
    root.addEventListener('pointercancel', () => { awayTap.current = false; hide(); });
    const scrollers = [timelineNode(), document.querySelector('#period-panel')].filter(Boolean) as HTMLElement[];
    scrollers.forEach(el => el.addEventListener('scroll', hide, { passive: true }));
    window.addEventListener('resize', hide);
    return () => {
      root.removeEventListener('pointermove', move); root.removeEventListener('pointerleave', hide); root.removeEventListener('pointerdown', down, { capture: true });
      scrollers.forEach(el => el.removeEventListener('scroll', hide)); window.removeEventListener('resize', hide);
    };
  }, [phone]);

  // ---- a to-do dropped here (day/todoDrop.ts) ----
  const dropAt = useRef('');
  const todoTarget: TodoDropTarget = {
    land: (at, todo) => {
      const rect = grid();
      if (!rect || !rect.height) { return null; }
      // Only the part of the lanes the timeline shows (it may be scrolled).
      const tl = isWeb ? timelineNode()?.getBoundingClientRect() : null;
      const top = Math.max(rect.top, tl?.top ?? -Infinity), bottom = Math.min(rect.bottom, tl?.bottom ?? Infinity);
      if (at.x < rect.left || at.x >= rect.right || at.y < top || at.y >= bottom) { return null; }
      const minute = minuteAt(at.y, rect.top, rect.height, win);
      if (minute < win.from || minute >= win.to) { return null; }
      // The quarter hour under the pointer, as a tap on a slot reads it (core slotStart).
      const hour = Math.floor((minute - CAPS.eventStartMin) / 60);
      const pointer = slotStart(hour, (minute - CAPS.eventStartMin - hour * 60) / 60);
      return { entry: todoEntry(occupied(), ctx.date, todo, pointer, win), half: win.half };
    },
    show: (landing, at) => {
      const entry = landing?.entry;
      if (!landing) { hideBubble(); } else { showBubble(entry ? spanLabel(entry.start, entry.length) : 'No room', at.x, at.y); }
      const key = entry ? `${entry.owners.join()}:${entry.start}:${entry.length}:${win.half}` : '';
      if (key === dropAt.current) { return; }
      dropAt.current = key;
      if (!entry) { setDropBox(null); return; }
      const fake: ScheduleEvent = { id: 'todo-drop', date: ctx.date, owners: entry.owners, text: entry.text, start: entry.start, length: entry.length, revision: 0, createdBy: ctx.me, updatedBy: ctx.me, createdAt: '', updatedAt: '', ak: '' };
      const cell = eventCells([fake], ctx.date, ctx.lanes, ctx.lists, ctx.settings)[0];
      setDropBox({ lane: cell?.lane ?? 0, span: cell?.span ?? 1, q: (entry.start - win.from) / CAPS.eventStep + 1, n: entry.length / CAPS.eventStep, color: cell?.color ?? 'gray', text: spanLabel(entry.start, entry.length) });
    },
    drop: (landing: TodoLanding, todo) => {
      const entry = landing.entry, where = landing.half === 'am' ? ' before 9p' : ' after 9p';
      if (!entry) { ctx.report(todo.owners.length > 1 ? `There is no room left${where}.` : `${listName(ctx, todo.owners[0]!)} has no room left${where}.`); return; }
      // One add of a schedule entry, as a tap's new entry is added (a new id, so a retry is the same add); the to-do is not touched.
      const date = ctx.date;
      void (async () => {
        await idle(ctx);
        const result = await ctx.send({ action: 'add', kind: 'event', id: randomUUID(), date, owners: entry.owners, text: entry.text, start: entry.start, length: entry.length });
        if (result.ok) { ctx.announce(`${entry.text} is on the schedule, ${spanLabel(entry.start, entry.length)}.`); }
      })();
    },
  };
  const liveTarget = useRef(todoTarget); liveTarget.current = todoTarget;
  // The other half's button turns the page under a held to-do (a desktop's switch; a phone has its switch in the drawer).
  const turnSpots = { am: useTurnSpot('am', !phone && win.half !== 'am'), pm: useTurnSpot('pm', !phone && win.half !== 'pm') };
  useEffect(() => attachTodoDrop({
    land: (at, todo) => liveTarget.current.land(at, todo),
    show: (landing, at, todo) => liveTarget.current.show(landing, at, todo),
    drop: (landing, todo) => liveTarget.current.drop(landing, todo),
  }), []);

  // ---- dragging ----
  const dragBusy = useRef(false);
  const grid = () => lanesRect.get();
  const scroller = () => ({
    box: () => { const r = isWeb ? timelineNode()?.getBoundingClientRect() : null; return r ? { top: r.top, bottom: r.bottom } : null; },
    scrollBy: (dy: number) => { const el = timelineNode(); if (el) { el.scrollTop += dy; } },
  });
  const sameOwners = (a: Owners, b: Owners) => a.join() === b.join();
  /** In the Both view with exactly the two lanes the pointer's third says whom the entry is for; anywhere else a drag keeps its owners. */
  const aimOf = (event: ScheduleEvent, across: number) => {
    const aimed = moveAim(ctx.selection, ctx.lists, ctx.settings, ctx.lanes, event.owners, across);
    return aimed.side === 'only' ? null : { owners: aimed.owners, label: aimed.side === 'both' ? 'Both' : listName(ctx, aimed.owners[0]!) };
  };
  /**
   * Moving an entry by dragging it: a mouse or pen presses and moves more than 4px, a finger holds about 0.4 s. The block follows the pointer in
   * 15-minute steps and lands on the nearest free quarter hour (core moveEvent), showing "10:45a – 11:15a" while it moves; in the Both view it also
   * follows the pointer across the thirds. Escape and a cancelled pointer put it back. A block being edited is a draft (nothing is written until
   * Enter or the focus leaves); any other block is written on the drop, and snaps back when the write is refused.
   */
  function moveDrag(cellId: string, editing: boolean): DragHandlers {
    let event: ScheduleEvent | null = null, grab = 0, anchor = 0, startX = 0, at = 0, who: Owners = [], label = '', focused: Element | null = null;
    const show = (x: number, y: number) => { if (event) { showBubble(`${spanLabel(at, event.length)}${label ? ` · ${label}` : ''}`, x, y); } };
    const back = () => { if (!event) { return; } if (editing) { const o = openEvent(); if (o) { o.draft.start = event.start; o.meta.owners = event.owners; touched(o); } } else { setMoving(null); } };
    const end = () => {
      hideBubble(); dragBusy.current = false; setLifted(null);
      if (isWeb && focused instanceof HTMLElement && focused.isConnected && focused !== document.activeElement && (!document.activeElement || document.activeElement === document.body)) { focused.focus({ preventScroll: true }); }
    };
    return {
      canStart: () => !dragBusy.current,
      swipes: () => !editing,
      swipe: () => openDelete(cellId),
      vertical: () => editing && pressInField.current,
      lift: (start, _kind) => {
        if (editing) { const o = openEvent(); event = o ? draftOf(o, ctx) : null; }
        else {
          // A write the screen cannot show yet (a form's save) decides what the entry is now: a press on it waits for that, and says so.
          if (ctx.busy) { ctx.announce('Still saving. Try again in a moment.'); return false; }
          event = byId(cellId);
        }
        const rect = grid();
        if (!event || !rect) { return false; }
        if (!isWeb) { lanesRect.refresh(); }
        dragBusy.current = true;
        focused = isWeb ? document.activeElement : null;
        closeDelete();
        setLifted(cellId);
        grab = minuteAt(start.y, rect.top, rect.height, win) - event.start;
        const block = isWeb ? nodeOf(sectionRect.ref)?.querySelector<HTMLElement>(editing ? '.day-ev.day-editing[data-primary]' : `.day-ev[data-id="${cellId}"]:not(.day-editing)`)?.getBoundingClientRect() : null;
        const place = placeOf(f, eventCells([event], ctx.date, ctx.lanes, ctx.lists, ctx.settings)[0]?.lane ?? 0, 1, 1, 1);
        anchor = block ? block.left + block.width / 2 - rect.left : place.left + place.width / 2;
        startX = start.x; at = event.start; who = event.owners; label = '';
        if (!editing) { setMoving({ id: cellId, start: at, owners: who }); }
        show(start.x, start.y);
        return true;
      },
      move: (p: Point) => {
        const rect = grid();
        if (!event || !rect) { return; }
        // With only a half of the day on the screen, the block stays at least partly in it.
        const target = Math.min(win.to - CAPS.eventStep, Math.max(win.from - event.length + CAPS.eventStep, minuteAt(p.y, rect.top, rect.height, win) - grab));
        const aim = aimOf(event, (anchor + p.x - startX) / Math.max(1, rect.width));
        const owners = aim ? aim.owners : event.owners;
        const found = moveEvent(withLinked(ctx.session.events, openEvent()), event, target, owners);
        if (found !== null && shape(found, found + event.length, win) && (found !== at || !sameOwners(owners, who))) {
          at = found; who = owners; label = aim && !sameOwners(aim.owners, event.owners) ? aim.label : '';
          if (editing) { const o = openEvent(); if (o) { o.draft.start = at; o.meta.owners = who; touched(o); } }
          else { setMoving({ id: cellId, start: at, owners: who }); }
        }
        show(p.x, p.y);
      },
      drop: () => {
        const e = event!;
        end();
        if (at === e.start && sameOwners(who, e.owners)) { back(); return; }
        if (editing) { return; }
        // The next press does not wait for this drop's write: the screen already shows the entry where it landed.
        const to = at, owners = who;
        void (async () => {
          await idle(ctx);
          const result = await moveTo(e, to, owners);
          setMoving(m => m?.id === cellId ? null : m);
          void result;
        })();
      },
      cancel: () => { end(); back(); },
      scroller,
    };
  }
  /** A handle of the entry being edited: each move asks core resizeBoundary (or resizeEvent) for the result, so the snap, the minimum, the window and the neighbours are core's. */
  function handleDrag(edge: HandleEdge): DragHandlers {
    let before: ScheduleEvent | null = null, near: readonly ScheduleEvent[] = [], grab = 0;
    const resize = (minute: number): BoundaryResize => {
      const o = openEvent()!;
      return o.meta.stored ? resizeBoundary(near, before!, edge, minute) : { ...resizeEvent(near, before!, edge, minute), linked: [] };
    };
    const show = (p: Point) => { const o = openEvent(); if (o) { showBubble(spanLabel(o.draft.start, o.draft.length), p.x, p.y); } };
    return {
      immediate: true,
      canStart: () => !!openEvent(),
      lift: (start: Point) => {
        const o = openEvent(), rect = grid();
        if (!o || !rect) { return false; }
        before = draftOf(o, ctx); near = withLinked(ctx.session.events, o);
        grab = minuteAt(start.y, rect.top, rect.height, win) - (edge === 'start' ? before.start : before.start + before.length);
        setDragEdge(edge);
        show(start);
        return true;
      },
      move: (p: Point) => {
        const o = openEvent(), rect = grid();
        if (!o || !rect || !before) { return; }
        // An edge is kept inside the part of the day on the screen, never so near the end that none of the entry is left on the page.
        const low = win.from + (edge === 'end' ? CAPS.eventStep : 0), high = win.to - (edge === 'start' ? CAPS.eventStep : 0);
        resized(o, resize(Math.min(high, Math.max(low, minuteAt(p.y, rect.top, rect.height, win) - grab))));
        show(p);
      },
      drop: () => { setDragEdge(null); hideBubble(); },
      cancel: () => {
        // Asking for the edge where it was puts every entry of the boundary back as it was.
        const o = openEvent();
        if (o && before) { resized(o, resize(edge === 'start' ? before.start : before.start + before.length)); }
        setDragEdge(null); hideBubble();
      },
      scroller,
    };
  }

  // ---- the clock ----
  const [nowAt, setNowAt] = useState<number | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const clock = new Intl.DateTimeFormat('en-US', { timeZone: ctx.session.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const draw = () => {
      const now = Date.now();
      const parts = clock.formatToParts(now);
      const value = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)!.value;
      const localDate = `${value('year')}-${value('month')}-${value('day')}`;
      const minute = Number(value('hour')) * 60 + Number(value('minute'));
      const overnight = minute < CAPS.eventStartMin;
      // The schedule belongs to the date on which its 7am starts, in the household's timezone.
      const scheduleDate = overnight ? shiftPeriod(localDate, -1, 'day') : localDate;
      const position = minute + (overnight ? 24 * 60 : 0);
      setNowAt(ctx.date !== scheduleDate || position < win.from || position >= win.to ? null : (position - win.from) / win.span);
      timer = setTimeout(draw, 60_000 - now % 60_000);
    };
    draw();
    return () => clearTimeout(timer);
  }, [ctx.date, ctx.session.timezone, win.from, win.to, win.span]);

  // ---- drawing ----
  const hours = SCHEDULE_ROWS.map((label, hour) => ({ label, hour })).filter(({ hour }) => CAPS.eventStartMin + hour * 60 >= win.from && CAPS.eventStartMin + hour * 60 < win.to);
  const drafted = open ? eventCells([draftOf(open, ctx)], ctx.date, ctx.lanes, ctx.lists, ctx.settings) : [];
  const cals = calmindCells(calEvents, ctx.date, view.lanes);
  const chips = alldayStrip(alldayCells(calAllDay, ctx.date, view.lanes), view.lanes.length);
  const who = (cell: EventCell) => cell.linked ? 'Both' : listName(ctx, cell.item.owners[0]!);
  const hourH = size.height / HOURS, laneW = size.width / Math.max(1, laneCount);
  const corner = phone ? (win.half === 'am' ? 'AM' : 'PM') : '';
  const sessionKey = open?.key ?? '';
  // A drag's handlers keep their own state from the press to the release: they are made once per block and half (a draw in the middle of a
  // drag, a window that changes size, must not start them over). What they read of the page (ctx, the grid's box) they read live.
  const drags = useMemo(() => new Map<string, DragHandlers>(), [sessionKey, win.half]); // eslint-disable-line react-hooks/exhaustive-deps
  const dragFor = (id: string, editing: boolean) => { const k = `${editing ? 'e' : 's'}:${id}`; let d = drags.get(k); if (!d) { d = moveDrag(id, editing); drags.set(k, d); } return d; };
  const handles = useMemo(() => ({ start: handleDrag('start'), end: handleDrag('end') }), [sessionKey, win.half]); // eslint-disable-line react-hooks/exhaustive-deps
  const swipedCell = swiped ? view.schedule.find(c => c.item.id === swiped) ?? null : null;
  const swipedAt = swipedCell ? shape(swipedCell.start, swipedCell.end, win) : null;

  const onKey = (e: { nativeEvent: KeyboardEvent & { key: string }; preventDefault(): void; stopPropagation(): void }) => {
    const o = openEvent(), h = o ? makeHost(o) : null;
    if (!o || !h) { return; }
    const k = e.nativeEvent;
    if (k.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(h); return; }
    if (k.altKey && (k.key === 'ArrowUp' || k.key === 'ArrowDown')) { e.preventDefault(); (k.shiftKey ? lengthen : step)(o, k.key === 'ArrowDown' ? 1 : -1); return; }
    if (k.key === 'Enter' && !k.isComposing) { e.preventDefault(); if (!k.repeat) { void commit(h, 'enter'); } }
  };
  const onText = (text: string) => { const o = openEvent(); if (o) { o.draft.text = text; touched(o); } };
  const onBlur = (e: { nativeEvent?: FocusEvent; relatedTarget?: unknown }) => {
    const o = openEvent();
    if (!o || o.saving || !host) { return; }
    if (isWeb) {
      const to = ((e as { relatedTarget?: Node | null }).relatedTarget ?? e.nativeEvent?.relatedTarget) as Node | null;
      const block = nodeOf(blockRef);
      if (to && block?.contains(to)) { return; }
      if (!document.hasFocus()) { return; }
    }
    void commit(makeHost(o), 'leave');
  };
  const pressSlot = (laneIndex: number, hour: number) => (e: GestureResponderEvent) => {
    const n = e.nativeEvent as unknown as { clientX?: number; clientY?: number; pageX: number; pageY: number };
    tapSlot(laneIndex, hour, n.clientX ?? n.pageX, n.clientY ?? n.pageY);
  };

  return (
    <Box ref={sectionRect.ref} className="day-sec day-sched" role="region" aria-label="Schedule" data={{ half: win.half, 'overlay-scrollbar': barOver || null }} style={[s.sec, !phone && s.secWide]} onLayout={sectionRect.onLayout}>
      <Box className="day-sechead" style={[s.head, phone && s.srOnly]}>
        <Txt className="day-label" heading={2} style={s.label} {...(phone ? { 'aria-label': `Schedule, ${win.half === 'am' ? 'AM' : 'PM'}` } : {})}>Schedule</Txt>
        <SkipButton onPress={addEntry} />
        {!phone && <Box className="day-schedtools" style={s.tools}>
          <Btn className="day-calbtn" aria={{ pressed: String(!hidden) }} title={`${hidden ? 'Show' : 'Hide'} CalMind events`} style={[s.pillBtn, !hidden && s.pillOn]} onPress={() => void ctx.state.setCalmindHidden(!ctx.state.calmindHidden)}>
            <Icon name="calmind" color={!hidden ? T.text : T.dim} />
            <Txt style={[s.pillText, !hidden && s.pillTextOn, hidden && { textDecorationLine: 'line-through' }]}>CalMind</Txt>
          </Btn>
          <Btn className="day-choresbtn" role="switch" aria={{ checked: String(ctx.chores) }} data={{ key: 'schedule:chores' }} style={[s.pillBtn, ctx.chores && s.pillOn]} onPress={() => ctx.setChores(!ctx.chores)}>
            <Icon name="chores" color={ctx.chores ? T.text : T.dim} />
            <Txt style={[s.pillText, ctx.chores && s.pillTextOn]}>Chores</Txt>
          </Btn>
          <Box className="day-half" role="group" aria-label="Part of the day" style={s.half}>
            {(['am', 'pm'] as const).map(h => (
              <Btn key={h} ref={turnSpots[h].ref} onLayout={turnSpots[h].onLayout} data={{ half: h }} aria={{ pressed: String(win.half === h) }} style={[s.halfBtn, win.half === h && s.halfOn, finger && isWeb && !phone && { height: 22 }]} onPress={() => chooseHalf(h)}>
                <Txt style={[s.halfText, win.half === h && { color: T.text }]}>{h === 'am' ? 'AM' : 'PM'}</Txt>
              </Btn>
            ))}
          </Box>
        </Box>}
      </Box>
      <LaneHead lanes={view.lanes} corner={corner} phone={phone} barOver={barOver} />
      <AllDayStrip chips={chips} view={view} ctx={ctx} barOver={barOver} />
      {/* A phone's schedule is sized to its screen and never scrolls or bounces (a finger on it drags entries, not the grid). */}
      <ScrollView ref={timelineRef} style={[cls('day-timeline'), s.timeline, !phone && { minHeight: (isWeb ? 'min(308px, 50dvh)' : 308) as never }, phone && webOnly({ overflow: 'hidden' } as object)]} contentContainerStyle={[s.timelineContent, barOver && s.barOver]} onLayout={fitBar}
        scrollEnabled={!phone} bounces={!phone} alwaysBounceVertical={false} overScrollMode={phone ? 'never' : 'auto'}
        {...{ role: 'region', 'aria-label': 'Schedule timeline', tabIndex: 0 } as object}>
        <View style={[cls('day-grid'), s.grid]}>
          <Box className="day-hours" aria-hidden style={s.hours}>
            {/* Each label is placed on its measured hour row, the slots' own hourH (hourLabelBox says why it is not laid out in flow). */}
            {hours.map(({ label, hour }, row) => <Tag key={hour} tag="span" text style={[s.hour, phone && s.hourPhone, hourLabelBox(size.height, row)]}>{label}</Tag>)}
          </Box>
          <Box ref={lanesRect.ref} className={`day-lanes n${Math.min(Math.max(laneCount, 1), 4)}`} data={{ from: win.from, to: win.to, span: win.span }} style={s.lanes}
            onLayout={e => { const { width, height } = e.nativeEvent.layout; setSize(was => was.width === width && was.height === height ? was : { width, height }); lanesRect.onLayout(e); }}>
            <Box className="day-slots" style={s.layer}>
              {hours.flatMap(({ label, hour }, row) => view.lanes.map((lane, i) => (
                <Btn key={`${hour}:${i}`} className="day-slot" tabIndex={-1} data={{ lane: i, hour }} label={`Add to ${lane.name} at ${label}`}
                  style={[s.slot, onGrid({ left: i * laneW, top: row * hourH, width: laneW, height: hourH }, size.width, size.height), webOnly({ cursor: 'cell' } as object)]}
                  onPressIn={!isWeb ? () => { awayTap.current = !!edits.current; } : undefined}
                  onPress={pressSlot(i, hour)}>
                  <View style={s.slotMid} pointerEvents="none" />
                </Btn>
              )))}
            </Box>
            {cals.length > 0 && <Box className="day-cals" role="list" aria-label="CalMind events" style={s.layerNone}>
              {cals.map(cell => <CalCard key={`${cell.event.id}:${cell.lane}`} cell={cell} win={win} width={size.width} height={size.height} phone={phone}
                color={cell.owners.length === 2 ? itemColor(cell.owners, ctx.lists, ctx.settings) : view.lanes[cell.lane]!.color} />)}
            </Box>}
            <Box ref={evsRef} className="day-evs" style={s.layerBoxNone}>
              {preview && <Txt className={`day-preview ${laneCls(preview.lane, preview.span)}`} aria-hidden data={{ c: preview.color }}
                style={[s.preview, previewLook(preview.color), onGrid(placeOf(f, preview.lane, preview.span, preview.q, preview.n), f.width, f.height)]}>{preview.text}</Txt>}
              {dropBox && <Txt className={`day-preview day-todrop ${laneCls(dropBox.lane, dropBox.span)}`} aria-hidden data={{ c: dropBox.color, q: dropBox.q, n: dropBox.n }}
                style={[s.preview, previewLook(dropBox.color), onGrid(placeOf(f, dropBox.lane, dropBox.span, dropBox.q, dropBox.n), f.width, f.height)]}>{dropBox.text}</Txt>}
              {view.schedule.filter(cell => cell.item.id !== open?.meta.id).map(base => {
                let cell = pendingCell(base, open);
                if (moving?.id === cell.item.id) { cell = eventCells([{ ...cell.item, start: moving.start, owners: moving.owners }], ctx.date, ctx.lanes, ctx.lists, ctx.settings)[0] ?? cell; }
                const at = shape(cell.start, cell.end, win);
                if (!at) { return null; }
                return (
                  <React.Fragment key={cell.item.id}>
                    <EntryBlock cell={cell} at={at} who={who(cell)} f={f} lines={lines[cell.item.id] ?? 1} onLines={onLines} drag={dragFor(cell.item.id, false)}
                      swiped={swiped === cell.item.id} moving={lifted === cell.item.id}
                      onPress={() => { const stored = byId(cell.item.id); if (stored) { openStored(stored); } }} />
                    <HiddenDelete cell={cell} onPress={() => openDelete(cell.item.id, true)} />
                  </React.Fragment>
                );
              })}
              {open && drafted.map((cell, i) => {
                const at = shape(cell.start, cell.end, win);
                if (!at) { return null; }
                return <EditBlock key={`${open.key}:${i}`} cell={cell} at={at} who={who(cell)} primary={i === 0} sess={open} f={f} finger={finger} grips={grips} dragEdge={i === 0 ? dragEdge : null}
                  moving={lifted === cell.item.id} drag={dragFor(cell.item.id, true)} handleDrag={handles} inputRef={inputRef} blockRef={blockRef}
                  onKey={onKey} onText={onText} onBlur={onBlur} pressInField={pressInField} />;
              })}
              {swipedCell && swipedAt && <DeleteButton cell={swipedCell} at={swipedAt} f={f} label={`Delete ${swipedCell.item.text || 'the entry'}${swipedCell.item.owners.length > 1 ? ', for both of us' : ''}`} onPress={() => void remove()} />}
              {open && drafted[0] && <WhenPill sess={open} color={drafted[0].color} at={pill} hidden={!pill || !!lifted || !!dragEdge} />}
            </Box>
            {nowAt !== null && <Box className="day-now" aria-hidden style={[s.now, nowLook(), { top: `${nowAt * 100}%` as never }]}>
              <View style={[s.nowDot, { backgroundColor: nowColor() }]} />
            </Box>}
          </Box>
        </View>
      </ScrollView>
      <Bubble origin={() => { const r: Rect | null = sectionRect.get(); return { x: r?.left ?? 0, y: r?.top ?? 0 }; }} />
    </Box>
  );
}

/** "Add schedule entry": the keyboard's way in, hidden until it has the focus. */
function SkipButton({ onPress }: { onPress(): void }) {
  const [focused, setFocused] = useState(false);
  return (
    <Btn className="day-skip day-addentry" data={{ key: NEW_KEY }} style={focused ? s.skipFocus : s.skip} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPress={onPress}>
      <Txt style={{ fontSize: 12, color: T.text }} numberOfLines={1}>Add schedule entry</Txt>
    </Btn>
  );
}

/** The span of the entry being edited ("7:30p – 8:30p"): a small pill in the owner's tone above the start grip, or below the end grip where there is no room above. */
function WhenPill({ sess, color, at, hidden }: { sess: DaySession; color: string; at: { x: number; y: number } | null; hidden: boolean }) {
  const t = tone(color as never);
  const phone = usePhoneText();
  return (
    <Txt maxFontSizeMultiplier={1.35} className="day-when" aria-hidden data={{ c: color, hidden: hidden || null }}
      style={[s.when, phone && { height: 'auto', minHeight: 16 }, { left: at?.x ?? 0, top: at?.y ?? 0, backgroundColor: t.bg, color: t.fg, borderColor: t.line }, hidden && { display: 'none' }, webOnly({ position: 'absolute' } as object)]}>
      {spanLabel(sess.draft.start, sess.draft.length)}
    </Txt>
  );
}

const previewLook = (color: string) => {
  const t = tone(color as never);
  return { borderColor: mix(t.line, 0.55, T.bg), backgroundColor: mix(t.bg, 0.45, T.bg), color: mix(t.fg, 0.8, T.bg), ...webOnly({ boxShadow: `inset 3px 0 0 ${mix(t.line, 0.7, T.bg)}` } as object) };
};
const nowLook = () => ({ backgroundColor: nowColor(), ...webOnly({ mixBlendMode: isLight() ? 'darken' : 'lighten' } as object) });
void GUT; void INSET; void QUARTERS;
