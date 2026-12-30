/**
 * The local-first sync engine — the piece that exists exactly once for all three
 * platforms. Transport-agnostic: the app supplies a function that POSTs a
 * SyncRequest and returns the server's SyncResponse; persistence is a snapshot
 * the app stores wherever it likes (AsyncStorage, localStorage).
 *
 * The SERVER keeps, per record, the newest stamp (`updated`); a tie keeps the
 * incumbent, so replays and echoes of our own pushes are no-ops. It cannot tell a
 * later edit from one made without seeing the other, so that is settled HERE: a
 * device with something to send pulls first, and a record changed on both sides
 * since the version they shared (`base`) is merged, never overwritten
 * (conflict.ts). A server that knows `merges` closes the moment between that pull
 * and the push: it hands back a version this device has not seen instead of
 * replacing it. The server keeps a per-user sequence number; `cursor` is "I have
 * everything up to seq N", so a pull is only ever the tail.
 */
import { conflictCopy, copyPrefix, covers, mergeRecords, sameRecord, versionKey } from './conflict';
import { KNOWS, knownKey } from './fields';
import type { AnyRec } from './types';

/**
 * Do two versions of a record say the same thing?
 *
 * Only `deleted` and `payload` count — `updated` is the stamp being compared
 * around this, and anything else is identity. Keys are sorted so that two
 * objects built in a different order still compare equal; without that, an
 * echo of our own record would read as a difference and the two devices would
 * hand it back and forth for ever.
 */
function canon(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  const o = v as Record<string, unknown>;
  return '{' + Object.keys(o).sort().map((k) => JSON.stringify(k) + ':' + canon(o[k])).join(',') + '}';
}

function sameContent(a: AnyRec, b: AnyRec): boolean {
  return !!a.deleted === !!b.deleted && canon(a.payload) === canon(b.payload);
}

export type SyncRequest = { cursor: number; changes: AnyRec[] };

/**
 * Why a record was refused — spec/protocol.json `rejectReasons`. Only
 * `too_large` is the user's to fix (shorten the note); the other three mean
 * the APP wrote a record the protocol forbids, and saying "too long" about
 * one of those sends the user hunting for a length problem that is not there.
 */
export type ProtocolRejectReason = 'bad_id' | 'bad_type' | 'bad_updated' | 'too_large' | 'bad_document';
/**
 * The protocol's reasons plus `storage_full`, which no sync reply carries: a note-document transport sets it when the
 * account's part store refuses an upload (note_part_put's 413 with `reason: 'storage_full'`). Like `too_large` it is
 * the user's to fix, but by removing attachments, not by shortening or splitting the note.
 */
export type RejectReason = ProtocolRejectReason | 'storage_full';

export type SyncResponse = {
  cursor: number;
  changes: AnyRec[];
  rejected?: string[];
  /** id → reason, for every id in `rejected`. Older servers send none. */
  rejectedWhy?: Record<string, string>;
  /** Ids not written because another device changed them first; that version is in `changes` (spec/protocol.json mergesRequest). Older servers send none. */
  unseen?: string[];
  /** Rows the server could not name (no string id) — counted, not lost. */
  dropped?: number;
};
export type Transport = (req: SyncRequest) => Promise<SyncResponse>;

export type Snapshot = {
  cursor: number;
  recs: AnyRec[];
  dirty: string[];
  /** For the unsent records: the version each was edited from, and the names (versionKey) of the ones sent without an answer. Absent in older snapshots. */
  base?: AnyRec[];
  sent?: Record<string, string[]>;
  /** The fields the build that wrote it knew (knownKey); absent before builds said. See SyncEngine.refill. */
  knows?: string;
  /** Unsent reminders that may lack an end nobody cleared, until the refill has been. See SyncEngine.restore. */
  bare?: string[];
};

const KNOWN_NOW = knownKey(KNOWS);
/** What a snapshot that does not say was written with: spec/protocol.json fieldsBefore, held equal by test/protocolids.test.ts. Never changed. */
export const KNOWN_BEFORE = 'calendar:color,name,ord;calsub:color,name,ord,password,source,url,username;event:calendarId,date,end,endDate,ord,repeat,text,time;folder:app,color,name,ord,pantry,rideAlong,shopping;habit:frequency,name,ord,sectionId;habitsection:color,name,ord;meetavail:date,off,on;meetreq:date,email,name,status,time;note:body,date,document,folderId,logCards,noteType,ord,recipe,sectionId,title,variants;pref:chefDates,clock24,defaultCalendarId,defaultSectionId,folderModes,hidden,hiddenShared,hiddenSubs,lastView,searchKinds,sharedColors,theme,view;reminder:done,due,end,endDate,endFrom,folderId,indent,ord,repeat,sectionId,text,time;section:folderId,name,ord;tick:date,habitId';

