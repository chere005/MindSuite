/**
 * What is kept on this device because nothing else has it, for the store of either app: writes to a partner's list that
 * were not saved (keptedits.ts), and damaged copies of the lists themselves (damagedcache.ts). The window that shows both
 * is components/KeptHere.tsx.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { prefsOf, sharedEdit, type AnyRec, type Rec, type Snapshot } from '@calmind/core';
import { damagedCopies, readCopies, type CopyRead } from './damagedcache';
import { asOwnNote, dropKept, KeptEdits, keptKey, listName, type KeptShown, type Words } from './keptedits';
import type { SharedWrites } from './sharedwrites';

/** Lists saved under `key`, whose damaged copies are shown: mine, the recipes CalMind reads, or those of no account. */
export type CopyPlace = { key: string; what: 'own' | 'recipes' | 'local'; salvage: (raw: string) => Promise<Snapshot> | Snapshot };
export type KeptCopy = CopyRead & Pick<CopyPlace, 'what'>;

/** What a partner's list is told was written: null for a tick or a move, left out where the record sent is the words themselves. */
export type SharedWords = (Words & { partner?: string }) | null;

export type Kept = {
  edits: KeptShown[];
  /** Damaged copies there are, as last looked. */
  copies: number;
  look: () => void;
  readCopies: () => Promise<KeptCopy[]>;
  /** Each says whether it went. */
  deleteCopy: (copy: KeptCopy) => Promise<boolean>;
  deleteEdit: (id: string) => Promise<boolean>;
  /** Into the partner's list, merged with what it says now. */
  sendAgain: (id: string) => Promise<boolean>;
  /** As a note of mine: null once it is saved, or why the edit stays. */
  saveAsNote: (id: string) => Promise<string | null>;
};

/** What saves the words in a partner's note that is being typed in (useSaveOnLeave). */
const typing = new Set<() => void>();

