/**
 * Manage folders — the suite's manager window: an add row with a green +, each
 * folder with a colour swatch (tap opens the palette as a tray; see
 * SwatchTray — it used to cycle on tap, and this line still said so until
 * 2026-08-12, when the recolour helper it described turned up dead), a pencil that
 * swaps the name for a rename field, and a two-press × (the rideAlong and last
 * folders refuse through core, and the refusal shows). Below, "Default for new
 * items" as folder·section pills. All rules come from core/manage.
 */
import { RING, ringPad } from '../ring';
import { useMemo, useState, type ReactNode } from 'react';
import { Keyboard, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../Typography';
import {
  byRecOrd,
  deleteFolder,
  folderNameTaken,
  keepAll,
  newId,
  ordBetween,
  prefsOf,
  prefsPut,
  renameFolder,
  type Rec,
} from '@calmind/core';
import { useStore } from '../store';
import { themed, APP_PALETTES, APP_PALETTES_SHARED, T } from '../theme';
import { SwatchTray } from './SwatchTray';
import { CircleBtn, ConfirmDelete, Field, noSteal, Pill, Scroll, WebHitSlop } from '../ui';
import { Dropdown } from './Dropdown';
import { ordForMove, useRowDrag } from './rowdrag';

export function FolderManager({ app, onClose, under }: {
  app: 'reminders' | 'notes';
  onClose: () => void;
  /** Drawn under each folder's row, for an app that manages what a folder holds here. */
  under?: (folder: Rec<'folder'>) => ReactNode;
}) {
  const { recs, mutate, shared, sharedRecs, sharedPartner, sharedPartnerLabel } = useStore();
  // The suite's shared recolour: a read-only row per shared folder whose
  // swatch cycles the LIGHTER shared palette — the override is mine, stored
  // in my prefs, and never touches the owner's data.
  const sharedFolders = sharedPartner
    ? sharedRecs.filter((r): r is Rec<'folder'> => r.type === 'folder' && (r.payload.app ?? 'reminders') === app)
    : [];
  const [newName, setNewName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [err, setErr] = useState('');

  const { folders, sectionChoices, defaultSectionId } = useMemo(() => {
    const folders = recs
      .filter((r): r is Rec<'folder'> => r.type === 'folder' && (r.payload.app ?? 'reminders') === app)
      .sort(byRecOrd);
    const sections = recs.filter((r): r is Rec<'section'> => r.type === 'section').sort(byRecOrd);
    return {
      folders,
      sectionChoices: folders.flatMap((f) =>
        sections.filter((x) => x.payload.folderId === f.id).map((x) => ({ sec: x, label: `${f.payload.name} · ${x.payload.name}` })),
      ),
      defaultSectionId: prefsOf(recs, app).defaultSectionId,
    };
  }, [recs, app]);

  const flash = (m: string) => {
    setErr(m);
    setTimeout(() => setErr(''), 3000);
  };

  const drag = useRowDrag(folders.length, (from: number, to: number) => {
    const item = folders[from];
    if (!item) return;
    const ord = ordForMove(folders, from, to);
    mutate((e) => e.put({ ...item, payload: { ...item.payload, ord } }));
  }, { keyOf: (i) => folders[i]?.id ?? null });

  const add = () => {
    const name = newName.trim();
    setNewName('');
    if (!name) return;
    if (folderNameTaken(recs, app, name)) {
      flash('that name is taken');
      return;
    }
    mutate((e) => {
      const last = folders[folders.length - 1];
      keepAll(recs, app, shared).forEach((r) => e.put(r));
      e.put({
        id: newId(), type: 'folder', updated: 0,
        payload: { name, color: pal[folders.length % pal.length]!, ord: ordBetween(last?.payload.ord ?? null, null), app },
      });
    });
  };

  const pal = APP_PALETTES[app];

  /** Keeps the name being typed; every way out of its field but Escape comes here. False when it was refused. */
  const keepName = (): boolean => {
    setRenaming(null);
    const f = folders.find((x) => x.id === renaming);
    if (!f || renameText.trim() === '') return true;
    const res = renameFolder(recs, f.id, renameText);
    if ('error' in res) {
      flash(res.error);
      return false;
    }
    mutate((e) => res.put.forEach((r) => e.put(r)));
    return true;
  };
  /** A refused name keeps the window open, which says why. */
  const leave = () => {
    if (!keepName()) return;
    // A name typed in what `under` draws is kept when its field loses the focus.
    if (renaming === null) Keyboard.dismiss();
    onClose();
  };

  const remove = (f: Rec<'folder'>) => {
    const res = deleteFolder(recs, f.id, shared);
    if ('error' in res) {
      flash(res.error);
      return;
    }
    mutate((e) => res.put.forEach((r) => e.put(r)));
  };

  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <View style={s.backdrop}>
        <Pressable {...noSteal} style={StyleSheet.absoluteFill} onPress={leave} accessibilityLabel="Close folders" />
        <View style={s.card}>
          <Scroll contentContainerStyle={s.scroll}>
            <Text style={s.h2}>Folders</Text>
            <View style={s.addRow}>
              <Field value={newName} onChangeText={setNewName} placeholder="New folder" style={s.addField} onSubmitEditing={add} />
              <CircleBtn glyph="+" label="Add" color={T.accent} size={34} onPress={add} />
            </View>

            {folders.map((f, i) => (
              <View key={f.id}>
                {drag.slot === i && <View style={s.dropLine} />}
                <View testID="mgr-row" ref={drag.registerRow(i)} style={[s.row, drag.dragIdx === i && { opacity: 0.55, transform: [{ translateY: drag.dragDy }] }]}>
                <View testID="grip" {...drag.handleFor(i)} style={s.grip} hitSlop={8}><WebHitSlop /><Text style={s.gripText}>≡</Text></View>
                <SwatchTray testID={`mgr-swatch-${f.payload.name}`} palette={APP_PALETTES[app]} color={f.payload.color} onPick={(hex) => mutate((e) => e.put({ ...f, payload: { ...f.payload, color: hex } }))} />
                {renaming === f.id ? (
                  <Field
                    value={renameText}
                    onChangeText={setRenameText}
                    autoFocus
                    style={s.renameField}
                    onBlur={keepName}
                    onSubmitEditing={keepName}
                  />
                ) : (
                  <Text style={s.rowText}>
                    {f.payload.name}
                    
                  </Text>
                )}
                {!f.payload.rideAlong && (
                  <>
                    <CircleBtn glyph="✎" label="Edit" size={26} onPress={() => {
                      keepName();
                      // A row's own pencil ends its typing, as Enter does.
                      if (renaming !== f.id) { setRenaming(f.id); setRenameText(f.payload.name); }
                    }} />
                    <ConfirmDelete testID="mgr-del" onDelete={() => remove(f)} />
                  </>
                )}
                </View>
                {under?.(f)}
              </View>
            ))}
            {drag.slot === folders.length && <View style={s.dropLine} />}

            {sharedFolders.length > 0 && (
              <>
                <Text style={s.label}>Shared with me</Text>
                {sharedFolders.map((f) => (
                  <View key={f.id} style={s.row}>
                    <SwatchTray testID={`shared-swatch-${f.payload.name}`} palette={APP_PALETTES_SHARED[app]} color={f.payload.color} onPick={(hex) => {
                      const key = `@${sharedPartner}:${f.id}`;
                      const cur = prefsOf(recs, app).sharedColors ?? {};
                      mutate((e) => e.put(prefsPut(recs, app, { sharedColors: { ...cur, [key]: hex } })));
                    }} />
                    <Text style={s.sharedName}>{f.payload.name}</Text>
                    <Text style={s.ownerBadge}>{sharedPartnerLabel}</Text>
                  </View>
                ))}
              </>
            )}

            <Text style={s.label}>Default for new items</Text>
            <Dropdown
              value={defaultSectionId ?? null}
              options={sectionChoices.map((c) => ({ id: c.sec.id, label: c.label }))}
              onPick={(id) => mutate((e) => e.put(prefsPut(recs, app, { defaultSectionId: id })))}
              gold
            />

            <Text style={s.hint}>Deleting a folder keeps its items — they move to the default for new items.</Text>
          </Scroll>
          <View style={s.foot}>
            <Text accessibilityRole="alert" style={s.err}>{err}</Text>
            <Pill label="Done" primary onPress={leave} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = themed(() => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#000a', alignItems: 'center', justifyContent: 'center', padding: 16 },
  card: { width: '100%', maxWidth: 420, maxHeight: '88%', backgroundColor: T.surface, borderWidth: RING, borderColor: T.line, borderRadius: 16 },
  scroll: { padding: 18, gap: 12 },
  h2: { color: T.text, fontSize: 18, fontWeight: '600' },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  addField: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: T.surface2, borderWidth: RING, borderColor: T.lineSoft, borderRadius: 12, paddingHorizontal: ringPad(12), minHeight: 52, marginBottom: 8 },
  grip: { width: 22, alignItems: 'center', justifyContent: 'center' },
  gripText: { color: T.muted, fontSize: 15, userSelect: 'none' },
  dropLine: { height: 2, backgroundColor: T.accent, borderRadius: 1, marginVertical: 1 },
  // minWidth: a name with no spaces wraps too, and leaves the buttons their place.
  rowText: { color: T.text, fontSize: 15, flex: 1, minWidth: 0 },
  renameField: { flex: 1, minWidth: 0, paddingVertical: ringPad(6) },
  sharedName: { color: T.dim, fontSize: 15, flex: 1, minWidth: 0 },
  label: { color: T.dim, fontSize: 13, marginTop: 6 },
  ownerBadge: { color: T.accent, fontSize: 12, fontWeight: '600', backgroundColor: T.accentSoft, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, overflow: 'hidden', marginLeft: 'auto' },
  hint: { color: T.muted, fontSize: 13, lineHeight: 18, marginTop: 10 },
  // Always in sight, however many rows are scrolled above it.
  foot: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, paddingVertical: 12, borderTopWidth: 1, borderTopColor: T.lineSoft },
  err: { flex: 1, color: T.danger, fontSize: 13 },
}));
