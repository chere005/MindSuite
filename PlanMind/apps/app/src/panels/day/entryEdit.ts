import type { Mutation } from '@planmind/core';
import { anew } from '../../inplace/anew';
import { goneMessage, type Session } from '../../inplace/session';
import type { PanelContext } from '../../store';
import { edits, type DayFields, type DayMeta } from './edits';

/**
 * Editing a schedule entry where it stands: the part of the DOM app's inplace/Inline.ts an entry uses (the lists area owns the rows' own
 * Inline). The rule for leaving, the same as everywhere: Enter in the title saves, Escape cancels, the focus going anywhere but the entry's
 * own block saves exactly as Enter would, and an empty new entry is dropped. An entry has no Delete of its own while it is edited (a swipe on
 * a stored entry is its Delete, ScheduleSection) and no counter (the title stops at its limit).
 */
export type DaySession = Session<DayFields, DayMeta>;

/** Said when an entry is opened again with the unsaved text it was left with. */
export const RESTORED = 'Your unsaved changes are back.';
/** The accessible names of an editor's controls: "Edit entry: Dentist". */
export const fieldName = (what: string, text: string) => `${what}${text ? `: ${text}` : ''}`;

/** Resolves when no write is in flight (a save asked for while another runs waits its turn). */
export const idle = (ctx: PanelContext): Promise<void> => ctx.busy ? new Promise(resolve => {
  const off = ctx.state.subscribe(change => { if (change === 'busy' && !ctx.busy) { off(); resolve(); } });
}) : Promise.resolve();

export type Plan =
  /** Nothing differs from what is stored: just close. */
  | { kind: 'none' }
  /** Nothing typed: a new entry is dropped, a stored one keeps what it has. */
  | { kind: 'empty' }
  | { kind: 'invalid'; message: string }
  /** The record is gone (deleted elsewhere): nothing to save into. */
  | { kind: 'gone' }
  | { kind: 'send'; mutation: Mutation; said: string; focusKey?: string };

export type Host = {
  ctx: PanelContext;
  s: DaySession;
  plan(how: 'enter' | 'leave'): Plan;
  /** The entry's own button, to return the keyboard to after Enter or Escape. */
  button: string;
  emptyMessage: string;
};

/** Where the keyboard goes after the redraw that follows a save or Escape: the data-key of a block or button of the schedule. */
let back: string | null = null;
/** Takes the key the focus should go to, once. */
export function takeBack(): string | null { const key = back; back = null; return key; }

/** Ends the edit: the entry goes back to its plain block at the next draw (edits.close draws it). */
export function finish(h: Host, focusKey?: string) {
  back = focusKey || null;
  edits.close(h.s.key);
}

export function cancel(h: Host) {
  if (edits.current !== h.s || h.s.saving) { return; }
  finish(h, h.button);
}

/** The entry was deleted elsewhere: words typed into it are a new entry now, and the page says so. False when there were none. */
function keepWords({ ctx, s }: Host): boolean {
  const next = edits.gone(s, h => anew(ctx, h));
  if (next) { ctx.report(goneMessage(next.draft.text)); }
  return !!next;
}

/** The result of a write, for the entry that made it. */
function settle(h: Host, result: Awaited<ReturnType<PanelContext['send']>>, plan: Extract<Plan, { kind: 'send' }>, refocus: boolean) {
  const { ctx, s } = h;
  s.saving = false;
  if (result.ok) {
    ctx.announce(plan.said);
    if (edits.current === s) { finish(h, refocus ? plan.focusKey ?? h.button : undefined); } else { edits.forget(s); }
    return;
  }
  if (result.skipped) { edits.keep(s); s.error = ''; edits.changed(); return; }
  if (result.code === 'gone') {
    ctx.announce(result.message);
    if (keepWords(h)) { return; }
    if (edits.current === s) { finish(h); } else { edits.forget(s); }
    return;
  }
  edits.keep(s);
  // Stale: the text typed stays, and the next Enter saves it over the newer version (once this has been drawn: `told`).
  s.stale = false; s.refused = result.code === 'stale';
  s.error = s.refused ? `${result.message} Enter saves yours over it, Escape keeps theirs.` : result.message;
  ctx.announce(s.error);
  edits.changed();
}

/** Enter, or the focus leaving the entry: one write when there is something valid to write. */
export async function commit(h: Host, how: 'enter' | 'leave') {
  const { s, ctx } = h;
  if (edits.current !== s || s.saving) { return; }
  // Over a newer version that is still being read: the save waits for it, then is planned on it.
  if (s.stale && ctx.state.behind) { s.saving = true; s.error = ''; edits.changed(); await ctx.state.caughtUp(); s.saving = false; }
  const plan = h.plan(how);
  // Left while it waited: only a write is still of use, and words that cannot be written wait for the next opening.
  if (edits.current !== s && plan.kind !== 'send') { if (plan.kind === 'invalid') { edits.keep(s); } else if (plan.kind !== 'gone' || !keepWords(h)) { edits.forget(s); } return; }
  s.error = ''; s.refused = false;
  switch (plan.kind) {
    case 'none': finish(h, how === 'enter' ? h.button : undefined); return;
    case 'gone': if (!keepWords(h)) { ctx.report('That item is gone.'); finish(h); } return;
    case 'empty':
      // Leaving a new entry with nothing in it drops it; Enter on a stored one that was emptied asks for words.
      if (how === 'leave' || s.key.includes(':new')) { finish(h, how === 'enter' ? h.button : undefined); } else { s.error = h.emptyMessage; edits.changed(); }
      return;
    case 'invalid': s.error = plan.message; edits.changed(); return;
    case 'send': break;
  }
  s.saving = true;
  edits.changed();
  await idle(ctx);
  settle(h, await ctx.send(plan.mutation), plan, how === 'enter');
}
