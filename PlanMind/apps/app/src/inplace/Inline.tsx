import React, { useLayoutEffect, useRef } from 'react';
import { Platform, StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { TextInput, type TextStep } from '../Typography';
import type { Mutation } from '@planmind/core';
import type { SendResult } from '../state';
import type { PanelContext } from '../store';
import { T, themed } from '../theme';
import { Box, Btn, FONT, Txt, isWeb } from '../ui';
import { Icon } from '../icons';
import { cls, data } from '../web';
import { anew } from './anew';
import { goneMessage, told, type Edits, type Fields, type Session } from './session';

/**
 * Editing where the item is (the DOM app's inplace/Inline.ts). The pieces every section shares: the small controls that join a row while
 * it is edited (the field, the count, the message, the two-press Delete), the wiring of the keyboard and the focus (one rule for leaving a
 * row), and the path from Enter to a write.
 *
 * The rule for leaving, the same everywhere: Enter in a field saves. Escape cancels. Moving the focus to another field or control of the
 * same row (Tab, a click on its date or its Delete) keeps editing; the focus going anywhere else (Tab out of the last control, a click on
 * another item or on the page) saves, exactly as Enter would, and an empty new item is dropped.
 *
 * How a section uses it (DayPanel's PrioritiesSection and TodoSection, the Week and Month lists):
 *   const paint = usePaint();                       // re-renders the row only
 *   const host: Host = { ctx, edits, s, root, paint, plan, button, rerender };
 *   const row = useRow(host-backed hooks);          // spread row.props on the row's root (a Box with ref={root})
 *   <InField name=… value={s.draft.text} keys={row} onInput={…} saving={s.saving} />
 *   <InCount text="3 / 36" over={false} /> <InDelete what="task" text={title} confirm={s.confirm} onPress={() => press(host, …)} /> <InError message={…} />
 */

/** Said in a row that was opened again with the unsaved text it was left with. */
export const RESTORED = 'Your unsaved changes are back.';

/** The accessible names of an editor's controls: "Edit task: Buy milk". */
export const fieldName = (what: string, text: string) => `${what}${text ? `: ${text}` : ''}`;

/** The red of an armed Delete (as CalMind's). */
export const ARMED_RED = '#d6453d';

/** The bad-news color of counters and messages: the coral mixed toward the page's words (day.css --day-bad). */
export function badColor(): string {
  const mix = (a: string, b: string, w: number) => {
    const p = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const [x, y] = [p(a), p(b)];
    return '#' + x.map((v, i) => Math.round(v * w + y[i]! * (1 - w)).toString(16).padStart(2, '0')).join('');
  };
  return /^#[0-9a-f]{6}$/i.test(T.text) ? mix('#e5534b', T.text, 0.7) : '#f29090';
}

/** Re-renders the calling row only (a keystroke, a counter): the DOM app's `paint`. */
export function usePaint(): () => void {
  const [, bump] = React.useReducer((n: number) => n + 1, 0);
  return bump;
}

export type Plan =
  /** Nothing differs from what is stored: just close. */
  | { kind: 'none' }
  /** Nothing typed: a new item is dropped, a stored one keeps what it has. */
  | { kind: 'empty' }
  | { kind: 'invalid'; message: string }
  /** The record is gone (deleted elsewhere): nothing to save into. */
  | { kind: 'gone' }
  | { kind: 'send'; mutation: Mutation; said: string; focusKey?: string };

export type Host<D extends Fields, M> = {
  ctx: PanelContext;
  edits: Edits<D, M>;
  s: Session<D, M>;
  /** The row as it is on the page now (web: its element; null on native). */
  root(): HTMLElement | null;
  /** Brings the whole row (counters, errors, controls) in line with the session: re-renders it. */
  paint(): void;
  plan(how: 'enter' | 'leave'): Plan;
  /** The key of the item's own button, to return the keyboard to after Enter or Escape. */
  button: string;
  /** What Enter says on a stored item that was emptied (the default points at the row's Delete, which an entry does not have). */
  emptyMessage?: string;
  /** Draws the panel again (the edit closed or moved): a redraw the panel asked for, never held back. */
  rerender(): void;
};

/** True while the code, not the person, takes the focus out of a row (or the row goes away with its focused field): that is not "leaving". */
let releasing = false;
const isReleasing = () => releasing;

/** Takes the focus out of the row (so the row may be drawn away) when it is still in it. */
function release(root: HTMLElement | null) {
  if (!isWeb || typeof document === 'undefined') { return; }
  const active = document.activeElement;
  if (!(root && root.isConnected && active instanceof HTMLElement && root.contains(active))) { return; }
  releasing = true;
  try { active.blur(); } finally { releasing = false; }
}

/** The hosts as their rows were last drawn, by session: the armed Delete's timer acts on the row on the page then. */
const liveHosts = new WeakMap<object, Host<any, any>>();
/** Every row editor registers its latest host on each render. */
export function useLiveHost<D extends Fields, M>(h: Host<D, M>) { liveHosts.set(h.s, h); useLayoutEffect(() => { told(h.s); }); }

/** Resolves when no write is in flight (a save asked for while another runs waits its turn). */
export const idle = (ctx: PanelContext): Promise<void> => ctx.busy ? new Promise(resolve => {
  const off = ctx.state.subscribe(change => { if (change === 'busy' && !ctx.busy) { off(); resolve(); } });
}) : Promise.resolve();

/** The row stays open but must be drawn again (a priority moved to another line): the field takes the focus back after the redraw. */
export function redraw<D extends Fields, M>(h: Host<D, M>) {
  h.s.focus = true;
  release(h.root());
  h.rerender();
}

/** Ends the edit: the row goes back to plain text at the next render; `focusKey` is where the keyboard goes then. */
export function finish<D extends Fields, M>(h: Host<D, M>, focusKey?: string) {
  const root = h.root();
  h.edits.close(h.s.key, focusKey);
  release(root);
  // The row goes away with whatever of it still has the focus: that is not leaving it either.
  releasing = true; setTimeout(() => { releasing = false; }, 0);
  h.rerender();
}

export function cancel<D extends Fields, M>(h: Host<D, M>) {
  if (h.edits.current !== h.s || h.s.saving) { return; }
  finish(h, h.button);
}

/** The item of the row was deleted elsewhere: words typed into it are a new item now, and the page says so. False when there were none. */
function keepWords<D extends Fields, M>({ ctx, edits, s, root, rerender }: Host<D, M>): boolean {
  const next = edits.gone(s, h => anew(ctx, h));
  if (!next) { return false; }
  release(root());
  ctx.report(goneMessage(String((next.draft as Fields).text)));
  rerender();
  return true;
}

/** The result of a write, for the row that made it. */
function settle<D extends Fields, M>(h0: Host<D, M>, result: SendResult, plan: Extract<Plan, { kind: 'send' }>, refocus: boolean) {
  const h = (liveHosts.get(h0.s) as Host<D, M> | undefined) ?? h0;
  const { ctx, s, edits } = h;
  s.saving = false;
  if (result.ok) {
    ctx.announce(plan.said);
    if (edits.current === s) { finish(h, refocus ? plan.focusKey ?? h.button : undefined); } else { edits.forget(s); h.rerender(); }
    return;
  }
  if (result.skipped) { edits.keep(s); s.error = ''; h.paint(); return; }
  if (result.code === 'gone') {
    // Deleted elsewhere: a delete got what it wanted, words typed into it wait as a new item.
    ctx.announce(result.message);
    if (!('action' in plan.mutation && plan.mutation.action === 'delete') && keepWords(h)) { return; }
    if (edits.current === s) { finish(h); } else { edits.forget(s); h.rerender(); }
    return;
  }
  edits.keep(s);
  // Stale: the text typed stays, and the next Enter saves it over the newer version (once this has been drawn: `told`).
  s.stale = false; s.refused = result.code === 'stale';
  s.error = s.refused ? `${result.message} Enter saves yours over it, Escape keeps theirs.` : result.message;
  ctx.announce(s.error);
  h.paint();
}

/** Enter, or the focus leaving the row: one write when there is something valid to write. */
export async function commit<D extends Fields, M>(h: Host<D, M>, how: 'enter' | 'leave') {
  const { edits, s, ctx } = h;
  if (edits.current !== s || s.saving) { return; }
  // Over a newer version that is still being read: the save waits for it, then is planned on it.
  if (s.stale && ctx.state.behind) { s.saving = true; s.error = ''; h.paint(); await ctx.state.caughtUp(); s.saving = false; }
  const plan = h.plan(how);
  // Left while it waited: only a write is still of use, and words that cannot be written wait for the next opening.
  if (edits.current !== s && plan.kind !== 'send') { if (plan.kind === 'invalid') { edits.keep(s); } else if (plan.kind !== 'gone' || !keepWords(h)) { edits.forget(s); } return; }
  s.error = ''; s.refused = false;
  switch (plan.kind) {
    case 'none': finish(h, how === 'enter' ? h.button : undefined); return;
    case 'gone': if (!keepWords(h)) { ctx.report('That item is gone.'); finish(h); } return;
    case 'empty':
      // Leaving a new item with nothing in it drops it; Enter on a stored item that was emptied asks for text or Delete.
      if (how === 'leave' || s.key.includes(':new')) { finish(h, how === 'enter' ? h.button : undefined); } else { s.error = h.emptyMessage ?? 'Type something, or use Delete.'; h.paint(); }
      return;
    case 'invalid': s.error = plan.message; h.paint(); return;
    case 'send': break;
  }
  s.saving = true;
  h.paint();
  await idle(ctx);
  settle(h, await ctx.send(plan.mutation), plan, how === 'enter');
}

/** Delete, after its second press. */
async function remove<D extends Fields, M>(h: Host<D, M>, mutation: Mutation, focusKey: string) {
  const { s, ctx } = h;
  s.saving = true; s.error = '';
  h.paint();
  await idle(ctx);
  settle(h, await ctx.send(mutation), { kind: 'send', mutation, said: 'Deleted.', focusKey }, !!focusKey);
}

/** An armed delete forgets itself after this long (as CalMind's does), whatever the pointer or the keyboard did. */
const ARMED_MS = 2500;
const armedFor = new WeakMap<object, ReturnType<typeof setTimeout>>();
/** Forgets the first press after ARMED_MS, on the row that is on the page then (not the one the press was made on); a write still running waits. */
function disarmLater<D extends Fields, M>(h: Host<D, M>) {
  const { s } = h;
  clearTimeout(armedFor.get(s));
  armedFor.set(s, setTimeout(() => {
    if (!s.confirm) { return; }
    if (s.saving) { disarmLater(h); return; }
    unpress((liveHosts.get(s) as Host<D, M> | undefined) ?? h, false);
  }, ARMED_MS));
}

/**
 * The rule of the delete control: the first press asks, the second deletes. `focusKey` is where the keyboard goes afterwards, when
 * the person was on the keyboard (Delete had the focus); a pointer or a finger leaves the focus alone (a field taking it would open a phone's keyboard).
 */
export function press<D extends Fields, M>(h: Host<D, M>, mutation: () => Mutation | null, focusKey: string) {
  const { s } = h;
  if (h.edits.current !== s || s.saving) { return; }
  if (!s.confirm) { s.confirm = true; h.paint(); disarmLater(h); return; }
  // A delete that does not go through leaves the icon red; it forgets itself like any other first press.
  disarmLater(h);
  const m = mutation();
  const keyboard = isWeb && typeof document !== 'undefined' && !!h.root()?.querySelector('.ip-del-pair')?.contains(document.activeElement);
  if (m) { void remove(h, m, keyboard ? focusKey : ''); } else { finish(h); }
}

export function unpress<D extends Fields, M>(h: Host<D, M>, refocus: boolean) {
  clearTimeout(armedFor.get(h.s));
  if (!h.s.confirm) { return; }
  h.s.confirm = false;
  h.paint();
  if (refocus) { h.root()?.querySelector<HTMLElement>('[data-ip=text]')?.focus({ preventScroll: true }); }
}

// ---- the row's keyboard and focus ----------------------------------------------------------------------------

export type RowHooks = {
  commit(how: 'enter' | 'leave'): void;
  cancel(): void;
  /** The focus leaving the Delete pair, or the time running out: the first press is forgotten. `refocus` returns the keyboard to the field. */
  unpress(refocus: boolean): void;
  /** Alt+Up and Alt+Down in a field. */
  alt?(direction: -1 | 1): void;
};

export type Row = {
  /** Spread on the row's root (web: focus leaving, Escape from any control, a press that keeps the focus in the field). */
  props: Record<string, unknown>;
  /** For a field of the row: Enter, Escape, Alt+Up/Down. */
  key(event: { key: string; altKey?: boolean; isComposing?: boolean; repeat?: boolean; preventDefault?(): void; stopPropagation?(): void }): void;
  /** Native: the field lost the focus (there is no related target there: it is the row being left). */
  blurred(): void;
};

/** Wires one row that is being edited. The hooks may change every render; the row always uses the latest. */
export function useRow(hooks: RowHooks, root: React.RefObject<unknown>): Row {
  const live = useRef(hooks);
  live.current = hooks;
  const key: Row['key'] = event => {
    const h = live.current;
    if (event.key === 'Escape') { event.preventDefault?.(); event.stopPropagation?.(); h.cancel(); return; }
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && h.alt) { event.preventDefault?.(); h.alt(event.key === 'ArrowDown' ? 1 : -1); return; }
    // A key held down is one press: its repeats never answer a refusal that came meanwhile.
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault?.(); if (!event.repeat) { h.commit('enter'); } }
  };
  if (!isWeb) {
    return { props: {}, key, blurred: () => { setTimeout(() => live.current.commit('leave'), 0); } };
  }
  const props = {
    onKeyDown: (e: any) => { if (e.key === 'Escape') { key({ key: 'Escape', preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() }); } },
    // The pointer never takes the focus out of the field when it presses a button or the padding of the row, so a press on Delete, on a handle or on the block itself is not "leaving".
    onMouseDown: (e: any) => { if (!(e.target as HTMLElement).closest('input,select,textarea,label,option')) { e.preventDefault(); } },
    onBlur: (e: any) => {
      const el = root.current as HTMLElement | null;
      if (isReleasing() || !el || !el.isConnected) { return; }
      const to = e.nativeEvent?.relatedTarget as Node | null;
      // Another field or control of the same row keeps the row open (leaving Delete for one of them forgets the first press, so a stray Enter
      // later does not delete). So does the window losing the focus: it comes back to the field.
      if (to && el.contains(to)) {
        if ((e.target as Element).closest('.ip-del-pair') && !(to as Element).closest('.ip-del-pair')) { live.current.unpress(false); }
        return;
      }
      if (!document.hasFocus()) { return; }
      live.current.commit('leave');
    },
  };
  return { props, key, blurred: () => {} };
}

