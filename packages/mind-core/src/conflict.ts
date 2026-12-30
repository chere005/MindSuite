/**
 * Two versions of one record, made from the same start on two devices: what each changed, put together.
 *
 * Sync used to keep whichever whole record was stamped last, so a new date on one device erased the text written on
 * another. Here a field only one side changed is that side's, lists take both sides' additions and removals, and
 * writing BOTH sides changed is never chosen between: this device's stays in the record and the other version is
 * handed back as `lost`, for the engine to keep as a record of its own (conflictCopy).
 *
 * Where a thing sits or how it looks (its place, order, colour, tick, a setting) is not writing: there the later
 * change wins and no copy is made.
 */
import { isRecipeNote, joinRecipeBody, splitRecipeBody } from './recipe';
import { repeatDates, repeatNext, repeatStep } from './repeats';
import type { AnyRec, Rec, RecType, Repeat } from './types';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A value as compared: keys sorted; null, missing, {} and [] all "nothing", since PHP hands an empty object back as []. */
function canon(v: unknown): string {
  if (Array.isArray(v)) return v.length ? `[${v.map(canon).join(',')}]` : '';
  if (isObj(v)) {
    const keys = Object.keys(v).map((k) => [k, canon(v[k])] as const).filter(([, c]) => c !== '').sort(([a], [b]) => (a < b ? -1 : 1));
    return keys.length ? `{${keys.map(([k, c]) => `${JSON.stringify(k)}:${c}`).join(',')}}` : '';
  }
  return v === null || v === undefined ? '' : JSON.stringify(v);
}
const same = (a: unknown, b: unknown) => canon(a) === canon(b);

/** A note's document names its text by hash as well as holding it in `body`, and that hash trails an edit: only `body`
 *  and the attachments are compared. */
function comparable(r: AnyRec): unknown {
  const p = r.payload as unknown as Obj | null;
  if (r.type !== 'note' || !p || !isObj(p.document)) return p;
  return { ...p, document: p.document.attachments };
}

/** Do two versions say the same thing? (Their stamps aside.) */
export function sameRecord(a: AnyRec, b: AnyRec): boolean {
  return !!a.deleted === !!b.deleted && same(comparable(a), comparable(b));
}

/** 16 hex digits of a string (cyrb53, twice): names a version, nothing secret. */
function digest(s: string): string {
  const run = (seed: number) => {
    let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (a >>> 0).toString(16).padStart(8, '0');
  };
  return run(0) + run(1);
}

/** One version of one record, stamp included: how a device knows its own push when it comes back. */
export const versionKey = (r: AnyRec): string => digest(`${r.updated}|${!!r.deleted}|${canon(comparable(r))}`);

/** The fields people WRITE, by type. A clash in one of these keeps both versions. */
const WRITTEN: Partial<Record<RecType, readonly string[]>> = {
  note: ['title', 'body', 'date', 'document', 'variants', 'logCards'],
  reminder: ['text', 'due', 'time', 'repeat', 'end', 'endDate', 'endFrom'],
  event: ['text', 'date', 'time', 'end', 'endDate', 'repeat'],
};

/** Fields that mean something only together: taken whole, from one side. */
const TOGETHER: Partial<Record<RecType, readonly (readonly string[])[]>> = {
  note: [['folderId', 'sectionId']],
  reminder: [['folderId', 'sectionId'], ['due', 'time', 'repeat', 'end', 'endDate', 'endFrom']],
  event: [['date', 'time', 'end', 'endDate', 'repeat']],
};

type Merged = { value: unknown; clash: boolean };
const NOTHING = undefined;

