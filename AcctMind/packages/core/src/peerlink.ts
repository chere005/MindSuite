/**
 * What two devices on one wifi say to each other: whole ledgers, planned by
 * `planSync`, and two short notes. The app supplies the wire
 * (`apps/app/src/peer.ts`); every decision is here.
 *
 * Until 2026-12-29 a ledger from a newer AcctMind was refused without a word:
 * the Devices screen went on saying "Connected". Now the person is told, this
 * ledger is not sent to that device while it lasts, and a `refused` note goes
 * back so the newer one can say it too.
 *
 * THE NOTES ARE FRAMES OF THEIR OWN, never a field on the ledger: a released
 * build takes any field it does not know for a newer AcctMind and would refuse
 * the ledger. It finds no ledger in a note and does nothing. So a build from
 * before the notes cannot say that it refused, and nothing is claimed for it
 * except where the format of its own ledger shows it cannot read this one.
 */
import { olderFormat } from './copy';
import { serialize } from './store';
import { planSync } from './sync';
import type { Store } from './types';

/** `newer`: the other device has a newer AcctMind than this one. `older`: it cannot read this ledger. */
export type PeerProblem = 'newer' | 'older';

export type PeerIO = {
  /** The ledger as it stands this instant, or null while it is loading or unreadable. */
  current: () => Store | null;
  /** A frame held something this device did not: hold and save exactly this store. */
  merged: (store: Store) => void;
  /** Hand one frame to one device. False: it did not go. */
  send: (peer: string, frame: string) => boolean;
  /** What to tell the person now; null when all is well. Called only when it changes. */
  report: (problem: PeerProblem | null) => void;
  now: () => number;
};

const note = (says: string): string => JSON.stringify({ acctmind: says });
/** "I could not take your ledger: it is from a newer AcctMind than mine." */
export const PEER_REFUSED = note('refused');
/** "Send me your ledger; mine waits until I know that I can read yours." */
export const PEER_ASK = note('ask');

export function peerLink(io: PeerIO): {
  ready: (peer: string) => void;
  gone: (peer: string) => void;
  frame: (peer: string, text: string) => void;
  /** The ledger here was opened or edited. */
  publish: () => void;
  reset: () => void;
} {
  const connected = new Set<string>();
  /** Per device, the last ledger it was handed: the same one twice starts a conversation nobody needs. */
  const sent = new Map<string, string>();
  /** Per device, the last ledger that came while this one was still being opened. */
  const waiting = new Map<string, string>();
  const newer = new Set<string>();
  const older = new Set<string>();
  /** Stays when the device goes: a phone that locks has not been updated. The next ledger that reads clears it. */
  let said: PeerProblem | null = null;

  const tell = () => {
    const problem = newer.size > 0 ? 'newer' : older.size > 0 ? 'older' : null;
    if (problem !== said) { said = problem; io.report(problem); }
  };

  const hand = (peer: string, text: string) => {
    if (newer.has(peer) || sent.get(peer) === text) return;
    if (io.send(peer, text)) sent.set(peer, text);
  };

  const open = (peer: string) => {
    const store = io.current();
    if (store !== null) hand(peer, serialize(store));
  };

  const frame = (peer: string, text: string) => {
    if (text === PEER_REFUSED) { older.add(peer); tell(); return; }
    if (text === PEER_ASK) { open(peer); return; }
    const local = io.current();
    // Never merged into a ledger this device could not read: that would launder the damage into it.
    if (local === null) { waiting.set(peer, text); return; }
    const plan = planSync(local, text, io.now());
    if (plan.save) io.merged(plan.store);
    if (plan.reason === 'newer-remote') {
      newer.add(peer);
      older.delete(peer);
      io.send(peer, PEER_REFUSED);
    } else if (plan.reason !== 'unreadable-remote') {
      newer.delete(peer);
      // A build that writes an older format reads no newer one.
      if (olderFormat(text) === null) older.delete(peer); else older.add(peer);
      if (plan.publish !== null) hand(peer, plan.publish);
    } else return;
    tell();
  };

  return {
    ready: (peer) => {
      connected.add(peer);
      // A device comes back under another name, so after a newer one any device is asked first.
      if (said === 'newer') io.send(peer, PEER_ASK); else open(peer);
    },
    gone: (peer) => {
      for (const kept of [connected, sent, waiting, newer, older]) kept.delete(peer);
    },
    frame,
    publish: () => {
      const came = [...waiting];
      waiting.clear();
      for (const [peer, text] of came) frame(peer, text);
      for (const peer of connected) open(peer);
    },
    reset: () => {
      for (const kept of [connected, sent, waiting, newer, older]) kept.clear();
      tell();
    },
  };
}

/** The banner, and the Devices screen's line, for a device that cannot be synced with. */
export function peerNotice(problem: PeerProblem): string {
  return problem === 'newer'
    ? 'Another device here has a newer AcctMind. Nothing is taken from it or sent to it. Your changes are saved on this device. Update AcctMind here to sync again.'
    : 'Another device here has an older AcctMind that cannot read this ledger. Your changes are saved on this device. Update AcctMind there to sync again.';
}
