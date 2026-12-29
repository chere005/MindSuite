import { beforeEach, describe, expect, it } from 'vitest';
import { CAPS, type Session } from '@planmind/core';
import { createKeeper, type Left, type Vault } from '../src/unsent/keeper';
import { dayAdd, edits as dayEdits, NONE, type DayMeta } from '../src/panels/day/edits';
import { adds as periodAdds, edits as periodEdits, type EditMeta } from '../src/panels/week/edits';
import { clearPickerWords, newListAdd, pickerWords } from '../src/picker/words';
import { MOVED_ON, untouched } from '../src/inplace/session';
import { heldWords, holdersOf, rescueWords } from '../src/panels/unsent';
import type { PanelContext } from '../src/store';

// What each screen holds, through a restart of the app, against a planner that changed meanwhile (panels/unsent.ts). Every word is made up.
const CAMP = 'camp'; // a list's id
const DAY = '2027-03-04', WEEK = '2027-03-01', ME = 'alex';
type Data = Pick<Session, 'tasks' | 'priorities' | 'events' | 'notes' | 'chores'>;
let data: Data, lists: { id: string; name: string; color: string }[], ctx: PanelContext, said: string[];
const task = (id: string, title: string, revision = 1, more = {}) => ({ id, title, date: DAY, scope: 'day', owners: [ME], done: false, pos: 1, revision, ...more }) as unknown as Session['tasks'][number];
const reset = () => {
  dayAdd.title = ''; dayAdd.id = 'add-1'; dayEdits.clear(); periodAdds.clear(); periodEdits.clear(); clearPickerWords();
  ctx = { me: ME, drafts: new Map(), get session() { return data; }, get lists() { return lists; } } as unknown as PanelContext;
};
beforeEach(() => {
  data = { tasks: [task('t1', 'Milk')], priorities: [], events: [], notes: [], chores: [] };
  lists = [{ id: ME, name: 'Alex', color: 'blue' }, { id: 'camp', name: 'Camping', color: 'green' }];
  said = [];
  reset();
});
/** The app ends with what is held written down, and starts again on the planner as it is then. */
async function restart(change: () => void = () => {}) {
  let blob: string | null = null;
  const vault = (left: Left[]): Vault => ({ left: async () => left, write: async text => { blob = text; } });
  await createKeeper(holdersOf(ctx, () => {}), vault([])).flush();
  const text = blob;
  reset(); change(); said = [];
  const next = createKeeper(holdersOf(ctx, what => { said.push(what); }), vault(text === null ? [] : [{ text, drop() {}, free() {} }]));
  await next.restore();
  said.push(...rescueWords(ctx));
  return blob;
}
const meta = (more: Partial<DayMeta> = {}): DayMeta => ({ kind: 'todo', id: 't1', stored: true, owners: [ME], listId: '', line: 0, viaButton: false, revision: 1, ...more });
const type = (text: string, key = 'todo:t1', base = { ...NONE, text: 'Milk', date: DAY }, m = meta()) => { dayEdits.page(DAY); dayEdits.open(key, base, m).draft.text = text; };
const typeNew = (text: string) => type(text, 'todo:new:3', { ...NONE, date: DAY }, meta({ id: 't9', stored: false, line: 3, revision: 0 }));

