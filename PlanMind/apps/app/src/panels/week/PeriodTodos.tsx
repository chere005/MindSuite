import { RING, ringPad } from '../../ring';
import { randomUUID } from 'expo-crypto';
import { useLayoutEffect, useRef } from 'react';
import { Platform, Pressable, StyleSheet, type ViewStyle } from 'react-native';
import { TextInput } from '../../Typography';
import {
  counter, dayLabel, monthView, newOwners, periodBlankLines, periodStart, textLimit, todoBefore, todoBucket, todoStep, weekView,
  type BlankAim, type ColorKey, type ListId, type Owners, type Task, type TodoRow,
} from '@planmind/core';
import { tone, onLine } from '../../colors';
import { InCount, InDelete, InError, InField, RESTORED, cancel, commit, fieldName, press, redraw, unpress, useLiveHost, usePaint, useRow, type Host, type Plan } from '../../inplace/Inline';
import { createCarry } from '../../inplace/carry';
import { createEdits, unsentRest, type Session } from '../../inplace/session';
import { useCtx, type PanelContext } from '../../store';
import { T, themed } from '../../theme';
import { Box, Btn, Dom, FONT, Txt, focusFree, isWeb } from '../../ui';
import { cls, data } from '../../web';
import { shellStyles } from '../../shell/Shell';
import { BlankLine, BothButton, newName, ownerColor, useBlanks } from '../BlankSlots';
import { moveTask, placeSaid, stillSaving, titleOf, useRowDrag, useRowDragItem, type RowDrag } from '../RowDrag';
import { CheckMark } from '../../components/CheckMark';
import { todoWords, useTodoMark } from '../todoMark';

/**
 * The to-do list of a week or a month (spec 6.1, 7.3; the DOM app's week/PeriodTodos.ts), drawn like the Day's: ruled lines like the paper
 * planner's, the open rows in `pos` order from the top, the blank lines under them and the done rows (crossed out) stacked at the bottom of the
 * same list, a colored circle for each item's owner (Both color when linked; the name is there for a screen reader), the add field on the first
 * blank line and faint circles on the blank ones. Week and Month share it. No caps beyond the data limits; the server answers `limit` and the
 * banner says so. A click on a blank line starts a to-do there for whoever its third is for (BlankSlots); a row is edited where it stands (its
 * words, its week or month, the two-press Delete, Alt+Up and Alt+Down) and dragged by its words to another place (RowDrag).
 */
export type TodoScope = 'week' | 'month';

// Unsent text survives a redraw, and a failed add retries with the same id, so a lost reply cannot add twice.
type AddState = { title: string; id: string; refocus: boolean };
const adds = new Map<string, AddState>();
const addState = (scope: TodoScope, date: string): AddState => {
  const key = `${scope}:${date}`;
  let state = adds.get(key);
  if (!state) { state = { title: '', id: randomUUID(), refocus: false }; adds.set(key, state); }
  return state;
};

/** Who the add field is for after an Enter that added a to-do over a blank line aimed at one person (or both): the same people, until the person stops writing (inplace/carry.ts). */
const carry = createCarry();
const carryAt = (ctx: PanelContext, scope: TodoScope) => [`${scope}:${ctx.date}`, JSON.stringify(ctx.selection)] as const;
/** Who the add field is for: the people carried from the last Enter, else the top picker's (its base list, or both of us when the base is Both). */
function addFor(ctx: PanelContext, scope: TodoScope) {
  const owners = carry.owners(...carryAt(ctx, scope), newOwners(ctx.selection, ctx.lists, ctx.settings).owners);
  return { owners, carried: carry.active };
}

type EditFields = { text: string; date: string };
/** A new to-do (`stored` false) is written over the blank line `line`; it has no record yet and its owners come from the third it was started in. */
type EditMeta = { id: string; scope: TodoScope; owners: Owners; revision: number; listId: ListId; stored: boolean; line: number; viaAdd?: boolean };
const edits = createEdits<EditFields, EditMeta>();
/** Whether words of a week or a month are unsent that the page may not show: an add box of another one, a put-away to-do whose save did not go through. */
export const unsent = () => edits.unsent || [...adds.values()].some(add => add.title.trim() !== '');
type EditSession = Session<EditFields, EditMeta>;
const keyOf = (id: string) => `wm:todo:${id}`;
const ADD_KEY = 'wm:add';
const newKey = (line: number) => `wm:todo:new:${line}`;

