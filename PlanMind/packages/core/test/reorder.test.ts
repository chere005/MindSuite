import { describe, it, expect } from 'vitest';
import type { Priority, Snapshot, Task } from '../src/model';
import { dropIndex, predictTodoPos, priorityMoves, todoBefore, todoBucket, todoStep } from '../src/reorder';
import { mutationKeys, predict, predictable } from '../src/optimistic';

// Drag to reorder priorities and to-dos (#135): the suite's sortable rule, moveTodo's neighbour from the whole bucket, and the
// movePriorities write for one list or a linked cell's two, with the screen's prediction of both.
const DAY = '2026-10-30';
const stamp = { ak: 'a', createdBy: 'alex', updatedBy: 'alex', createdAt: '', updatedAt: '' };
const task = (id: string, pos: number, over: Partial<Task> = {}): Task => ({ id, scope: 'day', date: DAY, owners: ['alex'], title: id, done: false, pos, revision: 1, ...stamp, ...over });
const pr = (id: string, slots: Record<string, number>, revision = 1): Priority => ({ id, date: DAY, owners: Object.keys(slots).sort(), slots, text: id, revision, ...stamp });
const data = (tasks: Task[], priorities: Priority[] = []) => ({ tasks, priorities, events: [], choreMarks: [] }) as Pick<Snapshot, 'tasks' | 'events' | 'choreMarks' | 'priorities'>;

describe('dropIndex: the displaced centre passes neighbours\' centres', () => {
  const mids = [10, 30, 50, 70];
  it('stays home until a neighbour\'s centre is crossed', () => {
    expect(dropIndex(mids, 1, 0)).toBe(1);
    expect(dropIndex(mids, 1, 19)).toBe(1);
    expect(dropIndex(mids, 1, -19)).toBe(1);
  });
  it('moves down and up by the rows passed, and clamps at the ends', () => {
    expect(dropIndex(mids, 1, 21)).toBe(2);
    expect(dropIndex(mids, 1, 41)).toBe(3);
    expect(dropIndex(mids, 1, 500)).toBe(3);
    expect(dropIndex(mids, 2, -21)).toBe(1);
    expect(dropIndex(mids, 2, -500)).toBe(0);
  });
  it('a tie of centres resolves the way the drag is heading', () => {
    expect(dropIndex(mids, 1, 20)).toBe(2);
    expect(dropIndex(mids, 2, -20)).toBe(1);
  });
  it('uneven heights: only centres count', () => {
    expect(dropIndex([10, 20, 120], 0, 15)).toBe(1);
    expect(dropIndex([10, 20, 120], 0, 109)).toBe(1);
    expect(dropIndex([10, 20, 120], 0, 111)).toBe(2);
  });
  it('a bad travel or index is no move', () => {
    expect(dropIndex(mids, 1, NaN)).toBe(1);
    expect(dropIndex(mids, 9, 40)).toBe(9);
  });
});

describe('todoBucket and todoBefore', () => {
  const tasks = [task('c', 3072), task('a', 1024), task('b', 2048), task('x', 1024, { date: '2026-10-31' }), task('w', 1024, { scope: 'week', date: '2026-10-26' }), task('d', 2048)];
  it('the bucket is every to-do of (scope, date) in pos then id order', () => {
    expect(todoBucket(tasks, 'day', DAY)).toEqual(['a', 'b', 'd', 'c']);
    expect(todoBucket(tasks, 'week', '2026-10-26')).toEqual(['w']);
  });
  const bucket = ['a', 'b', 'd', 'c', 'e'];
  it('landing above a shown row is before it', () => {
    expect(todoBefore(['a', 'b', 'c'], bucket, 'c', 0)).toBe('a');
    expect(todoBefore(['a', 'b', 'c'], bucket, 'a', 1)).toBe('c');
    expect(todoBefore(['a', 'b', 'c'], bucket, 'c', 1)).toBe('b');
  });
  it('below the last shown row is before what follows it in the whole bucket, else the end', () => {
    expect(todoBefore(['a', 'b', 'c'], bucket, 'a', 2)).toBe('e');
    expect(todoBefore(['a', 'b', 'e'], bucket, 'a', 2)).toBe(null);
    // A hidden row between two shown ones keeps its place after the shown row it followed.
    expect(todoBefore(['a', 'b', 'c'], bucket, 'c', 1)).toBe('b');
  });
  it('no move: the same index, a row not shown, an index out of range', () => {
    expect(todoBefore(['a', 'b'], bucket, 'a', 0)).toBeUndefined();
    expect(todoBefore(['a', 'b'], bucket, 'z', 0)).toBeUndefined();
    expect(todoBefore(['a', 'b'], bucket, 'a', 2)).toBeUndefined();
    expect(todoBefore(['a', 'b'], bucket, 'a', -1)).toBeUndefined();
  });
  it('todoStep: one up or down, nothing past an end', () => {
    expect(todoStep(['a', 'b', 'c'], bucket, 'b', -1)).toBe('a');
    expect(todoStep(['a', 'b', 'c'], bucket, 'b', 1)).toBe('e');
    expect(todoStep(['a', 'b', 'c'], bucket, 'a', -1)).toBeUndefined();
    expect(todoStep(['a', 'b', 'c'], bucket, 'c', 1)).toBeUndefined();
  });
});

