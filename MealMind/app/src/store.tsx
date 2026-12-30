/**
 * The app's one stateful seam: a React context wrapping core's SyncEngine.
 * Local-first — every edit lands in the engine immediately and renders from it;
 * persistence (AsyncStorage) and the server round-trip trail behind, debounced.
 * The engine, merge rules and normalization all live in @calmind/core; this file
 * only wires them to React, storage, the app lifecycle and the watch.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { forgetMealStorage, readMealStorage } from './storage';
import { openAccountCache, persistAccount, savedFrom, saveMakingRoom, writeAccountSnapshot, type AccountHold } from './snaphold';
import { watchForUpdate } from './update';
import { SyncEngine, KNOWS, LOCAL_USER, adoptLocalStore, adoptedInto, foldAdopted, lastDeleted, normalize, parseSnapshot, prefsOf, folderApp, recLabel, salvageSnapshot, shareOf, sharedEdit, undeleted, type AnyRec, type Rec, type Shared, type Snapshot } from '@calmind/core';
import { apiPost, SYNC_SPACE, type Session, syncTransport, ApiError, restoreWebSession } from './api';
import { applyTheme, type ThemeName } from './theme';
import { defaultServerUrl } from './config';
import { SharedWrites, type SharedTrouble } from './sharedwrites';
import { accountOptional, localSnapshotKey, snapshotKey, snapshotOwner } from './accountmode';
import { DAMAGED_OVER, damagedLine, dropSpent, setAside } from './damagedcache';
import { owedName, signOutLine, wasWarned } from './signoutwarn';
import { useKept, type Kept, type SharedWords } from './usekept';

/**
 * Storage is per-INSTANCE, because on the web it is per-ORIGIN and prod, test
 * and dev share one.
 *
 * seancheren.com/calmind, /test/calmind and /dev/calmind differ only by PATH,
 * and localStorage does not care about paths. So one `calmind.session` key was
 * read by all three: loading prod restored the session test had written, and
 * because a Session carries its own serverUrl, the prod page went on talking
 * to TEST while looking like prod. The owner, 2026-08-20: "my account seems there
 * at seancheren.com/calmind even on web" — it was, and it was test's.
 *
 * The tag is derived from the API this instance would use, so instances are
 * separated by the one thing that actually distinguishes them. Subdomains will
 * separate the origins too and make this redundant on the web; it stays
 * because NATIVE has no origin at all, and a device that switches servers
 * should not inherit the other one's snapshot either.
 */
