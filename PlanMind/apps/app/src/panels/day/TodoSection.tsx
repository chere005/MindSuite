import { RING, ringPad } from '../../ring';
import { randomUUID } from 'expo-crypto';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, type ViewStyle } from 'react-native';
import { Text, TextInput, useTextScale } from '../../Typography';
import {
  CAPS, calmindTodos, counter, dayLabel, fullOwnerOnEdit, newOwners, rowDone, textLimit, timeLabel, todoBefore, todoBucket, todoCounter, todoSlots, todoStep,
  type BlankAim, type CalmindReminder, type ColorKey, type Task, type TodoRow,
} from '@planmind/core';
import { tone, onLine } from '../../colors';
import { InCount, InDelete, InError, InField, RESTORED, badColor, cancel, commit, fieldName, press, redraw, unpress, useLiveHost, usePaint, useRow, type Host, type Plan } from '../../inplace/Inline';
import { createCarry } from '../../inplace/carry';
import { unsentRest, untouched, type Session } from '../../inplace/session';
import { useCtx, type PanelContext } from '../../store';
import { T, themed } from '../../theme';
import { Icon } from '../../icons';
import { Box, Btn, Dom, FONT, Txt, focusFree, isWeb } from '../../ui';
import { cls, data } from '../../web';
import { shellStyles } from '../../shell/Shell';
import { BlankLine, BothButton, newName, ownerColor, useBlanks } from '../BlankSlots';
import { moveTask, placeSaid, stillSaving, titleOf, useRowDrag, useRowDragItem, type RowDrag } from '../RowDrag';
import { dayAdd as todoAdd, edits, NONE, type DayFields, type DayMeta } from './edits';
import { Count, ellipsis, ks, type Kit } from './kit';
import { todoAway, type TodoAway } from './todoDrop';
import { todoHeading, todoWords, useTodoMark } from '../todoMark';
import { CheckMark } from '../../components/CheckMark';

/**
 * The Day's To-do (the DOM app's day/TodoSection.ts): 13 ruled slots, like the paper planner. Open to-dos fill them top-down (a colored
 * circle per owner); the empty ones are blank lines with a faint circle, and the first of them is the add field; the done to-dos (crossed
 * out, dim) are stacked in the last lines, so the blank lines are the ones between the open rows and the finished pile. Open rows that do
 * not fit the 13 slots are behind "+N more". A click on a blank line starts a to-do there for whoever its third is for (BlankSlots); a row
 * is edited where it stands (its words, its day, the two-press Delete, Alt+Up and Alt+Down) and dragged by its words to another place (#135),
 * or out of the list onto the schedule, which time-blocks it (an open to-do, carried-over ones too; day/todoDrop.ts).
 * The reminders on CalMind's calendar for the day are rows too (after the planner's own, outside its cap): ticked or deleted here, in the
 * planner only; their words and day are CalMind's to change.
 */
type DaySession = Session<DayFields, DayMeta>;

// ---- the add field: the first empty slot ----------------------------------------------------------------------

const fullMessage = (kit: Kit, id: string) => `${kit.nameOf(id)} already has ${CAPS.dayTodosPerList} things to do that day.`;

/** Who the add field is for after an Enter that added a to-do over a blank line aimed at one person (or both): the same people, until the person stops writing (inplace/carry.ts). */
const carry = createCarry();
const carryAt = (ctx: PanelContext) => [`day:${ctx.date}`, JSON.stringify(ctx.selection)] as const;

/** Who a new to-do is for (the people carried from the last Enter, else the top picker) and whether that leaves room for it. Carried-over to-dos count on today. */
function addState(ctx: PanelContext) {
  const owners = carry.owners(...carryAt(ctx), newOwners(ctx.selection, ctx.lists, ctx.settings).owners);
  const carried = carry.active;
  const counts = owners.map(o => todoCounter(ctx.session.tasks, ctx.date, o, undefined, ctx.today));
  const full = counts.findIndex(c => c.over);
  return { owners, carried, used: Math.max(0, ...counts.map(c => c.used)), full: full >= 0 ? owners[full]! : '' };
}

/** The open rows, or the open rows that did not fit the 13 slots, behind "+N more". Done rows are never hidden. */
type Shown = 'open' | 'more';
let shown: Shown = 'open', shownDate = '';
function listing(view: Kit['view'], ctx: PanelContext) {
  if (shownDate !== ctx.date) { shown = 'open'; shownDate = ctx.date; }
  const { filled, more, done, empty } = todoSlots(view.todosOpen, view.todosDone);
  const cal = calmindTodos(ctx.state.calmindReminders, ctx.date, view.lanes);
  const fit = cal.open.slice(0, Math.max(0, CAPS.dayTodosPerList - filled.length));
  const over = cal.open.slice(fit.length);
  const hidden = more.length + over.length;
  if (shown === 'more' && !hidden) { shown = 'open'; }
  const first = shown === 'more';
  return {
    mode: shown, rows: first ? more : filled, done: first ? [] : done, calRows: first ? over : fit, calDone: first ? [] : cal.done,
    free: first ? 0 : Math.max(0, empty - fit.length - cal.done.length), more: hidden,
  };
}

const LIST_NAME: Record<Shown, string> = { open: 'To do', more: 'More to do' };
const keyOf = (id: string) => `todo:${id}`;
const newKey = (line: number) => `todo:new:${line}`;
/** Shown beside Confirm delete for an item that belongs to both lists. */
const BOTH_NOTE = 'Deletes it for both of us.';
const fromChip = (item: Task) => `from ${dayLabel(item.date, { weekday: 'short' })} ${dayLabel(item.date, { month: 'short', day: 'numeric' })}`;
const wentChip = (day: string) => `→ ${dayLabel(day, { weekday: 'short' })} ${dayLabel(day, { day: 'numeric' })}`;
/** A row that can be dragged to another place (#135): an open to-do of this day's own list. */
const movable = (row: TodoRow) => !rowDone(row) && !row.carried && !row.wentTo;

