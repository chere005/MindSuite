/**
 * Notes: folder blocks with gold sections, a note row opens the editor — title
 * plus a plain-text body autosaving on the store's debounce. Notes never
 * convert out and never repeat; a date in the title puts one on the calendar.
 */
import { RING, ringPad } from '../ring';
import React, { useEffect, useMemo, useState, useRef } from 'react';
import { Dimensions, Keyboard, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput, usePhoneText } from '../Typography';
import { dayLabelFor } from '../daylabel';
import { listedFolders, navFolders, noteType, setNoteType, addDailyLogCard, updateDailyLogCard, removeDailyLogCard, noteMarkdown, noteBulletDots, type Note, type NoteType, chefDateOf, setChefDate, dayHeading, LONG_PRESS_MS, defaultNoteTitle, looksLikeDefaultNoteTitle, deleteSection, renameSection, sectionNameTaken, byRecOrd, ingredientParts, isRecipeNote, joinRecipeBody, richLines, scaleRecipeBody, splitRecipeBody, duplicateItem, prefsPut, moveNote, moveSection, moveSectionEmptyingFolder, newId, insertTimestamp, nowStr, ordBetween, parseWhenFromText, stampParts, todayStr, type Rec, sharedEdit, splitNote, noteTooLong, phpJsonBytes, MAX_PAYLOAD_BYTES } from '@calmind/core';
import * as Clipboard from 'expo-clipboard';
import { useStore } from '../store';
import { UnitBadge } from '../components/IngredientBadge';
import { RichText } from '../components/RichText';
import { TitleInput } from '../components/TitleInput';
import { useNav } from '../nav';
import { themed, T } from '../theme';
import { TopBar } from '../chrome';
import { FolderPick, useFolderView } from '../components/FolderPick';
import { windowOpen } from '../components/windowfocus';
import { CircleBtn, ConfirmDelete, DayPickBtn, DeletePill, Field, FoldCaret, Pill, Scroll, TOPBAR_CTRL, TOPBAR_DOT_TOP, WebHitSlop } from '../ui';
import { SECTION_IN, useListText } from '../listlayout';
import { useToday } from '../today';
import { useFolds } from '../folds';
import { useClock24 } from '../useClock24';
import { DayPick } from '../components/DayPick';
import { Dropdown } from '../components/Dropdown';
import { DropLine, flatKey, useRowDrag } from '../components/rowdrag';
import { dropTarget, slotEntries } from '../components/rowslots';
import { useSectionDrag, type SectionSlot } from '../components/sectiondrag';
import { useSwipeLeft } from '../components/swiperow';
import { Chevron } from '../components/Chevron';
import { ChefHatGlyph, ClockGlyph } from '../components/KindIcons';
import { STORAGE_FULL_TEXT, SyncDot, syncWord } from '../components/SyncDot';
import { useToast } from '../components/Toast';
import { EditExit } from '../components/EditExit';
import { RecipeEditor } from './RecipeEditor';
import { ItemModal } from '../components/ItemModal';
import { NoteBodyInput, type NoteInputReveal } from '../components/NoteBodyInput';
import { NoteAttachments } from '../components/NoteAttachments';
import { useNotesPane } from '../components/NotesPane';
import { useListNav, type ListNav } from '../components/listnav';
import { FROM_CHEF } from '../components/WideListNav';
import { KeptLine } from '../components/KeptHere';
import { useSaveOnLeave } from '../usekept';
import { useWide } from '../components/WideFrame';

// Half, as written, and double — the three a cook actually asks for.
// The id stays ASCII: it reaches native as an accessibility identifier, and
// adb/XCUITest are no place to be matching on '½'.
const SCALES: [number, string, string][] = [[0.5, '½×', 'half'], [1, '1×', 'one'], [2, '2×', 'double']];

/**
 * State that belongs to whichever note is open, and lets go by itself.
 *
 * Three real bugs tonight were one shape: something the screen remembered
 * about the note you just left. A half-typed draft shown as the next note's
 * body, an armed delete turning the next note's two-press delete into one
 * press, a text selection measured in a body that is no longer on screen.
 * Each was safe alone and dangerous the moment you moved between notes, which
 * is simply how anyone reads a recipe collection.
 *
 * Resetting them in an effect works and has to be remembered every time a new
 * piece of state is added — and being remembered every time is exactly what
 * this failed at. Declared through here instead, state resets during the
 * render in which the note changes, so the wrong value is never shown even
 * once, and the next person gets it for free.
 */
function useNoteScoped<T>(noteId: string | null, initial: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [value, setValue] = useState<T>(initial);
  const [seen, setSeen] = useState(noteId);
  if (seen !== noteId) {
    setSeen(noteId);
    setValue(initial);
  }
  return [value, setValue];
}

/**
 * The rendered body — one renderer for the own and the shared note, so the
 * treatment cannot drift. An ingredient bullet wears its measure as the
 * iconized badge (the owner, 2026-08-18) with only the NAME in the line's text; a
 * bullet is an ingredient while the walk is inside the **Ingredients**
 * heading and no other bold heading has ended it — the same structural read
 * fromMarkers makes, done here on richLines' output. Scaling costs nothing:
 * the caller hands in the already-scaled body, so the badge reads "3 cups"
 * at 1½× exactly as the text used to.
 *
 * `badges` is passed only by the recipe CARD. A plain note that happens to
 * carry the heading — the owner's hand-written ones do — keeps every word of its
 * lines exactly as typed (2026-08-19: the raw text, like it was).
 */
function RichBody({ body, onLine, badges }: { body: string; onLine?: (text: string) => void; badges?: boolean }) {
  let inIngredients = false;
  return (
    <>
      {richLines(body).map((ln, i) => {
        const boldHead = ln.kind === 'plain' && ln.runs.length === 1 && !!ln.runs[0]!.bold;
        // A bold line ending in ':' is a SUBHEADER ("For the béchamel:") —
        // it subdivides the block it is in rather than ending it, so the
        // bullets after it keep their badges.
        if (boldHead && !/:$/.test(ln.runs[0]!.text.trim())) inIngredients = /^ingredients$/i.test(ln.runs[0]!.text.trim());
        const raw = ln.runs.map((r) => r.text).join('');
        const parts = badges && !boldHead && inIngredients && ln.kind === 'bullet' ? ingredientParts(raw) : null;
        // Tap an ingredient or a step and it becomes a REMINDER (the owner,
        // 2026-08-18) — only where the caller offers the handler, which is
        // the recipe card of your own note and nowhere else.
        const press = onLine && !boldHead && (ln.kind === 'number' || (inIngredients && ln.kind === 'bullet'))
          ? () => onLine(raw)
          : undefined;
        const content = parts?.qty ? (
          <>
            {/* RichText, not a bare <Text>: this branch joined the runs back
                into a plain string to get at the name, which printed the
                asterisks it had just parsed away (the owner, 2026-08-20). */}
            <RichText text={parts.name || raw} style={s.rtText} />
            <UnitBadge qty={parts.qty} unit={parts.unit} />
          </>
        ) : ln.runs.some((r) => stampParts(r.text).some((p) => p.stamp)) ? (
          <StampLine runs={ln.runs} quote={ln.kind === 'quote'} />
        ) : (
          <Text style={[s.rtText, ln.kind === 'quote' && s.rtQuoteText]}>
            {ln.runs.map((r, j) => (
              <Text key={j} style={[r.bold && s.rtBold, r.italic && s.rtItalic, r.under && s.rtUnder]}>
                {r.text || (ln.runs.length === 1 ? ' ' : '')}
              </Text>
            ))}
          </Text>
        );
        return (
          <View key={i} style={[s.rtLine, ln.kind === 'quote' && s.rtQuote, ln.kind === 'number' && s.rtStep]}>
            {ln.kind === 'bullet' && <Text style={s.rtDot}>•</Text>}
            {ln.kind === 'number' && <Text style={s.rtNum}>{ln.num}</Text>}
            {press ? (
              <Pressable testID="recipe-line" style={s.rtPress} onPress={press}>
                {content}
              </Pressable>
            ) : (
              content
            )}
          </View>
        );
      })}
    </>
  );
}

