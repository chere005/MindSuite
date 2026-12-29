/**
 * Unsent words, kept on this device until they are saved or thrown away (the owner, 2026-12-28: nothing typed may be lost without a word). A quit, an
 * update, a crash or a phone ending the app used to take them: they lived in memory only.
 *
 * Each screen that holds words is a `Holder`. Once a second, and when the page or app goes out of sight, what they hold is written whole to the
 * `Vault` (vault.ts: sealed in a browser, the Keychain or Keystore on a phone) if it changed; nothing held removes it. At the next start `restore`
 * hands it back. An entry a holder cannot take (its place holds other words, or it is of a kind this version does not know) is never dropped: it
 * stays in the vault and is offered again at the next start. Nothing here touches the DOM or a storage API.
 */
export type Entry = unknown;
export type Holder = {
  readonly name: string;
  /** What is held now, unsaved, by a key of the holder's own. */
  held(): Record<string, Entry>;
  /** Takes a kept entry back. False when it could not (it stays kept); true too when it needs no keeping (it was saved after all). */
  take(key: string, entry: Entry): boolean;
};
/** What an earlier run left: its text, and `drop`, called once everything in it is held here and written again. `free` lets go of it untouched. */
export type Left = { text: string; drop(): Promise<void> | void; free(): void };
export type Vault = {
  /** Every blob earlier runs left for this account that no other running page owns, newest first. What cannot be read stays where it is and is not listed. */
  left(): Promise<Left[]>;
  /** Replaces what this run keeps; null removes it. Rejects when it could not be written. */
  write(text: string | null): Promise<void>;
};
type Stray = { holder: string; key: string; entry: Entry };
type Blob = { v: 1; at: number; held: Record<string, Record<string, Entry>>; strays?: Stray[] };

export const KEEP_MS = 1000;
/** A page that reloads may still be letting go of its blob as the new one starts: asked for once more. */
export const AGAIN_MS = 3000;
/** Writes refused in a row before the person hears of it. */
export const MISSES = 10;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
function parse(text: string): Blob | null {
  try {
    const v = JSON.parse(text) as Partial<Blob>;
    return isRecord(v) && v.v === 1 && isRecord(v.held) && Object.values(v.held).every(isRecord) ? v as Blob : null;
  } catch { return null; }
}

export function createKeeper(holders: readonly Holder[], vault: Vault, now: () => number = Date.now) {
  let strays: Stray[] = [];
  let written = '', running = true, failed = false, read = false, misses = 0;
  /** Earlier runs' blobs whose words are held here now: each goes once this run's own copy is down. */
  let taking: Left[] = [];
  let line: Promise<void> = Promise.resolve();
  const timers: ReturnType<typeof setTimeout>[] = [];
  let every: ReturnType<typeof setInterval> | undefined;

  /** What is held, as text without its time (so an unchanged one is not written again); '' for nothing. */
  function snapshot(): string {
    const held: Blob['held'] = {};
    for (const holder of holders) { const entries = holder.held(); if (Object.keys(entries).length) { held[holder.name] = entries; } }
    return Object.keys(held).length || strays.length ? JSON.stringify({ held, ...(strays.length ? { strays } : {}) }) : '';
  }
  /** Writes what is held now if it is not what was last written. Resolves to whether the vault holds it. */
  function flush(): Promise<boolean> {
    if (!running) { return line.then(() => !failed); }
    const text = snapshot();
    if (text === written && !failed) { return line.then(() => !failed); }
    written = text;
    line = line.then(async () => {
      if (text !== written) { return; } // a newer one is behind it
      const over = taking;
      try { await vault.write(text === '' ? null : `{"v":1,"at":${now()},${text.slice(1)}`); failed = false; misses = 0; } catch { failed = true; misses++; return; }
      await dropped(over);
    });
    return line.then(() => !failed);
  }
  async function dropped(over: Left[]) {
    taking = taking.filter(left => !over.includes(left));
    for (const left of over) { try { await left.drop(); } catch { /* read again at the next start */ } }
  }
  /** Hands back what earlier runs left. Returns the entries that were taken, for the caller to say so. */
  async function restore(): Promise<Stray[]> {
    const taken: Stray[] = [], blobs: Left[] = [], all = await vault.left();
    read = true;
    for (const left of all) {
      const blob = running ? parse(left.text) : null;
      if (!blob) { left.free(); continue; } // another version's, or stopped meanwhile: left alone
      blobs.push(left);
      const entries = [...Object.entries(blob.held).flatMap(([holder, entries]) => Object.entries(entries).map(([key, entry]) => ({ holder, key, entry }))), ...(blob.strays ?? [])];
      for (const one of entries) {
        const holder = holders.find(h => h.name === one.holder);
        let ok = false;
        try { ok = holder?.take(one.key, one.entry) ?? false; } catch { /* kept as it is */ }
        if (ok) { taken.push(one); } else { strays.push(one); }
      }
    }
    if (!blobs.length) { return taken; }
    // Only once this run's own copy is down does an earlier one go: with this write, or with the first one that goes through.
    taking.push(...blobs);
    if (await flush()) { await dropped(blobs.filter(left => taking.includes(left))); }
    return taken;
  }
  return {
    flush, restore,
    /** Starts writing. `again` is called with what a second look, a moment later, still found; `trouble` once when what is held cannot be written down. */
    start(again?: (taken: Stray[]) => void, trouble?: () => void) {
      let said = false;
      every = setInterval(() => { void flush().then(ok => { if (!ok && misses >= MISSES && running && !said && snapshot() !== '') { said = true; trouble?.(); } }); }, KEEP_MS);
      // A store that refuses to be read (a phone still locked) is asked until it answers: nothing can be kept before.
      const look = () => timers.push(setTimeout(() => {
        void restore().then(taken => { if (taken.length && running) { again?.(taken); } }, () => {}).then(() => { if (!read && running) { look(); } });
      }, AGAIN_MS));
      look();
    },
    /** The session is over: writes what is held a last time, and from here on nothing (the screens may be emptied). */
    stop(): Promise<boolean> {
      const last = flush();
      running = false;
      clearInterval(every); timers.forEach(clearTimeout);
      return last.then(ok => { taking.forEach(left => left.free()); return ok; });
    },
  };
}
export type Keeper = ReturnType<typeof createKeeper>;
export type Taken = Stray;