/** The keys of the to-dos on the page, for putting away an edit whose row is not there any more. */
export const keys = (view: Kit['view']) => [...view.todosOpen, ...view.todosDone].map(r => keyOf(r.item.id));

export function TodoSection({ kit }: { kit: Kit }) {
  const rowSize = useRowSize();
  const ctx = useCtx();
  const { view, phone } = kit;
  const { mode, rows, done, calRows, calDone, free, more } = listing(view, ctx);
  const open = edits.current;
  const add = addState(ctx);
  const canAdd = mode === 'open' && !add.full;
  const title = useRef<TextInput | null>(null);
  const paint = usePaint();

  // The slots between the open rows and the done rows are blank lines, the first of them the add field. When the rows already fill the 13 slots
  // while neither list is full, the add field is one more line under the open rows. A new to-do being written takes the blank line it was started on.
  const creating = mode === 'open' && open?.meta.kind === 'todo' && !open.meta.stored ? open : null;
  const count = Math.max(free, canAdd ? 1 : 0, creating ? 1 : 0);
  const taken = rows.length + calRows.length;
  const at = creating ? Math.min(Math.max(creating.meta.line - taken - 1, 0), count - 1) : -1;

  const typed = () => todoAdd.title.trim() !== '';
  const focusAdd = () => title.current?.focus();
  /** A new to-do over a blank slot: its id is made once, so a retried add is the same add. */
  function openNew(aim: BlankAim, line: number, viaAdd: boolean) {
    title.current?.blur();
    carry.drop();
    edits.open(newKey(line), { ...NONE, date: ctx.date }, { kind: 'todo', id: randomUUID(), stored: false, owners: aim.owners, listId: '', line, viaButton: false, viaAdd, revision: 0 });
    kit.rerender();
  }
  function openRow(task: Task) {
    // The revision is the one this edit opened on, so a change by the other person is a stale refusal, not a silent overwrite.
    edits.open(keyOf(task.id), { ...NONE, text: task.title, date: task.date }, { kind: 'todo', id: task.id, stored: true, owners: task.owners, listId: '', line: 0, viaButton: false, revision: task.revision });
    kit.rerender();
  }
  const blanks = useBlanks(ctx, { typed, focusAdd, open: openNew });

  // Drag a to-do by its words to another place among this day's own open to-dos: one moveTodo, with the neighbour from the whole list of the day.
  // The to-do is read at the lift, so a change made elsewhere meanwhile is refused (stale).
  const movers = rows.filter(r => movable(r) || open?.key === keyOf(r.item.id) && movable(r)).map(r => r.item.id);
  const held = useRef<{ tasks: readonly Task[]; order: string[] }>({ tasks: [], order: [] });
  const drag = useRowDrag({
    ready: () => { held.current = { tasks: ctx.session.tasks, order: movers }; return !ctx.busy; },
    refuse: () => stillSaving(ctx),
    drop: (id, from, to) => {
      const { tasks, order } = held.current, task = tasks.find(t => t.id === id);
      if (!task || order[from] !== id) { return; }
      void moveTask(ctx, task, task.revision, () => todoBefore(order, todoBucket(ctx.session.tasks, 'day', ctx.date), id, to), placeSaid(order, from, to, titleOf(ctx)));
    },
  });

  // After an add from the field the keyboard stays in it (the next empty slot is the field).
  useLayoutEffect(() => {
    if (!todoAdd.refocus) { return; }
    todoAdd.refocus = false;
    if (!focusFree((title.current as unknown as HTMLElement | null)?.parentElement)) { return; }
    title.current?.focus();
    // It kept the focus through the add, so focusing it scrolls nothing: a list scrolled away to the pile brings it back into view.
    if (isWeb) { (title.current as unknown as HTMLElement | null)?.scrollIntoView?.({ block: 'nearest' }); }
  });

  const size = counter(todoAdd.title.trim(), textLimit('todo', 'day', add.owners.length > 1));
  const addOk = todoAdd.title.trim() !== '' && !size.over && !add.full;
  const message = add.full ? fullMessage(kit, add.full) : size.over ? `Keep it to ${size.max} characters.` : todoAdd.error;

  async function submit() {
    const s = addState(ctx), text = todoAdd.title.trim();
    if (!addOk || ctx.busy) { return; }
    const result = await ctx.send({ action: 'add', kind: 'todo', id: todoAdd.id, scope: 'day', date: ctx.date, owners: s.owners, title: text });
    if (result.ok) {
      // Clear only what was sent; text typed while the write ran stays.
      todoAdd.title = unsentRest(todoAdd.title, text);
      todoAdd.id = randomUUID();
      todoAdd.refocus = true;
      todoAdd.error = '';
      kit.rerender();
    } else if (!result.skipped) {
      // An earlier add of this box went through without its answer: what the box holds now is another to-do.
      if (result.code === 'id_in_use') { todoAdd.id = randomUUID(); }
      todoAdd.error = result.message; paint();
    }
  }
  // The people carried end when the person stops writing: Escape, or the focus leaving the line. A press on Add is not leaving.
  const pressing = useRef(false);
  const addLine = (line: number) => (
    <BlankLine key="add" blanks={blanks} slot={line} add className="day-free day-free-add" data={{ row: 'add', c: add.carried ? ownerColor(ctx, add.owners) : null }} style={[ts.line, phone ? [ts.linePhone, rowSize] : ts.lineWide]}>
      <Ghost color={add.carried ? ownerColor(ctx, add.owners) : null} />
      <Box className="day-add" style={ts.add} {...(isWeb ? { onPointerDown: () => { pressing.current = true; }, onPointerUp: () => { setTimeout(() => { pressing.current = false; }, 0); }, onPointerCancel: () => { pressing.current = false; } } as object : {})}>
        <TextInput ref={title} value={todoAdd.title} aria-label={add.carried ? newName(ctx, add.owners) : 'New task'}
          placeholder={phone ? 'Add…' : `Add something for ${ctx.date === ctx.today ? 'today' : 'this day'}…`} placeholderTextColor={T.dim}
          enterKeyHint="done" blurOnSubmit={false} autoComplete="off"
          onChangeText={text => { todoAdd.title = text; todoAdd.error = ''; paint(); }}
          onKeyPress={(e: any) => {
            const key = e.key ?? e.nativeEvent?.key;
            if (key === 'Escape' && carry.active) { carry.drop(); paint(); }
            if (isWeb && key === 'Enter' && !e.nativeEvent?.isComposing) { e.preventDefault(); void submit(); }
          }}
          onSubmitEditing={() => { if (!isWeb) { void submit(); } }}
          onBlur={(e: any) => {
            const to = e?.nativeEvent?.relatedTarget as Node | null;
            if (todoAdd.refocus || pressing.current || (to && (title.current as unknown as HTMLElement)?.parentElement?.contains(to)) || !carry.active) { return; }
            carry.drop(); paint();
          }}
          {...(isWeb ? { dataSet: data({ key: 'todo:add' }) } as object : {})}
          step={phone ? 'keep' : undefined} style={[cls('day-add-title'), ts.addTitle, phone && ts.addTitlePhone] as any} />
        <Count kind="chars" text={todoAdd.title.trim() ? `${size.used} / ${size.max}` : ''} over={size.over} />
        <Btn className="primary day-add-go" label="Add" disabled={!addOk || ctx.busy} onPress={() => void submit()}
          style={[ts.go, phone && ts.goPhone, !addOk && ctx.busy && null, todoAdd.title.trim() === '' && ts.gone, (!addOk || ctx.busy) && ts.goOff]}>
          <Txt style={ts.goText}>Add</Txt>
        </Btn>
      </Box>
      <BothButton blanks={blanks} slot={line} />
    </BlankLine>
  );
  const slots = Array.from({ length: count }, (_, i) => {
    const line = taken + 1 + i;
    if (i === at) { return <NewRow key={`new:${creating!.key}`} kit={kit} s={creating!} line={line} nearEnd={taken + i >= taken + count + calDone.length + done.length - 2} />; }
    if (canAdd && i === 0) { return addLine(line); }
    return <BlankLine key={`free:${line}`} blanks={blanks} slot={line} add={false} hidden className="day-free" data={{ row: 'free' }} style={[ts.line, phone ? [ts.linePhone, rowSize] : ts.lineWide]}><Ghost color={null} /></BlankLine>;
  });
  const total = taken + count + calDone.length + done.length;
  const calEl = (r: CalmindReminder, index: number) => <CalRow key={`cal:${r.id}`} kit={kit} row={r} nearEnd={index >= total - 2} />;
  const rowEl = (r: TodoRow, index: number) => (open?.key === keyOf(r.item.id)
    ? <EditRow key={r.item.id} kit={kit} row={r} s={open} drag={drag} places={movers} nearEnd={index >= total - 2} />
    : <PlainRow key={r.item.id} kit={kit} row={r} drag={drag} places={movers} onOpen={openRow} />);
  const scrolls = !isWeb && rowSize !== null;
  const list = (
    <Box role="list" aria-label={LIST_NAME[mode]} className="day-tasks" ref={drag.frame} style={[ts.tasks, phone ? ts.tasksPhone : ts.tasksWide, scrolls && ts.tasksScrolled]}>
      {rows.map((r, i) => rowEl(r, i))}{calRows.map((r, i) => calEl(r, rows.length + i))}{slots}
      {calDone.map((r, i) => calEl(r, taken + count + i))}{done.map((r, i) => rowEl(r, taken + count + calDone.length + i))}{drag.line}
    </Box>
  );
  return (
    <Box role="region" aria-label="To-do" className="day-sec day-todo" style={phone ? ts.secPhone : ts.secWide}>
      <Box className="day-todohead" style={ts.head}>
        <Txt heading={2} className="day-label" step={phone ? 'keep' : undefined} style={[ks.label, phone && ks.labelPhone, todoHeading(phone)]}>To-do</Txt>
        <Count kind="todos" text={`${add.used} of ${CAPS.dayTodosPerList}`} over={!!add.full} />
      </Box>
      <Txt className="day-msg" aria-live="polite" style={[ts.msg, { color: badColor() }, phone && ts.msgPhone, !message && ks.gone]}>{message}</Txt>
      {/* Taller rows do not all fit a phone's screen: there the list scrolls, as a browser's does at any size. */}
      {scrolls ? <ScrollView style={ts.scroll} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>{list}</ScrollView> : list}
      {mode !== 'open' || more > 0 ? (
        <Box className="day-more-row" style={[ts.moreRow, phone && ts.moreRowPhone]}>
          <Btn className="day-more" data={{ list: mode !== 'open' ? 'open' : 'more' }} style={[ts.more, phone && ts.morePhone]}
            onPress={() => { carry.drop(); shown = mode !== 'open' ? 'open' : 'more'; kit.rerender(); }}>
            <Txt style={ts.moreText}>{mode !== 'open' ? 'Back to to-do' : `+${more} more`}</Txt>
          </Btn>
        </Box>
      ) : null}
    </Box>
  );
}