/** The fields CalMind 4.10 and older rebuilt a reminder without. */
const END_FIELDS = ['end', 'endDate', 'endFrom'];

/** How many times one sync() goes round again because another device changed the same records meanwhile. */
const MERGE_ROUNDS = 5;

/**
 * The most changes one sync may carry.
 *
 * The server refuses a larger batch outright — `app.php`'s MAX_BATCH, a 400
 * with "batch too large" — and the client used to send EVERY dirty record in
 * one request. Past the limit that is a deadlock rather than a slow sync:
 * the same oversized batch is retried for ever, nothing is accepted, and the
 * app reports itself offline while the network is fine.
 *
 * Reachable without doing anything strange. Deleting a folder with hundreds
 * of items re-homes them all, and normalize marks every one dirty in a single
 * refresh; so does a long spell offline, or a large import.
 *
 * The number is deliberately the SAME number as the server's rather than a
 * safer smaller one, so the two can be checked against each other —
 * `test/batchlimit.test.ts` reads app.php and fails if they drift. A quietly
 * smaller client limit would work and would hide the day the server's moved.
 */
export const SYNC_MAX_BATCH = 500;

/**
 * The server's own record rules — spec/protocol.json `recIdPattern` and
 * `recTypePattern`, held equal to it by test/protocolids.test.ts.
 *
 * Checked BEFORE a record is sent. The server refuses a malformed record by
 * id, but a row whose id is not even a string cannot be named in that reply
 * — it is only counted — so the engine would forget it as sent and it would
 * live on this device alone while the app called itself synced. Checking
 * here keeps such a record dirty and named, with its reason, the same as a
 * refusal from the server.
 */
export const REC_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const REC_TYPE_PATTERN = /^[a-z]{1,20}$/;

/** What is wrong with a record by the protocol's rules, or null. Size is the
 *  server's to judge: its byte count is PHP's json_encode, not ours. */
export function protocolFault(rec: AnyRec): RejectReason | null {
  const r = rec as { id?: unknown; type?: unknown; updated?: unknown };
  if (typeof r.id !== 'string' || !REC_ID_PATTERN.test(r.id)) return 'bad_id';
  if (typeof r.type !== 'string' || !REC_TYPE_PATTERN.test(r.type)) return 'bad_type';
  if (typeof r.updated !== 'number' || !Number.isInteger(r.updated) || r.updated <= 0) return 'bad_updated';
  return null;
}

/** spec/protocol.json `rejectReasons`, in its order. */
export const REJECT_REASONS: readonly ProtocolRejectReason[] = ['bad_id', 'bad_type', 'bad_updated', 'too_large', 'bad_document'];
/** Every reason a transport may hand the engine: the protocol's and the client-side `storage_full`. */
const KNOWN_REJECT_REASONS: readonly string[] = [...REJECT_REASONS, 'storage_full'];

export class SyncEngine {
  private recs = new Map<string, AnyRec>();
  private dirty = new Map<string, number>(); // id -> updated stamp when marked
  private base = new Map<string, AnyRec>(); // id -> what a dirty record was edited from: the last version the server and this device shared
  private sent = new Map<string, string[]>(); // id -> versionKeys pushed and not answered: one coming back is our own, not another device's
  private shown = new Map<string, string[]>(); // the same for versions another tab may have pushed, having read them in a snapshot
  private names = new WeakMap<AnyRec, string>(); // versionKey, worked out once per version
  private cursor = 0;
  private rejectedIds = new Set<string>();
  private rejectedWhy = new Map<string, RejectReason>();
  private droppedCount = 0;
  private bare = new Set<string>(); // unsent reminders from a build that dropped an end without knowing it: restore()
  private known = KNOWN_NOW; // the fields the build that filled this store knew
  private merged = false; // a merge since the last push went out: there is something new to send

  /** Live records, the app's read model. */
  all(): AnyRec[] {
    return [...this.recs.values()].filter((r) => !r.deleted);
  }

  get(id: string): AnyRec | undefined {
    const r = this.recs.get(id);
    return r && !r.deleted ? r : undefined;
  }