/** One value, three ways. `mineWins` decides a clash; whether one happened is reported. */
function merge3(base: unknown, mine: unknown, theirs: unknown, mineWins: boolean): Merged {
  if (same(mine, theirs)) return { value: mine ?? theirs, clash: false };
  if (same(base, mine)) return { value: theirs, clash: false };
  if (same(base, theirs)) return { value: mine, clash: false };
  const empty = (v: unknown) => canon(v) === '';
  if ((isObj(mine) || empty(mine)) && (isObj(theirs) || empty(theirs)) && (isObj(mine) || isObj(theirs))) {
    return mergeKeys(isObj(base) ? base : {}, isObj(mine) ? mine : {}, isObj(theirs) ? theirs : {}, mineWins);
  }
  if ((Array.isArray(mine) || empty(mine)) && (Array.isArray(theirs) || empty(theirs))) {
    return mergeList(Array.isArray(base) ? base : [], Array.isArray(mine) ? mine : [], Array.isArray(theirs) ? theirs : [], mineWins);
  }
  if (mineWins && goesOn(base, mine, theirs)) return { value: theirs, clash: false };
  return { value: mineWins ? mine : theirs, clash: true };
}

function mergeKeys(base: Obj, mine: Obj, theirs: Obj, mineWins: boolean): Merged {
  const value: Obj = {};
  let clash = false;
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const m = merge3(base[k], mine[k], theirs[k], mineWins);
    clash ||= m.clash;
    if (m.value !== NOTHING) value[k] = m.value;
  }
  return { value, clash };
}

/** Both sides' additions and removals. An item with an `id` is matched by it, and one side's change to it beats the other's removal. */
function mergeList(base: unknown[], mine: unknown[], theirs: unknown[], mineWins: boolean): Merged {
  const keyOf = (v: unknown) => (isObj(v) && typeof v.id === 'string' ? `id:${v.id}` : canon(v));
  const index = (list: unknown[]) => new Map(list.map((v) => [keyOf(v), v]));
  const b = index(base), m = index(mine), t = index(theirs);
  const first = mineWins ? m : t, second = mineWins ? t : m;
  const value: unknown[] = [];
  let clash = false;
  for (const k of new Set([...first.keys(), ...second.keys()])) {
    if (m.has(k) && t.has(k)) {
      const one = merge3(b.get(k), m.get(k), t.get(k), mineWins);
      clash ||= one.clash;
      value.push(one.value);
    } else {
      const kept = m.has(k) ? m.get(k) : t.get(k);
      if (!b.has(k) || !same(b.get(k), kept)) value.push(kept);
    }
  }
  return { value, clash };
}

/** Where a record lies, which is also what says who may see it. */
const IN = ['folderId', 'calendarId'];

export type MergedRecord = { rec: AnyRec; lost: AnyRec | null };

/**
 * `mine` (this device's, unsent) and `theirs` (from another device), both changed since `base`, the last version the
 * two shared. `base` is unknown after an update from a build that kept none: then any difference counts as a clash,
 * and a type nobody writes in is simply taken from the later side.
 */