/**
 * A phone's ruled line at a large text setting: as tall as a to-do's words (21 a line, 3 above and below, and the rule), so none are cut. At the usual
 * setting it is under the line's own 30 and nothing changes. A browser's text scale is always 1.
 */
function useRowSize(): ViewStyle | null {
  const phone = useCtx().phone, scale = useTextScale();
  const height = Math.ceil(todoWords(true).lineHeight! * scale) + 7;
  return phone && height > 30 ? { minHeight: height, maxHeight: Math.max(40, height), flexBasis: Math.max(34, height) } : null;
}

/** The faint circle of a ruled line, like the paper planner's (in the carried owners' color on the add line). */
function Ghost({ color }: { color: ColorKey | null }) {
  const mark = useDayMark();
  return <Box className="day-ghost" aria-hidden style={[ts.ghost, mark.circle, color ? { borderColor: tone(color).line, opacity: 1 } : null]} />;
}

/** The Day's circle. */
function useDayMark() {
  return useTodoMark(useCtx().phone, 28);
}

/**
 * The circle of a row: complete or reopen. A tick says which page it was made on (the day shown): a carried row ticked on today is done on
 * today. The circle of a row that points at the day its to-do was done on (`wentTo`) is unchecked and does nothing here (aria-disabled keeps
 * it in the reading order, and its name says so). It reads the record as the screen holds it now, so the tick shows at once.
 */
