/**
 * The owner's side of the public request page (the owner, 2026-08-19): "Requests"
 * in the account dropdown lists everything the link brought in, each with
 * Accept / Decline / New time. Accept writes the ONE-HOUR event and ends the
 * request; Decline just deletes it; New time opens the day picker and a time
 * field and saves the request under the proposed slot ('proposed', so the
 * list shows which ones are waiting on the requester now).
 *
 * Every answer fires meetreq_mail: logged server-side and, when the instance
 * has mail_enabled, queued to the detached mail worker (server/lib/mail.php,
 * SMTP). The server only mails an address on one of the owner's requests (the
 * `id` pins the record). The pending count is worn as a badge by chrome.tsx
 * (core's meetreqBadgeCount).
 */
import { RING, ringPad } from '../ring';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../Typography';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  acceptCalendarId, busyCalendars, busyChoice, busyToggle, byRecOrd, dayAnyOpen, dayToggleAll, meetAvailId, meetAvailOf,
  meetreqEvent, monthGridFilled, newId, ordBetween, parseClockField, pendingRequests, prefsOf, slotOpen, slotToggle,
  subSourceLabel, timeLabel, todayStr, type BusyKind, type MeetAvail, type Rec,
} from '@calmind/core';
import { apiPost } from '../api';
import { DayReader, slotsFor, type AvDay, type AvDayReply } from '../availday';
import { useStore } from '../store';
import { DayPick } from '../components/DayPick';
import { PartnerChip, PickBox, PickGroup, PickRow, SourceChip } from '../components/PickMenu';
import { CircleBtn, Field, Pill, Scroll } from '../ui';
import { useToday } from '../today';
import { themed, T } from '../theme';

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export function Requests({ onClose }: { onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { recs, mutate, session, shared, sharedPartnerLabel } = useStore();
  const reqs = pendingRequests(recs);
  const clock24 = prefsOf(recs, 'suite').clock24 === true;
  const [msg, setMsg] = useState('');
  // The New-time flow, one request at a time: pick a day, type a start.
  const [retiming, setRetiming] = useState<Rec<'meetreq'> | null>(null);
  const [newDate, setNewDate] = useState<string | null>(null);
  const [dayOpen, setDayOpen] = useState(false);
  const [timeField, setTimeField] = useState('');

  // ---- availability (the owner, 2026-08-21) --------------------------------
  //
  // A month to tap, the day's hours underneath, blue for offered and red for
  // not. The COLOUR is read locally — meetAvailOf over the synced records —
  // so a tap answers instantly and works with no network; only the two
  // things his device cannot know come from the server, and they come
  // together in one call: which hours are in the window at all, and which
  // ones his calendar has already taken.
  //
  // `owner` decides whether any of this is drawn. It is the server's answer,
  // not a username compiled in here: the account whose page the internet
  // actually reaches is a fact of the instance, and an editor drawn for
  // anyone else would write records nothing would ever read.
  const [avOwner, setAvOwner] = useState<boolean | null>(null);
  const today = useToday();
  const [avDate, setAvDate] = useState(todayStr());
  const [avYm, setAvYm] = useState(todayStr().slice(0, 7));
  const [avDay, setAvDay] = useState<AvDay>({ date: avDate, slots: null, failed: false });
  const [avNote, setAvNote] = useState('');
  const av = meetAvailOf(recs, avDate);
  // The hours of the SELECTED date only: until its reply arrives there are
  // none to draw or tap (see availday.ts).
  const avSlots = slotsFor(avDay, avDate);

  // Which calendars close hours (core's busyChoice). The stored choice goes
  // with the read, so the hours follow a tick at once, not after the next sync.
  const calendars = busyCalendars(recs, shared);
  const busy = busyChoice(recs, shared);
  const busySaid = JSON.stringify(prefsOf(recs, 'calendar').requestBusy ?? null);
  const unread = avDay.date === avDate ? calendars.subs.filter((c) => avDay.unread?.includes(c.id)) : [];
  const calRow = (kind: BusyKind, c: Rec<'calendar'> | Rec<'calsub'>, chip?: ReactNode) => {
    const flip = () => mutate((e) => e.put(busyToggle(recs, kind, c.id, shared)));
    return (
      <PickRow
        key={c.id} testID={`busycal-row-${c.payload.name}`} name={c.payload.name} only={false} mark={c.payload.color} chip={chip} onPress={flip}
        box={<PickBox testID={`busycal-${c.payload.name}`} label={`${c.payload.name} blocks requests`} on={busy[kind].includes(c.id)} onPress={flip} />}
      />
    );
  };

  const readerRef = useRef<DayReader | null>(null);
  useEffect(() => {
    if (!session) return;
    const reader = new DayReader(
      (date) => apiPost<AvDayReply>(session.serverUrl, { action: 'meetreq_day', date, busy: JSON.parse(busySaid) }, session.token),
      (day) => {
        setAvDay(day);
        // The section is left as it was rather than torn down: a dropped
        // connection is not evidence that the request page stopped being his.
        setAvNote(day.failed ? 'Could not read the hours for that day. Tap here or the day to try again.' : '');
      },
      setAvOwner,
    );
    readerRef.current = reader;
    reader.select(avDate);
    return () => { reader.dispose(); readerRef.current = null; };
  }, [avDate, session, busySaid]);

  // Tapping the selected day (or the note) after a failed read asks again;
  // while a read is in flight, or after one that worked, it does nothing.
  const retryDay = () => { if (avDay.failed) readerRef.current?.retry(); };

  const putAv = (next: MeetAvail) =>
    mutate((e) => e.put({ id: meetAvailId(avDate), type: 'meetavail', updated: 0, payload: next }));

  const cells = monthGridFilled(Number(avYm.slice(0, 4)), Number(avYm.slice(5, 7)));
  const monthLabel = new Date(`${avYm}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const pageMonth = (n: number) => {
    const d = new Date(Date.UTC(Number(avYm.slice(0, 4)), Number(avYm.slice(5, 7)) - 1 + n, 15));
    setAvYm(d.toISOString().slice(0, 7));
  };

  const dayLabel = (iso: string) =>
    new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

  /** Say what was done and mail the guest. The answer does not wait for the mail; if the mail fails, that is said too. */
  const answer = (r: Rec<'meetreq'>, kind: 'accepted' | 'declined' | 'newtime', when: string, done: string) => {
    setMsg(done);
    if (!session) return;
    const failed = () => setMsg(`${done} The email to ${r.payload.email} could not be sent.`);
    apiPost<{ sent?: string }>(session.serverUrl, { action: 'meetreq_mail', id: r.id, to: r.payload.email, kind, when }, session.token)
      .then(({ sent }) => { if (sent === 'not-sent' || sent === 'MAIL REFUSED') failed(); }, failed);
  };

  const accept = (r: Rec<'meetreq'>) => {
    // The event lands at the end of the order, the same landing an Add-screen
    // event gets, on a calendar that closes its hour.
    const calId = acceptCalendarId(recs);
    if (!calId) {
      setMsg('No calendar to put it on.');
      return;
    }
    const last = recs.filter((x): x is Rec<'event'> => x.type === 'event' && !x.deleted).sort(byRecOrd).pop();
    const ord = ordBetween(last?.payload.ord ?? null, null);
    mutate((e) => {
      e.put({ id: newId(), type: 'event', updated: 0, payload: meetreqEvent(r.payload, calId, ord) });
      e.del(r.id);
    });
    answer(r, 'accepted', `${r.payload.date} ${timeLabel(r.payload.time, clock24)}`, `Accepted — on the calendar, ${dayLabel(r.payload.date)} ${timeLabel(r.payload.time, clock24)}.`);
  };

  const decline = (r: Rec<'meetreq'>) => {
    mutate((e) => e.del(r.id));
    answer(r, 'declined', '', 'Declined.');
  };

  const saveNewTime = () => {
    if (!retiming) return;
    const t = parseClockField(timeField);
    const date = newDate ?? retiming.payload.date;
    if (!t) {
      setMsg('Type a start time — like 2:30pm.');
      return;
    }
    mutate((e) => e.put({ ...retiming, payload: { ...retiming.payload, date, time: t, status: 'proposed' } }));
    answer(retiming, 'newtime', `${date} ${timeLabel(t, clock24)}`, `Proposed ${dayLabel(date)} ${timeLabel(t, clock24)} to ${retiming.payload.name}.`);
    setRetiming(null);
    setNewDate(null);
    setTimeField('');
  };

  return (
    <Modal animationType="slide" onRequestClose={onClose}>
      <View style={[s.page, { paddingTop: insets.top }]}>
        <View style={s.head}>
          <CircleBtn testID="requests-back" glyph="‹" size={32} label="Back" onPress={onClose} />
          <Text step="title" style={s.h1}>Requests</Text>
        </View>
        <Scroll style={s.list} contentContainerStyle={s.listInner}>
          {reqs.length === 0 && <Text style={s.empty}>No meeting requests.</Text>}
          {msg !== '' && <Text testID="requests-msg" style={s.msg}>{msg}</Text>}
          {reqs.map((r) => (
            <View key={r.id} testID="request-row" style={s.row}>
              <View style={s.rowTop}>
                <Text style={s.rowName}>{r.payload.name}</Text>
                {(r.payload.status ?? 'new') === 'proposed' && (
                  <Text style={s.proposed}>new time proposed</Text>
                )}
              </View>
              <Text style={s.rowMeta}>{r.payload.email}</Text>
              <Text style={s.rowWhen}>
                {dayLabel(r.payload.date)} · {timeLabel(r.payload.time, clock24)} — about an hour
              </Text>
              {retiming?.id === r.id ? (
                <View style={s.retime}>
                  <Pressable testID="request-pickday" style={s.dateBtn} onPress={() => setDayOpen(true)}>
                    <Text style={s.dateBtnText}>{dayLabel(newDate ?? r.payload.date)}</Text>
                  </Pressable>
                  <Field
                    testID="request-time"
                    value={timeField}
                    onChangeText={setTimeField}
                    placeholder="2:30pm"
                    style={s.timeField}
                    onSubmitEditing={saveNewTime}
                  />
                  <Pill testID="request-savetime" label="Propose" primary onPress={saveNewTime} />
                </View>
              ) : (
                <View style={s.btnRow}>
                  <Pill testID="request-accept" label="Accept" primary onPress={() => accept(r)} />
                  <Pill testID="request-decline" label="Decline" onPress={() => decline(r)} />
                  <Pill
                    testID="request-newtime"
                    label="New time"
                    onPress={() => {
                      setRetiming(r);
                      setNewDate(r.payload.date);
                      setTimeField('');
                    }}
                  />
                </View>
              )}
            </View>
          ))}

          {avOwner === true && (
            <View testID="avail" style={s.avail}>
              <Text style={s.avHead}>Availability</Text>
              <Text style={s.avSub}>
                Blue is offered on your request page; red is not. Tap an hour to change it — a
                dot means you already have something then.
              </Text>
              <View style={s.gridHead}>
                <CircleBtn testID="av-prev" glyph="‹" size={30} label="Previous month" onPress={() => pageMonth(-1)} />
                <Text step="heading" testID="av-ym" style={s.ymLabel}>{monthLabel}</Text>
                <CircleBtn testID="av-next" glyph="›" size={30} label="Next month" onPress={() => pageMonth(1)} />
              </View>
              <View style={s.weekRow}>
                {WEEKDAYS.map((w, i) => <Text key={i} style={s.weekDay}>{w}</Text>)}
              </View>
              <View style={s.grid}>
                {cells.map((iso) => (
                  <Pressable
                    key={iso}
                    testID="av-cell"
                    accessibilityLabel={iso}
                    onPress={() => (iso === avDate ? retryDay() : setAvDate(iso))}
                    style={[s.cell, avDate === iso && s.cellOn]}
                  >
                    <Text
                      style={[
                        s.cellText,
                        iso.slice(0, 7) !== avYm && s.cellDim,
                        iso === today && s.cellToday,
                        avDate === iso && s.cellTextOn,
                      ]}
                    >
                      {Number(iso.slice(8, 10))}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text step="heading" testID="av-dayhead" style={s.avDayHead}>
                {new Date(`${avDate}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
              </Text>
              <View style={s.slotWrap}>
                {/* All sits LEFT of the hours, on his word, and reads the same
                    way they do: blue while any hour is still on offer. */}
                {avSlots !== null && avSlots.length > 0 && (
                  <Pressable
                    testID="av-all"
                    accessibilityLabel={`All ${avDate}`}
                    onPress={() => putAv(dayToggleAll(av, avSlots))}
                    style={[s.slot, s.allBtn, dayAnyOpen(av, avSlots) ? s.slotOpen : s.slotShut]}
                  >
                    <Text step="body" style={s.slotText}>All</Text>
                  </Pressable>
                )}
                {(avSlots ?? []).map((sl) => {
                  const open = slotOpen(av, sl.time, sl.busy);
                  return (
                    <Pressable
                      key={sl.time}
                      testID="av-slot"
                      accessibilityLabel={`${avDate} ${sl.time} ${open ? 'open' : 'closed'}`}
                      onPress={() => putAv(slotToggle(av, sl.time, sl.busy))}
                      style={[s.slot, open ? s.slotOpen : s.slotShut]}
                    >
                      <Text step="body" style={s.slotText}>{timeLabel(sl.time, clock24)}</Text>
                      {sl.busy && <View testID="av-busy" style={s.busyDot} />}
                    </Pressable>
                  );
                })}
                {avSlots !== null && avSlots.length === 0 && (
                  <Text style={s.avEmpty}>Nothing can be requested that day.</Text>
                )}
              </View>
              {avNote !== '' && (
                <Pressable testID="av-note-retry" accessibilityRole="button" accessibilityLabel={avNote} onPress={retryDay}>
                  <Text testID="av-note" style={s.avErr}>{avNote}</Text>
                </Pressable>
              )}

              <Text style={[s.avHead, s.calHead]}>Calendars that block requests</Text>
              <Text style={s.avSub}>An event on a ticked calendar closes its hours on your request page.</Text>
              <View testID="busycals" style={s.calList}>
                {calendars.mine.map((c) => calRow('mine', c))}
                {calendars.shared.length > 0 && <PickGroup name="Shared with me" />}
                {calendars.shared.map((c) => calRow('shared', c, <PartnerChip name={sharedPartnerLabel} />))}
                {calendars.subs.length > 0 && <PickGroup name="Subscribed" />}
                {calendars.subs.map((c) => calRow('subs', c, <SourceChip name={subSourceLabel(c.payload)} />))}
              </View>
              {unread.length > 0 && (
                <Text testID="busycals-unread" style={s.avErr}>
                  Could not read {unread.map((c) => c.payload.name).join(', ')}, so nothing on it blocks requests right now.
                </Text>
              )}
            </View>
          )}
        </Scroll>
        {dayOpen && (
          <DayPick
            value={newDate}
            onPick={(d) => setNewDate(d ?? newDate)}
            onClose={() => setDayOpen(false)}
          />
        )}
      </View>
    </Modal>
  );
}

