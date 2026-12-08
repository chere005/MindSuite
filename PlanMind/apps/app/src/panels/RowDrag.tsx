import React, { useRef, useState } from 'react';
import { StyleSheet, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import { dropIndex, type Task } from '@planmind/core';
import { useDrag, type Point, type Scroller } from '../gesture';
import { idle } from '../inplace/Inline';
import type { PanelContext } from '../store';
import { T, themed } from '../theme';
import { Box, isWeb } from '../ui';

/**
 * Drag to reorder a row (#135: Day priorities, Day, Week and Month to-dos; the DOM app's panels/RowDrag.ts). The press is the schedule
 * entry's (gesture.ts useDrag): a mouse or pen presses and moves more than 4 px, a finger presses and holds 0.4 s without moving more than
 * 8 px (more is a scroll); a click that does not move still opens the row's editor. The feedback is the suite's row drag (CalMind rowdrag):
 * nothing else moves while the row is dragged; the lifted row dims and rides the pointer, one drop line shows where it would land, and the
 * list reorders on release, by one write the screen answers at once (core optimistic.ts) and puts back if it is refused. Where it lands is
 * core `dropIndex`, on the places' midpoints measured once at the lift in the frame's own coordinates, so a list that scrolls under the
 * pointer is followed. Escape, a cancelled pointer and the window losing focus put it back.
 *
 * Use:
 *   const drag = useRowDrag({ ready, refuse, drop });          // in the list
 *   <Box ref={drag.frame} …>{rows}{drag.line}</Box>             // the frame the places are measured in; the drop line is its child
 *   const item = useRowDragItem(drag, { id, places, from, grab }) // in each movable row (or cell): spread item.props, item.style on it, ref={item.ref}
 *   and every place (the rows it can land on) registers its element with drag.place(id) as its ref (and its onLayout on native).
 */
export type RowDragHost = {
  /** Whether no save the screen cannot answer is on its way, read at the lift; a press made while one is does not lift and `refuse` says why. */
  ready(): boolean;
  refuse(): void;
  /** The row `id` was released at index `to` of the places it was lifted among (never `from`). */
  drop(id: string, from: number, to: number): void;
};

type Lift = { id: string; from: number; to: number; shift: number; line: { top: number; left: number; width: number } | null };

export type RowDrag = {
  readonly lifted: Lift | null;
  /** The frame: the list the places are measured in. */
  frame: React.RefObject<any>;
  /** The ref (and native layout) of a place, by its id. */
  place(id: string): { ref(el: any): void; onLayout(e: LayoutChangeEvent): void };
  /** The drop line, a child of the frame (an `li` in a list). */
  line: React.ReactNode;
  readonly host: RowDragHost;
  readonly els: Map<string, any>;
  readonly layouts: Map<string, { y: number; height: number; x: number; width: number }>;
  set(lift: Lift | null): void;
  busy: { current: boolean };
  listTag: boolean;
};

/** The lifted row is drawn this much of its width, so the drop line under it shows at both ends. */
const LIFT_SCALE = 0.94;

export function useRowDrag(host: RowDragHost, { list = true }: { list?: boolean } = {}): RowDrag {
  const [lifted, set] = useState<Lift | null>(null);
  const frame = useRef<any>(null);
  const els = useRef(new Map<string, any>()).current;
  const layouts = useRef(new Map<string, { y: number; height: number; x: number; width: number }>()).current;
  const live = useRef(host);
  live.current = host;
  const busy = useRef(false);
  const places = useRef(new Map<string, ReturnType<RowDrag['place']>>()).current;
  const place = (id: string) => {
    let p = places.get(id);
    if (!p) {
      p = { ref: (el: any) => { if (el) { els.set(id, el); } else { els.delete(id); } }, onLayout: (e: LayoutChangeEvent) => { layouts.set(id, e.nativeEvent.layout); } };
      places.set(id, p);
    }
    return p;
  };
  const line = lifted?.line ? (
    <Box role={list ? 'listitem' : undefined} className="row-drop" aria-hidden style={[rs.line, { top: lifted.line.top, left: lifted.line.left, width: lifted.line.width }]}>
      <Box style={[rs.dot, { left: -4 }]} /><Box style={[rs.dot, { right: -4 }]} />
    </Box>
  ) : null;
  return { lifted, frame, place, line, host: { ready: () => live.current.ready(), refuse: () => live.current.refuse(), drop: (i, f, t) => live.current.drop(i, f, t) }, els, layouts, set, busy, listTag: list };
}

/** The nearest box around `el` that scrolls up and down: what a held finger pans near its edges (web). */
function scrollerOf(el: HTMLElement | null): Scroller | null {
  for (let at: HTMLElement | null = el?.parentElement ?? null; at && at !== document.body; at = at.parentElement) {
    const y = getComputedStyle(at).overflowY;
    if ((y === 'auto' || y === 'scroll') && at.scrollHeight > at.clientHeight) {
      const box = at;
      return { box: () => { const r = box.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }, scrollBy: dy => { box.scrollTop += dy; } };
    }
  }
  return null;
}

/**
 * A row's way out of its list (a Day to-do dropped on the schedule, day/todoDrop.ts): `can()` is read at the press; while the drag runs `move`
 * says whether the pointer is over the other target (then the list draws no drop line and the release does not reorder), `drop` takes the
 * release (true: it was the other target's), `cancel` ends it without a drop.
 */
export type RowAway = { can(): boolean; move(at: Point): boolean; drop(at: Point): boolean; cancel(): void };

/**
 * A movable row or cell. `places` are the ids it can land among, top to bottom (the draggable rows and the one being edited, or a list's
 * five lines); `from` is its own index among them; `grab(at)` says whether a press at that point (window coordinates) is on what lifts it
 * (a to-do's words, a priority cell), read at the press. `away` lets it also be dragged out of the list (then a row that cannot reorder,
 * alone or not `enabled`, still lifts).
 */
export function useRowDragItem(drag: RowDrag, { id, places, from, enabled, grab, away }: { id: string; places: readonly string[]; from: number; enabled: boolean; grab?(at: Point): boolean; away?: RowAway }) {
  const el = useRef<any>(null);
  const g = useRef<{ boxes: { top: number; bottom: number }[]; mids: number[]; minShift: number; maxShift: number; at0: number; ownLeft: number; ownWidth: number; scroll0: number; start: Point; to: number; reorder: boolean; out: boolean } | null>(null);
  const reorders = () => enabled && places.length >= 2 && from >= 0;
  const frameTop = () => {
    const f = drag.frame.current as HTMLElement | null;
    if (!isWeb || !f) { return { top: 0, scroll: 0, left: 0 }; }
    const r = f.getBoundingClientRect();
    return { top: r.top + f.clientTop, scroll: f.scrollTop, left: r.left + f.clientLeft - f.scrollLeft };
  };
  const drag0 = useDrag({
    canStart: at => {
      if (drag.busy.current || !(reorders() || away?.can())) { return false; }
      if (isWeb) {
        const hit = document.elementFromPoint(at.x, at.y) as HTMLElement | null;
        if (hit?.closest('input, textarea, [data-editing]')) { return false; }
      }
      return grab ? grab(at) : true;
    },
    lift: at => {
      if (!drag.host.ready()) { drag.host.refuse(); return false; }
      drag.busy.current = true;
      // Every place measured once, before anything is drawn shifted, in the frame's content coordinates (its own scroll and its place on the screen taken out).
      // A row that only leaves the list (it cannot reorder) is measured alone: it stays in its place, lifted.
      const reorder = reorders(), among = reorder ? places : [id], self = reorder ? from : 0;
      let boxes: { top: number; bottom: number }[], own: { top: number; bottom: number; left: number; width: number };
      const f = frameTop();
      if (isWeb) {
        const ofs = (r: DOMRect) => ({ top: r.top - f.top + f.scroll, bottom: r.bottom - f.top + f.scroll });
        const r = (el.current as HTMLElement).getBoundingClientRect();
        boxes = reorder ? among.map(p => ofs((drag.els.get(p) as HTMLElement).getBoundingClientRect())) : [ofs(r)];
        own = { ...ofs(r), left: r.left - f.left, width: r.width };
      } else {
        boxes = among.map(p => { const l = drag.layouts.get(p) ?? { y: 0, height: 0 }; return { top: l.y, bottom: l.y + l.height }; });
        const l = drag.layouts.get(among[self]!) ?? { y: 0, height: 0, x: 0, width: 0 };
        own = { top: l.y, bottom: l.y + l.height, left: l.x, width: l.width };
      }
      g.current = {
        boxes, mids: boxes.map(b => (b.top + b.bottom) / 2), minShift: boxes[0]!.top - own.top, maxShift: boxes[boxes.length - 1]!.bottom - own.bottom,
        at0: at.y, scroll0: f.scroll, ownLeft: own.left, ownWidth: own.width, start: at, to: from, reorder, out: false,
      };
      drag.set({ id, from, to: from, shift: 0, line: null });
      return true;
    },
    move: at => {
      const s = g.current;
      if (!s) { return; }
      const travel = at.y - s.at0 + (frameTop().scroll - s.scroll0);
      const shift = Math.round(Math.min(s.maxShift, Math.max(s.minShift, travel)));
      // Over the other target (the schedule), or a row that cannot reorder: no drop line, and the release is not a reorder.
      s.out = !!away?.move(at);
      if (s.out || !s.reorder) { s.to = from; drag.set({ id, from, to: from, shift, line: null }); return; }
      const to = dropIndex(s.mids, from, travel);
      s.to = to;
      // Moving down it lands under the place it passed last, moving up over it; as wide as the row unlifted, less the dotted ends' room.
      const y = to > from ? s.boxes[to]!.bottom : s.boxes[to]!.top;
      drag.set({ id, from, to, shift, line: to === from ? null : { top: Math.round(y - 1), left: Math.round(s.ownLeft + 4), width: Math.round(s.ownWidth - 8) } });
    },
    drop: at => {
      const s = g.current;
      g.current = null; drag.busy.current = false; drag.set(null);
      if (away && away.drop(at)) { return; }
      if (s && s.reorder && !s.out && s.to !== from) { drag.host.drop(id, from, s.to); }
    },
    cancel: () => { g.current = null; drag.busy.current = false; drag.set(null); away?.cancel(); },
    scroller: () => (isWeb ? scrollerOf(el.current as HTMLElement | null) : null),
  });
  const lifting = drag.lifted?.id === id;
  const style: ViewStyle | null = lifting ? { ...rsLift(), transform: [{ translateY: drag.lifted!.shift }, { scale: LIFT_SCALE }] } : null;
  return { ref: el, props: drag0.props, didDrag: drag0.didDrag, lifting, style };
}

const rsLift = (): ViewStyle => ({ position: 'relative', zIndex: 7, borderRadius: 6, opacity: 0.86, backgroundColor: T.surface2, ...(isWeb ? { boxShadow: '0 6px 18px rgba(0,0,0,.3)' } as object : { shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 9, shadowOffset: { width: 0, height: 6 } }) });

const rs = themed(() => StyleSheet.create({
  line: { position: 'absolute', zIndex: 5, margin: 0, padding: 0, height: 2, borderRadius: 1, backgroundColor: T.accent, pointerEvents: 'none' },
  dot: { position: 'absolute', top: -3, width: 8, height: 8, borderRadius: 4, backgroundColor: T.accent },
}));

/** Where a row moved from `from` to `to` of `order` now sits, said by its neighbour ("above Taxes", "below Gutters"). */
export function placeSaid(order: readonly string[], from: number, to: number, name: (id: string) => string): string {
  const after = order.filter((_, i) => i !== from);
  return to < after.length ? `above ${name(after[to]!)}` : `below ${name(after[to - 1]!)}`;
}

/** A drag pressed while a save the screen cannot answer was on its way does not lift. */
export const stillSaving = (ctx: PanelContext) => ctx.announce('Still saving. Try again in a moment.');
export const titleOf = (ctx: PanelContext) => (id: string) => ctx.session.tasks.find(t => t.id === id)?.title ?? 'the next to-do';

/**
 * One moveTodo at `revision` (what the mover saw: changed elsewhere since, the server refuses it as stale), laid over the screen at once; a refused
 * one is put back and the banner says why. A save the press itself started (the focus leaving an editor) goes first, then the neighbour is read.
 * Resolves with whether it went through.
 */
export async function moveTask(ctx: PanelContext, task: Task, revision: number, before: () => string | null | undefined, where: string): Promise<boolean> {
  await idle(ctx);
  const at = before();
  if (at === undefined) { return false; }
  const result = await ctx.send({ action: 'moveTodo', id: task.id, revision, before: at }, { optimistic: true });
  if (result.ok) { ctx.announce(`${task.title} moved ${where}.`); }
  return result.ok;
}
