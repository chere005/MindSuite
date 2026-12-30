/**
 * What two devices on one wifi say to each other: whole ledgers, planned by
 * `planSync`, and three short notes. The app supplies the wire
 * (`apps/app/src/peer.ts`); every decision is here.
 *
 * Until 2026-12-29 a ledger from a newer AcctMind was refused without a word:
 * the Devices screen went on saying "Connected". Now the person is told, this
 * ledger is not sent to that device while it lasts, and a `refused` note goes
 * back so the newer one can say it too.
 *
 * Until 2026-12-30 two more things went without a word: a ledger past
 * PEER_MAX_BYTES was never sent, and what could not be read in one that came
 * was left out. Both are said now, the first on both devices.
 *
 * THE NOTES ARE FRAMES OF THEIR OWN, never a field on the ledger: a released
 * build takes any field it does not know for a newer AcctMind and would refuse
 * the ledger. It finds no ledger in a note and does nothing. So a build from
 * before the notes cannot say that it refused, and nothing is claimed for it
 * except where the format of its own ledger shows it cannot read this one.
 */
import { olderFormat } from './copy';
import { PEER_MAX_BYTES } from './peer';
import { serialize } from './store';
import { planSync } from './sync';
import type { Store } from './types';

/**
 * `newer`: the other device has a newer AcctMind than this one. `older`: it cannot read this ledger.
 * `large`: this ledger is past PEER_MAX_BYTES. `large-there`: the other one is.
 * `unread`: rows in the other device's ledger, or all of it, could not be read here.
 */
const PROBLEMS = ['newer', 'older', 'large', 'large-there', 'unread'] as const;
export type PeerProblem = (typeof PROBLEMS)[number];

export type PeerIO = {
  /** The ledger as it stands this instant, or null while it is loading or unreadable. */
  current: () => Store | null;
  /** A frame held something this device did not: hold and save exactly this store. */
  merged: (store: Store) => void;
  /** Hand one frame to one device. False: it did not go. */
  send: (peer: string, frame: string) => boolean;
  /** Everything to tell the person now; empty when all is well. Called only when it changes. */
  report: (problems: PeerProblem[]) => void;
  now: () => number;
};

const note = (says: string): string => JSON.stringify({ acctmind: says });
/** "I could not take your ledger: it is from a newer AcctMind than mine." */
export const PEER_REFUSED = note('refused');
/** "Send me your ledger; mine waits until I know that I can read yours." */
export const PEER_ASK = note('ask');
/** "My ledger is too large to send." */
export const PEER_TOO_LARGE = note('too-large');

/** One of these notes, or a later AcctMind's. */
function isNote(text: string): boolean {
  if (text.length > 4096) return false; // a ledger is not parsed twice
  try {
    return typeof (JSON.parse(text) as { acctmind?: unknown } | null)?.acctmind === 'string';
  } catch {
    return false;
  }
}

/** Does it fit in one frame? In UTF-8, as the wire counts. */
function fits(text: string): boolean {
  if (text.length * 3 <= PEER_MAX_BYTES) return true;
  let bytes = 0;
  for (let i = 0; i < text.length && bytes <= PEER_MAX_BYTES; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code < 0xdc00 && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { bytes += 4; i++; }
    else bytes += 3;
  }
  return bytes <= PEER_MAX_BYTES;
}

