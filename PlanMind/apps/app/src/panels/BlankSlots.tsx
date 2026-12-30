import { RING } from '../ring';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { blankAim, blankBoth, newOwners, type BlankAim, type ColorKey } from '@planmind/core';
import { tone } from '../colors';
import type { PanelContext } from '../store';
import { themed } from '../theme';
import { Box, Btn, isWeb } from '../ui';
import { shellStyles } from '../shell/Shell';

/**
 * The blank ruled lines of a to-do list (the Day's 13 slots, the Week's 13 and the Month's 8) are cut like the schedule and the
 * priorities (the DOM app's panels/BlankSlots.ts). In the Both view the left third of a blank line makes a to-do for the left lane's person
 * (the signed-in one), the middle third one linked to-do for both, the right third the right lane's person. A pointer sees the cell a click
 * will make, in that owner's color (the hover ghost, `.day-cell.day-newcell.todo-newcell`); a finger has no hover and just taps. Where one
 * list is shown there are no thirds: the line is that list's. Two or more lanes that are not the thirds (a list on top) cut it into one
 * equal column per lane, each that lane's list, and in Both the middle third of the two people's columns is still for both. The click and the ghost both ask core `blankAim`, so they cannot disagree.
 *
 * Use (the Day's TodoSection; the Week's and Month's lists the same way):
 *   const blanks = useBlanks(ctx, { typed, focusAdd, open });
 *   <BlankLine blanks={blanks} slot={line} add={isAddLine} className="day-free" …>{children}</BlankLine>
 * `add` marks the add field's line: while the field holds unsent text a pointer on that line means the text, not a new to-do.
 */
export type BlankSpec = {
  /** The add field holds unsent words. */
  typed(): boolean;
  /** Puts the caret in the add field (the reply of a tap on its line when it holds text). */
  focusAdd(): void;
  /** A new to-do is wanted on ruled line `slot` for `aim.owners`. `onAdd` is true when it is the add field's line: Enter then hands the keyboard back to the add field. */
  open(aim: BlankAim, slot: number, onAdd: boolean): void;
};

/** Who a new to-do is for, as a screen reader's name reads it: "Alex", "Alex and Sam" (the signed-in person first, as the lanes are). */
export const forNames = (ctx: PanelContext, owners: readonly string[]) =>
  [...owners].sort((a, b) => Number(b === ctx.me) - Number(a === ctx.me)).map(id => ctx.lists.find(l => l.id === id)?.name ?? 'That list').join(' and ');

/** The color of a new to-do's owners: the Both color for the two people, the list's own color for one. */
export const ownerColor = (ctx: PanelContext, owners: readonly string[]): ColorKey =>
  owners.length > 1 ? ctx.settings.bothColor : ctx.lists.find(l => l.id === owners[0])?.color ?? 'gray';

/** The accessible name of the field of a new to-do: "New to-do for Alex and Sam". */
export const newName = (ctx: PanelContext, owners: readonly string[]) => `New to-do for ${forNames(ctx, owners)}`;

type Ghost = { slot: number; aim: BlankAim };
export type Blanks = {
  readonly ctx: PanelContext;
  readonly spec: BlankSpec;
  readonly ghost: Ghost | null;
  setGhost(ghost: Ghost | null): void;
};

const noHover = () => isWeb && typeof matchMedia === 'function' && matchMedia('(hover: none)').matches;

