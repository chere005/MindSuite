/**
 * IMPORT A RECIPE FROM A PHOTO — usually a handwritten card (the owner's open
 * outcome: "import handwritten recipe notes into MealMind").
 *
 * Take a photo or pick one or more; each is read on the device by the shared
 * OCR engine (components/ocr.ts), parsed into a recipe (core recipeimport.ts)
 * and shown for REVIEW before anything is saved: every field editable, the
 * picture beside the fields (above them on a phone), and the words the reader
 * was unsure of marked twice — boxed on the picture and flagged under the
 * field that holds them. Editing a field clears its flag: it has been looked
 * at. Save makes an ordinary recipe; nothing is written before Save.
 *
 * The picture is not kept with the recipe: notes have no attachments yet
 * (CalMind's note-documents work is unmerged), so the import holds it only
 * while the review is open.
 */
import { useRef, useState } from 'react';
import { Image, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LOW_CONFIDENCE, importedRecipeNote, ingredientText, parseRecipeImport, type PageReading } from '@calmind/core';
import { themed, T } from '../theme';
import { Pill } from '../ui';
import { OCR_UNSUPPORTED, ocrSupported, pickImages, readImages, type PickedImage } from './ocr';

type Row = { id: number; qty: string; unit: string; name: string; sub: boolean; unsure: string[] };
type Line = { id: number; text: string; unsure: string[] };
type Draft = { title: Line; servings: Line; ingredients: Row[]; steps: Line[]; notes: Line };

let nextId = 1;
const line = (text: string, unsure: string[] = []): Line => ({ id: nextId++, text, unsure });

/** The parsed recipe as the review's editable draft. */
export function draftFrom(readings: (PageReading | null)[]): Draft {
  const r = parseRecipeImport(readings.filter((x): x is PageReading => !!x).map((x) => x.lines));
  return {
    title: line(r.title.text, r.title.unsure),
    servings: line(r.servings?.text ?? '', r.servings?.unsure ?? []),
    ingredients: r.ingredients.map((i) => i.subheader
      ? { id: nextId++, qty: '', unit: '', name: i.text, sub: true, unsure: i.unsure }
      : { id: nextId++, qty: i.qty ?? '', unit: i.unit ?? '', name: i.name, sub: false, unsure: i.unsure }),
    steps: r.steps.map((s) => line(s.text, s.unsure)),
    notes: line(r.notes.map((n) => n.text).join('\n'), r.notes.flatMap((n) => n.unsure)),
  };
}

/** The draft as the note it saves. */
export function noteFromDraft(d: Draft): { title: string; body: string } {
  return importedRecipeNote({
    title: d.title.text,
    servings: d.servings.text,
    ingredients: d.ingredients.map((i) => (i.sub ? i.name : ingredientText(i.qty, i.unit, i.name))),
    steps: d.steps.map((s) => s.text),
    notes: d.notes.text.split('\n'),
  });
}

type Stage = { kind: 'choose' } | { kind: 'reading'; done: number; total: number } | { kind: 'review' } | { kind: 'error'; message: string };

