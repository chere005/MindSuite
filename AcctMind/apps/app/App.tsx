/**
 * AcctMind.
 *
 * This file owns the one thing the screens must not get wrong: the store's
 * lifecycle. Everything else is delegated — the rules to `@acctmind/core`,
 * the drawing to `src/`.
 *
 * The load has three outcomes, not two, and the third is why this is written
 * as a state machine rather than a `useState<Store>`:
 *
 *   loading  — nothing on screen yet
 *   ready    — a store, possibly with some rows dropped as unreadable (their
 *              original is kept before the first save: src/persist.ts)
 *   blocked  — the saved data is DAMAGED
 *
 * In `blocked` the app renders an explanation and **never writes**. There is
 * no server copy of this ledger; a damaged read that fell back to an empty
 * store would show "no transactions", and the next save would make that
 * true. So the add button is gone in that state, by construction rather than
 * by remembering to check.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './src/Typography';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import {
  activeAccountTransactions, addTxn, applyDraft, applyOp, availableOf, budgetFor, budgetIn, duplicateTxn, emptyStore, ensureAccount,
  live, makeTxn, moveLineTo, moveTxnTo,
  applyImport, budgetCategories, clearedTotal, copyProblem, parseStore, newId, nextColor, planImport, RECONCILE_NAME,
  reconcileAdjustment, total, putAccount, putBudget, putCategory, editLine, putLine, removeCategoryDeep,
  REORDER_GAP, assignMany, budgetCsv, budgetStart, putBudgetStart, suggestedStart, undoTo, linesIn, monthlyBudgetAmounts, sharedFile, sharedNotice, peerNotice, unreadNotice,
  budgetMonthForView, monthOf, monthSet, setMonth, today, tombstone, tombstoneMany, touch,
  txnText, editTxn, updateTxn, setCleared, patchTxn,
  acceptCategory, autoCategory, categoryChoices, categoryRules, putSnooze, removeCategoryRule, saveCategoryRule, suggestCategoryMatch,
  type PeerProblem, type SharedProblem, type AssignMode, type CsvRow, type Draft, type ImportMode, type Line, type Store, type Txn, type TxnPatch,
} from '@acctmind/core';
import * as Clipboard from 'expo-clipboard';
import { AppMenu } from './src/AppMenu';
import { AutoCategorize } from './src/AutoCategorize';
import { Import } from './src/Import';
import { saveTextFile } from './src/savefile';
import * as peer from './src/peer';
import * as shared from './src/icloudfile';
import { AddTransaction } from './src/AddTransaction';
import { Devices } from './src/Devices';
import { BudgetScreen, type Anchor, type LineField } from './src/BudgetScreen';
import { AmountPad } from './src/AmountPad';
import { DayPicker } from './src/DayPicker';
import { Manage } from './src/Manage';
import { CircleBtn } from './src/TopBar';
import { UndoIcon } from './src/Icons';
import { Tabs, type Tab } from './src/Tabs';
import { TransactionsScreen, type RowAction } from './src/TransactionsScreen';
import { clearCopyCache, load, loadCopyCache, save, saveCopyCache } from './src/persist';
import { DEFAULTS, loadPrefs, savePrefs, type Prefs } from './src/prefs';
import { SPACE, T, TAP } from './src/theme';
import { useUnsaved } from './src/unsaved';
import './src/focusring';
import { useWide } from './src/components/WideFrame';
import { PhoneText } from './src/Typography';
import { WideApp } from './src/wide/WideApp';
import { SnoozeLineContext } from './src/wide/snooze';
import { ReportsScreen } from './src/ReportsScreen';
import { useLedgerAccess } from './src/access';
import { ReadOnlyBadge, ReadOnlyProvider } from './src/readonly';

/** What the line editor's bar says: the category the line lives in. */
type Phase =
  | { k: 'loading' }
  | { k: 'ready'; store: Store; /** What the load could not read, in words. */ unread: string | null }
  | { k: 'blocked'; error: string };

