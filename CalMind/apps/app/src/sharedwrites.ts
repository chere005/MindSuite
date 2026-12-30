/**
 * Writes into a PARTNER's shared lists, answered at once and settled in order.
 *
 * My own lists are local-first: the engine takes the edit, the screen draws it
 * in the same task, and the network trails behind. A partner's records are not
 * mine to hold in an engine, so a write used to be POST, then a re-pull, and
 * only the pull changed what was drawn — two round trips of a tick that did
 * nothing, a second tap acting on the stale record, and pulls whose replies
 * could land out of order and put an old copy back.
 *
 * This keeps the pulled copy (`base`) apart from what I have written since
 * (`writes`) and draws base with those writes laid over it:
 *
 *  - A write is in the drawn view the moment it is made (put() calls onView
 *    before it returns), and goes out later, one at a time, in the order it was
 *    made, so the server sees the same history the screen did.
 *  - A pull replaces `base`, never a write. A write stays over the pulled copy
 *    until a pull that was SENT AFTER the server acknowledged it has landed —
 *    only that pull is guaranteed to contain it. A pull sent earlier can land
 *    late and is simply laid under the write; a pull older than one already
 *    applied is dropped.
 *  - A write the server refuses (HTTP 4xx) is taken back, and so
 *    is every write still QUEUED for that partner: a later write may be built
 *    on the failed one (a reminder added into a section that was never
 *    created), and the usual causes (sharing ended = 403, dead token = 401,
 *    network down) make every later write into that list fail too; the few
 *    record-specific refusals (outside what they share, structure is theirs,
 *    too large) also lose the queued writes behind them, which the notice
 *    tells. Sending them would only land fragments. Writes already
 *    acknowledged stay, and writes made after the take-back go out normally.
 *    The person is told once (onTrouble) that the change to the partner's
 *    list was not saved; the telling stands until dismissed, a later write is
 *    acknowledged or reset() (onRecovered). A pull, even one showing another
 *    partner, never clears it. It is not the own-list offline state, and no
 *    timer clears it.
 *  - Every write says which version it was made on. When the partner has changed the record since, the server writes
 *    nothing and answers with theirs: the two are merged (`merge`) and sent again, a few times at most, then taken back.
 *    An older server has no such answer, and the later write stands there as it always did.
 *  - A lost reply or HTTP 5xx is unconfirmed, never a refusal. Keep its overlay and pause the queue, then re-pull.
 *    Only a pull sent after the loss can settle it: a record at its stamp (or an absent deleted row) confirms it and
 *    releases the queue; an older or absent record takes the write and its dependent queue back. A newer one may never
 *    have taken it in, so the write is merged into that one as above.
 *    If the pull fails or sharing ends, the outcome stays unconfirmed. An acknowledgement for a different partner
 *    cannot settle it; after that partner becomes unreadable the warning lasts until sign-out/reset. No write is sent
 *    again as it was.
 *
 * Nothing here is stored, and nothing is sent again on its own. The WORDS in a write are: keptedits.ts keeps them on the
 * device from the moment put() is called until it answers that they landed, so a refusal, or the app closed before the
 * answer, costs none of them. put()'s promise and onPulled's records are what it goes by.
 *
 * Pure of React and of the transport, so the sequencing can be tested with a
 * fake API that controls latency, failure and the order replies arrive in.
 */

export type SharedRec = { id: string; deleted?: boolean; updated?: number };
/** 'kept': refused, and what was written is kept on this device (keptedits.ts). */
export type SharedTrouble = boolean | 'unconfirmed' | 'kept';

export type PullReply<R extends SharedRec, P> = { partners: P[]; partner: string | null; records: R[] };

export type SharedApi<R extends SharedRec, P> = {
  /**
   * `base` is the stamp of the version the write was made on (0: none). Answers with the partner's version when that one
   * was newer and nothing was written. HTTP refusals reject with a numeric 4xx `status`; every other rejection leaves
   * the outcome unknown.
   */
  put(partner: string, record: R, base: number): Promise<R | void>;
  /** `rec`, made on `seen`, as the records to send now that the partner's is `theirs`; none when theirs says it already. */
  merge(rec: R, seen: R | undefined, theirs: R): R[];
  pull(): Promise<PullReply<R, P>>;
};