function Circle({ row }: { row: TodoRow }) {
  const ctx = useCtx();
  const { item, color, wentTo } = row;
  const live = ctx.session.tasks.find(t => t.id === item.id) ?? item;
  const checked = !wentTo && live.done;
  const label = wentTo ? `Done on ${dayLabel(wentTo, { weekday: 'short', month: 'short', day: 'numeric' })}: ${item.title}` : `${rowDone(row) ? 'Reopen' : 'Complete'} ${item.title}`;
  const toggle = () => {
    if (wentTo) { return; }
    const task = ctx.session.tasks.find(x => x.id === item.id);
    if (!task) { return; }
    void ctx.send({ action: 'complete', id: task.id, revision: task.revision, done: !task.done, ...(task.done ? {} : { doneOn: ctx.date }) }, { optimistic: true });
  };
  return <Check color={color} checked={checked} label={label} inert={!!wentTo} onToggle={toggle} />;
}

function Check({ color, checked, label, inert, onToggle }: { color: ColorKey; checked: boolean; label: string; inert: boolean; onToggle(): void }) {
  const t = tone(color);
  const shape = useDayMark();
  // Every draw puts the box back to what the record says (a box ticked that the data does not agree with is untouched by React's own diff).
  const box = useRef<HTMLInputElement | null>(null);
  useLayoutEffect(() => { if (box.current && box.current.checked !== checked) { box.current.checked = checked; } });
  if (!isWeb) {
    return <Pressable role="checkbox" aria-checked={checked} aria-label={label} aria-disabled={inert} onPress={onToggle}
      style={[ts.circle, shape.circle, { borderColor: t.line }, checked && { backgroundColor: t.line }]} hitSlop={shape.hitSlop}>
      {checked ? <CheckMark size={shape.tick} color={onLine()} /> : null}
    </Pressable>;
  }
  // aria-disabled is set by hand: react-native-web would turn it into a disabled input, which takes no click and leaves the reading order.
  const mark = (el: HTMLInputElement | null) => { if (el) { if (inert) { el.setAttribute('aria-disabled', 'true'); } else { el.removeAttribute('aria-disabled'); } } box.current = el; };
  return <Dom tag="input" type="checkbox" ref={mark} data-c={color} aria-label={label} checked={checked}
    onChange={onToggle} onClick={(e: { preventDefault(): void }) => { if (inert) { e.preventDefault(); } }}
    style={[cls('day-circle'), shape.circle, shape.web, { borderColor: t.line, backgroundColor: checked ? t.line : 'transparent', '--circle-fg': onLine(), cursor: inert ? 'default' : 'pointer' }]} />;
}

/** The li of a to-do (plain or being edited). */
function rowCls(row: TodoRow, editing: boolean) { return `day-task${rowDone(row) ? ' day-done' : ''}${editing ? ' day-editing' : ''}`; }

