/**
 * The calendar picker — the Calendar's twin of the folder picker: the rainbow
 * menu (PickMenu.tsx) over my calendars, the partner's shared ones and the
 * subscribed ones, ending in the two rows that open the manage window.
 */
import { useMemo, useState } from 'react';
import { byRecOrd, prefsOf, prefsPut, subSourceLabel, type Rec } from '@calmind/core';
import { useStore } from '../store';
import { PartnerChip, PickBox, PickGroup, PickMenu, PickRow, SourceChip } from './PickMenu';
import { PieDot } from './PieDot';

export type CalendarView = {
  sharedCals: Rec<'calendar'>[];
  hiddenShared: string[];
  visibleShared: Rec<'calendar'>[];
  subs: Rec<'calsub'>[];
  hiddenSubs: string[];
  visibleSubs: Rec<'calsub'>[];
  sharedPartner: string | null; gone: boolean; view: string; hidden: string[]; calendars: Rec<'calendar'>[]; visible: Rec<'calendar'>[] };

export function useCalendarView(): CalendarView {
  const { recs, sharedRecs, sharedPartner } = useStore();
  return useMemo(() => {
    const calendars = recs.filter((r): r is Rec<'calendar'> => r.type === 'calendar').sort(byRecOrd);
    const prefs = prefsOf(recs, 'calendar');
    const ids = new Set(calendars.map((c) => c.id));
    const view = prefs.lastView && ids.has(prefs.lastView) ? prefs.lastView : 'all';
    // As in useFolderView: what was shown alone is no longer there, so All.
    const gone = view === 'all' && !!prefs.lastView && prefs.lastView !== 'all';
    const hidden = gone ? [] : (prefs.hidden ?? []).filter((id) => ids.has(id));
    const visible = view === 'all' ? calendars.filter((c) => !hidden.includes(c.id)) : calendars.filter((c) => c.id === view);
    // The partner's shared calendars ride beside mine, with their own
    // show/hide flags in hiddenShared — never merged into one list, so whose
    // calendar an event lands in is never a guess.
    const sharedCals = sharedPartner
      ? sharedRecs.filter((r): r is Rec<'calendar'> => r.type === 'calendar').sort(byRecOrd)
      : [];
    const hiddenShared = gone ? [] : (prefs.hiddenShared ?? []).filter((id) => sharedCals.some((c) => c.id === id));
    const visibleShared = sharedCals.filter((c) => !hiddenShared.includes(c.id));
    // Subscribed-by-link calendars: a third list beside mine and the
    // partner's, same shape, read-only by construction (their events are
    // never records — see core/calsub.ts).
    const subs = recs.filter((r): r is Rec<'calsub'> => r.type === 'calsub').sort(byRecOrd);
    const hiddenSubs = gone ? [] : (prefs.hiddenSubs ?? []).filter((id) => subs.some((c) => c.id === id));
    const visibleSubs = subs.filter((c) => !hiddenSubs.includes(c.id));
    return { gone, view, hidden, calendars, visible, sharedCals, hiddenShared, visibleShared, subs, hiddenSubs, visibleSubs, sharedPartner };
  }, [recs, sharedRecs, sharedPartner]);
}