export default function App() {
  const [phase, setPhase] = useState<Phase>({ k: 'loading' });
  /**
   * The ledger as it stood before the last change — Undo's one step.
   *
   * The owner, 2026-09-21: an "Undo last action" button beside the pencil. ONE
   * step, which is what he asked for: `commit` is the only path that
   * changes the store, so remembering the store it was handed is the whole
   * of the bookkeeping.
   *
   * It is dropped the moment a merge lands from iCloud or another device on
   * the wifi. Undoing across somebody else's change would take their edit
   * with it, silently, and this is the only place that knows the two
   * happened in that order.
   */
  const [undo, setUndo] = useState<Store | null>(null);
  const [adding, setAdding] = useState(false);
  /** The row the form is editing, or null when it is adding a new one. */
  const [editing, setEditing] = useState<Txn | null>(null);
  const [startInSplit, setStartInSplit] = useState(false);
  /**
   * The account a new transaction goes into.
   *
   * Set by whichever + was pressed — the header's, or an account section's.
   * Held here rather than derived, because the form must not have to guess
   * which section it was opened from.
   */
  const [addingTo, setAddingTo] = useState('');
  /**
   * The category a + already knew, or null.
   *
   * Budget's per-category + is the only thing that sets it: pressing + beside
   * Groceries has already answered "which category", and asking again in the
   * form would be asking twice. Cleared with every other kind of add.
   */
  const [addingIn, setAddingIn] = useState<string | null>(null);
  /** Budget first, as asked. */
  const [tab, setTab] = useState<Tab>('budget');
  /** Which manager is open, if either. */
  const [managing, setManaging] = useState<'accounts' | 'categories' | null>(null);
  const [importing, setImporting] = useState(false);
  const openImport = useCallback(() => setImporting(true), []);
  const [ruleDraft, setRuleDraft] = useState<{ match: string; category: string | null } | null>(null);
  /**
   * The budget line being added or edited, if any.
   *
   * One piece of state for both, because they are the same form: `line: null`
   * is the add, and the category is carried either way because a line cannot
   * exist outside one.
   */
  /**
   * The amount being changed on the Budget page, if any.
   *
   * Separate from `lineEdit` because it is a different weight of thing: a
   * pad over the list rather than a screen instead of it. `budget` holds the
   * value as it is being typed, so the pad can show the result live and one
   * `Done` writes it.
   */
  /** The row whose DATE is being picked, if any. A date is chosen, not typed. */
  const [dating, setDating] = useState<Txn | null>(null);
  const [pad, setPad] = useState<
    {
      line: Line; spent: number; field: LineField;
      /**
       * Assigned to this line in earlier months — 0 outside Month.
       *
       * Carried so an `available` edit can take it off again: typing $200
       * into a line holding $150 from last month means assigning $50 now,
       * and a pad that forgot the $150 would quietly assign it twice.
       */
      carry: number;
      /** The value being typed, held as whichever number is STORED. */
      budget: number; needs: number; at: Anchor; changed: boolean;
      /** Which budget set the change lands in — see core/views.ts. */
      set: string;
    } | null
  >(null);
  /** A write that did not land. Shown, never swallowed. */
  const [saveError, setSaveError] = useState<string | null>(null);
  // An amount in the pad, and a ledger that would not save, exist only in this window.
  useUnsaved(pad?.changed === true || saveError !== null);
  /** Why the shared iCloud file is not being written. Also shown, for the same reason. */
  const [sharedProblem, setSharedProblem] = useState<SharedProblem | null>(null);
  const [showDevices, setShowDevices] = useState(false);
  /** Devices connected over the local network right now. */
  const [peers, setPeers] = useState(0);
  /** A device on this network whose AcctMind is newer or older than its ledger allows. */
  const [peerProblems, setPeerProblems] = useState<PeerProblem[]>([]);
  const peerSaid = peerNotice(peerProblems);
  /**
   * Settings, which are this device's and are NOT part of the ledger.
   *
   * They start at the defaults and are replaced when the saved ones arrive.
   * That order matters: the app draws immediately rather than waiting on a
   * read, and the only visible cost of a slow disk is the `.00` button
   * showing off for a frame before it shows on.
   */
  const [prefs, setPrefs] = useState<Prefs>(DEFAULTS);
  const [calendarMonth, setCalendarMonth] = useState(() => monthOf(today()));
  const budgetMonth = budgetMonthForView(prefs.budgetSelection?.month, prefs.budgetSelection?.selectedIn, calendarMonth);
  /** Wide (desktop-size) window: the sidebar frame instead of the phone column. */
  const { wide } = useWide();
  /**
   * May this ledger be edited here? ONE answer, decided where the ledger came
   * from (core's `ledgerAccess`): the Mac app and the native apps edit; a
   * plain browser showing the CloudKit copy of the phone's ledger does not,
   * because nothing it did would ever be written back.
   */
  const { access, info } = useLedgerAccess();
  const readOnly = access.readOnly;
  /** The status badge can open the cog menu if Apple sign-in is unavailable. */
  const [menuAsk, setMenuAsk] = useState(0);

  useEffect(() => {
    let running = true;
    void loadPrefs().then((p) => { if (running) setPrefs(p); });
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setCalendarMonth(monthOf(today()));
    });
    return () => { running = false; sub.remove(); };
  }, []);

  /** Remember a view choice, on this device only. */
  const setPref = useCallback(<K extends keyof Prefs>(key: K, value: Prefs[K]) => {
    setPrefs((p) => {
      const next = { ...p, [key]: value };
      void savePrefs(next);
      return next;
    });
  }, []);

  const selectBudgetMonth = useCallback((month: string) => {
    const selectedIn = monthOf(today());
    setCalendarMonth(selectedIn);
    setPref('budgetSelection', { month, selectedIn });
  }, [setPref]);

  /**
   * The ledger, for code that reads it from OUTSIDE a render.
   *
   * A peer's frame arrives on a native callback, not from a user gesture, and
   * it must be merged into whatever this device holds at that instant. A
   * closure over `phase` would hold whatever it held when the listener was
   * installed, and the failure that causes is not a stale screen — it is
   * data loss. Add a transaction, have a frame land in the milliseconds
   * before React re-renders, and the merge runs against the ledger WITHOUT
   * that transaction, produces a result without it, and saves that over the
   * good copy.
   *
   * So every place that produces a new store writes it here FIRST,
   * synchronously, before anything asynchronous can read it. There are four
   * such places and they are all in this file.
   */
  const storeRef = useRef<Store | null>(null);

  /**
   * THE SHARED FILE in iCloud Drive — the transport the Tauri Mac app can
   * reach (the owner, 2026-09-21: "store file in an iCloud Drive container both
   * read").
   *
   * Core's `sharedFile` is the one path to it, for a reconcile and an edit
   * alike: it reads before it writes, and leaves alone what it cannot read.
   *
   * `storeRef`, not `phase`: a reconcile can land while a peer frame is
   * being merged, and the ref is the ledger as it stands at that instant —
   * see the note on storeRef for the data loss reading state would cause.
   */
  const file = useMemo(() => sharedFile({
    available: async () => shared.access().source === 'file' && await shared.available(),
    read: shared.read,
    write: shared.push,
    settle: shared.settle,
    current: () => storeRef.current,
    merged: (store) => {
      storeRef.current = store;
      // Their change landed on top of ours; ours is no longer the last
      // thing that happened here. See `undo`.
      setUndo(null);
      setPhase((p) => (p.k === 'ready' ? { ...p, store } : p));
      save(store).catch((e: unknown) => setSaveError(String(e)));
      peer.publish(); // a device on this wifi may not see the file
    },
    report: setSharedProblem,
    now: () => Date.now(),
  }), []);
  /**
   * THE READ-ONLY COPY: what a plain browser on a real host shows. It is the
   * CloudKit copy and nothing else: never merged with the browser's own saved
   * ledger and never saved into it. The last copy read is cached under its own
   * key, only so it can be shown again when iCloud cannot be reached.
   */
  const [copyMeta, setCopyMeta] = useState<{ unreadable: string | null; cachedAt: number | null }>(
    { unreadable: null, cachedAt: null },
  );
  /** The text of the copy on screen, so a re-read that found it unchanged redraws nothing. */
  const shownCopy = useRef<string | null>(null);
  const showCopy = useCallback((store: Store, unread: string | null = null) => {
    storeRef.current = store;
    setUndo(null);
    setPhase({ k: 'ready', store, unread });
  }, []);
  const readCopy = useCallback(async () => {
    const text = await shared.pull();
    const seen = shared.syncInfo();
    if (text === null) {
      if (!seen.signedIn && seen.engine === 'ready') {
        // Signed out: nothing of the last account's copy stays on screen or on disk.
        void clearCopyCache();
        shownCopy.current = null;
        setCopyMeta({ unreadable: null, cachedAt: null });
        showCopy(emptyStore());
      } else if (seen.signedIn && !seen.unreachable) {
        // Signed in and iCloud answered: the phone has written no copy.
        void clearCopyCache();
        shownCopy.current = null;
        setCopyMeta({ unreadable: null, cachedAt: null });
        showCopy(emptyStore());
      }
      // Unreachable or still connecting: keep showing the cached copy, if any.
      return;
    }
    if (text === shownCopy.current) {
      // Unchanged (the page re-reads every minute): only the times move, so the
      // banner's age is fresh; no new store, no redraw, no megabyte rewritten.
      shared.confirmRead();
      const written = shared.syncInfo().writtenAt;
      setCopyMeta((m) => ({ unreadable: null, cachedAt: written ?? m.cachedAt }));
      return;
    }
    const parsed = parseStore(text);
    if (!parsed.ok) {
      // Not stamped as read, and the last good copy stays on screen. A copy in
      // a newer format than this page reads says so (core's `copyProblem`).
      setCopyMeta((m) => ({ ...m, unreadable: copyProblem(text, parsed.error) }));
      return;
    }
    shownCopy.current = text;
    shared.confirmRead();
    const written = shared.syncInfo().writtenAt;
    setCopyMeta({ unreadable: null, cachedAt: written ?? Date.now() });
    showCopy(parsed.store, unreadNotice(parsed, false));
    void saveCopyCache({ text, writtenAt: written, cachedAt: Date.now() });
  }, [showCopy]);

  const reconcileShared = useCallback(async () => {
    if (shared.access().source === 'copy') { await readCopy(); return; }
    await file.sync();
  }, [readCopy, file]);

  /**
   * And when another device writes it.
   *
   * The phone has a metadata query behind this; the Tauri shell has
   * nothing to give and returns a no-op unsubscribe, which is correct for
   * a window that is open exactly while it is being used.
   */
  useEffect(() => shared.onRemoteChange(() => { void reconcileShared(); }),
            [reconcileShared]);

  useEffect(() => {
    let running = true;
    void (async () => {
      // Who may edit is decided by where the ledger came from, which a plain
      // browser only knows once CloudKit has answered.
      await shared.settled();
      if (!running) return;
      if (shared.access().source === 'copy') {
        const cached = await loadCopyCache();
        if (!running) return;
        const parsed = cached === null ? null : parseStore(cached.text);
        shownCopy.current = cached !== null && parsed !== null && parsed.ok ? cached.text : null;
        setCopyMeta({ unreadable: null, cachedAt: shownCopy.current === null || cached === null ? null : cached.writtenAt ?? cached.cachedAt });
        showCopy(parsed !== null && parsed.ok ? parsed.store : emptyStore(),
          parsed !== null && parsed.ok ? unreadNotice(parsed, false) : null);
        await readCopy();
        return;
      }
      const loaded = await load();
      let r = loaded;
      if (!running) return;
      if (!r.ok) {
        // Blocked means nothing may be merged in: a peer must not be allowed
        // to launder damage into a store this device could not read.
        storeRef.current = null;
        setPhase({ k: 'blocked', error: r.error });
        return;
      }
      /*
       * There is ALWAYS at least one account. A store that has none — a fresh
       * install, or one migrated from before accounts existed — gets one here
       * before anything is drawn, because a screen with no section has no +
       * that leads anywhere.
       *
       * This is a WRITE, so it happens only after a successful read. On a
       * blocked store nothing is written at all, which is the whole reason
       * that branch returns above.
       */
      const now = Date.now();
      const seeded = ensureAccount(r.store, `acct-${newId()}`, now);
      if (seeded !== r.store) save(seeded).catch((e: unknown) => setSaveError(String(e)));
      r = { ...r, store: seeded };
      storeRef.current = r.store;

      // Show the device's own ledger FIRST, then reconcile. iCloud is
      // eventually consistent and may take a while to answer; waiting on it
      // before drawing would make a local-first app feel like a networked one.
      setPhase({ k: 'ready', store: r.store, unread: unreadNotice(r, true) });

      // Any peer that connected WHILE this was loading. Its opening frame
      // arrived with `current()` still null, so core kept it (`peerLink`):
      // this takes it in now and hands over the ledger, once.
      peer.publish();

      // …and the shared FILE. After the first paint, deliberately: a
      // local-first app must not wait on a disk it does not own before
      // drawing the ledger it does.
      if (running) void reconcileShared();
    })();
    return () => { running = false; };
  }, [reconcileShared, readCopy, showCopy, access.source]);


  /*
   * THE iCLOUD KEY-VALUE TRANSPORT IS GONE — 2026-09-22.
   *
   * It reconciled here and published on every commit from the day sync was
   * written, and it was never once built: the entitlement it needs was off
   * in every lane until 2026-09-21. The morning it was finally turned on it
   * did two things, and both were bad.
   *
   * It CANNOT CARRY THIS LEDGER. The store caps at one megabyte and the owner's
   * measured 1,260,619 bytes — 1,948 transactions back to August 2024 —
   * with pruning no help, every tombstone being younger than the 90-day
   * TTL. Every publish would have failed, for ever, raising the too-big
   * banner and syncing nothing.
   *
   * And it RESURRECTED WHAT IT COULD carry. A phone holding two kilobytes
   * of August test rows published them, the phone was wiped and
   * reinstalled to take the Mac's ledger instead, and iCloud handed the
   * two kilobytes straight back — so the merge that was meant to adopt
   * 1,948 rows adopted 1,955. A transport that can only move the data you
   * are trying to get rid of is worse than no transport.
   *
   * The shared FILE has no such cap and is the one every surface can
   * reach, including the Tauri Mac app, which has no native modules at
   * all. See src/icloudfile.ts and core/src/ubiquity.ts.
   */

  /**
   * The local-network link.
   *
   * Mounted once. `current` READS the ref rather than closing over state, so
   * a frame is always merged into the ledger as it stands at that instant —
   * see the note on storeRef for the data loss the alternative causes.
   */
  useEffect(() => peer.attach({
    current: () => storeRef.current,
    merged: (store) => {
      storeRef.current = store;
      setUndo(null);
      setPhase((p) => (p.k === 'ready' ? { ...p, store } : p));
      save(store).catch((e: unknown) => setSaveError(String(e)));
    },
    status: setPeers,
    problem: setPeerProblems,
  }), []);

  /**
   * Show it, then write it.
   *
   * Optimistic on screen, honest about the disk: the list updates now, and a
   * failed write raises the banner rather than a `.catch(() => {})` letting
   * someone believe it saved.
   *
   * Note what this does NOT do — call `save()` from inside a `setPhase`
   * updater. An updater must be pure. Calling one that itself sets state
   * makes React treat it as a render-phase update and RESTART the render,
   * which silently discards the other updates batched with it. That cost a
   * real bug here on the first run: the transaction saved correctly and the
   * add form stayed open, because the `setAdding(false)` queued alongside it
   * was thrown away. `e2e/add.spec.ts` holds the door shut on it.
   */
  const commit = useCallback((
    current: Extract<Phase, { k: 'ready' }>,
    next: Store,
    /**
     * Is this a change Undo should offer to take back?
     *
     * False for the undo ITSELF, which is what makes the button one-shot
     * rather than a toggle: pressing it again would otherwise redo the
     * thing you just undid, from a control whose label says Undo.
     */
    undoable = true,
  ) => {
    // A read-only ledger has no write path at all: nothing may change, save
    // or publish. The controls are not drawn either; this is the backstop.
    if (readOnly) return;
    // Before setPhase, and before any await: see storeRef's note.
    storeRef.current = next;
    setUndo(undoable ? current.store : null);
    setPhase({ ...current, store: next });
    save(next)
      .then(() => setSaveError(null))
      .catch((e: unknown) => setSaveError(String(e)));
    // Publishing is separate from saving, and failing at it is not failing to
    // save: the transaction is safely on this device either way. Only the
    // sharing of it is in doubt, so it gets its own, quieter banner.
    // And the wrist, which is a separate link on a separate transport: the
    // And any device on this wifi. Four transports now, none of which is
    // allowed to break when another is unavailable.
    peer.publish();
    // The shared file, through the one path that reads it first: written
    // straight, this ledger would land on top of whatever another device put
    // there since the last read, or of a file this one cannot read.
    void file.sync();
  }, [readOnly, file]);

  /**
   * Every edit a control makes: `edit` gets the ledger as it stands this
   * instant (storeRef), not the one the control was drawn from, so a change
   * that has just arrived from another device is built on, never written over.
   */
  const change = useCallback((edit: (store: Store) => Store, undoable = true) => {
    if (phase.k !== 'ready') return;
    const store = storeRef.current ?? phase.store;
    const next = edit(store);
    if (next !== store) commit({ ...phase, store }, next, undoable);
  }, [phase, commit]);

  const assignBudget = (picks: Parameters<typeof assignMany>[2], mode: AssignMode) => {
    change((store) => {
      const out = assignMany(store, monthSet(budgetMonth), picks, mode, Date.now());
      return out === null ? store : { ...store, ...out };
    });
  };

  const onSave = useCallback((draft: Draft) => {
    if (phase.k !== 'ready') return;
    const store = storeRef.current ?? phase.store;
    const current = editing === null ? null : store.txns.find((txn) => txn.id === editing.id && !txn.deleted);
    if (current === undefined) {
      setAdding(false);
      setEditing(null);
      return;
    }
    // The impure parts live here, at the edge — core takes the id and the
    // clock as arguments so a test can pin both.
    const next = current === null
      ? addTxn(store, makeTxn(draft, newId(), Date.now()))
      : updateTxn(store, applyDraft(current, draft, Date.now()));
    setAdding(false);
    setEditing(null);
    commit({ ...phase, store }, next);
  }, [phase, commit, editing]);

  /**
   * What a held-down row offers.
   *
   * Ledger edits go through `commit`, which is the
   * only path that saves, publishes to peers and pushes to the wrist — so a
   * duplicate or a delete syncs exactly like an add, without this file
   * remembering to do three things each time.
   *
   * A delete is a TOMBSTONE, not a removal. Dropping the record would work
   * perfectly on this device and then be undone by the next merge, because
   * every other device still has it and nothing would say it had gone.
   */
  /**
   * A short-lived line at the top of the app — Export's only way of saying
   * it worked.
   *
   * This app has no toast host (CalMind's is a whole component and a whole
   * canon file). What it has is the banner the dropped-rows and save-error
   * messages already use, so a note is that banner with a timer on it
   * rather than a second way of telling somebody something.
   */
  const [note, setNote] = useState<string | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const say = useCallback((text: string) => {
    setNote(text);
    clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 3200);
  }, []);
  useEffect(() => () => clearTimeout(noteTimer.current), []);

  /**
   * THE BUDGET AS A FILE — the owner, 2026-09-21: "export budget".
   *
   * What it exports is the budget as the tab is CURRENTLY READING IT — the
   * month the stepper is on. It asked a View picker which set to use until
   * 2026-09-21; there is one set now (the owner: "always have a month selected"),
   * so the file and the screen cannot disagree about which budget they mean.
   *
   * The shape of the file is core's (`budgetCsv`); the numbers are the same
   * ones the rows draw from `monthlyBudgetAmounts`.
   */
  const onExportBudget = useCallback(() => {
    if (phase.k !== 'ready') return;
    const store = phase.store;
    const lines = live(store.lines);
    const { amounts } = monthlyBudgetAmounts(store, budgetMonth, lines, store.txns, budgetStart(store));
    const rows = live(store.categories).flatMap((c) =>
      linesIn(lines, c.id).map((l) => {
        const { budget: assigned, spent, carry } = amounts.get(l.id)!;
        return {
          category: c.name, line: l.name, assigned, spent,
          available: availableOf(assigned, spent, carry),
        };
      }));
    const name = `acctmind-budget-${budgetMonth}.csv`;
    void saveTextFile(name, budgetCsv(rows)).then(say).catch(() => say('Could not export'));
  }, [phase, budgetMonth, say]);

  /**
   * UNDO, built here and handed to both tabs.
   *
   * One control rather than one per screen, for the reason the cog is one:
   * it is about the LEDGER, not about the screen you happen to be on, and
   * two copies of it is two places for "is there anything to undo" to
   * disagree. Left of the pencil, which is where the owner asked for it.
   *
   * Drawn always and DISABLED when there is nothing to take back — the
   * app's standing answer (see the pick bar's Delete): a live control that
   * does nothing is the one that gets pressed twice.
   */
  const undoBtn = readOnly ? null : (
    <CircleBtn
      onPress={() => {
        if (undo === null) return;
        // `undoTo`, not the snapshot itself. Core's note says why: a record
        // put back with its old clock loses the next merge to the very edit
        // being undone, so an undone delete deletes itself again.
        change((store) => undoTo(store, undo, Date.now()), false);
      }}
      off={undo === null || phase.k !== 'ready'}
      label="Undo last action"
      testID="undo-button"
    >
      <UndoIcon color={undo === null ? T.faint : T.text} />
    </CircleBtn>
  );

  /**
   * Snooze (or wake) a line for the month on screen. The phone's snooze box
   * and the wide Budget's Snooze column both write through here; the wide
   * line pane has no snooze control of its own.
   */
  const snoozeLine = (lineId: string, next: boolean) => {
    change((store) => ({ ...store, settings: putSnooze(store, monthSet(budgetMonth), lineId, next, Date.now()) }));
  };

  const ledger = phase.k === 'ready' ? phase.store : null;
  /*
   * The live (not deleted) slices, filtered once per change to that slice
   * rather than once per render of this screen. A fresh array each render
   * made every screen below it see "new" data on every tap, so a tap on one
   * row re-did the work for all of them.
   */
  const txnsLive = useMemo(() => ledger === null ? [] : live(ledger.txns), [ledger?.txns]);
  const accountsLive = useMemo(() => ledger === null ? [] : live(ledger.accounts), [ledger?.accounts]);
  const linesLive = useMemo(() => ledger === null ? [] : live(ledger.lines), [ledger?.lines]);
  const categoriesLive = useMemo(() => ledger === null ? [] : budgetCategories(ledger), [ledger?.categories, ledger?.lines]);
  const choices = useMemo(() => ledger === null ? [] : categoryChoices(ledger), [ledger?.categories, ledger?.lines, ledger?.txns]);
  const rules = useMemo(() => ledger === null ? [] : categoryRules(ledger), [ledger?.categories, ledger?.lines, ledger?.settings]);
  const offeredBudgetStart = useMemo(
    () => suggestedStart(activeAccountTransactions(txnsLive, accountsLive)),
    [txnsLive, accountsLive],
  );

  const balanceBudgetSpending = () => {
    if (phase.k !== 'ready' || readOnly) return;
    const lines = categoriesLive.flatMap((category) => linesIn(linesLive, category.id));
    const { amounts } = monthlyBudgetAmounts(phase.store, budgetMonth, lines, txnsLive, budgetStart(phase.store));
    assignBudget(lines.map((line) => {
      const { budget, spent, carry } = amounts.get(line.id)!;
      return { line, budgeted: budget, spent, carry };
    }), 'zero');
  };

  const appMenu = (
    <AppMenu
      readOnly={readOnly}
      openSignal={menuAsk}
      wide={wide}
      onImport={readOnly ? undefined : openImport}
      onExport={onExportBudget}
      whole={prefs.amountMode === 'whole'}
      onWhole={(next) => setPref('amountMode', next ? 'whole' : 'cents')}
      /* A LEDGER setting, not a pref: it commits into the store and syncs,
         because two devices disagreeing about where the budget starts would
         draw two different budgets. */
      start={phase.k === 'ready' ? budgetStart(phase.store) : null}
      onStart={(next) => {
        change((store) => ({ ...store, settings: putBudgetStart(store, next, Date.now()) }));
      }}
      offer={offeredBudgetStart ?? `${budgetMonth}-01`}
    />
  );

  const onAcceptCategory = useCallback((txn: Txn) => {
    change((store) => acceptCategory(store, txn, Date.now()));
  }, [change]);

  const onInlineTxn = (txn: Txn, patch: TxnPatch) => {
    if (patch.name?.trim() === '') return;
    change((store) => editTxn(store, txn.id, (now) => patchTxn(now, patch, Date.now())));
  };

  const onRowAction = useCallback((action: RowAction, txn: Txn) => {
    if (phase.k !== 'ready') return;
    switch (action) {
      case 'edit':
      case 'split':
        setStartInSplit(action === 'split');
        setEditing(txn);
        setAdding(true);
        return;
      case 'accept-category':
        onAcceptCategory(txn);
        return;
      case 'duplicate':
        change((store) => addTxn(store, duplicateTxn(txn, newId(), Date.now())));
        return;
      case 'copy':
        // The clipboard is the one action that changes nothing, so it neither
        // saves nor syncs. A failure is swallowed deliberately: there is
        // nothing at stake and nothing to recover.
        void Clipboard.setStringAsync(txnText(txn)).catch(() => {});
        return;
      case 'delete':
        change((store) => editTxn(store, txn.id, (now) => tombstone(now, Date.now())));
        return;
    }
  }, [phase, change, onAcceptCategory]);

  const badge = readOnly ? (
    <ReadOnlyBadge
      info={{ ...info, unreadable: copyMeta.unreadable, cachedAt: copyMeta.cachedAt }}
      onReload={() => { void reconcileShared(); }}
      onSignIn={() => { if (!shared.startSignIn()) setMenuAsk((n) => n + 1); }}
    />
  ) : null;

  return (
    // The sizes of a phone's text go with the phone layout: the same width decision the frame makes.
    <PhoneText.Provider value={!wide}>
    <SafeAreaProvider>
      <ReadOnlyProvider readOnly={readOnly} badge={badge}>
      <StatusBar style="light" />
      <SafeAreaView style={styles.fill} edges={['top', 'bottom', 'left', 'right']}>
        {phase.k === 'loading' && (
          <View style={styles.centre} testID="loading">
            <ActivityIndicator color={T.dim} />
          </View>
        )}

        {phase.k === 'blocked' && <Blocked error={phase.error} />}

        {phase.k === 'ready' && (
          <>
            {phase.unread !== null && <Banner testID="dropped-banner" tone="warn" text={phase.unread} />}
            {saveError !== null && (
              <Banner testID="save-error" tone="bad" text={`Not saved — ${saveError}`} />
            )}
            {sharedProblem !== null && (
              <SharedBanner
                key={JSON.stringify(sharedProblem)}
                problem={sharedProblem}
                onRetry={() => { void file.sync(); }}
                onReplace={() => { void file.replace(); }}
              />
            )}
            {peerSaid !== null && <Banner testID="peer-banner" tone="warn" text={peerSaid} />}
            {/* Export's receipt — the file was handed over or copied, and on
                both paths the only evidence is that something left the app. */}
            {note !== null && <Banner testID="note" tone="warn" text={note} />}
            {!wide && tab === 'budget' && (
              <BudgetScreen
                key={calendarMonth}
                accounts={accountsLive}
                txns={txnsLive}
                categories={categoriesLive}
                lines={linesLive}
                budgets={phase.store.budgets}
                settings={phase.store.settings}
                start={budgetStart(phase.store)}
                budgetMonth={budgetMonth}
                onBudgetMonth={selectBudgetMonth}
                menu={appMenu}
                undo={undoBtn}
                collapsed={prefs.collapsed}
                onCollapsed={(ids) => setPref('collapsed', [...ids])}
                onManage={() => setManaging('categories')}
                /*
                 * The + adds a LINE, not a transaction — the owner, 2026-08-21 —
                 * and since 2026-09-15 it adds one OUTRIGHT rather than
                 * opening an editor to ask what it should be called. The row
                 * appears named `New line` with nothing budgeted, and edit
                 * mode renames it in place. One tap to have the thing, one
                 * tap to name it, and no modal between them.
                 */
                onAddLine={(category) => {
                  const now = Date.now();
                  change((store) => putLine(store, {
                    id: `line-${newId()}`,
                    name: 'New line',
                    category,
                    budget: 0,
                    needs: 0,
                    snoozed: false,
                    order: live(store.lines).filter((l) => l.category === category).reduce((n, l) => Math.max(n, l.order), 0) + REORDER_GAP,
                    created: now,
                    updated: now,
                  }));
                }}
                onEditAmount={({ line, spent, budgeted, carry, set }, field, at) =>
                  // `budgeted`, not `line.budget`: the pad opens showing what
                  // the ACTIVE SET holds, which is what is on screen.
                  setPad({ line, spent, carry, field, budget: budgeted, needs: line.needs, at, set, changed: false })}
                onRenameLine={(line, name) => {
                  change((store) => editLine(store, line.id, (now) => touch({ ...now, name }, Date.now())));
                }}
                onRenameCategory={(category, name) => {
                  change((store) => {
                    const now = store.categories.find((c) => c.id === category.id && !c.deleted);
                    return now === undefined ? store : putCategory(store, touch({ ...now, name }, Date.now()));
                  });
                }}
                onSnoozeLine={(line, next) => snoozeLine(line.id, next)}
                onDeleteLine={(line) => {
                  change((store) => editLine(store, line.id, (now) => tombstone(now, Date.now())));
                }}
                /*
                 * Three records deep, in core — the category, its lines, and
                 * the transactions filed against those lines, which go back
                 * to no category rather than pointing at something deleted.
                 */
                onDeleteCategory={(category) => {
                  change((store) => removeCategoryDeep(store, category.id, Date.now()));
                }}
                /* A line dropped into a category — its own or another one
                   (the owner, 2026-09-21). Core decides both halves: which slot
                   the order lands in, and that the line keeps every amount
                   it carries. One record changes, or none. */
                onMoveLine={(line, category, beforeId) => {
                  change((store) => editLine(store, line.id, (now) => moveLineTo(live(store.lines), now, category, beforeId, Date.now())));
                }}
                onAssignMany={assignBudget}
                onBalanceSpending={balanceBudgetSpending}
              />
            )}

            {/* Tombstones travel; they are not shown. */}
            {!wide && tab === 'transactions' && (
            <TransactionsScreen
              txns={txnsLive}
              onAdd={(account) => {
                setEditing(null);
                setAddingTo(account);
                setAddingIn(null);
                setAdding(true);
              }}
              onAction={onRowAction}
              /* A row dropped into an account — its own or another one
                 (the owner, 2026-09-21). Core returns only the row that changed,
                 or null when nothing needs to move, so a drag that ends
                 where it started costs no merge clock and no sync. */
              onMove={(txn, account, beforeId) => {
                change((store) => editTxn(store, txn.id, (now) => moveTxnTo(live(store.txns), now, account, beforeId, Date.now())));
              }}
              /* One field, changed in place — name, amount, or the line the
                 row's category dropdown picked. `touch` so it travels; the
                 rest of the record is untouched, which is what makes this
                 cheap enough to do on a tap. */
              onInline={onInlineTxn}
              /* The pick bar's Delete. One press, one clock, one commit —
                 core's `tombstoneMany` does the whole batch in a single pass
                 so no reader can see a half-finished delete. */
              onDeleteMany={(ids) => {
                change((store) => tombstoneMany(store, ids, Date.now()));
              }}
              onDate={(txn) => setDating(txn)}
              /* The cleared box: core says what the row becomes, `touch` included,
                 so the tick travels to the other devices like any edit. */
              onCleared={(txn, cleared) => {
                change((store) => editTxn(store, txn.id, (now) => setCleared(now, cleared, Date.now())));
              }}
              onDevices={peer.supported() ? () => setShowDevices(true) : undefined}
              peers={peers}
              menu={appMenu}
              undo={undoBtn}
              accounts={accountsLive}
              sort={prefs.sort}
              onSort={(m) => setPref('sort', m)}
              // The cog's Whole dollars, for a row's amount edited in place —
              // the same pref the add form below is handed.
              amountMode={prefs.amountMode}
              collapsed={prefs.collapsed}
              onCollapsed={(ids) => setPref('collapsed', [...ids])}
              onManage={() => setManaging('accounts')}
              lines={linesLive}
              categoryOptions={choices}
              categories={categoriesLive}
              /*
               * Reconcile: say what the account actually holds, and the
               * difference becomes one transaction dated TODAY — the owner,
               * 2026-09-15. The arithmetic and the name are core's; the only
               * thing decided here is that a zero difference writes nothing,
               * which is `reconcileAdjustment` returning 0 and this doing
               * nothing with it.
               */
              onReconcile={(account, stated, what) => {
                change((store) => {
                  const mine = live(store.txns).filter((t) => t.account === account);
                  // Against the figure that was STATED: the whole balance, or
                  // only what has cleared (the owner, 2026-09-18) — the statement in
                  // your hand is a statement about the second.
                  const held = what === 'cleared' ? clearedTotal(mine) : total(mine);
                  const diff = reconcileAdjustment(held, stated);
                  if (diff === 0) return store;
                  const now = Date.now();
                  return addTxn(store, {
                    id: `txn-${newId()}`,
                    name: RECONCILE_NAME,
                    description: '',
                    amount: diff,
                    date: today(),
                    account,
                    category: null,
                    order: 0,
                    created: now,
                    updated: now,
                    // A difference the bank has already settled is on the
                    // statement by definition, so the row that closes it is
                    // cleared — otherwise the cleared figure would still
                    // disagree with the statement it was just told to match.
                    ...(what === 'cleared' ? { cleared: true as const } : {}),
                  });
                });
              }}
            />
            )}

            {/* Reports only READ: handed the store, never `commit`. */}
            {!wide && tab === 'reports' && <ReportsScreen store={phase.store} menu={appMenu} />}

            {wide && (
              <SnoozeLineContext.Provider value={readOnly ? null : snoozeLine}>
              <WideApp
                store={phase.store}
                change={change}
                tab={tab}
                onTab={setTab}
                budgetMonth={budgetMonth}
                onBudgetMonth={selectBudgetMonth}
                onBalanceSpending={balanceBudgetSpending}
                onAssignLines={(rows, mode) => assignBudget(
                  rows.map(({ line, allocated, spent, carry }) => ({ line, budgeted: allocated, spent, carry })),
                  mode,
                )}
                mode={prefs.amountMode}
                transactionColumnWidths={prefs.transactionColumnWidths}
                onTransactionColumnWidths={(widths) => setPref('transactionColumnWidths', widths)}
                budgetColumnWidths={prefs.budgetColumnWidths}
                onBudgetColumnWidths={(widths) => setPref('budgetColumnWidths', widths)}
                rules={rules}
                choices={choices}
                readOnly={readOnly}
                onAcceptCategory={onAcceptCategory}
                onChangeCategory={(txn, category) => onInlineTxn(txn, { category })}
                onMakeRule={(txn) => {
                  const destination = autoCategory(txn, []);
                  setRuleDraft({
                    match: suggestCategoryMatch(txn.name),
                    category: choices.find((choice) => choice.id === destination)?.id ?? null,
                  });
                }}
                info={{ ...info, unreadable: copyMeta.unreadable, cachedAt: copyMeta.cachedAt }}
                menu={appMenu}
                undo={undoBtn}
                actions={{
                  onImport: openImport,
                  onExport: onExportBudget,
                  onManage: setManaging,
                }}
              />
              </SnoozeLineContext.Provider>
            )}

            {/*
              The CSV import. The owner, 2026-09-15.
              
              `applyImport` takes the PLAN rather than the rows, so what gets
              written is the same object the screen showed a count for — there
              is no second chance for the two to disagree about how many rows
              are about to move.
            */}
            {!readOnly && <Import
              visible={importing}
              store={phase.store}
              accounts={accountsLive}
              onOpen={openImport}
              onClose={() => setImporting(false)}
              onImport={(account: string, rows: readonly CsvRow[], mode: ImportMode) => {
                if (phase.k !== 'ready' || readOnly) return false;
                const store = storeRef.current ?? phase.store;
                if (store !== phase.store || !store.accounts.some((row) => row.id === account && !row.deleted)) return false;
                const now = Date.now();
                commit({ ...phase, store }, applyImport(
                  store,
                  account,
                  planImport(store, account, rows, mode),
                  now,
                  () => `txn-${newId()}`,
                ));
                return true;
              }}
            />}
            <Manage
              visible={managing !== null && !readOnly}
              wide={wide}
              label={managing === 'categories' ? 'Categories' : 'Accounts'}
              rows={managing === 'categories'
                ? categoriesLive.map((c) => ({
                    id: c.id, name: c.name, color: c.color,
                    lineCount: linesLive.filter((line) => line.category === c.id).length,
                  }))
                : accountsLive.map((a) => ({
                    id: a.id, name: a.name, color: a.color,
                  }))}
              onRules={managing === 'categories' && !readOnly ? () => setRuleDraft({ match: '', category: null }) : undefined}
              onClose={() => setManaging(null)}
              onAdd={(draft) => {
                const now = Date.now();
                if (managing === 'categories') {
                  const cats = categoriesLive;
                  change((store) => putCategory(store, {
                    id: `cat-${newId()}`,
                    name: draft?.name ?? '',
                    // Cycle the palette rather than always opening blue, so a
                    // list of new ones is telling apart at a glance.
                    color: draft?.color ?? nextColor(cats.map((c) => c.color)),
                    order: cats.length,
                    created: now,
                    updated: now,
                  }));
                } else {
                  const accts = accountsLive;
                  change((store) => putAccount(store, {
                    id: `acct-${newId()}`,
                    name: draft?.name ?? '',
                    color: draft?.color ?? nextColor(accts.map((a) => a.color)),
                    order: accts.length,
                    created: now,
                    updated: now,
                  }));
                }
              }}
              onChange={(row) => change((store) => {
                const now = Date.now();
                const to = { name: row.name, color: row.color };
                if (managing === 'categories') {
                  const c = store.categories.find((x) => x.id === row.id && !x.deleted);
                  return c === undefined ? store : putCategory(store, touch({ ...c, ...to }, now));
                }
                const a = store.accounts.find((x) => x.id === row.id && !x.deleted);
                return a === undefined ? store : putAccount(store, touch({ ...a, ...to }, now));
              })}
              onDelete={(row) => change((store) => {
                const now = Date.now();
                if (managing === 'categories') {
                  return store.categories.some((x) => x.id === row.id && !x.deleted) ? removeCategoryDeep(store, row.id, now) : store;
                }
                // The LAST account cannot go: every transaction has to live
                // somewhere, and removing the only home would strand them.
                const a = live(store.accounts).find((x) => x.id === row.id);
                return a === undefined || live(store.accounts).length <= 1 ? store : putAccount(store, tombstone(a, now));
              })}
            />
            {!readOnly && ruleDraft !== null && (
              <AutoCategorize
                desktop={wide}
                initialDraft={ruleDraft}
                categories={categoriesLive}
                lines={choices}
                rules={rules}
                onSave={(match, category) => change((store) => saveCategoryRule(store, match, category, Date.now()))}
                onRemove={(match) => change((store) => removeCategoryRule(store, match, Date.now()))}
                onClose={() => setRuleDraft(null)}
              />
            )}
            {/*
              The pad, over the Budget page. `available` edits do not store a
              third number — they say what `budget` has to be, given what has
              moved. See core/budget.ts.
            */}
            {/* The day grid, for a date tapped in the list. */}
            <DayPicker
              visible={dating !== null}
              value={dating?.date ?? today()}
              onPick={(day) => {
                if (dating !== null && day !== dating.date) {
                  change((store) => editTxn(store, dating.id, (now) => touch({ ...now, date: day }, Date.now())));
                }
                setDating(null);
              }}
              onCancel={() => setDating(null)}
            />
            <AmountPad
              visible={pad !== null}
              anchor={pad?.at ?? null}
              value={pad === null
                ? 0
                : pad.field === 'needs' ? pad.needs
                : pad.field === 'available' ? availableOf(pad.budget, pad.spent, pad.carry)
                : pad.budget}
              onValue={(next) => setPad((p) => (p === null ? p : (
                p.field === 'needs'
                  ? { ...p, needs: next, changed: true }
                  : {
                      ...p,
                      budget: p.field === 'available' ? budgetFor(next, p.spent, p.carry) : next,
                      changed: true,
                    }
              )))}
              onDone={() => {
                if (phase.k !== 'ready' || pad === null) return;
                const store = storeRef.current ?? phase.store;
                const line = live(store.lines).find((entry) => entry.id === pad.line.id);
                if (!pad.changed || !line || !live(store.categories).some((c) => c.id === line.category)) {
                  setPad(null);
                  return;
                }
                const now = Date.now();
                if (pad.field === 'needs') {
                  if (pad.needs !== line.needs) commit({ ...phase, store }, putLine(store, touch({ ...line, needs: pad.needs }, now)));
                  setPad(null);
                  return;
                }
                let assigned = pad.budget;
                const month = setMonth(pad.set);
                if (pad.field === 'available' && month !== null) {
                  // A sync can change the spending or carry while the pad is open.
                  const { amounts } = monthlyBudgetAmounts(store, month, [line], store.txns, budgetStart(store));
                  const current = amounts.get(line.id)!;
                  assigned = budgetFor(availableOf(pad.budget, pad.spent, pad.carry), current.spent, current.carry);
                }
                const amount = applyOp(0, '=', assigned);
                if (amount === null) {
                  setPad(null);
                  say('Assignment is out of range');
                  return;
                }
                if (amount !== budgetIn(store, pad.set, line)) {
                  commit({ ...phase, store }, { ...store, budgets: putBudget(store, pad.set, line.id, amount, now) });
                }
                setPad(null);
              }}
            />
            {/* LAST in the tree, so it is last on the screen. Restyling it
                to look like a bottom bar while it stayed first in the JSX is
                exactly what shipped: it looked wrong and read as the change
                never arriving. */}
            {!wide && <Tabs
              tab={tab}
              onTab={setTab}
              onAdd={() => {
                if (phase.k !== 'ready') return;
                // The + is in the bar on both tabs, so it has to answer for
                // Budget too: a transaction is a transaction, and landing on
                // a filled form behind the wrong screen would be a puzzle.
                setTab('transactions');
                setEditing(null);
                setAddingTo(live(phase.store.accounts)[0]?.id ?? '');
                setAddingIn(null);
                setAdding(true);
              }}
              readOnly={readOnly}
            />}

            <Devices
              visible={showDevices}
              peers={peers}
              problem={peerSaid}
              onClose={() => setShowDevices(false)}
            />
            {!wide && <AddTransaction
              visible={adding}
              editing={editing ?? undefined}
              startInSplit={editing !== null && startInSplit}
              mode={prefs.amountMode}
              account={addingTo}
              category={addingIn}
              categories={live(phase.store.categories)}
              lines={choices}
              rules={rules}
              onSave={onSave}
              onCancel={() => { setAdding(false); setEditing(null); }}
            />}
          </>
        )}
      </SafeAreaView>
      </ReadOnlyProvider>
    </SafeAreaProvider>
    </PhoneText.Provider>
  );
}

