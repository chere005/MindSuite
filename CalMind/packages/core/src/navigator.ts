/**
 * The wide layout's sidebar navigator for Reminders and Notes (the owner,
 * 2026-12-27): the folders and sections the list beside it is showing, with
 * their counts, and which section of the list is in view.
 *
 * It never decides what is shown. That is the rainbow menu's choice, and the
 * list has already read it; the navigator takes the same answer, so a hidden
 * folder is in neither.
 */
import type { AnyRec, Rec } from './types';
import { byRecOrd } from './order';

export type NavNote = { key: string; title: string };
export type NavSection = { key: string; name: string; count: number; notes: NavNote[] };
export type NavFolder = {
  key: string;
  name: string;
  color: string;
  /** Open reminders, or notes, in all its sections. */
  count: number;
  /** Whose folder it is, when it is not mine. */
  from?: string;
  sections: NavSection[];
};

/** What the rainbow menu's choice puts on the page (FolderPick's useFolderView). */
export type ShownFolders = {
  view: string;
  visible: readonly Rec<'folder'>[];
  sharedFolders: readonly Rec<'folder'>[];
  visibleShared: readonly Rec<'folder'>[];
  sharedPartner: string | null;
  sharedView: string | null;
};

/** My folders on the page, and the partner's: theirs stand under mine on All, or one of them stands alone. */
export function listedFolders(v: ShownFolders): { mine: readonly Rec<'folder'>[]; partner: readonly Rec<'folder'>[] } {
  if (v.sharedView && v.sharedPartner) {
    return { mine: [], partner: v.sharedFolders.filter((f) => `@${v.sharedPartner}:${f.id}` === v.sharedView) };
  }
  return { mine: v.visible, partner: v.view === 'all' && v.sharedPartner ? v.visibleShared : [] };
}

/** `prefix` goes before every id of a store that is not mine ("sh:"), so its keys never meet mine. */
export type NavSource = { recs: readonly AnyRec[]; folders: readonly Rec<'folder'>[]; prefix?: string; from?: string | undefined };

/**
 * The navigator's folders, in the list's order. An item counts where its
 * section is, as the list files it: open reminders, or every note.
 */
export function navFolders(kind: 'reminder' | 'note', sources: readonly NavSource[]): NavFolder[] {
  return sources.flatMap(({ recs, folders, prefix = '', from }) => {
    if (folders.length === 0) return [];
    const sections = recs.filter((r): r is Rec<'section'> => r.type === 'section' && !r.deleted).sort(byRecOrd);
    const counts = new Map<string, number>();
    const notes = new Map<string, Rec<'note'>[]>();
    for (const r of recs) {
      if (r.type !== kind || r.deleted || (r.type === 'reminder' && r.payload.done)) continue;
      const sid = (r as Rec<'reminder'> | Rec<'note'>).payload.sectionId;
      counts.set(sid, (counts.get(sid) ?? 0) + 1);
      if (r.type !== 'note') continue;
      const held = notes.get(sid);
      if (held) held.push(r); else notes.set(sid, [r]);
    }
    return folders.map((f): NavFolder => {
      const inside = sections.filter((x) => x.payload.folderId === f.id).map((x): NavSection => ({
        key: prefix + x.id,
        name: x.payload.name,
        count: counts.get(x.id) ?? 0,
        notes: (notes.get(x.id) ?? []).sort(byRecOrd).map((n) => ({ key: prefix + n.id, title: n.payload.title.trim() || 'Untitled' })),
      }));
      return {
        key: prefix + f.id, name: f.payload.name, color: f.payload.color,
        count: inside.reduce((n, x) => n + x.count, 0), sections: inside, ...(from ? { from } : {}),
      };
    });
  });
}

/** Where a jump leaves its target: this far under the list's top edge. */
export const JUMP_GAP = 10;
/** A section is in view once its top is this near the list's top edge. More than JUMP_GAP, less than the shortest section and it. */
export const VIEW_LINE = 40;

/**
 * The section in view: the last whose top has reached the line, or the first
 * while none has. `tops` are in the list's order, measured in its content;
 * `offset` is how far it is scrolled.
 */
export function sectionInView(tops: readonly { key: string; top: number }[], offset: number): string | null {
  let at = tops[0]?.key ?? null;
  for (const t of tops) if (t.top <= offset + VIEW_LINE) at = t.key;
  return at;
}

/** How far to scroll to bring `top` under the list's top edge: as far as the list goes, for a target near its end. */
export function jumpOffset({ top, view, content }: { top: number; view: number; content: number }): number {
  return Math.max(0, Math.min(top - JUMP_GAP, content - view));
}
