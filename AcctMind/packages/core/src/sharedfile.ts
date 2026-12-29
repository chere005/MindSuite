/**
 * The one path every write to the shared iCloud file takes.
 *
 * Until 2026-12-28 an edit pushed this device's ledger without looking, so it
 * wrote over a file this device could not read, and over what another device
 * had written since the last read. Now every sync, an edit's too, is the same
 * four steps, one run at a time: read the file, plan against the ledger as it
 * stands THEN (`planSync`), take in what is news, write only if the plan says
 * so. Edits made during a run share one more run after it, so all of them land;
 * saving on this device never waits for any of it.
 *
 * Another device can write between that read and that write. So a write names
 * the text it was planned from and is refused when the file has moved on, what
 * was written is read back, and either way a file that moved is read and merged
 * again. Two devices that cannot see each other still both write; iCloud then
 * keeps one file and sets the other aside as a second copy, which is merged like
 * the file itself and only then let go (test/twodevices.test.ts takes two
 * devices through every order of these steps).
 *
 * The app supplies the reading, the writing and the ledger; nothing here
 * touches a disk (test/sharedfile.test.ts drives it with a fake one).
 */
import { prune } from './merge';
import { serialize } from './store';
import { planSync, type SyncPlan } from './sync';
import type { Store } from './types';

/** A second copy iCloud kept when two devices wrote at once. `id` names it to `settle`. */
export type SharedCopy = { id: string; text: string };

/** What a read found. A read that FAILED is never "no file": only the latter may be written. */
export type SharedRead = { kind: 'none' } | { kind: 'text'; text: string; copies?: readonly SharedCopy[] } | { kind: 'failed' };

/** `moved`: the file no longer held what the write was planned from, and was left alone. */
export type SharedWrite = 'ok' | 'moved' | 'failed';

export type SharedProblem =
  | { kind: 'newer' }
  | { kind: 'damaged' }
  | { kind: 'partial'; unread: number }
  | { kind: 'unread' }
  | { kind: 'unwritten' };

export type SharedIO = {
  available: () => Promise<boolean>;
  read: () => Promise<SharedRead>;
  /**
   * Write `text` only while the file still holds `base` (null: while there is none).
   * `replace`: a person confirmed writing over a file that could not be read.
   */
  write: (text: string, base: string | null, replace: boolean) => Promise<SharedWrite>;
  /** The file now holds all of these copies: iCloud may let them go. */
  settle?: (ids: readonly string[]) => Promise<void>;
  /** The ledger as it stands this instant, or null while it is loading or unreadable. */
  current: () => Store | null;
  /** The file held something this device did not: hold and save exactly this store. */
  merged: (store: Store) => void;
  /** What to tell the person now; null when the file is fine. Called only when it changes. */
  report: (problem: SharedProblem | null) => void;
  now: () => number;
};

/** How often in a row a write may find the file moved on before the person is told. */
const MOVES = 8;

function problemOf(plan: SyncPlan): SharedProblem | null {
  switch (plan.reason) {
    case 'newer-remote': return { kind: 'newer' };
    case 'unreadable-remote': return { kind: 'damaged' };
    case 'partial-remote': return { kind: 'partial', unread: plan.unread };
    default: return null;
  }
}