  /** A local edit: stamp it, keep it, remember to push it. */
  put(rec: AnyRec, now = Date.now()): AnyRec {
    const was = this.recs.get(rec.id);
    const stamped = { ...rec, updated: Math.max(now, (was?.updated ?? 0) + 1) };
    if (was && !this.dirty.has(rec.id)) this.base.set(rec.id, was);
    this.recs.set(rec.id, stamped);
    this.dirty.set(rec.id, stamped.updated);
    return stamped;
  }

  /**
   * An edit from a field that holds its own copy of the text while it is open: `rec` is `seen` (the record as that
   * field last knew it) with the change made. Where a sync has moved the record on since, the change is merged into
   * what it says now, and another device's writing the field never showed is kept as a record of its own. Returns the
   * next edit's `seen`: the record as that field shows it, NOT as merged, or a part of it another device changed would
   * look like this field's own change next time and be put back.
   */
  edit(rec: AnyRec, seen: AnyRec, now = Date.now()): AnyRec {
    const cur = this.recs.get(rec.id);
    if (!cur || sameRecord(cur, seen)) {
      this.put(rec, now);
      return rec;
    }
    const { rec: merged, lost } = mergeRecords(seen, { ...rec, updated: Math.max(now, cur.updated) }, cur);
    if (lost) this.keep(lost, merged, now);
    if (!sameRecord(merged, cur)) this.put(merged, now);
    return rec;
  }

  /**
   * The other version of a clash, beside the record it came from (`rec`, as merged): once, however often the clash is
   * met, and not again once deleted. None when `rec` says it all; and where two devices go on writing in the same
   * note, a copy that holds the start of this one is brought up to it instead of joined by another.
   */
  private keep(lost: AnyRec, rec: AnyRec, now = Date.now()): void {
    if (covers(rec, lost)) return;
    const copy = conflictCopy(lost);
    if (this.recs.has(copy.id)) return;
    const from = copyPrefix(lost.id);
    const earlier = [...this.recs.values()].find((r) => r.id.startsWith(from) && !r.deleted && covers(copy, r));
    this.put(earlier ? ({ ...earlier, payload: copy.payload } as AnyRec) : copy, now);
  }

  /** The server and this device agree on a record again: nothing is owed for it. */
  private settle(id: string): void {
    this.dirty.delete(id);
    this.base.delete(id);
    this.sent.delete(id);
    this.shown.delete(id);
  }

  private nameOf(r: AnyRec): string {
    let name = this.names.get(r);
    if (!name) this.names.set(r, name = versionKey(r));
    return name;
  }

  /** Did this very version come from here? */
  private isOurs(r: AnyRec): boolean {
    const name = this.nameOf(r);
    return !!this.sent.get(r.id)?.includes(name) || !!this.shown.get(r.id)?.includes(name);
  }

  /**
   * Another device's version of a record this device has changed and not sent. The result is stamped after both, so
   * the server takes it whatever either clock says.
   */
  private reconcile(theirs: AnyRec): void {
    const id = theirs.id;
    const mine = this.recs.get(id)!;
    const base = this.base.get(id);
    if (sameRecord(mine, theirs)) {
      if (theirs.updated < mine.updated) this.base.set(id, theirs);
      else {
        if (theirs.updated > mine.updated) this.recs.set(id, theirs);
        this.settle(id);
      }
      return;
    }
    this.base.set(id, theirs);
    let next = mine;
    // Our own earlier push, or a version saying what this edit began from, holds nothing new.
    if (!this.isOurs(theirs) && !(base && sameRecord(base, theirs))) {
      const { rec, lost } = mergeRecords(base, mine, theirs);
      next = rec;
      if (lost) this.keep(lost, rec);
    } else if (mine.updated > theirs.updated) return;
    if (sameRecord(next, theirs)) {
      this.recs.set(id, theirs);
      this.settle(id);
      return;
    }
    const stamped = { ...next, updated: Math.max(mine.updated, theirs.updated) + 1 };
    this.recs.set(id, stamped);
    this.dirty.set(id, stamped.updated);
    this.merged = true;
  }

