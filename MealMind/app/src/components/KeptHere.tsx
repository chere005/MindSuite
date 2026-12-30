/**
 * "Kept on this device": what nothing else has. Writes to a partner's list that were not saved (keptedits.ts), to be
 * read, copied, saved to their list or as a note of one's own, and damaged copies of the saved lists
 * (damagedcache.ts), with what could be read out of them. Nothing in it is sent or deleted but at a press here, and a
 * delete takes two.
 */
import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { timeLabel, type AnyRec } from '@calmind/core';
import { APP_NAME } from '../brand';
import { kindCounts, unreadLine } from '../damagedcache';
import { canSend, recWords, type KeptShown } from '../keptedits';
import { RING, ringPad } from '../ring';
import { saveTextFile } from '../savefile';
import { useStore } from '../store';
import { themed, T } from '../theme';
import { Text } from '../Typography';
import { DeletePill, Pill, Scroll } from '../ui';
import { useClock24 } from '../useClock24';
import type { KeptCopy } from '../usekept';

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');
/** "Dec 29, 2026, 3:04pm", in this device's day. */
const when = (at: number, clock24: boolean) => {
  const d = new Date(at);
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return `${MONTH[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}, ${timeLabel(time, clock24)}`;
};
const KIND: Partial<Record<AnyRec['type'], string>> = { note: 'note', reminder: 'reminder', event: 'event' };

/** Lines shown before "Show all". */
const FEW = 8;
/** A record's words, whole: the long ones at a press. */
function RecText({ rec, open = false }: { rec: AnyRec; open?: boolean }) {
  const { name, text } = recWords(rec, useClock24());
  const [all, setAll] = useState(open);
  const long = text.length > 400 || text.split('\n').length > FEW;
  return (
    <View style={s.words}>
      <Text step="body" selectable style={s.name}>{rec.deleted ? `Deleted: ${name}` : name}</Text>
      {text !== '' && <Text step="body" selectable style={s.text} numberOfLines={long && !all ? FEW : undefined}>{text}</Text>}
      {long && !all && (
        <Pressable testID="kept-all" accessibilityRole="button" hitSlop={8} onPress={() => setAll(true)}>
          <Text step="small" style={s.link}>Show all</Text>
        </Pressable>
      )}
    </View>
  );
}

function EditCard({ edit, open }: { edit: KeptShown; open: boolean }) {
  const { kept, sharedPartner, sharedPartnerLabel, sharedRecs } = useStore();
  const clock24 = useClock24();
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  const kind = KIND[edit.rec.type] ?? 'item';
  const whose = edit.partner === sharedPartner ? sharedPartnerLabel ?? edit.partner : edit.partner;
  const theirs = canSend(edit, sharedPartner, sharedRecs);
  const files = edit.rec.type === 'note' && (edit.rec.payload.document?.attachments?.length ?? 0) > 0;
  const { name, text } = recWords(edit.rec, clock24);
  const run = (does: () => Promise<string | null>) => {
    setBusy(true); setSaid('');
    void does().then((answer) => { setSaid(answer ?? ''); setBusy(false); }, () => { setSaid('That did not work. It is still kept here.'); setBusy(false); });
  };
  return (
    <View testID="kept-edit" style={s.card}>
      <Text step="small" style={s.meta}>{edit.from ? 'Change to a' : 'New'} {kind} for @{whose}{edit.list ? `, ${edit.list}` : ''}. {when(edit.at, clock24)}</Text>
      <RecText rec={edit.rec} open={open} />
      {edit.unsaved && <Text testID="kept-unsaved" step="small" style={s.bad}>This device could not store it: it is gone when the app closes. Copy it, or make room.</Text>}
      {!theirs && <Text step="small" style={s.meta}>Their list is not shared with you here now, so it cannot be saved there.</Text>}
      {said !== '' && <Text testID="kept-said" step="small" style={s.bad}>{said}</Text>}
      {edit.sending ? <Text step="small" style={s.meta}>Saving…</Text> : (
        <View style={s.row}>
          <Pill compact testID="kept-copy-text" label="Copy" disabled={busy} onPress={() => run(async () => { await Clipboard.setStringAsync([name, text].filter(Boolean).join('\n\n')); return 'Copied.'; })} />
          {theirs && <Pill compact primary testID="kept-again" label="Save to their list" disabled={busy}
            onPress={() => run(async () => (await kept.sendAgain(edit.id) ? null : 'Not saved. It is still kept here.'))} />}
          <Pill compact testID="kept-own" label="Save as my note" disabled={busy} onPress={() => run(() => kept.saveAsNote(edit.id))} />
          <DeletePill testID="kept-delete" onDelete={() => run(async () => (await kept.deleteEdit(edit.id) ? null : 'This device did not let go of it.'))} />
        </View>
      )}
      {files && <Text step="small" style={s.meta}>The files stay in their note: a note of yours gets the words only.</Text>}
    </View>
  );
}

const PLACE: Record<KeptCopy['what'], string> = { own: 'Damaged lists', recipes: 'Damaged recipes from MealMind', local: 'Damaged lists, saved without an account' };

