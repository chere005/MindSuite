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
 * The app supplies the reading, the writing and the ledger; nothing here
 * touches a disk (test/sharedfile.test.ts drives it with a fake one).
 */
import { prune } from './merge';
import { serialize } from './store';
import { planSync, type SyncPlan } from './sync';
import type { Store } from './types';

/** What a read found. A read that FAILED is never "no file": only the latter may be written. */
export type SharedRead = { kind: 'none' } | { kind: 'text'; text: string } | { kind: 'failed' };

export type SharedProblem =
  | { kind: 'newer' }
  | { kind: 'damaged' }
  | { kind: 'partial'; unread: number }
  | { kind: 'unread' }
  | { kind: 'unwritten' };

export type SharedIO = {
  available: () => Promise<boolean>;
  read: () => Promise<SharedRead>;
  /** `replace`: a person confirmed writing over a file that could not be read. */
  write: (text: string, replace: boolean) => Promise<boolean>;
  /** The ledger as it stands this instant, or null while it is loading or unreadable. */
  current: () => Store | null;
  /** The file held something this device did not: hold and save exactly this store. */
  merged: (store: Store) => void;
  /** What to tell the person now; null when the file is fine. Called only when it changes. */
  report: (problem: SharedProblem | null) => void;
  now: () => number;
};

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
  /** The damaged text the person was told about, and the one they agreed to lose. */
  let shown: string | null = null;
  let confirmed: string | null = null;
  let said = 'null';

  const report = (problem: SharedProblem | null) => {
    const key = JSON.stringify(problem);
    if (key === said) return;
    said = key;
    io.report(problem);
  };

  const write = async (text: string, store: Store, replace: boolean) => {
    const ok = await io.write(text, replace);
    agreed = ok ? { text, store } : null;
    report(ok ? null : { kind: 'unwritten' });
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

    if (agreed !== null && agreed.text === text) {
      if (agreed.store === local) report(null);
      else await write(serialize(prune(local, io.now())), local, false);
      return;
    }

    const plan = planSync(local, text, io.now());
    if (plan.save) io.merged(plan.store);
    const held = plan.save ? plan.store : local;
    const problem = problemOf(plan);
    if (problem !== null) {
      // Only the very text the person was told about, and never a newer one.
      if (problem.kind !== 'newer' && text !== null && accepted === text) {
        await write(serialize(held), held, true);
        return;
      }
      shown = text;
      report(problem);
      return;
    }
    if (plan.publish !== null) { await write(plan.publish, held, false); return; }
    agreed = text === null ? null : { text, store: held };
    report(null);
  };

  const sync = (): Promise<void> => {
    again = true;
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