export type SharedHooks<R extends SharedRec, P> = {
  /** What the screens draw: the pulled copy with my unsettled writes over it. */
  onView(records: R[]): void;
  /** The partner list of an applied pull, and the records it brought. */
  onPulled(meta: { partners: P[]; partner: string | null; records: R[] }): void;
  /** A write was refused, or a fresh pull showed that the unconfirmed write is absent, and it was taken back. */
  onTrouble(): void;
  /** The trouble is over: a write was acknowledged, or reset. */
  onRecovered(): void;
  /** The reply was lost; a later authoritative pull must determine whether the write landed. */
  onUnconfirmed?(): void;
};

/** How often one write is merged and sent again before it is taken back. */
export const MERGE_SENDS = 5;

type State = 'queued' | 'sent' | 'acked' | 'uncertain';

type Write<R extends SharedRec> = {
  partner: string;
  rec: R;
  /** The version `rec` was made on, and its stamp as the server is told it. */
  from: R | undefined;
  base: number;
  merges: number;
  state: State;
  /** The clock value when the server acknowledged it. */
  ackedAt: number;
  settle: (landed: boolean) => void;
};

export class SharedWrites<R extends SharedRec, P = unknown> {
  private base: R[] = [];
  private partner: string | null = null;
  private writes: Write<R>[] = [];
  /** Ticks on every pull sent and every write acknowledged: the order of events. */
  private clock = 0;
  private appliedPullSent = 0;
  private lastStamp = 0;
  private pumping = false;
  private reconcileDue = false;
  /** A take-back has been reported and nothing has cleared it yet. */
  private troubled = false;
  private unconfirmed = false;
  /** A lost reply belongs to a partner no longer readable; unrelated acknowledgements cannot settle it. */
  private detachedUnconfirmed = false;
  /** Bumped by reset(): replies to requests from before it belong to nobody. */
  private epoch = 0;

  constructor(
    private readonly api: SharedApi<R, P>,
    private readonly hooks: SharedHooks<R, P>,
    private readonly now: () => number = Date.now,
  ) {}

  /** The drawn list: the pulled copy, with the writes in force laid over it. */
  view(): R[] {
    const byId = new Map<string, R>();
    for (const r of this.base) byId.set(r.id, r);
    for (const w of this.writes) {
      if (w.partner !== this.partner) continue;
      if (w.rec.deleted) byId.delete(w.rec.id);
      else byId.set(w.rec.id, w.rec);
    }
    return Array.from(byId.values());
  }

  /** A take-back has been reported and not yet cleared. */
  inTrouble(): boolean {
    return this.troubled;
  }

  /** A person has read and dismissed a known refusal; this never hides a write whose outcome is still unknown. */
  dismissTrouble(): void {
    if (!this.troubled) return;
    this.troubled = false;
    if (!this.unconfirmed) this.hooks.onRecovered();
  }

  /** Writes made and not yet acknowledged by the server. */
  unsettled(): number {
    return this.writes.filter((w) => w.state !== 'acked').length;
  }

  /**
   * Make a write: it is drawn before this returns. `made` is the version it was made on (left out: the one drawn now).
   * The promise settles when the server has answered, a lost reply has been reconciled, or the write was taken back:
   * whether it landed.
   */
  put(partner: string, rec: R, made?: R): Promise<boolean> {
    const from = made?.id === rec.id ? made : this.view().find((r) => r.id === rec.id);
    if (this.partner === null) this.partner = partner;
    return new Promise<boolean>((settle) => {
      this.writes.push({ partner, rec: this.stamped(rec, from), from, base: from?.updated ?? 0, merges: 0, state: 'queued', ackedAt: 0, settle });
      this.emit();
      void this.pump();
    });
  }

