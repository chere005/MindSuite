/**
 * The watch feed: a small JSON list pushed through WatchConnectivity whenever
 * the store changes. The native module exists only on iOS once the watch target
 * is wired (see apps/watch/README.md); everywhere else this is a no-op, so the
 * shared code never branches on it.
 */
import { Platform } from 'react-native';
import { owedTag, planWatchPush, todayStr, watchFeed, watchPushKey, type AnyRec, type PushEnv, type WatchPushKey } from '@calmind/core';
import { feedStale, NO_FEED_STATE, stampFeed, type FeedState } from './feedpush';
import { cookieUserOf } from './api';

type Bridge = {
  push: (json: string, complication: boolean) => void;
  holdAwake?: (name: string, seconds: number) => number;
  release?: (hold: number) => void;
  drainWidgetTicks?: () => string[];
  drainWatchTicks?: () => string[];
  widgetCalendars?: () => string[];
  pushToken?: () => { token: string; env: string } | null;
  shareWidgetSession?: (serverUrl: string, token: string, user: string) => boolean;
  clearWidgetSession?: () => void;
  setWidgetOwed?: (json: string) => void;
  addListener?: (event: string, cb: (payload: { id?: string; hold?: number; why?: string; token?: string }) => void) => { remove(): void };
};
let bridge: Bridge | null = null;
if (Platform.OS === 'ios') {
  try {
    // requireOptionalNativeModule keeps Expo Go and Android builds clean.
    const { requireOptionalNativeModule } = require('expo-modules-core');
    bridge = requireOptionalNativeModule?.('WatchBridge') ?? null;
  } catch {
    bridge = null;
  }
}

/**
 * A nudge that the watch sent check-offs. The ticks themselves are queued
 * durably on the native side (drainWatchTicks) — the event only says "look",
 * so a tick that lands before the store has loaded is not lost.
 */
export function onWatchTick(cb: (id: string) => void): () => void {
  const sub = bridge?.addListener?.('onTick', ({ id }) => cb(id ?? ''));
  return () => sub?.remove();
}

/**
 * The phone app woken while suspended to make the watch and widgets server-fresh: the watch app opened and asked for
 * its list, or a background refresh ran (WatchBridgeModule.swift wantFresh). `hold` keeps the app running; release it
 * when the sync and its push are done. A no-op off iOS.
 */
export function onWantFresh(cb: (hold: number, why: string) => void): () => void {
  const sub = bridge?.addListener?.('onWantFresh', ({ hold, why }) => cb(hold ?? 0, why ?? ''));
  return () => sub?.remove();
}

/**
 * This install's APNs device token and the environment its provisioning profile names (WatchBridgeModule.swift
 * PushToken), once iOS has handed it over; null before then, off iOS, or with an older native module. The server
 * wakes this app with a background push when another device changes the store (server/lib/push.php).
 */
export function pushToken(): { token: string; env: PushEnv } | null {
  try {
    const t = bridge?.pushToken?.() ?? null;
    if (!t || typeof t.token !== 'string' || !/^[0-9a-f]{64,200}$/.test(t.token)) return null;
    return { token: t.token, env: t.env === 'sandbox' ? 'sandbox' : 'production' };
  } catch {
    return null;
  }
}

/** iOS handed this app a (new) APNs token. */
export function onPushToken(cb: () => void): () => void {
  const sub = bridge?.addListener?.('onPushToken', () => cb());
  return () => sub?.remove();
}

/** Keep the app running for up to `seconds` after it leaves the screen; returns the hold to release (null: no bridge). */
export function holdAwake(name: string, seconds: number): number | null {
  try {
    return bridge?.holdAwake?.(name, seconds) ?? null;
  } catch {
    return null; // an older native module: the app simply suspends as it always did
  }
}

export function releaseHold(hold: number | null): void {
  if (hold === null || hold === 0) return;
  try { bridge?.release?.(hold); } catch { /* it ends on its own when its time is up */ }
}

/** The watch's queued check-offs, read and cleared in one step. */
export function drainWatchTicks(): string[] {
  try {
    return bridge?.drainWatchTicks?.() ?? [];
  } catch {
    // An older native module has no such function; its ticks never queue.
    return [];
  }
}

/**
 * The home-screen widget's queued check-offs, read and cleared in one step.
 *
 * The widget cannot reach the store, so it leaves ids in the shared App
 * Group and the app drains them when it comes forward. Empty everywhere the
 * bridge does not exist, which is every platform but iOS.
 */
export function drainWidgetTicks(): string[] {
  try {
    return bridge?.drainWidgetTicks?.() ?? [];
  } catch {
    // A widget that cannot hand its ticks over must not stop the app opening.
    return [];
  }
}

/**
 * Hand the home-screen widget the signed-in session, or take it away (null: signed out, a 401, account deleted, local
 * mode). The widget pulls its own records with it (server action widget_pull) and runs core over them, so it keeps up
 * with changes made elsewhere while this app is suspended or force-quit. Stored in the keychain, shared with the widget
 * through the App Group (modules/watch-bridge/ios/WidgetSession.swift). Clearing also deletes what the widget pulled.
 * A web-only cookie session never travels: the widget cannot use it.
 */