// ---- the controls ------------------------------------------------------------------------------------------

/**
 * The text field of a row being edited. `className` is the host's (day-task-title, day-cell-input): its style sizes the field like the
 * text it replaces. `focus` puts the caret at the end of the field once, as the row is drawn.
 */
export function InField({ name, value, className, style, onInput, row, saving, focus, onFocused, keyShortcuts, inputRef, step }: {
  name: string; value: string; className?: string; style?: StyleProp<TextStyle>; onInput(text: string): void; row: Row; saving: boolean;
  focus?: boolean; onFocused?(): void; keyShortcuts?: string; inputRef?: React.RefObject<TextInput | null>; step?: TextStep;
}) {
  const own = useRef<TextInput | null>(null);
  const ref = inputRef ?? own;
  useLayoutEffect(() => {
    if (!focus) { return; }
    onFocused?.();
    const field = ref.current as unknown as (TextInput & HTMLInputElement) | null;
    field?.focus();
    if (isWeb && field && typeof field.setSelectionRange === 'function') { const end = field.value.length; field.setSelectionRange(end, end); }
  });
  return (
    <TextInput
      ref={ref}
      step={step}
      value={value}
      onChangeText={onInput}
      aria-label={name}
      autoComplete="off"
      autoCapitalize="sentences"
      autoCorrect={false}
      spellCheck={false}
      enterKeyHint="done"
      blurOnSubmit={false}
      editable={!saving}
      onKeyPress={(e: any) => { if (isWeb) { row.key({ key: e.key ?? e.nativeEvent?.key, altKey: e.altKey, isComposing: e.nativeEvent?.isComposing, repeat: e.nativeEvent?.repeat, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation?.() }); } else if (e.nativeEvent?.key === 'Escape') { row.key({ key: 'Escape' }); } }}
      onSubmitEditing={() => { if (!isWeb) { row.key({ key: 'Enter' }); } }}
      onBlur={() => row.blurred()}
      {...(isWeb ? { dataSet: data({ ip: 'text' }), 'aria-keyshortcuts': keyShortcuts } as object : {})}
      style={[cls('ip-input', className), s.field, saving && s.readOnly, style] as any}
    />
  );
}