/**
 * The damaged-store screen.
 *
 * It offers exactly one action, and that action is destructive, so it says
 * so in the words rather than in a colour. Anything gentler — a "retry", a
 * silent fallback — either does nothing or does this without asking.
 */
function Blocked({ error }: { error: string }) {
  const [sure, setSure] = useState(false);
  return (
    <View style={[styles.centre, styles.pad]} testID="blocked">
      <Text style={styles.blockedTitle}>This device&apos;s saved data could not be read</Text>
      <Text style={styles.blockedBody}>{error}</Text>
      <Text style={styles.blockedBody}>
        Nothing has been written over. If you have this ledger on another
        device, use that one — starting fresh here will discard whatever is
        stored on this device.
      </Text>
      {!sure ? (
        <Pressable style={styles.blockedBtn} onPress={() => setSure(true)} testID="start-fresh">
          <Text style={styles.blockedBtnText}>Start fresh…</Text>
        </Pressable>
      ) : (
        <Pressable
          style={[styles.blockedBtn, styles.blockedBtnBad]}
          onPress={() => { void save(emptyStore()); }}
          testID="start-fresh-confirm"
        >
          <Text style={styles.blockedBtnText}>Discard it and start fresh</Text>
        </Pressable>
      )}
    </View>
  );
}

