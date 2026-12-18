/**
 * The freshness cadence (src/freshness.ts): how soon an open surface sees another device's change, and how few
 * requests that costs. Driven on a fake clock against a fake server whose head moves when "another device" writes.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  FRESHNESS, freshnessLoop, headsAhead, nextDelay, owedLocally, presenceOf, probeInterval, sameHeads, stepFor,
  type Heads, type Presence, type ProbeResult,
} from '../src/freshness';

const spec = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../../packages/mind-core/spec/protocol.json', import.meta.url)), 'utf8'),
) as { probeRequest: { action: string; spaces: string[] }; probeResponse: { ok: boolean; cursor: number; spaces: Record<string, number> } };

/** A fake clock, timers on it, and a server: `write()` is another device committing a change. */
function rig(opts: {
  presence?: Presence; probe?: 'ok' | 'unsupported' | 'down' | 'signedout'; chefStuck?: boolean;
  /** The store's own shape: a main engine whose failure sync() reports, and MealMind's chef engine whose sync failure
   *  syncNow swallows (store.tsx). local().dirty then comes from owedLocally, as the store computes it. */
  engines?: boolean;
} = {}) {
  let now = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;
  const server = { cursor: 5, chef: 2 };
  const local = { cursor: 5, chef: 2, dirty: false };
  const log: { at: number; what: 'probe' | 'sync' }[] = [];
  const chef = { dirty: [] as string[], refused: [] as string[], syncOk: true, landed: true };
  const r = {
    chef,
    /** Set to hold the next probe open until released: the loop is busy while it is. */
    probeHold: null as null | { release: () => void; wait: Promise<void> },
    /** Hold the next probe open (a slow server); returns its release. */
    holdProbe(): () => void {
      let release = () => {};
      const wait = new Promise<void>((res) => { release = res; });
      r.probeHold = { release, wait };
      return release;
    },
    presence: opts.presence ?? ('focused' as Presence),
    probeMode: opts.probe ?? 'ok',
    syncOk: true,
    server, local, log,
    write() { server.cursor++; },
    writeChef() { server.chef++; },
    get now() { return now; },
    syncs: () => log.filter((e) => e.what === 'sync').map((e) => e.at),
    probes: () => log.filter((e) => e.what === 'probe').map((e) => e.at),
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at || a.id - b.id);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = Math.max(now, t.at);
        t.fn();
        for (let i = 0; i < 5; i++) await Promise.resolve();
      }
      now = end;
    },
    async flush() { for (let i = 0; i < 10; i++) await Promise.resolve(); },
  };
  const loop = freshnessLoop({
    now: () => now,
    setTimer: (fn, ms) => { const id = nextId++; timers.push({ at: now + ms, fn, id }); return id; },
    clearTimer: (h) => { const i = timers.findIndex((t) => t.id === h); if (i >= 0) timers.splice(i, 1); },
    presence: () => r.presence,
    local: () => ({
      cursor: local.cursor, spaces: { chef: local.chef },
      dirty: opts.engines
        ? owedLocally([
          { dirty: local.dirty ? ['mine'] : [], refused: [] },
          { dirty: chef.dirty, refused: chef.refused, landed: chef.landed },
        ])
        : local.dirty,
    }),
    probe: async (): Promise<ProbeResult> => {
      log.push({ at: now, what: 'probe' });
      // The heads as the server had them when it answered: a held probe answers with the heads of its own moment.
      const heads = { cursor: server.cursor, spaces: { chef: server.chef } };
      if (r.probeHold) { const h = r.probeHold; r.probeHold = null; await h.wait; }
      if (r.probeMode === 'unsupported') return { kind: 'unsupported' };
      if (r.probeMode === 'down') return { kind: 'failed' };
      if (r.probeMode === 'signedout') return { kind: 'signedout' };
      return { kind: 'heads', heads };
    },
    sync: async () => {
      log.push({ at: now, what: 'sync' });
      if (!r.syncOk) return false;
      local.cursor = server.cursor;
      if (!opts.chefStuck) local.chef = server.chef;
      local.dirty = false;
      // syncNow: the chef sync runs after the main one and its failure is caught there, so sync() still says true.
      chef.landed = chef.syncOk;
      if (chef.syncOk) chef.dirty = [];
      return true;
    },
  });
  return { r, loop };
}