  /**
   * Strictly increasing, so two taps in one millisecond still go out as an older and a newer write, and later than any
   * version of the record there is, whatever the partner's clock said: the server keeps the larger stamp.
   */
  private stamped(rec: R, from: R | undefined): R {
    this.lastStamp = Math.max(this.now(), this.lastStamp + 1);
    const versions = [rec, ...(from ? [from] : []), ...this.writes.filter((w) => w.rec.id === rec.id).map((w) => w.rec)];
    return { ...rec, updated: Math.max(this.lastStamp, ...versions.map((r) => (r.updated ?? 0) + 1)) };
  }

  /**
   * Re-read the partner's lists. false when the read failed (the last copy
   * stands). A reply that is older than one already applied is dropped.
   */
  async pull(): Promise<boolean> {
    const epoch = this.epoch;
    const sent = ++this.clock;
    let r: PullReply<R, P>;
    try {
      r = await this.api.pull();
    } catch {
      return false;
    }
    if (epoch !== this.epoch) return false;
    if (sent < this.appliedPullSent) return true;
    this.appliedPullSent = sent;
    if (r.partner !== this.partner) {
      // The partner changed: writes into the old one are not this list's.
      if (this.writes.some(w => w.partner !== r.partner && w.state === 'uncertain')) this.detachedUnconfirmed = true;
      this.dropWhere((w) => w.partner !== r.partner, false);
      this.partner = r.partner;
      // The trouble is NOT cleared here. A partner going to null is how
      // sharing ending looks to the re-read the failed write itself caused
      // (a 403), and with several mutual partners the server then shows the
      // NEXT one: both are the change being lost, not the trouble being over,
      // and a silent switch to another list must not hide it. Only an
      // acknowledged write or reset() clears it.
    }
    this.base = r.records;
    const uncertain = this.writes.find(w => w.state === 'uncertain' && w.partner === r.partner && w.ackedAt < sent);
    if (uncertain) {
      const current = r.records.find(record => record.id === uncertain.rec.id);
      const past = current === undefined ? -1 : (current.updated ?? 0) - (uncertain.rec.updated ?? Infinity);
      if ((uncertain.rec.deleted && !current) || past === 0) {
        this.dropWhere(w => w === uncertain);
        this.recover();
      } else if (past > 0) {
        this.recover();
        this.mergeInto(uncertain, current!);
      } else {
        this.takeBack(uncertain);
        this.unconfirmed = this.detachedUnconfirmed;
        this.reportTrouble();
      }
    }
    // A pull sent after an acknowledgement contains that write: it can go.
    this.dropWhere((w) => w.state === 'acked' && w.ackedAt < sent);
    this.hooks.onPulled(r);
    this.emit();
    void this.pump();
    return true;
  }

  /** Forget everything: signed out, or a different account. */
  reset(): void {
    this.epoch++;
    this.base = [];
    this.partner = null;
    this.reconcileDue = false;
    this.detachedUnconfirmed = false;
    this.recover();
    const gone = this.writes;
    this.writes = [];
    for (const w of gone) w.settle(false);
    this.emit();
  }

  private emit(): void {
    this.hooks.onView(this.view());
  }

  private dropWhere(test: (w: Write<R>) => boolean, landed = true): void {
    const keep: Write<R>[] = [];
    for (const w of this.writes) {
      if (test(w)) w.settle(landed);
      else keep.push(w);
    }
    this.writes = keep;
  }