/** The character counter of a row ("14 / 36"); empty text hides it. */
export function InCount({ text, over, style }: { text: string; over: boolean; style?: StyleProp<TextStyle> }) {
  return <Txt className="ip-count" data={{ ip: 'count', over: String(over) }} aria-hidden style={[s.count, over && { color: badColor() }, !text && s.gone, style]}>{text}</Txt>;
}

/** Why the row did not save. Always on the page (a status region), hidden while empty. */
export function InError({ message, style }: { message: string; style?: StyleProp<TextStyle> }) {
  return <Txt className="ip-error" data={{ ip: 'error' }} role="status" aria-live="polite" style={[s.error, { color: badColor() }, style, !message && s.gone]}>{message}</Txt>;
}

/** Delete: the trash icon. The first press turns it red (it is armed, and named Confirm delete); the second deletes. */
export function InDelete({ what, text, confirm, onPress, style }: { what: string; text: string; confirm: boolean; onPress(): void; style?: StyleProp<ViewStyle> }) {
  return (
    <Box className="ip-del-pair" data={{ confirm: confirm || null }} style={s.delPair}>
      <Btn className="ip-del" data={{ ip: 'del', writes: true }} label={confirm ? 'Confirm delete' : `Delete ${fieldName(what, text)}`} onPress={onPress}
        style={[s.del, confirm && s.armed, style]}>
        <Icon name="trash" color={confirm ? '#ffffff' : T.dim} />
      </Btn>
    </Box>
  );
}

