/**
 * The shared file in iCloud Drive — the WEB half, which is really the Tauri
 * Mac shell.
 *
 * Inside the desktop shell `window.__TAURI__` is present and the three
 * commands in `desktop/src-tauri/src/main.rs` do the reading and writing.
 *
 * IN A PLAIN BROWSER there is no such file, so every function hands over to
 * `cloudkitweb.ts`, which READS the copy the phone mirrors into CloudKit
 * after an Apple ID sign-in (the owner, 2026-11-09) and never writes.
 *
 * WHY THIS EXISTS AT ALL. The Tauri app is this same web bundle in a
 * window; it has none of the app's Expo modules, so it can never see
 * NSUbiquitousKeyValueStore or the Bonjour link. An ordinary path in iCloud
 * Drive is the one thing it and the phone can both reach, which is why the owner
 * chose a document over CloudKit (2026-09-21).
 *
 * THE SHELL MAY BE OLDER THAN THIS BUNDLE. One from before 2026-12-28 answers
 * null both for no file and for one it could not read; its `icloud_status`
 * tells them apart (`read`, below).
 *
 * NO POLLING AND NO EVENTS. macOS gives the shell no notification when
 * iCloud replaces the file underneath it, and a timer in here would be a
 * second answer to "when do we sync" living on one surface only. The
 * desktop reads on launch and after its own writes, which is what a
 * single-window app that is open while you use it actually needs; the phone,
 * which is the device that goes away and comes back, has the metadata query.
 */
import { ledgerAccess, isLocalHost, shellHasICloud, type LedgerAccess, type SharedRead, type SharedWrite, type SyncInfo } from '@acctmind/core';
import * as ck from './cloudkitweb';
import { fileTimes, markRead, markSaved, onSyncChange } from './syncinfo';
// This page's version (held equal to the release by tools/check-version.mjs),
// so the banner can say when the iPhone that wrote the copy is older.
import app from '../package.json';

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/**
 * Tauri's own bridge, or null in a browser.
 *
 * `withGlobalTauri` in tauri.conf.json is what puts it there. Importing
 * `@tauri-apps/api` instead would make every surface carry a dependency
 * that only one of them can use.
 */
/*
 * AND THE CSP IS NOT IN THE WAY, which is worth writing down because it
 * looks as though it should be. `desktop/check-assets.sh` asserts
 * `connect-src 'self'` and nothing else — "the desktop talks to nothing but
 * itself" — and Tauri v2 reaches Rust on macOS through a native
 * `postMessage` handler injected into WKWebView, not a request, so no
 * directive applies. It was widened to `ipc: http://ipc.localhost` for
 * half an hour on 2026-09-22 and put back: that is the WINDOWS transport,
 * and on Windows a blocked call throws, `catch` answers false, and false
 * is the right answer there anyway — `store_path()` returns None off macOS.
 */
function bridge(): Invoke | null {
  const w = globalThis as unknown as { __TAURI__?: { core?: { invoke?: Invoke } } };
  return w.__TAURI__?.core?.invoke ?? null;
}

/** Whether the menu should offer Apple ID sign-in or sign-out; null where there is no CloudKit JS. */
export function appleIdState(): 'signed-in' | 'signed-out' | null {
  if (bridge() !== null) return null;
  return ck.state().signedIn ? 'signed-in' : 'signed-out';
}
/** Forward a press to Apple's own control (cloudkitweb.ts); false when it is not drawn yet. */
export function startSignIn(): boolean { return bridge() === null && ck.clickSignIn(); }
export function startSignOut(): boolean { return bridge() === null && ck.clickSignOut(); }

/** Who may edit is known once CloudKit has answered; the Tauri shell needs no wait. */
export async function settled(): Promise<void> {
  if (bridge() === null) await ck.settle();
}

export async function available(): Promise<boolean> {
  const invoke = bridge();
  if (invoke === null) return ck.available();
  try {
    return await invoke<boolean>('icloud_available');
  } catch {
    return false;
  }
}

/** The CloudKit copy, for a plain browser; null when there is none to show. Never throws. */
export async function pull(): Promise<string | null> {
  return bridge() === null ? ck.pull() : null;
}