  /** Send the queue, one write at a time, oldest first. */
  private async pump(): Promise<void> {
    if (this.pumping || this.writes.some(w => w.state === 'uncertain')) return;
    this.pumping = true;
    try {
      for (;;) {
        const w = this.writes.find((x) => x.state === 'queued');
        if (!w) break;
        const epoch = this.epoch;
        w.state = 'sent';
        let wrote = true;
        let failure: unknown;
        let theirs: R | void = undefined;
        try {
          theirs = await this.api.put(w.partner, w.rec, w.base);
        } catch (error) {
          wrote = false;
          failure = error;
        }
        if (epoch !== this.epoch) continue; // reset() already settled it
        if (theirs) {
          this.reconcileDue = true;
          this.mergeInto(w, theirs);
          this.emit();
        } else if (wrote) {
          w.state = 'acked';
          w.ackedAt = ++this.clock;
          // Two acknowledged writes on one record: the older is covered.
          this.dropWhere((x) => x !== w && x.state === 'acked' && x.rec.id === w.rec.id && x.partner === w.partner);
          w.settle(true);
          this.reconcileDue = true;
          this.recover();
        } else {
          const status = (failure as { status?: unknown } | null)?.status;
          if (!(typeof status === 'number' && status >= 400 && status < 500)) {
            w.state = 'uncertain';
            w.ackedAt = ++this.clock;
            this.unconfirmed = true;
            if (w.partner !== this.partner) this.detachedUnconfirmed = true;
            this.hooks.onUnconfirmed?.();
            this.reconcileDue = true;
            break;
          }
          this.takeBack(w);
          this.reconcileDue = true;
          this.reportTrouble();
        }
      }
    } finally {
      this.pumping = false;
    }
    // One re-read once the queue has drained, not one per write: it is what
    // lets acknowledged writes go and what shows a partner's own change.
    if (this.reconcileDue) {
      this.reconcileDue = false;
      void this.pull();
    }
  }

  private reportTrouble(): void {
    this.troubled = true;
    if (this.unconfirmed) this.hooks.onUnconfirmed?.();
    else this.hooks.onTrouble();
  }

  private recover(): void {
    if (this.detachedUnconfirmed) return;
    if (!this.troubled && !this.unconfirmed) return;
    this.troubled = false;
    this.unconfirmed = false;
    this.hooks.onRecovered();
  }

  /**
   * The partner's version is newer than the one `w` was made on, and `w` is not in it: what `w` says is merged into theirs
   * and goes to the head of the queue, behind the records that keep what only theirs said.
   */
  private mergeInto(w: Write<R>, theirs: R): void {
    if (!this.writes.includes(w)) return; // dropped with its partner while it was out
    if (w.partner === this.partner) {
      const drawn = this.base.find((r) => r.id === theirs.id);
      if (!drawn || (drawn.updated ?? 0) <= (theirs.updated ?? 0)) {
        this.base = [...this.base.filter((r) => r !== drawn), ...(theirs.deleted ? [] : [theirs])];
      }
    }
    if (++w.merges > MERGE_SENDS) {
      this.takeBack(w);
      this.reportTrouble();
      return;
    }
    this.dropWhere((x) => x.state === 'acked' && x.rec.id === w.rec.id && x.partner === w.partner); // theirs is newer than those
    // What was written on top of `w` has not seen theirs either: it is to be answered the same way.
    for (const x of this.writes) if (x.state === 'queued' && x.rec.id === w.rec.id && x.partner === w.partner) x.base = Math.min(x.base, w.base);
    const send = this.api.merge(w.rec, w.from, theirs);
    const own = send.find((r) => r.id === w.rec.id);
    const beside = send.filter((r) => r !== own).map((r): Write<R> => (
      { partner: w.partner, rec: this.stamped(r, undefined), from: undefined, base: 0, merges: 0, state: 'queued', ackedAt: 0, settle: () => {} }));
    this.writes.splice(this.writes.indexOf(w), 0, ...beside);
    if (own) {
      w.rec = this.stamped(own, theirs);
      w.from = theirs;
      w.base = theirs.updated ?? 0;
      w.state = 'queued';
    } else {
      this.dropWhere((x) => x === w);
      this.recover();
    }
  }

  /** The write failed: its change, and every write still queued for that partner, goes. */
  private takeBack(failed: Write<R>): void {
    this.dropWhere((w) => w === failed || (w.state === 'queued' && w.partner === failed.partner), false);
    this.emit();
  }
}
