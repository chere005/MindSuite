/**
 * The app's one stateful seam: a React context wrapping core's SyncEngine.
 * Local-first — every edit lands in the engine immediately and renders from it;
 * persistence (AsyncStorage) and the server round-trip trail behind, debounced.
 * The engine, merge rules and normalization all live in @calmind/core; this file
 * only wires them to React, storage, the app lifecycle and the watch.
 */
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { watchForUpdate } from './update';
import { SyncEngine, KNOWS, freshnessLoop, owedLocally, presenceOf, pushRegistrationDue, widgetOwed, type FreshnessLoop, type PushRegistration, type Presence, LOCAL_USER, adoptLocalStore, adoptedInto, foldAdopted, lastDeleted, normalize, parseSnapshot, prefsOf, copyPrefix, recLabel, refusalSummary, remoteTick, shareOf, sharedEdit, sharedRecolored, salvageSnapshot, todayStr, undeleted, type AnyRec, type Rec, type RefusalKind, type Shared, type Snapshot } from '@calmind/core';
import { apiPost, type Session, syncTransport, ApiError, restoreWebSession, probeHeads, setOwnPushToken } from './api';
import { useOnDayChange } from './today';
import { drainWatchTicks, drainWidgetTicks, holdAwake, onPushToken, onWantFresh, onWatchTick, pushToken, pushWatchIfWidgetMoved, pushWatchList, releaseHold, setFeedState, shareSessionWithWidget } from './watch';

// The phone's own APNs token rides on its own-store syncs, so the server's wake-up push skips the device that wrote.
setOwnPushToken(() => pushToken()?.token);
import { applyTheme, type ThemeName } from './theme';
import { defaultServerUrl } from './config';
import { SharedWrites, type SharedTrouble } from './sharedwrites';
import { accountOptional, localSnapshotKey, snapshotKey, snapshotOwner } from './accountmode';
import { checkDocumentNote, checkInlineNote, copyNoteAttachments, decodeNoteSnapshot, documentNoteForSync, documentSyncTransport, exportNoteAttachments, hydrateDocumentNote, NoteSnapshotHeld, noteDocumentsAvailable, repairRestoredNote, saveNoteSnapshot, type ExportedAttachment } from './noteDocuments';
import { deleteNoteParts } from './notePartCache';
import { DAMAGED_OVER, damagedCopies, damagedLine, dropDamaged, dropSpent, isSpent, makeRoom, owedIn, setAside } from './damagedcache';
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

const SESSION_KEY = `calmind.session@${instanceTag()}`;
/** The last APNs registration this install made (core pushreg.ts), so it is re-sent only when due. */
const PUSH_REG_KEY = `calmind.pushreg@${instanceTag()}`;
const snapKey = (user: string) => snapshotKey('calmind', user, instanceTag());

/**
 * No-account LOCAL MODE (account-optional builds only; see accountmode.ts):
 * the device's records under their own key, `calmind.snapshot.~local@<tag>`.
 * `~` is outside the username alphabet, so this can never be an account's.
 */
const OPTIONAL = accountOptional();
const localKey = () => localSnapshotKey('calmind', instanceTag());

async function storedNoteSnapshot(key: string, raw: string | null): Promise<Snapshot | null> {
  return raw === null ? null : decodeNoteSnapshot(key, raw);
}

/** Write a snapshot with its note parts, then collect the parts nothing names any more (noteDocuments.ts). */
async function writeNoteSnapshot(key: string, snapshot: Snapshot): Promise<void> {
  await saveNoteSnapshot(key, snapshot, {
    write: (raw) => AsyncStorage.setItem(key, raw),
    read: () => AsyncStorage.getItem(key),
    kept: async () => Promise.all((await damagedCopies(key, AsyncStorage)).map(async (k) => await AsyncStorage.getItem(k) ?? '')),
  });
}

/**
 * MealMind's store, read and written from here.
 *
 * MealMind keeps its recipes in a second sync SPACE of the same account —
 * `records-chef-<user>.json` on the server, reached with `space: 'chef'` on
 * the sync request (server/lib/app.php, SYNC_SPACES). The owner, 2026-09-15:
 * "sync recipes in MealMind and CalMind… recipes show up in CalMind as notes
 * sections with a chef hat icon to the right to indicate they are coming from
 * MealMind." So this app runs a SECOND engine against that space: its own
 * cursor, its own snapshot key, the same transport with the space named, and
 * never normalized here — MealMind seeds and re-homes its own store, and a
 * CalMind normalize pass over it would plant a Calendar folder and a habit
 * section in an app that has neither.
 *
 * The two engines never mix records: nothing here puts a record into the
 * chef engine, and `chefRecs` is the read model the Notes screen draws under
 * the hat. With no writes the engine is only ever pulled from — a sync with
 * nothing dirty pushes nothing.
 */
const CHEF_SPACE = 'chef';
const chefSnapKey = (user: string) => `calmind.snapshot.chef.${user}@${instanceTag()}`;
/** How many launches/sign-ins in a row storage refused to read one of the
 *  account's snapshots (openAccountCache). One is a hiccup; a count that keeps
 *  climbing is a refusal that will not go away (an Android row too big for
 *  its CursorWindow), and is logged as such. Reset by a read that works. */
const snapRefusedKey = (user: string) => `calmind.snapRefused.${user}@${instanceTag()}`;
/** When this account's last own-store sync landed (epoch seconds): the widget push's `at` (feedpush.ts FeedState). */
const syncedAtKey = (user: string) => `calmind.syncedAt.${user}@${instanceTag()}`;

/** What the keys were before they were per-instance. */
const LEGACY_SESSION_KEY = 'calmind.session';
const legacySnapKey = (user: string) => `calmind.snapshot.${user}`;

/**
 * Adopt the old un-namespaced session — but ONLY if it belongs to this
 * instance.
 *
 * Without this every existing install signs out once, including the browser
 * tab that has been on test all along, which is a real cost for a bug that is
 * not its fault. With it, the instance whose serverUrl matches keeps its
 * session and its snapshot, and everyone else's stays where it is rather than
 * being deleted — the legacy keys are LEFT ALONE, so whichever instance owns
 * them can still claim them, and nothing is destroyed if this reasoning turns
 * out to be wrong.
 */
async function adoptLegacySession(): Promise<void> {
  const already = await AsyncStorage.getItem(SESSION_KEY).catch(() => null);
  if (already !== null) return;
  const raw = await AsyncStorage.getItem(LEGACY_SESSION_KEY).catch(() => null);
  if (!raw || raw === 'signed out') return;
  let s: { serverUrl?: string; username?: string } | null = null;
  try {
    s = JSON.parse(raw) as { serverUrl?: string; username?: string };
  } catch {
    return;
  }
  if (!s || typeof s.serverUrl !== 'string' || typeof s.username !== 'string') return;
  // The whole test: does that session belong to the instance now loading?
  if (s.serverUrl !== defaultServerUrl()) return;
  await AsyncStorage.setItem(SESSION_KEY, raw).catch(() => {});
  // Not gated by holdAccountRef (that is per session and set later, by
  // openAccountCache). Only where this instance has no snapshot yet: the legacy
  // key is never removed, so after a sign-out this runs again, and it used to
  // put the old copy over a newer one holding edits not yet sent. A read
  // storage refused is not "none".
  const have = await AsyncStorage.getItem(snapKey(s.username)).catch(() => undefined);
  if (have !== null) return;
  const snap = await AsyncStorage.getItem(legacySnapKey(s.username)).catch(() => null);
  if (snap !== null) await AsyncStorage.setItem(snapKey(s.username), snap).catch(() => {});
}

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
 * The launch path already drops a session that will not parse, so a value
 * that cannot parse is the answer. If the store refuses this write too we
 * are exactly where we were, which is why it is best-effort in turn.
 */