function CopyCard({ copy, gone }: { copy: KeptCopy; gone: () => void }) {
  const { kept } = useStore();
  const clock24 = useClock24();
  const [said, setSaid] = useState('');
  const counts = kindCounts(copy.recs), missed = unreadLine(copy);
  const day = new Date(copy.at);
  return (
    <View testID="kept-copy" style={s.card}>
      <Text step="body" style={s.name}>{PLACE[copy.what]}</Text>
      <Text step="small" style={s.meta}>Copied {when(copy.at, clock24)}. {counts ? `Could be read: ${counts}.` : 'Nothing in it could be read.'}</Text>
      {copy.unsent.length > 0 && <Text step="small" style={s.meta}>{copy.unsent.length === 1 ? 'This change was not sent yet. It is back in your lists:' : `These ${copy.unsent.length} changes were not sent yet. They are back in your lists:`}</Text>}
      {copy.unsent.map((rec) => <RecText key={rec.id} rec={rec} />)}
      <Text testID="kept-unread" step="small" style={missed ? s.bad : s.meta}>{missed ?? 'No unsent change in it was missed.'}</Text>
      {said !== '' && <Text testID="kept-said" step="small" style={s.bad}>{said}</Text>}
      <View style={s.row}>
        <Pill compact testID="kept-raw" label="Save as a file" onPress={() => {
          // The bytes as they were, and what could be read of them: a note's text is stored apart from the bytes.
          void saveTextFile(`${APP_NAME}-damaged-${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}-${two(day.getHours())}${two(day.getMinutes())}.json`,
            JSON.stringify({ app: APP_NAME, copied: day.toISOString(), bytes: copy.raw, read: copy.recs }))
            .then(() => setSaid(''), () => setSaid('The file could not be saved.'));
        }} />
        <DeletePill testID="kept-delete" onDelete={() => { void kept.deleteCopy(copy).then((went) => (went ? gone() : setSaid('This device did not let go of it.'))); }} />
      </View>
    </View>
  );
}

/** `only`: opened from a partner's note, on what is kept of it. */
export function KeptHere({ onClose, only }: { onClose: () => void; only?: { partner: string; id: string } }) {
  const { kept, sharedTrouble, dismissSharedTrouble } = useStore();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const edge = Math.max(24, insets.top, insets.bottom);
  const [copies, setCopies] = useState<KeptCopy[] | 'reading' | 'refused'>('reading');
  const { readCopies } = kept;
  const read = useCallback(() => { void readCopies().then(setCopies, () => setCopies('refused')); }, [readCopies]);
  useEffect(() => { if (!only) read(); }, [only, read]);
  // Its notice says where it is kept: here it has been found.
  useEffect(() => { if (sharedTrouble === 'kept') dismissSharedTrouble(); }, [sharedTrouble, dismissSharedTrouble]);
  const edits = kept.edits.filter((k) => !only || (k.partner === only.partner && k.rec.id === only.id));
  const found = only ? [] : copies;
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <View style={[s.backdrop, edge > 24 && { paddingTop: edge, paddingBottom: edge }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} aria-hidden tabIndex={-1} />
        <View accessibilityViewIsModal testID="kept-here" style={s.panel}>
          <View style={s.head}>
            <Text accessibilityRole="header" style={s.h2}>Kept on this device</Text>
            <Pill testID="kept-done" label="Done" onPress={onClose} />
          </View>
          <Scroll style={{ flexGrow: 0, flexShrink: 1, maxHeight: height - 2 * edge - 120 }} contentContainerStyle={s.inner}>
            {edits.length > 0 && <Text step="small" style={s.meta}>Not saved to your partner’s list. Nothing here is sent until you press it.</Text>}
            {edits.map((edit) => <EditCard key={edit.id} edit={edit} open={edits.length === 1} />)}
            {found === 'reading' ? <Text step="small" style={s.meta}>Reading…</Text>
              : found === 'refused' ? <Text step="small" style={s.bad}>This device could not read the damaged copies. They are still there.</Text>
              : found.map((copy) => <CopyCard key={copy.keys[0]} copy={copy} gone={read} />)}
            {edits.length === 0 && Array.isArray(found) && found.length === 0 && <Text testID="kept-none" step="small" style={s.meta}>Nothing is kept here now.</Text>}
          </Scroll>
        </View>
      </View>
    </Modal>
  );
}

/** In a partner's open note: the line that says some of what was typed in it is only here. Nothing where there is none. */
export function KeptLine({ partner, id }: { partner: string; id: string }) {
  const { kept } = useStore();
  const [open, setOpen] = useState(false);
  const n = kept.edits.filter((k) => k.partner === partner && k.rec.id === id).length;
  if (n === 0 && !open) return null;
  return (
    <>
      {n > 0 && (
        <Pressable testID="shared-note-kept" accessibilityRole="button" style={s.line} onPress={() => setOpen(true)}>
          <Text step="small" style={s.link}>{n === 1 ? 'A change' : `${n} changes`} to this note {n === 1 ? 'was' : 'were'} not saved to their list. See what is kept here</Text>
        </Pressable>
      )}
      {open && <KeptHere only={{ partner, id }} onClose={() => setOpen(false)} />}
    </>
  );
}

const s = themed(() => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#000a', alignItems: 'center', justifyContent: 'center', padding: 24 },
  panel: { width: '100%', maxWidth: 520, flexShrink: 1, gap: 10, backgroundColor: T.surface, borderWidth: RING, borderColor: T.line, borderRadius: 16, padding: ringPad(16) },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  h2: { color: T.text, fontSize: 18, fontWeight: '600', flexShrink: 1 },
  inner: { gap: 10 },
  card: { gap: 8, backgroundColor: T.bg, borderWidth: RING, borderColor: T.line, borderRadius: 12, padding: ringPad(12) },
  words: { gap: 4 },
  name: { color: T.text, fontSize: 15, fontWeight: '600' },
  text: { color: T.text, fontSize: 15, lineHeight: 21 },
  meta: { color: T.dim, fontSize: 13 },
  bad: { color: T.danger, fontSize: 13 },
  link: { color: T.accent, fontSize: 13, fontWeight: '600' },
  line: { alignSelf: 'flex-start', maxWidth: '100%', paddingVertical: 6 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
}));