function PlainRow({ kit, row, drag, places, onOpen }: { kit: Kit; row: TodoRow; drag: RowDrag; places: string[]; onOpen(task: Task): void }) {
  const rowSize = useRowSize();
  const ctx = useCtx();
  const { item, color, linked, wentTo } = row, done = rowDone(row);
  const canMove = movable(row);
  // Dragged onto the schedule: the to-do as the screen holds it now, while it is open.
  const away = useRef<TodoAway | null>(null);
  away.current ??= todoAway(() => { const t = ctx.session.tasks.find(x => x.id === item.id); return t && !t.done ? { title: t.title, owners: t.owners } : null; });
  const di = useRowDragItem(drag, {
    id: item.id, places, from: places.indexOf(item.id), enabled: canMove, away: away.current,
    grab: at => !isWeb || !!(document.elementFromPoint(at.x, at.y) as HTMLElement | null)?.closest('.day-task-title, .day-from'),
  });
  const place = drag.place(item.id);
  const openIt = () => { if (di.didDrag()) { return; } const task = ctx.session.tasks.find(t => t.id === item.id); if (task) { onOpen(task); } };
  return (
    <Box role="listitem" ref={(el: any) => { di.ref.current = el; place.ref(el); }} onLayout={place.onLayout} className={rowCls(row, false)}
      data={{ id: item.id, row: 'todo', went: wentTo ? true : null, drag: canMove || null, lifting: di.lifting || null }}
      style={[ts.line, kit.phone ? [ts.linePhone, rowSize] : ts.lineWide, ts.task, di.style]} {...di.props as object}>
      <Circle row={row} />
      <Btn className="day-task-title" data={{ key: keyOf(item.id) }} label={`Edit ${item.title}`} onPress={openIt} style={[ts.titleBtn, noSelect, done && ts.titleDone]}>
        <Txt numberOfLines={1} step={kit.phone ? 'keep' : undefined} style={[ts.title, todoWords(kit.phone), done && ts.titleDone]}>{item.title}</Txt>
      </Btn>
      {row.carried ? <Text onPress={openIt} numberOfLines={1} style={[cls('day-from'), ts.from, noSelect] as any}>{fromChip(item)}</Text>
        : wentTo ? <Text onPress={openIt} numberOfLines={1} style={[cls('day-from', 'day-went'), ts.from, noSelect] as any}>{wentChip(wentTo)}</Text> : null}
      <Txt className="day-who sr-only" data={{ c: color }} style={shellStyles.srOnly}>{linked ? 'Both' : kit.nameOf(item.owners[0]!)}</Txt>
    </Box>
  );
}
const noSelect = Platform.select({ web: { userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } as object, default: {} });

/** The CalMind row whose Delete is showing. */
let picked: { id: string; date: string; confirm: boolean } | null = null;

/** A reminder of CalMind's calendar: its circle ticks it and a press on its words offers Delete, both in the planner only. */
function CalRow({ kit, row, nearEnd }: { kit: Kit; row: CalmindReminder; nearEnd: boolean }) {
  const rowSize = useRowSize();
  const ctx = useCtx();
  const color = ownerColor(ctx, [row.owner]);
  const armed = picked?.id === row.id && picked.date === ctx.date ? picked : null;
  const pick = (next: typeof picked) => { picked = next; kit.rerender(); };
  const pressing = useRef(false);
  const chip = row.from ? `from ${dayLabel(row.from, { weekday: 'short' })} ${dayLabel(row.from, { month: 'short', day: 'numeric' })}` : row.time === undefined ? '' : timeLabel(row.time);
  const web = !isWeb ? {} : {
    onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Escape' && armed) { e.stopPropagation(); pick(null); } },
    onPointerDown: () => { pressing.current = true; },
    onPointerUp: () => { setTimeout(() => { pressing.current = false; }, 0); },
    onBlur: (e: { relatedTarget: Node | null; currentTarget: Node }) => { if (armed && !pressing.current && !(e.relatedTarget && e.currentTarget.contains(e.relatedTarget))) { pick(null); } },
  };
  return (
    <Box role="listitem" className={`day-task day-calrem${row.done ? ' day-done' : ''}`} data={{ id: row.id, row: 'calmind' }}
      style={[ts.line, kit.phone ? [ts.linePhone, rowSize] : ts.lineWide, ts.task, armed && ts.editing, armed?.confirm && kit.phone && ts.noted]} {...web as object}>
      <Check color={color} checked={row.done} label={`${row.done ? 'Reopen' : 'Complete'} ${row.text}`} inert={false}
        onToggle={() => void ctx.state.markCalmind(row.id, row.done ? 'open' : 'done', ctx.date)} />
      <Btn className="day-task-title" label={`${row.text}, from CalMind`} onPress={() => pick(armed ? null : { id: row.id, date: ctx.date, confirm: false })} style={[ts.titleBtn, noSelect]}>
        <Txt numberOfLines={1} step={kit.phone ? 'keep' : undefined} style={[ts.title, todoWords(kit.phone), row.done && ts.titleDone]}>{row.text}</Txt>
      </Btn>
      {chip ? <Txt numberOfLines={1} className="day-from" style={[ts.from, noSelect]}>{chip}</Txt> : null}
      <Box aria-hidden style={ts.source}><Icon name="calmind" color={T.dim} /></Box>
      <Txt className="day-who sr-only" data={{ c: color }} style={shellStyles.srOnly}>{kit.nameOf(row.owner)}</Txt>
      {armed ? <InDelete what="task" text={row.text} confirm={armed.confirm}
        onPress={() => { if (!armed.confirm) { pick({ ...armed, confirm: true }); return; } picked = null; void ctx.state.markCalmind(row.id, 'hidden', ctx.date); }} /> : null}
      {armed?.confirm ? <InError message="Deletes it from PlanMind only." style={kit.phone ? ts.errorPad : [ts.errorWide, nearEnd && ts.errorAbove]} /> : null}
    </Box>
  );
}

/** This day's own open to-dos in their order (no carried or done row): what Alt+Up and Alt+Down step through. */
const ownOpen = (kit: Kit) => kit.view.todosOpen.filter(movable).map(r => r.item.id);