function DoneBar() {
  const frameRef = useRef<View | null>(null);
  const [pageFrame, setPageFrame] = useState<{ y: number; height: number } | null>(null);
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const frame = Keyboard.addListener('keyboardWillChangeFrame', (event) => {
      const top = event.endCoordinates.screenY;
      setKeyboardTop(top);
      setVisible(top < Dimensions.get('screen').height);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      setVisible(false);
      setKeyboardTop(null);
    });
    return () => { frame.remove(); hide.remove(); };
  }, []);
  if (Platform.OS !== 'ios') return null;
  const bottom = pageFrame && keyboardTop !== null
    ? Math.max(0, pageFrame.y + pageFrame.height - keyboardTop)
    : 0;
  return (
    <View
      ref={frameRef}
      pointerEvents={visible ? 'box-none' : 'none'}
      style={StyleSheet.absoluteFill}
      onLayout={() => frameRef.current?.measureInWindow((_x, y, _width, height) => setPageFrame({ y, height }))}
    >
      <View style={[s.kbBarOverlay, { bottom }]}>
        <View style={[s.kbBar, !visible && s.kbBarHidden]} accessibilityElementsHidden={!visible}>
          <Pressable testID="kb-done" accessibilityRole="button" onPress={() => Keyboard.dismiss()} hitSlop={10}>
            <Text style={s.kbDone}>Done</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function DailyLogField({ label, value, onChange, onEnsureVisible = () => {} }: { label: string; value: string; /** `was`: what the field held before, which another device may have changed since. */ onChange: (text: string, was: string) => void; onEnsureVisible?: NoteInputReveal }) {
  const [draft, setDraft] = useState<string | null>(null);
  const was = useRef(value);
  return (
    <View style={s.logFieldWrap}>
      <Text style={s.logLabel}>{label}</Text>
      <NoteBodyInput
        testID={`daily-${label.toLowerCase()}`}
        accessibilityLabel={label}
        multiline
        bulletDots
        onEnsureVisible={onEnsureVisible}
        style={s.logField}
        value={draft ?? value}
        placeholder={`${label}…`}
        placeholderTextColor={T.muted}
        onFocus={() => { was.current = value; setDraft(noteBulletDots(value)); }}
        onBlur={() => setDraft(null)}
        onChangeText={(text) => { setDraft(text); onChange(text, was.current); was.current = text; }}
      />
    </View>
  );
}

function DailyLogCards({ note, onChange, onType, onEnsureVisible = () => {} }: { note: Note; onChange: (next: Note) => void; onType: (typed: (n: Note) => Note, seen: (n: Note) => Note) => void; onEnsureVisible?: NoteInputReveal }) {
  const phone = usePhoneText();
  const today = useToday();
  const [dateFor, setDateFor] = useState<string | null>(null);
  return (
    <View testID="daily-log" style={s.logStack}>
      {note.body !== '' && <NoteBodyInput testID="daily-log-intro" style={s.bodyBank} multiline value={note.body} onChangeText={(body) => onChange({ ...note, body })} />}
      <View style={s.logHead}>
        <Text style={s.logHeading}>Daily log</Text>
        <Pressable testID="daily-log-add" accessibilityRole="button" accessibilityLabel="Add daily log card" style={s.logAdd}
          onPress={() => { Keyboard.dismiss(); onChange(addDailyLogCard(note, newId(), todayStr())); }}>
          <Text step="keep" style={s.logPlus}>+</Text>
        </Pressable>
      </View>
      {(note.logCards ?? []).map((card) => (
        <View key={card.id} testID="daily-log-card" style={s.logCard}>
          <View style={s.logHead}>
            <Text step="small" style={s.logDay}>{dayLabelFor(dayHeading(card.date, today), phone)}</Text>
            <DayPickBtn value={card.date} onPress={() => setDateFor(dateFor === card.id ? null : card.id)} />
            <DeletePill key={card.id} onDelete={() => onChange(removeDailyLogCard(note, card.id))} />
          </View>
          {dateFor === card.id && <DayPick value={card.date} allowClear={false}
            onPick={(date) => { onChange(updateDailyLogCard(note, card.id, { date: date ?? card.date })); setDateFor(null); }}
            onClose={() => setDateFor(null)} />}
          {(['food', 'exercise', 'mood', 'graffirmations'] as const).map((field) => (
            <DailyLogField key={field} label={field[0]!.toUpperCase() + field.slice(1)} value={card[field] ?? ''}
              onEnsureVisible={onEnsureVisible}
              onChange={(value, was) => onType((n) => updateDailyLogCard(n, card.id, { [field]: value }), (n) => updateDailyLogCard(n, card.id, { [field]: was }))} />
          ))}
        </View>
      ))}
    </View>
  );
}

/**
 * A line carrying a timestamp, the stamp drawn as a small card in the recipe
 * card's own dress — accent bar on the left, the tinted inset, its tag type —
 * with the clock the pill wears (the owner, 2026-10-27: "pretty formatting like a
 * recipe card"). A wrapping ROW of pieces rather than a View inside a Text:
 * inline views sit on the baseline differently on each platform, and this
 * line has to look the same in Safari, on the phone and on the desktop.
 */
function StampLine({ runs, quote }: { runs: { text: string; bold?: boolean; italic?: boolean; under?: boolean }[]; quote: boolean }) {
  const items: React.ReactNode[] = [];
  let group: React.ReactNode[] = [];
  const flush = () => {
    if (group.length) items.push(<Text key={items.length} style={[s.rtText, quote && s.rtQuoteText]}>{group}</Text>);
    group = [];
  };
  runs.forEach((r, j) => {
    const parts = stampParts(r.text);
    parts.forEach((p, k) => {
      if (p.stamp) {
        flush();
        items.push(
          <View key={items.length} testID="note-stamp-chip" style={s.stampChip}>
            <ClockGlyph color={T.accent} size={12} />
            <Text style={s.stampText}>{p.text.replace(' at ', ' · ')}</Text>
          </View>,
        );
        return;
      }
      // The spaces beside a card are the row's gap now, not a second one.
      let t = p.text;
      if (k > 0) t = t.replace(/^\s+/, '');
      if (k < parts.length - 1) t = t.replace(/\s+$/, '');
      if (t) group.push(<Text key={`${j}.${k}`} style={[r.bold && s.rtBold, r.italic && s.rtItalic, r.under && s.rtUnder]}>{t}</Text>);
    });
  });
  flush();
  return <View style={s.stampLine}>{items}</View>;
}

/**
 * The whole rendered body: prose on its banks, the recipe as an INSET card
 * (the owner, 2026-08-18: "recipes should have a nice inset formatting in the
 * note"). The card is for notes the Recipe page SAVED — `recipe` here is
 * core's isRecipeNote — not for any body wearing the marker shape: the owner's
 * hand-written notes wear it and stay plain (2026-08-19). The tap-to-remind
 * handler and the badges reach only the card's rows.
 */
function NoteBody({ body, recipe, onLine }: { body: string; recipe: boolean; onLine?: (text: string) => void }) {
  const split = recipe ? splitRecipeBody(body) : null;
  if (!split) return <RichBody body={body} />;
  return (
    <>
      {split.before !== '' && <RichBody body={split.before} />}
      <View testID="recipe-card" style={s.recipeCard}>
        <Text style={s.recipeTag}>Recipe</Text>
        <RichBody body={split.recipe} onLine={onLine} badges />
      </View>
      {split.after !== '' && <RichBody body={split.after} />}
    </>
  );
}

/** A recipe note's parts. Its marks can go while it is open: another device's version of the text may have none. */
const recipeSplit = (body: string) => splitRecipeBody(body) ?? { before: body, recipe: '', after: '' };

export function Notes({ openNoteId, onOpenConsumed }: { openNoteId?: string | null; onOpenConsumed?: () => void }) {
  const list = useListText();
  const today = useToday();
  const store = useStore();
  const phone = usePhoneText();
  const { recs, mutate, sharedRecs, sharedPartnerLabel, syncState, persistFailed, chefRecs } = store;
  // Notes the server refused as too long (#84 names them, #75 offers the way
  // out). Optional: an edition with no server has no refusals to report.
  const refusedNoteIds = new Set(
    ((store as typeof store & { refusedNotes?: { id: string }[] }).refusedNotes ?? []).map((n) => n.id),
  );
  // Refused because the account's note storage is full: said in the editor in its own words, never as too long.
  const storageFullIds = new Set((store as typeof store & { storageFullIds?: string[] }).storageFullIds ?? []);
  const nav = useNav();
  const clock24 = useClock24();
  const folderView = useFolderView('notes');
  const { view, visible: visibleFolders, visibleShared, sharedView, sharedPartner } = folderView;
  const setNotePrefs = (lastView: string) => mutate((e) => e.put(prefsPut(recs, 'notes', { lastView })));
  const [openId, setOpenId] = useState<string | null>(null);
  /** The note open in a partner's folder (SharedNotes), which goes with that page. */
  const [openShared, setOpenShared] = useState<Rec<'note'> | null>(null);
  useEffect(() => { if (!sharedView) setOpenShared(null); }, [sharedView]);
  const [sel, setSel] = useNoteScoped(openId, { start: 0, end: 0 });
  const [dateOpen, setDateOpen] = useNoteScoped(openId, false);
  const [bodyEditing, setBodyEditing] = useNoteScoped(openId, false);
  // While the cursor is in the body, the field holds its own copy of the text.
  // The record still gets every keystroke — this only stops the 30s poll from
  // pulling a newer version from another device out from under a half-typed
  // sentence. Reading stale text for as long as you are typing is the same
  // bargain every editor makes; losing the sentence is not.
  const [draft, setDraft] = useNoteScoped<string | null>(openId, null);
  // The record that copy was taken from, and what has been saved of it since.
  // A version that arrives meanwhile is merged with what is typed next, never
  // written over (SyncEngine.edit).
  const seen = React.useRef<Rec<'note'> | null>(null);
  const titleOpen = React.useRef(false);
  // The title has no edit mode — it is always a live field. TitleInput keeps
  // its own text while it is open (titleFieldState.ts, #167), so no draft here.
  // Doubling a recipe is a way of READING it, not an edit — nothing is
  // written, and 1× is always one tap away.
  const [scale, setScale] = useNoteScoped(openId, 1);
  const [recipeOpen, setRecipeOpen] = useNoteScoped(openId, false);
  const [typePickerSession, setTypePickerSession] = useNoteScoped(openId, 0);
  // The recipe-note editor splits into [above][blob][below] (the owner,
  // 2026-08-18): the blob is the marker region, not editable here and not
  // removable at all — its content is the Recipe page's business. The two
  // banks keep their own drafts so a trailing newline mid-thought is not
  // trimmed away by the canonical join the STORE receives.
  const [beforeDraft, setBeforeDraft] = useNoteScoped<string | null>(openId, null);
  const [afterDraft, setAfterDraft] = useNoteScoped<string | null>(openId, null);
  /** The bank typed in last and where its caret is: `sel` is the plain body's, and stale here. */
  const bank = React.useRef<{ at: 'before' | 'after'; start: number; end: number } | null>(null);
  // A hop between the two banks must not read as leaving the editor: each
  // blur arms a short fuse, the other's focus defuses it.
  const partsBlurTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const partFocus = () => {
    cancelBodyFocus(); // the focus owed to the bank above since the editor opened: this one was picked by hand
    collapseBodyAfterHide.current = false;
    if (titleFocusFrame.current !== null) {
      cancelAnimationFrame(titleFocusFrame.current);
      titleFocusFrame.current = null;
    }
    if (partsBlurTimer.current) {
      clearTimeout(partsBlurTimer.current);
      partsBlurTimer.current = null;
    }
  };
  const partBlur = () => {
    partsBlurTimer.current = setTimeout(() => {
      partsBlurTimer.current = null;
      if (Platform.OS !== 'web' && Keyboard.isVisible()) {
        collapseBodyAfterHide.current = true;
      } else {
        setBodyEditing(false);
        setDraft(null);
        setBeforeDraft(null);
        setAfterDraft(null);
      }
    }, 120);
  };
  // What a tapped ingredient or step is becoming: the reminder sheet's text.
  const [remindText, setRemindText] = useState<string | null>(null);

  const swipe = useSwipeLeft();
  // The suite's page edit mode: long-press a row to enter, tap away or
  // Escape to leave; grips and row controls exist only inside it.
  const [pageEdit, setPageEdit] = useState(false);
  /** The editor's Copy says so in a popup — see components/Toast. */
  const toast = useToast();
  /** Which note the mini date editor is open for, or null. */
  const [dateFor, setDateFor] = useState<string | null>(null);
  /** What is being TYPED in that sheet, before it parses into a real date. */
  const [listPickOpen, setListPickOpen] = useState(false);
  /**
   * Was this editor reached from another TAB (the calendar's day panel, the
   * Add sheet) rather than from the notes list?
   *
   * The owner: the editor's back should return to where you came from. "← All
   * notes" always went to the list, so opening a note from the calendar and
   * pressing back left you in Notes — one tab away from what you were doing.
   */
  const cameFromTab = useRef(false);
  const editorScrollRef = useRef<React.ComponentRef<typeof Scroll> | null>(null);
  const revealFocusedEditorField = useRef<(() => void) | null>(null);
  const editorScrollOffset = useRef(0);
  const editorKeyboardTop = useRef<number | null>(null);
  useEffect(() => {
    editorScrollOffset.current = 0;
    revealFocusedEditorField.current = null;
  }, [openId]);
  const revealEditorField: NoteInputReveal = (field, caret) => {
    if (Platform.OS === 'web' || !field.isFocused()) return;
    revealFocusedEditorField.current = () => revealEditorField(field, caret);
    // Measure in window coordinates: this scroll view starts below the editor
    // header and ends above the persistent tab bar, so RN's full-screen
    // scrollResponder keyboard calculation uses the wrong origin here.
    requestAnimationFrame(() => field.measureInWindow((_x, fieldY, _width, fieldHeight) => {
      const viewport = editorScrollRef.current?.getNativeScrollRef() as unknown as View | null;
      viewport?.measureInWindow((_sx, scrollY, _sw, scrollHeight) => {
        if (!field.isFocused()) return;
        const keyboardTop = editorKeyboardTop.current;
        const visibleBottom = Math.min(scrollY + scrollHeight, keyboardTop ?? Infinity) - (keyboardTop === null ? 0 : 52);
        // A tall input cannot fit as a whole. Only reveal its bottom when
        // the latest caret is at the tail; tapping an earlier line must keep
        // that line in view, including while these measurements are pending.
        const current = caret.current;
        const atTail = current !== null && current.selection.start === current.text.length && current.selection.end === current.text.length;
        if (fieldHeight > visibleBottom - scrollY && !atTail) return;
        const overflow = fieldY + fieldHeight - visibleBottom;
        if (overflow > 0) editorScrollRef.current?.scrollTo({ y: editorScrollOffset.current + overflow, animated: true });
      });
    }));
  };
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const eventName = Platform.OS === 'ios' ? 'keyboardWillChangeFrame' : 'keyboardDidShow';
    const show = Keyboard.addListener(eventName, (event) => {
      editorKeyboardTop.current = event.endCoordinates.screenY;
      const reveal = revealFocusedEditorField.current;
      if (reveal) setTimeout(reveal, 0);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => { editorKeyboardTop.current = null; });
    return () => { show.remove(); hide.remove(); revealFocusedEditorField.current = null; };
  }, []);
  // Two levels, one hook each — see folds.ts for what the six hand-rolled
  // copies of this had drifted into. The old local names are kept so every
  // read below still says what it means.
  const sectionFolds = useFolds('calmind.folded.notes');
  const folderFolds = useFolds('calmind.foldedFolders.notes');
  const nfolded = sectionFolds.shut;
  const foldedFolders = folderFolds.shut;
  const toggleNFold = sectionFolds.toggle;
  const toggleFolderFold = folderFolds.toggle;
  useEffect(() => {
    if (!pageEdit || typeof document === 'undefined') return;
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape' && !windowOpen()) setPageEdit(false); };
    // Capture phase: a focused field can swallow Escape before it bubbles.
    document.addEventListener('keydown', onKey, true);
    // The suite's rule, the same one Reminders uses: a tap leaves edit mode
    // unless it lands on the thing you are editing or an edit control. Notes
    // had the identical gap and I fixed only Reminders first — same two ways
    // out, Escape and an invisible strip at the bottom of the scroll content,
    // neither of which exists on a phone.
    // What may swallow a click and still MEAN "stay in edit mode".
    //
    // This was once just role/input/textarea, on the belief that every row and
    // button is a react-native-web Pressable and those do not propagate their
    // click to document. That belief was WRONG: RNW only sets role="button"
    // when accessibilityRole is given, and a plain <Pressable> — which is what
    // a row is — renders a bare <div> whose click bubbles all the way up. So
    // the rule was closing edit mode on the very long-press that opened it,
    // and the Notes spec caught it the moment the collapse-all stopped being
    // the first thing in the row.
    //
    // Named prefixes, not a whole screen's: '[data-testid^="cal-"]' was tried
    // and it kept the day's own TITLE, which is a label and must exit.
    const KEEP = [
      '[role="button"]', 'input', 'textarea', 'select',
      '[data-testid^="note-"]', '[data-testid^="nsec-"]', '[data-testid^="sec"]',
      '[data-testid^="fold"]', '[data-testid^="pick-"]', '[data-testid^="tab-"]',
    ].join(',');
    // The click that BELONGS to the gesture that opened edit mode must not
    // also close it. A long-press flips pageEdit at ~480ms, the grips appear,
    // the row shifts under the cursor, and the mouseup that follows lands on
    // whatever is now beneath it — a bare container with no testid, which no
    // allow-list can recognise. So edit mode opened and shut in one press.
    //
    // The suite guards the same thing the same way (`suppressClick`). The
    // rule here is exact rather than a timeout: this listener is attached
    // MID-PRESS, so the opening gesture's pointerdown already happened and
    // its trailing click is the one click that arrives without a pointerdown
    // of its own. Anything a person taps afterwards begins with a pointerdown,
    // which clears the flag. A time window was tried first and swallowed
    // deliberate taps that came too soon after — it made the tests red, which
    // is the tests doing their job.
    let ownClick = true;
    const onDown = () => { ownClick = false; };
    document.addEventListener('pointerdown', onDown, true);
    const onClick = (ev: Event) => {
      if (ownClick) { ownClick = false; return; }
      const t = ev.target as Element | null;
      if (t && typeof t.closest === 'function' && t.closest(KEEP)) return;
      setPageEdit(false);
    };
    // BUBBLE, deliberately, though habits needs capture for the same job.
    //
    // Capture was tried here and reverted the same hour: it makes MORE clicks
    // reach this listener — every one react-native-web was stopping at a
    // Pressable — and on this screen that closes the inline editor mid-edit.
    // Two repeat-editor specs went red immediately. Habits has no inline
    // editing and a grid of Pressables that swallowed the taps meant to
    // leave, which is why the same change is right there and wrong here.
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('click', onClick);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, [pageEdit]);
  // The date is PICKED from a calendar now, never typed into an m/d box
  // (the owner, 2026-08-20) — one open/closed flag is all the state left here.
  const [edPickOpen, setEdPickOpen] = useState(false);

  // Mount the body input for a new note so it is ready for a tap.
  const freshEdit = React.useRef<string | null>(null);
  const bodyRef = React.useRef<TextInput | null>(null);
  const titleRef = React.useRef<TextInput | null>(null);
  // Where a pill wants the caret once its edit has rendered. A layout effect,
  // not a timer: a timer lost the race to the next keystroke and put the caret
  // back BEFORE the letter just typed.
  const pendingCaret = React.useRef<number | null>(null);
  React.useLayoutEffect(() => {
    const caret = pendingCaret.current;
    if (caret === null) return;
    pendingCaret.current = null;
    const f = bodyRef.current as unknown as { setSelection?: (a: number, b: number) => void; setSelectionRange?: (a: number, b: number) => void } | null;
    f?.setSelection?.(caret, caret);
    f?.setSelectionRange?.(caret, caret);
  });
  // Whether THIS editing session opened on a recipe note — decided when the
  // editor opens, never re-decided mid-keystroke, or typing markers into a
  // plain note would swap the field out from under the typing hand.
  const editAsRecipe = React.useRef(false);
  // Blur can precede the keyboard's hide animation. Keep the native input
  // mounted until didHide, then return to the read view.
  const collapseBodyAfterHide = React.useRef(false);
  const titleFocusFrame = React.useRef<number | null>(null);
  const pendingLeave = React.useRef<(() => void) | null>(null);
  const pendingLeaveTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const runPendingLeave = () => {
    if (pendingLeaveTimer.current) clearTimeout(pendingLeaveTimer.current);
    pendingLeaveTimer.current = null;
    const leave = pendingLeave.current;
    pendingLeave.current = null;
    leave?.();
  };
  React.useEffect(() => {
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      if (collapseBodyAfterHide.current) {
        collapseBodyAfterHide.current = false;
        setBodyEditing(false);
        setDraft(null);
        setBeforeDraft(null);
        setAfterDraft(null);
      }
      runPendingLeave();
    });
    return () => hide.remove();
  }, [setBodyEditing]);
  React.useEffect(() => () => {
    if (pendingLeaveTimer.current) clearTimeout(pendingLeaveTimer.current);
    pendingLeaveTimer.current = null;
    pendingLeave.current = null;
  }, [openId]);
  const leaveEditorAfterKeyboard = (leave: () => void) => {
    if (Platform.OS === 'web' || !Keyboard.isVisible()) { leave(); return; }
    pendingLeave.current = leave;
    if (pendingLeaveTimer.current) clearTimeout(pendingLeaveTimer.current);
    pendingLeaveTimer.current = setTimeout(runPendingLeave, 800);
    Keyboard.dismiss();
  };
  // A title tap or navigation can cancel a deferred body focus.
  const pendingBodyFocus = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelBodyFocus = () => {
    if (pendingBodyFocus.current) {
      clearTimeout(pendingBodyFocus.current);
      pendingBodyFocus.current = null;
    }
  };
  React.useEffect(() => {
    if (openId && freshEdit.current === openId) {
      freshEdit.current = null;
      editAsRecipe.current = false; // a note just made has no marker yet
      setBodyEditing(true);
    }
    // Leaving the note before the tick is up must not hand the caret to
    // whatever body is on screen by then.
    return cancelBodyFocus;
  }, [openId, setBodyEditing]);
  // Another screen (the Add tab) created a note — land in its editor, as prod does.
  // On a wide window, one asked for while this screen was already up (the pane's
  // Add card, a search from here) came from no other tab: its Back is the list.
  // A phone's Back goes to the tab before Notes, as it always has.
  const { wide, detailBeside } = useWide();
  const wasUp = React.useRef(false);
  React.useEffect(() => {
    if (openNoteId) {
      freshEdit.current = openNoteId;
      cameFromTab.current = !(wide && wasUp.current);
      setOpenId(openNoteId);
      onOpenConsumed?.();
    }
    wasUp.current = true;
  }, [openNoteId, onOpenConsumed, wide]);

  const [addingSection, setAddingSection] = useState<string | null>(null); // folderId
  const [newSecName, setNewSecName] = useState('');

  const { folders, sectionsOf, notesOf } = useMemo(() => {
    const folders = visibleFolders;
    const sections = recs.filter((r): r is Rec<'section'> => r.type === 'section').sort(byRecOrd);
    const notes = recs.filter((r): r is Rec<'note'> => r.type === 'note').sort(byRecOrd);
    return {
      folders,
      sectionsOf: (fid: string) => sections.filter((x) => x.payload.folderId === fid),
      notesOf: (sid: string) => notes.filter((x) => x.payload.sectionId === sid),
    };
  }, [recs, visibleFolders]);

  /**
   * MealMind's recipes, drawn here under the chef's hat.
   *
   * The owner, 2026-09-15: "sync recipes in MealMind and CalMind… recipes show up
   * in CalMind as notes sections with a chef hat icon to the right to
   * indicate they are coming from MealMind." These are MealMind's OWN
   * records — its notes folders, their sections, the recipes in them — read
   * from that app's sync space by the store (store.tsx, CHEF_SPACE) and
   * drawn under the All view after my folders, the way a partner's shared
   * folders are. The hat right of each section name is the whole of the
   * marking; the badge on the folder head names the app.
   *
   * READ HERE, NEVER WRITTEN. The owner, later the same day: "disable editing
   * MealMind recipes from CalMind." A tap opens the recipe in a reader
   * (ChefRecipeView) — title, card, the scale buttons a cook wants — with no
   * editor, no +, no delete; MealMind is where a recipe is changed. The
   * store keeps only a read model of that space (chefRecs) and no way to
   * write it, so nothing here can copy a recipe into my store or leak one
   * of mine into theirs. Which store a note belongs to is decided by which
   * list it was found in (open vs chefOpen), never by where it was tapped.
   */
  const chef = useMemo(() => {
    const cFolders = chefRecs
      .filter((r): r is Rec<'folder'> => r.type === 'folder' && (r.payload.app ?? 'reminders') === 'notes')
      .sort(byRecOrd);
    const cSections = chefRecs.filter((r): r is Rec<'section'> => r.type === 'section').sort(byRecOrd);
    const cNotes = chefRecs.filter((r): r is Rec<'note'> => r.type === 'note').sort(byRecOrd);
    return {
      folders: cFolders,
      sectionsOf: (fid: string) => cSections.filter((x) => x.payload.folderId === fid),
      notesOf: (sid: string) => cNotes.filter((x) => x.payload.sectionId === sid),
    };
  }, [chefRecs]);

  /** Every section, so the button can both act and show which way it points. */
  const mySectionIds = folders.flatMap((f) => sectionsOf(f.id).map((x) => x.id));
  // …and MealMind's, drawn under All like the partner's and folded the same
  // way (keyed 'chef:' so a MealMind section id can never collide with mine).
  const chefSectionIds = view === 'all' ? chef.folders.flatMap((f) => chef.sectionsOf(f.id).map((x) => `chef:${x.id}`)) : [];
  // …and the partner's, when their blocks are actually on screen. The owner asked
  // for this after the shared folds landed: a collapse-all that skipped them
  // left the button claiming "all collapsed" over sections that were still
  // open. Only under the All view with a partner, because that is the only
  // place those blocks render — counting sections that are not drawn would
  // make the arrow point the wrong way for a reason nobody could see.
  const sharedSectionIds =
    view === 'all' && sharedPartner
      ? visibleShared.flatMap((f) =>
          sharedRecs
            .filter((r): r is Rec<'section'> => r.type === 'section' && r.payload.folderId === f.id)
            .map((x) => `sh:${x.id}`),
        )
      : [];
  const allSectionIds = [...mySectionIds, ...chefSectionIds, ...sharedSectionIds];
  /** The folder level, keyed exactly as its carets key their folds. */
  const allFolderIds = [
    ...folders.map((f) => f.id),
    ...(view === 'all' && chef.folders.length ? ['chef:root', ...chef.folders.map((f) => `chef:${f.id}`)] : []),
    ...(view === 'all' && sharedPartner ? visibleShared.map((f) => `sh:${f.id}`) : []),
  ];
  /**
   * Hold a caret, fold its whole level — the collapse-all button's job, moved
   * onto the control it was describing (the owner, 2026-09-16). `wasOpen` is the
   * state of the caret that was HELD: hold an open one and the level closes,
   * hold a closed one and it opens. See Reminders for the whole story; this
   * screen has the same two levels and three sources.
   */
  const foldAllSections = (wasOpen: boolean) => sectionFolds.foldAll(allSectionIds, wasOpen);
  const foldAllFolders = (wasOpen: boolean) => folderFolds.foldAll(allFolderIds, wasOpen);

  /**
   * EXACTLY what is drawn, in drawing order — section headers included, and
   * nothing at all from inside a folded section or a folded folder (the owner,
   * 2026-09-19: "dragging was buggy … when sections were closed and between
   * sections generally", then "make sure this bug doesn't appear in dragging
   * on any screen in any app").
   *
   * rowdrag measures the entries that register a ref, so a list carrying rows
   * that render nothing put every index past a collapsed section out by the
   * number of rows hidden inside it, and the drop landed at an index that
   * pointed somewhere nobody aimed. The headers are in here because they are
   * what makes "the end of this section" a place you can drop: without them
   * the gap between two sections is ONE boundary spanning the header, so a row
   * dragged to the bottom of its own section always joined the next one.
   * rowslots.ts turns a boundary into a landing, and Reminders and Habits read
   * the same rule from the same file.
   */
  type FlatEntry = { kind: 'row'; rec: Rec<'note'>; sectionId: string } | { kind: 'empty' | 'head'; sectionId: string };
  const flatRows = useMemo(() => {
    const out: FlatEntry[] = [];
    for (const f of folders) {
      /*
       * A CLOSED FOLDER IS STILL A PLACE TO DROP — the owner, 2026-09-21: "make
       * it possible to drag items between sections and folders".
       *
       * It was `continue`, and a folder with its chevron shut contributed
       * NOTHING: no entry, no measured midpoint, no boundary. So the one
       * folder you most want to file something into — the one you are not
       * currently reading — was the one folder you could not reach, and the
       * gesture just skipped over it to whatever came next.
       *
       * One head entry, keyed to the folder's FIRST section, is the whole
       * fix. It is exactly what a shut SECTION already does (rowslots.ts:
       * "drop a row just under a folded header and it lands at the end of
       * that folded section"), one level up, so the same rule answers both
       * without learning what a folder is. A folder with no sections in it
       * has nowhere to put anything and stays skipped.
       */
      if (foldedFolders.has(f.id)) {
        const first = sectionsOf(f.id)[0];
        if (first) out.push({ kind: 'head', sectionId: first.id });
        continue;
      }
      for (const sec of sectionsOf(f.id)) {
        out.push({ kind: 'head', sectionId: sec.id });
        if (nfolded.has(sec.id)) continue;
        const rows = notesOf(sec.id);
        if (rows.length === 0) out.push({ kind: 'empty', sectionId: sec.id });
        for (const n of rows) out.push({ kind: 'row', rec: n, sectionId: sec.id });
      }
    }
    return out;
  }, [folders, sectionsOf, notesOf, foldedFolders, nfolded]);
  const drag = useRowDrag(flatRows.length, (from, to) => {
    const src = flatRows[from];
    if (src?.kind !== 'row') return;
    const target = dropTarget(slotEntries(flatRows), from, to);
    if (!target) return;
    const res = moveNote(recs, src.rec.id, target.sectionId, target.beforeId);
    if ('error' in res) return;
    mutate((e) => res.put.forEach((r) => e.put(r)));
  }, { live: true, keyOf: (i) => flatKey(flatRows[i]) });
  // id -> flat index, built once per flat list: these were findIndex scans
  // called several times per drawn row, O(rows^2) on every render.
  const flatIdx = useMemo(() => {
    const row = new Map<string, number>();
    const empty = new Map<string, number>();
    const head = new Map<string, number>();
    flatRows.forEach((x, i) => {
      if (x.kind === 'row') { if (!row.has(x.rec.id)) row.set(x.rec.id, i); }
      else if (x.kind === 'empty') { if (!empty.has(x.sectionId)) empty.set(x.sectionId, i); }
      else if (!head.has(x.sectionId)) head.set(x.sectionId, i);
    });
    return { row, empty, head };
  }, [flatRows]);
  const flatIdxOf = (id: string) => flatIdx.row.get(id) ?? -1;
  const emptyIdxOf = (sectionId: string) => flatIdx.empty.get(sectionId) ?? -1;
  const headIdxOf = (sectionId: string) => flatIdx.head.get(sectionId) ?? -1;
  /**
   * A CLOSED folder's own entry, or -1 when the folder is open.
   *
   * -1 matters: the folder head must be registered with the drag ONLY while
   * it stands in for the whole folder. Register it always and rowdrag
   * measures a midpoint for an index that is not in the flat list, and
   * `destFor` — which counts measured midpoints — puts every boundary below
   * it out by one.
   */
  const folderHeadIdx = (folderId: string) => (
    foldedFolders.has(folderId) ? headIdxOf(sectionsOf(folderId)[0]?.id ?? '\u0000') : -1
  );

  const [emptyAsk, setEmptyAsk] = useState<{ sectionId: string; slot: SectionSlot } | null>(null);
  const [renamingSec, setRenamingSec] = useState<string | null>(null);
  const [renameSecText, setRenameSecText] = useState('');
  const lastSecTap = React.useRef<{ id: string; at: number }>({ id: '', at: 0 });
  const secDrag = useSectionDrag((sectionId, slot) => {
    const res = moveSection(recs, sectionId, slot.folderId, slot.beforeSectionId);
    if (!('error' in res)) {
      mutate((e) => res.put.forEach((r) => e.put(r)));
      return;
    }
    if (res.error === 'a folder keeps its last section') setEmptyAsk({ sectionId, slot });
  });

  const open = openId ? (recs.find((r) => r.id === openId) as Rec<'note'> | undefined) : undefined;
  // A MealMind recipe opened from under the hat is READ in ChefRecipeView,
  // never edited here — see `chef`.
  const chefOpen = openId && !open ? (chefRecs.find((r) => r.id === openId && r.type === 'note') as Rec<'note'> | undefined) : undefined;
  // What the rest of the wide layout calls the note on screen, in the order of the views below. A recipe and a partner's
  // note are not in my store, and their keys say so, as their folds' do.
  const openKey = chefOpen ? `chef:${chefOpen.id}` : sharedView && sharedPartner ? (openShared ? `sh:${openShared.id}` : null) : open?.id ?? null;
  /** Out of whatever is open and onto the list, or onto another note: from beside this screen. */
  const leaveFor = (next: () => void) => leaveEditorAfterKeyboard(() => {
    cameFromTab.current = false;
    setPageEdit(false);
    setEdPickOpen(false);
    setOpenShared(null);
    next();
  });
  // The pane beside this screen on a wide window: the notes written last, there
  // whichever of the views below is drawn. A row opens as a row of the list
  // does, from the list or straight from another open note.
  useNotesPane({
    on: wide && detailBeside,
    recs,
    folders: visibleFolders,
    today,
    openId: openKey,
    onOpen: (key) => {
      if (key === openKey) return;
      if (!key.startsWith('sh:')) { leaveFor(() => setOpenId(key.replace(/^chef:/, ''))); return; }
      const rec = sharedRecs.find((r): r is Rec<'note'> => r.type === 'note' && r.id === key.slice(3));
      const home = rec && sharedRecs.find((r): r is Rec<'section'> => r.type === 'section' && r.id === rec.payload.sectionId);
      if (!rec || !home) return;
      // A partner's note is read in its folder's own page, as from the list.
      const page = `@${sharedPartner}:${home.payload.folderId}`;
      leaveFor(() => { setOpenId(null); if (sharedView !== page) setNotePrefs(page); setOpenShared(rec); });
    },
  });
  // The sidebar's navigator: the folders, sections and notes of the list, by the keys their folds have.
  const navigated = useMemo(() => {
    if (!wide) return [];
    const { mine, partner } = listedFolders(folderView);
    return navFolders('note', [
      { recs, folders: mine },
      { recs: chefRecs, folders: view === 'all' ? chef.folders : [], prefix: 'chef:', from: FROM_CHEF },
      { recs: sharedRecs, folders: partner, prefix: 'sh:', from: sharedPartnerLabel ?? sharedPartner ?? undefined },
    ]);
  }, [wide, folderView, view, recs, chefRecs, chef, sharedRecs, sharedPartnerLabel, sharedPartner]);
  const listNav = useListNav({
    section: 'notes', on: wide, folders: navigated,
    unfold: (id) => {
      const shut = id.startsWith('chef:') && foldedFolders.has('chef:root') ? 'chef:root' : id;
      if (foldedFolders.has(shut)) toggleFolderFold(shut);
    },
    leave: () => { if (openKey !== null) leaveFor(() => setOpenId(null)); },
  });
  /** Nobody has named this note yet — it still wears the date it was born with. */
  const generatedTitle = !!open && looksLikeDefaultNoteTitle(open.payload.title);
  // Only OUR bodies scale — the markers are what say the ingredients have
  // been read and separated from the prose around them.
  const isRecipe = open ? isRecipeNote(open.payload) : false;
  const shownBody = open ? (scale === 1 ? open.payload.body : scaleRecipeBody(open.payload.body, scale)) : '';

  const goesChoices = useMemo(() => {
    const allFolders = recs
      .filter((r): r is Rec<'folder'> => r.type === 'folder' && (r.payload.app ?? 'reminders') === 'notes')
      .sort(byRecOrd);
    const allSections = recs.filter((r): r is Rec<'section'> => r.type === 'section').sort(byRecOrd);
    return allFolders.flatMap((f) =>
      allSections.filter((x) => x.payload.folderId === f.id).map((x) => ({ sec: x, label: `${f.payload.name} · ${x.payload.name}` })),
    );
  }, [recs]);
  const noteFolderOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const c of goesChoices) {
      const fid = c.sec.payload.folderId;
      if (!seen.has(fid)) seen.set(fid, c.label.split(' · ')[0]!);
    }
    return [...seen].map(([id, label]) => ({ id, label }));
  }, [goesChoices]);

  // The suite carries the folder-head + in Notes as well as Reminders, always
  // shown rather than hidden in edit mode. Without it there was NO way to make
  // a note section at all: normalize seeds one per folder and that was that.
  const addSection = (folder: Rec<'folder'>) => {
    const name = newSecName.trim();
    setAddingSection(null);
    setNewSecName('');
    if (!name) return;
    const secs = sectionsOf(folder.id);
    if (sectionNameTaken(recs, folder.id, name)) return;
    mutate((e) => {
      // Prepend, as on the web: a new section lands at the top of its folder.
      e.put({
        id: newId(),
        type: 'section',
        updated: 0,
        payload: { name, folderId: folder.id, ord: ordBetween(null, secs[0]?.payload.ord ?? null) },
      });
    });
  };

  /**
   * + makes the note and opens it, with nothing in between.
   *
   * This used to drop an inline 'New note' field into the list and make you
   * name the note before anything opened — which is what the owner kept reporting
   * as '+ does not go straight to the new note'. The step itself was the bug,
   * not what happened after it, and my repro passed for weeks because it
   * tested the step instead of questioning it.
   *
   * The name is typed in the editor's own title field now, so the date-in-the-
   * name feature moved to that field's blur (see note-title) rather than being
   * lost with the inline one.
   */
  const addNote = (section: Rec<'section'>) => {
    const id = newId();
    mutate((e) => {
      const first = notesOf(section.id)[0];
      e.put({
        id, type: 'note', updated: 0,
        payload: { title: defaultNoteTitle(), body: '', date: null, folderId: section.payload.folderId, sectionId: section.id, ord: ordBetween(null, first?.payload.ord ?? null) },
      });
    });
    freshEdit.current = id;
    setOpenId(id);
  };

  // The body AS THE FIELD SHOWS IT. While the body is being typed in, the
  // field reads `draft`, not the record — so a pill that edited the record
  // alone changed nothing on screen, and the next keystroke wrote the draft
  // back over it. Both halves move together now.
  // A recipe note's two banks save each keystroke and never into `draft`, which
  // is then the text from before they were typed in.
  const inBanks = () => bodyEditing && editAsRecipe.current;
  const bodyNow = () => (inBanks() ? null : draft) ?? open?.payload.body ?? '';
  /** A change typed into the open note's own fields. */
  const saveOpen = (change: Partial<Rec<'note'>['payload']>) => {
    if (!open) return;
    const from = (bodyEditing || titleOpen.current) && seen.current?.id === open.id ? seen.current : open;
    mutate((e) => { seen.current = e.edit({ ...from, payload: { ...from.payload, ...change } }, from) as Rec<'note'>; });
  };
  const putBody = (next: string, caret?: number) => {
    if (!open) return;
    if (draft !== null) setDraft(next);
    saveOpen({ body: next });
    if (caret === undefined) return;
    setSel({ start: caret, end: caret });
    if (bodyEditing) pendingCaret.current = caret;
  };
  /** A format pill's change, at the caret: of the bank typed in last for a recipe note (the one above, at its end, if none), never inside the recipe. */
  const format = (change: (b: string, start: number, end: number) => string) => {
    if (!open || !inBanks()) {
      putBody(change(bodyNow(), sel.start, sel.end));
      return;
    }
    const es = recipeSplit(open.payload.body);
    const text = { before: beforeDraft ?? es.before, after: afterDraft ?? es.after };
    const { at, start, end } = bank.current ?? { at: 'before' as const, start: Infinity, end: Infinity };
    text[at] = change(text[at], Math.min(start, text[at].length), Math.min(end, text[at].length));
    (at === 'before' ? setBeforeDraft : setAfterDraft)(text[at]);
    saveOpen({ body: joinRecipeBody(text.before, es.recipe, text.after) });
  };
  const wrapSel = (before: string, after = before) => format((b, start, end) => b.slice(0, start) + before + b.slice(start, end) + after + b.slice(end));
  const linePrefix = (marker: string) => format((b, start) => {
    const at = b.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    return b.slice(0, at) + marker + b.slice(at);
  });
  // The clock pill (the owner, 2026-10-26): now, at the caret while typing; at the
  // END of the note when it is only being read, since there is no caret then.
  const stampNow = () => {
    if (!open) return;
    if (inBanks()) {
      // A recipe note types in two banks; the stamp goes at the end of the one above.
      const es = recipeSplit(open.payload.body);
      const b = beforeDraft ?? es.before;
      const { body: next } = insertTimestamp(b, b.length, b.length, new Date(), clock24);
      setBeforeDraft(next);
      saveOpen({ body: joinRecipeBody(next, es.recipe, afterDraft ?? es.after) });
      return;
    }
    const b = bodyNow();
    const [a, z] = bodyEditing ? [sel.start, sel.end] : [b.length, b.length];
    const { body: next, caret } = insertTimestamp(b, a, z, new Date(), clock24);
    putBody(next, caret);
  };

  /**
   * The mini date/time editor: exactly the three controls the owner named — remove
   * the date, set it to today, done. Nothing else, because a fourth control
   * here is a second date picker nobody asked for and the note editor already
   * has the full one.
   *
   * A FUNCTION rather than a block in one return, because the Recipe reader
   * returns before that one is ever reached (the owner, 2026-09-18: "dates still
   * need to be able to be added to recipes on calmind"). The card was
   * mounted only on the list, so the one screen a recipe is actually read on
   * could not raise it.
   */
  const dateCard = () => {
    if (!dateFor) return null;
    const mine = recs.find((x): x is Rec<'note'> => x.type === 'note' && x.id === dateFor && !x.deleted);
    /* The same card dates a RECIPE, which is not mine to edit: the day
       goes into CalMind's notes prefs under the chef id rather than into
       the record. One card, because a second one would be the same four
       controls drifting apart — the lesson the collapse-all taught. */
    const recipe = mine
      ? undefined
      : chefRecs.find((x): x is Rec<'note'> => x.type === 'note' && x.id === dateFor && !x.deleted);
    const note = mine ?? recipe;
    if (!note) return null;
    const value = recipe ? chefDateOf(recs, recipe.id) : note.payload.date;
    const setDate = (date: string | null) =>
      recipe
        // e.all(), not recs: a second press in the same card must see the
        // first one's write, which has landed in the engine and not yet
        // in this render.
        ? mutate((e) => e.put(setChefDate(e.all(), recipe.id, date)))
        : mutate((e) => e.put({ ...note, payload: { ...note.payload, date } }));
    return (
      <Modal transparent animationType="fade" onRequestClose={() => setDateFor(null)}>
        <Pressable style={s.dateBackdrop} onPress={() => setDateFor(null)}>
          <Pressable style={s.dateCard} onPress={() => {}}>
            <Text step="heading" style={s.dateTitle} numberOfLines={1}>{note.payload.title}</Text>
            {/* The circle-with-a-calendar, replacing the typed m/d box
                everywhere (the owner, 2026-08-20). Picking through the grid
                stores YYYY-MM-DD by construction — the class of bug the
                old parse-on-submit comment guarded is unreachable now. */}
            <View style={s.dateRow}>
              <DayPickBtn testID="note-date-pick" value={value} onPress={() => setListPickOpen(true)} />
            </View>
            {listPickOpen && (
              <DayPick
                value={value}
                onPick={(d) => setDate(d)}
                onClose={() => setListPickOpen(false)}
              />
            )}
            <View style={s.dateRow}>
              <CircleBtn
                testID="note-date-clear"
                glyph="×"
                label="Remove the date"
                size={36}
                onPress={() => { setDate(null); setDateFor(null); }}
              />
              <CircleBtn
                testID="note-date-today"
                glyph="◉"
                label="Today"
                size={36}
                color={T.gold}
                onPress={() => setDate(todayStr())}
              />
              <CircleBtn
                testID="note-date-done"
                glyph="✓"
                label="Done"
                size={36}
                color={T.accent}
                active
                onPress={() => setDateFor(null)}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    );

  };

  if (chefOpen) {
    return (
      <>
        <ChefRecipeView
          note={chefOpen}
          planned={chefDateOf(recs, chefOpen.id)}
          onPlan={() => setDateFor(chefOpen.id)}
          onBack={() => setOpenId(null)}
        />
        {dateCard()}
      </>
    );
  }

  if (sharedView && sharedPartner) {
    return <SharedNotes viewKey={sharedView} partner={sharedPartner} openShared={openShared} setOpenShared={setOpenShared} nav={listNav} />;
  }

  if (open) {
    return (
      <View style={s.page}>
        <View style={s.edHead}>
          {/* A real BACK, not a link to one destination. Arriving from the
              calendar's day panel and pressing this returns to the calendar;
              arriving from the list returns to the list. It said "← All
              notes" and always meant it, which is why coming from the
              calendar left you a tab away from what you were doing. */}
          {/* The same circle-chevron every other screen's back wears
              (chrome.tsx's nav-back) — this was a text pill reading
              "‹  Back", the one back in the app formatted unlike the rest,
              and its text-glyph chevron sat visibly off-centre on iOS.
              The owner's word, 2026-08-18. */}
          <CircleBtn
            testID="note-back"
            glyph="‹"
            size={TOPBAR_CTRL} targetSize={44}
            label="Back"
            onPress={() => {
              const external = cameFromTab.current;
              leaveEditorAfterKeyboard(() => {
                cameFromTab.current = false;
                setOpenId(null);
                if (external) nav.goBack();
              });
            }}
          />
          {/* And a direct way to the list, beside it. Back returns to wherever
              you came from — which, arriving from the calendar, is the
              calendar — so the one destination it no longer guarantees is the
              one this button is for. The owner asked for both. */}
          <Pressable
            testID="note-all"
            accessibilityRole="button"
            accessibilityLabel="All notes"
            style={s.ddPill}
            onPress={() => leaveEditorAfterKeyboard(() => { cameFromTab.current = false; setOpenId(null); })}
          >
            <Text step="small" style={s.backText}>All notes</Text>
          </Pressable>
          <Dropdown
            value={open.payload.folderId}
            options={noteFolderOptions}
            onPick={(fid) => {
              const firstSec = goesChoices.find((c) => c.sec.payload.folderId === fid)?.sec;
              if (firstSec) mutate((e) => e.put({ ...open, payload: { ...open.payload, folderId: fid, sectionId: firstSec.id } }));
            }}
          />
          <Dropdown
            value={open.payload.sectionId}
            options={goesChoices.filter((c) => c.sec.payload.folderId === open.payload.folderId).map((c) => ({ id: c.sec.id, label: c.sec.payload.name }))}
            onPick={(sid) => {
              const sec = goesChoices.find((c) => c.sec.id === sid)?.sec;
              if (sec) mutate((e) => e.put({ ...open, payload: { ...open.payload, folderId: sec.payload.folderId, sectionId: sec.id } }));
            }}
            gold
          />
        </View>
        {/* The owner, 2026-08-11: a status indicator in the editor's top right.
            This is the one screen where it earns its place — a note is the
            only record that can be REFUSED for being too long, and until now
            the editor said nothing about whether what you were typing was
            reaching the server. Same dot as Settings, from the same rule.

            PINNED rather than placed in the header row: that row wraps on a
            phone, and a right-aligned child in a wrapping row drops to the
            second line, which is not the top right of anything. Measured at
            390pt, where it sat 44pt below the back button. */}
        <View style={s.edStatus} pointerEvents="none">
          <SyncDot testID="editor-sync" withText showPartner={false} />
        </View>
        {/* The keyboard, which this screen used to ignore (the owner, 2026-10-27:
            "scrolling and making the keyboard go away is super awkward"):
            the insets keep the end of a long note scrollable above it rather
            than under it, a drag down puts it away as Notes does, and on iOS
            a Done bar rides on top of it — a multiline field has no return
            key that dismisses, and every tap on a control keeps it up. */}
        <Scroll
          ref={editorScrollRef}
          onScroll={(event) => { editorScrollOffset.current = event.nativeEvent.contentOffset.y; }}
          scrollEventThrottle={16}
          contentContainerStyle={[s.editor, s.editorKbClearance]}
          keyboardShouldPersistTaps="handled"
          // Not on web: there a wheel scroll would blur the field mid-sentence.
          keyboardDismissMode={Platform.OS === 'ios' || Platform.OS === 'android' ? 'on-drag' : 'none'}
          automaticallyAdjustKeyboardInsets
        >
          <View style={[s.titleRow, phone && s.titleRowPhone]}>
            <TitleInput
              key={open.id}
              ref={titleRef}
              testID="note-title"
              style={[s.title, phone && s.titlePhone]}
              // A note is born titled "Aug 12, 2026 at 10:17am" so it is not
              // blank in the list, and tapping the title to type over it is
              // deliberate. That was done with select-all, and select-all is a
              // RACE: the click places its own caret AFTER onFocus runs, so the
              // selection was overwritten and then re-applied one keystroke
              // late. Traced key by key, which is the only reason this was ever
              // explicable:
              //
              //   after click  "Aug 12, 2026 at 10:17am"  sel 14-14
              //   after 'P'    "Aug 12, 2026 aPt 10:17am" sel 0-24
              //   after 'a'    "a"
              //
              // The P landed mid-title, the belated select-all covered
              // everything, and the next key replaced the lot — one letter
              // gone, blamed on the typist. A frame-delayed select fixed the
              // 50ms case and still lost the zero-gap one, and RNW's own
              // selectTextOnFocus fires late with no handle to cancel.
              //
              // So: do not select what is not there. A title nobody has
              // written yet is a PLACEHOLDER — the record keeps the generated
              // one for the list, the field is empty, and typing over it is
              // just typing. No selection, no ordering, nothing to lose a
              // letter to.
              stored={generatedTitle ? '' : open.payload.title}
              placeholder={generatedTitle ? open.payload.title : 'Title'}
              placeholderTextColor={T.muted}
              onFocus={() => {
                cancelBodyFocus();
                seen.current = open;
                titleOpen.current = true;
                if (bodyEditing) {
                  collapseBodyAfterHide.current = false;
                  if (titleFocusFrame.current !== null) cancelAnimationFrame(titleFocusFrame.current);
                  titleFocusFrame.current = requestAnimationFrame(() => {
                    titleFocusFrame.current = null;
                    setBodyEditing(false);
                    setDraft(null);
                    setBeforeDraft(null);
                    setAfterDraft(null);
                  });
                }
              }}
              onBlur={() => {
                // The inline add field used to do this on the way in. It is
                // the title's job now, so 'Dentist 8/3' still puts the note on
                // the calendar — and now it works when renaming too.
                titleOpen.current = false;
                const raw = open.payload.title.trim();
                // The default title is itself a date; parsing it would put
                // every note nobody renamed onto the calendar.
                if (!raw || open.payload.date || looksLikeDefaultNoteTitle(raw)) return;
                // A time typed with it stays in the title: a note has no field for one.
                const [title, date] = parseWhenFromText(raw, todayStr(), nowStr(), { date: true, time: false });
                if (date) mutate((e) => e.put({ ...open, payload: { ...open.payload, title: title || raw, date } }));
              }}
              onChangeText={(t) => {
                saveOpen({ title: t });
              }}
            />
            {open.payload.date ? (
              <Pressable style={s.addDate} onPress={() => mutate((e) => e.put({ ...open, payload: { ...open.payload, date: null } }))}>
                <Text style={s.addDateText}>{open.payload.date} ×</Text>
              </Pressable>
            ) : (
              <Pressable style={s.addDate} onPress={() => setDateOpen(!dateOpen)}>
                <Text style={s.addDateText}>+ Add date</Text>
              </Pressable>
            )}
          </View>
          {/* The format pills live under the name, as prod places them. */}
          <View testID="note-tools" style={[s.toolRow, phone && s.toolRowPhone]}>
            <Dropdown key={typePickerSession} testID="note-type" deferSelection value={noteType(open.payload)}
              options={[{ id: 'note', label: 'Note' }, { id: 'recipe', label: 'Recipe' }, { id: 'daily-log', label: 'Daily log' }]}
              onPick={(type) => {
                // Retire the web modal now: its fade-out focus restoration
                // must finish before anyone can type in the new fields.
                if (Platform.OS === 'web') setTypePickerSession((session) => session + 1);
                cancelBodyFocus();
                setBodyEditing(false);
                setDraft(null);
                setScale(1);
                if (type === 'recipe') { setRecipeOpen(true); return; }
                mutate((e) => e.put({ ...open, payload: setNoteType(open.payload, type as NoteType, newId(), todayStr()) }));
              }} />
            {noteType(open.payload) !== 'daily-log' && <>
            <Pill label={'”'} onPress={() => linePrefix('> ')} />
            <Pill label="B" onPress={() => wrapSel('**')} />
            <Pill label="I" onPress={() => wrapSel('*')} />
            <Pill label="U" onPress={() => wrapSel('__')} />
            <Pill label="· List" onPress={() => linePrefix('- ')} />
            <Pill testID="note-stamp" label="Insert date and time" icon={<ClockGlyph color={T.text} />} onPress={stampNow} />
            </>}

          </View>
          {dateOpen && (
            <View style={s.metaRow}>
              <Pill
                label="Today"
                onPress={() => { mutate((e) => e.put({ ...open, payload: { ...open.payload, date: todayStr() } })); setDateOpen(false); }}
              />
              {/* The circle-with-a-calendar — "the m/d text box should be a
                  calendar picker in add date on notes app" (the owner, 2026-08-20). */}
              <DayPickBtn testID="note-ed-date" value={open.payload.date} onPress={() => setEdPickOpen(true)} />
            </View>
          )}
          {edPickOpen && (
            <DayPick
              value={open.payload.date}
              onPick={(d) => { mutate((e) => e.put({ ...open, payload: { ...open.payload, date: d } })); setDateOpen(false); }}
              onClose={() => setEdPickOpen(false)}
            />
          )}

          {isRecipe && (
            <View testID="scale-row" style={s.scaleRow}>
              {SCALES.map(([f, label, id]) => (
                <Pressable
                  key={id}
                  testID={`scale-${id}`}
                  style={[s.scalePill, scale === f && s.scalePillOn]}
                  onPress={() => setScale(f)}
                  hitSlop={6}
                >
                  <Text style={[s.scaleText, scale === f && s.scaleTextOn]}>{label}</Text>
                </Pressable>
              ))}
              {scale !== 1 && <Text style={s.scaleNote}>Scaled — 1× to edit</Text>}
            </View>
          )}
          {noteType(open.payload) === 'daily-log' ? (
            <DailyLogCards note={open.payload} onChange={(payload) => mutate((e) => e.put({ ...open, payload }))}
              onType={(typed, was) => mutate((e) => {
                const now = e.get(open.id) as Rec<'note'> | undefined;
                if (now) e.edit({ ...now, payload: typed(now.payload) }, { ...now, payload: was(now.payload) });
              })}
              onEnsureVisible={revealEditorField} />
          ) : bodyEditing && editAsRecipe.current ? (
            (() => {
              const es = recipeSplit(open.payload.body);
              const put = (before: string, after: string) => saveOpen({ body: joinRecipeBody(before, es.recipe, after) });
              return (
                <View style={s.body}>
                  <NoteBodyInput
                    ref={bodyRef}
                    testID="note-body-before"
                    style={s.bodyBank}
                    value={beforeDraft ?? es.before}
                    placeholder="Write above the recipe…"
                    placeholderTextColor={T.muted}
                    multiline
                    onFocus={partFocus}
                    onBlur={partBlur}
                    onSelectionChange={(ev) => { bank.current = { at: 'before', ...ev.nativeEvent.selection }; }}
                    onChangeText={(t) => {
                      setBeforeDraft(t);
                      put(t, afterDraft ?? es.after);
                    }}
                  />
                  {/* The recipe, as ONE quiet blob — quoted, italic, small,
                      and not deletable from here: its content is the Recipe
                      page's business, which tapping it opens. */}
                  <Pressable testID="recipe-blob" style={s.recipeBlob} onPress={() => setRecipeOpen(true)}>
                    <Text style={s.recipeTag}>Recipe</Text>
                    <Text style={s.recipeBlobHint} numberOfLines={2}>
                      {es.recipe.split('\n').filter((l) => l.startsWith('- ')).slice(0, 3).map((l) => l.slice(2)).join(' · ') || 'Open the recipe'}
                    </Text>
                  </Pressable>
                  <NoteBodyInput
                    testID="note-body-after"
                    style={s.bodyBank}
                    value={afterDraft ?? es.after}
                    placeholder="Write below the recipe…"
                    placeholderTextColor={T.muted}
                    multiline
                    onFocus={partFocus}
                    onBlur={partBlur}
                    onSelectionChange={(ev) => { bank.current = { at: 'after', ...ev.nativeEvent.selection }; }}
                    onChangeText={(t) => {
                      setAfterDraft(t);
                      put(beforeDraft ?? es.before, t);
                    }}
                  />
                </View>
              );
            })()
          ) : bodyEditing ? (
            <>
            <NoteBodyInput
              ref={bodyRef}
              testID="note-body-edit"
              style={s.body}
              value={draft ?? open.payload.body}
              placeholder="Write…"
              placeholderTextColor={T.muted}
              multiline
              // NO autoFocus. It used to grab focus the instant the editor
              // opened, which fought the title focus on a brand-new note:
              // title wins the race, body blurs, and onBlur below collapses
              // the editor straight back to a read view. The body is focused
              // deliberately by whoever opened it (tap-to-edit, just below)
              // rather than by racing.
              onBlur={() => {
                if (Platform.OS !== 'web' && Keyboard.isVisible()) {
                  collapseBodyAfterHide.current = true;
                } else {
                  collapseBodyAfterHide.current = false;
                  setBodyEditing(false);
                  setDraft(null);
                }
              }}
              onFocus={() => {
                collapseBodyAfterHide.current = false;
                if (titleFocusFrame.current !== null) {
                  cancelAnimationFrame(titleFocusFrame.current);
                  titleFocusFrame.current = null;
                }
              }}
              onSelectionChange={(ev) => setSel(ev.nativeEvent.selection)}
              onChangeText={(t) => {
                setDraft(t);
                saveOpen({ body: t });
              }}
            />
            </>
          ) : (
            <Pressable
              testID="note-body-view"
              style={s.body}
              onPress={() => {
                // At 2× the text on screen is not the text in the note, so
                // tapping must not drop you into an editor showing something
                // else. 1× is right there.
                if (scale !== 1) return;
                editAsRecipe.current = isRecipeNote(open.payload);
                bank.current = null;
                collapseBodyAfterHide.current = false;
                setDraft(open.payload.body);
                seen.current = open;
                setBodyEditing(true);
                // Wait for the tapped field to mount before focusing it.
                cancelBodyFocus();
                pendingBodyFocus.current = setTimeout(() => {
                  pendingBodyFocus.current = null;
                  bodyRef.current?.focus();
                }, 50);
              }}
            >
              {shownBody === '' ? (
                <Text style={s.bodyPlaceholder}>Write…</Text>
              ) : (
                <NoteBody body={shownBody} recipe={isRecipe} onLine={(t) => setRemindText(t)} />
              )}
            </Pressable>
          )}

          <NoteAttachments key={open.id} note={open} onChange={(change) => mutate((e) => {
            const current = e.get(open.id);
            if (current?.type !== 'note') return;
            const document = current.payload.document ?? { version: 1, text: { bytes: 0, parts: [] }, attachments: [] };
            e.put({ ...current, payload: { ...current.payload, document: { ...document, attachments: change(document.attachments) } } });
          })} />

          {recipeOpen && (
            <RecipeEditor note={open} onClose={() => setRecipeOpen(false)} />
          )}
          {/* A tapped ingredient or step, on its way to being a reminder —
              today by default, and the manual-beats-parsed rules apply to
              whatever is typed over it (the owner, 2026-08-18). */}
          {remindText !== null && (
            <ItemModal mode="create" kind="reminder" text0={remindText} date={today} onClose={() => setRemindText(null)} />
          )}
          {/* Saved sits bottom-left; the two-press delete bottom-right.
              It READS THE STATE now. It used to be the literal string 'Saved',
              which is a claim this screen was in no position to make: it said
              so while the device could not write its snapshot, while a note was
              refused for being too long, and while the app was offline — and
              once the editor grew an honest dot in its top right, the two sat
              three inches apart disagreeing. Same word, same rule, one source. */}
          {refusedNoteIds.has(open.id) && noteTooLong(open as Rec<'note'>) && (() => {
            // Too long to sync, said where the note IS, with how far over and
            // the way out. Split leaves the editor first, as delete does, so
            // nothing the open editor still holds can write over the parts.
            const plan = splitNote(open as Rec<'note'>, recs);
            const kb = Math.ceil(phpJsonBytes(open.payload) / 1024);
            return (
              <View testID="note-toolong" style={s.tooLongRow}>
                <Text style={s.tooLongText}>
                  Too long to sync — {kb} KB; a note can hold {MAX_PAYLOAD_BYTES / 1024} KB. Shorten it{plan ? ', or split it.' : '.'}
                </Text>
                {plan && (
                  <Pressable
                    testID="note-split"
                    accessibilityRole="button"
                    accessibilityLabel={`Split into ${plan.added.length + 1} notes`}
                    onPress={() => leaveEditorAfterKeyboard(() => {
                      const now = recs.find((r) => r.id === open.id) as Rec<'note'> | undefined;
                      const fresh = now ? splitNote(now, recs) : null;
                      setOpenId(null);
                      if (!fresh) return;
                      mutate((e) => {
                        e.put(fresh.keep);
                        for (const r of fresh.added) e.put(r);
                      });
                      toast(`Split into ${fresh.added.length + 1} notes`);
                    })}
                  >
                    <Text style={s.tooLongAction}>Split into {plan.added.length + 1} notes</Text>
                  </Pressable>
                )}
              </View>
            );
          })()}
          {storageFullIds.has(open.id) && !refusedNoteIds.has(open.id) && (
            <View testID="note-storage-full" style={s.tooLongRow}>
              <Text style={s.tooLongText}>Not synced — {STORAGE_FULL_TEXT}</Text>
            </View>
          )}
          <View style={s.footRow}>
            <Text
              testID="editor-saved"
              style={[s.saved, (persistFailed || syncState === 'refused') && s.savedBad]}
            >
              {syncWord(syncState, persistFailed)}
            </Text>
            {/* Notes has no account dropdown to hang "Copy as Markdown" off —
                the editor is its own screen — so it gets the control directly.
                The owner, 2026-08-12: NEXT TO DELETE, which is where the row of
                things you do to the whole note already lives. It spent a few
                hours pinned in the top-right corner beside the sync dot
                instead, which put a button nobody was looking for in the one
                place on this screen that is not a button. */}
            <View style={s.footActs}>
              <Pressable
                testID="note-copymd"
                accessibilityRole="button"
                accessibilityLabel="Copy as Markdown"
                onPress={() => {
                  // Text cannot hold a file: core lists those by name and words what stays.
                  const { text, stays } = noteMarkdown(open.payload);
                  Clipboard.setStringAsync(text)
                    .then(() => (stays ? toast(`Copied. ${stays}`, 2600) : toast('Copied as Markdown')))
                    .catch(() => toast('Could not copy'));
                }}
              >
                <Text step="small" style={s.copyBtnText}>Copy</Text>
              </Pressable>
              {/* ui's DeletePill — the same control the item sheet wears now
                  (the owner, 2026-08-20). Keyed by note so arming one can never
                  prime the next (armeddelete.spec), which useNoteScoped did
                  for the old inline version. */}
              <DeletePill key={open.id} onDelete={() => leaveEditorAfterKeyboard(() => { setOpenId(null); mutate((e) => e.del(open.id)); })} />
            </View>
          </View>
        </Scroll>
        <DoneBar />
      </View>
    );
  }

  return (
    <View style={s.page}>
      {/* Nothing but the name and the picker: collapse-all is a held caret
          now (the owner, 2026-09-16). Notes has no Completed to show. */}
      <TopBar
        title="Notes"
        picker={<FolderPick app="notes" />}
      />
      {/* A live drag holds the scroll still — see Habits for the why. */}
      <Scroll {...listNav.scroll} contentContainerStyle={s.scrollWrap} scrollEnabled={drag.dragIdx === null && secDrag.dragging === null}>
        {/* The phone's tap-to-exit; the web keeps its document listener.
            EditExit carries the content layout (s.scroll) so arming edit
            mode cannot move anything — see EditExit for the story. */}
        {/* Armed while a swipe-delete is parked too — the native half of the
            unpark rule; the web's lives in useSwipeLeft (the owner, 2026-08-20). */}
        <EditExit
          active={pageEdit || swipe.swiped !== null}
          onExit={() => { if (swipe.swiped !== null) swipe.clear(); else setPageEdit(false); }}
          style={s.scroll}
        >
        {folders.map((f) => (
          <View key={f.id} ref={listNav.at(f.id)} style={s.folderBlock}>
            {/* The header ROW is the reliable way out: always on screen, full
                width, and taller than the 1pt rule. With Done gone, tapping
                out is the ONLY exit, so it must not depend on blank space
                below a list that fills the screen. The controls inside keep
                their own presses — this fires on the row's bare surface. */}
            {/* The boundary above a CLOSED folder, and the folder head's own
                measurement — it is a drop target only while it is shut, and
                registering it when it is open would give rowdrag a midpoint
                for an index the flat list does not have. */}
            {folderHeadIdx(f.id) >= 0 && <DropLine slot={drag.liveSlot} at={folderHeadIdx(f.id)} style={s.dropLine} />}
            <View
              testID={`head-fold-${f.payload.name}`}
              style={s.folderHead}
              collapsable={false}
              ref={folderHeadIdx(f.id) >= 0 ? drag.registerRow(folderHeadIdx(f.id)) : undefined}
            >
              <FoldCaret
                testID={`foldfold-${f.payload.name}`}
                open={!foldedFolders.has(f.id)}
                color={T.text}
                onPress={() => toggleFolderFold(f.id)}
                onLongPress={() => foldAllFolders(!foldedFolders.has(f.id))}
              />
              <Text step="keep" style={[s.folderName, list.folder, list.folderPill, { backgroundColor: f.payload.color + '33' }]}>{f.payload.name}</Text>
              <CircleBtn testID={`foldadd-${f.payload.name}`} glyph="+" label="Add" color={T.accent} size={22} onPress={() => { setAddingSection(f.id); setNewSecName(''); }} />
              <View style={s.folderRule} />
            </View>
            {addingSection === f.id && (
              <Field
                value={newSecName}
                onChangeText={setNewSecName}
                placeholder="New section"
                autoFocus
                onBlur={() => addSection(f)}
                onSubmitEditing={() => addSection(f)}
              />
            )}
            {!foldedFolders.has(f.id) && sectionsOf(f.id).map((sec) => (
              <View key={sec.id} ref={listNav.at(sec.id)} style={s.section}>
                {secDrag.lineKey === `before:${sec.id}` && <View style={s.dropLine} />}
                {/* The ROW drag's own line, above the header: this boundary is
                    the END of the section before it, which is the drop the
                    list could not express until the header became an entry. */}
                <DropLine slot={drag.liveSlot} at={headIdxOf(sec.id)} style={s.dropLine} />
                <View
                  testID={`head-sec-${sec.payload.name}`}
                  ref={(r) => { secDrag.registerHeader(sec.id, f.id)(r); drag.registerRow(headIdxOf(sec.id))(r); }}
                  style={[s.secHead, secDrag.dragging === sec.id && { opacity: 0.55 }]}
                >
                  <View testID={`nsec-grip-${sec.payload.name}`} {...(pageEdit ? secDrag.gripFor(sec.id) : {})} style={[s.rowGrip, !pageEdit && s.gripHidden]} pointerEvents={pageEdit ? 'auto' : 'none'} hitSlop={6}>
                    <WebHitSlop slop={6} />
                    <Text style={s.rowGripText}>≡</Text>
                  </View>
                  <FoldCaret
                    style={s.secCaret}
                    slop={SECTION_SLOP}
                    testID={`secfold-${sec.payload.name}`}
                    open={!nfolded.has(sec.id)}
                    onPress={() => toggleNFold(sec.id)}
                    onLongPress={() => foldAllSections(!nfolded.has(sec.id))}
                  />
                  {renamingSec === sec.id ? (
                    <Field
                      testID="nsec-rename"
                      value={renameSecText}
                      onChangeText={setRenameSecText}
                      autoFocus
                      step="keep"
                      style={[s.secRename, list.section]}
                      onBlur={() => {
                        setRenamingSec(null);
                        const res = renameSection(recs, sec.id, renameSecText);
                        if (!('error' in res)) mutate((e) => res.put.forEach((r) => e.put(r)));
                      }}
                      onSubmitEditing={() => {
                        setRenamingSec(null);
                        const res = renameSection(recs, sec.id, renameSecText);
                        if (!('error' in res)) mutate((e) => res.put.forEach((r) => e.put(r)));
                      }}
                    />
                  ) : (
                    <Pressable
                      testID={`nsec-name-${sec.payload.name}`}
                      style={s.secTap}
                      onPress={() => {
                        const now = Date.now();
                        if (lastSecTap.current.id === sec.id && now - lastSecTap.current.at < 300) {
                          setPageEdit(true);
                          setRenamingSec(sec.id);
                          setRenameSecText(sec.payload.name);
                        }
                        lastSecTap.current = { id: sec.id, at: now };
                      }}
                      onLongPress={() => { setPageEdit(true); setRenamingSec(sec.id); setRenameSecText(sec.payload.name); }}
                      delayLongPress={350}
                    >
                      <Text step="keep" style={[s.secName, list.section]} numberOfLines={2}>{sec.payload.name}</Text>
                    </Pressable>
                  )}
                  <CircleBtn testID={`secadd-${sec.payload.name}`} glyph="+" label="Add" color={T.accent} size={22} onPress={() => addNote(sec)} />
                  {/* No × on a folder's ONLY section, exactly as the suite
                      does it: "No × on a folder's only section — its last
                      section can't be deleted." core's deleteSection refuses
                      it, and both screens swallowed that refusal, so the
                      button was offered and did nothing — in the state every
                      folder STARTS in, since normalize seeds each with one
                      section. The two-press × then answered a confirmed
                      delete with silence. */}
                  {pageEdit && sectionsOf(f.id).length > 1 && (
                    <ConfirmDelete testID={`nsecdel-${sec.payload.name}`} size={22} onDelete={() => {
                      const res = deleteSection(recs, sec.id);
                      if (!('error' in res)) mutate((e) => res.put.forEach((r) => e.put(r)));
                    }} />
                  )}
                </View>
                {!nfolded.has(sec.id) && notesOf(sec.id).length === 0 && (
                  <View>
                    <DropLine slot={drag.liveSlot} at={emptyIdxOf(sec.id)} style={s.dropLine} />
                    <View testID={`nsecempty-${sec.payload.name}`} ref={drag.registerRow(emptyIdxOf(sec.id))} style={s.emptySlot}>
                    </View>
                  </View>
                )}
                {!nfolded.has(sec.id) && notesOf(sec.id).map((n) => (
                  <View key={n.id}>
                    <DropLine slot={drag.liveSlot} at={flatIdxOf(n.id)} style={s.dropLine} />
                    <View ref={drag.registerRow(flatIdxOf(n.id))} {...(pageEdit ? {} : swipe.handlersFor(n.id))} style={[s.row, s.rowNoSelect, drag.dragIdx !== null && flatIdxOf(n.id) === drag.dragIdx && { opacity: 0.55 }]}>
                      <View testID="note-grip" {...(pageEdit ? drag.handleFor(flatIdxOf(n.id)) : {})} style={[s.rowGrip, !pageEdit && s.gripHidden]} pointerEvents={pageEdit ? 'auto' : 'none'} hitSlop={6}>
                    <WebHitSlop slop={6} />
                        <Text style={s.rowGripText}>≡</Text>
                      </View>
                      <Pressable
                        testID="note-row"
                        onPress={() => { if (swipe.justSwiped()) return; if (swipe.swiped) { swipe.clear(); return; } setOpenId(n.id); }}
                        onLongPress={() => setPageEdit(true)}
                        delayLongPress={350}
                        style={s.rowBody}
                      >
                        <Text step="keep" style={[s.rowTitle, list.item]} numberOfLines={1}>{n.payload.title}</Text>
                        {/* The chevron means "tap to open". While a delete is
                            armed — swiped, or the whole page in edit mode —
                            that is not what a tap does, so it goes away
                            rather than sitting next to the X contradicting it. */}
                        {!(pageEdit || swipe.swiped === n.id) && <Text style={s.chev}>›</Text>}
                      </Pressable>
                      {/* The date itself is the other way in: the owner asked that
                          tapping a date in edit mode open the same editor. */}
                      {pageEdit && n.payload.date && (
                        <Pressable testID={`note-datechip-${n.payload.title}`} onPress={() => setDateFor(n.id)} hitSlop={6}>
                          <WebHitSlop slop={6} />
                          <Text style={s.dateChip}>{n.payload.date}</Text>
                        </Pressable>
                      )}
                      {pageEdit && (
                        <>
                          {/* A date without opening the note — the owner's. Beside
                              duplicate, and it opens the same mini editor an
                              existing date chip does. */}
                          <CircleBtn
                            testID={`note-date-${n.payload.title}`}
                            glyph="📅"
                            label={n.payload.date ? 'Change date' : 'Add a date'}
                            size={22}
                            color={n.payload.date ? T.accent : T.dim}
                            onPress={() => setDateFor(n.id)}
                          />
                          <CircleBtn testID="note-dup" glyph="⧉" label="Duplicate" size={22} onPress={() => {
                            const res = duplicateItem(recs, n.id, newId);
                            if (!('error' in res)) mutate((e) => res.put.forEach((p) => e.put(p)));
                          }} />
                          <ConfirmDelete onDelete={() => mutate((e) => e.del(n.id))} />
                        </>
                      )}
                      {swipe.swiped === n.id && !pageEdit && (
                        <View style={s.swipePark}>
                          <ConfirmDelete forceArmed onDelete={() => { swipe.clear(); mutate((e) => e.del(n.id)); }} />
                        </View>
                      )}
                    </View>
                  </View>
                ))}
              </View>
            ))}
            {secDrag.lineKey === `end:${f.id}` && <View style={s.dropLine} />}
          </View>
        ))}
        {/* MealMind's recipes, under All, after my folders and before the
            partner's: their folders, their sections, the hat right of each
            section name saying whose they are. No grips, no swipe, no rename,
            no + — the recipes are MealMind's to change — and a tap opens the
            recipe in ChefRecipeView, a reader. See `chef`. */}
        {view === 'all' && chef.folders.length > 0 && (
          <View testID="chef-group" style={s.folderBlock}>
            <View style={s.folderHead}>
              <FoldCaret testID="chef-group-fold" open={!foldedFolders.has('chef:root')} color={T.text}
                onPress={() => toggleFolderFold('chef:root')}
                onLongPress={() => foldAllFolders(!foldedFolders.has('chef:root'))} />
              <Text step="keep" style={[s.folderName, list.folder]}>MealMind</Text>
              <View testID="chef-folder-badge" style={s.chefBadge}><ChefHatGlyph color={T.accent} size={13} /></View>
              <View style={s.folderRule} />
            </View>
        {!foldedFolders.has('chef:root') && chef.folders.map((f) => (
          <View key={`chef${f.id}`} ref={listNav.at(`chef:${f.id}`)} style={[s.folderBlock, s.chefSubgroup]} testID={`chef-folder-${f.payload.name}`}>
            <View testID={`head-fold-chef-${f.payload.name}`} style={s.folderHead}>
              <FoldCaret
                testID={`foldfold-chef-${f.payload.name}`}
                open={!foldedFolders.has(`chef:${f.id}`)}
                color={T.text}
                onPress={() => toggleFolderFold(`chef:${f.id}`)}
                onLongPress={() => foldAllFolders(!foldedFolders.has(`chef:${f.id}`))}
              />
              <Text step="keep" style={[s.folderName, list.folder, list.folderPill, { backgroundColor: f.payload.color + '33' }]}>{f.payload.name}</Text>
              <View style={s.folderRule} />
            </View>
            {!foldedFolders.has(`chef:${f.id}`) && chef.sectionsOf(f.id).map((sec) => (
              <View key={sec.id} ref={listNav.at(`chef:${sec.id}`)} style={s.section}>
                <View testID={`head-sec-chef-${sec.payload.name}`} style={s.secHead}>
                  <FoldCaret
                    style={s.secCaret}
                    slop={SECTION_SLOP}
                    testID={`chef-secfold-${sec.payload.name}`}
                    open={!nfolded.has(`chef:${sec.id}`)}
                    onPress={() => toggleNFold(`chef:${sec.id}`)}
                    onLongPress={() => foldAllSections(!nfolded.has(`chef:${sec.id}`))}
                  />
                  <Text step="keep" style={[s.secName, list.section]} numberOfLines={2}>{sec.payload.name}</Text>
                  {/* THE HAT, right of the name: this section's recipes are
                      MealMind's (the owner, 2026-09-15). */}
                  <View testID={`chef-hat-${sec.payload.name}`} style={s.chefHat} accessibilityLabel="From MealMind">
                    <ChefHatGlyph color={T.gold} size={14} />
                  </View>
                </View>
                {!nfolded.has(`chef:${sec.id}`) && chef.notesOf(sec.id).map((n) => {
                  /* A DATE is the one thing CalMind may add to a recipe, and
                     it is not added to the recipe: it lives in CalMind's own
                     notes prefs, keyed by the chef id, so MealMind never sees
                     it on any device. See core's chefdate.ts. Everything else
                     about this row stays read-only — no grip, no duplicate,
                     no delete — because the recipes are MealMind's to
                     change. */
                  const planned = chefDateOf(recs, n.id);
                  return (
                  <View key={n.id} style={s.row}>
                    <Pressable
                      testID="chef-note-row"
                      onPress={() => setOpenId(n.id)}
                      // Holding a row arms edit mode, the same as on my own
                      // rows — which is how a recipe is reached to be dated.
                      // Without it the hold fell through to onPress and
                      // opened the reader, so the one thing CalMind may do to
                      // a recipe had no way in.
                      onLongPress={() => setPageEdit(true)}
                      delayLongPress={LONG_PRESS_MS}
                      style={s.rowBody}
                    >
                      <Text step="keep" style={[s.rowTitle, list.item]} numberOfLines={1}>{n.payload.title}</Text>
                      {!pageEdit && <Text style={s.chev}>›</Text>}
                    </Pressable>
                    {/* ALWAYS, not only in edit mode: a recipe planned for
                        Thursday is a thing the list should say without being
                        asked twice. It still opens the same card. */}
                    {planned && (
                      <Pressable testID={`chef-datechip-${n.payload.title}`} onPress={() => setDateFor(n.id)} hitSlop={6}>
                        <WebHitSlop slop={6} />
                        <Text style={s.dateChip}>{dayHeading(planned, today)}</Text>
                      </Pressable>
                    )}
                    {pageEdit && (
                      <CircleBtn
                        testID={`chef-date-${n.payload.title}`}
                        glyph="📅"
                        label={planned ? 'Change the day this is planned for' : 'Plan this for a day'}
                        size={22}
                        color={planned ? T.accent : T.dim}
                        onPress={() => setDateFor(n.id)}
                      />
                    )}
                  </View>
                  );
                })}
              </View>
            ))}
          </View>
        ))}
          </View>
        )}
        {view === 'all' && sharedPartner &&
          visibleShared
            .slice()
            .sort(byRecOrd)
            .map((f) => (
              <View key={`sh${f.id}`} ref={listNav.at(`sh:${f.id}`)} style={s.folderBlock}>
                {/* Collapsible like my own, and the fold is MINE — device-local
                    AsyncStorage, never written to their store, never synced.
                    Folding their list away changes nothing on their screen. */}
                <Pressable
                  style={s.folderHead}
                  onPress={() => toggleFolderFold(`sh:${f.id}`)}
                  onLongPress={() => foldAllFolders(!foldedFolders.has(`sh:${f.id}`))}
                  delayLongPress={LONG_PRESS_MS}
                  hitSlop={8}
                >
                  <View style={s.chevWrap}><WebHitSlop /><Chevron open={!foldedFolders.has(`sh:${f.id}`)} color={T.text} /></View>
                  <Text step="keep" style={[s.folderName, list.folder, list.folderPill, { backgroundColor: f.payload.color + '33' }]}>{f.payload.name}</Text>
                  {/* Beside the name, LEFT of the divider. It used to sit
                      between two rule segments, which read as a label on the
                      line rather than on the folder. */}
                  <Text testID="shared-owner-badge" style={s.ownerBadge}>{sharedPartnerLabel}</Text>
                  <View testID="shared-folder-rule" style={s.folderRule} />
                </Pressable>
                {!foldedFolders.has(`sh:${f.id}`) && sharedRecs
                  .filter((r): r is Rec<'section'> => r.type === 'section' && r.payload.folderId === f.id)
                  .sort(byRecOrd)
                  .map((sec) => (
                    <View key={sec.id} ref={listNav.at(`sh:${sec.id}`)} style={s.section}>
                      {/* A partner's section collapses like my own. The
                          folder above it already did; the sections inside it
                          did not, so the only way to put one away was to put
                          the whole partner away. Keyed 'sh:' so a shared
                          section id can never collide with one of mine, and
                          the fold is MINE — device-local, never written to
                          their store, never synced. */}
                      <Pressable
                        testID={`shared-secfold-${sec.payload.name}`}
                        style={s.secHead}
                        onPress={() => toggleNFold(`sh:${sec.id}`)}
                        onLongPress={() => foldAllSections(!nfolded.has(`sh:${sec.id}`))}
                        delayLongPress={LONG_PRESS_MS}
                        hitSlop={8}
                      >
                        <View style={[s.chevWrap, s.secCaret]}><WebHitSlop /><Chevron open={!nfolded.has(`sh:${sec.id}`)} /></View>
                        <Text step="keep" style={[s.secName, list.section]} numberOfLines={2}>{sec.payload.name}</Text>
                      </Pressable>
                      {!nfolded.has(`sh:${sec.id}`) && sharedRecs
                        .filter((r): r is Rec<'note'> => r.type === 'note' && r.payload.sectionId === sec.id)
                        .sort(byRecOrd)
                        .map((n) => (
                          <View key={n.id} style={s.row}>
                            <Pressable
                              testID="all-shared-note"
                              onPress={() => setNotePrefs(`@${sharedPartner}:${f.id}`)}
                              style={s.rowBody}
                            >
                              <Text step="keep" style={[s.rowTitle, list.item]} numberOfLines={1}>{n.payload.title}</Text>
                              <Text style={s.chev}>›</Text>
                            </Pressable>
                          </View>
                        ))}
                    </View>
                  ))}
              </View>
            ))}
        {pageEdit && <Pressable style={s.editBackdropFill} onPress={() => setPageEdit(false)} />}
        </EditExit>
      </Scroll>
      {dateCard()}
      {emptyAsk && (
        <Modal transparent animationType="fade" onRequestClose={() => setEmptyAsk(null)}>
          <Pressable style={s.askBackdrop} onPress={() => setEmptyAsk(null)}>
            <Pressable style={s.askCard} onPress={() => {}}>
              <Text style={s.askText}>That's the folder's last section — move it and delete the emptied folder?</Text>
              <View style={s.askRow}>
                <Pill label="Cancel" onPress={() => setEmptyAsk(null)} />
                <Pill
                  label="Move & delete"
                  primary
                  onPress={() => {
                    const res = moveSectionEmptyingFolder(recs, emptyAsk.sectionId, emptyAsk.slot.folderId, emptyAsk.slot.beforeSectionId, store.shared);
                    if (!('error' in res)) mutate((e) => res.put.forEach((r) => e.put(r)));
                    setEmptyAsk(null);
                  }}
                />
              </View>
            </Pressable>
          </Pressable>
        </Modal>
      )}
    </View>
  );
}

