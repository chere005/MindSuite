import { RING, ringPad } from '../../ring';
import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, type ViewStyle } from 'react-native';
import {
  CAPS, arrangePriorities, blankAim, blankBoth, counter, newOwners, pickSlots, suggestSlots, textLimit,
  type ColorKey, type Lane, type ListId, type Priority, type PriorityCell,
} from '@planmind/core';
import { tone } from '../../colors';
import { InCount, InDelete, InError, InField, RESTORED, badColor, cancel, commit, fieldName, idle, press, redraw, unpress, useLiveHost, usePaint, useRow, type Host, type Plan } from '../../inplace/Inline';
import { untouched, type Session } from '../../inplace/session';
import { useCtx, type PanelContext } from '../../store';
import { T, themed } from '../../theme';
import { Box, Btn, RING_CSS, Txt, isWeb } from '../../ui';
import { shellStyles } from '../../shell/Shell';
import { stillSaving, useRowDrag, useRowDragItem, type RowDrag } from '../RowDrag';
import { edits, NONE, type DayFields, type DayMeta } from './edits';
import { GUT, LaneHead, ks, type Kit } from './kit';

/**
 * The Day's Priorities (the DOM app's day/PrioritiesSection.ts): five lines, a cell per lane (a priority for both of us on the same line in
 * both lists spans the two lanes). A blank cell is a place to type: a tap makes a priority for that lane's list on that line (the middle
 * third of the two people's blanks, in the Both view, one for both). A pointer sees the cell a tap would make (the hover ghost). A cell is
 * edited where it stands, with Move up and Move down (one line in this list only), Alt+Up and Alt+Down, and the two-press Delete; a
 * stored cell is dragged to another line of its list (#135).
 */
type DaySession = Session<DayFields, DayMeta>;

const keyOf = (id: string) => `priority:${id}`;
/** A blank cell is a new priority waiting to be written: the key names the list and the line. */
const blankKey = (listId: ListId, line: number) => `priority:new:${listId}:${line}`;

/** The keys of the stored priorities on the page. */
export const keys = (view: Kit['view']) => view.priorities.flatMap(row => row.cells.map(cell => keyOf(cell.item.id)));

const laneCls = (lane: number, span: 1 | 2 = 1) => `l${lane}${span === 2 ? ' w2' : ''}`;
/** A cell's share of the row: one column per lane, a cell over two lanes two columns and the gap between them. */
const flexOf = (span: number): ViewStyle => ({ flexGrow: span, flexShrink: 1, flexBasis: (span - 1) * 4, minWidth: 0 });

type Aim = { lane: number; span: 1 | 2; line: number };
type Ghost = Aim & { color: ColorKey; left: number; top: number; width: number; height: number };