export function RecipeImport({ onClose, onSave, initial }: {
  onClose: () => void;
  onSave: (note: { title: string; body: string }) => void;
  /** Already-read pictures (tests and screenshots); skips the picker. */
  initial?: { images: PickedImage[]; readings: (PageReading | null)[] };
}) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= 820;
  const [stage, setStage] = useState<Stage>(initial ? { kind: 'review' } : { kind: 'choose' });
  const [images, setImages] = useState<PickedImage[]>(initial?.images ?? []);
  const [readings, setReadings] = useState<(PageReading | null)[]>(initial?.readings ?? []);
  const [draft, setDraft] = useState<Draft | null>(initial ? draftFrom(initial.readings) : null);
  const [partial, setPartial] = useState('');
  const stopped = useRef(false);

  const start = async (camera: boolean) => {
    if (!ocrSupported()) { setStage({ kind: 'error', message: OCR_UNSUPPORTED }); return; }
    try {
      const picked = await pickImages({ camera });
      if (picked.length === 0) return;
      stopped.current = false;
      setImages(picked);
      setStage({ kind: 'reading', done: 0, total: picked.length });
      let got: (PageReading | null)[];
      try {
        got = await readImages(picked.map((p) => p.uri), (done, total) => setStage({ kind: 'reading', done, total }), () => stopped.current);
        setPartial('');
      } catch (err) {
        const carried = (err as { readings?: (PageReading | null)[] }).readings;
        if (!carried) throw err;
        got = carried;
        setPartial((err as Error).message);
      }
      const d = draftFrom(got);
      if (!d.title.text && d.ingredients.length === 0 && d.steps.length === 0 && !d.notes.text) {
        setStage({ kind: 'error', message: 'No text found in that photo — try a straighter, brighter shot.' });
        return;
      }
      setReadings(got);
      setDraft(d);
      setStage({ kind: 'review' });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') { setStage({ kind: 'choose' }); return; }
      setStage({ kind: 'error', message: err instanceof Error ? err.message : 'could not read the photos' });
    }
  };

  const edit = (fn: (d: Draft) => Draft) => setDraft((d) => (d ? fn(d) : d));
  const setLine = (key: 'title' | 'servings' | 'notes', text: string) => edit((d) => ({ ...d, [key]: { ...d[key], text, unsure: [] } }));
  const setRow = (id: number, patch: Partial<Row>) => edit((d) => ({ ...d, ingredients: d.ingredients.map((r) => (r.id === id ? { ...r, ...patch, unsure: [] } : r)) }));
  const setStep = (id: number, text: string) => edit((d) => ({ ...d, steps: d.steps.map((s) => (s.id === id ? { ...s, text, unsure: [] } : s)) }));

  const picture = (
    <View style={wide ? s.picWide : s.picPhone} testID="import-pictures">
      <ScrollView contentContainerStyle={s.picList}>
        {images.map((img, i) => {
          const r = readings[i];
          const ratio = r ? r.width / r.height : img.width && img.height ? img.width / img.height : 0.75;
          return (
            <View key={img.uri + i} style={[s.picFrame, { aspectRatio: ratio }]}>
              <Image source={{ uri: img.uri }} style={s.pic} resizeMode="contain" accessibilityLabel={`Photo ${i + 1}`} />
              {r?.lines.flatMap((l) => l.words).filter((w) => w.confidence < LOW_CONFIDENCE).map((w, k) => (
                <View key={k} testID="import-unsure-box" pointerEvents="none" style={[s.box, { left: `${w.x * 100}%`, top: `${w.y * 100}%`, width: `${w.width * 100}%`, height: `${w.height * 100}%` }]} />
              ))}
              {!r && <Text style={s.picNote}>This photo could not be read.</Text>}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );

  let body: React.ReactNode = null;
  if (stage.kind === 'choose') {
    body = (
      <View style={s.center}>
        <Text style={s.lead}>Photograph a recipe card, or pick photos of one. It is read on this device and shown to you to check before anything is saved.</Text>
        <View style={s.chooseRow}>
          {Platform.OS !== 'web' && <Pill testID="import-camera" primary label="Take photo" onPress={() => void start(true)} />}
          <Pill testID="import-library" primary={Platform.OS === 'web'} label="Choose photos" onPress={() => void start(false)} />
        </View>
      </View>
    );
  } else if (stage.kind === 'reading') {
    body = (
      <View style={s.center}>
        <Text style={s.lead} testID="import-progress">{stage.done === 0 ? 'Loading the reader…' : `Reading ${stage.done}/${stage.total}…`}</Text>
        <Pill label="Stop" onPress={() => { stopped.current = true; }} />
      </View>
    );
  } else if (stage.kind === 'error') {
    body = (
      <View style={s.center}>
        <Text style={s.error} testID="import-error">{stage.message}</Text>
        <Pill label="Try again" onPress={() => setStage({ kind: 'choose' })} />
      </View>
    );
  } else if (draft) {
    const unsureCount = [draft.title, draft.servings, draft.notes, ...draft.steps].filter((x) => x.unsure.length).length + draft.ingredients.filter((r) => r.unsure.length).length;
    const form = (
      <ScrollView style={s.form} contentContainerStyle={s.formIn} keyboardShouldPersistTaps="handled" testID="import-form">
        {partial ? <Text style={s.error}>{partial}</Text> : null}
        <Text style={s.hint} testID="import-unsure-count">
          {unsureCount === 0 ? 'Check the fields against the photo, then save.' : `${unsureCount} ${unsureCount === 1 ? 'field has' : 'fields have'} words the reader was unsure of — marked below and boxed on the photo.`}
        </Text>
        <Label text="Title" />
        <Input testID="import-title" value={draft.title.text} unsure={draft.title.unsure} onChangeText={(t) => setLine('title', t)} placeholder="Recipe name" big />
        <Label text="Serves" />
        <Input testID="import-servings" value={draft.servings.text} unsure={draft.servings.unsure} onChangeText={(t) => setLine('servings', t)} narrow />
        <Label text={`Ingredients (${draft.ingredients.filter((r) => !r.sub).length})`} />
        {draft.ingredients.map((r, i) => (
          <View key={r.id} testID="import-ingredient">
            <View style={s.row}>
              {r.sub ? (
                <TextInput style={[s.input, s.flex, s.subInput, r.unsure.length > 0 && s.inputUnsure]} value={r.name} onChangeText={(t) => setRow(r.id, { name: t })} placeholderTextColor={T.muted} />
              ) : (
                <>
                  <TextInput testID={`import-qty-${i}`} accessibilityLabel="Amount" style={[s.input, s.qty, r.unsure.length > 0 && s.inputUnsure]} value={r.qty} onChangeText={(t) => setRow(r.id, { qty: t })} />
                  <TextInput testID={`import-unit-${i}`} accessibilityLabel="Unit" style={[s.input, s.unit, r.unsure.length > 0 && s.inputUnsure]} value={r.unit} onChangeText={(t) => setRow(r.id, { unit: t })} />
                  <TextInput testID={`import-name-${i}`} accessibilityLabel="Ingredient" style={[s.input, s.flex, r.unsure.length > 0 && s.inputUnsure]} value={r.name} onChangeText={(t) => setRow(r.id, { name: t })} placeholderTextColor={T.muted} />
                </>
              )}
              <Remove label="Remove ingredient" onPress={() => edit((d) => ({ ...d, ingredients: d.ingredients.filter((x) => x.id !== r.id) }))} />
            </View>
            <Unsure words={r.unsure} />
          </View>
        ))}
        <View style={s.addRow}><Pill compact label="+ Ingredient" onPress={() => edit((d) => ({ ...d, ingredients: [...d.ingredients, { id: nextId++, qty: '', unit: '', name: '', sub: false, unsure: [] }] }))} /></View>
        <Label text={`Steps (${draft.steps.length})`} />
        {draft.steps.map((st, i) => (
          <View key={st.id} testID="import-step">
            <View style={s.row}>
              <Text style={s.stepNo}>{i + 1}.</Text>
              <TextInput testID={`import-step-${i}`} multiline style={[s.input, s.flex, s.multi, st.unsure.length > 0 && s.inputUnsure]} value={st.text} onChangeText={(t) => setStep(st.id, t)} placeholderTextColor={T.muted} />
              <Remove label="Remove step" onPress={() => edit((d) => ({ ...d, steps: d.steps.filter((x) => x.id !== st.id) }))} />
            </View>
            <Unsure words={st.unsure} />
          </View>
        ))}
        <View style={s.addRow}><Pill compact label="+ Step" onPress={() => edit((d) => ({ ...d, steps: [...d.steps, line('')] }))} /></View>
        <Label text="Notes" />
        <Input testID="import-notes" value={draft.notes.text} unsure={draft.notes.unsure} onChangeText={(t) => setLine('notes', t)} placeholder="Anything else on the card" multiline />
        <View style={{ height: 24 }} />
      </ScrollView>
    );
    body = wide ? <View style={s.split}>{picture}{form}</View> : <View style={s.flex}>{picture}{form}</View>;
  }

  return (
    <Modal animationType="slide" onRequestClose={onClose}>
      <View style={[s.page, { paddingTop: insets.top, paddingBottom: insets.bottom }]} testID="recipe-import-sheet">
        <View style={s.head}>
          <Pill testID="import-cancel" label="Cancel" onPress={() => { stopped.current = true; onClose(); }} />
          <Text style={s.title} numberOfLines={1}>Import from photo</Text>
          {stage.kind === 'review' && draft ? (
            <Pill testID="import-save" primary label="Save recipe" disabled={!draft.title.text.trim() && draft.ingredients.length === 0 && draft.steps.length === 0} onPress={() => onSave(noteFromDraft(draft))} />
          ) : <View style={s.headSpacer} />}
        </View>
        {body}
      </View>
    </Modal>
  );
}

function Label({ text }: { text: string }) {
  return <Text style={s.label}>{text}</Text>;
}

function Input({ unsure, big, narrow, ...props }: React.ComponentProps<typeof TextInput> & { unsure: string[]; big?: boolean; narrow?: boolean }) {
  return (
    <View>
      <TextInput placeholderTextColor={T.muted} {...props} style={[s.input, big && s.big, narrow && s.narrow, props.multiline && s.multi, unsure.length > 0 && s.inputUnsure]} />
      <Unsure words={unsure} />
    </View>
  );
}

/** The words to check, under the field that holds them. */
function Unsure({ words }: { words: string[] }) {
  if (words.length === 0) return null;
  return (
    <View style={s.unsureRow} testID="import-unsure">
      <Text style={s.unsureLead}>Check:</Text>
      {words.map((w, i) => <Text key={i} style={s.unsureWord}>{w}</Text>)}
    </View>
  );
}

function Remove({ onPress, label }: { onPress: () => void; label: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={8} style={s.remove}>
      <Text style={s.removeText}>×</Text>
    </Pressable>
  );
}

const s = themed(() => StyleSheet.create({
  page: { flex: 1, backgroundColor: T.bg },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: T.line },
  title: { flex: 1, textAlign: 'center', color: T.text, fontSize: 17, fontWeight: '600' },
  headSpacer: { width: 96 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, padding: 24 },
  chooseRow: { flexDirection: 'row', gap: 12, flexWrap: 'wrap', justifyContent: 'center' },
  lead: { color: T.dim, fontSize: 15, textAlign: 'center', maxWidth: 420, lineHeight: 21 },
  error: { color: T.overdue, fontSize: 14, textAlign: 'center', maxWidth: 420, marginBottom: 8 },
  split: { flex: 1, flexDirection: 'row' },
  flex: { flex: 1 },
  picWide: { width: '44%', maxWidth: 640, borderRightWidth: 1, borderRightColor: T.line, backgroundColor: T.surface },
  picPhone: { maxHeight: 240, borderBottomWidth: 1, borderBottomColor: T.line, backgroundColor: T.surface },
  picList: { padding: 12, gap: 12 },
  picFrame: { width: '100%', position: 'relative', backgroundColor: T.surface2, borderRadius: 6, overflow: 'hidden' },
  pic: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, width: '100%', height: '100%' },
  picNote: { position: 'absolute', bottom: 8, left: 8, right: 8, color: T.overdue, fontSize: 13, textAlign: 'center' },
  box: { position: 'absolute', borderWidth: 2, borderColor: T.overdue, backgroundColor: 'rgba(240,168,96,0.18)', borderRadius: 3 },
  form: { flex: 1 },
  formIn: { padding: 16, gap: 6, maxWidth: 680, width: '100%', alignSelf: 'center' },
  hint: { color: T.muted, fontSize: 13, marginBottom: 4 },
  label: { color: T.muted, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 14 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  input: { color: T.text, backgroundColor: T.surface, borderWidth: 1, borderColor: T.line, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15, minHeight: 40 },
  inputUnsure: { borderColor: T.overdue },
  big: { fontSize: 18, fontWeight: '600' },
  narrow: { width: 120 },
  multi: { minHeight: 40, textAlignVertical: 'top' },
  qty: { width: 64 },
  unit: { width: 72 },
  subInput: { fontWeight: '600' },
  stepNo: { color: T.muted, width: 22, paddingTop: 10, textAlign: 'right' },
  addRow: { flexDirection: 'row', marginTop: 4 },
  remove: { width: 32, height: 40, alignItems: 'center', justifyContent: 'center' },
  removeText: { color: T.muted, fontSize: 20 },
  unsureRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 4, marginBottom: 2 },
  unsureLead: { color: T.overdue, fontSize: 12 },
  unsureWord: { color: T.text, fontSize: 12, backgroundColor: 'rgba(240,168,96,0.22)', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1, overflow: 'hidden' },
}));
