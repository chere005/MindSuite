/**
 * The folder picker — the suite's round colour button by the username,
 * dropping the rainbow menu (PickMenu.tsx): All at the top, every folder with a
 * show/hide checkbox, the manage rows last. Tapping a ROW opens
 * that folder; tapping the BOX toggles it in the All view and lands on All
 * (the ticks describe the All canvas). View + hidden live in the synced pref
 * record, so the choice follows the account across devices.
 */
import { useEffect, useMemo, useState } from 'react';
import { byRecOrd, prefsOf, prefsPut, type Rec } from '@calmind/core';
import { useStore } from '../store';
import { PartnerChip, PickBox, PickGroup, PickMenu, PickRow } from './PickMenu';
import { PieDot } from './PieDot';

export type FolderView = {
  sharedFolders: Rec<'folder'>[];
  hiddenShared: string[];
  visibleShared: Rec<'folder'>[];
  sharedPartner: string | null;
  /** The one thing shown is no longer there, so this says All whatever is stored. */
  gone: boolean;
  sharedView: string | null; view: string; hidden: string[]; folders: Rec<'folder'>[]; visible: Rec<'folder'>[] };

/** The screens' read model: current view, and the folders it puts on screen. */
export function useFolderView(app: 'reminders' | 'notes'): FolderView {
  const { recs, sharedRecs, sharedPartner, sharedPulled } = useStore();
  return useMemo(() => {
    const folders = recs
      .filter((r): r is Rec<'folder'> => r.type === 'folder' && (r.payload.app ?? 'reminders') === app)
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
    // What was shown alone is no longer there: All, or the page is blank with every other folder hidden. A partner's is
    // known to be gone only once theirs have come.
    const gone = view === 'all' && !!prefs.lastView && prefs.lastView !== 'all' && (!prefs.lastView.startsWith('@') || sharedPulled);
    const hidden = gone ? [] : (prefs.hidden ?? []).filter((id) => ids.has(id));
    const visible = view === 'all' ? folders.filter((f) => !hidden.includes(f.id)) : folders.filter((f) => f.id === view);
    const hiddenShared = gone ? [] : (prefs.hiddenShared ?? []).filter((id) => sharedFolders.some((f) => f.id === id));
    const visibleShared = sharedFolders.filter((f) => !hiddenShared.includes(f.id));
    return { gone, view, hidden, folders, visible, sharedFolders, hiddenShared, visibleShared, sharedPartner, sharedView };
  }, [recs, sharedRecs, sharedPartner, sharedPulled, app]);
}

/**
 * Which app's picker menu is open, outside any one picker. A screen that lands on a shared folder is drawn twice: the own-folders
 * screen while the partner's folders load, then the shared screen, each with its own picker. The menu opened on the first must
 * still be open on the second (it then lists the shared rows), not vanish under the finger. A picker that goes away with no other
 * taking its place in the same commit (sign-out, another tab) forgets it.
 */
const openMenus = new Set<string>();
const livePickers = new Map<string, number>();
function useMenuOpen(app: string): [boolean, (next: boolean) => void] {
  const [open, setOpenState] = useState(() => openMenus.has(app));
  useEffect(() => {
    livePickers.set(app, (livePickers.get(app) ?? 0) + 1);
    return () => {
      livePickers.set(app, (livePickers.get(app) ?? 1) - 1);
      setTimeout(() => { if (!livePickers.get(app)) openMenus.delete(app); }, 0);
    };
  }, [app]);
  const setOpen = (next: boolean) => {
    if (next) openMenus.add(app); else openMenus.delete(app);
    setOpenState(next);
  };
  return [open, setOpen];
}

export function FolderPick({ app }: { app: 'reminders' | 'notes' }) {
  const { recs, mutate, sharedPartnerLabel } = useStore();
  const { gone, view, hidden, folders, visible, sharedFolders, hiddenShared, sharedPartner, sharedView } = useFolderView(app);
  const [open, setOpen] = useMenuOpen(app);

  const active = folders.find((f) => f.id === view);
  const setPrefs = (next: Parameters<typeof prefsPut>[2]) => mutate((e) => e.put(prefsPut(recs, app, next)));
  const allOn = hidden.length === 0 && hiddenShared.length === 0;
  // The stored ones that `gone` passes over would count again.
  const tick = (next: { hidden?: string[]; hiddenShared?: string[] }) => setPrefs({ ...(gone ? { hidden: [], hiddenShared: [] } : {}), lastView: 'all', ...next });
  const flip = (off: string[], id: string) => (off.includes(id) ? off.filter((x) => x !== id) : [...off, id]);
  const only = (id: string, lastView = id) => {
    const others = (list: { id: string }[]) => list.filter((x) => x.id !== id).map((x) => x.id);
    setPrefs({ lastView, hidden: others(folders), hiddenShared: others(sharedFolders) });
    setOpen(false);
  };

  return (
    <PickMenu
      testID={`pick-${app}`}
      label="Choose folders"
      // One folder = its colour; several = the pie; everything on = the rainbow.
      pie={{ rainbow: !active && allOn, colors: active ? [active.payload.color] : visible.map((f) => f.payload.color) }}
      open={open}
      setOpen={setOpen}
      manage={app === 'notes'
        ? [{ what: 'notes', label: 'Manage folders…', testID: 'manage-folders-row' }]
        : [
          { what: 'reminders', label: 'Manage reminders…', testID: 'manage-reminders-row' },
          { what: 'calendars', label: 'Manage calendars…', testID: 'manage-calendars-row' },
        ]}
    >
      <PickRow
        testID="pick-all" name="All" only={view === 'all'} mark={<PieDot rainbow colors={[]} size={14} />}
        box={<PickBox testID={`fold-all-box-${app}`} label="Show all folders" on={allOn} onPress={() => setPrefs(allOn
          ? { lastView: 'all', hidden: folders.map((f) => f.id), hiddenShared: sharedFolders.map((f) => f.id) }
          : { lastView: 'all', hidden: [], hiddenShared: [] })} />}
        onPress={() => { setPrefs({ lastView: 'all', hidden: [], hiddenShared: [] }); setOpen(false); }}
      />
      {folders.map((f) => (
        <PickRow
          key={f.id} name={f.payload.name} only={view === f.id} mark={f.payload.color} onPress={() => only(f.id)}
          // The box: toggle this folder on the All canvas, and land on All.
          box={<PickBox label={`Show ${f.payload.name}`} on={!hidden.includes(f.id)} onPress={() => tick({ hidden: flip(hidden, f.id) })} />}
        />
      ))}
      {sharedFolders.length > 0 && <PickGroup name="Shared with me" />}
      {sharedFolders.map((f) => (
        <PickRow
          key={f.id} testID={`pick-shared-${f.payload.name}`} name={f.payload.name} only={sharedView === `@${sharedPartner}:${f.id}`} mark={f.payload.color}
          chip={<PartnerChip name={sharedPartnerLabel} />} onPress={() => only(f.id, `@${sharedPartner}:${f.id}`)}
          box={<PickBox label={`Show ${f.payload.name}`} on={!hiddenShared.includes(f.id)}
            onPress={() => tick({ hiddenShared: flip(hiddenShared, f.id) })} />}
        />
      ))}
    </PickMenu>
  );
}
