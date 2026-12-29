import { randomUUID } from 'expo-crypto';
import { dayLabel, type RhythmGroupKey, type Session } from '@planmind/core';
import { isWeb } from '../config';
import { anew } from '../inplace/anew';
import { quote, unsentRest, type Fields, type Held } from '../inplace/session';
import { lifecycle } from '../lifecycle';
import { clearPickerWords, newListAdd, nothingTyped, pickerWords, type ChoreAdd, type ChoreEdit, type ListAdd, type ListEdit } from '../picker/words';
import type { Draft } from '../state';
import type { PanelContext } from '../store';
import { createKeeper, type Holder, type Taken } from '../unsent/keeper';
import { createVault } from '../unsent/vault';
import { dayAdd, edits as dayEdits, unsentAdd as dayUnsentAdd, type DayFields, type DayMeta } from './day/edits';
import { adds as periodAdds, edits as periodEdits, unsent as periodUnsent } from './week/edits';
import { orphanDrafts, unsavedDrafts } from './week/noteDraft';

/**
 * Whether any view holds words that were not sent, whichever view is on screen. Every store asked here lives at module level and outlives
 * its panel: the Week's and Month's add boxes and edits (PeriodTodos), the Day's add field and edits, the note drafts (ctx.drafts) and the names typed
 * into the list manager and the chore editor (picker/words.ts). The
 * shell registers this once for the whole session (ui.unsent), as the DOM app's PANELS loop did, so a new release never reloads over them and
 * leaving the page asks, also from another view or the Chores page. `holdersOf` keeps the same stores on the device: a new one goes in both.
 */
export function heldWords(ctx: PanelContext): boolean {
  return periodUnsent() || dayEdits.unsent || dayUnsentAdd()
    || unsavedDrafts(ctx.drafts, ctx.session.notes, new Set(ctx.lists.map(l => l.id))).length > 0 || pickerHeld(ctx);
}

const listEdited = (ctx: PanelContext) => { const e = pickerWords.listEdit, list = e && ctx.lists.find(l => l.id === e.id); return !!e && (list ? !nothingTyped(e, list) : e.name.trim() !== e.was); };
const choreEdited = (ctx: PanelContext) => { const e = pickerWords.choreEdit, rule = e && ctx.session.chores.find(c => c.id === e.id); return !!e && (rule ? !nothingTyped(e, { name: rule.title, revision: rule.revision }) : e.name.trim() !== e.was); };
const pickerHeld = (ctx: PanelContext) => pickerWords.listAdd.name.trim() !== '' || [...pickerWords.choreAdds.values()].some(a => a.title.trim() !== '') || listEdited(ctx) || choreEdited(ctx);

/** The words of a note whose list was deleted join the person's own note of the same day, week or month, unsaved. False when they are there already. */
function moveNote(ctx: PanelContext, key: string, text: string): boolean {
  const [scope, date, , field] = key.split(':'), own = [scope, date, ctx.me, field].join(':');
  const note = ctx.session.notes.find(n => n.key === own), held = ctx.drafts.get(own), draft = held && held.text !== note?.text ? held : undefined, now = draft?.text ?? note?.text ?? '';
  if (text.trim() === '' || `\n${now}\n`.includes(`\n${text}\n`)) { return false; }
  ctx.drafts.set(own, { text: now === '' ? text : `${now}\n${text}`, revision: draft?.revision ?? note?.revision ?? 0 });
  return true;
}
/**
 * Words whose item or list was deleted on another device: an edit becomes a new item where it stood, a note's text joins the person's own note. The shell
 * asks after every change that arrives, before the panels are drawn. Returns what to tell the person.
 */
