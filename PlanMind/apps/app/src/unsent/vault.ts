import { bytesToB64u, b64uToBytes } from '@mind/core/b64u';
import { isWeb } from '../config';
import type { Left, Vault } from './keeper';

/**
 * Where unsent words are kept (keeper.ts).
 *
 * In a browser: localStorage, sealed (AES-256-GCM) with a key the server derives for this account and sends only to its signed-in session
 * (`draftKey`), so nothing private lies readable on the computer. Each page writes a blob of its own, `planmind.unsent.<random>`, and holds a Web Lock
 * of that name while it runs: a page that starts takes over only the blobs nobody holds, never another open tab's. A blob that does not open (another
 * account's, a damaged one) is left where it is. Without a key (an older server) or Web Crypto nothing is kept, and leaving the page asks as ever.
 *
 * On a phone: the platform's secure store (Keychain, Keystore), under the account's name. It is made for small values, so the text goes in as pieces
 * of a new generation, then the head that names them, then the old pieces go: an app ended half way finds the old ones whole.
 */
const PREFIX = 'planmind.unsent.';

type WebDeps = { storage: Storage; crypto: Crypto; locks?: LockManager };
const webDeps = (): WebDeps | null => {
  try { return typeof crypto !== 'undefined' && crypto.subtle ? { storage: window.localStorage, crypto, locks: navigator.locks } : null; } catch { return null; }
};

export function createWebVault(draftKey: string, deps: WebDeps): Vault {
  const { storage, crypto, locks } = deps;
  const mine = PREFIX + bytesToB64u(crypto.getRandomValues(new Uint8Array(12)));
  const key = crypto.subtle.importKey('raw', b64uToBytes(draftKey) as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
  key.catch(() => {});
  // Held until the page goes away.
  void locks?.request(mine, () => new Promise<void>(() => {})).catch(() => {});
  /** Takes the lock of `name` if nobody has it: what lets go of it, or null while its page runs. */
  const claim = (name: string) => new Promise<(() => void) | null>(resolve => {
    if (!locks) { resolve(() => {}); return; }
    locks.request(name, { ifAvailable: true }, lock => lock ? new Promise<void>(free => { resolve(() => free()); }) : resolve(null)).catch(() => resolve(null));
  });
  async function open(sealed: string): Promise<string | null> {
    try {
      const bytes = b64uToBytes(sealed.slice(3));
      if (!sealed.startsWith('v1.')) { return null; }
      return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) as BufferSource }, await key, bytes.slice(12) as BufferSource));
    } catch { return null; }
  }
  return {
    async left() {
      const names = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((n): n is string => !!n && n.startsWith(PREFIX) && n !== mine);
      const found: (Left & { at: number })[] = [];
      for (const name of names) {
        const free = await claim(name);
        if (!free) { continue; }
        const sealed = storage.getItem(name), text = sealed === null ? null : await open(sealed);
        if (text === null) { free(); continue; }
        found.push({ text, at: Number(/"at":(\d+)/.exec(text)?.[1] ?? 0), free, drop: () => { storage.removeItem(name); free(); } });
      }
      return found.sort((a, b) => b.at - a.at);
    },
    async write(text) {
      if (text === null) { storage.removeItem(mine); return; }
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key, new TextEncoder().encode(text)));
      const all = new Uint8Array(12 + sealed.length); all.set(iv); all.set(sealed, 12);
      storage.setItem(mine, `v1.${bytesToB64u(all)}`);
    },
  };
}

export type SmallStore = { getItemAsync(key: string): Promise<string | null>; setItemAsync(key: string, value: string): Promise<void>; deleteItemAsync(key: string): Promise<void> };
/** Letters a piece holds, all ASCII: under the secure store's 2048 bytes. */
export const PIECE = 1900;
type Head = { g: number; n: number };
export function createNativeVault(user: string, store: () => Promise<SmallStore>): Vault {
  const name = PREFIX + user, piece = (g: number, i: number) => `${name}.${g}.${i}`;
  const head = async (s: SmallStore): Promise<Head | null> => {
    const raw = await s.getItemAsync(name);
    try { const v = raw === null ? null : JSON.parse(raw) as Head; return v && Number.isInteger(v.g) && Number.isInteger(v.n) ? v : null; } catch { return null; }
  };
  // Until what is there has been read, nothing is written over it (the store can refuse, as while the phone is locked).
  let known = false;
  return {
    // One app, one blob, which the next write replaces: nothing to drop.
    async left() {
      const s = await store(), at = known ? null : await head(s);
      if (!at) { known = true; return []; }
      const parts = await Promise.all(Array.from({ length: at.n }, (_, i) => s.getItemAsync(piece(at.g, i))));
      known = true;
      return parts.includes(null) ? [] : [{ text: parts.join(''), drop() {}, free() {} }];
    },
    async write(text) {
      if (!known) { throw new Error('not read yet'); }
      const s = await store(), old = await head(s);
      if (text !== null) {
        const ascii = text.replace(/[^\x20-\x7e]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
        const g = (old?.g ?? 0) + 1, n = Math.ceil(ascii.length / PIECE);
        for (let i = 0; i < n; i++) { await s.setItemAsync(piece(g, i), ascii.slice(i * PIECE, (i + 1) * PIECE)); }
        await s.setItemAsync(name, JSON.stringify({ g, n }));
      } else if (old) { await s.deleteItemAsync(name); }
      for (let i = 0; old && i < old.n; i++) { await s.deleteItemAsync(piece(old.g, i)); }
    },
  };
}

/** This device's vault for `user`, or null when it has none (then words live in memory only and leaving asks). */
export function createVault(user: string, draftKey: string | undefined): Vault | null {
  if (!isWeb) { return createNativeVault(user, async () => await import('expo-secure-store')); }
  const deps = draftKey ? webDeps() : null;
  return deps ? createWebVault(draftKey!, deps) : null;
}
