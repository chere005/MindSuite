/**
 * "Manage folders…" with each folder's sections nested under it: rename, add,
 * delete, and drag to reorder or into another folder. The window and the folder
 * rows are the shared FolderManager; this fills the space under each row.
 */
import { RING, ringPad } from '../ring';
import { useRef, useState, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../Typography';
import { deleteSection, moveSectionEmptyingFolder, newId, renameSection, type AnyRec, type Rec } from '@calmind/core';
import { useStore } from '../store';
import { themed, T } from '../theme';
import { CircleBtn, ConfirmDelete, Field, Pill, WebHitSlop } from '../ui';
import { dropSection, endOfFolder, folderSections, hasSubLevel, newSection } from '../sectionflows';
import { FolderManager } from './FolderManager';
import { useSectionDrag } from './sectiondrag';

export function RecipeFolderManager({ app, onClose }: { app: 'reminders' | 'notes'; onClose: () => void }) {
  const under = useFolderSections();
  return <FolderManager app={app} onClose={onClose} {...(app === 'notes' ? { under } : {})} />;
}

function useFolderSections(): (folder: Rec<'folder'>) => ReactNode {
  const { recs, mutate, shared } = useStore();
  const [adding, setAdding] = useState<string | null>(null);
  const [addText, setAddText] = useState('');
  // Enter and the blur that follows it both commit; only the first may add.
  const pendingAdd = useRef<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [err, setErr] = useState<{ folderId: string; text: string } | null>(null);
  const [ask, setAsk] = useState<{ sectionId: string; folderId: string; destFolderId: string; before: string | null } | null>(null);

  const flash = (folderId: string, text: string) => {
    setErr({ folderId, text });
    setTimeout(() => setErr(null), 3000);
  };
  const write = (put: AnyRec[]) => mutate((e) => put.forEach((r) => e.put(r)));

  const drag = useSectionDrag((sectionId, slot) => {
    const from = recs.find((r): r is Rec<'section'> => r.type === 'section' && r.id === sectionId);
    if (!from) return;
    const { before, result } = dropSection(recs, sectionId, slot);
    if (!('error' in result)) { write(result.put); return; }
    if (result.error === 'a folder keeps its last section') {
      setAsk({ sectionId, folderId: from.payload.folderId, destFolderId: slot.folderId, before });
    } else {
      flash(slot.folderId, result.error);
    }
  });

  const commitAdd = () => {
    const folderId = pendingAdd.current;
    if (!folderId) return;
    pendingAdd.current = null;
    setAdding(null);
    setAddText('');
    const made = newSection(recs, folderId, addText, newId());
    if (!made) return;
    if ('error' in made) flash(folderId, made.error);
    else write([made]);
  };

  const commitRename = (sec: Rec<'section'>) => {
    setRenaming(null);
    const res = renameSection(recs, sec.id, renameText);
    if ('error' in res) {
      if (renameText.trim() !== '' && renameText.trim() !== sec.payload.name) flash(sec.payload.folderId, res.error);
      return;
    }
    write(res.put);
  };

  return (folder) => {
    const all = folderSections(recs, folder.id);
    const shown = hasSubLevel(all) ? all : [];
    const name = folder.payload.name;
    const end = endOfFolder(folder.id);
    const line = (lit: boolean) => lit && <View style={s.dropLine} />;
    return (
      <View style={s.block} testID={`mgr-sections-${name}`}>
        {shown.map((sec) => (
          <View key={sec.id}>
            {line(drag.lineKey === `before:${sec.id}`)}
            <View
              testID={`mgr-sec-${sec.payload.name}`}
              ref={drag.registerHeader(sec.id, folder.id)}
              style={[s.row, drag.dragging === sec.id && { opacity: 0.55 }]}
            >
              <View testID={`mgr-secgrip-${sec.payload.name}`} {...drag.gripFor(sec.id)} style={s.grip} hitSlop={8}>
                <WebHitSlop />
                <Text style={s.gripText}>≡</Text>
              </View>
              {renaming === sec.id ? (
                <Field
                  testID="mgr-secrename"
                  value={renameText}
                  onChangeText={setRenameText}
                  autoFocus
                  style={s.field}
                  onBlur={() => commitRename(sec)}
                  onSubmitEditing={() => commitRename(sec)}
                />
              ) : (
                <Text step="body" style={s.name} numberOfLines={1}>{sec.payload.name}</Text>
              )}
              <CircleBtn testID={`mgr-secedit-${sec.payload.name}`} glyph="✎" label="Edit" size={26} onPress={() => { setRenaming(sec.id); setRenameText(sec.payload.name); }} />
              {/* A folder keeps its last section, so it has no × (as on the recipe list). */}
              {all.length > 1 ? (
                <ConfirmDelete
                  testID={`mgr-secdel-${sec.payload.name}`}
                  onDelete={() => {
                    const res = deleteSection(recs, sec.id);
                    if ('error' in res) flash(folder.id, res.error);
                    else write(res.put);
                  }}
                />
              ) : (
                <View style={s.noDelete} />
              )}
            </View>
          </View>
        ))}
        {line(drag.lineKey === `before:${end}` || drag.lineKey === `end:${folder.id}`)}
        <View ref={drag.registerHeader(end, folder.id)} collapsable={false}>
          {adding === folder.id ? (
            <Field
              testID="mgr-secnew"
              value={addText}
              onChangeText={setAddText}
              placeholder="New section"
              autoFocus
              style={s.newField}
              onBlur={commitAdd}
              onSubmitEditing={commitAdd}
            />
          ) : (
            <Pressable
              testID={`mgr-secadd-${name}`}
              accessibilityRole="button"
              accessibilityLabel={`Add section to ${name}`}
              onPress={() => { pendingAdd.current = folder.id; setAddText(''); setAdding(folder.id); }}
              style={s.add}
            >
              <Text style={s.addText}>+ Add section</Text>
            </Pressable>
          )}
        </View>
        {err?.folderId === folder.id && <Text style={s.err}>{err.text}</Text>}
        {ask?.folderId === folder.id && (
          <Modal transparent animationType="fade" onRequestClose={() => setAsk(null)}>
            <Pressable style={s.askBackdrop} onPress={() => setAsk(null)}>
              <Pressable style={s.askCard} onPress={() => {}}>
                <Text style={s.askText}>That's the folder's last section — move it and delete the emptied folder?</Text>
                <View style={s.askRow}>
                  <Pill label="Cancel" onPress={() => setAsk(null)} />
                  <Pill
                    testID="mgr-secmove"
                    label="Move & delete"
                    primary
                    onPress={() => {
                      const res = moveSectionEmptyingFolder(recs, ask.sectionId, ask.destFolderId, ask.before, shared);
                      setAsk(null);
                      if ('error' in res) flash(folder.id, res.error);
                      else write(res.put);
                    }}
                  />
                </View>
              </Pressable>
            </Pressable>
          </Modal>
        )}
      </View>
    );
  };
}

const s = themed(() => StyleSheet.create({
  // In from the folder's row, whose right edge (and so its buttons) these keep.
  block: { marginLeft: 32, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: RING, borderColor: T.lineSoft, borderRadius: 10, paddingHorizontal: ringPad(12), height: 42, marginBottom: 6 },
  grip: { width: 22, alignItems: 'center', justifyContent: 'center' },
  gripText: { color: T.muted, fontSize: 15, userSelect: 'none' },
  name: { color: T.gold, fontSize: 14, fontWeight: '600', flex: 1, minWidth: 0 },
  field: { flex: 1, paddingVertical: 4, fontSize: 14 },
  noDelete: { width: 26 },
  add: { alignSelf: 'flex-start', paddingVertical: 4, paddingHorizontal: 12 },
  addText: { color: T.accent, fontSize: 13, fontWeight: '600' },
  newField: { paddingVertical: 6, fontSize: 14 },
  dropLine: { height: 2, backgroundColor: T.accent, borderRadius: 1, marginVertical: 1 },
  err: { color: T.danger, fontSize: 13, paddingHorizontal: 12, paddingTop: 4 },
  askBackdrop: { flex: 1, backgroundColor: '#000a', alignItems: 'center', justifyContent: 'center', padding: 24 },
  askCard: { width: '100%', maxWidth: 360, backgroundColor: T.surface, borderWidth: RING, borderColor: T.line, borderRadius: 16, padding: ringPad(20), gap: 14 },
  askText: { color: T.text, fontSize: 15, lineHeight: 22 },
  askRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
}));