export function rescueWords(ctx: PanelContext): string[] {
  const said: string[] = [], lists = new Set(ctx.lists.map(l => l.id)), make = <D extends Fields, M>(h: Held<D, M>) => anew(ctx, h);
  for (const key of orphanDrafts(ctx.drafts.keys(), lists)) {
    const text = ctx.drafts.get(key)!.text;
    ctx.drafts.delete(key);
    if (moveNote(ctx, key, text)) { said.push(`${quote(text)} is in your own note now (its list was deleted)`); }
  }
  const lost = (kind: string, meta: { id: string; stored: boolean; owners: readonly string[] }) => meta.stored ? !recordOf(ctx.session, kind, meta.id) : !meta.owners.some(o => lists.has(o));
  // A new priority whose line someone else took meanwhile would be hidden under theirs.
  const covered = (h: Held<DayFields, DayMeta>) => h.meta.kind === 'priority' && !h.meta.stored && !recordOf(ctx.session, 'priority', h.meta.id)
    && ctx.session.priorities.some(p => p.date === h.scope && p.slots[h.meta.listId] === h.meta.line);
  const gone = [...dayEdits.sweep(h => lost(h.meta.kind, h.meta), make).map(h => ({ text: h.draft.text, at: shortDate(h.scope) })),
    ...periodEdits.sweep(h => lost('todo', h.meta), make).map(h => ({ text: h.draft.text, at: placeOf(h.scope) }))];
  for (const { text, at } of gone) { said.push(`${quote(text)} (${at}) is a new one now, its item was deleted: Enter adds it, Escape drops it`); }
  for (const h of dayEdits.sweep(covered, make)) { said.push(`${quote(h.draft.text)} (${shortDate(h.scope)}) is not saved yet, and moved: its line was taken`); }
  // Names typed for a list or chore that is gone are offered as a new one's; a row merely open goes with it. One whose write is in flight waits for its answer.
  const e = pickerWords.listEdit, c = pickerWords.choreEdit;
  if (e && !e.saving && !lists.has(e.id)) {
    if (e.name.trim() === e.was || e.name.trim() === '') { pickerWords.listEdit = null; }
    else if (pickerWords.listAdd.name.trim() === '') { pickerWords.listEdit = null; pickerWords.listAdd = { ...newListAdd(e.color), name: e.name }; }
  }
  if (c && !c.saving && !ctx.session.chores.some(r => r.id === c.id)) {
    if (c.name.trim() === c.was || c.name.trim() === '') { pickerWords.choreEdit = null; }
    else if (!pickerWords.choreAdds.get('weekly')?.title.trim()) { pickerWords.choreEdit = null; pickerWords.choreAdds.set('weekly', { title: c.name, id: randomUUID(), idTitle: '' }); }
  }
  return said;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const shortDate = (date: string) => dayLabel(date, { month: 'short', day: 'numeric' });
const placeOf = (scope: string) => { const [kind, date] = scope.split(':'); return place(kind!, date!); };
const place = (scope: string, date: string) => scope === 'week' ? `week of ${shortDate(date)}` : scope === 'month' ? dayLabel(date, { month: 'long' }) : shortDate(date);

/** The record an edit was of, as its fields read now; null when there is none. */
function recordOf(data: Session, kind: string, id: string): { fields: Partial<DayFields>; revision: number } | null {
  if (kind === 'priority') { const p = data.priorities.find(r => r.id === id); return p ? { fields: { text: p.text }, revision: p.revision } : null; }
  if (kind === 'event') { const e = data.events.find(r => r.id === id); return e ? { fields: { text: e.text, start: e.start, length: e.length }, revision: e.revision } : null; }
  const t = data.tasks.find(r => r.id === id);
  return t ? { fields: { text: t.title, date: t.date }, revision: t.revision } : null;
}

/** Everything that holds unsent words. `said` is told of each one that came back, in words for the person. */
export function holdersOf(ctx: PanelContext, said: (what: string) => void): Holder[] {
  const data = () => ctx.session;
  /**
   * An edit that is what its record says now was saved after all. A new item that is stored under its id went through without its answer: what was typed
   * after is an edit of it. An edit of an item that is no more is taken as it is: `rescueWords` makes it a new item.
   */
  const takeEdit = <D extends Fields, M extends { id: string; stored: boolean; revision: number }>(edits: { take(h: Held<D, M>): boolean }, entry: unknown, kindOf: (h: Held<D, M>) => string, where: (h: Held<D, M>) => string): boolean => {
    if (!isRecord(entry) || typeof entry.key !== 'string' || typeof entry.scope !== 'string' || !isRecord(entry.meta) || !isRecord(entry.base) || !isRecord(entry.draft) || typeof entry.draft.text !== 'string' || typeof entry.meta.id !== 'string' || !Array.isArray(entry.meta.owners)) { return false; }
    let h = entry as unknown as Held<D, M>;
    const kind = kindOf(h), record = recordOf(data(), kind, h.meta.id), text = String((h.draft as Fields).text);
    if (record && Object.entries(record.fields).every(([name, value]) => (name === 'text' ? text.trim() : (h.draft as Fields)[name]) === value)) { return true; }
    if (h.meta.stored && !record) {
      return text.trim() === '' || text.trim() === String((h.base as Fields).text).trim() || edits.take(h);
    } else if (record && !h.meta.stored) {
      if (text.trim() === '') { return true; }
      // Nobody touched it since: an edit of what is there. Otherwise it is opened as one that clashes.
      h = { ...h, key: `${h.key.startsWith('wm:') ? 'wm:' : ''}${kind}:${h.meta.id}`, base: record.revision === 1 ? { ...h.base, ...record.fields } : h.base, meta: { ...h.meta, stored: true, revision: 1 } };
    }
    if (!edits.take(h)) { return false; }
    said(`${quote(text)} (${where(h)})`);
    return true;
  };
  const numbered = (all: unknown[]) => Object.fromEntries(all.map((h, i) => [String(i), h]));
  /** An add box: its words and the id a retried add is made with again. */
  const takeAdd = (box: { title: string; id: string }, entry: unknown, where: string): boolean => {
    if (!isRecord(entry) || typeof entry.title !== 'string' || typeof entry.id !== 'string') { return false; }
    // The add went through without its answer: only what was typed after it is still to add.
    const there = data().tasks.find(t => t.id === entry.id), title = there ? unsentRest(entry.title, there.title) : entry.title;
    if (title === '' || box.title === title) { return true; }
    if (box.title.trim() !== '') { return false; }
    box.title = title; box.id = there ? randomUUID() : entry.id;
    said(`${quote(title)} (${where})`);
    return true;
  };
  return [
    {
      name: 'notes',
      held: () => Object.fromEntries(unsavedDrafts(ctx.drafts, data().notes, new Set(ctx.lists.map(l => l.id))).map(key => [key, { ...ctx.drafts.get(key)! }])),
      take(key, entry) {
        const [scope, date, list] = key.split(':');
        if (!scope || !date || !list || !isRecord(entry) || typeof entry.text !== 'string' || typeof entry.revision !== 'number') { return false; }
        const draft = entry as Draft, was = ctx.drafts.get(key);
        if (draft.text === (data().notes.find(n => n.key === key)?.text ?? '') || was?.text === draft.text) { return true; }
        if (was) { return false; }
        ctx.drafts.set(key, { text: draft.text, revision: draft.revision });
        if (ctx.lists.some(l => l.id === list)) { said(`${quote(draft.text)} (${place(scope, date)})`); } // otherwise `rescueWords` moves it and says so
        return true;
      },
    },
    { name: 'dayAdd', held: () => dayUnsentAdd() ? { add: { title: dayAdd.title, id: dayAdd.id } } : {}, take: (_key, entry) => takeAdd(dayAdd, entry, 'new to-do') },
    {
      name: 'dayEdits', held: () => numbered(dayEdits.held()),
      take: (_key, entry) => takeEdit<DayFields, DayMeta>(dayEdits, entry, h => h.meta.kind, h => shortDate(h.scope)),
    },
    {
      name: 'periodAdds',
      held: () => Object.fromEntries([...periodAdds].filter(([, add]) => add.title.trim() !== '').map(([key, { title, id }]) => [key, { title, id }])),
      take(key, entry) {
        const [scope, date] = key.split(':');
        if (!scope || !date) { return false; }
        let box = periodAdds.get(key);
        if (!box) { box = { title: '', id: randomUUID(), refocus: false }; periodAdds.set(key, box); }
        return takeAdd(box, entry, place(scope, date));
      },
    },
    {
      name: 'periodEdits', held: () => numbered(periodEdits.held()),
      take: (_key, entry) => takeEdit(periodEdits, entry, () => 'todo', h => placeOf(h.scope)),
    },
    {
      name: 'listNames',
      held: () => ({ ...(pickerWords.listAdd.name.trim() !== '' ? { add: { ...pickerWords.listAdd } } : {}), ...(listEdited(ctx) ? { edit: { ...pickerWords.listEdit! } } : {}) }),
      take(key, entry) {
        if (!isRecord(entry) || typeof entry.name !== 'string' || typeof entry.id !== 'string') { return false; }
        const list = ctx.lists.find(l => l.id === entry.id), box = pickerWords.listAdd, was = typeof entry.was === 'string' ? entry.was : '';
        if (key === 'edit' && !list && entry.name.trim() === was) { return true; }
        if (list?.name === entry.name.trim() && list.color === entry.color) { return true; }
        // A name typed over a list that is gone is offered as a new list's.
        if (key === 'edit' && list) {
          if (typeof entry.revision !== 'number' || pickerWords.listEdit) { return false; }
          pickerWords.listEdit = { ...entry as ListEdit, was, error: '', stale: false, refused: false, saving: false };
        } else {
          if (box.name.trim() !== '') { return box.name === entry.name; }
          pickerWords.listAdd = key === 'add' && !list ? { ...entry as ListAdd } : { ...newListAdd(entry.color as ListAdd['color']), name: entry.name };
        }
        said(`${quote(entry.name)} (in Manage lists)`);
        return true;
      },
    },
    {
      name: 'choreNames',
      held: () => ({ ...Object.fromEntries([...pickerWords.choreAdds].filter(([, a]) => a.title.trim() !== '').map(([group, a]) => [`add:${group}`, { ...a }])), ...(choreEdited(ctx) ? { edit: { ...pickerWords.choreEdit! } } : {}) }),
      take(key, entry) {
        if (!isRecord(entry) || typeof entry.id !== 'string') { return false; }
        const rule = data().chores.find(r => r.id === entry.id), title = key === 'edit' ? entry.name : entry.title, was = typeof entry.was === 'string' ? entry.was : '';
        if (typeof title !== 'string') { return false; }
        if (rule?.title === title.trim() || (key === 'edit' && !rule && title.trim() === was)) { return true; }
        if (key === 'edit' && rule) {
          if (typeof entry.revision !== 'number' || pickerWords.choreEdit) { return false; }
          pickerWords.choreEdit = { ...entry as ChoreEdit, was, error: '', stale: false, refused: false, saving: false };
        } else {
          const group = (key === 'edit' ? 'weekly' : key.slice(4)) as RhythmGroupKey, box = pickerWords.choreAdds.get(group);
          if (box && box.title.trim() !== '') { return box.title === title; }
          pickerWords.choreAdds.set(group, key !== 'edit' && !rule ? { ...entry as ChoreAdd } : { title, id: randomUUID(), idTitle: '' });
        }
        said(`${quote(title)} (in The rhythm)`);
        return true;
      },
    },
  ];
}

/** What the banner says of words that came back: they may be on another day than the one that opens. */
export const backMessage = (all: readonly string[]) => all.length === 0 ? '' : `Not saved yet: ${all.slice(0, 2).join(', ')}${all.length > 2 ? ` and ${all.length - 2} more` : ''}.`;

export const rescueMessage = (said: readonly string[]) => said.length ? `${said.slice(0, 2).join('. ')}${said.length > 2 ? `. And ${said.length - 2} more` : ''}.` : '';

export type Unsent = { stop(): void };
let lastUser = '';
/** Brings back what an earlier run left unsent and keeps what is typed from now on, until `stop`. Never rejects: without a vault, words live in memory only. */
export async function keepUnsent(ctx: PanelContext, draftKey: string | undefined): Promise<Unsent> {
  if (lastUser && lastUser !== ctx.me) { dayAdd.title = ''; dayAdd.id = randomUUID(); periodAdds.clear(); dayEdits.clear(); periodEdits.clear(); clearPickerWords(); }
  lastUser = ctx.me;
  const vault = createVault(ctx.me, draftKey);
  if (!vault) { return { stop() {} }; }
  let said: string[] = [];
  const keeper = createKeeper(holdersOf(ctx, what => { said.push(what); }), vault);
  const tell = (_taken: Taken[]) => {
    const message = [backMessage(said), rescueMessage(rescueWords(ctx))].filter(Boolean).join(' ');
    said = [];
    if (message) { ctx.report(message); ctx.state.wordsBack(); }
  };
  try { tell(await keeper.restore()); } catch { /* the store refused: asked again in a moment, and nothing is written over it */ }
  keeper.start(tell, () => { ctx.report('This device cannot keep words that are not saved yet: save them before you close PlanMind.'); });
  const flush = () => { void keeper.flush(); };
  const offLife = lifecycle({ visible() {}, hidden: flush, online() {} });
  if (isWeb) { window.addEventListener('beforeunload', flush); window.addEventListener('pagehide', flush); }
  return {
    stop() {
      void keeper.stop();
      offLife();
      if (isWeb) { window.removeEventListener('beforeunload', flush); window.removeEventListener('pagehide', flush); }
    },
  };
}