  /** The server's tail, taken in. */
  private take(changes: AnyRec[]): void {
    for (const theirs of changes) {
      const mine = this.recs.get(theirs.id);
      if (mine && this.dirty.has(theirs.id)) {
        this.reconcile(theirs);
        continue;
      }
      // Nothing unsent here, so a newer version is simply newer.
      //
      // THE TIE. Equal stamps used to leave every party holding its own copy,
      // so two devices that stamped the same record identically stayed
      // different from each other, silently and for ever. The server is the
      // arbiter, because it is the one thing both devices agree on: it accepts
      // an equal-stamped write whose content differs and bumps its sequence, so
      // its copy is "whichever edit reached the server last". Taking it here is
      // what makes the two converge.
      if (!mine || theirs.updated > mine.updated || (theirs.updated === mine.updated && !sameContent(mine, theirs))) {
        this.recs.set(theirs.id, theirs);
      }
    }
  }

  /** A local delete is an edit that plants the tombstone. */
  del(id: string, now = Date.now()): void {
    const r = this.recs.get(id);
    if (r) this.put({ ...r, deleted: true }, now);
  }

  hasPending(): boolean {
    return this.dirty.size > 0;
  }

  /**
   * Ids refused on the last round trip — by the server, or by the protocol
   * check before sending. `refusals()` says why.
   * They stay dirty on purpose. A refused record is NOT saved anywhere but
   * this device, and forgetting it would leave the app claiming to be synced
   * while one note existed in exactly one place.
   */
  rejected(): string[] {
    return [...this.rejectedIds];
  }

  /**
   * The same ids, each with WHY. A server too old to say is taken to mean
   * size, which was the only refusal it made before it learned to say more.
   */
  refusals(): { id: string; why: RejectReason }[] {
    return [...this.rejectedIds].map((id) => ({ id, why: this.rejectedWhy.get(id) ?? 'too_large' }));
  }

  /** Rows the server counted but could not name on the last round trip. */
  dropped(): number {
    return this.droppedCount;
  }

  /** One round trip: push everything dirty, take the server's tail, advance. */
  async sync(transport: Transport, validate = protocolFault): Promise<void> {
    if (this.known !== KNOWN_NOW || this.bare.size) await this.refill(transport);
    // What other devices changed comes first: a push the server takes replaces
    // the whole record there. Once is enough, as every push brings the tail back.
    if ([...this.dirty.keys()].some((id) => this.recs.has(id) && !validate(this.recs.get(id)!))) {
      const tail = await transport({ cursor: this.cursor, changes: [] });
      this.take(tail.changes);
      this.cursor = tail.cursor;
    }
    // Drains in as many round trips as it takes. A backlog bigger than the
    // limit used to be permanent; now it is merely several requests, and the
    // loop stops the moment a round is not full — which is every ordinary
    // sync, where one round carries everything and the second would be empty.
    for (let merges = 0; ;) {
      const more = await this.syncOnce(transport, validate);
      if (more === 'merged' && ++merges > MERGE_ROUNDS) return; // still owed: the next sync goes on from here
      if (!more) return;
    }
  }

  /**
   * Everything again, once, after an update that knows more fields. The build before it may have dropped one the server
   * kept (fields.ts), and was not told: without this, the next edit here would read as clearing that field.
   */
  private async refill(transport: Transport): Promise<void> {
    const all = await transport({ cursor: 0, changes: [] });
    // An unsent record with nothing to compare it to waits for its own push; the cursor stays, so nothing left out here is passed over.
    this.take(all.changes.filter((r) => !this.dirty.has(r.id) || this.base.has(r.id)));
    for (const theirs of all.changes) this.restore(theirs);
    this.bare.clear();
    this.known = KNOWN_NOW;
  }

  /**
   * An end the build before this one left out of an unsent reminder: not cleared by anybody, so taken from the server's.
   * Not from another folder, which other people may see: the merge keeps that version beside this one.
   */
  private restore(theirs: AnyRec): void {
    const mine = this.recs.get(theirs.id);
    if (!mine || !this.bare.has(theirs.id) || !this.dirty.has(theirs.id) || theirs.deleted) return;
    const [m, t] = [mine, theirs].map((r) => r.payload as unknown as Record<string, unknown>) as [Record<string, unknown>, Record<string, unknown>];
    if (m.folderId !== t.folderId) return;
    const left = END_FIELDS.filter((k) => k in t && !(k in m));
    if (left.length) this.recs.set(mine.id, { ...mine, payload: { ...m, ...Object.fromEntries(left.map((k) => [k, t[k]])) } } as unknown as AnyRec);
  }