async function forgetSession(): Promise<void> {
  try {
    await AsyncStorage.removeItem(SESSION_KEY);
  } catch {
    await AsyncStorage.setItem(SESSION_KEY, 'signed out').catch(() => {});
  }
}

/** `damaged`: the line to show for damaged bytes (damagedcache.ts). `raw`: those bytes, `snap` being what was read out of them. */
type CachedSnapshot = { snap: Snapshot | null; unreadable: boolean; damaged: string | null; raw?: string };

/**
 * A cached account snapshot (mine or MealMind's space). A read storage REFUSED
 * is not an empty one: the bytes may be fine and may hold edits the server
 * never received, so it comes back `unreadable` and the caller holds every
 * write to that key rather than save the engine it started empty over them
 * (e2e/snapfirst.spec.ts).
 *
 * Bytes that will not parse, or are not a snapshot, never cost a login and
 * never the app (see the boot effect) — but they may hold unsent edits too, so
 * they are moved aside whole and what can still be read of them opens. When
 * they cannot be moved they are held just the same, and it still opens
 * (e2e/corruptboot.spec.ts).
 */
async function readCachedSnapshot(key: string, notes = true): Promise<CachedSnapshot> {
  let raw: string | null;
  try {
    raw = await AsyncStorage.getItem(key);
  } catch {
    return { snap: null, unreadable: true, damaged: null };
  }
  if (!raw) return { snap: null, unreadable: false, damaged: null };
  const parsed = parseSnapshot(raw);
  if (parsed.kind === 'ok') {
    try {
      return { snap: notes ? await decodeNoteSnapshot(key, raw) : parsed.snap, unreadable: false, damaged: null };
    } catch (e) {
      // An unsent note whose text part this device cannot read: the snapshot is the only copy of that edit, so it is
      // held exactly like a read storage refused (noteDocuments.ts decodeNoteSnapshot), never dropped as damage.
      if (e instanceof NoteSnapshotHeld) return { snap: null, unreadable: true, damaged: null };
    }
  }
  const copied = await setAside(key, raw, AsyncStorage, Date.now()) !== null;
  const held = { unreadable: !copied, raw };
  const snap = await salvaged(key, raw);
  // MealMind's space is never written from here, so nothing in it is unsent.
  if (!notes) return { ...held, snap: { ...snap, dirty: [] }, damaged: damagedLine(0, copied) };
  return { ...held, snap, damaged: damagedLine(owedIn(raw) ? snap.dirty.length : 0, copied) };
}

/** What can be read of damaged bytes (core), with the notes' texts. A note whose text is gone stays in the copy only. */
async function salvaged(key: string, raw: string): Promise<Snapshot> {
  const snap = salvageSnapshot(raw);
  const recs: AnyRec[] = [];
  for (const rec of snap.recs) {
    const one = JSON.stringify({ cursor: 0, recs: [rec], dirty: [rec.id], noteDocuments: 1 });
    recs.push(...await decodeNoteSnapshot(key, one).then((s) => s.recs, () => []));
  }
  const live = new Set(recs.map((r) => r.id));
  return { ...snap, recs, dirty: snap.dirty.filter((id) => live.has(id)) };
}

/** The records read out of damaged bytes of `key` that `engine` holds, as new or newer. */
const savedFrom = (key: string, engine: SyncEngine) => async (raw: string): Promise<Set<string>> => {
  const here = new Map(engine.toSnapshot().recs.map((r) => [r.id, r.updated]));
  return new Set((await salvaged(key, raw)).recs.filter((r) => (here.get(r.id) ?? -1) >= r.updated).map((r) => r.id));
};

// 'refused' is not a kind of offline: the connection is fine and the server
// answered. One record is simply too big to store, and it is still sitting
// on this device only.
type SyncState = 'idle' | 'syncing' | 'offline' | 'refused';

export type PartnerBadge = { name: string; mutual: boolean };

type Store = {
  ready: boolean;
  /** True once the first sync (or a stored snapshot with a cursor, or local mode) has filled the store. */
  hydrated: boolean;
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
  /** Refused notes can be opened directly from Settings so the user can fix them. */
  refusedNotes: { id: string; label: string }[];
  /** Why: too long (the user's to fix) or malformed (the app's bug). */
  refusedWhy: RefusalKind;
  /** Notes refused because the account's note storage is full (not too long): the editor says so where the note is. */
  storageFullIds: string[];
  /** A known refusal (with what was written kept here, or not), or a lost reply still awaiting reconciliation; see sharedwrites.ts. */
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
  /** MealMind's records — the same account's `chef` space, see CHEF_SPACE.
   *  Drawn by Notes under the chef's hat, READ-ONLY: there is no write path
   *  into that space from here (the owner, 2026-09-15: "disable editing MealMind
   *  recipes from CalMind"). */
  chefRecs: AnyRec[];
  /** No-account local mode (account-optional builds only, always false
   *  otherwise): the records live on this device alone, `session` is null so
   *  nothing that needs a server runs, and there is no sync. */
  localMode: boolean;
  /** Local mode with the sign-in card open over it (Settings → Sign in). */
  signInOpen: boolean;
  openSignIn: () => void;
  /** Back from the sign-in card to local use. */
  closeSignIn: () => void;
  noteDocumentScope: string;
  /** Every live note's attachments with their bytes, for Settings' export (MealMind's store has none). */
  exportAttachments: () => Promise<ExportedAttachment[]>;
};

