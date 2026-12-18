/**
 * How quickly an open surface learns of another device's change, and what it costs the server.
 *
 * The owner, 2026-12-18: "make sure things are auto updating and quickly". Before this, every surface ran one fixed
 * 30 s full sync (the JSON driver decrypts the whole store under its lock for each one) and woke early only on a
 * visibility change, so a visible window was up to 30 s behind and a window refocused without a visibility change, a
 * MindSuite pane switched to, or a network coming back waited the same.
 *
 * Now a surface asks the server's cheap `probe` (spec/protocol.json probeRule: heads only; no record store decrypted or locked) on a
 * cadence set by how present it is, and runs the ordinary full sync only when a head has moved past its cursor, when
 * something local is owed, or on the slow full-sync floor that still carries the partner's shared records. Being shown,
 * focused or back online probes at once. Every sync is the store's own syncNow, so carry-over, normalize and the
 * watch/widget feed run exactly as they always did; this only decides WHEN.
 *
 * Pure: the clock, the timers and the network are the caller's (io), so tests drive it with a fake clock.
 */

/** focused: shown and taking input (a native app in the foreground); visible: shown, not focused; hidden: not shown. */
export type Presence = 'focused' | 'visible' | 'hidden';

/** A store's sequence heads: the own store's and each named space's (the probe's reply, or the engines' cursors). */
export type Heads = { cursor: number; spaces: Record<string, number> };

export const FRESHNESS = {
  /** How often to probe. Focused is what the owner looks at; hidden still probes, slowly, so a cache never goes stale for long. */
  probeMs: { focused: 4_000, visible: 15_000, hidden: 60_000 } as Record<Presence, number>,
  /** The full-sync floor: what the probe cannot see (a partner's shared records) and the fallback for a server without probe. */
  fullMs: { focused: 30_000, visible: 30_000, hidden: 300_000 } as Record<Presence, number>,
  /** Failures double the probe interval up to this. */
  maxBackoffMs: 120_000,
  /** Two nudges this close together (focus and visibilitychange fire as a pair) probe once. */
  nudgeQuietMs: 1_000,
} as const;

/**
 * What the page or app can tell about itself. A display:none iframe (the MindSuite web shell's hidden panes) keeps
 * visibilityState 'visible' and its last size, so the caller says whether its frame is rendered at all (an
 * IntersectionObserver on its root, measured in Chromium and WebKit); not rendered reads as hidden.
 */
export function presenceOf(p: { visible: boolean; focused: boolean; rendered?: boolean }): Presence {
  if (!p.visible || p.rendered === false) return 'hidden';
  return p.focused ? 'focused' : 'visible';
}

/** The interval for a probe after `failures` failed in a row: doubling, capped. */
export function probeInterval(presence: Presence, failures = 0): number {
  const base = FRESHNESS.probeMs[presence];
  return Math.min(base * 2 ** Math.min(Math.max(failures, 0), 10), Math.max(base, FRESHNESS.maxBackoffMs));
}

/** Is any of the probe's heads past what this device holds? A head behind the cursor (a store reset) is not. */
export function headsAhead(probe: Heads, local: Heads): boolean {
  if (probe.cursor > local.cursor) return true;
  for (const [space, head] of Object.entries(probe.spaces ?? {})) {
    if (head > (local.spaces[space] ?? 0)) return true;
  }
  return false;
}

export function sameHeads(a: Heads | null, b: Heads | null): boolean {
  if (!a || !b) return a === b;
  if (a.cursor !== b.cursor) return false;
  const ka = Object.keys(a.spaces ?? {}), kb = Object.keys(b.spaces ?? {});
  return ka.length === kb.length && ka.every((k) => a.spaces[k] === b.spaces[k]);
}

/** Why a nudge came: the surface was shown, focused, resumed, or the network came back. */
export type NudgeReason = 'shown' | 'focus' | 'online' | 'resume';

/** The probe's outcome as the loop needs it. `unsupported`: the server has no probe (an older one): full syncs only. */
export type ProbeResult = { kind: 'heads'; heads: Heads } | { kind: 'unsupported' } | { kind: 'signedout' } | { kind: 'failed' };

export interface FreshnessIO {
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  presence(): Presence;
  /** The engines' cursors, and whether anything local is still owed to the server. */
  local(): Heads & { dirty: boolean };
  probe(): Promise<ProbeResult>;
  /** The store's full sync (syncNow). Resolves true when it reached the server. */
  sync(): Promise<boolean>;
}

/**
 * One sync engine's share of `local().dirty`: its dirty ids, the ones the server refused, and, for an engine whose sync
 * failure the loop's sync() does NOT report, whether its last sync landed.
 *
 * Why `landed`: the store's syncNow runs MealMind's chef space after its own and swallows the chef sync's failure (a
 * 400 from a server without the space, a 503 while MealMind is held for a deploy). Counted as owed while it fails,
 * a recipe edit turned every 4 s probe into a full sync with no backoff (sync() said true, so failures never rose).
 * Not counted, it waits for the full-sync floor, which retries it, as the old 30 s poll did.
 */
export type EngineOwed = { dirty: readonly string[]; refused: Iterable<string>; landed?: boolean };

/** Is anything local owed to a retry? Refused records never are (refusals.ts); see EngineOwed for `landed`. */
export function owedLocally(engines: readonly EngineOwed[]): boolean {
  return engines.some((e) => {
    if (e.landed === false) return false;
    const refused = new Set(e.refused);
    return e.dirty.some((id) => !refused.has(id));
  });
}

/** What the loop decides on one turn: a full sync, a probe, or nothing yet. Exported for the tests. */
export type Step = 'sync' | 'probe' | 'wait';

