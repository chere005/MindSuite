/**
 * Another device on the wifi, in a browser: the PeerSync native module as a fake that Expo's web
 * build hands over, already paired. The web itself has none (devices.spec.ts).
 */
import type { Page } from '@playwright/test';
import { STORE_VERSION } from '@acctmind/core';

type Fake = { sent: string[]; say: (event: string, body: object) => void };

/** Before the page loads. */
export const withNearby = (page: Page): Promise<void> => page.addInitScript(() => {
  const handlers: Record<string, ((body: object) => void)[]> = {};
  const sent: string[] = [];
  const w = window as unknown as Record<string, unknown>;
  w.__nearby = { sent, say: (event: string, body: object) => { for (const h of handlers[event] ?? []) h(body); } };
  w.ExpoDomWebView = { expoModulesProxy: { PeerSync: {
    isSupported: () => true, newSecret: () => '00'.repeat(15), savedSecret: () => '8f3a1c04d5e6970b2a48c1de3f5079', saveSecret: () => true, forgetSecret: () => true,
    start: () => true, stop: () => {}, send: (_peer: string, frame: string) => { sent.push(frame); return true; },
    addListener: (event: string, handler: (body: object) => void) => { (handlers[event] ??= []).push(handler); return { remove: () => {} }; },
  } } };
});

const say = (page: Page, event: string, body: object) =>
  page.evaluate(([e, b]) => { (window as unknown as { __nearby: Fake }).__nearby.say(e, b); }, [event, body] as const);
export const connects = (page: Page, peer = 'other') => say(page, 'onPeerReady', { peer });
export const leaves = (page: Page, peer = 'other') => say(page, 'onPeerGone', { peer });
export const says = (page: Page, json: string, peer = 'other') => say(page, 'onFrame', { peer, json });
/** Every frame this page has sent, oldest first. */
export const heard = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __nearby: Fake }).__nearby.sent.slice());

/** What a later AcctMind sends. */
export const NEWER_LEDGER = JSON.stringify({ v: STORE_VERSION + 1, txns: [], ledger: { kept: 'yes' } });
