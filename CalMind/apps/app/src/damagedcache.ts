/**
 * Damaged bytes of a saved snapshot, MOVED ASIDE before anything is written over their key.
 *
 * They used to be taken for an empty snapshot: the engine started empty, the first sync filled it, and the save after
 * that wrote over bytes that could still hold edits the server never received. Now they are kept (setAside), what can
 * still be read of them opens (core's salvageSnapshot), and when they cannot be kept the caller holds every write to
 * that key, exactly as for a read storage refused.
 *
 * Storage is passed in, so all of it is tested without a device.
 */
import { damagedKey } from './accountmode';

export type Kv = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
  getAllKeys: () => Promise<readonly string[]>;
};

/** How many damaged copies of one key are kept. The oldest goes only after a newer one is written, never the last. */
export const DAMAGED_KEPT = 3;

/** The damaged copies of $key, oldest first. */
export async function damagedCopies(key: string, kv: Kv): Promise<string[]> {
  const prefix = damagedKey(key, 0).slice(0, -1);
  const at = (k: string) => Number(k.slice(prefix.length));
  return (await kv.getAllKeys()).filter((k) => k.startsWith(prefix) && /^\d+$/.test(k.slice(prefix.length))).sort((a, b) => at(a) - at(b));
}

/** The records damaged bytes still owed the server; null where that cannot be read, and any of them may be. */
export function owedIn(raw: string): string[] | null {
  try {
    const ids = JSON.parse(/"dirty":(\[[^\]]*\])/.exec(raw)?.[1] ?? 'null') as unknown;
    return Array.isArray(ids) ? ids.map(String) : null;
  } catch {
    return null;
  }
}

/** Keep $raw beside $key. The copy's key once the bytes are on disk; null when they are not, and $key must be held. */
export async function setAside(key: string, raw: string, kv: Kv, now: number): Promise<string | null> {
  try {
    const had = await damagedCopies(key, kv);
    // The same bytes met again (a hold retried, a second tab): one copy is enough.
    const spent: string[] = [];
    for (const k of had) {
      const old = await kv.getItem(k);
      if (old === raw) return k;
      if (old !== null && owedIn(old)?.length === 0) spent.push(k);
    }
    let at = now;
    while (had.includes(damagedKey(key, at))) at++;
    const copy = damagedKey(key, at);
    await kv.setItem(copy, raw).catch(async (e: unknown) => {
      if (!spent.length) throw e;
      for (const k of spent) await kv.removeItem(k);
      await kv.setItem(copy, raw);
    });
    // One that owed nothing goes before one that did.
    const oldest = [...spent, ...had.filter((k) => !spent.includes(k))];
    for (const old of oldest.slice(0, Math.max(0, had.length + 1 - DAMAGED_KEPT))) await kv.removeItem(old).catch(() => {});
    return copy;
  } catch {
    return null;
  }
}

/**
 * Is nothing left in damaged bytes: is every record they owed the server among `safe` (what came out of them, and is in
 * the store or on the server now)? Where that cannot be told, or not all were read, they may be the only copy of an edit.
 */
export async function isSpent(raw: string, safe: (raw: string) => Promise<Set<string>>): Promise<boolean> {
  const owed = owedIn(raw);
  if (!owed?.length) return owed !== null;
  const got = await safe(raw);
  return owed.every((id) => got.has(id));
}

/**
 * Drop the copies nothing is left in (isSpent). Any other stays, however full the storage. Which went, with their bytes (makeRoom puts them back), and how many
 * are left.
 */
export async function dropSpent(key: string, kv: Kv, safe: (raw: string) => Promise<Set<string>>): Promise<{ gone: [key: string, raw: string][]; left: number }> {
  const gone: [string, string][] = [];
  let left = 0;
  for (const k of await damagedCopies(key, kv).catch(() => [])) {
    try {
      const raw = await kv.getItem(k) ?? '';
      if (!await isSpent(raw, safe)) { left++; continue; }
      await kv.removeItem(k);
      gone.push([k, raw]);
    } catch {
      left++;
    }
  }
  return { gone, left };
}

/**
 * A save failed, perhaps for want of room: without the copies `drop` gives up, try `save` again. When it still fails they
 * go back, for then they are the only thing on disk that holds what was unsent in them.
 */
export async function makeRoom(drop: () => Promise<[key: string, raw: string][]>, save: () => Promise<boolean>, kv: Kv): Promise<boolean> {
  const gone = await drop();
  if (gone.length === 0) return false;
  if (await save()) return true;
  for (const [k, raw] of gone) await kv.setItem(k, raw).catch(() => {});
  return false;
}

/** Every damaged copy of $key: for an account that is gone. */
export async function dropDamaged(key: string, kv: Kv): Promise<void> {
  for (const k of await damagedCopies(key, kv).catch(() => [])) await kv.removeItem(k).catch(() => {});
}

/** Said once every copy could go (dropSpent). */
export const DAMAGED_OVER = 'The lists saved on this device were damaged. Every unsent change in them was sent.';

/** The line that says so, with how many unsent edits could be read out of the damaged bytes, and whether those are `kept`. */
export function damagedLine(back = 0, copied = true): string {
  const kept = `The lists saved on this device were damaged. ${copied ? 'A copy was kept.' : 'They could not be copied, so nothing is saved over them.'}`;
  return back === 0 ? kept : `${kept} ${back} unsent change${back === 1 ? ' was' : 's were'} brought back.`;
}
