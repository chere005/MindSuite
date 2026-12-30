/**
 * The local-network link, wired to the ledger.
 *
 * The native module moves opaque strings between two devices. This file
 * carries them to core's `peerLink`, which decides everything about them: what
 * to hold, whether to save it, what to send back, and what to tell the person
 * (`packages/core/test/peerlink.test.ts`).
 *
 * THE SECRET IS THE NETWORK. One secret is shared by every device the person
 * has paired, the way a wifi password is: showing the code on one device and
 * typing it on a second joins the second to the first, and typing it on a
 * third joins all three. So `myCode` returns the EXISTING secret when there
 * is one and only mints a new one for a device that has never paired —
 * minting on every view would silently evict the devices already paired.
 *
 * WHAT STOPS TWO DEVICES TALKING FOR EVER. Two things, deliberately at
 * different levels. In core: never hand a peer bytes it was just handed, which
 * combined with `planSync`'s "publish only when it is news" settles a real
 * exchange in two frames. In the native layer: a token bucket on what
 * ARRIVES, which is not about our own logic being right but about a peer on
 * an open wifi network that is not running our logic at all.
 */
import {
  PEER_MAX_BYTES, PEER_SERVICE, formatPairCode, parsePairCode, peerLink,
  type PeerProblem, type Store,
} from '@acctmind/core';
import * as native from '../modules/peer-sync';

/** What the app has to supply for the link to be worth running. */
export type Wiring = {
  /**
   * The ledger as it stands at the moment a frame arrives — read, not
   * captured. `null` means the app is still loading or could not read its
   * own store, and in both cases nothing may be merged into it.
   */
  current: () => Store | null;
  /** A merge produced something this device did not have. Save and redraw. */
  merged: (store: Store) => void;
  /** How many devices are connected right now. */
  status: (peers: number) => void;
  /** What does not get from one device to the other; empty when all is well. */
  problem: (problems: PeerProblem[]) => void;
};

let wiring: Wiring | null = null;
const connected = new Set<string>();
const link = peerLink({
  current: () => wiring?.current() ?? null,
  merged: (store) => wiring?.merged(store),
  send: native.send,
  report: (problems) => wiring?.problem(problems),
  now: () => Date.now(),
});

export function supported(): boolean {
  return native.supported();
}

/** Has this device ever been paired? */
export function paired(): boolean {
  return native.savedSecret() !== null;
}

/**
 * The code to read out to another device.
 *
 * Mints a secret on a device that has never paired — which is what makes
 * showing the code the act of forming the group — and returns the existing
 * one otherwise.
 */
export function myCode(): string | null {
  let hex = native.savedSecret();
  if (hex === null) {
    hex = native.newSecret();
    if (hex === null || !native.saveSecret(hex)) return null;
    restart();
  }
  try {
    return formatPairCode(hex);
  } catch {
    // `formatPairCode` throws on a secret that is not 15 bytes of hex, which
    // means what came out of the Keychain is not what went in. Returning null
    // puts a sentence on the pairing screen; letting it throw would take the
    // whole app down on the way to a screen about syncing.
    return null;
  }
}

/** Join the group whose code this is. */
export function acceptCode(typed: string): { ok: true } | { ok: false; error: string } {
  const parsed = parsePairCode(typed);
  if (!parsed.ok) return parsed;
  if (!native.saveSecret(parsed.secretHex)) {
    return { ok: false, error: 'This device would not store the pairing secret.' };
  }
  restart();
  return { ok: true };
}

/** Leave the group. The link stops before the secret goes. */
export function unpair(): void {
  native.forgetSecret();
  connected.clear();
  link.reset();
  wiring?.status(0);
}

/**
 * Subscribe to the link and start it if this device is paired.
 *
 * Returns the teardown, so React's effect cleanup does the right thing and
 * a fast refresh does not leave two sets of listeners merging every frame
 * twice.
 */
export function attach(w: Wiring): () => void {
  wiring = w;

  const subs = [
    native.onPeerReady(({ peer }) => {
      connected.add(peer);
      w.status(connected.size);
      link.ready(peer);
    }),
    native.onPeerGone(({ peer }) => {
      connected.delete(peer);
      link.gone(peer);
      w.status(connected.size);
    }),
    native.onFrame(({ peer, json }) => link.frame(peer, json)),
  ];

  restart();

  return () => {
    for (const off of subs) off();
    native.stop();
    connected.clear();
    link.reset();
    wiring = null;
  };
}

/** The ledger was opened, edited or merged into from elsewhere: hand it to whoever is connected. */
export function publish(): void {
  link.publish();
}

function restart(): void {
  // The native side drops every connection without a word; each device that comes back says so.
  connected.clear();
  link.reset();
  wiring?.status(0);
  const hex = native.savedSecret();
  if (hex === null) {
    native.stop();
    return;
  }
  native.start(hex, PEER_SERVICE, PEER_MAX_BYTES);
}