export function CalendarPick() {
  const { recs, mutate, sharedPartnerLabel } = useStore();
  const { gone, view, hidden, calendars, visible, sharedCals, hiddenShared, visibleShared, subs, hiddenSubs, visibleSubs } = useCalendarView();
  const [open, setOpen] = useState(false);

  const setPrefs = (next: Parameters<typeof prefsPut>[2]) => mutate((e) => e.put(prefsPut(recs, 'calendar', next)));
  // All is the MASTER: ticked only when everything shows; one tap shows the lot, a second (all already on) hides the lot.
  const allOn = hidden.length === 0 && hiddenShared.length === 0 && hiddenSubs.length === 0;
  // As in FolderPick.
  const tick = (next: { lastView?: string; hidden?: string[]; hiddenShared?: string[]; hiddenSubs?: string[] }) => setPrefs({ ...(gone ? { lastView: 'all', hidden: [], hiddenShared: [], hiddenSubs: [] } : {}), ...next });
  const flip = (off: string[], id: string) => (off.includes(id) ? off.filter((x) => x !== id) : [...off, id]);
  // Isolate on tap, like every row in every picker (the owner, 2026-08-18). lastView can only name one of MINE, so a
  // partner's or a subscribed one is said the other way it can be: everything else hidden.
  const only = (id: string) => {
    const others = (list: { id: string }[]) => list.filter((x) => x.id !== id).map((x) => x.id);
    setPrefs({ lastView: calendars.some((c) => c.id === id) ? id : 'all', hidden: others(calendars), hiddenShared: others(sharedCals), hiddenSubs: others(subs) });
    setOpen(false);
  };

  return (
    <PickMenu
      testID="pick-calendar"
      label="Choose calendars"
      // Visible SHARED calendars are in the pie too — the half that made isolating a partner's calendar possible at all: a
      // view holding only theirs used to draw a blank button (TODO §1, decided 2026-08-18: "shared calendars should work on tap").
      pie={{ rainbow: allOn, colors: [...visible, ...visibleShared, ...visibleSubs].map((c) => c.payload.color) }}
      open={open}
      setOpen={setOpen}
      manage={[
        { what: 'calendars', label: 'Manage calendars…', testID: 'manage-calendars-row' },
        { what: 'reminders', label: 'Manage reminders…', testID: 'manage-reminders-row' },
      ]}
    >
      <PickRow
        name="All calendars" only={view === 'all'} mark={<PieDot rainbow colors={[]} size={14} />}
        box={<PickBox testID="cal-all-box" label="Show all calendars" on={allOn} onPress={() => setPrefs(allOn
          ? { lastView: 'all', hidden: calendars.map((c) => c.id), hiddenShared: sharedCals.map((c) => c.id), hiddenSubs: subs.map((c) => c.id) }
          : { lastView: 'all', hidden: [], hiddenShared: [], hiddenSubs: [] })} />}
        onPress={() => { setPrefs({ lastView: 'all', hidden: [], hiddenShared: [], hiddenSubs: [] }); setOpen(false); }}
      />
      {calendars.map((c) => (
        <PickRow
          key={c.id} name={c.payload.name} only={view === c.id} mark={c.payload.color} onPress={() => only(c.id)}
          box={<PickBox testID={`calbox-${c.payload.name}`} label={`Show ${c.payload.name}`} on={!hidden.includes(c.id)}
            onPress={() => tick({ hidden: flip(hidden, c.id), lastView: 'all' })} />}
        />
      ))}
      {sharedCals.length > 0 && <PickGroup name="Shared with me" />}
      {sharedCals.map((c) => (
        <PickRow
          key={c.id} testID={`calshared-row-${c.payload.name}`} name={c.payload.name} only={false} mark={c.payload.color}
          chip={<PartnerChip name={sharedPartnerLabel} />} onPress={() => only(c.id)}
          box={<PickBox testID={`calshared-box-${c.payload.name}`} label={`Show ${c.payload.name}`} on={!hiddenShared.includes(c.id)}
            onPress={() => tick({ hiddenShared: flip(hiddenShared, c.id) })} />}
        />
      ))}
      {subs.length > 0 && <PickGroup name="Subscribed" />}
      {subs.map((c) => (
        <PickRow
          key={c.id} testID={`calsub-row-${c.payload.name}`} name={c.payload.name} only={false} mark={c.payload.color}
          chip={<SourceChip name={subSourceLabel(c.payload)} />} onPress={() => only(c.id)}
          box={<PickBox testID={`calsub-box-${c.payload.name}`} label={`Show ${c.payload.name}`} on={!hiddenSubs.includes(c.id)}
            onPress={() => tick({ hiddenSubs: flip(hiddenSubs, c.id) })} />}
        />
      ))}
    </PickMenu>
  );
}