/** The row being edited: the title becomes a field of the same size, and the counter, the day and Delete join it. */
function EditRow({ kit, row, s, drag, nearEnd }: { kit: Kit; row: TodoRow; s: DaySession; drag: RowDrag; places: string[]; nearEnd: boolean }) {
  const rowSize = useRowSize();
  const ctx = useCtx();
  const paint = usePaint();
  const root = useRef<any>(null);
  const task = () => ctx.session.tasks.find(t => t.id === s.meta.id);
  const verdict = () => {
    const t = task() ?? row.item, text = s.draft.text.trim();
    const size = counter(text, textLimit('todo', 'day', t.owners.length > 1));
    const full = fullOwnerOnEdit(ctx.session.tasks, t, s.draft.date, t.owners, ctx.today);
    const message = full ? fullMessage(kit, full) : size.over ? `Keep it to ${size.max} characters.` : !/^20\d\d-\d\d-\d\d$/.test(s.draft.date) ? 'Choose a valid day.' : '';
    return { size, message, ok: text !== '' && message === '' };
  };
  const plan = (): Plan => {
    const t = task();
    if (!t) { return { kind: 'gone' }; }
    const text = s.draft.text.trim(), v = verdict();
    if (text === '') { return { kind: 'empty' }; }
    if (!v.ok) { return { kind: 'invalid', message: v.message }; }
    if ((text === t.title && s.draft.date === t.date) || untouched(s, t)) { return { kind: 'none' }; }
    // A to-do given another day leaves this list: say where it went, since the item the keyboard was on is gone.
    const said = s.draft.date === t.date ? 'Saved.' : `Saved. Moved to ${dayLabel(s.draft.date, { weekday: 'short', month: 'short', day: 'numeric' })}.`;
    return { kind: 'send', said, mutation: { action: 'edit', kind: 'todo', id: t.id, revision: s.stale ? t.revision : s.meta.revision, date: s.draft.date, owners: t.owners, title: text } };
  };
  const host: Host<DayFields, DayMeta> = { ctx, edits, s, root: () => (isWeb ? root.current : null), paint, plan, button: keyOf(s.meta.id), rerender: kit.rerender };
  useLiveHost(host);
  s.release = () => void commit(host, 'leave');
  /**
   * Alt+Up and Alt+Down: one place up or down among this day's own open to-dos, the text typed staying in the field. Presses that come while a
   * step is on its way wait in line, each a step from where the last landed, and a step that fails drops the ones behind it.
   */
  const q = useRef<{ steps: Promise<void>; waiting: number; broken: boolean }>({ steps: Promise.resolve(), waiting: 0, broken: false });
  const step = (direction: -1 | 1) => {
    const line = q.current;
    line.waiting++;
    line.steps = line.steps.then(async () => { if (!line.broken) { line.broken = !(await once(direction)); } }).catch(() => { line.broken = true; }).finally(() => { if (--line.waiting === 0) { line.broken = false; } });
  };
  async function once(direction: -1 | 1): Promise<boolean> {
    const t = task();
    if (!t || s.saving || t.done || t.date !== ctx.date) { return true; }
    const order = ownOpen({ ...kit, view: kit.view }), at = order.indexOf(t.id);
    if (at < 0 || at + direction < 0 || at + direction >= order.length) { return true; }
    const revision = s.stale ? t.revision : s.meta.revision;
    if (await moveTask(ctx, t, revision, () => todoStep(order, todoBucket(ctx.session.tasks, 'day', ctx.date), t.id, direction), placeSaid(order, at, at + direction, titleOf(ctx)))) {
      s.meta.revision = revision + 1; redraw(host); return true;
    }
    return false;
  }
  const r = useRow({ commit: how => void commit(host, how), cancel: () => cancel(host), unpress: refocus => unpress(host, refocus), alt: d => step(d) }, root);
  const t = task() ?? row.item;
  const v = verdict();
  const message = s.error || v.message || (s.restored ? RESTORED : '') || (s.confirm && t.owners.length > 1 ? BOTH_NOTE : '');
  useShowMessage(root, message);
  const place = drag.place(row.item.id);
  const canMove = movable(row);
  return (
    <Box role="listitem" ref={(el: any) => { root.current = el; place.ref(el); }} onLayout={place.onLayout} className={rowCls(row, true)}
      data={{ id: row.item.id, row: 'todo', went: row.wentTo ? true : null, drop: canMove || null, editing: true, key: keyOf(row.item.id), error: message !== '' || null, saving: s.saving || null, confirm: s.confirm || null }}
      style={[ts.line, kit.phone ? [ts.linePhone, rowSize] : ts.lineWide, ts.task, ts.editing, kit.phone && ts.editingPhone, message !== '' && ts.editingError]} {...r.props as object}>
      <Circle row={row} />
      <InField name={fieldName('Edit task', row.item.title)} value={s.draft.text} className="day-task-title" row={r} saving={s.saving} focus={s.focus} onFocused={() => { s.focus = false; }}
        keyShortcuts={canMove ? 'Alt+ArrowUp Alt+ArrowDown' : undefined} onInput={text => { s.draft.text = text; s.error = ''; s.restored = false; paint(); }} step={kit.phone ? 'keep' : undefined} style={[ts.fieldTitle, kit.phone && ts.fieldPhone]} />
      <InCount text={`${v.size.used} / ${v.size.max}`} over={v.size.over} />
      <Dom tag="input" type="date" className="ip-date" data-ip="date" aria-label="Day" min="2000-01-01" max="2099-12-31" value={s.draft.date} required
        onChange={(e: { target: HTMLInputElement }) => { s.draft.date = e.target.value; s.error = ''; s.restored = false; paint(); }}
        onKeyDown={(e: KeyboardEvent) => r.key({ key: e.key, altKey: e.altKey, isComposing: e.isComposing, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() })}
        style={[cls('ip-date'), ts.date, kit.phone && ts.datePhone]} />
      <InDelete what="task" text={t.title} confirm={s.confirm}
        onPress={() => press(host, () => { const x = task(); return x ? { action: 'delete', id: x.id, revision: s.stale ? x.revision : s.meta.revision, confirm: true } : null; }, 'todo:add')} />
      {/* On a desktop the 13 rows are fixed lines, so a message hangs below its row (over the next line); the last two lines have no room below, they hang above. */}
      <InError message={message} style={kit.phone ? ts.errorPad : [ts.errorWide, nearEnd && ts.errorAbove]} />
    </Box>
  );
}

