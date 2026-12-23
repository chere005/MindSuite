/**
 * The folder picker — the suite's round colour button by the username,
 * dropping a menu grouped like prod's: All at the top, every folder with a
 * show/hide checkbox, "Manage folders" as the last row. Tapping a ROW opens
 * that folder; tapping the BOX toggles it in the All view and lands on All
 * (the ticks describe the All canvas). View + hidden live in the synced pref
 * record, so the choice follows the account across devices.
 */
import { RING, ringPad } from '../ring';
import { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../Typography';
import { byRecOrd, prefsOf, prefsPut, type Rec } from '@calmind/core';
import { useStore } from '../store';
import { themed, T } from '../theme';
import { pickHit, Scroll, WebHitSlop } from '../ui';
import { RecipeFolderManager } from './RecipeFolderManager';
import { PieDot } from './PieDot';

export type FolderView = {
  sharedFolders: Rec<'folder'>[];
  hiddenShared: string[];
  visibleShared: Rec<'folder'>[];
  sharedPartner: string | null;
  sharedView: string | null; view: string; hidden: string[]; folders: Rec<'folder'>[]; visible: Rec<'folder'>[] };

/** The screens' read model: current view, and the folders it puts on screen. */
export function useFolderView(app: 'reminders' | 'notes'): FolderView {
  const { recs, sharedRecs, sharedPartner } = useStore();
  return useMemo(() => {
    // The shopping list is a reminders folder wearing the `shopping` flag, and
    // it has its own tab. Excluded HERE rather than in each screen, because
    // this hook feeds the Reminders list AND its folder picker AND the manage
    // sheet — leaving it in meant the list you shop from also appeared as an
    // ordinary reminders folder you could hide, rename or delete.
    const folders = recs
      .filter((r): r is Rec<'folder'> => r.type === 'folder' && (r.payload.app ?? 'reminders') === app && !r.payload.shopping)
      .sort(byRecOrd);
    const prefs = prefsOf(recs, app);
    const ids = new Set(folders.map((f) => f.id));
    // The partner's shared folders ride along as @partner:folderId views.
    const sharedFolders = sharedPartner
      ? sharedRecs
          .filter((r): r is Rec<'folder'> => r.type === 'folder' && (r.payload.app ?? 'reminders') === app)
          .sort(byRecOrd)
      : [];
    const sharedKey = (fid: string) => `@${sharedPartner}:${fid}`;
    const sharedView =
      prefs.lastView?.startsWith('@') && sharedFolders.some((f) => sharedKey(f.id) === prefs.lastView)
        ? prefs.lastView
        : null;
    const view = sharedView ?? (prefs.lastView && ids.has(prefs.lastView) ? prefs.lastView : 'all');
    const hidden = (prefs.hidden ?? []).filter((id) => ids.has(id));
    const visible = view === 'all' ? folders.filter((f) => !hidden.includes(f.id)) : folders.filter((f) => f.id === view);
    const hiddenShared = (prefs.hiddenShared ?? []).filter((id) => sharedFolders.some((f) => f.id === id));
    const visibleShared = sharedFolders.filter((f) => !hiddenShared.includes(f.id));
    return { view, hidden, folders, visible, sharedFolders, hiddenShared, visibleShared, sharedPartner, sharedView };
  }, [recs, sharedRecs, sharedPartner, app]);
}

/**
 * The picker's FACE, on its own — one folder shows its colour, several show
 * the pie, everything on shows the rainbow. It reads the one `useFolderView`,
 * so the selection logic is not duplicated to draw it.
 *
 * (From 2026-09-16 the picker was a row in the username menu, MealMind's only;
 * since 2026-11-21 it is the bar's ring again, as in every suite app.)
 */
export function FolderDot({ app, size = 14 }: { app: 'reminders' | 'notes'; size?: number }) {
  const { view, hidden, folders, visible, hiddenShared } = useFolderView(app);
  const active = folders.find((f) => f.id === view);
  return (
    <PieDot
      rainbow={!active && hidden.length === 0 && hiddenShared.length === 0}
      colors={active ? [active.payload.color] : visible.map((f) => f.payload.color)}
      size={size}
    />
  );
}

export function FolderPick({ app, open: openProp, onClose, button = true }: {
  app: 'reminders' | 'notes';
  /**
   * Driven from OUTSIDE instead of by a button of its own. Leave both off and
   * it behaves as it always did: the bar's ring opens it.
   */
  open?: boolean | undefined;
  onClose?: (() => void) | undefined;
  /** Draw the ringed dot that opens it. False when the menu opens it. */
  button?: boolean;
}) {
  const { recs, mutate, sharedPartnerLabel } = useStore();
  const { view, hidden, folders, sharedFolders, hiddenShared, sharedPartner, sharedView } = useFolderView(app);
  const [selfOpen, setSelfOpen] = useState(false);
  const [manage, setManage] = useState(false);
  // Controlled when a parent passes `open`, uncontrolled otherwise — and the
  // close path has to satisfy BOTH, because the menu's copy owns the flag
  // while its own button's copy owns the state.
  const open = openProp ?? selfOpen;
  const setOpen = (next: boolean) => {
    setSelfOpen(next);
    if (!next) onClose?.();
  };

  const setPrefs = (next: Parameters<typeof prefsPut>[2]) => mutate((e) => e.put(prefsPut(recs, app, next)));

  return (
    <>
      {button && (
        <Pressable testID={`pick-${app}`} accessibilityRole="button" accessibilityLabel="Choose folders" style={pickHit} onPress={() => setOpen(true)} hitSlop={8}>
          <FolderDot app={app} size={16} />
        </Pressable>
      )}

      {open && (
        <Modal transparent animationType="fade" onRequestClose={() => setOpen(false)}>
          <Pressable style={s.backdrop} onPress={() => setOpen(false)}>
            <Pressable style={s.menu} onPress={() => {}}>
              <Scroll>
                {(() => {
                  const allOn = hidden.length === 0 && hiddenShared.length === 0;
                  return (
                    <View style={s.row}>
                      <Pressable
                        testID={`fold-all-box-${app}`}
                        hitSlop={8}
                        onPress={() => setPrefs(allOn
                          ? { hidden: folders.map((f) => f.id), hiddenShared: sharedFolders.map((f) => f.id) }
                          : { lastView: 'all', hidden: [], hiddenShared: [] })}
                      >
                        <WebHitSlop />
                        <Text style={[s.box, allOn && s.boxOn]}>{allOn ? '☑' : '☐'}</Text>
                      </Pressable>
                      <Pressable style={s.rowMain} onPress={() => { setPrefs({ lastView: 'all', hidden: [], hiddenShared: [] }); setOpen(false); }}>
                        <PieDot rainbow colors={folders.map((f) => f.payload.color)} size={14} />
                        <Text style={[s.rowText, view === 'all' && s.rowActive]}>All</Text>
                      </Pressable>
                    </View>
                  );
                })()}
                {folders.map((f) => {
                  const off = hidden.includes(f.id);
                  return (
                    <View key={f.id} style={s.row}>
                      <Pressable
                        hitSlop={8}
                        onPress={() =>
                          // The box: toggle this folder on the All canvas, and land on All.
                          setPrefs({ hidden: off ? hidden.filter((id) => id !== f.id) : [...hidden, f.id], lastView: 'all' })
                        }
                      >
                        <WebHitSlop />
                        <Text style={[s.box, !off && s.boxOn]}>{off ? '☐' : '☑'}</Text>
                      </Pressable>
                      <Pressable style={s.rowMain} onPress={() => { setPrefs({ lastView: f.id, hidden: folders.filter((x) => x.id !== f.id).map((x) => x.id), hiddenShared: sharedFolders.map((x) => x.id) }); setOpen(false); }}>
                        <View style={[s.dot, { backgroundColor: f.payload.color }]} />
                        <Text style={[s.rowText, view === f.id && s.rowActive]}>{f.payload.name}</Text>
                      </Pressable>
                    </View>
                  );
                })}
                {sharedFolders.length > 0 && <Text step="small" style={s.groupHead}>Shared with me</Text>}
                {sharedFolders.map((f) => {
                  const key = `@${sharedPartner}:${f.id}`;
                  const off = hiddenShared.includes(f.id);
                  return (
                    <View key={key} style={s.row}>
                      <Pressable
                        hitSlop={8}
                        onPress={() => setPrefs({ hiddenShared: off ? hiddenShared.filter((id) => id !== f.id) : [...hiddenShared, f.id], lastView: 'all' })}
                      >
                        <WebHitSlop />
                        <Text style={[s.box, !off && s.boxOn]}>{off ? '☐' : '☑'}</Text>
                      </Pressable>
                      <Pressable testID={`pick-shared-${f.payload.name}`} style={s.rowMain} onPress={() => { setPrefs({ lastView: key, hidden: folders.map((x) => x.id), hiddenShared: sharedFolders.filter((x) => x.id !== f.id).map((x) => x.id) }); setOpen(false); }}>
                        <View style={[s.dot, { backgroundColor: f.payload.color }]} />
                        <Text style={[s.rowText, sharedView === key && s.rowActive]}>{f.payload.name}</Text>
                        <Text style={s.partnerChip}>{sharedPartnerLabel}</Text>
                      </Pressable>
                    </View>
                  );
                })}
                <Pressable style={[s.row, s.manageRow]} onPress={() => { setOpen(false); setManage(true); }}>
                  <Text step="body" style={s.manageText}>Manage folders…</Text>
                </Pressable>
              </Scroll>
            </Pressable>
          </Pressable>
        </Modal>
      )}

      {manage && <RecipeFolderManager app={app} onClose={() => setManage(false)} />}
    </>
  );
}

const s = themed(() => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#0009', alignItems: 'center', justifyContent: 'center', padding: 24 },
  menu: {
    width: '100%',
    maxWidth: 340,
    maxHeight: '70%',
    backgroundColor: T.surface,
    borderWidth: RING,
    borderColor: T.line,
    borderRadius: 14,
    paddingVertical: ringPad(6),
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 11 },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  rowText: { color: T.text, fontSize: 15, flex: 1 },
  rowActive: { color: T.accent, fontWeight: '600' },
  box: { color: T.muted, fontSize: 16 },
  boxOn: { color: T.accent },
  partnerChip: { color: '#c4b5fd', backgroundColor: '#3b3355', fontSize: 12, fontWeight: '600', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden', marginLeft: 'auto' },
  groupHead: { color: T.muted, fontSize: 11, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5, paddingHorizontal: 12, paddingTop: 10 },
  manageRow: { borderTopWidth: 1, borderTopColor: T.lineSoft, marginTop: 4 },
  manageText: { color: T.dim, fontSize: 14 },
}));