/** The shared file, telling no file apart from one that could not be read. Never throws. */
export async function read(): Promise<SharedRead> {
  const invoke = bridge();
  if (invoke === null) return { kind: 'failed' };
  try {
    const text = await invoke<string | null>('icloud_read');
    if (typeof text !== 'string' && !/file absent$/.test(await invoke<string>('icloud_status'))) return { kind: 'failed' };
    markRead();
    return typeof text === 'string' ? { kind: 'text', text } : { kind: 'none' };
  } catch {
    return { kind: 'failed' };
  }
}

/**
 * Write the ledger out, over `base` and nothing else (null: no file). Never
 * throws. `replace` says a person confirmed writing over a file that is not
 * readable text. A shell from before `base` writes without comparing; what it
 * writes over is still in the other device's own ledger, and is merged again
 * when that device next syncs.
 */
export async function push(value: string, base: string | null, replace: boolean): Promise<SharedWrite> {
  const invoke = bridge();
  if (invoke === null) return await ck.push(value) ? 'ok' : 'failed';
  try {
    const wrote = await invoke<boolean | 'moved'>('icloud_write', { value, base, replace });
    if (wrote === 'moved') return 'moved';
    if (wrote) markSaved();
    return wrote ? 'ok' : 'failed';
  } catch {
    return 'failed';
  }
}

/** iCloud's second copies can only be asked for through Apple's own API: the iPhone takes them in (icloud-file). */
export async function settle(): Promise<void> {}

/**
 * What the container looks like from in here, in one line, for the Devices
 * screen to show.
 *
 * It exists because `available()` answers false for two very different
 * reasons — the folder is not there, and macOS will not let us look —
 * and on 2026-09-22 an hour went into not knowing which. See the Rust
 * command; `symlink_metadata` is what tells them apart.
 */
export async function status(): Promise<string> {
  const invoke = bridge();
  if (invoke === null) return ck.status();
  try {
    return await invoke<string>('icloud_status');
  } catch (e) {
    return `the bridge refused: ${String(e)}`;
  }
}

/**
 * Nothing tells the shell when the file changes (see the header). A browser
 * re-reads the CloudKit copy on sign-in, when the tab or window comes back,
 * and every minute while visible (`cloudkitweb.onRemoteChange` says why).
 */
export function onRemoteChange(handler: () => void): () => void {
  if (bridge() === null) return ck.onRemoteChange(handler);
  return () => {};
}

/**
 * THE one answer to "may this ledger be edited here" (core's `ledgerAccess`).
 * The Tauri shell is editable; a plain browser reading the CloudKit copy is
 * not, because `ck.push` never writes and an edit would be lost silently.
 */
export function access(): LedgerAccess {
  const s = ck.state();
  return ledgerAccess({
    native: false, tauri: bridge() !== null, signedIn: s.signedIn,
    localHost: typeof location !== 'undefined' && isLocalHost(location.hostname),
  });
}

export function onAccessChange(handler: () => void): () => void {
  const a = ck.onState(handler);
  const b = onSyncChange(handler);
  return () => { a(); b(); };
}

/** What the sidebar's sync line and read-only badge details say. */
export function syncInfo(): SyncInfo {
  const { source } = access();
  if (source === 'copy') {
    const s = ck.state();
    return {
      source, readAt: s.readAt, savedAt: null, writtenAt: s.writtenAt, signedIn: s.signedIn,
      engine: s.engine, unreachable: s.engine === 'off' || s.failed,
      noCopy: s.noCopy, phoneApp: s.phoneApp, pageApp: app.version, olderFormat: s.older,
    };
  }
  const t = fileTimes();
  // MindSuite on Windows and Linux: a bridge with no iCloud Drive behind it.
  const icloud = source === 'file' && typeof navigator !== 'undefined' && !shellHasICloud(navigator.platform) ? { icloud: false } : {};
  return { source, readAt: t.readAt, savedAt: t.savedAt, writtenAt: null, signedIn: false, ...icloud };
}

/** The page has read what `pull` returned as a ledger (CloudKit stamps its times only now). */
export function confirmRead(): void {
  if (bridge() === null) ck.commitRead();
}