describe('predictTodoPos: the order the server will give', () => {
  const tasks = [task('a', 1024), task('b', 2048), task('c', 3072)];
  const order = (list: Task[]) => todoBucket(list, 'day', DAY);
  const apply = (id: string, before: string | null) => tasks.map(t => (t.id === id ? { ...t, pos: predictTodoPos(tasks, id, before)! } : t));
  it('between neighbours, at the top, at the end', () => {
    expect(order(apply('c', 'b'))).toEqual(['a', 'c', 'b']);
    expect(order(apply('c', 'a'))).toEqual(['c', 'a', 'b']);
    expect(order(apply('a', null))).toEqual(['b', 'c', 'a']);
  });
  it('null when it is already there or the target is unknown', () => {
    expect(predictTodoPos(tasks, 'b', 'c')).toBeNull();
    expect(predictTodoPos(tasks, 'c', null)).toBeNull();
    expect(predictTodoPos(tasks, 'a', 'zz')).toBeNull();
    expect(predictTodoPos(tasks, 'zz', null)).toBeNull();
  });
});

describe('priorityMoves', () => {
  it('one list: the array move of arrangePriorities', () => {
    const items = [pr('p1', { alex: 1 }), pr('p2', { alex: 2 }), pr('p3', { alex: 3 })];
    expect(priorityMoves(items, DAY, ['alex'], 'p3', 1)).toEqual({ date: DAY, listId: 'alex', moves: [{ id: 'p3', revision: 1, slot: 1 }, { id: 'p1', revision: 1, slot: 2 }, { id: 'p2', revision: 1, slot: 3 }] });
    expect(priorityMoves(items, DAY, ['alex'], 'p1', 1)).toBeNull();
  });
  it('a linked cell moves in both lists, the second list in `also`', () => {
    const items = [pr('L', { alex: 1, sam: 1 }), pr('a2', { alex: 2 }), pr('s4', { sam: 4 })];
    expect(priorityMoves(items, DAY, ['alex', 'sam'], 'L', 3)).toEqual({
      date: DAY, listId: 'alex', moves: [{ id: 'a2', revision: 1, slot: 1 }, { id: 'L', revision: 1, slot: 3 }],
      also: { listId: 'sam', moves: [{ id: 'L', revision: 1, slot: 3 }] },
    });
  });
});

describe('the screen\'s prediction of a move', () => {
  it('moveTodo and movePriorities are predicted, keyed by every record they touch', () => {
    expect(predictable({ action: 'moveTodo', id: 'a', revision: 1, before: null })).toBe(true);
    expect(mutationKeys({ action: 'moveTodo', id: 'a', revision: 1, before: null })).toEqual(['task:a']);
    expect(mutationKeys({ action: 'movePriorities', date: DAY, listId: 'alex', moves: [{ id: 'L', revision: 1, slot: 2 }], also: { listId: 'sam', moves: [{ id: 'L', revision: 1, slot: 2 }, { id: 's', revision: 1, slot: 1 }] } })).toEqual(['priority:L', 'priority:s']);
  });
  it('a to-do is drawn where it was dropped, at revision + 1; one already past the write is left alone', () => {
    const d = data([task('a', 1024), task('b', 2048), task('c', 3072)]);
    const moved = predict(d, { action: 'moveTodo', id: 'c', revision: 1, before: 'a' }, 'alex');
    expect(todoBucket(moved.tasks, 'day', DAY)).toEqual(['c', 'a', 'b']);
    expect(moved.tasks.find(t => t.id === 'c')!.revision).toBe(2);
    expect(predict(moved, { action: 'moveTodo', id: 'c', revision: 1, before: 'a' }, 'alex')).toBe(moved);
    expect(predict(d, { action: 'moveTodo', id: 'c', revision: 0, before: 'a' }, 'alex')).toBe(d);
  });
  it('priority lines move in each list given, a record moved in two is one change', () => {
    const d = data([], [pr('L', { alex: 1, sam: 1 }), pr('a2', { alex: 2 }), pr('s2', { sam: 2 })]);
    const m = priorityMoves(d.priorities, DAY, ['alex', 'sam'], 'L', 2)!;
    const moved = predict(d, { action: 'movePriorities', ...m }, 'alex');
    expect(moved.priorities.map(p => [p.id, p.slots, p.revision])).toEqual([['L', { alex: 2, sam: 2 }, 2], ['a2', { alex: 1 }, 2], ['s2', { sam: 1 }, 2]]);
    expect(predict(d, { action: 'movePriorities', date: DAY, listId: 'alex', moves: [{ id: 'L', revision: 0, slot: 2 }] }, 'alex')).toBe(d);
  });
});