export function mergeRecords(base: AnyRec | undefined, mine: AnyRec, theirs: AnyRec): MergedRecord {
  const later = mine.updated >= theirs.updated ? mine : theirs;
  const written = WRITTEN[mine.type];
  if (mine.type !== theirs.type) return { rec: later, lost: null };

  if (mine.deleted || theirs.deleted) {
    if (mine.deleted && theirs.deleted) return { rec: later, lost: null };
    const kept = mine.deleted ? theirs : mine, gone = mine.deleted ? mine : theirs;
    // Deleting what somebody has since rewritten would lose the rewriting; deleting what was only moved or ticked would not.
    const rewritten = !!written && (!base || written.some((k) => !same(field(base, k), field(kept, k))));
    return { rec: rewritten ? kept : gone, lost: null };
  }
  if (!base && !written) return { rec: later, lost: null };
  // With nothing to compare them to, what one says beyond the other stays in its own folder: others may see this one's.
  if (!base && IN.some((k) => !same(field(mine, k), field(theirs, k)))) return { rec: later, lost: later === mine ? theirs : mine };

  const b = (base?.payload ?? {}) as unknown as Obj, m = mine.payload as unknown as Obj, t = theirs.payload as unknown as Obj;
  const mineLater = later === mine;
  const payload: Obj = {};
  let clashed = false;
  const done = new Set<string>();
  for (const group of TOGETHER[mine.type] ?? []) {
    const pick = (o: Obj) => group.map((k) => o[k] ?? null);
    const [gb, gm, gt] = [pick(b), pick(m), pick(t)];
    const writing = group.some((k) => written?.includes(k));
    const clash = !same(gm, gt) && !same(gb, gm) && !same(gb, gt);
    // Ticking a repeating reminder moves its day on: done on both devices, that is no clash of writing, and the later day
    // stands. A day somebody chose stands before a tick's.
    const days = clash && mine.type === 'reminder' && group.includes('due');
    const [mineOn, theirsOn] = [days && movedOn(b, m, mine.updated), days && movedOn(b, t, theirs.updated)];
    const ticked = (mineOn && (theirsOn || !same(b.due, t.due))) || (theirsOn && !same(b.due, m.due));
    const theirsWins = clash && (ticked ? mineOn && (!theirsOn || String(t.due) > String(m.due)) : !writing && !mineLater);
    const from = same(gb, gm) || theirsWins ? t : m;
    if (clash && writing && !ticked) clashed = true;
    for (const k of group) {
      done.add(k);
      if (k in from) payload[k] = from[k];
    }
  }
  for (const k of new Set([...Object.keys(m), ...Object.keys(t)])) {
    if (done.has(k)) continue;
    const writing = !!written?.includes(k);
    const one = (mine.type === 'note' && k === 'body' && recipeParts(b, m, t)) || merge3(b[k], m[k], t[k], writing || mineLater);
    // The document's text hash follows `body`; on its own it is no clash.
    if (one.clash && writing && !(k === 'document' && same(attachments(m), attachments(t)))) clashed = true;
    if (one.value !== NOTHING) payload[k] = one.value;
  }
  return { rec: { ...later, payload } as unknown as AnyRec, lost: clashed ? theirs : null };
}

const attachments = (p: Obj) => (isObj(p.document) ? p.document.attachments : undefined);
const field = (r: AnyRec, k: string) => (comparable(r) as Obj | null)?.[k];

/** Is all of `part` in `whole`: written on from its end, or with a passage of whole words added somewhere? ("1 cup" is not in "11 cup".) */
function contains(all: unknown, some: unknown): boolean {
  if (typeof all !== 'string' || typeof some !== 'string') return false;
  if (all.startsWith(some)) return true;
  const whole = all.split(/(\s+)/), part = some.split(/(\s+)/);
  let head = 0, tail = 0;
  while (head < part.length && part[head] === whole[head]) head++;
  while (tail < part.length - head && tail < whole.length - head && part[part.length - 1 - tail] === whole[whole.length - 1 - tail]) tail++;
  return head + tail === part.length;
}

/** Mine was written on from the base, and theirs from mine. A cut never counts: theirs would undo it. */
function goesOn(base: unknown, mine: unknown, theirs: unknown): boolean {
  return !same(base, mine) && !same(base, theirs) && contains(mine, base) && contains(theirs, mine);
}

/** A recipe note's body: what is written above the recipe, the recipe, and what is below it are three writings, not one. */
function recipeParts(base: Obj, mine: Obj, theirs: Obj): Merged | null {
  if (![mine, theirs].every((p) => isRecipeNote(p as unknown as Rec<'note'>['payload']))) return null;
  const [b, m, t] = [base, mine, theirs].map((p) => (typeof p.body === 'string' ? splitRecipeBody(p.body) : null));
  if (!b || !m || !t || [mine, theirs].some((p) => same(base.body, p.body)) || same(mine.body, theirs.body)) return null;
  const [above, recipe, below] = (['before', 'recipe', 'after'] as const).map((k) => merge3(b[k], m[k], t[k], true)) as [Merged, Merged, Merged];
  return { value: joinRecipeBody(above.value as string, recipe.value as string, below.value as string), clash: above.clash || recipe.clash || below.clash };
}

/**
 * A repeating reminder with nothing else of its day changed, moved on by its own steps: ticked, not given another day. A
 * tick goes to the first step after its old day or the day it was ticked on (`at`), whichever is later (reminderToggle);
 * a day beyond that was chosen, though it falls on a step.
 */