const ownerName = (ctx: PanelContext, owners: Owners) => owners.length > 1 ? 'Both' : ctx.lists.find(l => l.id === owners[0])?.name ?? 'List';
/** The counter shows only near the limit; a title of 500 characters is rare and the live count is for that moment. */
const nearLimit = (used: number, max: number) => used >= Math.floor(max * 0.8);
/** The ruled lines a list shows at least, so an empty list still looks like a page to write on. */
const MIN_LINES: Record<TodoScope, number> = { week: 13, month: 8 };
const viewOf = (ctx: PanelContext, scope: TodoScope) => (scope === 'week' ? weekView(ctx.input, ctx.date) : monthView(ctx.input, ctx.date));

/**
 * The list. `rerender` draws the panel again (an edit opened or closed: never held back); `style` places it in its panel (the Week's column
 * scrolls it, the Month's side column gives it what the Priorities leave).
 */
export function PeriodTodos({ scope, open, done, rerender, style }: { scope: TodoScope; open: TodoRow[]; done: TodoRow[]; rerender(): void; style?: object }) {
  const ctx = useCtx();
  const phone = ctx.phone;
  const paint = usePaint();
  const add = addState(scope, ctx.date);
  // An edit belongs to its week or month and to a to-do that is on the page.
  edits.page(`${scope}:${ctx.date}`);
  const shown = new Set([...open, ...done].map(r => keyOf(r.item.id)));
  edits.prune(key => shown.has(key));
  const editing = edits.current;
  const title = useRef<TextInput | null>(null);
  const max = textLimit('todo', scope, false);
  const length = counter(add.title.trim(), max);
  const { owners: addOwners, carried } = addFor(ctx, scope);

  const blanks = useBlanks(ctx, {
    typed: () => add.title.trim() !== '', focusAdd: () => title.current?.focus(),
    open: (aim: BlankAim, line, onAdd) => {
      title.current?.blur();
      carry.drop();
      edits.open(newKey(line), { text: '', date: ctx.date }, { id: randomUUID(), scope, owners: aim.owners, revision: 0, listId: '', stored: false, line, viaAdd: onAdd });
      rerender();
    },
  });
  const openRow = (task: Task) => {
    // The revision is the one this edit opened on, so the other person's change is a stale refusal, not a silent overwrite. The to-do keeps its owners.
    edits.open(keyOf(task.id), { text: task.title, date: task.date }, { id: task.id, scope, owners: task.owners, revision: task.revision, listId: '', stored: true, line: 0 });
    rerender();
  };

  // Drag an open to-do by its words to another place among the open ones: one moveTodo, the neighbour from the whole week or month. The row being
  // edited is a place to land on, not one to lift. The to-do is read at the lift, so a change made elsewhere meanwhile is refused (stale).
  const movers = open.map(r => r.item.id);
  const held = useRef<{ tasks: readonly Task[]; order: string[] }>({ tasks: [], order: [] });
  const drag = useRowDrag({
    ready: () => { held.current = { tasks: ctx.session.tasks, order: movers }; return !ctx.busy; },
    refuse: () => stillSaving(ctx),
    drop: (id, from, to) => {
      const { tasks, order } = held.current, task = tasks.find(t => t.id === id);
      if (!task || task.scope !== scope || order[from] !== id) { return; }
      void moveTask(ctx, task, task.revision, () => todoBefore(order, todoBucket(ctx.session.tasks, scope, ctx.date), id, to), placeSaid(order, from, to, titleOf(ctx)));
    },
  });

  // After an add from the field the keyboard stays in it; after Enter or Escape on a row it goes back to that to-do's button (a to-do given another
  // week or month is not in this list any more: the keyboard goes to the add field).
  const list = useRef<any>(null);
  useLayoutEffect(() => {
    if (add.refocus) { add.refocus = false; if (focusFree((title.current as unknown as HTMLElement | null)?.parentElement)) { title.current?.focus(); } }
    if (!isWeb) { return; }
    const back = edits.takeBack();
    if (back && focusFree()) {
      const root = list.current as HTMLElement | null;
      (root?.querySelector<HTMLElement>(`:is(button,input)[data-key="${CSS.escape(back)}"]`) ?? (back.startsWith('wm:todo:') ? root?.querySelector<HTMLElement>(`input[data-key="${ADD_KEY}"]`) : null))?.focus({ preventScroll: true });
    }
  });

  async function submit() {
    const text = add.title.trim();
    // Who a new to-do is for: the people carried from the last Enter, else the top picker's.
    const { owners } = addFor(ctx, scope);
    if (!text) { return; }
    if (counter(text, max).over) { ctx.report(`Use at most ${max} characters.`); return; }
    const result = await ctx.send({ action: 'add', kind: 'todo', id: add.id, scope, date: ctx.date, owners, title: text });
    if (!result.ok) { return; }
    // Only what was sent is cleared; text typed while the write ran stays.
    add.title = unsentRest(add.title, text);
    add.id = randomUUID();
    add.refocus = true;
    rerender();
  }
  // The people carried end when the person stops writing: Escape, or the focus leaving the line. A press on Add is not leaving.
  const pressing = useRef(false);
  const formKids = (
    <>
      <TextInput ref={title} value={add.title} aria-label={carried ? newName(ctx, addOwners) : 'New to-do'}
        // An iPhone shrinks a placeholder too long for its line and sets it low: a phone there has the Day's short one.
        placeholder={phone && Platform.OS === 'ios' ? 'Add…' : `Add something for this ${scope}…`} placeholderTextColor={T.dim} enterKeyHint="done" blurOnSubmit={false} autoComplete="off"
        onChangeText={text => { add.title = text; paint(); }}
        onKeyPress={(e: any) => {
          const key = e.key ?? e.nativeEvent?.key;
          if (key === 'Escape' && carry.active) { carry.drop(); paint(); }
          if (isWeb && key === 'Enter' && !e.nativeEvent?.isComposing) { e.preventDefault(); void submit(); }
        }}
        onSubmitEditing={() => { if (!isWeb) { void submit(); } }}
        onBlur={(e: any) => {
          const to = e?.nativeEvent?.relatedTarget as Node | null;
          if (add.refocus || pressing.current || (to && (title.current as unknown as HTMLElement)?.parentElement?.contains(to)) || !carry.active) { return; }
          carry.drop(); paint();
        }}
        {...(isWeb ? { dataSet: data({ key: ADD_KEY }) } as object : {})}
        step={phone ? 'keep' : undefined} style={[cls('wm-add-title'), ts.addTitle, phone && ts.addTitlePhone] as any} />
      <Txt className="wm-add-count" style={[ts.addCount, !nearLimit(length.used, length.max) && ts.gone]}>{`${length.used} / ${length.max}`}</Txt>
      {isWeb
        ? <Dom tag="button" type="submit" className="primary wm-add-go" data-writes="" style={[cls('primary', 'wm-add-go'), ts.go, phone && ts.goPhone, add.title.trim() === '' && ts.gone]}>Add</Dom>
        : <Btn className="primary wm-add-go" onPress={() => void submit()} style={[ts.go, phone && ts.goPhone, add.title.trim() === '' && ts.gone]}><Txt style={ts.goText}>Add</Txt></Btn>}
    </>
  );
  const addLine = (line: number) => (
    <BlankLine key="add" blanks={blanks} slot={line} add className="wm-free wm-free-add" data={{ c: carried ? ownerColor(ctx, addOwners) : null }} style={[ts.line, phone && ts.linePhone]}>
      <Ghost color={carried ? ownerColor(ctx, addOwners) : null} />
      {isWeb
        ? <Dom tag="form" className="wm-add" aria-label="Add a to-do" autoComplete="off" noValidate
            onSubmit={(e: Event) => { e.preventDefault(); void submit(); }}
            onPointerDown={() => { pressing.current = true; }} onPointerUp={() => { setTimeout(() => { pressing.current = false; }, 0); }} onPointerCancel={() => { pressing.current = false; }}
            style={[cls('wm-add'), ts.add]}>{formKids}</Dom>
        : <Box className="wm-add" style={ts.add}>{formKids}</Box>}
      <BothButton blanks={blanks} slot={line} />
    </BlankLine>
  );
  // A new to-do being written takes the blank line it was started on (the first one when rows came in above it).
  const creating = editing && !editing.meta.stored ? editing : null;
  // One list: the open rows, then the blank lines (at least one, the add line), then the done rows at the bottom.
  const total = periodBlankLines(MIN_LINES[scope], open.length, done.length);
  const at = creating ? Math.min(Math.max(creating.meta.line - open.length - 1, 0), total - 1) : -1;
  const lines = Array.from({ length: total }, (_, i) => {
    const line = open.length + 1 + i;
    if (i === at) { return <NewRow key={`new:${creating!.key}`} scope={scope} s={creating!} line={line} rerender={rerender} />; }
    if (i === 0) { return addLine(line); }
    return <BlankLine key={`free:${line}`} blanks={blanks} slot={line} add={false} hidden className="wm-free" style={[ts.line, phone && ts.linePhone]}><Ghost color={null} /></BlankLine>;
  });
  const draw = (r: TodoRow) => (editing?.key === keyOf(r.item.id)
    ? <EditRow key={r.item.id} scope={scope} row={r} s={editing} drag={drag} rerender={rerender} />
    : <PlainRow key={r.item.id} row={r} drag={drag} places={movers} onOpen={openRow} />);
  return (
    <Box role="list" aria-label="To-do" className="wm-todos" ref={(el: any) => { list.current = el; drag.frame.current = el; }} style={[ts.list, style]}>
      {open.map(draw)}{lines}{done.map(draw)}{drag.line}
    </Box>
  );
}

