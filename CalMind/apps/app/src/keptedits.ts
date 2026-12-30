/**
 * What was written into a PARTNER's list, kept on this device until their list has it.
 *
 * sharedwrites.ts holds its writes in memory: one the server refused was taken back, one it had not answered when the
 * app closed was gone, and the words with it. Each write that carries WRITING (a new item, or a change in a field
 * people write in; not a tick, a move or a delete) is stored here as it is made, and removed once the server took it, or
 * once a pulled list says everything in it. What stays (refused, or never answered) is a KEPT EDIT: shown, and sent
 * again only at a press (usekept.ts).
 *
 *  - One key for each entry, under the account's own name (keptKey), so another account never reads it and two browser
 *    tabs cannot write over each other's.
 *  - Several edits of one record are one entry: the latest words, with the EARLIEST version they were made on. One
 *    typed into a version that did not show the kept words is an entry of its own, unless it says all of them itself.
 *  - An entry of another version or shape is left alone: not shown, and removed only with the account.
 *  - Attachments are named in it, never stored.
 *
 * Storage is passed in, so all of it is tested without a device.
 */
import { byRecOrd, covers, folderApp, isCopy, newId, noteBodyText, ordBetween, prefsOf, recLabel, whenWords, type AnyRec, type Rec } from '@calmind/core';
import type { Kv } from './damagedcache';

export type KeptEdit = {
  v: 1; id: string; partner: string;
  rec: AnyRec;
  /** The version the words were made on; none for a new item. */
  from?: AnyRec;
  at: number;
  /** The list it was written in, by name. */
  list?: string;
  /** Its notice was read. */
  told?: true;
};
export type KeptShown = KeptEdit & {
  /** This device refused to store it: it is in memory only. */
  unsaved: boolean;
  /** Being sent again, at a press. */
  sending: boolean;
};
/** What was written: `rec`, made on `from`, over what the screen showed (`over`). */
export type Words = { rec: AnyRec; from?: AnyRec; over?: AnyRec };

type Entry = {
  kept: KeptEdit;
  /** Its writes that have no answer yet, oldest first. */
  out: { rec: AnyRec }[];
  /** Written in this session, so its notice came as it happened. */
  here: boolean;
  /** Another tab's, met while both were open: that one may still be waiting for the answer. */
  tab: boolean;
  asked: boolean;
  state: 'saving' | 'saved' | 'failed';
  io: Promise<unknown>;
};

/** Where an account's kept edits are. `#` is in neither the names nor the tags, so one account's keys never begin another's. */
export const keptKey = (prefix: string, owner: string, tag: string): string => `${prefix}.kept.${owner}@${tag}#`;
/** How long another tab may still be waiting for its answer. */
const TAB_WAIT_MS = 60_000;

const WRITTEN_IN = ['note', 'reminder', 'event'];
const isRec = (v: unknown): v is AnyRec => {
  const r = v as Partial<AnyRec> | null;
  return !!r && typeof r === 'object' && typeof r.id === 'string' && WRITTEN_IN.includes(String(r.type)) && !!r.payload && typeof r.payload === 'object';
};

/** An entry as stored; null for one this version does not know. */
export function readKept(id: string, raw: string | null): KeptEdit | null {
  try {
    const k = JSON.parse(raw ?? 'null') as KeptEdit | null;
    return k && k.v === 1 && k.id === id && typeof k.partner === 'string' && typeof k.at === 'number' && isRec(k.rec) && (k.from === undefined || isRec(k.from)) ? k : null;
  } catch {
    return null;
  }
}

/** Did a person write something here? A copy made of THEIR version (core's conflictCopy) is still in their list if it is refused. */
export function carriesWriting(rec: AnyRec, from: AnyRec | undefined): boolean {
  if (rec.deleted || !isRec(rec)) return false;
  return from ? !(covers(from, rec) && covers(rec, from)) : !isCopy(rec);
}

export class KeptEdits {
  private entries = new Map<string, Entry>();
  private closed = false;
  private loaded = false;

  constructor(
    /** keptKey's. */
    private readonly prefix: string,
    private readonly kv: Kv,
    private readonly changed: () => void,
    private readonly now: () => number = Date.now,
  ) {}

  /** What earlier sessions left. Read again at the next pull where storage refused. */
  async load(): Promise<void> {
    try {
      for (const key of await this.kv.getAllKeys()) {
        if (!key.startsWith(this.prefix)) continue;
        const id = key.slice(this.prefix.length), kept = readKept(id, await this.kv.getItem(key));
        if (kept && !this.entries.has(id)) this.entries.set(id, { kept, out: [], here: false, tab: false, asked: false, state: 'saved', io: Promise.resolve() });
      }
      this.loaded = true;
    } catch { /* the next pull tries again */ }
    if (!this.closed) this.changed();
  }