export function shareSessionWithWidget(s: { serverUrl: string; token: string; user: string } | null): void {
  if (!bridge) return;
  try {
    if (s && s.token && s.serverUrl && cookieUserOf(s.token) === null) bridge.shareWidgetSession?.(s.serverUrl, s.token, s.user);
    else bridge.clearWidgetSession?.();
  } catch {
    // An older native module: the widget keeps drawing the app's pushes, as it always did.
  }
}

let feedState: () => FeedState = () => NO_FEED_STATE;
/** The push's stamps and the widget's owed edits, read on every push (store.tsx sets this; feedpush.ts FeedState). */
export function setFeedState(fn: () => FeedState): void {
  feedState = fn;
}

/** The owed edits last handed to the widget in this process (null: none yet), so an unchanged set is not rewritten. */
let lastOwed: string | null = null;
function handOwed(json: string): void {
  if (json === lastOwed) return;
  try {
    bridge?.setWidgetOwed?.(json);
    lastOwed = json;
  } catch {
    // An older native module: the widget draws the app's push while it is the newer, as before.
  }
}

/** What the last push carried as the widget's selection — the memory that
 *  lets a foreground check tell "moved" from "same". */
let lastPushedCals: string | null = null;
/** The last feed pushed in this process (core watchpush.ts): an identical one is not pushed again. */
let lastPush: WatchPushKey | null = null;
/** The `today` the last push was built for (carry-over: see feedpush.ts). */
let lastPushedToday: string | null = null;

export function pushWatchList(recs: AnyRec[], shared: { recs: AnyRec[]; partner: string } | null = null): void {
  if (!bridge) return;
  try {
    // items + events in one context: an old watch build decodes {items} and
    // ignores the rest, so the payload widens without a lockstep upgrade.
    //
    // The partner's records travel too, for their shared CALENDARS: the
    // widget's picker was offering none, because the feed is built from my
    // store and theirs is a separate one.
    // The widget's own calendar selection rides along, so the watch's first
    // page can mirror it (the owner's ask). Read fresh on every push: the widget
    // rewrites it whenever its configuration changes, and nothing notifies
    // the app when that happens.
    let cals: string[] = [];
    try {
      cals = bridge.widgetCalendars?.() ?? [];
    } catch {
      // An older build of the native module has no such function. The watch
      // then mirrors nothing and shows everything, which is what it did
      // before this existed — a worse page, never a broken one.
    }
    lastPushedCals = JSON.stringify(cals);
    const today = todayStr();
    lastPushedToday = today;
    let state = NO_FEED_STATE;
    try { state = feedState(); } catch { /* no stamps: the widget then prefers any pull of its own */ }
    // `at`, `dirty` and the owed tag let the widget choose between this feed and its own pull; `at` alone never counts
    // as a change (core watchpush.ts), the owed tag does.
    const stamped = stampFeed(watchFeed(recs, today, shared, cals), state, owedTag);
    // Before the push: the push reloads the widget, which must find the edits that go with it.
    handOwed(stamped.owedJSON);
    const next = watchPushKey(stamped.feed);
    // Only a feed that changed: every refresh calls this (each poll, each keystroke), and each push reloads the
    // widgets and messages the watch. The face is woken only when what it draws changed. A feed built for a new
    // today differs from yesterday's whenever the day roll moves anything, so carry-over still reaches the wrist.
    const plan = planWatchPush(lastPush, next);
    if (!plan.send) return;
    bridge.push(next.json, plan.complication);
    lastPush = next;
  } catch {
    // The watch being unreachable must never cost the phone anything.
  }
}

/**
 * Push ONLY if the widget's calendar selection moved since the last push, or
 * the day rolled since it (carry-over: yesterday's open reminders belong on
 * the new today's page, flagged overdue — feedpush.ts).
 *
 * The one-push-behind bug (TODO §2, fixed on the owner's word 2026-08-18): the
 * widget rewrites its App Group selection when its configuration changes and
 * nothing notifies the app, so the watch kept mirroring the OLD selection
 * until the store happened to change for some unrelated reason. Called when
 * the app comes forward — which is exactly the moment someone who just
 * edited their widget looks at the wrist and wonders. A no-op when nothing
 * moved, so the ordinary foreground costs no push at all.
 */
export function pushWatchIfWidgetMoved(recs: AnyRec[], shared: { recs: AnyRec[]; partner: string } | null = null): void {
  if (!bridge) return;
  try {
    const cals = JSON.stringify(bridge.widgetCalendars?.() ?? []);
    if (!feedStale({ cals: lastPushedCals, today: lastPushedToday }, { cals, today: todayStr() })) return;
    pushWatchList(recs, shared);
  } catch {
    // Same rule as the push itself: never cost the phone anything.
  }
}
