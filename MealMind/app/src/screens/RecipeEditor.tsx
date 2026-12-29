/**
 * The Recipe page — the site's bookshelf add-quote shape, for notes. Opens from
 * the Notes editor's Recipe button, prefilled by PARSING the note's current
 * body. Looking changes nothing: the note becomes a recipe with the first
 * change made here, or with "Make it a recipe". Ingredients' + parses units
 * (grams, cups, tsp, tbsp…) and formats them nicely, new ones landing at the
 * TOP; Instructions' + appends the next numbered step at the BOTTOM; the 📷
 * picks photos and OCR fills the entries themselves. Saving writes the fixed nice-looking recipe block back to the
 * note; its other text stays above and below, as typed (recipeFromNote).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../Typography';
import { CheckMark } from '../components/CheckMark';
// A Modal renders in its own window, OUTSIDE the app root's SafeAreaView — so
// its content starts at y=0, under the clock and the Dynamic Island. On the
// phone that put "← Note" beneath the time and left the 📷 unreachable behind
// the status bar: not cosmetic, the photo import could not be tapped at all.
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { importedRecipeTitle, ingredientParts, isRecipeNote, isSubheader, noteFromRecipe, orderIngredients, typedIngredient, recipeBody, recipeFromNote, recipeFromPages, recipeFromText, type Rec, type RecipeParts } from '@calmind/core';
import { archiveNote, deviceReader, importFromLink } from '../linkimport';
import { usePageReader } from '../components/PageReader';
import { useStore } from '../store';
import { ShoppingReview } from '../components/ShoppingReview';
import { newReviewFrom, type ReviewSession } from '../session';
import { CookView, phoneFinish } from '../components/CookView';
import { PhoneSheet } from '../components/chefui';
import { useNav } from '../nav';
import { themed, T } from '../theme';
import { CircleBtn, ConfirmDelete, Field, Pill, Scroll, WebHitSlop } from '../ui';
import { OCR_UNSUPPORTED, ocrImages, ocrSupported, pickPhotoUris } from '../components/ocr';
import { UnitBadge } from '../components/IngredientBadge';
import { RichText } from '../components/RichText';
import { apiPost } from '../api';
import { useRowDrag } from '../components/rowdrag';
import { useSwipeLeft } from '../components/swiperow';
import { useToast } from '../components/Toast';

/** A row lifted from one index and set down at another. `to` is the index in
 *  the list with the dragged row already taken out, which is what the drag
 *  hook reports. */
function moveAt(rows: string[], from: number, to: number): string[] {
  const out = rows.slice();
  const [row] = out.splice(from, 1);
  if (row === undefined) return rows;
  out.splice(to, 0, row);
  return out;
}

