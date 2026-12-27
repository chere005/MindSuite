/**
 * The wide Notes pane's resting card: Recently edited, the five notes of the
 * list written last (core's recentNotes), with when each was. WideShell stacks
 * it under the Add card (panecards.ts); it stays while a note is open, whose
 * row is marked. A click opens the note through the screen's own open
 * (opennote.ts).
 *
 * The card is memoised on what it shows, not on the store's records: the open
 * note is written on every keystroke. Which note is open is the rows' own
 * business, so opening one redraws two rows and nothing else.
 */
import { useEffect, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../Typography';
import { recentNotes, writtenLabel, type AnyRec, type Rec } from '@calmind/core';
import { themed, T } from '../theme';
import { Scroll } from '../ui';
import { PageGlyph } from './KindIcons';
import { PaneCard } from './PaneCard';
import { openNote, publishOpenNote, useOpenNoteId } from './opennote';
import { setRestingPane, type RestingPane } from './restpane';

type Row = { id: string; title: string; color: string; when: string };

/**
 * Hands WideShell the Notes' resting card while `on` (the pane sits beside the
 * main one), and tells the rest of the wide layout which note is open and how
 * to open another. Called above the screen's early returns: the card and the
 * open note belong to all of them.
 */
export function useNotesPane({ on, recs, folders, today, openId, onOpen }: {
  on: boolean;
  recs: readonly AnyRec[];
  /** The folders the list is showing. */
  folders: readonly Rec<'folder'>[];
  today: string;
  openId: string | null;
  onOpen: (id: string) => void;
}) {
  // The screen's handler is a new closure every render.
  const open = useRef(onOpen);
  open.current = onOpen;
  useEffect(() => { publishOpenNote(openId, (id) => open.current(id)); }, [openId]);
  useEffect(() => () => publishOpenNote(null, null), []);

  const shown = useMemo(() => {
    if (!on) return null;
    const folderOf = new Map(recs.flatMap((r) => (r.type === 'section' ? [[r.id, r.payload.folderId] as const] : [])));
    const colorOf = new Map(folders.map((f) => [f.id, f.payload.color]));
    return JSON.stringify(recentNotes(recs, folders.map((f) => f.id)).map((n): Row => ({
      id: n.id,
      title: n.payload.title.trim() || 'Untitled',
      color: colorOf.get(folderOf.get(n.payload.sectionId) ?? '') ?? T.folderBlue,
      when: writtenLabel(n.updated, today),
    })));
  }, [on, recs, folders, today]);
  const pane = useMemo<RestingPane | null>(() => {
    if (shown === null) return null;
    const rows = JSON.parse(shown) as Row[];
    return {
      section: 'notes',
      card: rows.length > 0 ? (
        <PaneCard
          resting
          testID="notes-pane-recent"
          headProps={{ testID: 'notes-pane-recent-head' }}
          header={<>
            <PageGlyph color={T.accent} size={16} />
            <Text accessibilityRole="header" style={s.title}>Recently edited</Text>
          </>}
        >
          {(onContent) => (
            <Scroll style={s.scroll} contentContainerStyle={s.inner} onContentSizeChange={(_w: number, h: number) => onContent(h)}>
              {rows.map((r) => <RecentRow key={r.id} {...r} />)}
            </Scroll>
          )}
        </PaneCard>
      ) : null,
    };
  }, [shown]);
  useEffect(() => { setRestingPane(pane); }, [pane]);
  useEffect(() => () => setRestingPane(null), []);
}

function RecentRow({ id, title, color, when }: Row) {
  const open = useOpenNoteId() === id;
  return (
    <Pressable
      testID="notes-pane-row"
      accessibilityRole="button"
      aria-current={open ? 'true' : undefined}
      onPress={() => openNote(id)}
      style={[s.row, open && s.rowOpen]}
    >
      <View style={[s.dot, { backgroundColor: color }]} />
      <Text numberOfLines={1} style={[s.rowText, open && s.rowTextOpen]}>{title}</Text>
      <Text style={s.when}>{when}</Text>
    </Pressable>
  );
}

const s = themed(() => StyleSheet.create({
  title: { color: T.text, fontSize: 15, fontWeight: '500' },
  scroll: { flexGrow: 0, flexShrink: 1 },
  // The rows' words start on the header icon's line; the open row's fill reaches 8 past them.
  inner: { padding: 6 },
  // The focus ring goes inside: the rows touch.
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 34, paddingHorizontal: 8, borderRadius: 8, outlineOffset: -2 },
  rowOpen: { backgroundColor: T.accentSoft },
  dot: { width: 10, height: 10, borderRadius: 5 },
  rowText: { color: T.text, fontSize: 15, flex: 1 },
  rowTextOpen: { fontWeight: '600' },
  when: { color: T.dim, fontSize: 13 },
}));