describe('presence', () => {
  it('reads shown, focused and the display:none iframe', () => {
    expect(presenceOf({ visible: true, focused: true })).toBe('focused');
    expect(presenceOf({ visible: true, focused: false, rendered: true })).toBe('visible');
    expect(presenceOf({ visible: false, focused: true })).toBe('hidden');
    // The MindSuite web shell hides inactive panes with display:none; their visibilityState stays 'visible'.
    expect(presenceOf({ visible: true, focused: false, rendered: false })).toBe('hidden');
    expect(presenceOf({ visible: true, focused: true, rendered: false })).toBe('hidden');
  });
});

describe('the pure rules', () => {
  it('the probe backs off by doubling, capped', () => {
    expect(probeInterval('focused')).toBe(4_000);
    expect(probeInterval('focused', 1)).toBe(8_000);
    expect(probeInterval('focused', 3)).toBe(32_000);
    expect(probeInterval('focused', 50)).toBe(FRESHNESS.maxBackoffMs);
    expect(probeInterval('visible')).toBe(15_000);
    expect(probeInterval('hidden')).toBe(60_000);
  });

  it('heads are ahead only when a head is PAST the cursor; behind is a reset, not news', () => {
    const local: Heads = { cursor: 10, spaces: { chef: 3 } };
    expect(headsAhead({ cursor: 10, spaces: { chef: 3 } }, local)).toBe(false);
    expect(headsAhead({ cursor: 11, spaces: { chef: 3 } }, local)).toBe(true);
    expect(headsAhead({ cursor: 10, spaces: { chef: 4 } }, local)).toBe(true);
    expect(headsAhead({ cursor: 9, spaces: {} }, local)).toBe(false);
    expect(headsAhead({ cursor: 10, spaces: { other: 1 } }, local)).toBe(true);
    expect(sameHeads({ cursor: 1, spaces: { chef: 2 } }, { cursor: 1, spaces: { chef: 2 } })).toBe(true);
    expect(sameHeads({ cursor: 1, spaces: { chef: 2 } }, { cursor: 1, spaces: {} })).toBe(false);
    expect(sameHeads(null, null)).toBe(true);
  });

  it('a refused record (not counted as dirty) never turns probes into full syncs; an owed edit retries at probe time', () => {
    const s = { lastFull: 0, lastProbe: 0, failures: 0, probeOff: false };
    expect(stepFor(s, 'focused', 1_000, true)).toBe('wait');
    expect(stepFor(s, 'focused', 4_000, true)).toBe('sync');
    expect(stepFor(s, 'focused', 4_000, false)).toBe('probe');
    expect(stepFor(s, 'focused', 30_000, false)).toBe('sync');
    expect(nextDelay({ ...s, probeOff: true }, 'focused', 0)).toBe(30_000);
    expect(nextDelay({ ...s, probeOff: true }, 'focused', 0, true)).toBe(4_000);
  });

  it('owed: dirty minus refused, and an engine whose last sync did not land is not counted (its failure is not reported)', () => {
    expect(owedLocally([{ dirty: [], refused: [] }])).toBe(false);
    expect(owedLocally([{ dirty: ['a'], refused: [] }])).toBe(true);
    expect(owedLocally([{ dirty: ['a'], refused: ['a'] }])).toBe(false);
    expect(owedLocally([{ dirty: [], refused: [] }, { dirty: ['r'], refused: [], landed: true }])).toBe(true);
    expect(owedLocally([{ dirty: [], refused: [] }, { dirty: ['r'], refused: [], landed: false }])).toBe(false);
    // The main engine's own failure IS reported (sync() resolves false), so its dirty always counts.
    expect(owedLocally([{ dirty: ['a'], refused: [] }, { dirty: ['r'], refused: [], landed: false }])).toBe(true);
  });

  it('the probe the client sends and reads is the contract\'s', () => {
    expect(spec.probeRequest.action).toBe('probe');
    expect(Object.keys(spec.probeResponse)).toEqual(['ok', 'cursor', 'spaces']);
    // The client compares the reply's heads with its engines' cursors, so the reply must be read as Heads.
    const heads: Heads = { cursor: spec.probeResponse.cursor, spaces: spec.probeResponse.spaces };
    expect(headsAhead(heads, { cursor: 0, spaces: {} })).toBe(false);
  });
});