/** The faint circle of a ruled line (in the carried owners' color on the add line). */
function Ghost({ color }: { color: ColorKey | null }) {
  const mark = useListMark();
  return <Box className="wm-ghost" aria-hidden style={[ts.ghost, mark.circle, color ? { borderColor: tone(color).line, opacity: 1 } : null]} />;
}

/** The Week's and Month's circle. */
function useListMark() {
  return useTodoMark(useCtx().phone, 36);
}

/** The circle of a row: complete or reopen, read from the record as the screen holds it now, so the tick shows at once. */
function Check({ row }: { row: TodoRow }) {
  const ctx = useCtx();
  const { item, color } = row;
  const live = ctx.session.tasks.find(t => t.id === item.id) ?? item;
  const t = tone(color);
  const mark = useListMark();
  const label = `${live.done ? 'Reopen' : 'Complete'} ${item.title}`;
  const toggle = () => {
    const task = ctx.session.tasks.find(x => x.id === item.id);
    if (task) { void ctx.send({ action: 'complete', id: task.id, revision: task.revision, done: !task.done }, { optimistic: true }); }
  };
  if (!isWeb) {
    return <Pressable role="checkbox" aria-checked={live.done} aria-label={label} onPress={toggle} hitSlop={mark.hitSlop}
      style={[ts.check, mark.circle, { borderColor: t.line }, live.done && { backgroundColor: t.line }]}>
      {live.done ? <CheckMark size={mark.tick} color={onLine()} /> : null}
    </Pressable>;
  }
  return <Dom tag="input" type="checkbox" aria-label={label} checked={live.done} onChange={toggle}
    style={[cls('wm-check'), mark.circle, mark.web, { borderColor: t.line, backgroundColor: live.done ? t.line : 'transparent', '--circle-fg': onLine() }]} />;
}