export function peerLink(io: PeerIO): {
  ready: (peer: string) => void;
  gone: (peer: string) => void;
  frame: (peer: string, text: string) => void;
  /** The ledger here was opened, edited or merged into from elsewhere. */
  publish: () => void;
  reset: () => void;
} {
  const connected = new Set<string>();
  /** Per device, the last ledger (or `too-large` note) it was handed: the same one twice starts a conversation nobody needs. */
  const sent = new Map<string, string>();
  /** Per device, what came while this ledger was still being opened: its last ledger and the notes after it, in that order. */
  const waiting = new Map<string, string[]>();
  /** Devices whose ledger was asked for before they got this one: they get it with the first thing they say. */
  const asked = new Set<string>();
  /** Devices asked to say their ledger again, which have said nothing since: one question at a time. */
  const again = new Set<string>();
  const there = { newer: new Set<string>(), older: new Set<string>(), 'large-there': new Set<string>(), unread: new Set<string>() };
  type There = keyof typeof there;
  const kinds = Object.keys(there) as There[];
  /** What a device that has gone left to say: a phone that locks has not been updated. The next ledger that reads clears it. */
  const left = new Set<There>();
  /** This ledger, whoever is connected. */
  let large = false;
  let said = '';

  const tell = () => {
    const problems = PROBLEMS.filter((p) => (p === 'large' ? large : there[p].size > 0 || left.has(p)));
    if (problems.join() !== said) { said = problems.join(); io.report(problems); }
  };

  /** Hand this ledger to each of `peers`; measured, and turned into text, once. */
  const open = (peers: Iterable<string>) => {
    const store = io.current();
    if (store === null) return;
    const text = serialize(store);
    large = !fits(text);
    tell();
    const what = large ? PEER_TOO_LARGE : text;
    for (const peer of peers) {
      if (there.newer.has(peer) || sent.get(peer) === what || !io.send(peer, what)) continue;
      sent.set(peer, what);
      // This may have mended what could not be read there, and it says nothing when the two agree.
      if (!large && there.unread.has(peer) && !again.has(peer) && io.send(peer, PEER_ASK)) again.add(peer);
    }
  };

  const frame = (peer: string, text: string) => {
    again.delete(peer);
    if (text === PEER_ASK) { open([peer]); return; }
    const heard = isNote(text);
    if (heard && text !== PEER_REFUSED && text !== PEER_TOO_LARGE) return;
    const local = io.current();
    // Never merged into a ledger this device could not read: that would launder the damage into it.
    if (local === null) { waiting.set(peer, heard ? [...(waiting.get(peer) ?? []).filter((t) => t !== text), text] : [text]); return; }
    if (heard) {
      there[text === PEER_REFUSED ? 'older' : 'large-there'].add(peer);
      tell();
      if (asked.delete(peer)) open([peer]);
      return;
    }
    const plan = planSync(local, text, io.now());
    if (plan.save) io.merged(plan.store);
    if (plan.reason === 'newer-remote') {
      for (const kind of kinds) there[kind].delete(peer);
      there.newer.add(peer);
      asked.delete(peer);
      io.send(peer, PEER_REFUSED);
      tell();
      return;
    }
    if (plan.reason === 'unreadable-remote') {
      there.unread.add(peer);
    } else {
      left.clear();
      there.newer.delete(peer);
      there['large-there'].delete(peer);
      if (plan.unread > 0) there.unread.add(peer); else there.unread.delete(peer);
      // A build that writes an older format reads no newer one.
      if (olderFormat(text) === null) there.older.delete(peer); else there.older.add(peer);
    }
    tell();
    // Not when the two agree: it has this ledger. But one that was large may fit now, whoever made it smaller, and then nobody has it.
    if (asked.delete(peer) || plan.publish !== null || large || sent.get(peer) === PEER_TOO_LARGE) open(large ? connected : [peer]);
    else if (plan.unread > 0) open([]); // only measured: taking in the rest may have made it too large
  };

  return {
    ready: (peer) => {
      connected.add(peer);
      // A device comes back under another name, so after a newer one any device is asked first.
      if (there.newer.size > 0 || left.has('newer')) { if (io.send(peer, PEER_ASK)) asked.add(peer); } else open([peer]);
    },
    gone: (peer) => {
      for (const kind of kinds) if (there[kind].delete(peer)) left.add(kind);
      for (const kept of [connected, sent, waiting, asked, again]) kept.delete(peer);
    },
    frame,
    publish: () => {
      const came = [...waiting];
      waiting.clear();
      for (const [peer, texts] of came) for (const text of texts) frame(peer, text);
      // Alone, nothing is too large: there is nobody to send it to.
      if (connected.size > 0 || large) open(connected);
    },
    reset: () => {
      for (const kept of [connected, sent, waiting, asked, again, left, ...kinds.map((kind) => there[kind])]) kept.clear();
      large = false;
      tell();
    },
  };
}

/** The banner, and the Devices screen's line, for what does not get from one device to the other; null when all is well. */
export function peerNotice(problems: readonly PeerProblem[]): string | null {
  if (problems.length === 0) return null;
  const update = [...(problems.includes('newer') ? ['here'] : []), ...(problems.includes('older') ? ['there'] : [])];
  return [
    ...problems.map((p) => SAID[p]),
    'Your changes are saved on this device.',
    ...(update.length > 0 ? [`Update AcctMind ${update.join(' and ')} to sync again.`] : []),
  ].join(' ');
}

const SAID: Record<PeerProblem, string> = {
  newer: 'Another device here has a newer AcctMind. Nothing is taken from it or sent to it.',
  older: 'Another device here has an older AcctMind that cannot read this ledger.',
  large: 'This ledger is too large to send to your other devices over wifi.',
  'large-there': 'Another device here has a ledger too large to send over wifi, so its changes do not arrive that way.',
  unread: 'Another device here sent something that could not be read, so it was left out. It is still on that device.',
};