export function useBlanks(ctx: PanelContext, spec: BlankSpec): Blanks {
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const live = useRef(spec);
  live.current = spec;
  // A scroll moves the lines under a resting pointer without a mouse move, so the ghost would sit on a line the pointer has left.
  useEffect(() => {
    if (!isWeb || !ghost) { return; }
    const hide = () => setGhost(null);
    document.addEventListener('scroll', hide, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', hide, { capture: true });
  }, [ghost]);
  return { ctx, spec: { typed: () => live.current.typed(), focusAdd: () => live.current.focusAdd(), open: (a, s, o) => live.current.open(a, s, o) }, ghost, setGhost };
}

/** What a pointer at `across` (0 to 1 over the line; NaN: no position) would make. */
const aimAt = (ctx: PanelContext, across: number, both: boolean) => blankAim(ctx.selection, ctx.lists, ctx.settings, ctx.lanes, across, both);

/**
 * One blank ruled line (an `li`). The add field's line holds the field; pointed at while empty it is a line like the others (a press does not put
 * the caret there; the keyboard still does, and so does a tap while it holds text). Not moving the focus must not keep the press from doing what
 * a press on any other blank line does: take the focus off whatever was being edited, which saves it.
 */
export function BlankLine({ blanks, slot, add, className, data, style, hidden, children, ghostClass = 'day-cell day-newcell todo-newcell' }: {
  blanks: Blanks; slot: number; add: boolean; className: string; data?: Record<string, string | number | boolean | null | undefined>;
  style?: StyleProp<ViewStyle>; hidden?: boolean; children?: React.ReactNode; ghostClass?: string;
}) {
  const { ctx, spec, ghost, setGhost } = blanks;
  const width = useRef(0);
  const pointable = () => !(add && spec.typed());
  const shown = ghost && ghost.slot === slot ? ghost.aim : null;
  const ghostEl = shown ? <GhostCell aim={shown} lanes={ctx.lanes.length} className={ghostClass} /> : null;
  if (!isWeb) {
    return (
      <Pressable role="listitem" style={style} onLayout={e => { width.current = e.nativeEvent.layout.width; }}
        onPress={e => { if (!pointable()) { spec.focusAdd(); return; } spec.open(aimAt(ctx, width.current ? e.nativeEvent.locationX / width.current : Number.NaN, false), slot, add); }}>
        {children}
      </Pressable>
    );
  }
  const across = (e: any) => { const box = (e.currentTarget as HTMLElement).getBoundingClientRect(); return box.width ? (e.clientX - box.left) / box.width : Number.NaN; };
  const handlers = {
    onMouseMove: (e: any) => {
      if (noHover() || !pointable() || (e.target as HTMLElement).closest('[data-lifting]')) { if (ghost) { setGhost(null); } return; }
      const aim = aimAt(ctx, across(e), e.shiftKey);
      const same = ghost && ghost.slot === slot && ghost.aim.side === aim.side && ghost.aim.color === aim.color && (aim.side !== 'lane' || (ghost.aim.side === 'lane' && ghost.aim.lane === aim.lane));
      if (!same) { setGhost({ slot, aim }); }
    },
    onMouseLeave: () => { if (ghost && ghost.slot === slot) { setGhost(null); } },
    onMouseDown: (e: any) => {
      const target = e.target as HTMLElement;
      if (e.button !== 0 || !target.closest('input') || !pointable()) { return; }
      e.preventDefault();
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== target) { active.blur(); }
    },
    onClick: (e: any) => {
      const target = e.target as HTMLElement;
      // Add (a control of the add form) and anything else with a job of its own are not the line.
      if (target.closest('button,a')) { return; }
      if (!pointable()) { spec.focusAdd(); return; }
      // Shift on a click is the other way to a to-do for both of us (no pointer to place in the middle third).
      spec.open(aimAt(ctx, across(e), e.shiftKey), slot, add);
    },
  };
  return (
    <Box role="listitem" className={className} data={{ ...data, slot }} aria-hidden={hidden || undefined} style={[ls.line, style]} {...handlers as object}>
      {children}{ghostEl}
    </Box>
  );
}

/** The hover's cell, over the part of the line a click would make: the whole line, the two people's columns, its left or right half, or one lane's column. */
function GhostCell({ aim, lanes, className }: { aim: BlankAim; lanes: number; className: string }) {
  const t = tone(aim.color);
  const place: ViewStyle = aim.side === 'left' ? { left: 0, right: web('calc(50% + 2px)', '50%') }
    : aim.side === 'right' ? { left: web('calc(50% + 2px)', '50%'), right: 0 }
    : aim.side === 'lane' ? { left: web(`calc(${aim.lane} * (100% + 4px) / ${aim.lanes})`, `${(aim.lane * 100) / aim.lanes}%`), right: web(`calc(${aim.lanes - 1 - aim.lane} * (100% + 4px) / ${aim.lanes})`, `${((aim.lanes - 1 - aim.lane) * 100) / aim.lanes}%`) }
    // For both: over the two people's columns, which are the whole line when nobody else's is shown.
    : aim.side === 'both' && lanes > 2 ? { left: 0, right: web(`calc(${lanes - 2} * (100% + 4px) / ${lanes})`, `${((lanes - 2) * 100) / lanes}%`) }
    : { left: 0, right: 0 };
  return <Box className={className} aria-hidden data={{ c: aim.color, side: aim.side, lane: aim.side === 'lane' ? aim.lane : null }}
    style={[ls.ghost, { backgroundColor: t.bg, borderColor: t.line }, place]} />;
}
const web = (css: string, native: string) => (Platform.OS === 'web' ? css : native) as unknown as number;

/**
 * A screen reader's way to a to-do for both of us (the middle third is a pointer's): a hidden button, not in the tab order. It is in the add
 * field's line only (the other blank lines are paper a screen reader skips), and only where such a third is.
 */
export function BothButton({ blanks, slot }: { blanks: Blanks; slot: number }) {
  const { ctx } = blanks;
  if (!blankBoth(ctx.selection, ctx.lists, ctx.settings, ctx.lanes)) { return null; }
  return <Btn className="sr-only" data={{ both: true }} tabIndex={-1} label={`Add to-do for ${forNames(ctx, newOwners(ctx.selection, ctx.lists, ctx.settings).owners)}`}
    style={shellStyles.srOnly} onPress={() => blanks.spec.open(aimAt(ctx, Number.NaN, true), slot, true)} />;
}

const ls = themed(() => StyleSheet.create({
  line: { position: 'relative', ...Platform.select({ web: { cursor: 'text' } as object, default: {} }) },
  ghost: { position: 'absolute', top: 2, bottom: 2, opacity: 0.55, borderWidth: RING, borderRadius: 6, pointerEvents: 'none' },
}));