export const inlineStyles = themed(() => StyleSheet.create({
  field: {
    flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 48, margin: 0, padding: 0, color: T.text, fontFamily: FONT, fontSize: 14, textAlign: 'left',
    ...Platform.select({ web: { outlineStyle: 'none', boxShadow: `inset 0 -1.5px 0 ${T.accent}`, userSelect: 'text' } as object, default: { borderBottomWidth: 1.5, borderBottomColor: T.accent } }),
  },
  readOnly: { opacity: 0.7 },
  count: { flexShrink: 0, fontSize: 11, lineHeight: 14, color: T.dim, ...Platform.select({ web: { whiteSpace: 'nowrap' } as object, default: {} }) },
  gone: { display: 'none' },
  error: { flexGrow: 1, flexShrink: 0, flexBasis: '100%', ...({ order: 10 } as object), margin: 0, fontSize: 12, lineHeight: 16, ...Platform.select({ web: { overflowWrap: 'anywhere' } as object, default: {} }) },
  delPair: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  del: { position: 'relative', flexShrink: 0, alignItems: 'center', justifyContent: 'center', minWidth: 24, height: 24, paddingHorizontal: 4, borderRadius: 999 },
  armed: { backgroundColor: ARMED_RED },
}));
const s = inlineStyles;