export function RecipeEditor({ note, onClose }: { note: Rec<'note'>; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { recs, mutate, session } = useStore();
  const toast = useToast();
  const [parsed] = useState(() => recipeFromNote(note.payload.body, !note.payload.title));
  const [title, setTitle] = useState(note.payload.title || parsed.title || '');
  const [ingredients, setIngredients] = useState<string[]>(parsed.ingredients);
  const [steps, setSteps] = useState<string[]>(parsed.steps);
  // The note's other text, exactly as typed. A photo that brings prose with it
  // — a source line, a method with no heading — adds to what stands below.
  const { before } = parsed;
  const [after, setAfter] = useState(parsed.after);
  const addExtra = (lines: string[]) => setAfter((cur) => [cur, ...lines].filter(Boolean).join('\n'));
  const extra = [before, after].join('\n').split('\n').filter((l) => l.trim() !== '');
  // The free text that isn't recipe: kept by default, dropped on request —
  // the checkbox is the deliberate way to shed it (the owner's ask).
  const [includeNotes, setIncludeNotes] = useState(true);
  const [ingField, setIngField] = useState('');
  const [stepField, setStepField] = useState('');
  const [busy, setBusy] = useState('');
  // The URL field is folded away until asked for: pasting a link is the
  // occasional path, and a permanent text box above every recipe is clutter.
  const [urlOpen, setUrlOpen] = useState(false);
  const [urlField, setUrlField] = useState('');
  // Paste text, folded the same way; opened by hand or by a link no reader could get.
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteField, setPasteField] = useState('');
  // The in-app browser reader: a hidden private WebView on the phone,
  // MindSuite Desktop's hidden window on the desktop, none in a plain browser.
  const pageReader = usePageReader();
  const importing = useRef(false);
  // Tap a line to fix it. Before this the only way to mend a typo — and OCR
  // hands you plenty — was to delete the row and type the whole thing again,
  // which on a phone is the difference between correcting a recipe and
  // giving up on it. Emptying a line deletes it, the way an empty add does.
  const [editing, setEditing] = useState<{ list: 'ing' | 'step'; at: number } | null>(null);
  const [editText, setEditText] = useState('');
  const startEdit = (list: 'ing' | 'step', at: number, value: string) => {
    setEditing({ list, at });
    setEditText(value);
  };
  /** The rows with the line being edited put in. A line left as it was is not touched. */
  const withEdit = (list: 'ing' | 'step', rows: string[]): string[] => {
    if (editing?.list !== list) return rows;
    const raw = editText.trim(), { at } = editing;
    if (raw === rows[at]?.trim()) return rows;
    return raw === '' ? rows.filter((_x, j) => j !== at) : rows.map((x, j) => (j === at ? (list === 'ing' ? typedIngredient(raw) : raw) : x));
  };
  const commitEdit = () => {
    setIngredients(withEdit('ing', ingredients));
    setSteps(withEdit('step', steps));
    setEditing(null);
  };

  // A subheader row ("For the béchamel:") wears no number; the steps count
  // past it, exactly as the saved body will number them.
  const stepNums: (number | null)[] = [];
  {
    let n = 0;
    for (const st of steps) stepNums.push(isSubheader(st) ? null : ++n);
  }

  // Reordering, by the marker each row already wears — the bullet and the
  // step number ARE the handles, so the rows gain no furniture for it. OCR
  // hands ingredients over in whatever order the camera found them, and a
  // method read off a photo often arrives out of sequence.
  // Delete lives behind a swipe here, as it does on every other list in the
  // app. A × on every row put a destructive control under the thumb of a
  // page whose rows are now also tappable to edit and draggable to reorder —
  // three things competing for one line. The swipe reveals it already armed.
  const swipe = useSwipeLeft();
  // Reordering moves the list under a parked × exactly as adding does.
  const ingDrag = useRowDrag(ingredients.length, (from, to) => { swipe.clear(); setIngredients((rows) => moveAt(rows, from, to)); });
  const stepDrag = useRowDrag(steps.length, (from, to) => { swipe.clear(); setSteps((rows) => moveAt(rows, from, to)); });

  // A parked delete belongs to the ROW that was swiped, but the swipe is
  // keyed by INDEX — `ing-2`, not an id, because these lines are plain
  // strings with no identity of their own. So anything that moves the list
  // under a parked × leaves it sitting on somebody else: swipe milk, add an
  // ingredient (they land at the TOP), press the × and FLOUR goes. Proven
  // 2026-08-12 before this was here.
  //
  // Dropping the swipe is the honest answer rather than trying to follow the
  // row: the × belongs to a gesture the list has just invalidated, and the
  // delete handlers already clear it for the same reason.
  const addIngredient = () => {
    swipe.clear();
    const t = typedIngredient(ingField);
    if (t) setIngredients([t, ...ingredients]); // new ones land at the TOP
    setIngField('');
  };
  const addStep = () => {
    swipe.clear();
    const t = stepField.trim();
    if (t) setSteps([...steps, t]); // steps number down the BOTTOM
    setStepField('');
  };

  /**
   * Import from a URL. linkimport.ts decides who reads it: the server first
   * (signed in), then this device on iOS and Android, where fetch() is the
   * platform's own HTTP client with no CORS rule — the reader's phone is
   * served the page the reader sees, where a datacenter address is refused
   * by People Inc's sites and Cloudflare (docs/RECIPE-URLS.md). The device
   * reaching only what the person's own phone can reach is no SSRF: the
   * server's problem was its privileged place inside the host.
   *
   * Structured data beats OCR outright when a site publishes it — exact
   * ingredients, exact steps, no chatter to strip. The owner's rule holds for
   * every path: ingredients and steps ONLY. When no reader gets a recipe the
   * Paste text box opens, the route that works on every platform.
   */
  const importUrl = async () => {
    const url = urlField.trim();
    // One import at a time: a second tap during a 25 s browser read would
    // cancel it, and two that both succeed would add the ingredients twice.
    if (!url || importing.current) return;
    importing.current = true;
    try {
      await importUrlNow(url);
    } finally {
      importing.current = false;
    }
  };
  const importUrlNow = async (url: string) => {
    setBusy('Reading that page…');
    const res = await importFromLink(url, {
      server: session
        ? async (u) => (await apiPost<{ html?: string }>(session.serverUrl, { action: 'recipe_fetch', url: u }, session.token)).html ?? ''
        : undefined,
      device: Platform.OS === 'ios' || Platform.OS === 'android' ? deviceReader() : undefined,
      browser: pageReader.reader,
      // Last, and only when every reader above found no recipe (linkimport.ts).
      archive: session
        ? async (u) => {
          const r = await apiPost<{ html?: string; archived?: { date?: string } }>(session.serverUrl, { action: 'recipe_archive', url: u }, session.token);
          return { html: r.html ?? '', date: r.archived?.date ?? '' };
        }
        : undefined,
    }, (via) => {
      // The browser reader can take its full 25 s on a check page: say so.
      if (via === 'browser') setBusy('Opening that page in a browser…');
      if (via === 'archive') setBusy('Looking for a saved copy at the Internet Archive…');
    });
    if (!res.ok) {
      // A refusal is not the end of the road: the person has the page open
      // somewhere, and the text they can copy from it reads the same way.
      setBusy(`${res.why.replace(/\.?$/, '.')} Copy the recipe from the page and paste it below.`);
      setPasteOpen(true);
      return;
    }
    applyImport(res.parts, false);
    setUrlField('');
    setUrlOpen(false);
    setPasteOpen(false); // a retry that worked needs no paste box
    // An archived copy may be older than the page: say where it came from, and when, and leave it said.
    setBusy(res.via === 'archive' ? archiveNote(res.archivedDate) : '');
  };

  /** One import's parts into the page: the title if none, ingredients first-ordered at the top, steps at the bottom. */
  const applyImport = (r: RecipeParts, withExtra: boolean) => {
    setTitle((cur) => importedRecipeTitle(cur, r.title));
    if (r.ingredients.length) {
      // The BATCH is first-ordered (dry, wet, rest, unitless last — the owner's
      // rule for what an import creates); rows already on the page are a
      // person's order and stay exactly where they are.
      setIngredients((cur) => [...orderIngredients(r.ingredients), ...cur]);
      // An import can land while a LINE IS BEING EDITED, and `editing.at` is
      // an index into a list that has just grown at the front. Left alone,
      // the commit writes the correction into whichever row now sits at that
      // index — proven 2026-08-12: editing 'milk' while an import prepended
      // eggs and salt saved the correction OVER the salt and left the milk
      // untouched. Shifting the index keeps the edit on its own row and
      // keeps the typing, which cancelling it would throw away.
      //
      // Ingredients prepend, so every index moves; steps append, so theirs
      // do not.
      setEditing((e) => (e && e.list === 'ing' ? { ...e, at: e.at + r.ingredients.length } : e));
    }
    if (r.steps.length) setSteps((cur) => [...cur, ...r.steps]);
    if (withExtra) addExtra(r.extra);
  };

  /**
   * Paste text: a recipe copied from any page, message or document, read by
   * the photo import's reader without its line-wrap joining (recipeFromText) — title, ingredients and
   * steps, the rest kept as notes like a photo's. The fallback that needs no
   * network and works on the web build, where nothing else can reach a site
   * that refuses servers.
   */
  const importPaste = () => {
    const text = pasteField.trim();
    if (!text) return;
    const r = recipeFromText(text);
    if (!r.ingredients.length && !r.steps.length) {
      setBusy('No ingredients or steps found in that text — include the Ingredients and Directions parts.');
      return;
    }
    applyImport(r, true);
    setPasteField('');
    setPasteOpen(false);
    setUrlOpen(false);
    setBusy('');
  };

  const importPhotos = async () => {
    // Asked before the picker opens. Offering the library, taking a selection
    // and only then admitting it cannot read any of it is the wrong order to
    // find out in.
    if (!ocrSupported()) {
      setBusy(OCR_UNSUPPORTED);
      setTimeout(() => setBusy(''), 5000);
      return;
    }
    try {
      const photos = await pickPhotoUris();
      if (photos.length === 0) return;
      setBusy(`Reading 0/${photos.length}…`);
      // A partial failure still carries the pages that DID read — take them
      // and say what was lost, rather than throwing the good ones away.
      let partial = '';
      const pages = await ocrImages(photos, (d, t) => setBusy(`Reading ${d}/${t}…`))
        .catch((err: unknown) => {
          const carried = (err as { pages?: string[] })?.pages;
          if (carried?.length) {
            partial = err instanceof Error ? err.message : 'some photos could not be read';
            return carried;
          }
          throw err;
        });
      const r = recipeFromPages(pages);
      setTitle((cur) => importedRecipeTitle(cur, r.title));
      if (r.ingredients.length) {
        // Same first-ordering as the link import: the batch, never the page.
        setIngredients((cur) => [...orderIngredients(r.ingredients), ...cur]);
        // An import can land while a LINE IS BEING EDITED, and `editing.at` is
        // an index into a list that has just grown at the front. Left alone,
        // the commit writes the correction into whichever row now sits at that
        // index — proven 2026-08-12: editing 'milk' while an import prepended
        // eggs and salt saved the correction OVER the salt and left the milk
        // untouched. Shifting the index keeps the edit on its own row and
        // keeps the typing, which cancelling it would throw away.
        //
        // Ingredients prepend, so every index moves; steps append, so theirs
        // do not.
        setEditing((e) => (e && e.list === 'ing' ? { ...e, at: e.at + r.ingredients.length } : e));
      }
      if (r.steps.length) setSteps((cur) => [...cur, ...r.steps]);
      addExtra(r.extra);
      // A photo it could not read used to end in silence: the spinner cleared,
      // nothing appeared, and there was no way to tell a blank result from a
      // slow one. Say so, and say what usually fixes it.
      if (!r.title && !r.ingredients.length && !r.steps.length && !r.extra.length) {
        setBusy('No text found in that photo — try a straighter, brighter shot.');
        setTimeout(() => setBusy(''), 5000);
        return;
      }
      if (partial) {
        // What DID read is already in the fields above; this says what did not.
        setBusy(partial);
        setTimeout(() => setBusy(''), 5000);
        return;
      }
      setBusy('');
    } catch (err) {
      setBusy(err instanceof Error ? err.message : 'could not read the photos');
      setTimeout(() => setBusy(''), 4000);
    }
  };

  /**
   * AUTOSAVE — the owner, 2026-09-15: "get rid of the save and cancel buttons in
   * recipes, auto save recipes." Every change to the recipe writes the note,
   * the way the note editor writes on every keystroke; the back chevron is
   * the way out and there is nothing to cancel.
   *
   * The FIRST change is what turns a note into a recipe — `recipe: true` is
   * written here and nowhere else. Merely opening this page and leaving writes
   * nothing, whatever the note is: this parse decides which lines are
   * ingredients, and a note nobody asked it about is not its to rearrange.
   * `saved` is that gate, what the page said when it opened and at every write
   * since. "Make it a recipe" writes the same thing with nothing changed.
   *
   * `seen` is the note as this page last knew it. The page holds its own copy
   * of the text while it is open, so a change another device made meanwhile is
   * merged, never written over (SyncEngine.edit).
   */
  const seen = useRef(note);
  const says = (ings: string[], sts: string[]) => JSON.stringify([title, ings, sts, after, includeNotes]);
  const saved = useRef(says(ingredients, steps));
  const write = (ings: string[], sts: string[]) => {
    saved.current = says(ings, sts);
    const { payload } = seen.current;
    const body = noteFromRecipe({ ingredients: ings, steps: sts, before: includeNotes ? before : '', after: includeNotes ? after : '' });
    const next: Rec<'note'> = { ...seen.current, payload: { ...payload, title: title || payload.title, body, recipe: true, noteType: 'recipe' } };
    mutate((e) => { seen.current = e.edit(next, seen.current) as Rec<'note'>; });
  };
  const save = (ings: string[], sts: string[]) => {
    if (says(ings, sts) !== saved.current) write(ings, sts);
  };
  useEffect(() => {
    save(ingredients, steps);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `save` reads these and the refs
  }, [title, ingredients, steps, after, includeNotes]);
  /** Leaving takes what is still in a field along: a line being mended, one typed and not yet added. */
  const finish = () => {
    const ing = typedIngredient(ingField), step = stepField.trim();
    save([...(ing ? [ing] : []), ...withEdit('ing', ingredients)], [...withEdit('step', steps), ...(step ? [step] : [])]);
    onClose();
  };

  /**
   * SHOP — this recipe's ingredients onto the shopping list, from here.
   *
   * The owner, 2026-09-18. The Recipes tab could already do it over a selection,
   * which means going back out, turning on edit mode and ticking the recipe
   * you were just looking at; the moment you want it is while you are reading
   * the thing.
   *
   * It shops what is ON THE PAGE — the `ingredients` state — rather than
   * re-reading the note. Those are the same thing by the time you can see
   * them (every change autosaves), and taking the state is what makes a line
   * added a second ago count.
   *
   * The pantry filter, where the rows land and what to say when nothing was
   * added belong to `addToShopping`, which the Recipes tab shares.
   */
  const [reviewing, setReviewing] = useState<ReviewSession | null>(null);
  const [cooking, setCooking] = useState(false);
  const nav = useNav();
  const shop = () => {
    if (ingredients.length === 0) { toast('That recipe lists no ingredients.'); return; }
    setReviewing(newReviewFrom(recs, [note.id], reviewSources));
  };
  // Cook reads what is ON THE PAGE, the way Shop does: the same parts, put
  // back into the marker body Cook's reader already understands.
  const cookNote = useMemo<Rec<'note'>>(() => ({
    ...note, payload: { ...note.payload, title: title || note.payload.title, body: recipeBody(ingredients, steps) },
  }), [note, title, ingredients, steps]);
  const reviewSources = useMemo(() => [{ title: title || null, ingredients }], [title, ingredients]);

  return (
    <Modal animationType="slide" onRequestClose={finish}>
      {pageReader.element}
      <Scroll style={[s.page, { paddingTop: insets.top }]} contentContainerStyle={s.inner} scrollEnabled={ingDrag.dragIdx === null && stepDrag.dragIdx === null}>
        <View style={s.headRow}>
          {/* The one circle-chevron every back in the app wears now
              (2026-08-18) — this was a "← Note" text link, formatted like
              nothing else that goes back. */}
          <CircleBtn testID="recipe-back" glyph="‹" size={32} label="Back to the note" onPress={finish} />
          <CircleBtn testID="recipe-link" glyph="🔗" label="Import from a link" size={32} onPress={() => setUrlOpen((v) => !v)} />
          <CircleBtn testID="recipe-photos" glyph="📷" label="Read a photo" size={32} onPress={() => void importPhotos()} />
          <CircleBtn testID="recipe-paste" glyph="📋" label="Paste recipe text" size={32} onPress={() => setPasteOpen((v) => !v)} />
          {/* A WORD, not a glyph, where the three beside it are glyphs: this
              is the only control on the page that writes somewhere other than
              the recipe in front of you, and a cart would have read as a
              place to go rather than a thing to do. A Pill, because that is
              what this app's labelled buttons are. */}
          <Pill testID="recipe-shop" label="Shop" compact onPress={shop} />
          <Pill testID="recipe-cook" label="Cook" compact primary onPress={() => setCooking(true)} />
        </View>
        <Text step="title" style={s.h1}>Recipe</Text>
        {urlOpen && (
          <View style={s.urlRow}>
            <Field
              testID="recipe-url"
              value={urlField}
              onChangeText={setUrlField}
              placeholder="Paste a recipe link"
              autoFocus
              style={s.urlField}
              onSubmitEditing={() => void importUrl()}
            />
            <Pressable testID="recipe-url-go" onPress={() => void importUrl()} style={s.urlGo}>
              <Text step="body" style={s.urlGoText}>Get</Text>
            </Pressable>
          </View>
        )}
        {busy !== '' && <Text testID="recipe-busy" style={s.busy}>{busy}</Text>}
        {pasteOpen && (
          <View style={s.pasteBox}>
            <Field
              testID="recipe-paste-text"
              value={pasteField}
              onChangeText={setPasteField}
              placeholder={'Paste the recipe: title, Ingredients, Directions'}
              multiline
              textAlignVertical="top"
              style={s.pasteField}
            />
            <View style={s.pasteActions}>
              <Pill testID="recipe-paste-cancel" label="Cancel" compact onPress={() => { setPasteOpen(false); setPasteField(''); }} />
              <Pill testID="recipe-paste-go" label="Read" compact primary onPress={importPaste} />
            </View>
          </View>
        )}
        {!isRecipeNote(note.payload) && ingredients.length > 0 && (
          <View style={s.makeRow}>
            <Text style={s.makeText}>This note is not a recipe yet.</Text>
            <Pill testID="recipe-make" label="Make it a recipe" compact onPress={() => write(ingredients, steps)} />
          </View>
        )}
        <Field testID="recipe-title" value={title} onChangeText={setTitle} placeholder="Title" style={s.title} />

        <View style={s.secHead}>
          <Text style={s.secName}>Ingredients</Text>
          <CircleBtn testID="ing-add" glyph="+" label="Add" color={T.accent} size={24} onPress={addIngredient} />
        </View>
        <Field
          testID="ing-field"
          value={ingField}
          onChangeText={setIngField}
          placeholder="2 tbsp olive oil…"
          onSubmitEditing={addIngredient}
        />
        {ingredients.map((ing, i) => (
          <View key={`${ing}-${i}`}>
            {ingDrag.slot === i && <View style={s.dropLine} />}
            <View
              ref={ingDrag.registerRow(i)}
              {...(editing?.list === 'ing' && editing.at === i ? {} : swipe.handlersFor(`ing-${i}`))}
              style={[s.row, s.rowNoSelect, ingDrag.dragIdx === i && { opacity: 0.55, transform: [{ translateY: ingDrag.dragDy }] }]}
            >
            <View testID="ing-grip" {...ingDrag.handleFor(i)} style={s.handle} hitSlop={8}>
                    <WebHitSlop slop={6} />
              <Text style={s.dot}>•</Text>
            </View>
            {editing?.list === 'ing' && editing.at === i ? (
              <Field
                testID="ing-edit"
                value={editText}
                onChangeText={setEditText}
                autoFocus
                style={s.rowField}
                onBlur={commitEdit}
                onSubmitEditing={commitEdit}
              />
            ) : (
              <Pressable testID="ing-row" style={s.rowPress} onPress={() => { if (!swipe.justSwiped()) startEdit('ing', i, ing); }}>
                {(() => {
                  // A subheader is its own kind of row: bold, no badge —
                  // ending a typed line with ':' is what makes one.
                  if (isSubheader(ing)) return <RichText text={ing} style={[s.rowText, s.subhead]} />;
                  // The measure as a right-justified iconized badge — the
                  // treatment a parsed date gets on a reminder row, shared
                  // with the note's rendered body via UnitBadge so the two
                  // cannot drift apart. No quantity, no badge: 'a pinch of
                  // salt' has nothing to lift out.
                  const p = ingredientParts(ing);
                  return (
                    <View style={s.ingLine}>
                      <RichText text={p.name || ing} style={s.rowText} />
                      {p.qty && <UnitBadge qty={p.qty} unit={p.unit} />}
                    </View>
                  );
                })()}
              </Pressable>
            )}
            {swipe.swiped === `ing-${i}` && (
              <View style={s.swipePark}>
                <ConfirmDelete testID="ing-del" size={22} forceArmed onDelete={() => { swipe.clear(); setIngredients(ingredients.filter((_x, j) => j !== i)); }} />
              </View>
            )}
            </View>
          </View>
        ))}
        {ingDrag.slot === ingredients.length && <View style={s.dropLine} />}

        <View style={s.secHead}>
          <Text style={s.secName}>Instructions</Text>
          <CircleBtn testID="step-add" glyph="+" label="Add" color={T.accent} size={24} onPress={addStep} />
        </View>
        <Field
          testID="step-field"
          value={stepField}
          onChangeText={setStepField}
          placeholder="Whisk everything together…"
          onSubmitEditing={addStep}
        />
        {steps.map((st, i) => (
          <View key={`${st}-${i}`}>
            {stepDrag.slot === i && <View style={s.dropLine} />}
            <View
              ref={stepDrag.registerRow(i)}
              {...(editing?.list === 'step' && editing.at === i ? {} : swipe.handlersFor(`step-${i}`))}
              style={[s.row, s.rowNoSelect, stepDrag.dragIdx === i && { opacity: 0.55, transform: [{ translateY: stepDrag.dragDy }] }]}
            >
            <View testID="step-grip" {...stepDrag.handleFor(i)} style={s.handle} hitSlop={8}>
                    <WebHitSlop slop={6} />
              <Text style={s.stepNum}>{stepNums[i] === null ? '•' : `${stepNums[i]}.`}</Text>
            </View>
            {editing?.list === 'step' && editing.at === i ? (
              <Field
                testID="step-edit"
                value={editText}
                onChangeText={setEditText}
                autoFocus
                style={s.rowField}
                onBlur={commitEdit}
                onSubmitEditing={commitEdit}
              />
            ) : (
              <Pressable testID="step-row" style={s.rowPress} onPress={() => { if (!swipe.justSwiped()) startEdit('step', i, st); }}>
                <RichText text={st} style={[s.rowText, isSubheader(st) && s.subhead]} />
              </Pressable>
            )}
            {swipe.swiped === `step-${i}` && (
              <View style={s.swipePark}>
                <ConfirmDelete testID="step-del" size={22} forceArmed onDelete={() => { swipe.clear(); setSteps(steps.filter((_x, j) => j !== i)); }} />
              </View>
            )}
            </View>
          </View>
        ))}
        {stepDrag.slot === steps.length && <View style={s.dropLine} />}

        {extra.length > 0 && (
          <>
            <Pressable testID="recipe-incnotes" style={s.incRow} onPress={() => setIncludeNotes(!includeNotes)} hitSlop={6}>
              <View style={[s.incBox, includeNotes && s.incBoxOn]}>{includeNotes && <CheckMark size={13} color={T.accentInk} />}</View>
              <Text style={s.incLabel}>Include notes</Text>
            </Pressable>
            {/* Shown either way. Unticking used to HIDE these lines, which is
                the one moment you most need to see them: Save drops them, and
                on most of the owner's recipes the leftovers are the entire method —
                the cards write it as prose with no heading, so it lands here
                rather than in the steps. Hiding what you are about to lose
                makes the cost unjudgeable. */}
            {!includeNotes && (
              <Text testID="recipe-dropping" style={s.dropWarn}>
                {extra.length === 1 ? 'This line will not be saved:' : `These ${extra.length} lines will not be saved:`}
              </Text>
            )}
            {extra.map((x, i) => (
              <Text step="body" key={i} style={[s.extraLine, !includeNotes && s.extraDropped]}>{x}</Text>
            ))}
          </>
        )}

        {/* The suite puts a hint under a draggable list (its section manager
            says "Drag a row to reorder…"), and this page needs one more than
            most: the handles ARE the bullet and the step number, which is
            tidy and completely invisible. Three gestures on one line is
            plenty to guess at without being told. */}
        {(ingredients.length > 1 || steps.length > 1) && (
          <Text testID="recipe-hint" style={s.hint}>
            Drag a bullet or a step number to reorder · tap a line to fix it · swipe it left to delete ·
            end a line with &quot;:&quot; for a heading like &quot;For the sauce:&quot;
          </Text>
        )}

        {/* No Save, no Cancel: the recipe saves as it changes (see the autosave
            effect), and the back chevron at the top is the way out. */}
      </Scroll>
      {reviewing && (
        <PhoneSheet onClose={() => setReviewing(null)}>
          <ShoppingReview
            review={reviewing}
            onChange={setReviewing}
            onCancel={() => setReviewing(null)}
            onAdded={() => { setReviewing(null); finish(); nav.openTab?.('shopping'); }}
          />
        </PhoneSheet>
      )}
      {cooking && (
        <PhoneSheet full onClose={() => setCooking(false)}>
          <CookView notes={[cookNote]} onClose={() => setCooking(false)} wrapFinish={phoneFinish} />
        </PhoneSheet>
      )}
    </Modal>
  );
}