function movedOn(base: Obj, now: Obj, at: number): boolean {
  if (!isObj(base.repeat) || !['repeat', 'time', 'end', 'endDate', 'endFrom'].every((k) => same(base[k], now[k]))) return false;
  const { due: from, repeat } = base, to = now.due, every = repeat as unknown as Repeat;
  if (typeof from !== 'string' || typeof to !== 'string' || to <= from) return false;
  // The stamp is UTC; the day where it was ticked can be one later.
  const ticked = at > 0 && at < 4e12 ? new Date(at + 86_400_000).toISOString().slice(0, 10) : from; // a stamp no clock gives says nothing
  if (to > repeatNext(from, every, ticked > from ? ticked : from)) return false;
  if (repeatDates(from, every, to, to).length > 0) return true;
  // Ticked one step at a time from a month's last day, it no longer keeps to the days counted from the first.
  let day = from;
  for (let i = 0; i < 60 && day < to; i++) {
    const next = repeatStep(day, every, 1);
    if (next <= day) return false;
    day = next;
  }
  return day === to;
}

/** Does `a` say everything written in `b`? Then `b` need not be kept beside it. */
export function covers(a: AnyRec, b: AnyRec): boolean {
  return a.type === b.type && !a.deleted && (WRITTEN[a.type] ?? []).every((k) =>
    same(field(a, k), field(b, k)) || ((k === 'body' || k === 'text') && contains(field(a, k), field(b, k)))
      || (k === 'logCards' && coversCards(field(a, k), field(b, k))));
}

/** The same of a daily log's days: each day of `some` is in `all`, with everything written on it. */
function coversCards(all: unknown, some: unknown): boolean {
  if (!Array.isArray(all) || !Array.isArray(some)) return false;
  return (some as unknown[]).every((card) => isObj(card) && (all as unknown[]).some((one) => isObj(one) && one.id === card.id
    && Object.keys(card).every((k) => same(one[k], card[k]) || (k !== 'id' && k !== 'date' && contains(one[k], card[k])))));
}

/** Added to the title of a note kept beside the one it clashed with. */
export const OTHER_VERSION = '(other version)';

/** How the ids of the copies of record `id` begin. */
export const copyPrefix = (id: string): string => `c_${digest(id)}_`;

/** Is `r` the version kept beside a record by conflictCopy? */
export const isCopy = (r: AnyRec): boolean => /^c_[0-9a-f]{16}_/.test(r.id);

/**
 * The version that lost a clash, as a record of its own right after the one it came from. The id is made from what it
 * says, so meeting the same clash again (a retry, a second tab) makes the same record, not another.
 */
export function conflictCopy(lost: AnyRec): AnyRec {
  const p = lost.payload as unknown as Obj;
  const payload: Obj = { ...p, ord: `${typeof p.ord === 'string' ? p.ord : ''}V` };
  if (lost.type === 'note') {
    const title = (lost as Rec<'note'>).payload.title.trim();
    payload.title = title.endsWith(OTHER_VERSION) ? title : `${title} ${OTHER_VERSION}`.trim();
  }
  return { id: copyPrefix(lost.id) + digest(canon(comparable(lost))), type: lost.type, updated: 0, payload } as unknown as AnyRec;
}

/**
 * An edit of a record in a partner's list, which no engine of this device holds: SyncEngine.edit's rules, answered as the
 * records to send, in order. `seen` is the record as the field showed it (none: it was new), `live` as the list has it
 * now (none: gone, or new). The other version goes first: once the record is written over, only the copy holds it.
 */
export function sharedEdit(rec: AnyRec, seen: AnyRec | undefined, live: AnyRec | undefined): AnyRec[] {
  if (!live || (seen && sameRecord(live, seen))) return [rec];
  if (!seen && isCopy(rec)) return []; // that same version was kept beside it before: written on since, or deleted there
  const { rec: merged, lost } = mergeRecords(seen, { ...rec, updated: Math.max(rec.updated, live.updated) }, live);
  return [...(lost && !covers(merged, lost) ? [conflictCopy(lost)] : []), ...(sameRecord(merged, live) ? [] : [merged])];
}
