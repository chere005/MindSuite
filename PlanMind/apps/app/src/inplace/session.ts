/**
 * The one item of a panel that is being edited where it stands (the owner, 2026-10-31: no window for editing content).
 *
 * A panel keeps one `Edits` for all its sections. `current` is the open edit; the markup of its row is drawn from it, so a
 * redraw of the panel (the other person's change, a finished write) never takes the field down. Opening another item puts the
 * first one away: what it holds that was not saved waits in `kept` and comes back when that item is opened again; a new item's
 * words wait in `fresh` and are open again on their own page as soon as nothing else is. Both survive the app being closed
 * (`held` and `take`, unsent/keeper.ts). Nothing here touches the DOM, the clock or browser storage.
 */
export type Fields = Record<string, string | number>;

export type Session<D extends Fields, M> = {
  /** Names the item: 'todo:<id>', 'priority:<id>', 'priority:new:<list>:<line>', 'event:<id>', 'event:new'. A new item has no stored record yet. */
  readonly key: string;
  /** What the section needs to save it: owners, revision, the id a new item will get. */
  meta: M;
  /** The fields as the record has them (or empty, for a new item). */
  readonly base: D;
  /** What the fields hold now. */
  draft: D;
  /** Why the last save did not happen. Shown in the row. */
  error: string;
  /** Delete was pressed once: its icon is red until the second press, the focus leaving it or a few seconds. */
  confirm: boolean;
  /** Take the keyboard focus into the text field the next time the row is drawn. */
  focus: boolean;
  /** The last save was refused as stale and the page says so: the text typed is kept and the next save goes over the newer version. */
  stale: boolean;
  /** The last save was refused as stale and the page has not been drawn saying so yet (`told`): a save made now is one more ordinary save, never one over a version the person has not heard of. */
  refused: boolean;
  /** The draft came back from an earlier opening and differs from what is stored. */
  restored: boolean;
  /** A write for this row is in flight; the field is read-only until it ends. */
  saving: boolean;
  /** The page the item was opened on (a day, a week). */
  readonly scope: string;
  /** Saves what the row holds as the focus leaving it would (the section sets it when the row is drawn). Opening another item calls it. */
  release?: () => void;
};

/** The message of `s` is on the page now (called after a draw): from here a save of a refused edit goes over the newer version. */
export function told(s: { error: string; refused: boolean; stale: boolean } | null | undefined) {
  if (s?.refused && s.error) { s.refused = false; s.stale = true; }
}

export const sameFields = (a: Fields, b: Fields) => Object.keys({ ...a, ...b }).every(name => a[name] === b[name]);

/** The item changed elsewhere and nothing was changed here since it was opened: saving would only undo the other person's change. */
export const untouched = (s: { draft: Fields; base: Fields; meta: { revision: number } }, now: { revision: number }) => now.revision !== s.meta.revision && sameFields(s.draft, s.base);

/**
 * What an add box holds after a write that sent `sent` (trimmed) from it: nothing when it still holds just that, and what was typed
 * after it while the write ran otherwise ("Buy milk" sent, "Buy milkEggs" now: "Eggs"). Text the sent words are no longer at the start of stays whole.
 */
export function unsentRest(current: string, sent: string): string {
  const lead = current.length - current.trimStart().length;
  const rest = current.startsWith(sent, lead) ? current.slice(lead + sent.length) : current;
  return rest.trim() === '' ? '' : rest;
}

/** An unsaved edit as it is kept: what it takes to open it again. */
export type Held<D extends Fields, M> = { key: string; scope: string; meta: M; base: D; draft: D };
const isNew = (key: string) => key.includes(':new');
const wordsOf = (d: Fields) => String(d.text ?? '').trim();
/** Words as a message quotes them: one line, cut short (they are whole in their field). */
export const quote = (text: string) => { const line = text.trim().replace(/\s+/g, ' '); return `“${line.length > 40 ? `${line.slice(0, 39)}…` : line}”`; };
export const goneMessage = (text: string) => `The item was deleted on another device. ${quote(text)} is a new one now: Enter adds it, Escape drops it.`;
/** Said of a kept edit whose item someone else changed in the same field meanwhile. */
export const MOVED_ON = 'This changed on another device after you typed. Enter saves yours over it, Escape keeps theirs.';