describe('an edit', () => {
  it('comes back as it was, and one that was saved after all does not', async () => {
    type('Oat milk');
    await restart();
    expect(dayEdits.held()).toMatchObject([{ key: 'todo:t1', draft: { text: 'Oat milk' } }]);
    await restart(() => { data.tasks = [task('t1', 'Oat milk', 2)]; });
    expect(dayEdits.unsent).toBe(false);
  });
  it('of an item someone changed meanwhile is not saved over it without a word', async () => {
    type('Oat milk');
    await restart(() => { data.tasks = [task('t1', 'Milk, two bottles', 5)]; });
    dayEdits.page(DAY);
    const s = dayEdits.open('todo:t1', { ...NONE, text: 'Milk, two bottles', date: DAY }, meta({ revision: 5 }));
    expect(s).toMatchObject({ draft: { text: 'Oat milk' }, error: MOVED_ON, refused: true, stale: false });
    expect(s.meta.revision).toBe(1); // a save before the page said so is refused by the server
  });
  it('takes the fields the person left alone as they are now', async () => {
    type('Oat milk');
    await restart(() => { data.tasks = [task('t1', 'Milk', 4, { date: '2027-03-09' })]; });
    dayEdits.page('2027-03-09');
    expect(dayEdits.open('todo:t1', { ...NONE, text: 'Milk', date: '2027-03-09' }, meta({ revision: 4 }))).toMatchObject({ draft: { text: 'Oat milk', date: '2027-03-09' }, error: '', refused: false, meta: { revision: 4 } });
  });
  it('of an item deleted meanwhile is a new item with every word', async () => {
    const long = 'A long thought about oat milk that goes well past forty letters';
    type(long);
    await restart(() => { data.tasks = []; });
    expect(said.join()).toContain('its item was deleted');
    dayEdits.page(DAY);
    expect(dayEdits.current).toMatchObject({ draft: { text: long }, meta: { stored: false, owners: [ME] } });
    expect(dayEdits.current!.key).toMatch(/^todo:new:/);
    expect(dayEdits.current!.meta.id).not.toBe('t1');
  });
  it('of a new item whose add went through without its answer keeps what was typed after', async () => {
    typeNew('Buy tea and honey');
    await restart(() => { data.tasks.push(task('t9', 'Buy tea')); });
    dayEdits.page(DAY);
    expect(dayEdits.current).toBeNull();
    expect(dayEdits.open('todo:t9', { ...NONE, text: 'Buy tea', date: DAY }, meta({ id: 't9' }))).toMatchObject({ draft: { text: 'Buy tea and honey' }, restored: true, error: '' });
    dayEdits.close('todo:t9');
    typeNew('Buy tea');
    await restart();
    expect(dayEdits.unsent).toBe(false);
  });
  it('of such an item that someone else then changed says so', async () => {
    typeNew('Buy tea and honey');
    await restart(() => { data.tasks.push(task('t9', 'Buy coffee', 3)); });
    dayEdits.page(DAY);
    expect(dayEdits.open('todo:t9', { ...NONE, text: 'Buy coffee', date: DAY }, meta({ id: 't9', revision: 3 }))).toMatchObject({ draft: { text: 'Buy tea and honey' }, error: MOVED_ON });
  });
  it('of a week comes back, and is a new one when its to-do and its list are gone', async () => {
    const m: EditMeta = { id: 'w1', scope: 'week', owners: [CAMP], revision: 2, listId: '', stored: true, line: 0 };
    data.tasks.push(task('w1', 'Tent', 2, { date: WEEK, scope: 'week', owners: [CAMP] }));
    periodEdits.page(`week:${WEEK}`); periodEdits.open('wm:todo:w1', { text: 'Tent', date: WEEK }, m).draft.text = 'Tent and pegs';
    await restart();
    expect(periodEdits.held()).toMatchObject([{ key: 'wm:todo:w1', draft: { text: 'Tent and pegs' } }]);
    await restart(() => { data.tasks = []; lists = lists.slice(0, 1); });
    periodEdits.page(`week:${WEEK}`);
    expect(periodEdits.current).toMatchObject({ draft: { text: 'Tent and pegs', date: WEEK }, meta: { stored: false, owners: [ME], scope: 'week' } });
  });
});