const s = themed(() => StyleSheet.create({
  page: { flex: 1, backgroundColor: T.bg },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 8 },
  h1: { color: T.text, fontSize: 22, fontWeight: '500' },
  list: { flex: 1, marginTop: 8 },
  listInner: { paddingHorizontal: 16, paddingBottom: 40, gap: 12, maxWidth: 640, width: '100%', alignSelf: 'center' },
  empty: { color: T.dim, fontSize: 14, marginTop: 16, textAlign: 'center' },
  msg: { color: T.accent, fontSize: 13 },
  row: {
    borderWidth: RING, borderColor: T.line, borderRadius: 12,
    backgroundColor: T.surface, padding: ringPad(14), gap: 4,
  },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowName: { color: T.text, fontSize: 16, fontWeight: '600' },
  proposed: { color: T.gold, fontSize: 12, fontWeight: '600' },
  rowMeta: { color: T.dim, fontSize: 13 },
  rowWhen: { color: T.text, fontSize: 14, marginTop: 2 },
  btnRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  retime: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  // ---- availability ---------------------------------------------------
  avail: { gap: 8, marginTop: 8, borderTopWidth: 1, borderTopColor: T.line, paddingTop: 16 },
  avHead: { color: T.text, fontSize: 18, fontWeight: '600' },
  avSub: { color: T.dim, fontSize: 13, lineHeight: 18 },
  gridHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  ymLabel: { color: T.text, fontSize: 16, fontWeight: '600' },
  weekRow: { flexDirection: 'row' },
  weekDay: { flex: 1, textAlign: 'center', color: T.muted, fontSize: 11, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, aspectRatio: 1.15, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  cellOn: { backgroundColor: T.accentSoft },
  cellText: { color: T.text, fontSize: 15, fontWeight: '600' },
  cellTextOn: { color: T.accent },
  cellDim: { opacity: 0.45 },
  cellToday: { color: T.accent },
  avDayHead: { color: T.gold, fontSize: 15, fontWeight: '600', marginTop: 6 },
  slotWrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  slot: {
    borderWidth: RING, borderRadius: 999, paddingHorizontal: ringPad(14), paddingVertical: ringPad(9),
    flexDirection: 'row', alignItems: 'center', gap: 6,
  },
  allBtn: { paddingHorizontal: 16 },
  // Blue and red are the two literals in the palette that never theme, which
  // is what he asked for by naming colours rather than states: the meaning
  // has to survive a theme switch.
  slotOpen: { borderColor: T.folderBlue, backgroundColor: T.folderBlue + '33' },
  slotShut: { borderColor: T.danger, backgroundColor: T.danger + '33' },
  slotText: { color: T.text, fontSize: 14, fontWeight: '600' },
  // Why an hour is red, or why a blue one is worth a second look: his own
  // calendar has something in it. Without this the two reds — "I closed it"
  // and "I am busy" — are indistinguishable.
  busyDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: T.text, opacity: 0.55 },
  avEmpty: { color: T.dim, fontSize: 13 },
  avErr: { color: T.gold, fontSize: 13 },
  calHead: { marginTop: 16 },
  calList: { borderWidth: RING, borderColor: T.line, borderRadius: 12, backgroundColor: T.surface, paddingVertical: ringPad(6) },
  dateBtn: {
    borderWidth: RING, borderColor: T.line, borderRadius: 10, backgroundColor: T.surface2,
    paddingHorizontal: ringPad(12), paddingVertical: ringPad(10),
  },
  dateBtnText: { color: T.text, fontSize: 14, fontWeight: '600' },
  timeField: { width: 110 },
}));