export type FreshnessState = {
  lastFull: number;     // when the last full sync started (-Infinity: never)
  lastProbe: number;    // when the last probe started
  failures: number;     // probes failed in a row
  probeOff: boolean;    // the server answered that it has no probe
};

/**
 * One turn's decision from the state alone: a full sync when the floor is due; at the probe's time, a full sync instead
 * when something local is still owed (an edit whose push failed: offline, a server error) and otherwise a probe.
 * `dirty` must leave out records the server REFUSED: they stay dirty by design (refusals.ts) and would otherwise turn
 * every probe into a full sync for as long as they exist.
 */
export function stepFor(s: FreshnessState, presence: Presence, now: number, dirty: boolean): Step {
  if (now - s.lastFull >= FRESHNESS.fullMs[presence]) return 'sync';
  if (now - s.lastProbe >= probeInterval(presence, s.failures)) {
    if (dirty) return 'sync';
    if (!s.probeOff) return 'probe';
  }
  return 'wait';
}

/** When the next turn is due, in ms from now (never negative). Without a probe the probe's time still retries owed edits. */
export function nextDelay(s: FreshnessState, presence: Presence, now: number, dirty = false): number {
  const full = s.lastFull + FRESHNESS.fullMs[presence];
  const probe = s.probeOff && !dirty ? Infinity : s.lastProbe + probeInterval(presence, s.failures);
  return Math.max(0, Math.min(full, probe) - now);
}

/**
 * The running loop. `start` takes a full sync's time as the starting point (the store syncs on boot itself), `nudge`
 * is for the moments a surface is shown, focused, resumed or back online, `synced` tells the loop a sync ran from
 * elsewhere (an edit's debounced push) so the floor restarts from it, and `stop` ends it.
 */
export function freshnessLoop(io: FreshnessIO) {
  const s: FreshnessState = { lastFull: io.now(), lastProbe: io.now(), failures: 0, probeOff: false };
  let timer: unknown = null;
  let busy = false;
  let stopped = false;
  let lastNudge = -Infinity;
  /** The heads that last started a sync that LANDED: the same heads never start another (a space whose sync lands
   *  and still does not catch up). A failed sync forgets them, so the next probe chases them again. */
  let chased: Heads | null = null;
  /** A nudge's forced step that arrived while a turn was running: it runs as soon as that turn ends. */
  let owedStep: Step | null = null;

  const schedule = () => {
    if (stopped) return;
    if (timer !== null) io.clearTimer(timer);
    timer = io.setTimer(() => { timer = null; void turn(); }, nextDelay(s, io.presence(), io.now(), io.local().dirty));
  };

  const full = async (): Promise<boolean> => {
    s.lastFull = io.now();
    s.lastProbe = s.lastFull; // a sync is a probe and more
    // A failed sync backs off like a failed probe, so an offline device with an owed edit does not retry every 4 s.
    const ok = await io.sync();
    if (ok) s.failures = 0;
    else s.failures++;
    return ok;
  };

  const probe = async () => {
    s.lastProbe = io.now();
    const r = await io.probe();
    if (stopped) return;
    if (r.kind === 'unsupported') { s.probeOff = true; return; }
    // A dead token: the full sync is what signs out, so let it.
    if (r.kind === 'signedout') { await full(); return; }
    if (r.kind === 'failed') { s.failures++; return; }
    s.failures = 0;
    const local = io.local();
    if (local.dirty || (headsAhead(r.heads, local) && !sameHeads(r.heads, chased))) {
      chased = r.heads;
      if (!(await full())) chased = null;
    }
  };

  const turn = async (forced?: Step) => {
    if (stopped) return;
    if (busy) {
      // A nudge during a probe or sync (the app resumed, a pane was shown) is kept, not dropped: the running turn
      // started before it and cannot answer it. The stronger of two kept steps wins.
      if (forced && forced !== 'wait') owedStep = owedStep === 'sync' || forced === 'sync' ? 'sync' : 'probe';
      else schedule();
      return;
    }
    busy = true;
    try {
      const step = forced ?? stepFor(s, io.presence(), io.now(), io.local().dirty);
      if (step === 'sync') await full();
      else if (step === 'probe') await probe();
    } finally {
      busy = false;
      const next = owedStep;
      owedStep = null;
      if (next && !stopped) void turn(next);
      else schedule();
    }
  };

  schedule();
  return {
    nudge(reason: NudgeReason) {
      if (stopped) return;
      const now = io.now();
      if (now - lastNudge < FRESHNESS.nudgeQuietMs && reason !== 'resume') return;
      lastNudge = now;
      // Coming back after a while (or an app resuming): the floor is due, so go straight to the full sync it would
      // have been — one round trip instead of a probe and then a sync. Otherwise one probe, at once.
      // Owed edits, or a server without a probe, go straight to the sync too.
      const presence = io.presence() === 'hidden' ? 'focused' : io.presence();
      const due = now - s.lastFull >= FRESHNESS.fullMs[presence];
      const step: Step = reason === 'resume' || due || s.probeOff || io.local().dirty ? 'sync' : 'probe';
      s.failures = 0;
      void turn(step);
    },
    synced() {
      s.lastFull = s.lastProbe = io.now();
      schedule();
    },
    stop() {
      stopped = true;
      owedStep = null;
      if (timer !== null) io.clearTimer(timer);
      timer = null;
    },
    /** For tests and diagnostics. */
    state: (): Readonly<FreshnessState> => ({ ...s }),
  };
}
export type FreshnessLoop = ReturnType<typeof freshnessLoop>;