const rowCls = (row: TodoRow, editing: boolean) => `wm-todo${row.item.done ? ' done' : ''}${editing ? ' wm-editing' : ''}`;

function PlainRow({ row, drag, places, onOpen }: { row: TodoRow; drag: RowDrag; places: string[]; onOpen(task: Task): void }) {
  const ctx = useCtx();
  const { item, color } = row;
  const canMove = !item.done;
  const di = useRowDragItem(drag, {
    id: item.id, places, from: places.indexOf(item.id), enabled: canMove,
    grab: at => !isWeb || !!(document.elementFromPoint(at.x, at.y) as HTMLElement | null)?.closest('.wm-todo-title'),
  });
  const place = drag.place(item.id);
  const openIt = () => { if (di.didDrag()) { return; } const task = ctx.session.tasks.find(t => t.id === item.id); if (task) { onOpen(task); } };
  return (
    <Box role="listitem" ref={(el: any) => { di.ref.current = el; place.ref(el); }} onLayout={place.onLayout} className={rowCls(row, false)}
      data={{ id: item.id, c: color, drag: canMove || null, lifting: di.lifting || null }}
      style={[ts.line, ctx.phone && ts.linePhone, di.style]} {...di.props as object}>
      <Check row={row} />
      <Btn className="wm-todo-title" data={{ key: keyOf(item.id) }} label={`Edit ${item.title}`} onPress={openIt} style={[ts.titleBtn, noSelect, isWeb && ({ color: item.done ? T.dim : T.text, textDecorationLine: item.done ? 'line-through' : 'none' } as ViewStyle)]}>
        <Txt step={ctx.phone ? 'keep' : undefined} style={[ts.title, todoWords(ctx.phone), item.done && ts.titleDone]}>{item.title}</Txt>
      </Btn>
      <Txt className="wm-owner sr-only" style={shellStyles.srOnly}>{ownerName(ctx, item.owners)}</Txt>
    </Box>
  );
}
const noSelect = Platform.select({ web: { userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } as object, default: {} });