describe('an item or a list deleted while the app is open', () => {
  it('leaves an open edit and one put away as new items, once', () => {
    type('Oat milk');
    dayEdits.page('2027-03-05'); // put away
    data.tasks = [];
    expect(rescueWords(ctx)).toHaveLength(1);
    expect(rescueWords(ctx)).toEqual([]);
    dayEdits.page(DAY);
    expect(dayEdits.current).toMatchObject({ draft: { text: 'Oat milk' }, meta: { stored: false } });
  });
  it('drops an edit nothing was typed into', () => {
    type('Milk'); data.tasks = [];
    expect(rescueWords(ctx)).toEqual([]);
    expect(dayEdits.current).toBeNull();
    expect(heldWords(ctx)).toBe(false);
  });
  it('gives a new priority a free line', () => {
    data.priorities = [{ id: 'p1', date: DAY, text: 'Rest', owners: [ME], slots: { [ME]: 1 }, revision: 1 }] as unknown as Data['priorities'];
    type('Run far', 'priority:p2', { ...NONE, text: 'Run' }, meta({ kind: 'priority', id: 'p2', listId: ME, line: 1 }));
    rescueWords(ctx);
    dayEdits.page(DAY);
    expect(dayEdits.current).toMatchObject({ key: `priority:new:${ME}:2`, meta: { line: 2, listId: ME }, draft: { text: 'Run far' } });
  });
  it('moves a note\'s words to the person\'s own note, after what is there', () => {
    data.notes = [{ key: `day:${DAY}:${ME}:notes`, text: 'Mine', revision: 4 }] as unknown as Data['notes'];
    ctx.drafts.set(`day:${DAY}:${ME}:notes`, { text: 'Mine', revision: 3 }); // what someone else saved since: nothing of it is unsaved
    ctx.drafts.set(`day:${DAY}:camp:notes`, { text: 'Pack the stove', revision: 1 });
    lists = lists.slice(0, 1);
    expect(rescueWords(ctx)).toHaveLength(1);
    expect([...ctx.drafts]).toEqual([[`day:${DAY}:${ME}:notes`, { text: 'Mine\nPack the stove', revision: 4 }]]);
    expect(rescueWords(ctx)).toEqual([]);
  });
});

describe('what the second review found', () => {
  const edit = { error: '', stale: false, refused: false, revision: 1 };
  it('a list or chore deleted with its row merely open, or by the person here, leaves no name behind', () => {
    data.chores = [{ id: 'c1', title: 'Dishes', revision: 1 }] as unknown as Data['chores'];
    pickerWords.listEdit = { ...edit, id: 'camp', name: 'Camping', was: 'Camping', color: 'green' };
    pickerWords.choreEdit = { ...edit, id: 'c1', name: 'Dishes, all', was: 'Dishes', saving: true }; // its delete is on its way
    lists = lists.slice(0, 1); data.chores = [];
    rescueWords(ctx);
    expect([pickerWords.listEdit, pickerWords.listAdd.name, pickerWords.choreAdds.size]).toEqual([null, '', 0]);
    pickerWords.choreEdit = null; // the delete was answered
    expect(heldWords(ctx)).toBe(false);
  });
  it('a row merely open undoes nothing the other person changed in it', () => {
    data.chores = [{ id: 'c1', title: 'Dishes', revision: 1 }] as unknown as Data['chores'];
    const list = { id: 'camp', name: 'Camping', was: 'Camping', color: 'green' as const, wasColor: 'green' as const };
    pickerWords.listEdit = { ...edit, ...list };
    pickerWords.choreEdit = { ...edit, id: 'c1', name: 'Dishes', was: 'Dishes' };
    lists = lists.map(l => (l.id === 'camp' ? { ...l, name: 'Tents', color: 'green', revision: 2 } : l));
    data.chores = [{ id: 'c1', title: 'Wash up', revision: 2 }] as unknown as Data['chores'];
    expect(heldWords(ctx)).toBe(false);
    pickerWords.listEdit.name = 'Camping trip';
    expect(heldWords(ctx)).toBe(true);
    const s = { draft: { text: 'Milk' }, base: { text: 'Milk' }, meta: { revision: 1 } };
    expect([untouched(s, { revision: 2 }), untouched(s, { revision: 1 }), untouched({ ...s, draft: { text: 'Oat milk' } }, { revision: 2 })]).toEqual([true, false, false]);
  });
  it('a carried-over to-do deleted from under an edit is a new one of the page it was open on', () => {
    dayEdits.page('2027-03-08');
    dayEdits.open('todo:t1', { ...NONE, text: 'Milk', date: DAY }, meta()).draft.text = 'Oat milk';
    data.tasks = [];
    expect(rescueWords(ctx)[0]).toContain('Mar 8');
    dayEdits.page('2027-03-08');
    expect(dayEdits.current).toMatchObject({ draft: { text: 'Oat milk', date: '2027-03-08' } });
  });
  it('a priority with no line left is a to-do of that day, and one whose line was taken moves to a free one', () => {
    const at = (line: number, id = `p${line}`) => ({ id, date: DAY, text: `Line ${line}`, owners: [ME], slots: { [ME]: line }, revision: 1 }) as unknown as Data['priorities'][number];
    const fresh = () => { dayEdits.page(DAY); dayEdits.open(`priority:new:${ME}:2`, NONE, meta({ kind: 'priority', id: 'new', stored: false, listId: ME, line: 2, revision: 0 })).draft.text = 'Run far'; };
    fresh(); data.priorities = [at(2)];
    expect(rescueWords(ctx)).toHaveLength(1);
    dayEdits.page(DAY);
    expect(dayEdits.current!.key).toBe(`priority:new:${ME}:1`);
    expect(rescueWords(ctx)).toEqual([]);
    dayEdits.clear(); fresh(); data.priorities = Array.from({ length: CAPS.prioritySlots }, (_, i) => at(i + 1));
    rescueWords(ctx);
    dayEdits.page(DAY);
    expect(dayEdits.current).toMatchObject({ key: 'todo:new:1', meta: { kind: 'todo' }, draft: { text: 'Run far', date: DAY } });
    expect(rescueWords(ctx)).toEqual([]);
  });
  it('drafts of a deleted list and of the person\'s own note both show after a restart, whichever is read first', async () => {
    ctx.drafts.set(`day:${DAY}:camp:notes`, { text: 'tea', revision: 1 });
    ctx.drafts.set(`day:${DAY}:${ME}:notes`, { text: 'Buy steak', revision: 0 });
    await restart(() => { lists = lists.slice(0, 1); });
    expect([...ctx.drafts]).toEqual([[`day:${DAY}:${ME}:notes`, { text: 'Buy steak\ntea', revision: 0 }]]);
  });
});