  /** The account is left: what is stored stays for its next sign-in, and an answer that comes now is nobody's. */
  close(): void {
    this.closed = true;
  }

  /**
   * A write is about to go out: on the web it is on disk before this returns. Null when it carries no writing; otherwise
   * what to call with the answer (`live`: the record as their list has it then), which says whether an edit is kept now.
   */
  made(partner: string, { rec, from, over = from }: Words, list?: string): ((landed: boolean, live?: AnyRec) => boolean) | null {
    if (this.closed || !carriesWriting(rec, from)) return null;
    let e = [...this.entries.values()].find((x) => x.here && x.kept.partner === partner && x.kept.rec.id === rec.id && ((over && covers(over, x.kept.rec)) || covers(rec, x.kept.rec)));
    if (e) {
      e.kept = { v: 1, id: e.kept.id, partner, rec, ...(e.kept.from ? { from: e.kept.from } : {}), at: this.now(), ...(list ? { list } : {}) };
    } else {
      const id = newId();
      e = { kept: { v: 1, id, partner, rec, ...(from ? { from } : {}), at: this.now(), ...(list ? { list } : {}) }, out: [], here: true, tab: false, asked: false, state: 'saving', io: Promise.resolve() };
      this.entries.set(id, e);
    }
    return this.sent(e);
  }

  /** The same for a kept edit sent again, at a press. */
  again(id: string): ((landed: boolean, live?: AnyRec) => boolean) | null {
    const e = this.entries.get(id);
    if (this.closed || !e || e.out.length > 0) return null;
    e.asked = true;
    return this.sent(e);
  }

  private sent(e: Entry): (landed: boolean, live?: AnyRec) => boolean {
    const write = { rec: e.kept.rec };
    e.out.push(write);
    this.store(e);
    this.changed();
    return (landed, live) => {
      if (this.closed || this.entries.get(e.kept.id) !== e) return false;
      e.out = e.out.filter((w) => w !== write);
      if (e.out.length === 0) e.asked = false;
      if (landed ? e.kept.rec === write.rec : e.out.length === 0 && !!live && covers(live, e.kept.rec)) {
        void this.drop(e);
        return false;
      }
      // An earlier version of the words is in their list: the later ones were made on that.
      if (landed) e.kept = { ...e.kept, from: write.rec };
      if (landed || e.state !== 'saved') this.store(e);
      this.changed();
      return e.out.length === 0;
    };
  }

  /** `partner`'s list was read: what it says is no longer kept. True when an edit is left that nobody was told of. */
  pulled(partner: string | null, records: AnyRec[]): boolean {
    if (this.closed) return false;
    if (!this.loaded) void this.load();
    let untold = false;
    for (const e of [...this.entries.values()]) {
      if (e.out.length > 0) continue;
      const live = e.kept.partner === partner ? records.find((r) => r.id === e.kept.rec.id) : undefined;
      if (live && covers(live, e.kept.rec)) { void this.drop(e); continue; }
      if (e.state === 'failed') this.store(e);
      untold ||= !e.here && !e.kept.told && (!e.tab || this.now() - e.kept.at > TAB_WAIT_MS);
    }
    return untold;
  }

  /** Another tab stored or removed one. False when `key` is none of these. */
  otherTab(key: string, raw: string | null): boolean {
    if (this.closed || !key.startsWith(this.prefix)) return false;
    const id = key.slice(this.prefix.length), e = this.entries.get(id), kept = readKept(id, raw);
    if (e && e.out.length > 0) { // this tab's own, and still to be answered here
      if (raw === null) e.state = 'saving'; // stored again if the answer is no
      return true;
    }
    if (raw === null) this.entries.delete(id);
    else if (e && kept) e.kept = kept;
    else if (kept) this.entries.set(id, { kept, out: [], here: false, tab: true, asked: false, state: 'saved', io: Promise.resolve() });
    this.changed();
    return true;
  }

  /** The kept edits, newest first: every one that is not simply waiting for its first answer. */
  shown(): KeptShown[] {
    return [...this.entries.values()].filter((e) => e.out.length === 0 || e.asked)
      .map((e) => ({ ...e.kept, unsaved: e.state === 'failed', sending: e.out.length > 0 })).sort((a, b) => b.at - a.at);
  }

  /** How many are in memory only, this device having refused to store them. */
  unsaved(): number {
    return [...this.entries.values()].filter((e) => e.state === 'failed').length;
  }

  /** Those once more; resolves when storage has answered. */
  async saveAgain(): Promise<void> {
    const failed = [...this.entries.values()].filter((e) => e.state === 'failed');
    for (const e of failed) this.store(e);
    await Promise.all(failed.map((e) => e.io));
  }

  /** The notice was read, or the window with them opened: later launches do not say it again. */
  told(): void {
    for (const e of this.entries.values()) {
      if (e.kept.told || e.out.length > 0) continue;
      e.kept = { ...e.kept, told: true };
      this.store(e);
    }
  }