/** The row being edited: the title becomes a field of the same size, and the counter, the date and Delete join it. */
function EditRow({ scope, row, s, drag, rerender }: { scope: TodoScope; row: TodoRow; s: EditSession; drag: RowDrag; rerender(): void }) {
  const ctx = useCtx();
  const paint = usePaint();
  const root = useRef<any>(null);
  const task = () => ctx.session.tasks.find(t => t.id === s.meta.id);
  const dateOf = () => (/^20\d\d-\d\d-\d\d$/.test(s.draft.date) ? periodStart(s.draft.date, scope) : '');
  const verdict = () => {
    const t = task() ?? row.item, text = s.draft.text.trim();
    const size = counter(text, textLimit('todo', scope, t.owners.length > 1));
    const message = size.over ? `Keep it to ${size.max} characters.` : dateOf() === '' ? 'Choose a valid day.' : '';
    return { size, message, ok: text !== '' && message === '' };
  };
  const plan = (): Plan => {
    const t = task();
    if (!t) { return { kind: 'gone' }; }
    const text = s.draft.text.trim(), v = verdict(), date = dateOf();
    if (text === '') { return { kind: 'empty' }; }
    if (!v.ok) { return { kind: 'invalid', message: v.message }; }
    if (text === t.title && date === t.date) { return { kind: 'none' }; }
    // The date is any day of the week or month wanted: the to-do belongs to the Monday or the 1st it falls in.
    const said = date === t.date ? 'Saved.' : `Saved. Moved to ${scope === 'week' ? `the week of ${dayLabel(date, { month: 'short', day: 'numeric' })}` : dayLabel(date, { month: 'long', year: 'numeric' })}.`;
    return { kind: 'send', said, mutation: { action: 'edit', kind: 'todo', id: t.id, revision: s.stale ? t.revision : s.meta.revision, date, owners: t.owners, title: text } };
  };
  const host: Host<EditFields, EditMeta> = { ctx, edits, s, root: () => (isWeb ? root.current : null), paint, plan, button: keyOf(s.meta.id), rerender };
  useLiveHost(host);
  s.release = () => void commit(host, 'leave');
  /**
   * Alt+Up and Alt+Down: one place up or down among the open to-dos of this week or month, the text typed staying in the field. Presses that come
   * while a step is on its way wait in line, each a step from where the last landed, and a step that fails drops the ones behind it.
   */
  const q = useRef<{ steps: Promise<void>; waiting: number; broken: boolean }>({ steps: Promise.resolve(), waiting: 0, broken: false });
  const step = (direction: -1 | 1) => {
    const line = q.current;
    line.waiting++;
    line.steps = line.steps.then(async () => { if (!line.broken) { line.broken = !(await once(direction)); } }).catch(() => { line.broken = true; }).finally(() => { if (--line.waiting === 0) { line.broken = false; } });
  };
  async function once(direction: -1 | 1): Promise<boolean> {
    const t = task();
    if (!t || s.saving || t.done || t.scope !== scope || t.date !== ctx.date) { return true; }
    const order = viewOf(ctx, scope).todosOpen.map(r => r.item.id), at = order.indexOf(t.id);
    if (at < 0 || at + direction < 0 || at + direction >= order.length) { return true; }
    const revision = s.stale ? t.revision : s.meta.revision;
    if (await moveTask(ctx, t, revision, () => todoStep(order, todoBucket(ctx.session.tasks, scope, ctx.date), t.id, direction), placeSaid(order, at, at + direction, titleOf(ctx)))) {
      s.meta.revision = revision + 1; redraw(host); return true;
    }
    return false;
  }
  const r = useRow({ commit: how => void commit(host, how), cancel: () => cancel(host), unpress: refocus => unpress(host, refocus), alt: d => step(d) }, root);
  const t = task() ?? row.item;
  const v = verdict();
  const message = s.error || v.message || (s.restored ? RESTORED : '') || (s.confirm && t.owners.length > 1 ? 'Deletes it for both of us.' : '');
  const place = drag.place(row.item.id);
  return (
    <Box role="listitem" ref={(el: any) => { root.current = el; place.ref(el); }} onLayout={place.onLayout} className={rowCls(row, true)}
      data={{ id: row.item.id, c: row.color, drop: row.item.done ? null : true, editing: true, key: keyOf(row.item.id) }}
      style={[ts.line, ctx.phone && ts.linePhone, ts.editing]} {...r.props as object}>
      <Check row={row} />
      <InField name={fieldName('Edit to-do', row.item.title)} value={s.draft.text} className="wm-todo-title" row={r} saving={s.saving} focus={s.focus} onFocused={() => { s.focus = false; }}
        keyShortcuts={row.item.done ? undefined : 'Alt+ArrowUp Alt+ArrowDown'} onInput={text => { s.draft.text = text; s.error = ''; s.restored = false; paint(); }} step={ctx.phone ? 'keep' : undefined} style={[ts.field, ctx.phone && ts.fieldPhone]} />
      <InCount text={`${v.size.used} / ${v.size.max}`} over={v.size.over} />
      <Dom tag="input" type="date" className="ip-date" data-ip="date" aria-label={scope === 'week' ? 'Week of' : 'Month of'} min="2000-01-01" max="2099-12-31" value={s.draft.date} required
        onChange={(e: { target: HTMLInputElement }) => { s.draft.date = e.target.value; s.error = ''; s.restored = false; paint(); }}
        onKeyDown={(e: KeyboardEvent) => r.key({ key: e.key, altKey: e.altKey, isComposing: e.isComposing, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() })}
        style={[cls('ip-date'), ts.date, ctx.phone && ts.datePhone]} />
      <InDelete what="to-do" text={t.title} confirm={s.confirm}
        onPress={() => press(host, () => { const x = task(); return x ? { action: 'delete', id: x.id, revision: s.stale ? x.revision : s.meta.revision, confirm: true } : null; }, ADD_KEY)} />
      <InError message={message} style={ts.errorPad} />
    </Box>
  );
}

