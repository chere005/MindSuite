import { randomUUID } from 'expo-crypto';
import { CAPS, type ListId, type Owners } from '@planmind/core';
import type { PanelContext } from '../store';
import type { Fields, Held } from './session';

type Meta = { id: string; stored: boolean; owners: Owners; line: number; revision: number; listId: ListId; viaAdd?: boolean; linked?: unknown };
const isDay = (v: unknown): v is string => /^20\d\d-\d\d-\d\d$/.test(String(v ?? ''));

/**
 * An edit whose item was deleted elsewhere, as a new item with the same words (the owner, 2026-12-28: nothing typed may be lost without a word): it is
 * open on its page as soon as nothing else is, Enter adds it and Escape drops it. It is for the lists that still exist, else for the person here.
 */
export function anew<D extends Fields, M>(ctx: Pick<PanelContext, 'lists' | 'me' | 'session'>, h: Held<D, M>): Held<D, M> {
  const was = h.meta as unknown as Meta, known = was.owners.filter(o => ctx.lists.some(l => l.id === o));
  const owners = (known.length ? known : [ctx.me]) as Owners, listId = owners.includes(was.listId) ? was.listId : owners[0]!;
  const period = h.key.startsWith('wm:'), kind = h.key.split(':')[period ? 1 : 0]!, day = period ? h.scope.slice(h.scope.indexOf(':') + 1) : h.scope;
  // The page it was opened on (one carried over keeps its own older date), or the day it was being given.
  const date = kind === 'todo' && !period && h.draft.date !== h.base.date && isDay(h.draft.date) ? String(h.draft.date) : day;
  let line = Math.max(1, was.line), full = false;
  if (kind === 'priority') {
    const taken = new Set(ctx.session.priorities.filter(p => p.date === date).map(p => p.slots[listId]));
    const free = Array.from({ length: CAPS.prioritySlots }, (_, i) => i + 1).filter(n => !taken.has(n));
    if (!free.includes(line)) { line = free[0] ?? 1; full = !free.length; }
  }
  // A list whose priority lines are all taken has no room to show it: a to-do of that day then.
  const todo = kind === 'todo' || full;
  const key = kind === 'priority' && !full ? `priority:new:${listId}:${line}` : kind === 'event' ? 'event:new' : `${period ? 'wm:' : ''}todo:new:${line}`;
  const dated = 'date' in h.base ? { date: todo ? date : '' } : {};
  return {
    key, scope: period ? h.scope : date, base: { ...h.base, text: '', ...dated },
    draft: { ...h.draft, ...dated },
    meta: { ...was, id: randomUUID(), stored: false, owners, listId: kind === 'priority' && !full ? listId : '', line, ...(full ? { kind: 'todo' } : {}), revision: 0, viaAdd: undefined, linked: undefined } as unknown as M,
  };
}