const Ctx = createContext<Store | null>(null);
export const useStore = () => useContext(Ctx)!;

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const engineRef = useRef(new SyncEngine());
  // MealMind's engine, beside mine — see CHEF_SPACE for why there are two.
  const chefRef = useRef(new SyncEngine());
  const [ready, setReady] = useState(false);
  const [session, setSessionState] = useState<Session | null>(null);
  const [recs, setRecs] = useState<AnyRec[]>([]);
  const [chefRecs, setChefRecs] = useState<AnyRec[]>([]);
  const [syncState, setSyncState] = useState<SyncState>('idle');
  const [persistFailed, setPersistFailed] = useState(false);
  const [damagedNote, setDamagedNote] = useState<string | null>(null);
  /** The last save of my own snapshot failed (or its key is held): edits still unsent are in memory only. */
  const mineUnsavedRef = useRef(false);
  /** Whose records engineRef holds. A save for anybody else would write one account's store, or an empty one, over another's. */
  const ownerRef = useRef<string | null>(null);
  /** This account may still have damaged copies: looked at after a sync, until those left hold something nobody read. */
  const damagedLeftRef = useRef(false);
  const signOutToldRef = useRef<{ owed: string; at: number } | null>(null);
  /** The names of records the server refused, for a message that can point. */
  const [refusedLabels, setRefusedLabels] = useState<string[]>([]);
  const [refusedNotes, setRefusedNotes] = useState<{ id: string; label: string }[]>([]);
  const [refusedWhy, setRefusedWhy] = useState<RefusalKind>('too_large');
  const [storageFullIds, setStorageFullIds] = useState<string[]>([]);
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
   *
   * localRef is the pseudo-session: true while the engine holds the LOCAL
   * store, persisted under localKey() and never synced. `session` stays null
   * through it, which is what keeps every network path shut — each one
   * already refuses to run without a session.
   */
  const localRef = useRef(false);
  const [localMode, setLocalMode] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [sessionEnded, setSessionEnded] = useState(false);
  /** The local key holds bytes this device could neither read nor move
   *  aside. They may be the only copy of someone's lists, so nothing writes
   *  over them (and Settings says the device cannot save). */
  const holdLocalRef = useRef(false);
  /** The signed-in account's snapshot keys whose read storage refused at
   *  sign-in or launch. The engine started empty, so saving it would write
   *  over bytes never read, unsent edits and all: nothing writes those keys
   *  for this session, and the device says it is not saving (persistFailed).
   *  persistNow reads them again before each save (so every sync and edit
   *  retries) and, once one reads, merges it in and lifts the hold; failing
   *  that, the next launch reads them again. The one other writer of the
   *  account key, adoptLegacySession, runs before this is set and only writes
   *  bytes it did read. `opened`: held damaged bytes whose readable part this
   *  engine started from, so it is not merged in a second time. */
  const holdAccountRef = useRef<{ mine: boolean; chef: boolean; opened?: string; chefOpened?: string }>({ mine: false, chef: false });
  /** syncSoon, for persistNow (declared before it): held edits merged back in
   *  are dirty and owed to the server now, not at the next 30 s poll. */
  const syncSoonRef = useRef<() => void>(() => {});
  /** Ids adopted from the local store at sign-in, folded once more against
   *  the account after its first sync (localmerge.ts, foldAdopted).
   *  TODO(local mode): held in memory only, so an app closed between the
   *  sign-in and that sync skips the second fold and can keep a duplicate
   *  starter (nothing is lost; the merge-time fold still ran on the cache). */
  const pendingFoldRef = useRef<Set<string> | null>(null);
  /** The local key must go once an account snapshot holding the merge is on
   *  disk; set when that did not happen at sign-in. */
  const pendingLocalClearRef = useRef(false);

  // Seeding starters against an EMPTY engine that simply hasn't pulled yet would
  // duplicate everything the server already holds — normalize only runs once the
  // store is hydrated: a snapshot with a cursor, or one completed sync.
  const hydratedRef = useRef(false);
  // The same fact for screens (quick add): hydratedRef itself is a ref and cannot re-render anyone.
  const [hydrated, setHydrated] = useState(false);
  const setHydratedBoth = (v: boolean) => { hydratedRef.current = v; setHydrated(v); };

  /**
   * The partner's records as the watch feed wants them, in a REF.
   *
   * refresh() is a useCallback with no deps — deliberately, so every caller
   * gets the same stable function — which means it cannot read sharedRecs
   * from state without capturing a stale one. The ref is written by the
   * effect below and read here, and that effect also re-pushes, so the
   * widget's calendar picker updates when a partner's list changes rather
   * than only when one of MY records does.
   */
  const sharedForWatch = useRef<{ recs: AnyRec[]; partner: string } | null>(null);

  /** Re-render from the engine, keep the shape guarantees, feed the watch. */
  const refresh = useCallback(() => {
    const engine = engineRef.current;
    if (hydratedRef.current) {
      const { added, edited } = normalize(engine.all());
      for (const r of [...added, ...edited]) engine.put(r);
    }
    const all = engine.all();
    setRecs(all);
    // MealMind's records as they are — no normalize (see CHEF_SPACE), and the
    // watch never sees them: recipes are not a thing a wrist lists.
    setChefRecs(chefRef.current.all());
    pushWatchList(all, sharedForWatch.current);
  }, []);

  // Persist IMMEDIATELY on every change — a debounce here meant an edit made
  // just before a reload never reached the snapshot and quietly vanished
  // (caught by the e2e drag spec). Only the network round-trip is debounced.
  // COALESCED: a save that is queued and not yet started takes its snapshot
  // when it runs, so it already carries every later change and another is not
  // queued behind it. Every keystroke calls this; each save of a long note
  // encodes and hashes its text, and one queued per keystroke fell further
  // and further behind the typing.
  const queuedPersist = useRef<{ user: string; engine: SyncEngine; chef: SyncEngine; hold: unknown } | null>(null);
  /** Damaged copies with nothing left in them but what `engine` holds: gone, for the room or because the server has it all. */
  const dropSpentCopies = useCallback((key: string, engine: SyncEngine) => dropSpent(key, AsyncStorage, savedFrom(key, engine)), []);
  /**
   * Damaged lists there was no room to copy, held at their own key: once a sync has left nothing to send and every record
   * they owed came out of them, they are spent like a copy (dropSpent), and the next save goes over them. MealMind's are
   * never written here, so they owe nothing once its records are pulled.
   */
  const releaseHeld = useCallback(async (user: string, engine: SyncEngine) => {
    const hold = holdAccountRef.current;
    const still = async (key: string, raw: string | undefined) => raw !== undefined && await AsyncStorage.getItem(key).catch(() => null) === raw;
    const mine = hold.mine && !(await still(snapKey(user), hold.opened) && await isSpent(hold.opened!, savedFrom(snapKey(user), engine)));
    const chef = hold.chef && !(lastChefOk.current && await still(chefSnapKey(user), hold.chefOpened));
    if (holdAccountRef.current !== hold || (mine === hold.mine && chef === hold.chef)) return;
    holdAccountRef.current = { ...hold, mine, chef };
    if (!mine && !chef) await AsyncStorage.removeItem(snapRefusedKey(user)).catch(() => {});
  }, []);
  const persistNow = useCallback((user: string) => {
    if (ownerRef.current !== user) return persistQueue.current;
    // A failure here used to be swallowed whole. It is the quietest kind of
    // loss there is: everything keeps working, and then a reload comes back
    // to yesterday. Storage refuses for ordinary reasons — a full quota, a
    // browser wiping site data — so say it rather than carry on as if saved.
    const queued = queuedPersist.current;
    if (queued && queued.user === user && queued.engine === engineRef.current && queued.chef === chefRef.current
        && queued.hold === holdAccountRef.current) {
      return persistQueue.current;
    }
    const mark = { user, engine: engineRef.current, chef: chefRef.current, hold: holdAccountRef.current as unknown };
    queuedPersist.current = mark;
    const started = () => { if (queuedPersist.current === mark) queuedPersist.current = null; };
    if (user === LOCAL_USER) {
      // Local mode: one key, and no MealMind space (local mode does not read
      // it). On the same terms as below: a refusal is said, never swallowed.
      const engine = engineRef.current;
      persistQueue.current = persistQueue.current.then(async () => {
        started();
        if (holdLocalRef.current) { setPersistFailed(true); return; }
        const save = () => writeNoteSnapshot(localKey(), engine.toSnapshot()).then(() => true, () => false);
        const ok = await save() || await makeRoom(async () => (await dropSpentCopies(localKey(), engine)).gone, save, AsyncStorage);
        setPersistFailed(!ok);
      });
      return persistQueue.current;
    }
    // Taken now, when the save is queued: a sign-out or another sign-in that
    // swaps these refs while this save waits must not lift its hold or merge
    // one account's bytes into another account's engine.
    const queuedHold = holdAccountRef.current;
    const engine = engineRef.current;
    const chefEngine = chefRef.current;
    persistQueue.current = persistQueue.current.then(async () => {
      started();
      // The engines' state NOW, as the save runs (coalesced: see above).
      let snapshot = engine.toSnapshot();
      let chefSnapshot = JSON.stringify(chefEngine.toSnapshot());
      // A key held for an unread snapshot: try the read again first. Once it
      // reads, its bytes (unsent edits and all) are merged into the engine,
      // the hold lifts, and this save writes the union.
      let held = queuedHold;
      if (held.mine || held.chef) {
        const [mine, chef] = await Promise.all([
          held.mine ? readCachedSnapshot(snapKey(user)) : null,
          held.chef ? readCachedSnapshot(chefSnapKey(user), false) : null,
        ]);
        let merged = false;
        if (mine && !mine.unreadable) {
          // Not a plain merge: this engine has synced and been edited meanwhile (core's recover).
          if (mine.snap && !(mine.raw !== undefined && mine.raw === queuedHold.opened)) engine.recover(mine.snap);
          damagedLeftRef.current ||= !!mine.damaged;
          if (mine.damaged && holdAccountRef.current === queuedHold) setDamagedNote(mine.damaged);
          merged = true;
        }
        if (chef && !chef.unreadable) {
          if (chef.snap) chefEngine.mergeSnapshot(chef.snap);
          if (chef.damaged && holdAccountRef.current === queuedHold) setDamagedNote((was) => was ?? chef.damaged);
          merged = true;
        }
        if (merged) {
          held = { mine: !!mine?.unreadable, chef: !!chef?.unreadable, opened: queuedHold.opened, chefOpened: queuedHold.chefOpened };
          const current = holdAccountRef.current === queuedHold;
          if (current) holdAccountRef.current = held;
          if (!held.mine && !held.chef) {
            await AsyncStorage.removeItem(snapRefusedKey(user)).catch(() => {});
          }
          snapshot = engine.toSnapshot();
          chefSnapshot = JSON.stringify(chefEngine.toSnapshot());
          if (current) { refresh(); syncSoonRef.current(); }
        }
      }
      const now = held;
      const save = () => Promise.allSettled([
        now.mine ? Promise.reject(new Error('held: unread snapshot')) : writeNoteSnapshot(snapKey(user), snapshot),
        now.chef ? Promise.reject(new Error('held: unread snapshot')) : AsyncStorage.setItem(chefSnapKey(user), chefSnapshot),
      ]);
      let results = await save();
      // Refused for want of room, perhaps: the damaged copies are the first thing to spare it.
      if ((!now.mine && results[0].status === 'rejected') || (!now.chef && results[1].status === 'rejected')) {
        await makeRoom(
          async () => (await Promise.all([dropSpentCopies(snapKey(user), engine), dropSpentCopies(chefSnapKey(user), chefEngine)])).flatMap((f) => f.gone),
          async () => { results = await save(); return now.mine || results[0].status === 'fulfilled'; }, AsyncStorage);
      }
      setPersistFailed(results.some((result) => result.status === 'rejected'));
      if (engineRef.current === engine) mineUnsavedRef.current = results[0]?.status === 'rejected';
      // Signed in from local mode and the merged snapshot did not reach disk
      // then: this one holds the merge, so the local copy may go now.
      if (pendingLocalClearRef.current && results[0]?.status === 'fulfilled') {
        await AsyncStorage.removeItem(localKey()).then(() => { pendingLocalClearRef.current = false; }, () => {});
      }
    });
    // MealMind's snapshot under its own key, on the same terms: a failure
    // here is the same silent loss and is said the same way.
    return persistQueue.current;
  }, [refresh, dropSpentCopies]);

  // The partner's lists: the pulled copy with my unsettled writes laid over it
  // (see sharedwrites.ts). The transport reads the session at call time.
  const sharedWrites = useRef<SharedWrites<AnyRec, PartnerBadge> | null>(null);
  if (!sharedWrites.current) {
    sharedWrites.current = new SharedWrites<AnyRec, PartnerBadge>(
      {
        put: async (partner, record, base) => {
          const s = sessionRef.current;
          if (!s) throw new Error('signed out');
          const documents = await noteDocumentsAvailable(s);
          if (!documents && checkInlineNote(record) === 'bad_document') throw new Error('The server does not support note attachments yet.');
          const next = documents ? await documentNoteForSync(snapKey(snapshotOwner(s)), s, record) : record;
          // The note this one is the other version of: its parts are only there.
          const of = record.type === 'note' && sharedWrites.current!.view().find((r) => record.id.startsWith(copyPrefix(r.id)));
          const reply = await apiPost<{ unseen?: string[]; changes?: AnyRec[] }>(s.serverUrl,
            { action: 'shared_put', partner, record: next, base, knows: KNOWS, ...(of ? { copy_of: of.id } : {}), ...(documents ? { note_documents: 1 } : {}) }, s.token);
          const theirs = reply.unseen?.includes(record.id) ? reply.changes?.find((r) => r.id === record.id) : undefined;
          return theirs && documents && !theirs.deleted ? hydrateDocumentNote(snapKey(snapshotOwner(s)), s, theirs, partner) : theirs;
        },
        merge: sharedEdit,
        pull: async () => {
          const s = sessionRef.current;
          if (!s) throw new Error('signed out');
          const documents = await noteDocumentsAvailable(s);
          const response = await apiPost<{ partners: PartnerBadge[]; partner: string | null; records: AnyRec[] }>(
            s.serverUrl, { action: 'shared_pull', merges: 1, ...(documents ? { note_documents: 1 } : {}) }, s.token,
          );
          return documents ? { ...response, records: await Promise.all(response.records.map((record) =>
            hydrateDocumentNote(snapKey(snapshotOwner(s)), s, record, response.partner ?? undefined))) } : response;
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
        // Partner writes are never retried. A known refusal is kept until dismissed, a later acknowledgement or reset;
        // a lost reply stays unconfirmed until a later pull can determine whether the write landed.
        onTrouble: () => setSharedTrouble(true),
        onRecovered: () => { setSharedTrouble(false); keptHere.recovered(); },
        onUnconfirmed: () => setSharedTrouble('unconfirmed'),
      },
    );
  }

  const pullShared = useCallback(() => sharedWrites.current!.pull(), []);

  // Writes to the partner's lists nobody has yet, and the damaged copies: both only on this device (usekept.ts).
  const { api: keptHere, kept, trouble: keptTrouble, unsaved: keptUnsaved } = useKept<PartnerBadge>({
    prefix: 'calmind', tag: instanceTag(),
    signedIn: () => sessionRef.current !== null,
    writes: () => sharedWrites.current!,
    places: () => {
      const user = ownerRef.current;
      if (user === null) return [];
      if (user === LOCAL_USER) return [{ key: localKey(), what: 'local', salvage: (raw) => salvaged(localKey(), raw) }];
      return [{ key: snapKey(user), what: 'own', salvage: (raw) => salvaged(snapKey(user), raw) }, { key: chefSnapKey(user), what: 'recipes', salvage: salvageSnapshot }];
    },
    recs: () => engineRef.current.all(),
    putOwn: async (rec) => {
      const user = ownerRef.current;
      if (user === null) return false;
      mutateRef.current?.((e) => e.put(rec));
      await persistNow(user);
      return ownerRef.current === user && !mineUnsavedRef.current;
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
    sessionRef.current = null;
    engineRef.current = new SyncEngine();
    chefRef.current = new SyncEngine();
    ownerRef.current = null;
    damagedLeftRef.current = false;
    signOutToldRef.current = null;
    setHydratedBoth(false);
    holdAccountRef.current = { mine: false, chef: false };
    mineUnsavedRef.current = false;
    setDamagedNote(null);
    setSessionState(null);
    setRecs([]);
    setChefRecs([]);
    setPartners([]);
    setSharedPartner(null);
    setSharedPulled(false);
    keptHere.close(); // what it kept stays on disk for this account's next sign-in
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
   * starters. If it is still there (the merge was never confirmed on disk) it
   * is loaded, not replaced: showing those records again loses nothing, and
   * signing in again merges them as a no-op.
   *
   * Bytes that will not parse are the only copy there is, so they are moved
   * aside before an empty store is saved over the key; if they cannot be read
   * or moved, local writes are HELD and the device says it cannot save. Every
   * record that can still be read out of them is opened: nothing else has it.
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
    // An unsent note missing a part is HELD like an unreadable key: the bytes are the only copy (decodeNoteSnapshot).
    const parsed = unreadable ? ({ kind: 'damaged' } as const) : await storedNoteSnapshot(key, raw)
      .then((snap) => parseSnapshot(snap === null ? null : JSON.stringify(snap)))
      .catch((e: unknown) => {
        if (e instanceof NoteSnapshotHeld) unreadable = true;
        return { kind: 'damaged' } as const;
      });
    holdLocalRef.current = false;
    let snap = parsed.kind === 'ok' ? parsed.snap : null;
    if (parsed.kind === 'damaged') {
      if (unreadable || raw === null || !(await setAside(key, raw, AsyncStorage, Date.now()))) holdLocalRef.current = true;
      if (!unreadable && raw !== null) {
        snap = await salvaged(key, raw);
        setDamagedNote(damagedLine(0, !holdLocalRef.current));
      }
    }
    engineRef.current = SyncEngine.fromSnapshot(snap);
    ownerRef.current = LOCAL_USER;
    // TODO(local mode): CalMind reads MealMind's recipes from the account's
    // `chef` space; with no account there is none. A later build can read
    // MealMind's LOCAL store on the device through a shared App Group instead.
    chefRef.current = new SyncEngine();
    setHydratedBoth(true); // nothing to pull: starters are safe to seed now
    localRef.current = true;
    setLocalMode(true);
    setSignInOpen(false);
    refresh();
    persistNow(LOCAL_USER); // the starters keep their ids across launches
    flushTicksRef.current(false);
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
  /** Applies the watch's and the widget's queued ticks — assigned below,
   *  called from the boot, signIn and a finished sync. A ref because those
   *  are defined before mutate exists. */
  const flushTicksRef = useRef<(afterSync: boolean) => void>(() => {});
  /** Did the last sync reach the server? Read by the freshness loop, which backs off while it does not. */
  const lastSyncOk = useRef(true);
  /** Did the last chef-space sync land? Its failure is swallowed below, so the loop counts chef edits as owed only
   *  while it does (core freshness.ts owedLocally): otherwise every probe became an unbacked-off full sync. */
  const lastChefOk = useRef(true);
  /** The freshness loop (core freshness.ts), told of every finished sync so its full-sync floor restarts from it. */
  const freshRef = useRef<FreshnessLoop | null>(null);
  /** When the last own-store sync landed (epoch seconds; null: never, for this account): the widget push's `at`. */
  const syncedAtRef = useRef<number | null>(null);

  const syncNow = useCallback(async () => {
    const s = sessionRef.current;
    if (!s) return;
    if (syncing.current) { syncAgain.current = true; return; }
    const engine = engineRef.current;
    const recipes = chefRef.current;
    syncing.current = true;
    setSyncState('syncing');
    // The OUTER try exists only for the finally: the 401 path below returns
    // early, and a flag released on some exits and not others wedges syncing
    // for the life of the page — a worse bug than the pile-up it prevents.
    try {
    try {
      if (await noteDocumentsAvailable(s)) {
        if (sessionRef.current !== s) return;
        await engine.sync(documentSyncTransport(snapKey(snapshotOwner(s)), s), checkDocumentNote);
      } else {
        if (sessionRef.current !== s) return;
        await engine.sync(syncTransport(s), checkInlineNote);
      }
      if (sessionRef.current !== s) return;
      lastSyncOk.current = true;
      // Its END: everything this sync sent is on the server by now, so a widget pull begun later holds it.
      syncedAtRef.current = Date.now() / 1000;
      void AsyncStorage.setItem(syncedAtKey(snapshotOwner(s)), String(syncedAtRef.current)).catch(() => {});
      setHydratedBoth(true); // the server has spoken — seeding is safe now
      // Signed in from local mode: only now does this device know every
      // starter the account already had, so fold the adopted ones into them
      // (localmerge.ts) before normalize sees two of each, and push the fold.
      if (pendingFoldRef.current) {
        const adopted = pendingFoldRef.current;
        pendingFoldRef.current = null;
        const puts = foldAdopted(engineRef.current.toSnapshot().recs, adopted);
        for (const r of puts) engineRef.current.put(r);
        if (puts.length > 0) syncAgain.current = true;
      }
      // The starters now, not at the end of this pass: MealMind's sync below can take as long as it likes, and until
      // the starters are made there is no list to file a line into.
      refresh();
      // A tick for a reminder made on another device waits for this pull.
      flushTicksRef.current(true);
      // WHICH record was refused, not merely that one was. "A note is too
      // long to save" in an app holding hundreds of them leaves you to find
      // it yourself, and the note is by definition not the one on screen.
      //
      // And WHY. Too long is the user's to fix, so those are named first and
      // the note can be opened from Settings; a malformed record is the app's
      // bug, and calling it "too long" sent people hunting for a length
      // problem that was not there (TODO §2).
      // A full account's note storage is a third kind (refusalSummary ranks them): the user's to fix, but by
      // removing attachments, so it is never called too long and never offered a split.
      const refusals = engineRef.current.refusals();
      const summary = refusalSummary(refusals);
      const snap = engineRef.current.toSnapshot().recs;
      setRefusedLabels(summary.shown.map((id) => {
        const rec = snap.find((r) => r.id === id);
        return rec ? recLabel(rec) : id;
      }));
      setRefusedWhy(summary.why);
      setRefusedNotes(summary.tooLong.flatMap((id) => {
        const rec = snap.find((r) => r.id === id);
        return rec?.type === 'note' && !rec.deleted ? [{ id, label: recLabel(rec) }] : [];
      }));
      setStorageFullIds(summary.storageFull);
      setSyncState(refusals.length > 0 ? 'refused' : 'idle');
      void pullShared();
      // MealMind's space, AFTER mine and on its own terms: a server that does
      // not know the space answers 400, and that must not paint this app
      // offline — my own records just synced fine. The last pulled copy
      // stands, as any local-first read does, and the next pass tries again.
      try {
        await recipes.sync(syncTransport(s, CHEF_SPACE));
        lastChefOk.current = true;
      } catch {
        // deliberately quiet — see above
        lastChefOk.current = false;
      }
      if (sessionRef.current === s && (holdAccountRef.current.mine || holdAccountRef.current.chef) && !engine.hasPending()) await releaseHeld(snapshotOwner(s), engine);
      // All of it is on the server: a damaged copy with nothing more in it has done its work.
      if (sessionRef.current === s && damagedLeftRef.current && !holdAccountRef.current.mine && !engine.hasPending()) {
        damagedLeftRef.current = false;
        const left = await Promise.all([dropSpentCopies(snapKey(snapshotOwner(s)), engine), dropSpentCopies(chefSnapKey(snapshotOwner(s)), recipes)]);
        // Local mode's own damaged copies, on the same terms: its lists were taken into this account at sign-in.
        if (OPTIONAL) await dropSpent(localKey(), AsyncStorage, async (raw) => adoptedInto((await salvaged(localKey(), raw)).recs, engine.toSnapshot().recs));
        if (sessionRef.current === s && left.every((l) => l.left === 0)) setDamagedNote((was) => (was ? DAMAGED_OVER : was));
      }
    } catch (e) {
      if (sessionRef.current !== s) return;
      lastSyncOk.current = false;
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
    if (sessionRef.current !== s) return;
    refresh();
    persistNow(snapshotOwner(s));
    } finally {
      syncing.current = false;
      freshRef.current?.synced();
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
  }, [refresh, persistNow, pullShared, afterAccount, dropSpentCopies, releaseHeld]);

  // Every caller fires this and forgets it (`void sharedPut(...)`). The write
  // is drawn at once and sent in order; a refusal (sharing ending a moment
  // earlier is a 403, a dead token a 401) takes back that change and every write
  // still queued for the partner and says it was not saved. A lost reply pauses the queue and re-pulls before deciding.
  // The re-read also drops rows that are no longer
  // ours to touch. No retry (sharedwrites.ts); what was WRITTEN is on this device until their list has it (usekept.ts).
  // `made`: the version it was made on, where that is not the one drawn now. Answers whether it landed.
  const sharedPut = useCallback((rec: AnyRec, made?: AnyRec, words?: SharedWords) => keptHere.put(rec, made, words), [keptHere]);

  const syncSoon = useCallback(() => {
    clearTimeout(timers.current.sync);
    timers.current.sync = setTimeout(() => void syncNow(), 800);
  }, [syncNow]);
  syncSoonRef.current = syncSoon;

  // session in a ref so the periodic sync closure never goes stale.
  const sessionRef = useRef<Session | null>(null);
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
    const back = undeleted(gone);
    mutateRef.current?.((e) => e.put(back));
    // An attachment collected with the deleted note (on no device and not on
    // the server) is dropped, or the note is refused on every sync after this.
    const s = sessionRef.current;
    const engine = engineRef.current;
    void repairRestoredNote(s ? snapKey(snapshotOwner(s)) : localKey(), back, s ?? undefined).then((fixed) => {
      if (!fixed || engineRef.current !== engine) return;
      const now = engine.all().find((r) => r.id === back.id);
      if (now?.type !== 'note' || fixed.type !== 'note' || back.type !== 'note' || now.deleted
          || JSON.stringify(now.payload.document) !== JSON.stringify(back.payload.document)) return;
      mutateRef.current?.((e) => e.put({ ...now, payload: { ...now.payload, document: fixed.payload.document } }));
    }, () => {});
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


  // Check-offs from the watch and the home-screen widget. Both are queued
  // DURABLY on the native side (App Group) and drained only once the signed-in
  // store is loaded. Draining on mount was the widget bug: a tap on the home
  // screen cold-launches the app, the mount effect drained the queue while the
  // engine was still empty (the session restores asynchronously), found no
  // such reminder, and the tick was gone for good. The watch's ticks had the
  // same hole — they lived only as a JS event.
  //
  // A tick whose reminder is not here yet (made on another device since the
  // last pull) is held until the next sync lands, then dropped if still gone.
  const heldTicks = useRef<string[]>([]);
  const flushTicks = useCallback(
    (afterSync: boolean) => {
      // Local mode ticks too: the reminders are on this device.
      if (!sessionRef.current && !localRef.current) return; // the native queue keeps them until then
      const ids = [...heldTicks.current, ...drainWidgetTicks(), ...drainWatchTicks()];
      heldTicks.current = [];
      if (ids.length === 0) return;
      const missing: string[] = [];
      mutate((e) => {
        const today = todayStr();
        for (const id of ids) {
          const rec = e.all().find((r) => r.id === id && r.type === 'reminder' && !r.deleted) as Rec<'reminder'> | undefined;
          if (!rec) { missing.push(id); continue; }
          // A tick only completes: a row drawn before another device finished
          // it must not reopen it (remoteTick returns null for that).
          const next = remoteTick(rec.payload, today);
          if (next) e.put({ ...rec, payload: next });
        }
      });
      if (!afterSync) heldTicks.current = missing;
    },
    [mutate],
  );
  flushTicksRef.current = flushTicks;

  useEffect(() => onWatchTick(() => flushTicks(false)), [flushTicks]);

  useEffect(() => {
    flushTicks(false); // a no-op until the session is restored; boot calls it again
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'active') return;
      flushTicks(false);
      // The widget's calendar selection may have moved while the app was
      // away, and nothing notifies us when it does — so the watch mirrored
      // the OLD selection until the next unrelated push (the one-push-behind
      // bug, fixed on the owner's word 2026-08-18). A no-op when nothing moved.
      pushWatchIfWidgetMoved(engineRef.current.all(), sharedForWatch.current);
    });
    return () => sub.remove();
  }, [flushTicks]);

  // CARRY-OVER on the wrist and the widget: their feed is built for one day,
  // so when the date rolls with the app open, push a feed built for the new
  // today — yesterday's open reminders then sit on it, flagged overdue.
  useOnDayChange(() => pushWatchList(engineRef.current.all(), sharedForWatch.current));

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
    const onStorage = async (ev: StorageEvent) => {
      const s = sessionRef.current;
      if (keptHere.otherTab(ev.key, ev.newValue)) return;
      // Local mode is a store of its own, on the same terms (no MealMind space).
      // TODO(local mode): a second tab still in local mode after this one
      // signed in writes the local key back; the next sign-in merges it again
      // (a no-op for what already landed), so it costs a reappearance, not data.
      const user = s ? snapshotOwner(s) : localRef.current ? LOCAL_USER : null;
      if (!user || !ev.newValue) return;
      // Which engine the other tab wrote — mine or MealMind's. Anything else
      // in storage is not a snapshot of ours.
      const target =
        ev.key === (s ? snapKey(user) : localKey()) ? engineRef.current
        : s && ev.key === chefSnapKey(user) ? chefRef.current
        : null;
      if (!target) return;
      let snap: Snapshot | null = null;
      try {
        const parsed = parseSnapshot(ev.newValue);
        if (parsed.kind !== 'ok') return;
        snap = ev.key === chefSnapKey(user) ? parsed.snap : await storedNoteSnapshot(ev.key!, ev.newValue);
      } catch {
        return; // damaged bytes are not a merge input; this tab's next save writes its own whole copy
      }
      if (sessionRef.current !== s || (!s && !localRef.current) || !snap) return;
      if (target.mergeSnapshot(snap)) {
        refresh();
        persistNow(user); // the union, so a reload right now loses neither tab
        if (s) syncSoon(); // and offer it to the server when there is one
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [refresh, persistNow, syncSoon, keptHere]);

  /**
   * The account's cached snapshots into fresh engines, at sign-in and launch.
   * A read storage refused leaves that engine empty AND holds the key
   * (holdAccountRef): the bytes are kept for the next launch rather than
   * saved over once the first sync has filled the engine from the server.
   */
  const openAccountCache = useCallback(async (owner: string) => {
    const [mine, chef] = await Promise.all([readCachedSnapshot(snapKey(owner)), readCachedSnapshot(chefSnapKey(owner), false)]);
    holdAccountRef.current = { mine: mine.unreadable, chef: chef.unreadable, opened: mine.unreadable ? mine.raw : undefined, chefOpened: chef.unreadable ? chef.raw : undefined };
    if (mine.unreadable || chef.unreadable) {
      setPersistFailed(true);
      // Counted across launches, so a refusal that never clears can be told
      // from a one-off (see snapRefusedKey).
      const prior = Number(await AsyncStorage.getItem(snapRefusedKey(owner)).catch(() => null)) || 0;
      const count = prior + 1;
      await AsyncStorage.setItem(snapRefusedKey(owner), String(count)).catch(() => {});
      console.warn(`calmind: storage refused to read the account snapshot (${count} launch${count === 1 ? '' : 'es'} in a row); holding it unsaved`);
    } else {
      await AsyncStorage.removeItem(snapRefusedKey(owner)).catch(() => {});
    }
    engineRef.current = SyncEngine.fromSnapshot(mine.snap);
    chefRef.current = SyncEngine.fromSnapshot(chef.snap);
    ownerRef.current = owner;
    damagedLeftRef.current = true;
    mineUnsavedRef.current = mine.unreadable;
    setDamagedNote(mine.damaged ?? chef.damaged);
    await keptHere.open(owner);
    // The cache is as fresh as the sync that last landed for this account, in any earlier launch.
    syncedAtRef.current = Number(await AsyncStorage.getItem(syncedAtKey(owner)).catch(() => null)) || null;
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
      const parsed = raw === undefined ? null : await storedNoteSnapshot(localKey(), raw)
        .then((snap) => parseSnapshot(snap === null ? null : JSON.stringify(snap))).catch(() => null);
      if (!parsed || parsed.kind !== 'ok') return;
      local = parsed.snap;
    }
    await copyNoteAttachments(localKey(), snapKey(user), local.recs);
    const out = await adoptLocalStore(engineRef.current, local, {
      writeAccount: (json) => (holdAccountRef.current.mine
        ? Promise.reject(new Error('held: unread snapshot'))
        : writeNoteSnapshot(snapKey(user), JSON.parse(json) as Snapshot)),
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
        .then(() => setPersistFailed(holdAccountRef.current.mine || holdAccountRef.current.chef))
        .catch(() => setPersistFailed(true));
      // The PARSE needs guarding as much as the read did — guarding only the
      // read was this same bug one layer in. A corrupt snapshot threw here,
      // signIn threw, and Login showed 'something went wrong' every single
      // time, forever, because the bad bytes are still on disk. You could
      // never sign in on that device again. They are moved aside instead
      // (openAccountCache; a REFUSED read is held).
      await openAccountCache(owner);
      if (OPTIONAL) await adoptLocal(owner, localSnap, keepLocal);
      setHydratedBoth(engineRef.current.toSnapshot().cursor > 0);
      } catch (e) {
        if (fromLocal) {
          // Back to local mode as it was, saved again: whatever happened
          // above, the local records are never left in limbo.
          await forgetSession();
          engineRef.current = localEngine;
          ownerRef.current = LOCAL_USER;
          chefRef.current = new SyncEngine();
          setHydratedBoth(true);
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
      flushTicksRef.current(false);
      void syncNow();
    },
    [refresh, syncNow, adoptLocal, persistNow, openAccountCache],
  );

  // The suite's folder_shared_color(): the viewer's own recolour override
  // wins over the owner's colour, resolved HERE so the picker, the shared
  // views, the All blocks, the cells and the legend all follow for free.
  const sharedPartnerLabel = React.useMemo(
    () => (sharedPartner ? shareOf(recs).labels?.[sharedPartner] ?? sharedPartner : null),
    [recs, sharedPartner],
  );

  // Core's sharedRecolored: the home-screen widget applies the same overrides to the records it pulls itself.
  const sharedRecs = React.useMemo(() => sharedRecolored(recs, sharedPartner, sharedRaw), [sharedRaw, sharedPartner, recs]);
  const shared = React.useMemo(() => ({ partner: sharedPartner, recs: sharedRecs, pulled: sharedPulled }), [sharedPartner, sharedRecs, sharedPulled]);

  useEffect(() => {
    // Always, even with no saved preference: applyTheme is what writes
    // theme-color and the page background, and skipping it left both to the
    // constant baked in at export time — right for midnight by luck, wrong
    // for every other theme.
    applyTheme((prefsOf(recs, 'suite').theme as ThemeName) || 'midnight');
  }, [recs]);


  /**
   * Unsent edits survive a sign-out in the saved snapshot and are sent at the
   * next sign-in. When this device could not save it they are in memory only,
   * and the sign-out ends them: save and send them if that works now, and say
   * how many are left if not. Asked BEFORE the token is revoked. Pressed again
   * soon after being told, with nothing changed, it goes ahead (signoutwarn.ts).
   *
   * Writes to a partner's list are waited for the same way, and those still
   * without an answer named: their words stay on this device (usekept.ts). One
   * this device could not store is lost like an edit it could not save.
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
    void syncNow(); // or one already on its way, which this asks to run once more
    while ((syncing.current || waiting() > 0) && sessionRef.current === s && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    // The server ended the session meanwhile: what could be saved was, and the engine here now is an empty one.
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
    // This phone stops being woken for the account it is leaving. Best effort and not awaited past a moment: the
    // server also drops a device it has not heard from in 60 days, and a dead token on its first push.
    const leaving = sessionRef.current, push = pushToken();
    if (leaving && push) {
      await Promise.race([
        apiPost(leaving.serverUrl, { action: 'push_unregister', token: push.token }, leaving.token).catch(() => {}),
        new Promise((r) => setTimeout(r, 3_000)),
      ]);
      await AsyncStorage.removeItem(PUSH_REG_KEY).catch(() => {});
    }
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
    keptHere.close();
    if (user) {
      await persistQueue.current;
      // These are this account's local caches. The caller invokes this only
      // after the server has confirmed account deletion.
      await Promise.all([
        AsyncStorage.removeItem(snapKey(user)).catch(() => {}),
        deleteNoteParts(snapKey(user)).catch(() => {}),
        AsyncStorage.removeItem(chefSnapKey(user)).catch(() => {}),
        dropDamaged(snapKey(user), AsyncStorage),
        dropDamaged(chefSnapKey(user), AsyncStorage),
        keptHere.forget(user),
        AsyncStorage.removeItem(snapRefusedKey(user)).catch(() => {}),
      ]);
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
      .then(() => setPersistFailed(holdAccountRef.current.mine || holdAccountRef.current.chef))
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
      // engine beside the bytes, kept. Damaged data costs you a login, never the app.
      try {
        await adoptLegacySession();
        const raw = await AsyncStorage.getItem(SESSION_KEY).catch(() => null);
        let s: Session | null = null;
        try {
          s = raw ? (JSON.parse(raw) as Session) : null;
        } catch {
          // A session that will not parse is not a session. Drop it rather
          // than meet it again on every launch.
          await AsyncStorage.removeItem(SESSION_KEY).catch(() => {});
        }
        if (s) {
          s = await restoreWebSession(s);
          // Only session metadata changes. Every unsent snapshot stays on disk, and none is hydrated before identity is known.
          if (s) await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(s)).catch(() => {});
          else await AsyncStorage.removeItem(SESSION_KEY).catch(() => {});
        }
        if (s) {
          const owner = snapshotOwner(s);
          // The snapshot is what the server holds plus whatever it has not
          // been sent: one that is damaged is moved aside, one storage
          // refused to read is held (openAccountCache).
          await openAccountCache(owner);
          // A local store still on disk beside a session: a sign-in from
          // local mode that did not finish. Finish it (a no-op if it had).
          if (OPTIONAL) await adoptLocal(owner, null, false);
          setHydratedBoth(engineRef.current.toSnapshot().cursor > 0);
          setSessionState(s);
          sessionRef.current = s;
          refresh();
          flushTicksRef.current(false);
          void syncNow();
        } else if (OPTIONAL) {
          // No account, and the build does not need one: local mode.
          await enterLocal();
        }
      } finally {
        setReady(true);
      }
    })();
  }, [refresh, syncNow, adoptLocal, enterLocal, openAccountCache]);

  // The revive rule: core's freshness loop (freshness.ts) instead of a fixed 30 s poll. It probes the server's heads
  // (no store decrypt there) on a cadence set by how present this surface is and runs the ordinary syncNow only when a head
  // moved, an edit is owed, or the 30 s floor is due; being shown, focused, resumed or back online probes at once. Every
  // sync is still syncNow, so carry-over, normalize, ticks and the watch/widget feed run exactly as before.
  const syncNowRef = useRef(syncNow);
  syncNowRef.current = syncNow;
  const signedIn = session !== null;
  useEffect(() => {
    if (localMode || !signedIn) return; // local mode has nothing to sync: no timer at all
    const web = Platform.OS === 'web' && typeof document !== 'undefined' && typeof window !== 'undefined';
    // Framed (the MindSuite web shell's panes), whether this frame is drawn at all: display:none leaves visibilityState
    // 'visible' and fires nothing else, but the root stops intersecting (Chromium and WebKit, measured).
    let rendered = true;
    const presence = (): Presence => web
      ? presenceOf({ visible: document.visibilityState !== 'hidden', focused: document.hasFocus(), rendered })
      : AppState.currentState === 'active' ? 'focused' : 'hidden';
    const loop = freshnessLoop({
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      presence,
      local: () => {
        // Refused records stay dirty by design (refusals.ts); they are not owed to a retry. Chef edits count only while
        // the chef sync lands: its failure is quiet, so the loop could not back off from it (owedLocally).
        const mine = engineRef.current.toSnapshot(), chef = chefRef.current.toSnapshot();
        return {
          cursor: mine.cursor,
          spaces: { [CHEF_SPACE]: chef.cursor },
          dirty: owedLocally([
            { dirty: mine.dirty, refused: engineRef.current.rejected() },
            { dirty: chef.dirty, refused: chefRef.current.rejected(), landed: lastChefOk.current },
          ]),
        };
      },
      probe: () => {
        const s = sessionRef.current;
        return s ? probeHeads(s, [CHEF_SPACE]) : Promise.resolve({ kind: 'failed' as const });
      },
      sync: async () => {
        await syncNowRef.current();
        return lastSyncOk.current;
      },
    });
    freshRef.current = loop;
    // Native: the app coming forward is a resume (a full sync, as it always was).
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') loop.nudge(web ? 'shown' : 'resume');
    });
    let stopWeb = () => {};
    if (web) {
      // Focus without a visibility change (another window was in front), a bfcache restore, the network back, and a
      // display:none frame drawn again (the MindSuite web shell's tab switch) are each a moment someone is about to look.
      const onFocus = () => loop.nudge('focus');
      const onShown = () => { if (document.visibilityState !== 'hidden') loop.nudge('shown'); };
      const onOnline = () => loop.nudge('online');
      window.addEventListener('focus', onFocus);
      window.addEventListener('pageshow', onShown);
      window.addEventListener('online', onOnline);
      let io: IntersectionObserver | null = null;
      if (window.parent !== window && typeof IntersectionObserver === 'function') {
        io = new IntersectionObserver((entries) => {
          const now = entries.some((e) => e.isIntersecting);
          if (now && !rendered) { rendered = true; loop.nudge('shown'); }
          rendered = now;
        });
        io.observe(document.documentElement);
      }
      stopWeb = () => {
        window.removeEventListener('focus', onFocus);
        window.removeEventListener('pageshow', onShown);
        window.removeEventListener('online', onOnline);
        io?.disconnect();
      };
    }
    return () => {
      sub.remove();
      stopWeb();
      loop.stop();
      if (freshRef.current === loop) freshRef.current = null;
    };
  }, [localMode, signedIn]);

  /** Resolves once no sync is running (or after `ms`): a hold must outlast the sync it was taken for. */
  const syncSettled = useCallback(async (ms: number) => {
    const until = Date.now() + ms;
    while (syncing.current && Date.now() < until) await new Promise((r) => setTimeout(r, 200));
  }, []);

  // iOS, woken while suspended so the watch and widgets are server-fresh (the watch app opened and asked, or a
  // background refresh ran): the ordinary sync, whose refresh pushes the feed — live to the open watch, and a widget
  // reload. The same syncNow as the foreground, so carry-over and every rule run exactly as they always do.
  useEffect(() => onWantFresh((hold) => {
    void (async () => {
      try {
        if (sessionRef.current) {
          await syncNowRef.current();
          await syncSettled(20_000);
        } else {
          pushWatchList(engineRef.current.all(), sharedForWatch.current);
        }
      } finally {
        releaseHold(hold);
      }
    })();
  }), [syncSettled]);

  // iOS: tell the server this phone's APNs token (server/lib/push.php), so a change made on another device (MindSuite,
  // the web, another phone) wakes this app in the background to sync, and its push feeds the widget and the watch.
  // Sent when core's pushRegistrationDue says so: a new account, server, token or environment, and daily.
  useEffect(() => {
    if (Platform.OS !== 'ios' || !session) return;
    const s = session;
    let live = true;
    const register = async () => {
      const t = pushToken();
      if (!t || !live) return;
      const cur = { user: s.username, server: s.serverUrl, token: t.token, env: t.env };
      let last: PushRegistration | null = null;
      try { last = JSON.parse((await AsyncStorage.getItem(PUSH_REG_KEY)) ?? 'null'); } catch { /* none */ }
      if (!live || !pushRegistrationDue(last, cur, Date.now())) return;
      try {
        await apiPost(s.serverUrl, { action: 'push_register', token: t.token, env: t.env }, s.token);
        if (live) await AsyncStorage.setItem(PUSH_REG_KEY, JSON.stringify({ ...cur, at: Date.now() }));
      } catch {
        // An older server (unknown action), offline: the next launch or token tries again.
      }
    };
    void register();
    const off = onPushToken(() => void register());
    return () => { live = false; off(); };
  }, [session]);

  // iOS: the home-screen widget pulls its own records with this session (watch.ts shareSessionWithWidget), so it keeps
  // up while this app is suspended or force-quit. setSessionState is the one place a session changes: boot restore,
  // sign-in, a refreshed token, sign-out, the 401 path and account deletion all land here. Local mode and signed out
  // take it away, and with it every record the widget pulled. Not before boot has settled who is signed in.
  useEffect(() => {
    if (!ready) return;
    shareSessionWithWidget(session && !localMode ? { serverUrl: session.serverUrl, token: session.token, user: session.username } : null);
  }, [ready, session, localMode]);

  // The push's stamps and the edits the widget lays over its own pull (feedpush.ts FeedState): refused ones excepted,
  // they never will reach the server. Signed out or in local mode the widget pulls nothing, so nothing is handed over.
  useEffect(() => {
    setFeedState(() => {
      const e = engineRef.current;
      const snap = e.toSnapshot();
      const refused = e.rejected();
      const s = sessionRef.current;
      const user = s && !localRef.current ? s.username : null;
      return {
        dirty: owedLocally([{ dirty: snap.dirty, refused }]),
        owed: user ? widgetOwed(snap.recs, snap.dirty, refused) : [],
        syncedAt: user ? syncedAtRef.current : null,
        user,
      };
    });
  }, []);

  // iOS: leaving the screen with an edit still owed (the 800 ms debounce not yet run, or its request in flight) used
  // to wait for the next time the app was opened, because JS is suspended seconds after backgrounding. Push it now,
  // under a hold, so the change leaves the phone before it sleeps.
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'background' || !sessionRef.current) return;
      const refused = new Set(engineRef.current.rejected());
      const owed = engineRef.current.toSnapshot().dirty.some((id) => !refused.has(id));
      if (!owed && !syncing.current) return;
      const hold = holdAwake('CalMind push', 25);
      clearTimeout(timers.current.sync);
      void (async () => {
        try {
          await syncNowRef.current();
          await syncSettled(20_000);
        } finally {
          releaseHold(hold);
        }
      })();
    });
    return () => sub.remove();
  }, [syncSettled]);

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

  // Keep the watch feed's view of the partner current, and push again when it
  // changes: their calendars are what the widget's picker offers, so a
  // partner sharing a new calendar has to reach the phone's widget without
  // waiting for one of my own records to change.
  useEffect(() => {
    sharedForWatch.current =
      sharedPartner && sharedRecs.length > 0
        ? { recs: sharedRecs, partner: sharedPartnerLabel ?? sharedPartner }
        : null;
    pushWatchList(engineRef.current.all(), sharedForWatch.current);
  }, [sharedRecs, sharedPartner, sharedPartnerLabel]);

  const partnerTrouble: SharedTrouble = sharedTrouble !== 'unconfirmed' && keptTrouble ? 'kept' : sharedTrouble;
  const dismissSharedTrouble = useCallback(() => { sharedWrites.current?.dismissTrouble(); keptHere.dismiss(); }, [keptHere]);

  return (
    <Ctx.Provider value={{ ready, hydrated, session, recs, syncState, persistFailed: persistFailed || keptUnsaved > 0, damagedNote, beforeSignOut, refusedLabels, refusedNotes, refusedWhy, storageFullIds, sharedTrouble: partnerTrouble, dismissSharedTrouble, signIn, signOut, sessionEnded, clearDeletedAccount, setSession, mutate, syncNow, undoLastDelete, partners, sharedPartner, sharedPartnerLabel, sharedRecs, shared, sharedPut, kept, chefRecs, localMode, signInOpen, openSignIn, closeSignIn, noteDocumentScope: session ? snapKey(snapshotOwner(session)) : localKey(), exportAttachments: () => exportNoteAttachments(session ? snapKey(snapshotOwner(session)) : localKey(), recs, session ?? undefined) }}>
      {children}
    </Ctx.Provider>
  );
}