describe('the boxes', () => {
  it('come back; what an add already saved does not, what was typed after it does', async () => {
    dayAdd.title = 'Eggs';
    periodAdds.set(`month:2027-03-01`, { title: 'Paint', id: 'm1', refocus: false });
    await restart();
    expect([dayAdd.title, dayAdd.id, periodAdds.get('month:2027-03-01')?.title]).toEqual(['Eggs', 'add-1', 'Paint']);
    dayAdd.title = 'Eggs and flour';
    await restart(() => { data.tasks.push(task('add-1', 'Eggs')); });
    expect(dayAdd.title.trim()).toBe('and flour');
    expect(dayAdd.id).not.toBe('add-1');
  });
  it('a note draft comes back, and of a deleted list too', async () => {
    ctx.drafts.set(`day:${DAY}:camp:notes`, { text: 'Pack the stove', revision: 2 });
    await restart();
    expect(ctx.drafts.get(`day:${DAY}:camp:notes`)).toEqual({ text: 'Pack the stove', revision: 2 });
    await restart(() => { lists = lists.slice(0, 1); });
    expect(ctx.drafts.get(`day:${DAY}:${ME}:notes`)?.text).toBe('Pack the stove');
  });
  it('names typed into Manage lists and The rhythm come back, also when their list or chore is gone', async () => {
    data.chores = [{ id: 'c1', title: 'Dishes', revision: 1 }] as unknown as Data['chores'];
    const edit = { was: '', error: '', stale: false, refused: false, revision: 1 };
    pickerWords.listAdd = { ...newListAdd('gray'), name: 'Garden' };
    pickerWords.listEdit = { ...edit, was: 'Camping', id: 'camp', name: 'Camping trip', color: 'green' };
    pickerWords.choreAdds.set('daily', { title: 'Sweep', id: 'c9', idTitle: '' });
    pickerWords.choreEdit = { ...edit, was: 'Dishes', id: 'c1', name: 'Dishes and pans' };
    expect(heldWords(ctx)).toBe(true);
    await restart();
    expect([pickerWords.listAdd.name, pickerWords.listEdit?.name, pickerWords.choreAdds.get('daily')?.title, pickerWords.choreEdit?.name]).toEqual(['Garden', 'Camping trip', 'Sweep', 'Dishes and pans']);
    pickerWords.listAdd = newListAdd();
    await restart(() => { lists = lists.slice(0, 1); data.chores = []; });
    expect([pickerWords.listAdd.name, pickerWords.listEdit, pickerWords.choreAdds.get('weekly')?.title, pickerWords.choreEdit]).toEqual(['Camping trip', null, 'Dishes and pans', null]);
  });
  it('an entry this version does not understand stays kept', async () => {
    const taken = holdersOf(ctx, () => {}).map(h => h.take('edit', { odd: true }));
    expect(taken.every(ok => ok === false)).toBe(true);
  });
});