/** A new to-do being written over a blank line: Enter or the focus leaving adds it, Escape gives the blank back. */
function NewRow({ scope, s, line, rerender }: { scope: TodoScope; s: EditSession; line: number; rerender(): void }) {
  const ctx = useCtx();
  const paint = usePaint();
  const root = useRef<any>(null);
  const { id, owners } = s.meta;
  const stored = () => ctx.session.tasks.some(t => t.id === id);
  const verdict = () => {
    const text = s.draft.text.trim(), size = counter(text, textLimit('todo', scope, owners.length > 1));
    const message = size.over ? `Keep it to ${size.max} characters.` : '';
    return { size, message, ok: text !== '' && message === '' };
  };
  const plan = (how: 'enter' | 'leave'): Plan => {
    const text = s.draft.text.trim(), v = verdict();
    // The add went through and only its reply was lost: it is there, there is nothing more to write.
    if (stored()) { return { kind: 'none' }; }
    if (text === '') { return { kind: 'empty' }; }
    if (!v.ok) { return { kind: 'invalid', message: v.message }; }
    // Written over the add field's line: the keyboard goes back to the add field to type the next one, for the SAME people as this to-do.
    const toAdd = how === 'enter' && !!s.meta.viaAdd;
    if (toAdd) { carry.set(owners, ...carryAt(ctx, scope)); } else { carry.drop(); }
    return { kind: 'send', said: 'Saved.', focusKey: toAdd ? ADD_KEY : keyOf(id), mutation: { action: 'add', kind: 'todo', id, scope, date: ctx.date, owners, title: text } };
  };
  const host: Host<EditFields, EditMeta> = { ctx, edits, s, root: () => (isWeb ? root.current : null), paint, plan, button: ADD_KEY, rerender };
  useLiveHost(host);
  s.release = () => void commit(host, 'leave');
  const r = useRow({ commit: how => void commit(host, how), cancel: () => cancel(host), unpress: refocus => unpress(host, refocus) }, root);
  const v = verdict();
  const message = s.error || v.message || (s.restored ? RESTORED : '');
  const color = ownerColor(ctx, owners);
  const mark = useListMark();
  return (
    <Box role="listitem" ref={root} className="wm-todo wm-editing wm-new" data={{ editing: true, key: s.key, slot: line, c: color }}
      style={[ts.line, ctx.phone && ts.linePhone, ts.editing]} {...r.props as object}>
      <Box className="wm-check" aria-hidden style={[ts.check, mark.circle, { borderColor: tone(color).line }]} />
      <InField name={newName(ctx, owners)} value={s.draft.text} className="wm-todo-title" row={r} saving={s.saving} focus={s.focus} onFocused={() => { s.focus = false; }}
        onInput={text => { s.draft.text = text; s.error = ''; s.restored = false; paint(); }} step={ctx.phone ? 'keep' : undefined} style={[ts.field, ctx.phone && ts.fieldPhone]} />
      <InCount text={`${v.size.used} / ${v.size.max}`} over={v.size.over} />
      <InError message={message} style={ts.errorPad} />
    </Box>
  );
}