/**
 * A MealMind recipe, READ. The owner, 2026-09-15: "disable editing MealMind
 * recipes from CalMind." What a cook wants from a recipe on this screen —
 * the title, the card, half/double — and nothing that writes: no title
 * field, no body editor, no Recipe page, no delete. MealMind is where a
 * recipe is changed; this app only draws what that app holds. Tapping an
 * ingredient still makes a reminder of MINE (the item sheet, my store) —
 * that is CalMind's own feature and touches nothing of MealMind's.
 */
function ChefRecipeView({ note, planned, onPlan, onBack }: {
  note: Rec<'note'>;
  /** The day CalMind has this recipe planned for, or null. Never MealMind's. */
  planned: string | null;
  onPlan: () => void;
  onBack: () => void;
}) {
  const today = useToday();
  const [scale, setScale] = useState(1);
  const [remindText, setRemindText] = useState<string | null>(null);
  const isRecipe = isRecipeNote(note.payload);
  const body = scale === 1 ? note.payload.body : scaleRecipeBody(note.payload.body, scale);
  return (
    <View style={s.page} testID="chef-note-view">
      <View style={s.edHead}>
        <CircleBtn testID="chef-note-back" glyph="‹" size={TOPBAR_CTRL} targetSize={44} label="Back" onPress={onBack} />
        <View style={s.chefBadge}>
          <ChefHatGlyph color={T.accent} size={13} />
          <Text style={s.chefBadgeText}>MealMind</Text>
        </View>
      </View>
      <Scroll contentContainerStyle={s.editor}>
        <Text style={s.sharedTitle} testID="chef-note-title">{note.payload.title}</Text>
        {note.payload.date && <Text style={s.sharedDate}>{note.payload.date}</Text>}
        {/*
          PLAN A DAY, on the screen the recipe is actually read on — the owner,
          2026-09-18: "dates still need to be able to be added to recipes on
          calmind so they show up on the calendar."

          It could be done before this, and only by holding a row in the list
          to arm edit mode and then finding a 📅 on it. That is the gesture
          for rearranging a list, not for the one thing this app may do to
          somebody else's recipe — and the moment you want a day is while you
          are looking at what it takes to cook.

          The day lands in CalMind's notes prefs under the chef id, never on
          the recipe: MealMind is not told, on this device or any other. See
          core's chefdate.ts.
        */}
        <Pressable
          testID="chef-plan"
          onPress={onPlan}
          style={[s.planPill, planned !== null && s.planPillOn]}
          accessibilityRole="button"
          accessibilityLabel={planned === null ? 'Plan this for a day' : `Planned for ${planned}. Change the day`}
          hitSlop={6}
        >
          <WebHitSlop slop={6} />
          <Text style={[s.planText, planned !== null && s.planTextOn]}>
            {planned === null ? '📅  Plan a day' : `📅  ${dayHeading(planned, today)}`}
          </Text>
        </Pressable>
        {isRecipe && (
          <View testID="chef-scale-row" style={s.scaleRow}>
            {SCALES.map(([f, label, id]) => (
              <Pressable key={id} testID={`chef-scale-${id}`} style={[s.scalePill, scale === f && s.scalePillOn]} onPress={() => setScale(f)} hitSlop={6}>
                <Text style={[s.scaleText, scale === f && s.scaleTextOn]}>{label}</Text>
              </Pressable>
            ))}
          </View>
        )}
        <View style={s.body} testID="chef-note-body">
          {body === '' ? <Text style={s.bodyPlaceholder}>Nothing written yet</Text> : <NoteBody body={body} recipe={isRecipe} onLine={(t) => setRemindText(t)} />}
        </View>
        <Text style={s.chefReadOnly}>Edited in MealMind</Text>
      </Scroll>
      {remindText !== null && (
        <ItemModal mode="create" kind="reminder" text0={remindText} date={today} onClose={() => setRemindText(null)} />
      )}
    </View>
  );
}