export function sharedFile(io: SharedIO): { sync: () => Promise<void>; replace: () => Promise<void> } {
  let running: Promise<void> | null = null;
  let again = false;
  /**
   * The file's text when it and a ledger here last agreed. A ledger only grows
   * from there (edits, merges, tombstones), so while the text is unchanged the
   * current one already holds all of it, and a megabyte need not be parsed and
   * merged for every edit.
   */
  let agreed: { text: string; store: Store } | null = null;
  /** What the person was told is damaged (the file and any copies), and what they agreed to lose. */
  let shown: string | null = null;
  let confirmed: string | null = null;
  let said = 'null';
  let moves = 0;

  const report = (problem: SharedProblem | null) => {
    const key = JSON.stringify(problem);
    if (key === said) return;
    said = key;
    io.report(problem);
  };

  /** The file moved on: read and merge again, not for ever. */
  const moved = (): false => {
    agreed = null;
    if (++moves < MOVES) again = true;
    else report({ kind: 'unwritten' });
    return false;
  };

  /** True once the file has been read back and holds `text`. */
  const write = async (text: string, store: Store, base: string | null, replace: boolean): Promise<boolean> => {
    agreed = null;
    const wrote = await io.write(text, base, replace);
    if (wrote === 'moved') return moved();
    if (wrote === 'failed') { report({ kind: 'unwritten' }); return false; }
    const back = await io.read();
    if (back.kind === 'failed') { report({ kind: 'unread' }); return false; }
    if (back.kind === 'none' || back.text !== text) return moved();
    agreed = { text, store };
    report(null);
    return true;
  };

  const once = async () => {
    const accepted = confirmed;
    confirmed = null;
    if (io.current() === null) return;
    if (!(await io.available())) { report(null); return; }
    const found = await io.read();
    // After the read, not before it: an edit may have landed meanwhile.
    const local = io.current();
    if (local === null) return;
    if (found.kind === 'failed') { report({ kind: 'unread' }); return; }
    const text = found.kind === 'text' ? found.text : null;
    const copies = found.kind === 'text' ? found.copies ?? [] : [];

    if (copies.length === 0 && agreed !== null && agreed.text === text) {
      if (agreed.store === local) report(null);
      else await write(serialize(prune(local, io.now())), local, text, false);
      return;
    }

    // The copies first and the file last, so its plan says whether it holds all of them.
    let held = local;
    let publish: string | null = null;
    const problems: SharedProblem[] = [];
    for (const raw of [...copies.map((c) => c.text), text]) {
      const plan = planSync(held, raw, io.now());
      if (plan.save) held = plan.store;
      publish = plan.publish;
      const problem = problemOf(plan);
      if (problem !== null) problems.push(problem);
    }
    if (held !== local) io.merged(held);
    const problem = problems.find((p) => p.kind === 'newer') ?? problems.at(-1);
    if (problem !== undefined) {
      // Only the very text the person was told about, and never a newer one.
      const all = [text, ...copies.map((c) => c.text)].join('\0');
      if (problem.kind === 'newer' || accepted !== all) {
        shown = all;
        report(problem);
        return;
      }
      if (!(await write(serialize(held), held, text, true))) return;
    } else if (publish !== null) {
      if (!(await write(publish, held, text, false))) return;
    } else {
      agreed = text === null ? null : { text, store: held };
      report(null);
    }
    if (copies.length > 0) await io.settle?.(copies.map((c) => c.id));
  };

  const sync = (): Promise<void> => {
    again = true;
    moves = 0;
    running ??= (async () => {
      while (again) {
        again = false;
        // Whatever threw, the file was not brought up to date: say so.
        try { await once(); } catch { report({ kind: 'unread' }); }
      }
      running = null;
    })();
    return running;
  };

  return {
    sync,
    replace: () => { confirmed = shown; return sync(); },
  };
}

export type SharedNotice = {
  text: string;
  action: 'replace' | 'retry' | null;
  /** What replacing loses, said before the second press. */
  confirm?: string;
};

/** The banner for a problem with the shared file. */
export function sharedNotice(p: SharedProblem): SharedNotice {
  const here = 'Your changes are saved on this device.';
  switch (p.kind) {
    case 'newer':
      return { text: `The shared iCloud file is from a newer AcctMind and was left alone. ${here} Update AcctMind here to sync again.`, action: null };
    case 'damaged':
      return {
        text: `The shared iCloud file is damaged and was left alone. ${here}`,
        action: 'replace',
        confirm: "This device's ledger replaces the damaged file. Anything only that file held is lost.",
      };
    case 'partial': {
      const rows = `${p.unread} ${p.unread === 1 ? 'row' : 'rows'}`;
      return {
        text: `${rows} in the shared iCloud file could not be read, so it was left alone. ${here}`,
        action: 'replace',
        confirm: `This device's ledger replaces the shared file. The ${rows} that could not be read ${p.unread === 1 ? 'is' : 'are'} lost.`,
      };
    }
    case 'unread':
      return { text: `The shared iCloud file could not be read. ${here}`, action: 'retry' };
    case 'unwritten':
      return { text: `The shared iCloud file could not be written. ${here}`, action: 'retry' };
  }
}