const ts = themed(() => StyleSheet.create({
  list: { position: 'relative', margin: 0, padding: 0, flexDirection: 'column' },
  line: { position: 'relative', flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: T.line, flexShrink: 0 },
  linePhone: { minHeight: 40 },
  ghost: { flexShrink: 0, width: 18, height: 18, marginHorizontal: 2, borderWidth: 2, borderColor: T.line, borderRadius: 9, opacity: 0.8 },
  add: { display: 'flex', flexGrow: 1, flexShrink: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 8, margin: 0 } as ViewStyle,
  addTitle: {
    flexGrow: 1, flexShrink: 1, minWidth: 0, minHeight: 0, height: '100%', padding: 0, color: T.text, fontFamily: FONT, fontSize: 15,
    ...Platform.select({ web: { outlineStyle: 'none' } as object, default: {} }),
  },
  // iOS hands a new field the line height of the last one it put away (the Priorities' words), which set these words low: name ours.
  addTitlePhone: { fontSize: 16, ...Platform.select({ ios: { fontSize: 16, lineHeight: 20, paddingTop: 0.67 }, default: {} }) },
  addCount: { flexShrink: 0, fontSize: 11, color: T.dim },
  go: { display: 'flex', flexShrink: 0, height: 24, paddingHorizontal: 10, borderRadius: 999, borderWidth: 0, backgroundColor: T.accent, color: T.accentInk, fontFamily: FONT, fontSize: 12, fontWeight: '600', alignItems: 'center', justifyContent: 'center', ...Platform.select({ web: { cursor: 'pointer' } as object, default: {} }) } as ViewStyle,
  goPhone: { height: 'auto', minHeight: 28 },
  goText: { color: T.accentInk, fontSize: 12, fontWeight: '600' },
  gone: { display: 'none' },
  check: { position: 'relative', flexShrink: 0, width: 18, height: 18, marginHorizontal: 2, borderWidth: 2, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  titleBtn: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, paddingVertical: 6, alignItems: 'flex-start', justifyContent: 'center' },
  title: { fontSize: 14, lineHeight: 19.6, color: T.text, textAlign: 'left', ...Platform.select({ web: { overflowWrap: 'anywhere' } as object, default: {} }) },
  titleDone: { color: T.dim, textDecorationLine: 'line-through' },
  // On iOS the row's own gap, and the wrapped line in the row's middle (a browser stretches it), so the words do not move as editing starts.
  editing: { flexWrap: 'wrap', rowGap: 0, zIndex: 2, ...Platform.select({ ios: { columnGap: 10, alignContent: 'center' as const }, default: { columnGap: 8 } }) },
  field: { flexGrow: 1, flexShrink: 1, flexBasis: 60, paddingVertical: 6, fontSize: 15, lineHeight: 19.6 },
  // iOS sets a one-line field's words high of where its row's are (measured), and takes the last field's line height unless one is named.
  fieldPhone: { fontSize: 16, ...Platform.select({ ios: { fontSize: 16, lineHeight: 20, paddingTop: 8.5, paddingBottom: 3.5 }, default: {} }) },
  date: { boxSizing: 'border-box' as never, flexShrink: 0, width: 122, height: 24, paddingHorizontal: ringPad(4), borderRadius: 6, fontSize: 12, lineHeight: 12, backgroundColor: T.bg, color: T.text, borderWidth: RING, borderColor: T.line },
  datePhone: { width: 118, height: 'auto', minHeight: 30, fontSize: 12, lineHeight: 16 },
  errorPad: { paddingLeft: 32 },
}));