/** A message hangs under its row (past the row's own line on a desktop); in a list that scrolls it may be past the list's edge, so it is brought into view. */
function useShowMessage(root: React.RefObject<any>, message: string) {
  useEffect(() => {
    if (!isWeb || !message) { return; }
    (root.current as HTMLElement | null)?.querySelector<HTMLElement>('[data-ip=error]')?.scrollIntoView({ block: 'nearest' });
  }, [root, message]);
}

/** A new to-do being written over a blank slot: Enter or the focus leaving adds it, Escape gives the blank back. */
function NewRow({ kit, s, line, nearEnd }: { kit: Kit; s: DaySession; line: number; nearEnd: boolean }) {
  const rowSize = useRowSize();
  const ctx = useCtx();
  const paint = usePaint();
  const root = useRef<any>(null);
  const { id, owners } = s.meta;
  const stored = () => ctx.session.tasks.find(t => t.id === id);
  const size = (text: string) => counter(text, textLimit('todo', 'day', owners.length > 1));
  const verdict = () => {
    const text = s.draft.text.trim();
    const count = size(text);
    // Carried-over to-dos count on today, as the server counts them.
    const full = owners.find(o => todoCounter(ctx.session.tasks, ctx.date, o, undefined, ctx.today).over);
    const message = full ? fullMessage(kit, full) : count.over ? `Keep it to ${count.max} characters.` : '';
    return { size: count, message, ok: text !== '' && message === '' };
  };
  // Whether the add field is still drawn once this to-do is in: it is not when these people's list has no room left.
  const roomAfter = () => owners.every(o => todoCounter(ctx.session.tasks, ctx.date, o, undefined, ctx.today).used + 1 < CAPS.dayTodosPerList);
  const plan = (how: 'enter' | 'leave'): Plan => {
    const text = s.draft.text.trim(), v = verdict();
    // The add went through and only its reply was lost: it is there, and what was typed since is an edit of it.
    const there = stored();
    if (there && (text === '' || text === there.title)) { return { kind: 'none' }; }
    if (text === '') { return { kind: 'empty' }; }
    if (there) {
      return size(text).over ? { kind: 'invalid', message: v.message }
        : { kind: 'send', said: 'Saved.', focusKey: keyOf(id), mutation: { action: 'edit', kind: 'todo', id, revision: s.stale ? there.revision : 1, date: there.date, owners: there.owners, title: text } };
    }
    if (!v.ok) { return { kind: 'invalid', message: v.message }; }
    // Written over the add field's line: the keyboard goes back to the add field to type the next one, unless this to-do fills the list; written
    // over another blank line, it goes to the new to-do. After Enter the add field is for the SAME people as this to-do, so a run of Enters keeps writing their list.
    const toAdd = how === 'enter' && !!s.meta.viaAdd && roomAfter();
    if (toAdd) { carry.set(owners, ...carryAt(ctx)); } else { carry.drop(); }
    return { kind: 'send', said: 'Saved.', focusKey: toAdd ? 'todo:add' : keyOf(id), mutation: { action: 'add', kind: 'todo', id, scope: 'day', date: ctx.date, owners, title: text } };
  };
  // Escape and Enter on an empty field return the keyboard to the add field (or the first to-do when the list has none).
  const host: Host<DayFields, DayMeta> = { ctx, edits, s, root: () => (isWeb ? root.current : null), paint, plan, button: 'todo:add', rerender: kit.rerender };
  useLiveHost(host);
  s.release = () => void commit(host, 'leave');
  const r = useRow({ commit: how => void commit(host, how), cancel: () => cancel(host), unpress: refocus => unpress(host, refocus) }, root);
  const v = verdict();
  const message = s.error || v.message || (s.restored ? RESTORED : '');
  useShowMessage(root, message);
  const color = ownerColor(ctx, owners);
  const mark = useDayMark();
  return (
    <Box role="listitem" ref={root} className="day-task day-editing day-new" data={{ editing: true, row: 'new', key: s.key, slot: line, c: color, error: message !== '' || null, saving: s.saving || null }}
      style={[ts.line, kit.phone ? [ts.linePhone, rowSize] : ts.lineWide, ts.task, ts.editing, kit.phone && ts.editingPhone, message !== '' && ts.editingError]} {...r.props as object}>
      <Box className="day-circle" aria-hidden style={[ts.circle, mark.circle, { borderColor: tone(color).line }]} />
      <InField name={newName(ctx, owners)} value={s.draft.text} className="day-task-title" row={r} saving={s.saving} focus={s.focus} onFocused={() => { s.focus = false; }}
        onInput={text => { s.draft.text = text; s.error = ''; s.restored = false; paint(); }} step={kit.phone ? 'keep' : undefined} style={[ts.fieldTitle, kit.phone && ts.fieldPhone]} />
      <InCount text={`${v.size.used} / ${v.size.max}`} over={v.size.over} />
      <InError message={message} style={kit.phone ? ts.errorPad : [ts.errorWide, nearEnd && ts.errorAbove]} />
    </Box>
  );
}