function Banner({ text, tone, testID }: { text: string; tone: 'warn' | 'bad'; testID: string }) {
  return (
    <View style={[styles.banner, tone === 'bad' && styles.bannerBad]} testID={testID}>
      <Text style={styles.bannerText}>{text}</Text>
    </View>
  );
}

/**
 * The shared iCloud file cannot be used as it is: why, and the one thing to do
 * about it. Replacing loses what is in it, so the first press says what and
 * only the second does it.
 */
function SharedBanner({ problem, onRetry, onReplace }: {
  problem: SharedProblem; onRetry: () => void; onReplace: () => void;
}) {
  const [sure, setSure] = useState(false);
  const { text, action, confirm } = sharedNotice(problem);
  return (
    <View style={[styles.banner, styles.bannerRow]} testID="shared-banner">
      <Text style={[styles.bannerText, styles.bannerFill]}>{sure ? confirm : text}</Text>
      {action === 'retry' && (
        <Pressable style={styles.bannerBtn} accessibilityRole="button" onPress={onRetry} testID="shared-retry">
          <Text style={styles.bannerBtnText}>Try again</Text>
        </Pressable>
      )}
      {action === 'replace' && (
        <Pressable
          style={styles.bannerBtn}
          accessibilityRole="button"
          onPress={() => { setSure(!sure); if (sure) onReplace(); }}
          testID="shared-replace"
        >
          <Text style={[styles.bannerBtnText, sure && styles.bannerBtnSure]}>{sure ? 'Press again to replace' : 'Replace it…'}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: T.bg },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: SPACE.md },
  pad: { padding: SPACE.xl },
  blockedTitle: { color: T.text, fontSize: 20, fontWeight: '500', textAlign: 'center' },
  blockedBody: { color: T.dim, fontSize: 15, textAlign: 'center', lineHeight: 21 },
  blockedBtn: {
    minHeight: TAP, justifyContent: 'center', paddingHorizontal: SPACE.xl,
    borderRadius: 10, backgroundColor: T.card, marginTop: SPACE.sm,
  },
  blockedBtnBad: { backgroundColor: T.danger },
  blockedBtnText: { color: T.text, fontSize: 16, fontWeight: '600' },
  banner: { backgroundColor: T.card, paddingHorizontal: SPACE.lg, paddingVertical: SPACE.sm },
  bannerBad: { backgroundColor: T.danger },
  bannerText: { color: T.text, fontSize: 13 },
  bannerRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.lg },
  bannerFill: { flex: 1 },
  bannerBtn: { minHeight: TAP, justifyContent: 'center' },
  bannerBtnText: { color: T.accent, fontSize: 14, fontWeight: '600' },
  bannerBtnSure: { color: T.danger },
});