export function useKept<P>(store: {
  prefix: 'calmind' | 'mealmind';
  tag: string;
  signedIn: () => boolean;
  writes: () => SharedWrites<AnyRec, P>;
  places: () => CopyPlace[];
  recs: () => AnyRec[];
  /** Into my own lists: whether this device saved them. */
  putOwn: (rec: AnyRec) => Promise<boolean>;
}) {
  const now = useRef(store);
  now.current = store;
  const of = useRef<KeptEdits | null>(null);
  const partner = useRef<string | null>(null), last = useRef<string | null>(null);
  const noted = useRef(new Map<string, Rec<'note'>>());
  const looks = useRef(0);
  const [edits, setEdits] = useState<KeptShown[]>([]);
  const [unsaved, setUnsaved] = useState(0);
  const [trouble, setTrouble] = useState(false);
  const [copies, setCopies] = useState(0);

  const api = useMemo(() => {
    const base = (owner: string) => keptKey(now.current.prefix, owner, now.current.tag);
    const close = () => {
      for (const save of typing) save(); // a session ended under a field: its words stay with this account
      of.current?.close();
      of.current = null;
      partner.current = last.current = null;
      noted.current.clear();
      looks.current++;
      setEdits([]); setUnsaved(0); setTrouble(false); setCopies(0);
    };
    const live = (id: string) => now.current.writes().view().find((r) => r.id === id);
    const look = () => {
      const mine = ++looks.current;
      void Promise.all(now.current.places().map((p) => damagedCopies(p.key, AsyncStorage).catch(() => [])))
        .then((all) => { if (mine === looks.current) setCopies(all.flat().length); });
    };
    const own = {
      /** The account signed in: its kept edits, and nobody else's. */
      open: async (owner: string) => {
        close();
        const kept = new KeptEdits(base(owner), AsyncStorage, () => {
          if (of.current !== kept) return;
          const shown = kept.shown();
          setEdits(shown);
          setUnsaved(kept.unsaved());
          if (shown.length === 0) setTrouble(false);
        });
        of.current = kept;
        await kept.load();
      },
      close,
      forget: (owner: string) => dropKept(base(owner), AsyncStorage),
      /**
       * A write to the partner's list, its words kept from here until it is answered. A list that is not shared any more
       * cannot take it, and then they are kept at once.
       */
      put: (rec: AnyRec, made: AnyRec | undefined, words?: SharedWords): Promise<boolean> => {
        const w = now.current.writes(), kept = of.current, view = w.view();
        const to = words?.partner ?? partner.current ?? last.current;
        const from = words ? words.from : made?.id === rec.id ? made : view.find((r) => r.id === rec.id);
        const settle = words === null || !kept || to === null ? null : kept.made(to, { rec: words?.rec ?? rec, from, over: words?.over ?? from }, listName(rec, view));
        const answered = (landed: boolean) => { if (settle?.(landed, live(rec.id)) && of.current === kept) setTrouble(true); return landed; };
        if (!now.current.signedIn() || to === null || to !== partner.current) return Promise.resolve(answered(false));
        return w.put(to, rec, made).then(answered);
      },
      pulled: (who: string | null, records: AnyRec[]) => {
        partner.current = who;
        last.current = who ?? last.current;
        if (of.current?.pulled(who, records)) setTrouble(true);
      },
      /** The `storage` event: true when the key is one of these. */
      otherTab: (key: string | null, raw: string | null) => key !== null && (of.current?.otherTab(key, raw) ?? false),
      recovered: () => setTrouble(false),
      dismiss: () => { of.current?.told(); setTrouble(false); },
      /** Once more to storage with those it refused; how many it refuses still. */
      saveAgain: async () => { await of.current?.saveAgain(); return of.current?.unsaved() ?? 0; },
    };
    const forScreens: Omit<Kept, 'edits' | 'copies'> = {
      look,
      readCopies: async () => (await Promise.all(now.current.places().map(async ({ key, what, salvage }) =>
        (await readCopies(key, AsyncStorage, salvage, what === 'recipes')).map((c): KeptCopy => ({ ...c, what }))))).flat(),
      deleteCopy: async (copy) => {
        const gone = await Promise.all(copy.keys.map((k) => AsyncStorage.removeItem(k).then(() => true, () => false)));
        look();
        return gone.every(Boolean);
      },
      deleteEdit: async (id) => of.current?.remove(id) ?? true,
      sendAgain: async (id) => {
        const kept = of.current, edit = kept?.shown().find((k) => k.id === id);
        if (!kept || !edit || edit.sending || edit.partner !== partner.current) return false;
        const theirs = live(edit.rec.id), send = sharedEdit(edit.rec, edit.from, theirs);
        if (send.length === 0) return kept.remove(id); // their list says all of it
        const settle = kept.again(id);
        if (!settle) return false;
        const landed = (await Promise.all(send.map((r) => now.current.writes().put(edit.partner, r, theirs)))).every(Boolean);
        if (settle(landed, live(edit.rec.id)) && of.current === kept) setTrouble(true);
        return landed;
      },
      saveAsNote: async (id) => {
        const kept = of.current, edit = kept?.shown().find((k) => k.id === id);
        if (!kept || !edit) return null;
        const recs = now.current.recs();
        // Pressed again after a save that failed, it is the same note.
        const note = noted.current.get(id) ?? asOwnNote(edit.rec, recs, prefsOf(recs, 'suite').clock24 === true);
        if (!note) return 'You have no notes section to save it in.';
        noted.current.set(id, note);
        if (!await now.current.putOwn(note)) return 'It is in your notes, but this device cannot save them, so it stays here too.';
        await kept.remove(id);
        return null;
      },
    };
    return { ...own, forScreens };
  }, []);
  const kept = useMemo<Kept>(() => ({ ...api.forScreens, edits, copies }), [api, edits, copies]);
  return { api, kept, trouble, unsaved };
}

/**
 * What is typed in a field and not saved yet, saved when the field goes without a blur: another note or page opened over
 * it (`left`), or the app closed or put away. `save` is given anew with every draw; `unsaved` says there is something.
 */
export function useSaveOnLeave(id: string | null, unsaved: boolean, save: (left: boolean) => void) {
  const open = useRef<{ id: string; save: (left: boolean) => void } | null>(null);
  if (id !== null && unsaved) open.current = { id, save };
  else if (open.current?.id === id) open.current = null; // saved; one of ANOTHER id is still to be, below
  useEffect(() => () => {
    if (open.current === null || open.current.id !== id) return;
    const leave = open.current.save;
    open.current = null;
    leave(true);
  }, [id]);
  useEffect(() => {
    // Once for what is typed: put away and closed can both be told before the next draw.
    const away = () => {
      const save = open.current?.save;
      open.current = null;
      save?.(false);
    };
    typing.add(away);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'background') away(); });
    const web = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
    if (web) window.addEventListener('pagehide', away);
    return () => {
      typing.delete(away);
      sub.remove();
      if (web) window.removeEventListener('pagehide', away);
    };
  }, []);
}
