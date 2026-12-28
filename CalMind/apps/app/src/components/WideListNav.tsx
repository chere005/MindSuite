/**
 * The navigator of a page of folders and sections (Reminders, Notes): what the
 * list beside it shows, to jump around in. Folding here folds nothing in the
 * list. On Notes a section also opens to its notes; it starts closed, and
 * opens for the note on screen.
 */
import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import type { NavFolder, NavNote, NavSection } from '@calmind/core';
import { T } from '../theme';
import { ChefHatGlyph } from './KindIcons';
import { jumpTo, useHoldsCurrent, useIsCurrentSection, useKeptIds } from './navpane';
import { openNote, useOpenNoteId } from './opennote';
import { NavHeading, NavList, NavRow } from './WideNavRows';

/** `from` of the recipes MealMind keeps, marked with its hat as in the list. */
export const FROM_CHEF = 'MealMind';

export function WideListNav({ section, folders }: { section: 'reminders' | 'notes'; folders: readonly NavFolder[] }) {
  const [shut, setShut] = useKeptIds(`calmind.navFolded.${section}`);
  const [opened, setOpened] = useKeptIds(`calmind.navOpened.${section}`);
  const note = useOpenNoteId();
  // The open note's place: shown when the note opens or moves, and the reader's to fold after that.
  const folder = note === null ? undefined : folders.find((f) => f.sections.some((x) => x.notes.some((n) => n.key === note)));
  const home = folder?.sections.find((x) => x.notes.some((n) => n.key === note));
  useEffect(() => {
    if (!folder || !home) return;
    setShut(folder.key, false);
    setOpened(home.key, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note, folder?.key, home?.key]);
  return (
    <NavList section={section} style={s.list}>
      {folders.map((f) => (
        <View key={f.key} style={s.folder}>
          <FolderHeading folder={f} note={note}
            fold={{ open: !shut.has(f.key), onPress: () => setShut(f.key, !shut.has(f.key)) }} />
          {!shut.has(f.key) && f.sections.map((x) => (
            <React.Fragment key={x.key}>
              <SectionRow section={x} folder={f.key} reading={note !== null}
                fold={x.notes.length > 0 ? { open: opened.has(x.key), onPress: () => setOpened(x.key, !opened.has(x.key)) } : undefined} />
              {opened.has(x.key) && x.notes.map((n) => <NoteRow key={n.key} note={n} on={n.key === note} />)}
            </React.Fragment>
          ))}
        </View>
      ))}
    </NavList>
  );
}

/** Folded, it stands for what is in it: highlighted while the open note, or with none open the section in view, is one of its own. */
function FolderHeading({ folder: f, note, fold }: { folder: NavFolder; note: string | null; fold: { open: boolean; onPress: () => void } }) {
  const inView = useHoldsCurrent(f.sections);
  const holds = note === null ? inView : f.sections.some((x) => x.notes.some((n) => n.key === note));
  return (
    <NavHeading
      name={f.name} color={f.color} edge={f.count} from={f.from} on={holds && !fold.open}
      mark={f.from === FROM_CHEF ? <View accessibilityLabel="From MealMind"><ChefHatGlyph color={T.gold} size={14} /></View> : undefined}
      fold={fold}
      onPress={() => jumpTo({ key: f.key, folder: f.key })}
    />
  );
}

/** Highlighted while it is the one in view; with a note open there is no list, and the note's row is the one. */
function SectionRow({ section, folder, reading, fold }: {
  section: NavSection; folder: string; reading: boolean; fold: React.ComponentProps<typeof NavRow>['fold'];
}) {
  const inView = useIsCurrentSection(section.key);
  return <NavRow testID="nav-section" label={section.name} edge={section.count} on={inView && !reading} {...(fold ? { fold } : {})}
    onPress={() => jumpTo({ key: section.key, folder })} />;
}

const NoteRow = React.memo(function NoteRow({ note, on }: { note: NavNote; on: boolean }) {
  return <NavRow testID="nav-note" level={2} label={note.title} on={on} onPress={() => openNote(note.key)} />;
}, (a, b) => a.on === b.on && a.note.key === b.note.key && a.note.title === b.note.title);

const s = StyleSheet.create({
  list: { gap: 6 },
  folder: { gap: 2 },
});
