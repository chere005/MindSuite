import { useEffect, useRef } from 'react';
import type { View } from 'react-native';
import type { Owners } from '@planmind/core';
import type { Point } from '../../gesture';
import { ui } from '../../ui-state';
import type { Half } from './scheduleGeom';
import { useRect } from './scheduleDom';
import { turnAt as spotAt, type TurnTo } from './turnHit';

/**
 * Dragging a to-do onto the schedule time-blocks it (the owner, 2026-12-08: "add dragging from todos in planmind to the daily schedule
 * (default 30 mins)"). The to-do row's own drag (RowDrag, TodoSection) reorders while the pointer is over the list; over the schedule's
 * lanes it asks the schedule drawn now (registered here by ScheduleSection) where core todoEntry would put the entry, and the schedule shows
 * the hover preview's box there and the span in the drag's bubble. Released there, the schedule makes one ordinary add of an entry (the
 * to-do stays as it was). This module is the plumbing between the two sections, which never import each other.
 *
 * Turning the page while the to-do is held: resting DWELL_MS on the phone's Schedule tab switches to it (the To-do tab's sections stay
 * mounted, hidden, while it is carried, so the pressed row and its pointer capture outlive the switch: `carrying`), and resting on the
 * other AM or PM button turns the half (the phone's AM/PM is in the drawer, out of reach while dragging). Those buttons register their own
 * boxes (useTurnSpot: getBoundingClientRect on web, measureInWindow on native), so the same hit test (turnHit.ts) works on web and native.
 */
export type TodoLike = { title: string; owners: Owners };
export type TodoLanding = { entry: { owners: Owners; text: string; start: number; length: number } | null; half: Half };

export type TodoDropTarget = {
  /** Where a release at `at` (window coordinates) puts the to-do's entry: null off the lanes, an entry of null with no room on the half shown. */
  land(at: Point, todo: TodoLike): TodoLanding | null;
  /** Draws the preview box and the bubble for a landing, or takes them away (null). */
  show(landing: TodoLanding | null, at: Point, todo: TodoLike): void;
  /** The release: one add of the entry, or the "no room" message. */
  drop(landing: TodoLanding, todo: TodoLike): void;
};

let target: TodoDropTarget | null = null;
/** The schedule on the page registers itself; it returns the unregister. */
export function attachTodoDrop(t: TodoDropTarget): () => void {
  target = t;
  return () => { if (target === t) { target = null; } };
}

/** How long a held to-do rests over the Schedule tab or an AM / PM button before the page turns. */
export const DWELL_MS = 350;

let carrying = false;
const watchers = new Set<() => void>();
/** Whether a to-do drag carried the phone over to the Schedule tab: the To-do tab stays mounted (hidden) until it ends. */
export const isCarrying = () => carrying;
export function watchCarrying(fn: () => void): () => void { watchers.add(fn); return () => { watchers.delete(fn); }; }
function setCarrying(on: boolean) { if (carrying !== on) { carrying = on; watchers.forEach(fn => fn()); } }

/** The buttons a held to-do turns the page on, each with its box now and whether it would turn anything (it is not the tab or half shown). */
type Spot = { to: TurnTo; rect(): { left: number; top: number; width: number; height: number } | null; open(): boolean; measure(): void };
const spots = new Set<Spot>();
/**
 * Registers a turn button: spread `ref` and `onLayout` on it. `open` says whether resting on it would turn anything (read live). Native
 * boxes come from the last measureInWindow (on every layout, and again when a to-do lifts).
 */
export function useTurnSpot(to: TurnTo, open: boolean) {
  const rect = useRect<View>();
  const live = useRef(open); live.current = open;
  useEffect(() => {
    const spot: Spot = { to, rect: () => rect.get(), open: () => live.current, measure: () => rect.refresh() };
    spots.add(spot);
    return () => { spots.delete(spot); };
  }, [to]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ref: rect.ref, onLayout: rect.onLayout };
}
const measureSpots = () => spots.forEach(s => s.measure());

/** One drag of a to-do: what TodoSection hands RowDrag as the row's way out of the list. */
export function todoAway(todo: () => TodoLike | null) {
  let landing: TodoLanding | null = null, last: Point = { x: 0, y: 0 };
  let dwellOn: TurnTo | null = null, dwell: ReturnType<typeof setTimeout> | undefined, measured = false;
  const update = () => {
    const t = todo();
    landing = t && target ? target.land(last, t) : null;
    if (t) { target?.show(landing, last, t); }
    return landing !== null;
  };
  /** The Schedule tab of a phone, or the other half's AM / PM button, under the held to-do: resting there turns the page. */
  const turnAt = (at: Point) => {
    // Native boxes are measured afresh once a to-do is lifted (the first move), so a bar that moved since its layout is where it is now.
    if (!measured) { measured = true; measureSpots(); }
    const to = spotAt([...spots].map(s => ({ to: s.to, box: s.rect(), open: s.open() })), at);
    if (to === dwellOn) { return; }
    clearTimeout(dwell);
    dwellOn = to;
    if (!to) { return; }
    dwell = setTimeout(() => {
      dwellOn = null;
      if (to === 'schedule') { setCarrying(true); ui.setTab('day', 'schedule'); } else { ui.setHalf(to); }
      // The schedule is drawn again (or for the first time) under the held to-do: its landing is read once it is there.
      requestAnimationFrame(() => requestAnimationFrame(() => { update(); }));
    }, DWELL_MS);
  };
  const end = () => {
    clearTimeout(dwell); dwellOn = null; measured = false;
    const t = todo();
    if (t) { target?.show(null, last, t); }
    setCarrying(false);
  };
  return {
    can: () => !!todo(),
    /** Whether the pointer is over the schedule's lanes (then the list's drop line is not drawn). */
    move(at: Point): boolean { last = at; turnAt(at); return update(); },
    /** The release: true when it landed on the schedule (the list then does not reorder). */
    drop(at: Point): boolean {
      last = at;
      const t = todo(), hit = update() ? landing : null;
      end();
      if (!t || !hit || !target) { return false; }
      target.drop(hit, t);
      return true;
    },
    cancel: end,
  };
}
export type TodoAway = ReturnType<typeof todoAway>;