  /**
   * One round trip. Returns whether to go round again: a FULL batch went out, so there may be more behind it, or
   * another device changed a record between the pull and the push and the merge is new to send.
   */
  private async syncOnce(transport: Transport, validate: typeof protocolFault): Promise<false | 'full' | 'merged'> {
    // A record that breaks the protocol is not sent: it is refused HERE, by
    // id and reason, and stays dirty — exactly what a server refusal does,
    // without the case where the server cannot name it.
    const local = new Map<string, RejectReason>();
    for (const id of this.dirty.keys()) {
      const rec = this.recs.get(id);
      if (!rec) {
        this.settle(id); // a name with nothing behind it: there is nothing to send, now or later
        continue;
      }
      const fault = validate(rec);
      if (fault) local.set(id, fault);
    }
    const batch = [...this.dirty.keys()].filter((id) => !local.has(id)).slice(0, SYNC_MAX_BATCH);
    const sent = new Map(batch.map((id) => [id, this.dirty.get(id)!]));
    const req: SyncRequest = {
      cursor: this.cursor,
      changes: batch.map((id) => this.recs.get(id)!),
    };
    // Named before it goes: if the answer never comes, the server may hold this version all the same.
    for (const r of req.changes) this.sent.set(r.id, [...(this.sent.get(r.id) ?? []), this.nameOf(r)].slice(-20));
    this.merged = false;
    const res = await transport(req);
    this.take(res.changes);
    this.cursor = res.cursor;
    this.rejectedIds = new Set([...(res.rejected ?? []), ...local.keys()]);
    this.rejectedWhy = new Map(local);
    for (const [id, why] of Object.entries(res.rejectedWhy ?? {})) {
      if (KNOWN_REJECT_REASONS.includes(why)) this.rejectedWhy.set(id, why as RejectReason);
    }
    this.droppedCount = typeof res.dropped === 'number' ? res.dropped : 0;
    // Only forget what we actually sent — an edit made mid-flight stays dirty
    // — and never forget what the server refused, or the record quietly
    // becomes local-only while the app reports everything saved.
    const unseen = new Set(res.unseen ?? []);
    for (const [id, stamp] of sent) {
      if (this.rejectedIds.has(id)) continue;
      if (unseen.has(id)) {
        if (this.dirty.has(id)) this.merged = true; // merged with the version just taken, and still to send
        continue;
      }
      if ((this.dirty.get(id) ?? 0) <= stamp) this.settle(id);
    }
    // A full batch means there may be more behind it. Anything short — which
    // includes every ordinary sync — is the end, and a batch entirely made of
    // records the server REFUSED would otherwise loop for ever on the same
    // ones, since those stay dirty by design.
    if (batch.length === SYNC_MAX_BATCH && [...this.dirty.keys()].some((id) => !sent.has(id) && !local.has(id))) return 'full';
    return this.merged ? 'merged' : false;
  }

  /**
   * Another engine's snapshot of the SAME account, folded into this one.
   *
   * This exists for two browser TABS sharing one localStorage key: each held
   * its own engine and wrote the whole snapshot over the other's on every
   * mutate, so offline, the last tab to write was the only one whose work
   * survived a reload (e2e/twotab.spec.ts held that pinned as a fixme).
   * The `storage` event tells the other tab a write happened; this is what
   * it does with it.
   *
   * The rules are sync's own, not new ones: a strictly newer stamp wins, a
   * missing record is taken, and an EQUAL stamp keeps ours — between two
   * tabs an equal stamp with equal content is the ordinary shared-ancestry
   * case, and with different content it is the two-devices tie, which the
   * SERVER arbitrates when both sides push (adopting here would pick a winner
   * the server never saw). Ours never loses to an older stamp, so nothing an
   * unsent edit says is eaten.
   *
   * A record adopted from the other tab's DIRTY set becomes dirty here too.
   * The other tab would push it eventually — but "eventually" assumes the
   * other tab survives, and the whole reason this record is only in a
   * snapshot is that the network was away. If that tab closes first, this
   * tab is the record's only way to the server. Both tabs pushing the same
   * content is a no-op on the server side.
   *
   * The cursor advances to the higher of the two: the further tab has
   * consumed more of the server's tail, and its snapshot carries what it
   * consumed. What it consumed of a record still unsent here is reconciled as
   * if this tab had pulled it: past that cursor it would never come again,
   * and the next push would write over it unseen.
   *
   * Returns whether anything changed, so the caller can persist the union
   * exactly when there is one — persisting unconditionally would ping-pong
   * storage events between the tabs forever.
   */
  mergeSnapshot(s: Snapshot): boolean {
    let changed = false;
    const theirDirty = new Set(s.dirty);
    const bases = new Map((s.base ?? []).map((r) => [r.id, r]));
    for (const theirs of s.recs) {
      let mine = this.recs.get(theirs.id);
      if (mine && this.dirty.has(theirs.id)) {
        const unsent = theirDirty.has(theirs.id);
        const onServer = unsent ? bases.get(theirs.id) : theirs;
        if (onServer && s.cursor > this.cursor) {
          this.reconcile(onServer);
          if (this.recs.get(theirs.id) !== mine) changed = true;
          mine = this.recs.get(theirs.id)!;
        }
        if (!unsent) continue;
      }
      if (mine && theirs.updated <= mine.updated) continue;
      const wasDirty = this.dirty.has(theirs.id);
      this.recs.set(theirs.id, theirs);
      changed = true;
      if (theirDirty.has(theirs.id)) {
        this.dirty.set(theirs.id, theirs.updated);
        const from = bases.get(theirs.id);
        if (from && !wasDirty) this.base.set(theirs.id, from);
        const sent = s.sent?.[theirs.id];
        if (sent) this.sent.set(theirs.id, [...new Set([...(this.sent.get(theirs.id) ?? []), ...sent])].slice(-20));
      }
    }
    if (s.cursor > this.cursor) {
      this.cursor = s.cursor;
      changed = true;
    }
    return changed;
  }