/**
 * A partner's shared note folder: their sections and rows, read-only — a tap
 * opens the note RENDERED (richLines), never the editor. Structure and body
 * both stay theirs; live shared note editing is a later milestone.
 */
function SharedNotes({ viewKey, partner, openShared, setOpenShared, nav }: {
  viewKey: string; partner: string; nav: ListNav;
  openShared: Rec<'note'> | null; setOpenShared: (note: Rec<'note'> | null) => void;
}) {
  const list = useListText();
  const { sharedRecs, sharedPut, sharedPartnerLabel } = useStore();
  const shown = sharedPartnerLabel ?? partner;
  const folderId = viewKey.slice(viewKey.indexOf(':') + 1);
  const folder = sharedRecs.find((r): r is Rec<'folder'> => r.type === 'folder' && r.id === folderId);
  const sections = sharedRecs
    .filter((r): r is Rec<'section'> => r.type === 'section' && r.payload.folderId === folderId)
    .sort(byRecOrd);
  const notesOf = (sid: string) =>
    sharedRecs
      .filter((r): r is Rec<'note'> => r.type === 'note' && r.payload.sectionId === sid)
      .sort(byRecOrd);
  const [sharedBodyEdit, setSharedBodyEdit] = useNoteScoped(openShared?.id ?? null, false);
  const [draft, setDraft] = useNoteScoped(openShared?.id ?? null, '');
  // The title is a live field like my own notes' (the owner, 2026-09-15: "modify…
  // shared notes"); it holds its own copy while focused, for the same reason
  // the body does, and commits on blur through sharedPut.
  const [titleDraft, setTitleDraft] = useNoteScoped<string | null>(openShared?.id ?? null, null);
  // A recipe someone shares with you is still a recipe to cook from.
  const [sharedScale, setSharedScale] = useNoteScoped(openShared?.id ?? null, 1);

  /**
   * A new note in the partner's section — theirs from birth: filed in their
   * folder and section, written through sharedPut, opened here to type into
   * (the owner, 2026-09-15: "add… notes to shared… notes"). The Recipe page is
   * not offered on a partner's note, so `recipe` stays unset.
   */
  const addSharedNote = (sec: Rec<'section'>) => {
    const first = notesOf(sec.id)[0];
    const rec: Rec<'note'> = {
      id: newId(), type: 'note', updated: 0,
      payload: { title: defaultNoteTitle(), body: '', date: null, folderId, sectionId: sec.id, ord: ordBetween(null, first?.payload.ord ?? null) },
    };
    void sharedPut(rec);
    setOpenShared(rec);
  };

  // The open note is what its fields show. It follows the partner's list except while something is typed in it, and a
  // version older than it is my own write taken back: the words stay here, to be saved again.
  // Until they are saved the list is not followed, whatever the partner writes: `unsent` is the version they were typed into.
  const unsent = useRef<Rec<'note'> | null>(null);
  // Only while it is open: opened again, it starts from the version its list shows. An answer that comes after it was left is not this visit's.
  const visit = useRef(0), opened = useRef<string | null>(null);
  if (opened.current !== (openShared?.id ?? null)) { opened.current = openShared?.id ?? null; unsent.current = null; visit.current++; }
  const live = openShared ? sharedRecs.find((r): r is Rec<'note'> => r.type === 'note' && r.id === openShared.id) : undefined;
  const typing = sharedBodyEdit || titleDraft !== null;
  useEffect(() => {
    if (openShared && live && live !== openShared && !typing && unsent.current?.id !== openShared.id && live.updated >= openShared.updated) setOpenShared(live);
  }, [openShared, live, typing, setOpenShared]);

  const held = () => (unsent.current && unsent.current.id === openShared?.id ? unsent.current : null);
  /** What the partner changed since `from` is merged with `next`, never written over; a version both wrote stands beside it. `seen`: what the screen showed. */
  const send = (next: Rec<'note'>, from: Rec<'note'>, seen: Rec<'note'>, left = false) => {
    if (!left) setOpenShared(next);
    const at = visit.current;
    void Promise.all(sharedEdit(next, from, live).map((r) => sharedPut(r, live, r.id === next.id ? { rec: next, from, over: seen, partner } : null))).then((landed) => {
      if (left || at !== visit.current) return;
      if (!landed.every(Boolean)) unsent.current = held() ?? from;
      else if (held()) unsent.current = null;
    });
  };
  // Left with words typed and not saved, by another way than the field: they are saved over the version they were typed into.
  const before = held();
  useSaveOnLeave(openShared?.id ?? null, !!openShared && ((sharedBodyEdit && draft !== openShared.payload.body) || !!titleDraft?.trim()), (left) => {
    if (!openShared) return;
    const next = { ...openShared, payload: { ...openShared.payload, ...(sharedBodyEdit ? { body: draft } : {}), title: titleDraft?.trim() || openShared.payload.title } };
    if (JSON.stringify(next) !== JSON.stringify(openShared)) send(next, before ?? (live && live.updated < openShared.updated ? live : openShared), openShared, left);
  });

  if (openShared) {
    // Older in the list than here: what shows is my own write, taken back since. It is still to save, over what the list has.
    const put = (next: Rec<'note'>, seen: Rec<'note'>) => send(next, held() ?? (live && live.updated < openShared.updated ? live : seen), seen);
    const commitBody = () => {
      setSharedBodyEdit(false);
      if (draft !== openShared.payload.body) put({ ...openShared, payload: { ...openShared.payload, body: draft } }, openShared);
    };
    const saveCards = (payload: Note) => put({ ...openShared, payload }, openShared);
    const commitTitle = () => {
      const t = (titleDraft ?? openShared.payload.title).trim();
      setTitleDraft(null);
      if (t !== '' && t !== openShared.payload.title) put({ ...openShared, payload: { ...openShared.payload, title: t } }, openShared);
    };
    return (
      <View style={s.page}>
        <View style={s.edHead}>
          <Pressable style={s.ddPill} onPress={() => setOpenShared(null)}>
            <Text step="small" style={s.backText}>← @{shown}: {folder?.payload.name ?? ''}</Text>
          </Pressable>
        </View>
        <Scroll contentContainerStyle={s.editor}>
          <TitleInput
            key={openShared.id}
            testID="shared-note-title"
            style={[s.title, s.sharedTitleField]}
            stored={openShared.payload.title}
            placeholder="Title"
            placeholderTextColor={T.muted}
            onChangeText={setTitleDraft}
            onBlur={commitTitle}
            onSubmitEditing={commitTitle}
          />
          {openShared.payload.date && <Text style={s.sharedDate}>{openShared.payload.date}</Text>}
          <KeptLine partner={partner} id={openShared.id} />
          {isRecipeNote(openShared.payload) && (
            <View testID="shared-scale-row" style={s.scaleRow}>
              {SCALES.map(([f, label, id]) => (
                <Pressable
                  key={id}
                  testID={`shared-scale-${id}`}
                  style={[s.scalePill, sharedScale === f && s.scalePillOn]}
                  onPress={() => setSharedScale(f)}
                  hitSlop={6}
                >
                  <Text style={[s.scaleText, sharedScale === f && s.scaleTextOn]}>{label}</Text>
                </Pressable>
              ))}
              {sharedScale !== 1 && <Text style={s.scaleNote}>Scaled — 1× to edit</Text>}
            </View>
          )}
          {noteType(openShared.payload) === 'daily-log' ? (
            <DailyLogCards note={openShared.payload} onChange={saveCards} onType={(typed, was) => {
              const now = !held() && live && live.updated >= openShared.updated ? live : openShared;
              put({ ...now, payload: typed(now.payload) }, { ...now, payload: was(now.payload) });
            }} />
          ) : sharedBodyEdit ? (
            <NoteBodyInput
              testID="shared-note-edit"
              style={s.body}
              value={draft}
              multiline
              autoFocus
              onChangeText={setDraft}
              onBlur={commitBody}
            />
          ) : (
            <Pressable
              testID="shared-note-body"
              style={s.body}
              onPress={() => {
                // Same rule as your own notes: never open an editor on text
                // that is not what the note says.
                if (sharedScale !== 1) return;
                setDraft(openShared.payload.body);
                setSharedBodyEdit(true);
              }}
            >
              {/* No tap-to-remind here: a reminder made of a partner's line
                  would write to THEIR store, which a tap must never do. */}
              <NoteBody body={sharedScale === 1 ? openShared.payload.body : scaleRecipeBody(openShared.payload.body, sharedScale)} recipe={isRecipeNote(openShared.payload)} />
            </Pressable>
          )}
          {/* The partner's photos, to look at: read through the share (the
              server checks this note names the part), never edited here. */}
          <NoteAttachments key={`sh:${openShared.id}`} note={openShared} partner={partner} />
          {/* Deleting a partner's note is a tombstone written where it
              lives, through sharedPut; the server accepts it inside the
              shared scope exactly as it accepts an edit. Same pill as my
              own editor's, bottom right. */}
          <View style={s.footRow}>
            <View />
            <DeletePill
              key={openShared.id}
              onDelete={() => {
                void sharedPut({ ...openShared, deleted: true }, held() ?? openShared);
                setOpenShared(null);
              }}
            />
          </View>
        </Scroll>
      </View>
    );
  }

  return (
    <View style={s.page}>
      <TopBar title="Notes" picker={<FolderPick app="notes" />} />
      <Scroll {...nav.scroll} contentContainerStyle={s.scroll}>
        <View ref={nav.at(`sh:${folderId}`)} style={s.folderHead}>
          {/* No arrow on this one folder, and its room is kept: the list is indented as on All. */}
          <View style={s.chevWrap} />
          <Text step="keep" style={[s.sharedFolderChip, list.folder, list.folderPill]}>@{shown}: {folder?.payload.name ?? '…'}</Text>
        </View>
        {sections.map((sec) => (
          <View key={sec.id} ref={nav.at(`sh:${sec.id}`)} style={s.section}>
            <View style={s.secHead}>
              <View style={[s.chevWrap, s.secCaret]} />
              <Text step="keep" style={[s.secName, list.section]} numberOfLines={2}>{sec.payload.name}</Text>
              <CircleBtn testID={`shared-secadd-${sec.payload.name}`} glyph="+" label="Add" color={T.accent} size={22} onPress={() => addSharedNote(sec)} />
            </View>
            {notesOf(sec.id).map((n) => (
              <View key={n.id} style={s.row}>
                <Pressable testID="shared-note-row" onPress={() => setOpenShared(n)} style={s.rowBody}>
                  <Text step="keep" style={[s.rowTitle, list.item]} numberOfLines={1}>{n.payload.title}</Text>
                  <Text style={s.chev}>›</Text>
                </Pressable>
              </View>
            ))}
          </View>
        ))}
      </Scroll>
    </View>
  );
}