  /** Deleted by the person, or saved elsewhere. False when storage would not let go of it. */
  async remove(id: string): Promise<boolean> {
    const e = this.entries.get(id);
    return e ? this.drop(e) : true;
  }

  private store(e: Entry): void {
    const key = this.prefix + e.kept.id;
    let write: Promise<void>;
    // Called at once: a browser that closes next has it.
    try { write = this.kv.setItem(key, JSON.stringify(e.kept)); } catch (error) { write = Promise.reject(error as Error); }
    const io = write.then(() => 'saved' as const, () => 'failed' as const).then((state) => {
      if (e.io !== io || e.state === state) return;
      e.state = state;
      if (!this.closed) this.changed();
    });
    e.io = io;
  }

  private async drop(e: Entry): Promise<boolean> {
    this.entries.delete(e.kept.id);
    this.changed();
    await e.io;
    return this.kv.removeItem(this.prefix + e.kept.id).then(() => true, () => false);
  }
}

/** Every kept edit of an account that is gone, those of another version too. */
export async function dropKept(prefix: string, kv: Kv): Promise<void> {
  for (const key of await kv.getAllKeys().catch(() => [])) if (key.startsWith(prefix)) await kv.removeItem(key).catch(() => {});
}

/* ---------- what the window says of one ---------- */

const homeOf = (rec: AnyRec): string | undefined => {
  const p = rec.payload as { sectionId?: string; calendarId?: string };
  return rec.type === 'event' ? p.calendarId : p.sectionId;
};

/** The list a record is in, by name. */
export function listName(rec: AnyRec, recs: AnyRec[]): string | undefined {
  const home = recs.find((r) => r.id === homeOf(rec));
  const folder = home?.type === 'section' ? recs.find((r) => r.id === home.payload.folderId) : undefined;
  const names = [folder, home].flatMap((r) => (r ? [recLabel(r)] : []));
  return names.length ? names.join(', ') : undefined;
}

/** Can it be saved to their list: is that partner's list the one shared now, with the record or its section in it? */
export const canSend = (kept: KeptEdit, partner: string | null, recs: AnyRec[]): boolean =>
  kept.partner === partner && recs.some((r) => r.id === kept.rec.id || r.id === homeOf(kept.rec));

/** All that is written in a record: its name, and the rest. */
export function recWords(rec: AnyRec, clock24 = false): { name: string; text: string } {
  const lines: (string | null | undefined | false)[] = rec.type === 'note'
    ? [rec.payload.date, noteBodyText(rec.payload),
      rec.payload.document?.attachments?.length ? `Attached: ${rec.payload.document.attachments.map((a) => a.name).join(', ')}` : null]
    : rec.type === 'reminder' ? [[rec.payload.due, whenWords({ ...rec.payload, date: rec.payload.due }, clock24)].filter(Boolean).join(', ')]
    : rec.type === 'event' ? [[rec.payload.date, whenWords(rec.payload, clock24)].filter(Boolean).join(', ')]
    : [];
  return { name: recLabel(rec), text: lines.filter(Boolean).join('\n') };
}

/** `rec` as a note of my own, first in the section new notes go to. Null without one. Their files stay with them: a note names them by parts only their list holds. */
export function asOwnNote(rec: AnyRec, recs: AnyRec[], clock24 = false): Rec<'note'> | null {
  const live = recs.filter((r) => !r.deleted);
  const folders = (live.filter((r) => r.type === 'folder') as Rec<'folder'>[]).filter((f) => folderApp(f.payload) === 'notes').sort(byRecOrd);
  const sections = folders.flatMap((f) => (live.filter((r) => r.type === 'section') as Rec<'section'>[]).filter((x) => x.payload.folderId === f.id).sort(byRecOrd));
  const wanted = prefsOf(recs, 'notes').defaultSectionId;
  const home = sections.find((x) => x.id === wanted) ?? sections[0];
  if (!home) return null;
  const first = (live.filter((r) => r.type === 'note') as Rec<'note'>[]).filter((n) => n.payload.sectionId === home.id).sort(byRecOrd)[0];
  const place = { folderId: home.payload.folderId, sectionId: home.id, ord: ordBetween(null, first?.payload.ord ?? null) };
  if (rec.type !== 'note') {
    const date = rec.type === 'reminder' ? rec.payload.due : rec.type === 'event' ? rec.payload.date : null;
    const when = rec.type === 'reminder' ? { ...rec.payload, date } : rec.type === 'event' ? rec.payload : { date: null };
    return { id: newId(), type: 'note', updated: 0, payload: { title: recLabel(rec), body: whenWords(when, clock24), date, ...place } };
  }
  const { document: _theirs, ...payload } = rec.payload;
  return { id: newId(), type: 'note', updated: 0, payload: { ...payload, ...place } };
}