const s = themed(() => StyleSheet.create({
  page: { flex: 1, backgroundColor: T.bg },
  inner: { padding: 20, paddingBottom: 60, gap: 10, maxWidth: 640, width: '100%', alignSelf: 'center' },
  urlRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  urlField: { flex: 1 },
  urlGo: { backgroundColor: T.surface2, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 999 },
  urlGoText: { color: T.text, fontWeight: '600' },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  h1: { color: T.text, fontSize: 26, fontWeight: '500' },
  busy: { color: T.dim, fontSize: 14 },
  pasteBox: { gap: 8 },
  pasteField: { minHeight: 140, maxHeight: 320 },
  pasteActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  makeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  makeText: { color: T.dim, fontSize: 14, flexGrow: 1 },
  title: { fontSize: 18, fontWeight: '500' },
  secHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 },
  secName: { color: T.gold, fontSize: 16, lineHeight: 20, fontWeight: '600', flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: T.lineSoft },
  /* a swipe row permits only VERTICAL panning, so a horizontal swipe never scrolls the list under it on web — the owner, 2026-09-06 */
  rowNoSelect: { userSelect: 'none', touchAction: 'pan-y' } as import('react-native').ViewStyle,
  // The parked swipe-delete floats over the row's right edge, out of the
  // flex flow — as a flex child it squeezed the line sideways the moment the
  // × parked ("things shift with slide to delete" — the owner, 2026-08-20).
  swipePark: {
    position: 'absolute', right: 0, top: 0, bottom: 0,
    flexDirection: 'row', alignItems: 'center',
    paddingLeft: 10, backgroundColor: T.bg,
  },
  dot: { color: T.dim, fontSize: 15 },
  stepNum: { color: T.gold, fontSize: 14, fontWeight: '600', width: 22, textAlign: 'right' },
  rowText: { color: T.text, fontSize: 15, flexShrink: 1 },
  subhead: { fontWeight: '600', marginTop: 2 },
  // No gap: the badge carries its own 8pt marginLeft so the spacing is the
  // same here as in the note's rendered body, which has no gap to give it.
  ingLine: { flexDirection: 'row', alignItems: 'center' },
  // The tap target is the whole line, not just the glyphs in it — a phone
  // gives you a thumb, not a cursor.
  rowPress: { flex: 1, paddingVertical: 2 },
  // The marker doubles as the drag handle, so it carries the tap target.
  handle: { minWidth: 22, alignItems: 'center', justifyContent: 'center' },
  dropLine: { height: 2, backgroundColor: T.accent, borderRadius: 1, marginVertical: 1 },
  rowField: { flex: 1, paddingVertical: 4 },
  incRow: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 14 },
  incBox: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: T.muted, alignItems: 'center', justifyContent: 'center' },
  incBoxOn: { borderColor: T.accent, backgroundColor: T.accent },
  incLabel: { color: T.text, fontSize: 15 },
  dropWarn: { color: T.gold, fontSize: 12, marginTop: 4 },
  extraDropped: { textDecorationLine: 'line-through', opacity: 0.55 },
  extraLine: { color: T.muted, fontSize: 14, lineHeight: 20 },
  hint: { color: T.muted, fontSize: 12, lineHeight: 17, marginTop: 14 },
}));