export function PrioritiesSection({ kit }: { kit: Kit }) {
  const ctx = useCtx();
  const { view, phone } = kit;
  const open = edits.current;
  const [ghost, setGhost] = useState<Ghost | null>(null);
  // A scroll moves the lines under a resting pointer without a mouse move, so the ghost would sit on a line the pointer has left (as BlankSlots' does).
  useEffect(() => {
    if (!isWeb || !ghost) { return; }
    const hide = () => setGhost(null);
    document.addEventListener('scroll', hide, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', hide, { capture: true });
  }, [ghost]);
  const bothNew = () => blankBoth(ctx.selection, ctx.lists, ctx.settings, ctx.lanes) && view.lanes.length === ctx.lanes.length;
  const colorOf = (at: Aim) => (at.span === 2 ? newOwners(ctx.selection, ctx.lists, ctx.settings).color : ctx.lanes[at.lane]!.color);

  /** Opens a new priority: for the lane tapped, or for both of us from the middle third. Its id is made once, so a retried add is the same add. */
  const openNew = (at: Aim) => {
    const lane = ctx.lanes[at.lane];
    if (!lane) { return; }
    const owners = newOwners(ctx.selection, ctx.lists, ctx.settings, at.span === 2 ? undefined : lane.listId).owners;
    edits.open(blankKey(lane.listId, at.line), NONE, { kind: 'priority', id: randomUUID(), stored: false, owners, listId: lane.listId, line: at.line, viaButton: false, revision: 0 });
    setGhost(null);
    kit.rerender();
  };
  const openStored = (cell: PriorityCell) => {
    const lane = ctx.lanes[cell.lane];
    const item = ctx.session.priorities.find(p => p.id === cell.item.id) ?? null;
    if (!lane || !item) { return; }
    // An existing priority keeps its owners (an edit never hands it to another list).
    edits.open(keyOf(item.id), { ...NONE, text: item.text }, { kind: 'priority', id: item.id, stored: true, owners: item.owners, listId: lane.listId, line: cell.line, viaButton: false, revision: item.revision });
    kit.rerender();
  };

  /**
   * What a pointer at `clientX` over a row's cells would make, or null. The two people's cells, both blank, in the Both view are cut in thirds
   * (core blankAim, as a blank to-do line), with or without a list's cell beside them; anywhere else a
   * blank cell is its own lane (a keyboard activation has no position, so it is the cell's own lane). The click and the hover both ask here.
   */
  function aim(cells: HTMLElement, target: HTMLElement, clientX: number, line: number): (Aim & { from: HTMLElement; to: HTMLElement }) | null {
    const blanks = Array.from(cells.querySelectorAll<HTMLElement>(':scope > * > button.day-blank'));
    if (!blanks.length) { return null; }
    const pair = blanks.filter(b => Number(b.dataset.lane) < 2);
    const both = pair.length === 2 && bothNew();
    const box = cells.getBoundingClientRect(), across = box.width ? (clientX - box.left) / box.width : 0;
    const whose = both ? blankAim(ctx.selection, ctx.lists, ctx.settings, ctx.lanes, across) : null;
    if (whose?.side === 'both') { return { lane: 0, span: 2, line, from: pair[0]!, to: pair[1]! }; }
    // The gap between the two cells belongs to the lane on the side the pointer is on.
    const own = target.closest<HTMLElement>('button.day-blank') ?? (both && ctx.lanes.length === 2 ? pair[across < 0.5 ? 0 : 1]! : null);
    const lane = own ? Number(own.dataset.lane) : -1;
    return own && ctx.lanes[lane] ? { lane, span: 1, line, from: own, to: own } : null;
  }
  const webCells = (line: number) => isWeb ? {
    onMouseMove: (e: any) => {
      const target = e.target as HTMLElement, cells = e.currentTarget as HTMLElement;
      if (target.closest('[data-lifting]') || (typeof matchMedia === 'function' && matchMedia('(hover: none)').matches)) { if (ghost) { setGhost(null); } return; }
      const at = target.closest('[data-editing]') ? null : aim(cells, target, e.clientX, line);
      if (!at) { if (ghost) { setGhost(null); } return; }
      if (ghost && ghost.line === at.line && ghost.lane === at.lane && ghost.span === at.span) { return; }
      const [a, b] = [at.from.parentElement!, at.to.parentElement!];
      setGhost({ lane: at.lane, span: at.span, line, color: colorOf(at), left: a.offsetLeft, top: a.offsetTop, width: b.offsetLeft + b.offsetWidth - a.offsetLeft, height: a.offsetHeight });
    },
    onMouseLeave: () => { if (ghost) { setGhost(null); } },
    // The gap between two cells, and a blank: a click starts a priority (Shift on a blank, or the hidden button, makes one for both of us).
    onClick: (e: any) => {
      const target = e.target as HTMLElement, cells = e.currentTarget as HTMLElement;
      if (target !== cells) { return; }
      const at = aim(cells, target, e.clientX, line);
      if (at) { openNew(at); }
    },
  } : {};
  const blankPress = (line: number, laneIndex: number) => (e: any) => {
    if (!isWeb) { openNew({ lane: laneIndex, span: 1, line }); return; }
    const target = (e?.nativeEvent?.target ?? e?.target) as HTMLElement | null, cells = target?.closest<HTMLElement>('.day-pcells');
    let at: Aim | null = cells ? aim(cells, target!, e.nativeEvent?.clientX ?? e.clientX, line) : null;
    // Shift on a blank cell is the keyboard's way to a priority for both of us; a keyboard activation has no position, so it is the cell's own lane.
    const keyboard = !(e.nativeEvent?.detail > 0);
    if (keyboard) { at = { lane: laneIndex, span: 1, line }; }
    if (cells && (e.nativeEvent?.shiftKey || e.shiftKey) && at && at.span === 1 && at.lane < 2 && bothNew()
      && Array.from(cells.querySelectorAll<HTMLElement>(':scope > * > button.day-blank')).filter(b => Number(b.dataset.lane) < 2).length === 2) { at = { lane: 0, span: 2, line }; }
    if (at) { openNew(at); }
  };

  // Drag a priority to another line of its list: the lines between shift by one, an empty line absorbs the gap (core arrangePriorities), one
  // movePriorities write. Only the list of the lane it was grabbed in changes: a priority for both of us keeps the other person's line
  // (UX-NOTES), so one cell across both lanes moves in the left lane's list, the signed-in person's. The priorities are read at the lift: a
  // line changed elsewhere meanwhile is refused (stale) and put back, not overwritten.
  const held = useRef<readonly Priority[]>([]);
  const drag = useRowDrag({
    ready: () => { held.current = ctx.session.priorities; return !ctx.busy; },
    refuse: () => stillSaving(ctx),
    drop: (dragId, _from, to) => {
      const [id, laneIndex] = dragId.split('@');
      const item = held.current.find(p => p.id === id), lane = ctx.lanes[Number(laneIndex)];
      if (item && lane) { void movePriority(ctx, held.current, item, lane.listId, to + 1); }
    },
  });
  const places = view.priorities.map(row => `line${row.line}`);

  const pairNames = view.lanes.slice(0, 2).map(l => l.name).join(' and ');
  const rows = view.priorities.map(row => {
    const covered = new Set<number>();
    const cells: { lane: number; el: React.ReactNode; flex: number }[] = [];
    let editingWide = false;
    for (const cell of row.cells) {
      covered.add(cell.lane); if (cell.span === 2) { covered.add(cell.lane + 1); }
      // A linked priority on different lines of the two lists is two cells: the one in the lane it was opened from is the one edited.
      const mine = open?.meta.kind === 'priority' && open.meta.id === cell.item.id && view.lanes[cell.lane]?.listId === open.meta.listId;
      cells.push({ lane: cell.lane, flex: cell.span, el: mine
        ? <PriorityEditor key={`e:${cell.item.id}`} kit={kit} s={open!} lane={cell.lane} span={cell.span} line={cell.line} color={cell.color} item={cell.item} />
        : <StoredCell key={`c:${cell.item.id}:${cell.lane}`} cell={cell} kit={kit} drag={drag} places={places} onOpen={() => openStored(cell)} /> });
      if (mine && (view.lanes.length > 1 || phone)) { editingWide = true; }
    }
    // A new priority for both of us (the middle third of a row, in the Both view) is one edit over both blanks. It is kept under the
    // left lane's blank key, so the keyboard comes back to that blank when it is left.
    const wide = view.lanes.length >= 2 && !covered.has(0) && !covered.has(1);
    const linkedKey = wide ? blankKey(view.lanes[0]!.listId, row.line) : '';
    let both = false;
    if (wide && open?.key === linkedKey && open.meta.kind === 'priority' && open.meta.owners.length > 1) {
      const color = newOwners(ctx.selection, ctx.lists, ctx.settings).color;
      cells.push({ lane: 0, flex: 2, el: <PriorityEditor key={`n:${linkedKey}`} kit={kit} s={open} lane={0} span={2} line={row.line} color={color} item={null} name={`New priority ${row.line} for ${pairNames}`} /> });
      editingWide = true;
      covered.add(0); covered.add(1);
    }
    {
      let plain = 0;
      view.lanes.forEach((lane, i) => {
        if (covered.has(i)) { return; }
        const key = blankKey(lane.listId, row.line);
        // (One found stored since, its answer lost, is edited in its own cell, wherever that is now.)
        if (open?.key === key && !ctx.session.priorities.some(p => p.id === open.meta.id)) {
          cells.push({ lane: i, flex: 1, el: <PriorityEditor key={`n:${key}`} kit={kit} s={open} lane={i} span={1} line={row.line} color={lane.color} item={null} name={`New priority ${row.line} for ${lane.name}`} /> });
          if (view.lanes.length > 1 || phone) { editingWide = true; }
        } else {
          if (i < 2) { plain++; }
          cells.push({ lane: i, flex: 1, el: <BlankCell key={`b:${key}`} lane={lane} index={i} line={row.line} onPress={blankPress(row.line, i)} /> });
        }
      });
      // A screen reader's way to a priority for both of us (the middle third is a pointer's): hidden, and not in the tab order.
      both = plain === 2 && bothNew();
    }
    cells.sort((a, b) => a.lane - b.lane);
    const ghostHere = ghost && ghost.line === row.line ? ghost : null;
    return (
      <Box key={row.line} role="listitem" className="day-prow" data={{ line: row.line }} ref={drag.place(`line${row.line}`).ref} onLayout={drag.place(`line${row.line}`).onLayout}
        style={[ps.prow, phone ? ps.prowPhone : ps.prowWide]}>
        <Txt className="day-num" style={ps.num}>{`${row.line}.`}</Txt>
        <Box className={`day-pcells n${Math.min(Math.max(view.lanes.length, 1), 4)}`} style={[ps.pcells, editingWide && { zIndex: 2 }]} {...webCells(row.line) as object}>
          {cells.map(c => (editingWide && isEditing(c.el)
            // Where a cell is too narrow for its field and controls (a phone, a half lane of two, three or four lanes), the cell being edited takes the whole line.
            ? [<Box key="spacer" style={flexOf(c.flex)} />, <Box key="wide" style={ps.wide}>{c.el}</Box>]
            : <Box key={String(c.lane)} style={[flexOf(c.flex), ps.slot]}>{c.el}</Box>))}
          {both ? <Btn className="sr-only" tabIndex={-1} data={{ both: true }} style={shellStyles.srOnly} label={`Add priority ${row.line} for ${pairNames}`} onPress={() => openNew({ lane: 0, span: 2, line: row.line })} /> : null}
          {ghostHere ? <Box className="day-cell day-newcell" aria-hidden data={{ c: ghostHere.color }} style={[ps.ghost, { left: ghostHere.left, top: ghostHere.top, width: ghostHere.width, height: ghostHere.height, backgroundColor: tone(ghostHere.color).bg, borderColor: tone(ghostHere.color).line }]} /> : null}
        </Box>
      </Box>
    );
  });
  return (
    <Box role="region" aria-label="Priorities" className="day-sec day-prio" style={phone ? ps.secPhone : ps.secWide}>
      <Txt heading={2} className="day-label" style={[ks.label, phone && ks.labelPhone]}>Priorities</Txt>
      <LaneHead lanes={view.lanes} phone={phone} />
      <Box role="list" className="day-prows" ref={drag.frame} style={[ps.prows, phone ? ps.prowsPhone : ps.prowsWide]}>{rows}{drag.line}</Box>
    </Box>
  );
}
const isEditing = (el: React.ReactNode) => (el as { type?: unknown } | null)?.type === PriorityEditor;

function StoredCell({ cell, kit, drag, places, onOpen }: { cell: PriorityCell; kit: Kit; drag: RowDrag; places: string[]; onOpen(): void }) {
  const text = cell.item.text;
  const who = cell.linked ? 'Both' : kit.nameOf(cell.item.owners[0]!);
  const t = tone(cell.color);
  const item = useRowDragItem(drag, { id: `${cell.item.id}@${cell.lane}`, places, from: cell.line - 1, enabled: true });
  return (
    <Btn ref={item.ref} className={`day-cell ${laneCls(cell.lane, cell.span)}`} data={{ c: cell.color, id: cell.item.id, key: keyOf(cell.item.id), lane: cell.lane, line: cell.line, lifting: item.lifting || null }}
      label={`Priority ${cell.line}: ${text}, ${who}`} title={text} onPress={() => { if (!item.didDrag()) { onOpen(); } }}
      style={[ps.cell, kit.phone && ps.cellPhone, { backgroundColor: t.bg, borderColor: t.line }, isWeb && ({ color: t.fg } as object), noSelect, item.style]} {...item.props as object}>
      <Txt style={[ps.cellText, { color: t.fg }, kit.phone && ps.cellTextPhone]} numberOfLines={kit.phone ? 1 : undefined}><Txt style={{ color: t.fg }}>{text}</Txt></Txt>
    </Btn>
  );
}

/** An empty cell: a tap makes a priority for that lane's list on that line. */
function BlankCell({ lane, index, line, onPress }: { lane: Lane; index: number; line: number; onPress(e: unknown): void }) {
  return <Btn className={`day-cell day-blank ${laneCls(index)}`} data={{ key: blankKey(lane.listId, line), lane: index, line }} label={`Add priority ${line} for ${lane.name}`}
    onPress={onPress as () => void} style={[ps.cell, ps.blank]} />;
}
const noSelect = Platform.select({ web: { userSelect: 'none', WebkitTouchCallout: 'none' } as object, default: {} });

/**
 * One movePriorities write to put `item` on `toLine`, from the lines in `seen` (at their revisions: a line changed since is refused as stale), laid
 * over the screen at once. A save the press itself started goes first. Resolves with whether it went through.
 */
async function movePriority(ctx: PanelContext, seen: readonly Priority[], item: Priority, listId: ListId, toLine: number): Promise<boolean> {
  await idle(ctx);
  const moves = arrangePriorities(seen, ctx.date, listId, item.id, toLine);
  if (!moves.length) { return false; }
  const result = await ctx.send({ action: 'movePriorities', date: ctx.date, listId, moves }, { optimistic: true });
  if (result.ok) { ctx.announce(`Priority moved to line ${toLine}.`); }
  return result.ok;
}

/** The cell being edited: its text becomes a field of the same size; the counter, Move up and down and Delete join it (a new one has the field and the counter). */
function PriorityEditor({ kit, s, lane, span, line, color, item: drawn, name }: { kit: Kit; s: DaySession; lane: number; span: 1 | 2; line: number; color: ColorKey; item: Priority | null; name?: string }) {
  const ctx = useCtx();
  const paint = usePaint();
  const root = useRef<any>(null);
  const { id, stored, owners, listId } = s.meta;
  // A new one is there too once its add went through, though its answer was lost: what was typed since is an edit of it.
  const item = (): Priority | null => ctx.session.priorities.find(p => p.id === id) ?? null;
  const lineNow = () => item()?.slots[listId] ?? s.meta.line;
  const slotsFor = () => item()?.slots ?? pickSlots(ctx.session.priorities, ctx.date, owners, null, lineNow());
  const verdict = () => {
    const text = s.draft.text.trim();
    const size = counter(text, textLimit('priority', 'day', owners.length > 1));
    const slots = slotsFor();
    const full = slots ? undefined : owners.find(o => !suggestSlots(ctx.session.priorities.filter(p => p.id !== id), ctx.date, [o]));
    const message = size.over ? `Keep it to ${size.max} characters.` : !slots ? `${kit.nameOf(full ?? owners[0]!)} already has ${CAPS.prioritySlots} priorities that day.` : '';
    return { size, slots, message, ok: text !== '' && message === '' };
  };
  const plan = (): Plan => {
    const text = s.draft.text.trim(), v = verdict(), now = item();
    if (stored && !now) { return { kind: 'gone' }; }
    if (text === '') { return { kind: 'empty' }; }
    if (!v.ok || !v.slots) { return { kind: 'invalid', message: v.message }; }
    if (!now) { return { kind: 'send', said: 'Saved.', focusKey: keyOf(id), mutation: { action: 'add', kind: 'priority', id, date: ctx.date, owners, slots: v.slots, text } }; }
    if (text === now.text || (stored && untouched(s, now))) { return { kind: 'none' }; }
    return { kind: 'send', said: 'Saved.', mutation: { action: 'edit', kind: 'priority', id, revision: s.stale ? now.revision : stored ? s.meta.revision : 1, date: now.date, owners, slots: v.slots, text } };
  };
  const host: Host<DayFields, DayMeta> = { ctx, edits, s, root: () => (isWeb ? root.current : null), paint, plan, button: stored ? keyOf(id) : s.key, rerender: kit.rerender };
  useLiveHost(host);
  s.release = () => void commit(host, 'leave');
  /** One line up or down in this list only: its own write, the text typed stays in the field. */
  async function move(direction: number) {
    const now = item();
    if (!now || s.saving || ctx.busy) { return; }
    const batch = arrangePriorities(ctx.session.priorities, ctx.date, listId, id, lineNow() + direction);
    if (!batch.length) { return; }
    s.error = '';
    const result = await ctx.send({ action: 'movePriorities', date: ctx.date, listId, moves: batch });
    if (result.ok) { s.meta.revision += 1; ctx.announce(`Priority moved to line ${lineNow()}.`); redraw(host); }
    else if (!result.skipped) { s.error = result.message; ctx.announce(result.message); paint(); }
  }
  const row = useRow({
    commit: how => void commit(host, how),
    cancel: () => cancel(host),
    unpress: refocus => unpress(host, refocus),
    alt: direction => void move(direction),
  }, root);
  const v = verdict();
  const message = s.error || v.message || (s.restored ? RESTORED : '') || (s.confirm && owners.length > 1 ? 'Deletes it for both of us.' : '');
  const t = tone(color);
  const blankEdit = !stored;
  const label = name ?? fieldName(`Edit priority ${line}`, drawn?.text ?? '');
  return (
    <Box ref={root} className={`day-cell day-editing${blankEdit ? ' day-blank-edit' : ''} ${laneCls(lane, span)}`}
      data={{ editing: true, c: color, id: stored ? id : null, key: s.key.startsWith('priority:new') ? s.key : keyOf(id), lane, line, error: message !== '' || null, saving: s.saving || null, confirm: s.confirm || null }}
      style={[ps.cell, ps.editing, { backgroundColor: t.bg }, kit.phone && ps.cellPhone]} {...row.props as object}>
      <InField name={label} value={s.draft.text} className="day-cell-input" row={row} saving={s.saving} focus={s.focus} onFocused={() => { s.focus = false; }}
        onInput={text => { s.draft.text = text; s.error = ''; s.restored = false; paint(); }} style={[ps.input, { color: t.fg }, kit.phone && ps.inputPhone]} />
      <InCount text={`${v.size.used} / ${v.size.max}`} over={v.size.over} style={{ color: v.size.over ? badColor() : t.fg, opacity: v.size.over ? 1 : 0.8 }} />
      {stored ? (
        <Box className="ip-moves" style={[ps.moves, kit.phone && ps.movesPhone]}>
          <Btn className="day-move" data={{ ip: 'up' }} label="Move up" disabled={lineNow() <= 1} onPress={() => void move(-1)} style={[ps.move, kit.phone && ps.movePhone, lineNow() <= 1 && ps.moveOff]}><Txt style={[ps.moveText, { color: t.fg }]}>↑</Txt></Btn>
          <Btn className="day-move" data={{ ip: 'down' }} label="Move down" disabled={lineNow() >= CAPS.prioritySlots} onPress={() => void move(1)} style={[ps.move, kit.phone && ps.movePhone, lineNow() >= CAPS.prioritySlots && ps.moveOff]}><Txt style={[ps.moveText, { color: t.fg }]}>↓</Txt></Btn>
        </Box>
      ) : null}
      {stored ? <InDelete what="priority" text={item()?.text ?? ''} confirm={s.confirm}
        onPress={() => press(host, () => (item() ? { action: 'delete', id, revision: s.stale ? item()!.revision : s.meta.revision, confirm: true } : null), blankKey(listId, lineNow()))} /> : null}
      <InError message={message} style={ps.error} />
    </Box>
  );
}

const ps = themed(() => StyleSheet.create({
  secWide: { flexGrow: 2, flexShrink: 1, flexBasis: 'auto', minWidth: 0, flexDirection: 'column' },
  secPhone: { flexGrow: 0, flexShrink: 1, flexBasis: 'auto', minWidth: 0, flexDirection: 'column', // On iOS a section that may shrink lets its last row run into the To-do heading under it.
    ...Platform.select({ web: { minHeight: 'min-content' } as object, default: { flexShrink: 0 } }) },
  prows: { position: 'relative', margin: 0, padding: 0 },
  prowsWide: { flexGrow: 1, flexDirection: 'column' },
  prowsPhone: { flexGrow: 0, flexShrink: 1, minHeight: 0, flexDirection: 'column' },
  prow: { flexDirection: 'row', alignItems: 'stretch', borderBottomWidth: 1, borderBottomColor: T.line },
  prowWide: { flexGrow: 1, flexShrink: 1, flexBasis: 30, minHeight: 30, maxHeight: 54 },
  prowPhone: { flexGrow: 1, flexShrink: 1, flexBasis: 30, minHeight: 28, maxHeight: 40 },
  num: { width: GUT, flexShrink: 0, alignSelf: 'center', fontSize: 12, color: T.dim },
  pcells: { position: 'relative', flexGrow: 1, flexShrink: 1, minWidth: 0, flexDirection: 'row', columnGap: 4, paddingVertical: 2 },
  slot: { flexDirection: 'row' },
  wide: { position: 'absolute', top: 2, bottom: 2, left: 0, right: 0, zIndex: 2, flexDirection: 'row' },
  cell: {
    flexGrow: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0, minHeight: 28, paddingVertical: ringPad(3), paddingHorizontal: ringPad(8), borderRadius: 6, borderWidth: RING,
    borderColor: 'transparent', ...Platform.select({ web: { textAlign: 'left' } as object, default: {} }),
  },
  cellPhone: { minHeight: 0, paddingVertical: 0, paddingHorizontal: ringPad(6) },
  blank: { backgroundColor: 'transparent', borderColor: 'transparent', ...Platform.select({ web: { cursor: 'cell' } as object, default: {} }) },
  cellText: { fontSize: 13, lineHeight: 17, minWidth: 0, flexShrink: 1, ...Platform.select({ web: { overflowWrap: 'anywhere' } as object, default: {} }) },
  cellTextPhone: { fontSize: 12, lineHeight: 15 },
  editing: {
    position: 'relative', flexWrap: 'nowrap', borderColor: T.accent, gap: 6, ...Platform.select({ web: { boxShadow: `0 0 0 calc(2px - ${RING_CSS}) ${T.accent}`, cursor: 'text' } as object, default: {} }),
  },
  input: { fontSize: 13, lineHeight: 17, paddingVertical: 1 },
  // The field gives way to the count, the arrows and the bin, which are larger text now.
  inputPhone: { fontSize: 16, lineHeight: 20, minWidth: 0, width: 0, flexGrow: 1, flexShrink: 1, flexBasis: 0 },
  moves: { flexShrink: 0, flexDirection: 'row', gap: 2 },
  move: { minWidth: 24, height: 24, paddingHorizontal: ringPad(4), borderWidth: RING, borderColor: T.line, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  moveOff: { opacity: 0.35 },
  movesPhone: { gap: 4 },
  movePhone: { position: 'relative', minWidth: 32, height: 'auto', minHeight: 24 },
  moveText: { fontSize: 13, lineHeight: 14 },
  // A message under a cell hangs below it instead of making the line taller.
  error: { position: 'absolute', top: '100%', left: (isWeb ? 'calc(0px - var(--ring, 1px))' : -1) as number, right: (isWeb ? 'calc(0px - var(--ring, 1px))' : -1) as number, zIndex: 6, marginTop: 3, paddingVertical: ringPad(3), paddingHorizontal: ringPad(8), backgroundColor: T.surface, borderWidth: RING, borderColor: T.line, borderRadius: 6, fontSize: 11, lineHeight: 14 },
  ghost: { position: 'absolute', opacity: 0.55, borderWidth: RING, borderRadius: 6, pointerEvents: 'none' },
}));