  /**
   * A snapshot of this account that could not be read at launch, read at last. This engine has synced and been used
   * meanwhile, so an unsent edit in there is not simply older than what is here: it is merged as another device's
   * would be. The rest folds in as mergeSnapshot has it, never one merged here: its stamp may be the later one.
   */
  recover(s: Snapshot): void {
    const unsent = new Set(s.dirty), merged = new Set<string>();
    const bases = new Map((s.base ?? []).map((r) => [r.id, r]));
    for (const held of s.recs) {
      const cur = this.recs.get(held.id);
      if (!cur || !unsent.has(held.id) || sameRecord(cur, held)) continue;
      if (s.sent?.[held.id]?.includes(this.nameOf(cur))) {
        this.put(held); // the server has the copy sent from there, and nothing since
        continue;
      }
      const { rec, lost } = mergeRecords(bases.get(held.id), held, cur);
      if (lost) this.keep(lost, rec);
      if (!sameRecord(rec, cur)) this.put(rec);
      merged.add(held.id);
    }
    this.mergeSnapshot({ ...s, recs: s.recs.filter((r) => !merged.has(r.id)) });
  }

  toSnapshot(): Snapshot {
    for (const id of this.dirty.keys()) {
      const rec = this.recs.get(id);
      const names = this.shown.get(id) ?? [];
      if (rec && names[names.length - 1] !== this.nameOf(rec)) this.shown.set(id, [...names, this.nameOf(rec)].slice(-200));
    }
    // What is unsent goes first, so it can still be told in a snapshot cut short (salvageSnapshot).
    return {
      cursor: this.cursor,
      dirty: [...this.dirty.keys()],
      knows: this.known,
      ...(this.bare.size ? { bare: [...this.bare] } : {}),
      ...(this.sent.size ? { sent: Object.fromEntries(this.sent) } : {}),
      ...(this.base.size ? { base: [...this.base.values()] } : {}),
      recs: [...this.recs.values()],
    };
  }

  static fromSnapshot(s: Snapshot | null): SyncEngine {
    const e = new SyncEngine();
    if (!s) return e;
    e.cursor = s.cursor;
    e.known = s.knows ?? KNOWN_BEFORE;
    for (const r of s.recs) e.recs.set(r.id, r);
    for (const id of s.dirty) e.dirty.set(id, e.recs.get(id)?.updated ?? 0);
    for (const r of s.base ?? []) if (e.dirty.has(r.id)) e.base.set(r.id, r);
    for (const id of s.bare ?? []) if (e.dirty.has(id)) e.bare.add(id);
    // Those builds saved neither what they knew nor what an unsent record was edited from.
    if (s.knows === undefined) for (const id of s.dirty) if (e.recs.get(id)?.type === 'reminder' && !e.base.has(id)) e.bare.add(id);
    for (const [id, keys] of Object.entries(s.sent ?? {})) if (e.dirty.has(id)) e.sent.set(id, keys);
    return e;
  }
}