describe('the loop', () => {
  it('BEFORE was a 30 s poll; a focused surface now sees another device\'s write within one probe (4 s) + its sync', async () => {
    const { r, loop } = rig();
    await r.advance(10_000);
    const before = r.syncs().length;
    r.write();
    const wroteAt = r.now;
    await r.advance(FRESHNESS.probeMs.focused);
    const after = r.syncs().filter((t) => t > wroteAt);
    expect(after.length, 'one sync followed the write').toBe(1);
    expect(after[0]! - wroteAt).toBeLessThanOrEqual(4_000);
    expect(r.local.cursor).toBe(r.server.cursor);
    expect(r.syncs().length).toBe(before + 1);
    loop.stop();
  });

  it('visible but unfocused: within 15 s; hidden: within 60 s', async () => {
    for (const [presence, bound] of [['visible', 15_000], ['hidden', 60_000]] as const) {
      const { r, loop } = rig({ presence });
      await r.advance(7_000);
      r.write();
      const at = r.now;
      await r.advance(bound);
      const first = r.syncs().find((t) => t > at);
      expect(first, presence).toBeDefined();
      expect(first! - at, presence).toBeLessThanOrEqual(bound);
      loop.stop();
    }
  });

  it('costs: with nothing changing, a focused minute is ~13 probes and 2 full syncs; a hidden hour is 60 probes and 12 syncs', async () => {
    {
      const { r, loop } = rig();
      await r.advance(60_000);
      expect(r.syncs().length, 'the 30 s full floor still runs (partner records)').toBe(2);
      expect(r.probes().length).toBeLessThanOrEqual(15);
      loop.stop();
    }
    {
      const { r, loop } = rig({ presence: 'hidden' });
      await r.advance(3_600_000);
      expect(r.syncs().length).toBe(12);
      expect(r.probes().length).toBeLessThanOrEqual(60);
      loop.stop();
    }
  });

  it('a nudge (shown, focus, online) probes at once; a focus+visibility pair probes once', async () => {
    const { r, loop } = rig({ presence: 'visible' });
    await r.advance(5_000);
    r.write();
    loop.nudge('focus');
    loop.nudge('shown');
    await r.flush();
    expect(r.probes().filter((t) => t === 5_000).length).toBe(1);
    expect(r.syncs()).toContain(5_000);
    loop.stop();
  });

  it('shown after the floor has lapsed goes straight to the full sync (one round trip); resume always does', async () => {
    const { r, loop } = rig({ presence: 'hidden' });
    await r.advance(45_000);
    const probesBefore = r.probes().length;
    r.presence = 'visible';
    loop.nudge('shown');
    await r.flush();
    expect(r.syncs()).toContain(45_000);
    expect(r.probes().length).toBe(probesBefore);
    loop.nudge('resume');
    await r.flush();
    expect(r.syncs().filter((t) => t === 45_000).length).toBe(2);
    loop.stop();
  });

  it('a server without probe: full syncs every 30 s, as before, and no probe again', async () => {
    const { r, loop } = rig({ probe: 'unsupported' });
    await r.advance(65_000);
    expect(r.probes().length).toBe(1);
    expect(r.syncs()).toEqual([30_000, 60_000]);
    loop.stop();
  });

  it('a failing probe backs off and recovers', async () => {
    const { r, loop } = rig({ probe: 'down' });
    await r.advance(29_000);
    // 4, 4+8=12, 12+16=28: three probes instead of seven.
    expect(r.probes()).toEqual([4_000, 12_000, 28_000]);
    r.probeMode = 'ok';
    loop.nudge('online');
    await r.flush();
    expect(loop.state().failures).toBe(0);
    loop.stop();
  });

  it('a dead token: the full sync runs, because it is what signs out', async () => {
    const { r, loop } = rig({ probe: 'signedout' });
    await r.advance(4_000);
    expect(r.syncs()).toEqual([4_000]);
    loop.stop();
  });

  it('a space whose sync never catches up is chased once per head, not on every probe', async () => {
    const { r, loop } = rig({ chefStuck: true });
    r.writeChef();
    await r.advance(25_000);
    expect(r.syncs()).toEqual([4_000]);
    r.writeChef();
    await r.advance(4_000);
    expect(r.syncs()).toEqual([4_000, 28_000]);
    loop.stop();
  });

  it('an owed edit (offline) retries at the probe cadence and backs off while the sync keeps failing', async () => {
    const { r, loop } = rig();
    r.syncOk = false;
    r.local.dirty = true;
    await r.advance(29_000);
    expect(r.syncs()).toEqual([4_000, 12_000, 28_000]);
    expect(r.probes()).toEqual([]);
    r.syncOk = true;
    loop.nudge('online');
    await r.flush();
    expect(r.local.dirty).toBe(false);
    loop.stop();
  });

  it('a recipe edit whose MealMind sync keeps failing (503 during a deploy, a server without the chef space) does not turn every probe into a full sync', async () => {
    // Found 2026-12-18: chef dirty counted as owed while the chef sync failed quietly inside syncNow, so sync() said
    // true, failures never rose, and stepFor answered 'sync' at every 4 s probe: 15 full syncs (each a whole-store
    // decrypt under the server's exclusive lock) in one focused minute, against 2 a minute before.
    const { r, loop } = rig({ engines: true });
    r.chef.dirty = ['recipe'];
    r.chef.syncOk = false;
    await r.advance(60_000);
    expect(r.syncs().length, 'the first try, then only the 30 s floor').toBeLessThanOrEqual(3);
    expect(r.probes().length, 'probing carries on, so the main store stays live').toBeGreaterThanOrEqual(10);
    // Another device's write is still seen within a probe.
    r.write();
    const at = r.now;
    await r.advance(FRESHNESS.probeMs.focused);
    expect(r.syncs().find((t) => t > at), 'the main store still follows within one probe').toBeDefined();
    // The chef sync comes back: the next floor sync lands it, and nothing stays owed.
    r.chef.syncOk = true;
    await r.advance(FRESHNESS.fullMs.focused);
    expect(r.chef.dirty).toEqual([]);
    loop.stop();
  });

  it('a recipe edit is retried at the probe cadence while the chef sync is landing (an edit, not a failure)', async () => {
    const { r, loop } = rig({ engines: true });
    await r.advance(5_000);
    r.chef.dirty = ['recipe'];
    await r.advance(FRESHNESS.probeMs.focused);
    expect(r.syncs().length).toBe(1);
    expect(r.chef.dirty).toEqual([]);
    loop.stop();
  });

  it('heads seen ahead, then a failed sync (a network blip): the next probe with the same heads syncs again, not the 30 s floor', async () => {
    const { r, loop } = rig();
    await r.advance(2_000);
    r.write();
    r.syncOk = false;
    await r.advance(2_000); // the 4 s probe: heads ahead, the sync fails
    expect(r.syncs()).toEqual([4_000]);
    r.syncOk = true;
    // One failure doubles the probe to 8 s; that probe sees the same heads and must chase them again.
    await r.advance(8_000);
    expect(r.syncs()).toEqual([4_000, 12_000]);
    expect(r.local.cursor).toBe(r.server.cursor);
    loop.stop();
  });

  it('a resume or shown nudge while a probe is in flight is not dropped: it runs as soon as the probe ends', async () => {
    const { r, loop } = rig({ presence: 'visible' });
    await r.advance(5_000);
    const release = r.holdProbe();
    loop.nudge('focus'); // starts a probe that hangs (a slow server)
    await r.flush();
    expect(r.probes()).toEqual([5_000]);
    r.write();
    loop.nudge('resume'); // the app came back: owed a full sync
    await r.flush();
    expect(r.syncs()).toEqual([]);
    // Released at once: it answers with the heads from before the write, so it chases nothing. The resume's full sync
    // must follow it now, not at the next 15 s probe.
    release();
    await r.flush();
    expect(r.syncs()).toEqual([5_000]);
    expect(r.local.cursor).toBe(r.server.cursor);
    loop.stop();
  });

  it('a sync made elsewhere (an edit\'s push) restarts the floor', async () => {
    const { r, loop } = rig();
    await r.advance(20_000);
    loop.synced();
    await r.advance(20_000);
    expect(r.syncs()).toEqual([]);
    await r.advance(10_000);
    expect(r.syncs()).toEqual([50_000]);
    loop.stop();
  });

  it('stop ends it', async () => {
    const { r, loop } = rig();
    loop.stop();
    loop.nudge('focus');
    await r.advance(120_000);
    expect(r.log).toEqual([]);
  });
});