/** The section arrow's reach: 36 each way as it had, taken on the side away from its name. */
const SECTION_SLOP = { top: 8, bottom: 8, left: 12, right: 4 };

const s = themed(() => StyleSheet.create({
  page: { flex: 1, backgroundColor: T.bg },
  toolRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  // Closer together, so all seven share a line from 390 wide; narrower than that they wrap.
  toolRowPhone: { flexWrap: 'wrap', gap: 4 },
  // Where the title and the date no longer share a line, the date goes under it.
  titleRowPhone: { flexWrap: 'wrap' },
  titlePhone: { minWidth: 0, flexBasis: 180 },
  // flexGrow so the edit backdrop below the list has leftover height to take.
  // 8pt below the divider on every tab. Measured before touching it: 6 on
  // Reminders, 9 on Habits, 11 on Calendar, 16 on Notes. The owner named Habits as
  // closest and a hair tall, so 8 is the target and every screen is tuned to
  // land there rather than to carry the same number in its own style.
  // paddingTop 0 — the gap below the divider is TopBar's now (chrome.tsx).
  // This screen's 8 was the value that MATCHED the suite; it moved rather
  // than changed, and the other four came to it.
  // scroll lives on EditExit, not the scroll container — the wrapper must
  // render identically in and out of edit mode, and owning the padding is
  // what lets a gutter tap exit on the phone. scrollWrap is the container's.
  scrollWrap: { flexGrow: 1 },
  scroll: { padding: 16, paddingTop: 0, paddingBottom: 48, gap: 18, flexGrow: 1 },
  folderBlock: { gap: 8 },
  folderHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  folderName: {
    flexShrink: 1, minWidth: 0,
    color: T.text,
    fontWeight: '600',
    paddingHorizontal: 11,
    paddingVertical: 3,
    borderRadius: 999,
    overflow: 'hidden',
  },
  ownerBadge: { color: T.accent, fontSize: 12, fontWeight: '600', backgroundColor: T.accentSoft, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, overflow: 'hidden' },
  // The MealMind folder badge: the owner badge's pill with the hat inside it.
  chefSubgroup: { marginLeft: 14 },
  chefBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: T.accentSoft, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, overflow: 'hidden' },
  chefBadgeText: { color: T.accent, fontSize: 12, fontWeight: '600' },
  // The hat right of a MealMind section's name — the same 20x20 box the
  // chevron gets, so it lines up with the controls beside it.
  chefHat: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  // The one line under a MealMind recipe that says where it is edited.
  chefReadOnly: { color: T.muted, fontSize: 12, alignSelf: 'flex-end', marginTop: 6 },
  folderRule: { flex: 1, height: 1, backgroundColor: T.lineSoft },
  section: { gap: 6 },
  secHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  secRename: { flex: 1, minWidth: 0, paddingVertical: ringPad(4) },
  // A long name takes two lines and then ends in an ellipsis; the + and × after it stay on the screen.
  // Not selectable, or a double click's second press is cancelled by the word it selects (see Habits' nameBoxWide).
  secTap: { flexShrink: 1, minWidth: 0, userSelect: 'none' },
  secName: { color: T.gold, fontWeight: '600', flexShrink: 1, minWidth: 0 },
  // An explicit HEIGHT, not the glyph's. This box had width 20 and no
  // height, so its height WAS the chevron — and on the web, where
  // hitSlop does nothing, taking the chevron from 11 to 7 would have
  // taken the tap target with it. 20x20 regardless of what is drawn.
  chevWrap: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  // A section's arrow stands in from the folder's, and its name 12 past the arrow's center (the head's gap, less 6).
  secCaret: { zIndex: 1, marginLeft: SECTION_IN, marginRight: -6 },
  // ONE collapse-all across the app: Notes drew it at 24 and Reminders at
  // 26, and Habits drew a text '⌃' in a 30pt CircleBtn instead. Same
  // control, three sizes and two symbols. 26 is the largest of them, and
  // the circle IS the tap target here — the chevron inside is decoration.
  // toolbarRow is GONE. It had been emptied of its controls and left behind as
  // a bare <View> holding nothing, which is not free: it was the scroll's
  // first child, so it contributed its own paddingBottom of 2 AND a full
  // `gap: 18` between itself and the first folder. That is the 28px the owner saw
  // as "the notes gap is huge" — the divider spacing was 8 here, the smallest
  // of the five screens, and this row was hiding above everything.
  // 37: a note's title starts 6 past its section's name.
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingLeft: 37 },
  // The parked swipe-delete floats over the row's right edge, out of the
  // flex flow — as a flex child it squeezed the title and chevron sideways
  // the moment the × parked ("things shift with slide to delete" — the owner,
  // 2026-08-20). Same arrangement as Reminders' and the Calendar's.
  swipePark: {
    position: 'absolute', right: 0, top: 0, bottom: 0,
    flexDirection: 'row', alignItems: 'center',
    paddingLeft: 10, backgroundColor: T.bg,
  },
  // alignSelf STRETCH, not the parent's default 'center'. The row is 44pt and
  // this Pressable is what answers a tap in it; as a centred flex child it
  // collapsed to its one line of text — about 18pt — and the 26pt around it
  // looked exactly like the row while doing nothing, because it IS the row.
  // Its own alignItems:'center' still centres the title inside the taller box.
  rowBody: { flex: 1, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowNoSelect: { userSelect: 'none', /* a swipe row permits only VERTICAL panning, so a horizontal swipe never scrolls the list under it on web — the owner, 2026-09-06 */ touchAction: 'pan-y' } as import('react-native').ViewStyle,
  sharedTitle: { color: T.text, fontSize: 22, fontWeight: '500' },
  // The partner's note title as a field: my editor's `title` box, no flex —
  // it stands alone on its line rather than beside a date button.
  sharedTitleField: { flex: 0 },
  sharedDate: { color: T.dim, fontSize: 13, marginTop: 2 },
  sharedFolderChip: { flexShrink: 1, minWidth: 0, color: T.text, fontSize: 15, fontWeight: '600', paddingHorizontal: 10, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
  gripHidden: { opacity: 0 },
  editBackdropFill: { flexGrow: 1, minHeight: 160 },
  dateChip: { color: T.gold, fontSize: 12, paddingHorizontal: 6 },
  // The scale pills' shape — the two sit on the same screen and are the same
  // weight of control, and a second outline for one of them would read as a
  // different kind of thing.
  planPill: {
    alignSelf: 'flex-start', marginTop: 8,
    paddingHorizontal: ringPad(12), paddingVertical: ringPad(7), borderRadius: 999,
    borderWidth: RING, borderColor: T.line, backgroundColor: T.surface,
  },
  planPillOn: { borderColor: T.accent, backgroundColor: T.accentSoft },
  planText: { color: T.dim, fontSize: 13, fontWeight: '600' },
  planTextOn: { color: T.accent },
  dateBackdrop: { flex: 1, backgroundColor: '#0009', alignItems: 'center', justifyContent: 'center', padding: 24 },
  dateCard: { width: '100%', maxWidth: 340, backgroundColor: T.surface, borderRadius: 14, borderWidth: RING, borderColor: T.line, padding: ringPad(16), gap: 12 },
  dateTitle: { color: T.text, fontSize: 15, fontWeight: '500' },
  dateRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', marginTop: 4 },
  // The drag grip hangs in the page's margin and takes no room, so nothing moves when edit mode shows it. It stands over
  // what a neighbor's tap reaches into the margin.
  rowGrip: { position: 'absolute', left: -16, top: 0, bottom: 0, width: 20, zIndex: 2, alignItems: 'center', justifyContent: 'center' },
  rowGripText: { color: T.lineSoft, fontSize: 13, userSelect: 'none' },
  dropLine: { height: 2, backgroundColor: T.accent, borderRadius: 1, marginVertical: 1 },
  emptySlot: { height: 0, overflow: 'hidden' },
  askBackdrop: { flex: 1, backgroundColor: '#000a', alignItems: 'center', justifyContent: 'center', padding: 24 },
  askCard: { width: '100%', maxWidth: 360, backgroundColor: T.surface, borderWidth: RING, borderColor: T.line, borderRadius: 16, padding: ringPad(20), gap: 14 },
  askText: { color: T.text, fontSize: 15, lineHeight: 22 },
  askRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  rowTitle: { color: T.text, flex: 1 },
  chev: { color: T.muted, fontSize: 16, marginLeft: 'auto' },
  logStack: { gap: 14 },
  logHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logHeading: { flex: 1, fontSize: 18, fontWeight: '500', color: T.text },
  logDay: { flex: 1, fontSize: 16, fontWeight: '600', color: T.text },
  logAdd: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: T.accentSoft, borderColor: T.accent, borderWidth: RING },
  logPlus: { fontSize: 26, color: T.accent },
  logCard: { padding: 14, gap: 12, borderRadius: 12, borderLeftWidth: 3, borderLeftColor: T.accent, backgroundColor: T.surface },
  logFieldWrap: { gap: 6 },
  logLabel: { color: T.dim, fontSize: 13, fontWeight: '600' },
  logField: { color: T.text, fontSize: 16, lineHeight: 24, minHeight: 72, padding: ringPad(10), textAlignVertical: 'top', borderRadius: 8, backgroundColor: T.bg, borderWidth: RING, borderColor: T.line },
  editor: { padding: 16, gap: 10 },
  // 52pt is the Done overlay plus a small gap; 20pt of tolerance keeps the
  // final card's last line reachable when safe-area and keyboard insets land
  // on different frames.
  editorKbClearance: { paddingBottom: 72 },
  edHead: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, paddingHorizontal: 16, marginBottom: 10, paddingRight: 96, flexWrap: 'wrap', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.line },
  // marginLeft auto pushes it to the right edge of the row, and it keeps its
  // corner when the row wraps on a narrow screen rather than following the
  // dropdowns down.
  // Same height as the top bar's dot, from the same constant, so opening a
  // note does not nudge it upwards.
  edStatus: { position: 'absolute', right: 16, top: TOPBAR_DOT_TOP },
  // Left of the status dot, on the same line as it.
  // Copy and Delete are a PAIR at the foot of the note, so Copy wears the same
  // pill as Delete rather than the smaller one it had in the corner.
  footActs: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  copyBtnText: { color: T.dim, fontSize: 15, borderWidth: RING, borderColor: T.line, borderRadius: 999, paddingHorizontal: ringPad(14), paddingVertical: ringPad(5), overflow: 'hidden' },
  ddPill: { minHeight: 44, justifyContent: 'center', borderWidth: RING, borderColor: T.line, borderRadius: 10, paddingHorizontal: ringPad(12), paddingVertical: ringPad(8), backgroundColor: T.surface },
  backText: { color: T.accent, fontSize: 15, fontWeight: '600' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  addDate: { borderWidth: RING, borderColor: T.accent, borderRadius: 999, paddingHorizontal: ringPad(16), paddingVertical: ringPad(10) },
  addDateText: { color: T.accent, fontSize: 14, fontWeight: '600' },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  footRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 },
  tooLongRow: { marginTop: 10, gap: 4 },
  tooLongText: { color: T.danger, fontSize: 12, lineHeight: 17 },
  tooLongAction: { color: T.accent, fontSize: 13, fontWeight: '600', paddingVertical: 4 },
  saved: { color: T.muted, fontSize: 12 },
  // The word turns with the state; a grey 'Not saved' would read as furniture.
  savedBad: { color: T.danger, fontWeight: '600' },
  title: {
    flex: 1,
    color: T.text,
    fontSize: 18,
    fontWeight: '600',
    backgroundColor: T.surface,
    borderWidth: RING,
    borderColor: T.line,
    borderRadius: 10,
    paddingHorizontal: ringPad(12),
    paddingVertical: ringPad(10),
  },
  bodyPlaceholder: { color: T.muted, fontSize: 16, lineHeight: 24 },
  rtLine: { flexDirection: 'row', alignItems: 'flex-start' },
  rtPress: { flex: 1, flexDirection: 'row', alignItems: 'flex-start' },
  // The inset the rendered recipe sits in — quoted at the left edge, tagged
  // in the accent's italic, its rows the tap-to-remind surface.
  recipeCard: {
    borderLeftWidth: 3,
    borderLeftColor: T.accent,
    backgroundColor: T.surface2,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginVertical: 6,
    gap: 2,
  },
  recipeTag: { color: T.accent, fontSize: 11, fontWeight: '600', fontStyle: 'italic', textTransform: 'uppercase', letterSpacing: 0.6 },
  // A timestamp in the read view: the recipe card's dress, at the size of a
  // word in the line — the pieces either side wrap round it.
  kbBarOverlay: { position: 'absolute', left: 0, right: 0 },
  kbBar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    backgroundColor: T.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: T.line,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  kbBarHidden: { opacity: 0 },
  kbDone: { color: T.accent, fontSize: 16, fontWeight: '600' },
  stampLine: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, rowGap: 2 },
  stampChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderLeftWidth: 3,
    borderLeftColor: T.accent,
    backgroundColor: T.surface2,
    borderRadius: 8,
    paddingVertical: 3,
    paddingLeft: 7,
    paddingRight: 9,
    marginVertical: 1,
  },
  stampText: { color: T.accent, fontSize: 11, lineHeight: 14, fontWeight: '600', fontStyle: 'italic', textTransform: 'uppercase', letterSpacing: 0.6 },
  // The editor's version of the same thing, kept SMALL on purpose: one quiet
  // quoted chip standing where the recipe is, never as tall as the recipe.
  recipeBlob: {
    borderLeftWidth: 3,
    borderLeftColor: T.accent,
    backgroundColor: T.surface2,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginVertical: 8,
    gap: 2,
  },
  recipeBlobHint: { color: T.dim, fontSize: 13, fontStyle: 'italic' },
  bodyBank: { color: T.text, fontSize: 16, lineHeight: 24, minHeight: 56, textAlignVertical: 'top' },
  rtQuote: { borderLeftWidth: 3, borderLeftColor: '#a78bfa', paddingLeft: 10, marginVertical: 2 },
  rtQuoteText: { color: T.dim, fontStyle: 'italic' },
  rtDot: { color: T.dim, fontSize: 16, lineHeight: 24, marginRight: 8 },
  // The number sits in a gutter so a wrapped step lines up as a block, and
  // the steps get a little air between them — a recipe is read a line at a
  // time, looking up from a pan and back.
  rtNum: { color: T.dim, fontSize: 16, lineHeight: 24, marginRight: 8, minWidth: 20 },
  rtStep: { marginTop: 6 },
  scaleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  scalePill: { paddingHorizontal: ringPad(12), paddingVertical: ringPad(5), borderRadius: 999, borderWidth: RING, borderColor: T.line },
  scalePillOn: { borderColor: T.accent, backgroundColor: T.accent + '22' },
  scaleText: { color: T.dim, fontSize: 14 },
  scaleTextOn: { color: T.accent, fontWeight: '600' },
  scaleNote: { color: T.muted, fontSize: 12, flexShrink: 1 },
  rtText: { color: T.text, fontSize: 16, lineHeight: 24, flexShrink: 1 },
  rtBold: { fontWeight: '600' },
  rtItalic: { fontStyle: 'italic' },
  rtUnder: { textDecorationLine: 'underline' },
  body: {
    color: T.text,
    fontSize: 16,
    lineHeight: 24,
    minHeight: 280,
    textAlignVertical: 'top',
    backgroundColor: T.surface,
    borderWidth: RING,
    borderColor: T.line,
    borderRadius: 12,
    padding: ringPad(12),
  },
}));