const wideErr: ViewStyle = { position: 'absolute', top: '100%', left: 30, right: 0, zIndex: 6, marginTop: 2, paddingVertical: ringPad(3), paddingHorizontal: ringPad(8), borderWidth: RING, borderRadius: 6 };
const ts = themed(() => StyleSheet.create({
  secWide: { marginTop: 10, flexGrow: 3, flexShrink: 1, flexBasis: 'auto', flexDirection: 'column', minWidth: 0 },
  secPhone: { marginTop: 4, flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minHeight: 0, flexDirection: 'column', minWidth: 0 },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  msg: { marginBottom: 4, fontSize: 12, lineHeight: 16 },
  msgPhone: { flexShrink: 0, marginBottom: 2, lineHeight: 14 },
  tasks: { position: 'relative', margin: 0, paddingHorizontal: 3, marginHorizontal: -3, flexDirection: 'column', ...Platform.select({ web: { overflowX: 'hidden', overflowY: 'auto', overscrollBehavior: 'contain', scrollPaddingBlock: 3, overflowAnchor: 'none' } as object, default: {} }) },
  tasksWide: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: 13 * 28 },
  tasksPhone: { flexGrow: 0, flexShrink: 1, flexBasis: 'auto', minHeight: 0, marginTop: 2 },
  scroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  tasksScrolled: { flexShrink: 0 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 28, borderBottomWidth: 1, borderBottomColor: T.line },
  lineWide: { flexGrow: 1, flexShrink: 1, flexBasis: 28, maxHeight: 44 },
  linePhone: { flexGrow: 1, flexShrink: 1, flexBasis: 34, minHeight: 30, maxHeight: 40 },
  task: {},
  ghost: { flexShrink: 0, width: 18, height: 18, marginHorizontal: 2, borderWidth: 2, borderColor: T.line, borderRadius: 9, opacity: 0.8 },
  add: { flexGrow: 1, flexShrink: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 8, margin: 0 },
  addTitle: {
    flexGrow: 1, flexShrink: 1, minWidth: 0, height: '100%', padding: 0, color: T.text, fontFamily: FONT, fontSize: 15,
    ...Platform.select({ web: { outlineStyle: 'none' } as object, default: {} }),
  },
  // As the Week's: a line height named, or iOS may set these words by the last field it put away.
  addTitlePhone: { fontSize: 16, ...Platform.select({ ios: { fontSize: 16, lineHeight: 20, paddingTop: 1.5 }, default: {} }) },
  go: { flexShrink: 0, height: 22, paddingHorizontal: 10, borderRadius: 999, backgroundColor: T.accent, alignItems: 'center', justifyContent: 'center' },
  goPhone: { height: 'auto', minHeight: 26 },
  goOff: { opacity: 0.5 },
  goText: { color: T.accentInk, fontSize: 12, fontWeight: '600' },
  gone: { display: 'none' },
  circle: { position: 'relative', flexShrink: 0, width: 18, height: 18, marginHorizontal: 2, borderWidth: 2, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  titleBtn: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, paddingVertical: 3, alignItems: 'flex-start', justifyContent: 'center' },
  title: { fontSize: 14, lineHeight: 18, color: T.text, maxWidth: '100%', ...ellipsis },
  titleDone: { color: T.dim, textDecorationLine: 'line-through' },
  from: { flexShrink: 0, maxWidth: '45%', fontSize: 11, color: T.dim, ...ellipsis, ...Platform.select({ web: { cursor: 'pointer' } as object, default: {} }) },
  // Above its neighbours (react-native-web gives every row a stacking context of its own), so a message hanging over the next line is read whole.
  editing: { flexWrap: 'wrap', rowGap: 0, zIndex: 2 },
  // On iOS the row's own gap, so the words do not move as editing starts.
  editingPhone: { columnGap: Platform.OS === 'ios' ? 10 : 6 },
  editingError: { maxHeight: 'none' as never },
  fieldTitle: { paddingVertical: 3, fontSize: 15 },
  // iOS sets these words a touch low of where the row's are at a larger text size (measured).
  fieldPhone: { fontSize: 16, paddingVertical: 2, ...Platform.select({ ios: { paddingTop: 1.5, paddingBottom: 2.5 }, default: {} }) },
  date: { boxSizing: 'border-box' as never, flexShrink: 0, width: 122, height: 24, paddingHorizontal: ringPad(4), borderRadius: 6, fontSize: 12, lineHeight: 12, backgroundColor: T.bg, color: T.text, borderWidth: RING, borderColor: T.line },
  datePhone: { width: 118, height: 'auto', minHeight: 30, fontSize: 12, lineHeight: 16 },
  errorWide: { ...wideErr, backgroundColor: T.surface, borderColor: T.line, fontSize: 11, lineHeight: 14 },
  errorAbove: { top: 'auto' as unknown as number, bottom: '100%', marginTop: 0, marginBottom: 2 },
  errorPad: { paddingLeft: 26 },
  source: { flexShrink: 0, opacity: 0.8 },
  // On a phone the note under an armed Delete takes a line of its own, so the row grows for it.
  noted: { flexBasis: 'auto', flexShrink: 0, maxHeight: 'none' as never, paddingBottom: 2 },
  moreRow: { flexDirection: 'row', gap: 8, marginTop: 6 },
  moreRowPhone: { flexShrink: 0, marginTop: 3 },
  more: { minHeight: 28, paddingVertical: ringPad(2), paddingHorizontal: ringPad(10), borderWidth: RING, borderColor: T.line, borderRadius: 999, justifyContent: 'center' },
  morePhone: { minHeight: 26 },
  moreText: { fontSize: 12, color: T.dim },
}));
