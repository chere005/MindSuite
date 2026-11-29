import { arrangePriorities } from './priorities';
import { CAPS, type ListId, type Priority, type Scope, type Task } from './model';

/**
 * Drag to reorder priorities and to-dos (#135, the owner 2026-11-29). The pointer half is app/panels/RowDrag.ts; what a drop means is here.
 *
 * The rule is the suite's sortable rule (CalMind's rowdrag `destFor`, shared by MealMind): the dragged row's DISPLACED midpoint (its home plus
 * the pointer's whole travel, so where it was grabbed cancels out) is compared with every other row's midpoint, and the number of rows it has
 * passed is its new index. Crossing a row's centre is what swaps with it, whatever the rows' heights. Order itself stays PlanMind's own: a
 * to-do's server-maintained `pos` (moveTodo, spec 6.1) and a priority's line in each list (movePriorities), both revision-checked under the
 * store's lock. The suite's fractional `ord` keys exist for per-record sync merging, which one locked store does not need.
 */

/** The index the dragged row lands on (`from` when it has not passed a neighbour's centre). `mids` are the rows' midpoints in drawn order, the dragged row's home among them. */
export function dropIndex(mids: readonly number[], from: number, travel: number): number {
  const home = mids[from];
  if (home === undefined || !Number.isFinite(travel)) { return from; }
  // A hair of bias the way the drag is heading, so an exact tie of centres resolves that way instead of on the knife edge.
  const centre = home + travel + (travel > 0 ? 0.5 : travel < 0 ? -0.5 : 0);
  let passed = 0;
  mids.forEach((mid, j) => { if (j !== from && mid < centre) { passed++; } });
  return passed;
}

/** The ids of one (scope, date) bucket of to-dos in the server's order (pos, then id): every to-do of it, done or not, whatever the viewer sees. */
export function todoBucket(tasks: readonly Task[], scope: Scope, date: string): string[] {
  return tasks
    .filter(t => t.scope === scope && t.date === date)
    .sort((a, b) => a.pos - b.pos || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(t => t.id);
}

/**
 * moveTodo's `before` for a drop (spec 9: "the neighbour id from the full bucket, not the filtered view"). `shown` are the ids that can be
 * dragged among, in drawn order (a view may leave rows of the bucket out); `to` is the dragged row's new index in it. Landing above a shown
 * row is "before" that row; landing below the last shown row is before whatever follows that row in the whole bucket, so rows the view does
 * not show keep their place relative to it. Undefined when the drop moves nothing.
 */
export function todoBefore(shown: readonly string[], bucket: readonly string[], id: string, to: number): string | null | undefined {
  const from = shown.indexOf(id);
  if (from < 0 || to === from || !Number.isInteger(to) || to < 0 || to >= shown.length) { return undefined; }
  const rest = shown.filter(x => x !== id);
  if (to < rest.length) { return rest[to]; }
  const all = bucket.filter(x => x !== id), at = all.indexOf(rest[rest.length - 1]);
  return at < 0 ? null : all[at + 1] ?? null;
}

/** The next to-do in the bucket's order when `id` goes `direction` (-1 up, 1 down) among `shown`: moveTodo's `before`, or undefined at an end. Alt+Up and Alt+Down. */
export function todoStep(shown: readonly string[], bucket: readonly string[], id: string, direction: -1 | 1): string | null | undefined {
  const from = shown.indexOf(id);
  return from < 0 ? undefined : todoBefore(shown, bucket, id, from + direction);
}

/**
 * Where a to-do sits once `before` is applied, as a `pos` that keeps the server's order (a prediction for the screen; the server's reply
 * replaces it with the integer it chose). Null when it is already there.
 */
export function predictTodoPos(tasks: readonly Task[], id: string, before: string | null): number | null {
  const task = tasks.find(t => t.id === id);
  if (!task) { return null; }
  const bucket = todoBucket(tasks, task.scope, task.date);
  const others = bucket.filter(x => x !== id);
  const at = before === null ? others.length : others.indexOf(before);
  if (at < 0) { return null; }
  const placed = [...others.slice(0, at), id, ...others.slice(at)];
  if (placed.every((x, i) => x === bucket[i])) { return null; }
  const pos = (x: string | undefined) => tasks.find(t => t.id === x)?.pos;
  const low = at > 0 ? pos(others[at - 1])! : 0;
  const high = at < others.length ? pos(others[at])! : low + 2 * CAPS.posGap;
  return (low + high) / 2;
}

export type PriorityMoves = { listId: ListId; moves: { id: string; revision: number; slot: number }[] };

/**
 * The movePriorities write for a priority dragged (or stepped) to `toLine` in the lists it is moved in: one list for a cell in one lane, both
 * lists for a linked priority drawn as one cell across both lanes, so it stays one cell. Null when nothing moves. The first list is the write's
 * own; the second rides in `also`, all or nothing.
 */
export function priorityMoves(items: readonly Priority[], date: string, listIds: readonly ListId[], id: string, toLine: number): { date: string; listId: ListId; moves: PriorityMoves['moves']; also?: PriorityMoves } | null {
  const batches = listIds.map(listId => ({ listId, moves: arrangePriorities(items, date, listId, id, toLine) })).filter(b => b.moves.length > 0);
  if (!batches.length) { return null; }
  const [first, second] = batches;
  return { date, listId: first.listId, moves: first.moves, ...(second ? { also: second } : {}) };
}