export function createEdits<D extends Fields, M>() {
  let current: Session<D, M> | null = null;
  /** Unsaved drafts of stored items that were put away. */
  const kept = new Map<string, Held<D, M>>();
  /** New items put away with words in them that were not saved: each is open again when its page shows and nothing else is being edited. */
  const fresh: Held<D, M>[] = [];
  /** Rows left while their write runs: until it is answered their words are only here. */
  const sending = new Set<Session<D, M>>();
  /** Where the keyboard focus goes after the redraw that follows a save or Escape: the key of an item's button. */
  let back: string | null = null;
  /** Which page of the panel the edit belongs to (a day, a week); another page puts it away. */
  let scope = '';
  /** Whether an edit holds something to lose: a stored item that differs from its record, a new one with words in it. */
  const worth = (s: Held<D, M>) => isNew(s.key) ? String((s.draft as Fields).text ?? '').trim() !== '' : !sameFields(s.draft, s.base);
  const copy = ({ key, scope, meta, base, draft }: Held<D, M>): Held<D, M> => ({ key, scope, meta, base: { ...base }, draft: { ...draft } });
  const put = (s: Held<D, M>) => { if (isNew(s.key)) { fresh.push(copy(s)); } else { kept.set(s.key, copy(s)); } };
  const session = (h: Held<D, M>, restored: boolean, focus: boolean): Session<D, M> => ({ ...h, error: '', confirm: false, focus, stale: false, refused: false, restored, saving: false });

  function leave() {
    const s = current;
    current = null;
    if (!s) { return; }
    // A row whose write is in flight settles itself (a failure puts its draft away: `keep`).
    if (s.saving) { sending.add(s); } else if (worth(s)) { put(s); }
  }
  const forget = (s: Session<D, M>) => { sending.delete(s); if (!isNew(s.key)) { kept.delete(s.key); } };
  const all = () => [...kept.values(), ...fresh, ...[...sending, ...(current ? [current] : [])].filter(worth)];

  return {
    get current() { return current; },
    /** Whether any edit, on the page or put away (its save was refused or failed after the row was left), holds words that were never saved. */
    get unsent() { return all().length > 0; },
    /** The panel shows this page: whatever was open on another is put away, and a new item left unsaved on this one is open again. */
    page(next: string) {
      if (next !== scope) { scope = next; leave(); }
      const at = current ? -1 : fresh.findIndex(h => h.scope === scope);
      if (at >= 0) { current = session(fresh.splice(at, 1)[0]!, true, false); }
    },
    /** Another person signed in on this device: nothing of the last one stays. */
    clear() { current = null; back = null; scope = ''; kept.clear(); fresh.length = 0; sending.clear(); },
    /** Every unsaved edit, for the keeper. */
    held(): Held<D, M>[] { return all().map(copy); },
    /** An edit kept from an earlier run. False when other words wait for the same item (nothing is replaced). */
    take(h: Held<D, M>): boolean {
      if (!worth(h)) { return true; }
      const same = (o: Held<D, M>) => o.key === h.key && sameFields(o.draft, h.draft);
      if (all().some(same)) { return true; }
      if (!isNew(h.key) && (kept.has(h.key) || current?.key === h.key)) { return false; }
      put(h);
      return true;
    },
    /** Opening another item is the focus leaving the open one: it is saved (an empty new one is dropped), then put away; its kept draft comes back. */
    open(key: string, base: D, meta: M): Session<D, M> {
      current?.release?.();
      leave();
      const was = kept.get(key);
      kept.delete(key);
      // Only what the person changed comes back: a field they left alone reads as the item does now.
      const draft: D = { ...base };
      let clash = false;
      for (const name of was ? Object.keys(base) as (keyof D & string)[] : []) {
        if (was!.draft[name] === was!.base[name]) { continue; }
        draft[name] = was!.draft[name];
        if (base[name] !== was!.base[name] && base[name] !== draft[name]) { clash = true; }
      }
      current = session({ key, scope, meta, base, draft }, !!was && !sameFields(draft, base), true);
      // Someone changed the same field since: the page says so before a save can go over it, as after a refused save. Until then it expects the version typed on.
      if (clash) {
        current.refused = true; current.error = MOVED_ON;
        const before = (was!.meta as { revision?: number }).revision;
        if (before !== undefined) { current.meta = { ...meta, revision: before }; }
      }
      return current;
    },
    /** Done with `key` (saved, cancelled or deleted): its kept draft goes too. `focusKey` is where the keyboard goes next. */
    close(key: string, focusKey?: string) {
      if (current?.key === key) { current = null; }
      kept.delete(key);
      back = focusKey ?? null;
    },
    /** A save that failed after the row was put away: the text typed waits for the next opening. */
    keep(s: Session<D, M>) { sending.delete(s); if (current !== s && worth(s)) { put(s); } },
    /**
     * The item of `s` was deleted elsewhere: the edit ends, and words typed into it wait as the new item `anew` makes of them. Returns that one, or null
     * when there was nothing to keep.
     */
    gone(s: Held<D, M>, anew: (h: Held<D, M>) => Held<D, M>): Held<D, M> | null {
      if (current && (current === s || current.key === s.key && !isNew(s.key))) { current = null; }
      sending.delete(s as Session<D, M>); kept.delete(s.key);
      const at = fresh.indexOf(s); if (at >= 0) { fresh.splice(at, 1); }
      if (wordsOf(s.draft) === '' || (!isNew(s.key) && wordsOf(s.draft) === wordsOf(s.base))) { return null; }
      const next = anew(copy(s));
      fresh.push(next);
      return next;
    },
    /** Every edit, open or put away, whose item `lost` says is no more (one whose write is in flight waits for its answer). */
    sweep(lost: (h: Held<D, M>) => boolean, anew: (h: Held<D, M>) => Held<D, M>): Held<D, M>[] {
      return [...kept.values(), ...fresh, ...(current && !current.saving ? [current] : [])].filter(lost).map(h => this.gone(h, anew)).filter(h => h !== null);
    },
    /** Takes the key the focus should go to, once. */
    takeBack(): string | null { const key = back; back = null; return key; },
    /** The row was left while its write ran and the write went through: the draft is not needed. */
    forget,
    /** Puts away the open edit when its item is not on the page any more (another list chosen, the record gone). */
    prune(visible: (key: string) => boolean) { if (current && !isNew(current.key) && !visible(current.key)) { leave(); } },
  };
}
export type Edits<D extends Fields, M> = ReturnType<typeof createEdits<D, M>>;