const instanceTag = (): string => {
  const url = defaultServerUrl();
  // Host + path, minus the api filename: short, stable, and readable in a
  // storage inspector, which a hash would not be.
  return url.replace(/^https?:\/\//, '').replace(/\/api\/index\.php$/, '').replace(/[^A-Za-z0-9.]+/g, '_');
};

/**
 * `mealmind.`, not `calmind.` — and this matters more here than the comment
 * above already says. MealMind is served from the SAME ORIGIN as CalMind
 * (seancheren.com), so the two share one localStorage exactly the way prod and
 * test used to. Under the CalMind prefix this app would read CalMind's
 * snapshot on first load and write its own over the top of it: two different
 * stores, one key, last writer wins.
 *
 * The instance tag stays, because both apps point at the same API host and the
 * tag is what separates a device that has switched servers from one that has
 * not.
 *
 * readMealStorage migrates these keys on first read to preserve existing
 * sessions and the device's copy of unsynced edits.
 */
const SESSION_KEY = `mealmind.session@${instanceTag()}`;
const snapKey = (user: string) => snapshotKey('mealmind', user, instanceTag());
/** How many launches/sign-ins in a row storage refused to read the account
 *  snapshot (snaphold.ts); reset by a read that works. */
const snapRefusedKey = (user: string) => `mealmind.snapRefused.${user}@${instanceTag()}`;

/**
 * No-account LOCAL MODE (account-optional builds only; see accountmode.ts):
 * the device's records under their own key, `mealmind.snapshot.~local@<tag>`.
 * `~` is outside the username alphabet, so this can never be an account's.
 */
const OPTIONAL = accountOptional();
const localKey = () => localSnapshotKey('mealmind', instanceTag());

/**
 * Forget the stored session — and if storage refuses to delete it, leave
 * something behind that cannot be read as one.
 *
 * Both callers already treat the removal as allowed to fail, and say why:
 * clearing memory is what signs you out, so a refusing store must never take
 * the sign-out with it. That is right, and normally the leftover is harmless
 * because the server revokes the token on logout — proven, not assumed: with
 * removeItem throwing, the token stays on disk and the next launch still
 * lands on the login page, because the server rejects it.
 *
 * OFFLINE it does not. There is no server to reject anything, so the launch
 * path restores the session and shows that account's cached snapshot on a
 * device where Sign out was pressed. Narrow — it needs a storage failure AND
 * no network — but the whole point of the rule about silent write failures
 * is that this is the shape they take.
 *
 * A null marker also leaves the launch path signed out if deletion fails.
 */
async function forgetSession(): Promise<void> {
  await forgetMealStorage(SESSION_KEY);
}

// 'refused' is not a kind of offline: the connection is fine and the server
// answered. One record is simply too big to store, and it is still sitting
// on this device only.
type SyncState = 'idle' | 'syncing' | 'offline' | 'refused';

export type PartnerBadge = { name: string; mutual: boolean };

type Store = {
  ready: boolean;
  session: Session | null;
  recs: AnyRec[];
  syncState: SyncState;
  /** This device could not write its local copy — a reload would lose work. */
  persistFailed: boolean;
  /** Saved lists on this device were damaged and moved aside: the line saying so, for this launch. */
  damagedNote: string | null;
  /** Edits a sign-out would lose, in one line (null: none, or just said: go ahead). Tries to save and send them first. */
  beforeSignOut: () => Promise<string | null>;
  /** Names of records the server refused, so a warning can name them. */
  refusedLabels: string[];
  /** Why: too long (the user's to fix) or malformed (the app's bug). */
  refusedWhy: 'too_large' | 'invalid';
  /** A known refusal (with what was written kept here, or not), or a lost reply awaiting reconciliation; see sharedwrites.ts. */
  sharedTrouble: SharedTrouble;
  dismissSharedTrouble: () => void;
  signIn: (s: Session) => Promise<void>;
  signOut: () => Promise<void>;
  /** The server stopped honouring the session (a 401), as opposed to Sign out: the sign-in card says so (SESSION_ENDED). */
  sessionEnded: boolean;
  clearDeletedAccount: () => Promise<void>;
  setSession: (s: Session) => Promise<void>; // token refresh (password change)
  mutate: (fn: (engine: SyncEngine) => void) => void;
  syncNow: () => Promise<void>;
  /** Restore the most recently deleted reminder/event/note/habit, and say
   *  what came back. null when there is nothing to undo. */
  undoLastDelete: () => string | null;
  /** Sharing: the first mutual partner's shared records, read-only copies
   *  refreshed with every sync; writes go through sharedPut, never the
   *  engine — a partner's store is not ours to hold a cursor into. */
  partners: PartnerBadge[];
  sharedPartner: string | null;
  /** My display label for the partner (share-window rename), else the name. */
  sharedPartnerLabel: string | null;
  sharedRecs: AnyRec[];
  /** Those two, for core: `pulled` once the server has answered, until when a shared folder may only be late. */
  shared: Shared;
  /** `words`: what the person wrote in it, kept on this device until their list has it; null for a tick, left out where it is `rec`. */
  sharedPut: (rec: AnyRec, made?: AnyRec, words?: SharedWords) => Promise<boolean>;
  /** What is on this device only, and what can be done with it (components/KeptHere.tsx). */
  kept: Kept;
  /** No-account local mode (account-optional builds only, always false
   *  otherwise): the records live on this device alone, `session` is null so
   *  nothing that needs a server runs, and there is no sync. */
  localMode: boolean;
  /** Local mode with the sign-in card open over it (Settings → Sign in). */
  signInOpen: boolean;
  openSignIn: () => void;
  /** Back from the sign-in card to local use. */
  closeSignIn: () => void;
};

const Ctx = createContext<Store | null>(null);
export const useStore = () => useContext(Ctx)!;

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const engineRef = useRef(new SyncEngine());
  const [ready, setReady] = useState(false);
  const [session, setSessionState] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const [recs, setRecs] = useState<AnyRec[]>([]);
  const [syncState, setSyncState] = useState<SyncState>('idle');
  const [persistFailed, setPersistFailed] = useState(false);
  const [damagedNote, setDamagedNote] = useState<string | null>(null);
  /** The last save of my own snapshot failed (or its key is held): edits still unsent are in memory only. */
  const mineUnsavedRef = useRef(false);
  /** This account may still have damaged copies: looked at after a sync, until those left hold something nobody read. */
  const damagedLeftRef = useRef(false);
  const signOutToldRef = useRef<{ owed: string; at: number } | null>(null);
  /** The names of records the server refused, for a message that can point. */
  const [refusedLabels, setRefusedLabels] = useState<string[]>([]);
  const [refusedWhy, setRefusedWhy] = useState<'too_large' | 'invalid'>('too_large');
  const [sharedTrouble, setSharedTrouble] = useState<SharedTrouble>(false);
  const [partners, setPartners] = useState<PartnerBadge[]>([]);
  const [sharedPartner, setSharedPartner] = useState<string | null>(null);
  const [sharedPulled, setSharedPulled] = useState(false);
  const [sharedRaw, setSharedRaw] = useState<AnyRec[]>([]);
  const timers = useRef<{ persist?: ReturnType<typeof setTimeout>; sync?: ReturnType<typeof setTimeout> }>({});
  const persistQueue = useRef<Promise<void>>(Promise.resolve());

  /*
   * Local mode (OPTIONAL builds only; every one of these stays at its initial
   * value otherwise, so none of the code reading them changes anything).
   * Ported from CalMind's store, which carries the full reasoning.
   *
   * localRef is the pseudo-session: true while the engine holds the LOCAL
   * store, persisted under localKey() and never synced. `session` stays null
   * through it, which is what keeps every network path shut.
   */
  const localRef = useRef(false);
  const [localMode, setLocalMode] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [sessionEnded, setSessionEnded] = useState(false);
  /** The local key holds bytes this device could neither read nor move aside: never written over. */
  const holdLocalRef = useRef(false);
  /** Ids adopted from the local store at sign-in, folded once more after the first sync.
   *  TODO(local mode): memory only; see CalMind's store for what closing the app before that sync costs. */
  const pendingFoldRef = useRef<Set<string> | null>(null);
  /** The local key must go once an account snapshot holding the merge is on disk. */
  const pendingLocalClearRef = useRef(false);
  /** The signed-in account's snapshot key, when storage refused to read it
   *  at sign-in or launch (snaphold.ts). The engine started empty, so saving
   *  it would write over bytes never read, unsent edits and all: nothing
   *  writes that key while held, and the device says it is not saving.
   *  persistNow reads it again before each save and lifts the hold once it
   *  reads; failing that, the next launch reads it again. */
  const holdAccountRef = useRef<AccountHold>({ held: false });
  /** syncSoon, for persistNow (declared before it): held edits merged back
   *  in are dirty and owed to the server now. */
  const syncSoonRef = useRef<() => void>(() => {});

  // Seeding starters against an EMPTY engine that simply hasn't pulled yet would
  // duplicate everything the server already holds — normalize only runs once the
  // store is hydrated: a snapshot with a cursor, or one completed sync.
  const hydratedRef = useRef(false);

  /** Re-render from the engine, keeping the shape guarantees. */
  const refresh = useCallback(() => {
    const engine = engineRef.current;
    if (hydratedRef.current) {
      const { added, edited } = normalize(engine.all());
      for (const r of [...added, ...edited]) engine.put(r);
    }
    setRecs(engine.all());
  }, []);

  // Persist IMMEDIATELY on every change — a debounce here meant an edit made
  // just before a reload never reached the snapshot and quietly vanished
  // (caught by the e2e drag spec). Only the network round-trip is debounced.
  const persistNow = useCallback((user: string) => {
    const local = user === LOCAL_USER;
    const s = sessionRef.current;
    if (local ? !localRef.current : !s || snapshotOwner(s) !== user) return persistQueue.current;
    // A failure here used to be swallowed whole. It is the quietest kind of
    // loss there is: everything keeps working, and then a reload comes back
    // to yesterday. Storage refuses for ordinary reasons — a full quota, a
    // browser wiping site data — so say it rather than carry on as if saved.
    // The hold and engine are taken NOW, not when the queued task runs: a
    // sign-out or sign-in swaps both refs in the meantime, and an unheld
    // replacement hold read late let this save write over the unread bytes.
    const hold = holdAccountRef.current;
    const engine = engineRef.current;
    const snapshot = JSON.stringify(engine.toSnapshot());
    const write = persistQueue.current
      .catch(() => {})
      .then(async () => {
        // Local bytes this device could not read or move aside are never
        // written over (enterLocal); saying so is the failure below.
        if (local && holdLocalRef.current) throw new Error('local store held');
        if (local) return saveMakingRoom(localKey(), engine, () => AsyncStorage.setItem(localKey(), snapshot));
        // An account key held for an unread snapshot: try the read again
        // first. Once it reads, its bytes (unsent edits and all) are merged
        // into the engine, the hold lifts and this save writes the union,
        // owed to the server now rather than at the next poll. While it is
        // still held the write is refused, which is persistFailed below.
        await persistAccount(snapKey(user), snapRefusedKey(user), hold, engine, snapshot, () => {
          if (holdAccountRef.current === hold && hold.damaged) { setDamagedNote(hold.damaged); damagedLeftRef.current = true; }
          refresh();
          syncSoonRef.current();
        });
      });
    persistQueue.current = write
      .then(async () => {
        setPersistFailed(false);
        if (engineRef.current === engine) mineUnsavedRef.current = false;
        // Signed in from local mode and the merged snapshot did not reach
        // disk then: this one holds the merge, so the local copy may go now.
        if (!local && pendingLocalClearRef.current) {
          await AsyncStorage.removeItem(localKey()).then(() => { pendingLocalClearRef.current = false; }, () => {});
        }
      })
      .catch(() => {
        setPersistFailed(true);
        if (engineRef.current === engine) mineUnsavedRef.current = true;
      });
    return persistQueue.current;
  }, [refresh]);

  // The partner's lists: the pulled copy with my unsettled writes laid over it
  // (see sharedwrites.ts). THE SPACE rides on the sharing calls as well as on
  // sync: without it a read drew the partner's CALMIND folders inside this app
  // (the owner, 2026-08-21). The transport reads the session at call time.
  const sharedWrites = useRef<SharedWrites<AnyRec, PartnerBadge> | null>(null);
  if (!sharedWrites.current) {
    sharedWrites.current = new SharedWrites<AnyRec, PartnerBadge>(
      {
        put: async (partner, record, base) => {
          const s = sessionRef.current;
          if (!s) throw new Error('signed out');
          const reply = await apiPost<{ unseen?: string[]; changes?: AnyRec[] }>(s.serverUrl, { action: 'shared_put', space: SYNC_SPACE, partner, record, base, knows: KNOWS }, s.token);
          return reply.unseen?.includes(record.id) ? reply.changes?.find((r) => r.id === record.id) : undefined;
        },
        merge: sharedEdit,
        pull: async () => {
          const s = sessionRef.current;
          if (!s) throw new Error('signed out');
          return apiPost<{ partners: PartnerBadge[]; partner: string | null; records: AnyRec[] }>(
            s.serverUrl, { action: 'shared_pull', space: SYNC_SPACE, merges: 1 }, s.token,
          );
        },
      },
      {
        onView: setSharedRaw,
        onPulled: ({ partners: p, partner, records }) => {
          keptHere.pulled(partner, records);
          setPartners(p);
          setSharedPartner(partner);
          setSharedPulled(true);
        },
        // Partner writes are not retried. Known refusals can be dismissed; lost replies await a later pull.
        onTrouble: () => setSharedTrouble(true),
        onRecovered: () => { setSharedTrouble(false); keptHere.recovered(); },
        onUnconfirmed: () => setSharedTrouble('unconfirmed'),
      },
    );
  }

  const pullShared = useCallback(() => sharedWrites.current!.pull(), []);

  // Writes to the partner's lists nobody has yet, and the damaged copies: both only on this device (usekept.ts).
  const { api: keptHere, kept, trouble: keptTrouble, unsaved: keptUnsaved } = useKept<PartnerBadge>({
    prefix: 'mealmind', tag: instanceTag(),
    signedIn: () => sessionRef.current !== null,
    writes: () => sharedWrites.current!,
    places: () => {
      const s = sessionRef.current;
      if (s) return [{ key: snapKey(snapshotOwner(s)), what: 'own', salvage: salvageSnapshot }];
      return localRef.current ? [{ key: localKey(), what: 'local', salvage: salvageSnapshot }] : [];
    },
    recs: () => engineRef.current.all(),
    putOwn: async (rec) => {
      const engine = engineRef.current;
      mutateRef.current?.((e) => e.put(rec));
      await persistQueue.current;
      return engineRef.current === engine && !mineUnsavedRef.current;
    },
  });

  /**
   * Everything that has to let go when there is no longer a session — whether
   * you pressed Sign out or the server stopped recognising your token. Both
   * roads end on the login page, and it was only ever one of them that tidied
   * up: a 401 dropped the session and left the records, the partner and the
   * theme behind, so the login card rendered in the departed user's colours
   * and contradicted the line that says it always renders midnight.
   */
  const clearSession = useCallback(() => {
    keptHere.close(); // what it kept stays on disk for this account's next sign-in
    engineRef.current = new SyncEngine();
    hydratedRef.current = false;
    mineUnsavedRef.current = false;
    damagedLeftRef.current = false;
    signOutToldRef.current = null;
    setDamagedNote(null);
    holdAccountRef.current = { held: false };
    setSessionState(null);
    setRecs([]);
    setPartners([]);
    setSharedPartner(null);
    setSharedPulled(false);
    sharedWrites.current?.reset();
    // Whatever a sign-in from local mode left to finish belonged to that account.
    pendingFoldRef.current = null;
    pendingLocalClearRef.current = false;
    applyTheme('midnight'); // the login page always renders midnight
  }, [keptHere]);

  /**
   * Open the LOCAL store (account-optional builds only): at launch with no
   * session, and on the way out of an account. Normally the key is gone after
   * a sign-in took its records, so this is an empty store growing its
   * starters (the shopping list and pantry included). A key still there (the
   * merge was never confirmed on disk) is loaded, not replaced. Bytes that
   * will not parse are moved aside first; if they cannot be read or moved,
   * local writes are HELD and the device says it cannot save.
   */
  const enterLocal = useCallback(async () => {
    const key = localKey();
    let raw: string | null = null;
    let unreadable = false;
    try {
      raw = await AsyncStorage.getItem(key);
    } catch {
      unreadable = true;
    }
    const parsed = unreadable ? ({ kind: 'damaged' } as const) : parseSnapshot(raw);
    holdLocalRef.current = false;
    if (parsed.kind === 'damaged') {
      if (unreadable || raw === null || !(await setAside(key, raw, AsyncStorage, Date.now()))) holdLocalRef.current = true;
      if (raw !== null) setDamagedNote(damagedLine(0, !holdLocalRef.current));
    }
    engineRef.current = SyncEngine.fromSnapshot(parsed.kind === 'ok' ? parsed.snap : raw === null ? null : salvageSnapshot(raw));
    hydratedRef.current = true; // nothing to pull: starters are safe to seed now
    localRef.current = true;
    setLocalMode(true);
    setSignInOpen(false);
    refresh();
    persistNow(LOCAL_USER); // the starters keep their ids across launches
  }, [refresh, persistNow]);

  /** After an account is gone (sign-out, a dead token, deletion): local mode
   *  with whatever the local key holds — normally nothing, as the last
   *  sign-in took it. A no-op unless the build is account-optional. */
  const afterAccount = useCallback(async () => {
    if (!OPTIONAL) return;
    setReady(false); // not the Login card, not a half-loaded store: a blank page for one read
    try {
      await enterLocal();
    } finally {
      setReady(true);
    }
  }, [enterLocal]);

  // One sync at a time. The poll fires every 30 seconds regardless of whether
  // the last one finished, so a request that hangs — accepted, never answered —
  // used to have another started on top of it, and another, for as long as the
  // stall lasted: four in ninety-five seconds, measured, each holding a socket
  // and none of them ever recovering. Two concurrent syncs of one engine are
  // no use even when the network is healthy; they race the same dirty set.
  const syncing = useRef(false);
  // …but a request that arrives DURING one is remembered, not dropped. The
  // guard alone traded a pile-up for a delay: an edit made while a slow sync
  // was in flight had its debounced push skipped, and then waited for the
  // thirty-second poll, because the running sync only carries what was dirty
  // when it STARTED. One extra pass afterwards costs nothing and is what the
  // debounce was promising in the first place.
  const syncAgain = useRef(false);

  const syncNow = useCallback(async () => {
    const s = sessionRef.current;
    if (!s) return;
    if (syncing.current) { syncAgain.current = true; return; }
    const engine = engineRef.current;
    syncing.current = true;
    setSyncState('syncing');
    // The OUTER try exists only for the finally: the 401 path below returns
    // early, and a flag released on some exits and not others wedges syncing
    // for the life of the page — a worse bug than the pile-up it prevents.
    try {
    try {
      await engine.sync(syncTransport(s));
      if (sessionRef.current !== s) return;
      hydratedRef.current = true; // the server has spoken — seeding is safe now
      // Signed in from local mode: only now does this device know every
      // starter the account already had (its shopping list and pantry), so
      // fold the adopted ones into them (localmerge.ts) and push the fold.
      if (pendingFoldRef.current) {
        const adopted = pendingFoldRef.current;
        pendingFoldRef.current = null;
        const puts = foldAdopted(engineRef.current.toSnapshot().recs, adopted);
        for (const r of puts) engineRef.current.put(r);
        if (puts.length > 0) syncAgain.current = true;
      }
      // WHICH record was refused, not merely that one was. "A note is too
      // long to save" in an app holding hundreds of them leaves you to find
      // it yourself, and the note is by definition not the one on screen.
      //
      // And WHY. Too long is the user's to fix, so those are named first; a
      // malformed record is the app's bug, and calling it "too long" sent
      // people hunting for a length problem that was not there (CalMind #84).
      const refusals = engineRef.current.refusals();
      const tooLong = refusals.filter((r) => r.why === 'too_large');
      const shown = tooLong.length > 0 ? tooLong : refusals;
      const snap = engineRef.current.toSnapshot().recs;
      setRefusedLabels(shown.map(({ id }) => {
        const rec = snap.find((r) => r.id === id);
        return rec ? recLabel(rec) : id;
      }));
      setRefusedWhy(tooLong.length > 0 || refusals.length === 0 ? 'too_large' : 'invalid');
      setSyncState(refusals.length > 0 ? 'refused' : 'idle');
      void pullShared();
      // A sync that left nothing to send: the damaged copies whose every unsent change came out of them are spent.
      if (damagedLeftRef.current && !holdAccountRef.current.held && !engine.hasPending()) {
        damagedLeftRef.current = false;
        const { left } = await dropSpent(snapKey(snapshotOwner(s)), AsyncStorage, savedFrom(engine));
        if (OPTIONAL) await dropSpent(localKey(), AsyncStorage, async (raw) => adoptedInto(salvageSnapshot(raw).recs, engine.toSnapshot().recs));
        if (sessionRef.current !== s) return;
        if (left === 0) setDamagedNote((was) => (was ? DAMAGED_OVER : was));
      }
    } catch (e) {
      if (sessionRef.current !== s) return;
      // Offline is normal for a local-first app; a dead token is not.
      setSyncState('offline');
      if (e instanceof ApiError && e.status === 401) {
        // The removal is allowed to fail — persistNow already documents that
        // storage refuses for ordinary reasons — but it must not take the
        // sign-out with it. Unguarded, a throw here escaped this catch
        // entirely (an unhandled rejection, since every caller does `void
        // syncNow()`) AND left the dead session on disk to be restored on the
        // next launch. Clearing memory is what actually signs you out; the
        // disk copy is a cache.
        // Edits storage refused so far exist in this engine alone: one more try to save them for the next sign-in.
        if (mineUnsavedRef.current && engine.toSnapshot().dirty.length > 0) await persistNow(snapshotOwner(s));
        await forgetSession();
        clearSession();
        setSessionEnded(true);
        void afterAccount();
        return;
      }
    }
    refresh();
    persistNow(snapshotOwner(s));
    } finally {
      syncing.current = false;
      // Only if there is still a session: the 401 path above clears it and
      // returns through here, and syncing after a sign-out is both useless and
      // a way to resurrect a dead token's error.
      if (syncAgain.current && sessionRef.current) {
        syncAgain.current = false;
        void syncNow();
      } else {
        syncAgain.current = false;
      }
    }
  }, [refresh, persistNow, pullShared, afterAccount]);

  // Every caller fires this and forgets it (`void sharedPut(...)`). The write
  // is drawn at once and sent in order; a refusal (sharing ending a moment
  // earlier is a 403, a dead token a 401) takes back that change and every write
  // still queued for the partner and says it was not saved. A lost reply pauses and re-pulls before deciding; the re-read drops rows that are no longer
  // ours to touch. No retry (sharedwrites.ts); what was WRITTEN is on this device until their list has it (usekept.ts).
  // `made`: the version it was made on, where that is not the one drawn now. Answers whether it landed.
  const sharedPut = useCallback((rec: AnyRec, made?: AnyRec, words?: SharedWords) => keptHere.put(rec, made, words), [keptHere]);

  const syncSoon = useCallback(() => {
    clearTimeout(timers.current.sync);
    timers.current.sync = setTimeout(() => void syncNow(), 800);
  }, [syncNow]);
  syncSoonRef.current = syncSoon;

  // session in a ref so the periodic sync closure never goes stale.
  sessionRef.current = session;

  /**
   * The newest tombstone, restored.
   *
   * Read from the SNAPSHOT rather than `recs`: the engine's all() filters
   * deleted records out, so the live list this app renders from cannot see a
   * tombstone at all. Passing that list here would find nothing, for ever,
   * and the menu would look like a feature nobody had asked for.
   */
  const mutateRef = useRef<((fn: (engine: SyncEngine) => void) => void) | null>(null);
  const undoLastDelete = useCallback((): string | null => {
    const gone = lastDeleted(engineRef.current.toSnapshot().recs);
    if (!gone) return null;
    const label = recLabel(gone);
    mutateRef.current?.((e) => e.put(undeleted(gone)));
    return label;
  }, []);

  const mutate = useCallback(
    (fn: (engine: SyncEngine) => void) => {
      fn(engineRef.current);
      refresh();
      if (sessionRef.current) {
        persistNow(snapshotOwner(sessionRef.current));
        syncSoon();
      } else if (localRef.current) {
        persistNow(LOCAL_USER); // local mode: saved, never sent
      }
    },
    [refresh, persistNow, syncSoon],
  );
  mutateRef.current = mutate;


  /**
   * The OTHER tab's writes, folded in as they land (web only — native has one
   * JS runtime and no second tab). Two tabs share one snapshot key and each
   * used to write the whole snapshot over the other's, so offline, a reload
   * kept only the last writer's work — e2e/twotab.spec.ts, a fixme since
   * 2026-08-11. The owner's "get all of that done" (2026-08-19) unblocked it; of
   * the three options the TODO entry laid out, this is the recommended one —
   * the listener reuses machinery that already exists.
   *
   * The merge itself is core's (SyncEngine.mergeSnapshot, sync's own LWW
   * rules), so a mid-sentence arrival cannot eat the sentence any more than a
   * server pull can: the editor's draft state survives a re-render, which is
   * the protection clobber.spec pins. Persisting only when something CHANGED
   * is what stops the two tabs ping-ponging storage events forever — tab A
   * persists the union, tab B folds A's half in and persists once more, and
   * the third bounce merges nothing and writes nothing.
   *
   * The `storage` event only ever fires in the tabs that did NOT write, so
   * none of this runs in the tab whose keystroke it was.
   */
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const onStorage = (ev: StorageEvent) => {
      const s = sessionRef.current;
      if (keptHere.otherTab(ev.key, ev.newValue)) return;
      // Local mode is a store of its own, on the same terms.
      const user = s ? snapshotOwner(s) : localRef.current ? LOCAL_USER : null;
      if (!user || ev.key !== (s ? snapKey(user) : localKey()) || !ev.newValue) return;
      let snap: Snapshot | null = null;
      try {
        snap = JSON.parse(ev.newValue) as Snapshot;
      } catch {
        return; // a corrupt snapshot is a cache problem, not a merge input
      }
      if (!snap || !Array.isArray(snap.recs)) return;
      if (engineRef.current.mergeSnapshot(snap)) {
        refresh();
        persistNow(user); // the union, so a reload right now loses neither tab
        if (s) syncSoon(); // and offer it to the server when there is one
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [refresh, persistNow, syncSoon, keptHere]);

  /** The account's cached lists into a fresh engine, and what it kept, at sign-in and launch (snaphold.ts, usekept.ts). */
  const openAccount = useCallback(async (owner: string) => {
    const hold = holdAccountRef.current;
    engineRef.current = await openAccountCache(snapKey(owner), snapRefusedKey(owner), hold);
    mineUnsavedRef.current = hold.held;
    damagedLeftRef.current = true;
    setDamagedNote(hold.damaged ?? null);
    if (hold.held) setPersistFailed(true);
    await keptHere.open(owner);
  }, [keptHere]);

  /**
   * The local store, into the account engine now in engineRef
   * (account-optional builds): core's adoptLocalStore merges, writes the
   * merged account snapshot, and only once that write has landed removes the
   * local one. `inMemory` is the local engine's snapshot when signing in from
   * local mode. At launch it is null, and a local key still on disk beside a
   * session means a sign-in that did not finish: it is merged again, which is
   * a no-op for whatever already landed.
   */
  const adoptLocal = useCallback(async (user: string, inMemory: Snapshot | null, keepLocal: boolean) => {
    let local = inMemory;
    if (!local) {
      const raw = await AsyncStorage.getItem(localKey()).catch(() => undefined);
      // Unreadable or damaged bytes stay exactly where they are: local mode
      // moves them aside, and this must not be the step that loses them.
      const parsed = raw === undefined ? null : parseSnapshot(raw);
      if (!parsed || parsed.kind !== 'ok') return;
      local = parsed.snap;
    }
    const out = await adoptLocalStore(engineRef.current, local, {
      writeAccount: (json) => writeAccountSnapshot(snapKey(user), json, holdAccountRef.current),
      removeLocal: () => AsyncStorage.removeItem(localKey()),
    }, { keepLocal });
    pendingFoldRef.current = out.adopted.size > 0 ? out.adopted : null;
    // Not removed yet: the next account write that lands removes it (persistNow).
    pendingLocalClearRef.current = !keepLocal && !out.localCleared;
    if (!out.persisted) setPersistFailed(true);
  }, []);

  const signIn = useCallback(
    async (s: Session) => {
      const owner = snapshotOwner(s);
      setSessionEnded(false);
      // From local mode, the local store is frozen FIRST: nothing writes its
      // key from here on, and a write still in flight lands before the merge
      // below can remove the key (landing after, it would bring it back).
      const fromLocal = localRef.current;
      const localEngine = engineRef.current;
      const localSnap = fromLocal ? localEngine.toSnapshot() : null;
      const keepLocal = holdLocalRef.current;
      if (fromLocal) {
        localRef.current = false;
        await persistQueue.current;
      }
      try {
      // Signing in must not depend on the disk. Unguarded, storage refusing
      // threw before the engine was built and before setSessionState — so a
      // CORRECT password bounced you back to the login screen with no error
      // at all. persistFailed is the existing way this app says 'saved
      // nothing', and Settings already shows it; reuse that rather than fail
      // the sign-in.
      await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(s))
        .then(() => setPersistFailed(false))
        .catch(() => setPersistFailed(true));
      // The PARSE needs guarding as much as the read did — guarding only the
      // read was this same bug one layer in. A corrupt snapshot threw here,
      // signIn threw, and Login showed 'something went wrong' every single
      // time, forever, because the bad bytes are still on disk. You could
      // never sign in on that device again. It is a cache; drop it
      // (readCachedSnapshot). A REFUSED read is held, not dropped.
      await openAccount(owner);
      if (OPTIONAL) await adoptLocal(owner, localSnap, keepLocal);
      hydratedRef.current = engineRef.current.toSnapshot().cursor > 0;
      } catch (e) {
        if (fromLocal) {
          // Back to local mode as it was, saved again: whatever happened
          // above, the local records are never left in limbo.
          await forgetSession();
          engineRef.current = localEngine;
          hydratedRef.current = true;
          localRef.current = true;
          refresh();
          persistNow(LOCAL_USER);
        }
        throw e;
      }
      if (fromLocal) {
        setLocalMode(false);
        setSignInOpen(false);
      }
      setSessionState(s);
      sessionRef.current = s;
      refresh();
      void syncNow();
    },
    [refresh, syncNow, adoptLocal, persistNow, openAccount],
  );

  // The suite's folder_shared_color(): the viewer's own recolour override
  // wins over the owner's colour, resolved HERE so the picker, the shared
  // views, the All blocks, the cells and the legend all follow for free.
  const sharedPartnerLabel = React.useMemo(
    () => (sharedPartner ? shareOf(recs).labels?.[sharedPartner] ?? sharedPartner : null),
    [recs, sharedPartner],
  );

  const sharedRecs = React.useMemo(() => {
    if (!sharedPartner || sharedRaw.length === 0) return sharedRaw;
    const key = (id: string) => `@${sharedPartner}:${id}`;
    return sharedRaw.map((r) => {
      if (r.type === 'folder') {
        const over = prefsOf(recs, folderApp((r as Rec<'folder'>).payload))?.sharedColors?.[key(r.id)];
        return over ? { ...r, payload: { ...r.payload, color: over } } : r;
      }
      if (r.type === 'calendar') {
        const over = prefsOf(recs, 'calendar').sharedColors?.[key(r.id)];
        return over ? { ...r, payload: { ...r.payload, color: over } } : r;
      }
      return r;
    }) as AnyRec[];
  }, [sharedRaw, sharedPartner, recs]);
  const shared = React.useMemo(() => ({ partner: sharedPartner, recs: sharedRecs, pulled: sharedPulled }), [sharedPartner, sharedRecs, sharedPulled]);

  useEffect(() => {
    // Always, even with no saved preference: applyTheme is what writes
    // theme-color and the page background, and skipping it left both to the
    // constant baked in at export time — right for midnight by luck, wrong
    // for every other theme.
    applyTheme((prefsOf(recs, 'suite').theme as ThemeName) || 'midnight');
  }, [recs]);


  /**
   * What a sign-out would lose, asked BEFORE the token is revoked: edits this device could not save (saved and sent if that
   * works now), and writes to a partner's list with no answer yet, whose words stay here. CalMind's store has the reasoning.
   */
  const beforeSignOut = useCallback(async (): Promise<string | null> => {
    const s = sessionRef.current;
    const owed = () => (mineUnsavedRef.current ? engineRef.current.toSnapshot().dirty.length : 0);
    const waiting = () => sharedWrites.current!.unsettled();
    const name = (unstored: number) => `${owed() ? owedName(engineRef.current.toSnapshot()) : ''}|${unstored}|${waiting()}`;
    if (!s) return null;
    let unstored = await keptHere.saveAgain();
    if (owed() + unstored + waiting() === 0 || wasWarned(signOutToldRef.current, name(unstored), Date.now())) return null;
    const until = Date.now() + 8_000;
    void syncNow();
    while ((syncing.current || waiting() > 0) && sessionRef.current === s && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    // The server ended the session meanwhile: what could be saved was.
    if (sessionRef.current !== s) return null;
    await persistNow(snapshotOwner(s));
    unstored = await keptHere.saveAgain();
    if (sessionRef.current !== s) return null;
    const line = signOutLine(owed() + unstored, waiting());
    if (line) signOutToldRef.current = { owed: name(unstored), at: Date.now() };
    return line;
  }, [syncNow, persistNow, keptHere]);

  const signOut = useCallback(async () => {
    if (!sessionRef.current) return; // already ended, by the server
    setSessionEnded(false);
    // Same rule as the 401 path, and this one matters more because it is the
    // deliberate act: pressing Sign out with storage refusing used to throw
    // before clearSession, so nothing happened and you stayed signed in with
    // no error at all. The disk copy is a cache; clearing memory is the
    // sign-out. Do that regardless.
    await forgetSession();
    clearSession();
    // Account-optional builds come back to local mode, empty: the local
    // records went into the account at sign-in.
    await afterAccount();
  }, [clearSession, afterAccount]);

  const clearDeletedAccount = useCallback(async () => {
    const s = sessionRef.current;
    const user = s ? snapshotOwner(s) : null;
    sessionRef.current = null;
    clearTimeout(timers.current.persist);
    clearTimeout(timers.current.sync);
    syncAgain.current = false;
    keptHere.close();
    if (user) {
      await persistQueue.current;
      // The account is gone on the server; its local cache must not survive
      // sign-out or be restored if the same username is later registered.
      await forgetMealStorage(snapKey(user));
      await keptHere.forget(user);
      await AsyncStorage.removeItem(snapRefusedKey(user)).catch(() => {});
    }
    await forgetSession();
    clearSession();
    await afterAccount();
  }, [clearSession, afterAccount, keptHere]);

  const setSession = useCallback(async (s: Session) => {
    // Same rule: a refreshed token must reach memory even if the disk will
    // not take it, or the app keeps using the old one it can no longer save.
    // Saved, but a key still held for an unread snapshot is still not saving.
    await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(s))
      .then(() => setPersistFailed(holdAccountRef.current.held))
      .catch(() => setPersistFailed(true));
    setSessionState(s);
  }, []);

  // Local mode's way to the sign-in card and back (Settings, Login).
  const openSignIn = useCallback(() => { if (localRef.current) setSignInOpen(true); }, []);
  const closeSignIn = useCallback(() => setSignInOpen(false), []);

  // Boot: restore the session and its snapshot, then catch up with the server.
  useEffect(() => {
    (async () => {
      // NOTHING here may prevent setReady(true). Unguarded, this was the
      // worst failure in the app: a corrupt session or snapshot in storage —
      // or storage simply refusing — threw out of this function, setReady
      // never ran, and the app sat on its loading screen FOREVER. Not an
      // error, not a login page: a permanent blank. And it would survive
      // every relaunch, because the bad bytes are still there.
      //
      // So each step is allowed to fail on its own terms: an unreadable
      // session means signed out, an unreadable snapshot means a fresh
      // engine. Damaged data costs you a login, never the app.
      try {
        const raw = await readMealStorage(SESSION_KEY);
        let s: Session | null = null;
        try {
          s = raw ? (JSON.parse(raw) as Session) : null;
        } catch {
          // A session that will not parse is not a session. Drop it rather
          // than meet it again on every launch.
          await forgetSession();
        }
        if (s) {
          s = await restoreWebSession(s);
          // Only session metadata changes. Every unsent snapshot stays on disk, and none is hydrated before identity is known.
          if (s) await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(s)).catch(() => {});
          else await forgetSession();
        }
        if (s) {
          const owner = snapshotOwner(s);
          // The snapshot is a CACHE of what the server holds. Losing it
          // costs a resync, which the sync below does anyway; one storage
          // refused to read is held instead (snaphold.ts).
          await openAccount(owner);
          // A local store still on disk beside a session: a sign-in from
          // local mode that did not finish. Finish it (a no-op if it had).
          if (OPTIONAL) await adoptLocal(owner, null, false);
          hydratedRef.current = engineRef.current.toSnapshot().cursor > 0;
          setSessionState(s);
          sessionRef.current = s;
          refresh();
          void syncNow();
        } else if (OPTIONAL) {
          // No account, and the build does not need one: local mode.
          await enterLocal();
        }
      } finally {
        setReady(true);
      }
    })();
  }, [refresh, syncNow, adoptLocal, enterLocal, openAccount]);

  // The revive rule, native edition: sync when the app comes back, and every 30s.
  useEffect(() => {
    if (localMode) return; // local mode has nothing to sync: no timer at all
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') void syncNow();
    });
    const iv = setInterval(() => void syncNow(), 30000);
    return () => {
      sub.remove();
      clearInterval(iv);
    };
  }, [syncNow, localMode]);

  // ...and the web edition of the same rule, for the page itself rather than
  // the data. An installed home-screen app is resumed, not reloaded, so it can
  // sit on a build from weeks ago while every deploy since passes it by. This
  // asks on return whether the server is serving something else, and takes it
  // only when nothing is still owed — the engine's own dirty count is the
  // guard, so a reload can never land on top of unsent typing.
  // OFF unless the page asks for it (2026-08-09). Wiring the updater in
  // unconditionally gave a blank screen on an installed home-screen web app —
  // reproducibly, on relaunch — while the same bundle rendered correctly in
  // Chromium, in headless WebKit and in Safari on the same simulator. It is
  // behind `?autoupdate=1` so it can be reproduced on a webclip installed at
  // that URL without any ordinary install running it. An app that shows
  // nothing is very much worse than one that is out of date.
  useEffect(() => {
    if (localMode) return; // no network at all in local mode, the page's own included
    if (typeof location === 'undefined') return;
    if (new URLSearchParams(location.search).get('autoupdate') !== '1') return;
    return watchForUpdate(() => engineRef.current.toSnapshot().dirty.length);
  }, [localMode]);

  const partnerTrouble: SharedTrouble = sharedTrouble !== 'unconfirmed' && keptTrouble ? 'kept' : sharedTrouble;
  const dismissSharedTrouble = useCallback(() => { sharedWrites.current?.dismissTrouble(); keptHere.dismiss(); }, [keptHere]);
  const saveFailed = persistFailed || keptUnsaved > 0;

  // One identity per actual change: a fresh object on every provider render
  // re-rendered every screen that reads the store for state it did not use.
  const value = useMemo<Store>(
    () => ({ ready, session, recs, syncState, persistFailed: saveFailed, damagedNote, beforeSignOut, refusedLabels, refusedWhy, sharedTrouble: partnerTrouble, dismissSharedTrouble, signIn, signOut, sessionEnded, clearDeletedAccount, setSession, mutate, syncNow, undoLastDelete, partners, sharedPartner, sharedPartnerLabel, sharedRecs, shared, sharedPut, kept, localMode, signInOpen, openSignIn, closeSignIn }),
    [ready, session, recs, syncState, saveFailed, damagedNote, beforeSignOut, refusedLabels, refusedWhy, partnerTrouble, dismissSharedTrouble, signIn, signOut, sessionEnded, clearDeletedAccount, setSession, mutate, syncNow, undoLastDelete, partners, sharedPartner, sharedPartnerLabel, sharedRecs, shared, sharedPut, kept, localMode, signInOpen, openSignIn, closeSignIn],
  );
  return (
    <Ctx.Provider value={value}>
      {children}
    </Ctx.Provider>
  );
}
