/**
 * A photographed (often HANDWRITTEN) recipe card, from OCR lines into the
 * recipe the review screen edits: title, servings, ingredients with their
 * quantities and units, steps and notes — and which words the OCR was unsure
 * of, so the review screen can mark them.
 *
 * MealMind only. The saved recipe is an ordinary one: the pantry and the
 * shopping list read its ingredients the way they read every recipe's.
 *
 * The section heuristics are recipe.ts's recipeFromPages, tuned over months
 * of real cards; this file adds what a handwritten card needs on top:
 *  - fractions as handwriting reads: '½' and '¼' come back as '%' or '/4'
 *    (the OCR benchmark's one systematic miss), '1½' fused to its whole number;
 *  - servings ('Serves 4', 'Makes 2 loaves', '(serves 4-6)' in the title);
 *  - steps written as prose under no heading, and a step wrapped over lines;
 *  - quantities kept as written, ranges included ('2-3', '2 to 3').
 */

import { ingredientParts, parseIngredient, recipeBody, recipeFromPages, isSubheader } from './recipe';

/** One line of OCR text, with the engine's confidences when it has them (0..1). */
export type OcrTextLine = { text: string; confidence?: number; words?: { text: string; confidence: number }[] };

export type ImportedIngredient = {
  /** The line as the recipe will hold it ('1 ½ cups flour'). */
  text: string;
  /** The quantity as written after normalising ('1 ½', '2-3'); null when none. */
  qty: string | null;
  unit: string | null;
  /** The thing itself, as the recipe writes it ('red onion, finely chopped'). */
  name: string;
  /** Words in this line the OCR was unsure of. */
  unsure: string[];
  /** A subheader row ('For the sauce:'), not an ingredient. */
  subheader?: boolean;
};

export type ImportedText = { text: string; unsure: string[] };

export type ImportedRecipe = {
  title: ImportedText;
  servings: ImportedText | null;
  ingredients: ImportedIngredient[];
  steps: ImportedText[];
  notes: ImportedText[];
};

export const LOW_CONFIDENCE = 0.8;

const UNICODE_FRACTIONS = '½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞';
const UNIT_WORD = String.raw`(?:cups?|c\.?|tsps?|teaspoons?|tbsps?|tbs|tablespoons?|t\.?|oz|ounces?|lbs?|pounds?|g|grams?|kg|ml|l|liters?|litres?|pints?|quarts?|sticks?|cans?|cloves?|pinch|dash)\b`;

/**
 * Below this a word's digits may be a fraction the recogniser misread ('14'
 * for '¼'). A confidently read '14' is 0.99; the benchmark's misread fraction
 * strokes land between 0.5 and 0.85, so the bar sits above LOW_CONFIDENCE.
 */
export const FRACTION_GUESS_BELOW = 0.9;

/** What fixFractions did to a line: the text, and the tokens it changed the value of. */
export type FractionFix = { text: string; changed: string[] };

/**
 * Handwritten fractions as the recogniser reads them, put back.
 *
 * Rewrites of text no recipe writes ('%4', '/4', '11/', '1% cup', '% tsp' at
 * the amount) always apply; each changed token is reported, so the review
 * marks it. Rewrites of text that can be right as read ('14 tsp' for '¼ tsp')
 * apply only when `unsure(word)` says the recogniser doubted that word.
 *  - '%' alone where an amount goes is '½': '% tsp', '1 % cups'. Elsewhere it
 *    stays: '2 % milk', 'reduce by 50 % then serve', '2% milk'.
 *  - '/4', '/2', '/3' standing alone are '¼', '½', '⅓' ('/4 tsp salt').
 *  - '1½' becomes '1 ½', the shape every reader downstream expects.
 *  - 'l½', 'I ½': a 1 read as a letter before a fraction.
 */
export function fixFractions(line: string, unsure: (word: string) => boolean = () => false): FractionFix {
  const changed: string[] = [];
  const mark = (tok: string) => { if (!changed.includes(tok)) changed.push(tok); return tok; };
  let t = line;
  // '¼' drawn as 1-over-4 reads as '%4' or '½4': '1%4 cups' is '1 ¼ cups'.
  t = t.replace(/(^|\s)(\d?)[%½]4(?=\s|$)/g, (_m, pre: string, whole: string) => `${pre}${whole ? `${whole} ` : ''}${mark('¼')}`);
  // A doubled glyph for one fraction: '3 %½ tsp'.
  t = t.replace(/[%½]½|½%/g, () => mark('½'));
  // '11/ cups': a whole number, then a half whose 2 was lost.
  t = t.replace(/(^|\s)(\d)1\/(?=\s)/g, (_m, pre: string, d: string) => `${pre}${d} ${mark('½')}`);
  // '14 tsp salt': a ¼ whose stroke vanished leaves a 1 and a 4. Only when
  // the reader doubted the number: a clearly written 14 cups of stock is 14.
  // Fourteen teaspoons of anything is not a recipe; twelve cups can be, so 12
  // counts as ½ only for spoons.
  const lead = /^\S+/.exec(t)?.[0] ?? '';
  if (unsure(lead)) {
    t = t.replace(/^1([348])(?=\s+(?:tsps?|tbsps?|teaspoons?|tablespoons?|cups?)\b)/i, (_m, d: string) => mark(d === '3' ? '⅓' : d === '4' ? '¼' : '⅛'));
    t = t.replace(/^12(?=\s+(?:tsps?|tbsps?|teaspoons?|tablespoons?)\b)/i, () => mark('½'));
  }
  // '2.Whisk': a step number whose space was lost.
  t = t.replace(/^(\d{1,2})[.)](?=[A-Za-z])/, '$1. ');
  // '1egg', '2eggs': the space after an amount lost (not '2nd', not '350F').
  t = t.replace(/^(\d+)(?!st\b|nd\b|rd\b|th\b)(?=[a-zA-Z]{3,})/, '$1 ');
  // '%' at the amount: first on the line, or after a whole number with a unit next.
  t = t.replace(/^([-•*]\s*)?%(?=\s)/, (_m, bullet: string | undefined) => `${bullet ?? ''}${mark('½')}`);
  t = t.replace(new RegExp(String.raw`^([-•*]\s*)?(\d+)\s+%(?=\s+${UNIT_WORD})`, 'i'), (_m, bullet: string | undefined, d: string) => `${bullet ?? ''}${d} ${mark('½')}`);
  t = t.replace(new RegExp(String.raw`^([-•*]\s*)?(\d)%(?=\s*${UNIT_WORD})`, 'i'), (_m, bullet: string | undefined, d: string) => `${bullet ?? ''}${d} ${mark('½')}`);
  t = t.replace(/(^|\s)\/([234])(?=\s|$)/g, (_m, pre: string, d: string) => `${pre}${mark(d === '2' ? '½' : d === '3' ? '⅓' : '¼')}`);
  t = t.replace(new RegExp(`(\\d)([${UNICODE_FRACTIONS}])`, 'g'), '$1 $2');
  t = t.replace(new RegExp(`(^|\\s)[lI]\\s?(?=[${UNICODE_FRACTIONS}])`, 'g'), '$11 ');
  return { text: t, changed };
}

/** fixFractions' text alone. */
export function fixHandwrittenFractions(line: string, unsure?: (word: string) => boolean): string {
  return fixFractions(line, unsure).text;
}

const SERVINGS = /^(?:serves|servings?|serving size|makes|yields?|portions?)\b\s*[:\-–]?\s*(.+)$/i;
const SERVINGS_IN = /\s*[([]\s*(?:serves|makes|for)\s+(\d+(?:\s*(?:-|–|to)\s*\d+)?(?:\s+\p{L}+)?)\s*[)\]]\s*/iu;
const FOR_PEOPLE = /^for\s+(\d+(?:\s*(?:-|–|to)\s*\d+)?)\s*(?:people|persons?|servings?)?$/i;

/** 'Serves 4', 'Servings: 4-6', 'Makes 12 cookies', 'For 4 people' → '4', '4-6', '12 cookies', '4'. */
export function parseServings(line: string): string | null {
  const t = line.trim().replace(/[.]$/, '');
  const m = SERVINGS.exec(t) ?? FOR_PEOPLE.exec(t);
  if (!m) return null;
  const v = m[1]!.trim().replace(/\s*(?:–|to)\s*/i, '-').replace(/\s*-\s*/, '-');
  return /\d/.test(v) && v.length <= 30 ? v : null;
}

const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}½⅓⅔¼¾⅛]/gu, '');
const tokens = (text: string) => text.split(/\s+/).map(norm).filter(Boolean);
const bare = (w: string) => w.replace(/^[^\p{L}\p{N}½⅓⅔¼¾⅛]+|[^\p{L}\p{N}½⅓⅔¼¾⅛]+$/gu, '') || w;

/** Each OCR line's words, and which of them the engine was unsure of. */
type SourceLine = { words: string[]; low: Set<string> };

/** One OCR line read: its text with fractions fixed, and its words for unsureIn. */
type PreparedLine = { text: string; source: SourceLine };

function prepareLine(line: OcrTextLine, threshold: number): PreparedLine {
  const words = line.words ?? line.text.split(/\s+/).filter(Boolean).map((text) => ({ text, confidence: line.confidence ?? 1 }));
  const doubted = (tok: string) => words.some((w) => w.text === tok && w.confidence < Math.max(threshold, FRACTION_GUESS_BELOW));
  const fixed = fixFractions(line.text.replace(/\s+/g, ' ').trim(), doubted);
  // A word is matched as the parser will print it: '1%4' as '1' and '¼',
  // a lone 'I' or 'l' where an amount goes as '1'.
  const low = new Set(words.filter((w) => w.confidence < threshold)
    .flatMap((w) => tokens(fixHandwrittenFractions(w.text.replace(/^[lI]$/, '1')))));
  // Whatever the fixer changed is a guess: the review must offer it to check.
  for (const tok of fixed.changed) for (const n of tokens(tok)) low.add(n);
  return { text: fixed.text, source: { words: tokens(fixed.text), low } };
}

/**
 * The unsure words of one field. A field comes from the OCR lines it holds
 * (a wrapped step holds two), found as the lines whose words are mostly in
 * the field; only THOSE lines' unsure words count, so an unsure '1' on one
 * line never marks every '1' on the card.
 */
function unsureIn(text: string, sources: SourceLine[]): string[] {
  const field = tokens(text);
  if (field.length === 0) return [];
  const have = new Set(field);
  const low = new Set<string>();
  for (const src of sources) {
    if (src.low.size === 0 || src.words.length === 0) continue;
    const shared = src.words.filter((w) => have.has(w)).length;
    if (shared / src.words.length >= 0.6) for (const w of src.low) low.add(w);
  }
  const seen: string[] = [];
  for (const w of text.split(/\s+/)) {
    const b = bare(w);
    if (low.has(norm(w)) && !seen.includes(b)) seen.push(b);
  }
  return seen;
}

/** An imperative a step opens with, for cards that write the method as plain lines. */
const STEP_VERB = /^(?:add|bake|beat|blend|boil|bring|brown|chill|chop|combine|cook|cool|cover|cream|cut|dice|drain|dust|fold|fry|garnish|grate|grease|grill|heat|knead|layer|let|line|marinate|mash|melt|mix|place|pour|preheat|put|reduce|remove|rest|roast|roll|saute|sauté|season|serve|set|simmer|slice|spread|sprinkle|stir|strain|take|toss|transfer|turn|wash|whisk)\b/i;

const endsSentence = (s: string) => /[.!?:]$/.test(s.trim());

/** Joins a step's wrapped continuation lines ('Bake at 350 for' / 'one hour.'). */
function joinWrapped(lines: string[]): string[] {
  const out: string[] = [];
  for (const l of lines) {
    const prev = out[out.length - 1];
    if (prev !== undefined && !endsSentence(prev) && !isSubheader(prev) && /^[a-z(]/.test(l)) out[out.length - 1] = `${prev} ${l}`;
    else out.push(l);
  }
  return out;
}

/**
 * OCR pages (each a list of lines, top to bottom) into the recipe the review
 * screen shows. Lines may carry confidences; words under `threshold` are
 * reported per field as `unsure`.
 */
const METHOD_HEADING = /^(?:directions?|instructions?|method|steps?|preparation)\s*:?\s*$/i;
const NOTE_LINE = /^(?:notes?|tips?|from|source|variations?|grandma'?s note)\b/i;
const LEADS_WITH_QTY = new RegExp(`^\\s*(?:\\d|[${UNICODE_FRACTIONS}]|a\\s|an\\s|one\\s|two\\s|three\\s)`, 'i');

/**
 * One page's lines made legible to recipeFromPages: a handwritten card has
 * no Directions heading as often as not, so one goes in where the method
 * starts (the first line opening with a cooking verb, not a quantity);
 * inside the method a wrapped line joins the one it continues; and from a
 * 'Note:'/'Tip' line on, the method is over and the rest is notes.
 */
function shapePage(lines: string[], first: boolean): { lines: string[]; notes: string[] } {
  let method = lines.findIndex((l) => METHOD_HEADING.test(l));
  const headed = method >= 0;
  if (!headed) method = lines.findIndex((l, i) => (i > 0 || !first) && STEP_VERB.test(l) && !LEADS_WITH_QTY.test(l));
  if (method < 0) return { lines, notes: [] };
  const before = lines.slice(0, headed ? method + 1 : method);
  const steps: string[] = [];
  const notes: string[] = [];
  for (const l of lines.slice(headed ? method + 1 : method)) {
    if (notes.length || NOTE_LINE.test(l)) { notes.push(l); continue; }
    const prev = steps[steps.length - 1];
    const numbered = /^\s*\d+\s*[.)]\s/.test(l);
    if (prev !== undefined && !numbered && !endsSentence(prev) && /^[a-z0-9(]/.test(l)) steps[steps.length - 1] = `${prev} ${l}`;
    else steps.push(l);
  }
  return { lines: [...before, ...(headed ? [] : ['Directions']), ...steps], notes };
}

/**
 * OCR pages (each a list of lines, top to bottom) into the recipe the review
 * screen shows. Lines may carry confidences; words under `threshold` are
 * reported per field as `unsure`.
 */
export function parseRecipeImport(pages: OcrTextLine[][], options: { threshold?: number } = {}): ImportedRecipe {
  const threshold = options.threshold ?? LOW_CONFIDENCE;
  const prepared = pages.map((page) => page.map((line) => prepareLine(line, threshold)));
  const sources = prepared.flat().map((p) => p.source);
  let servings: string | null = null;
  const texts: string[] = [];
  const pageNotes: string[] = [];
  for (const page of prepared) {
    const kept: string[] = [];
    for (const line of page) {
      let t = line.text;
      if (!t) continue;
      const s = parseServings(t);
      if (s !== null) { servings ??= s; continue; }
      const inside = SERVINGS_IN.exec(t);
      if (inside) { servings ??= inside[1]!.replace(/\s*(?:–|to)\s*/i, '-').replace(/\s*-\s*/, '-'); t = t.replace(SERVINGS_IN, ' ').trim(); }
      kept.push(t);
    }
    const shaped = shapePage(kept, texts.length === 0);
    texts.push(shaped.lines.join('\n'));
    pageNotes.push(...shaped.notes);
  }
  const parts = recipeFromPages(texts);
  let steps = parts.steps.slice();
  const extra = [...parts.extra, ...pageNotes];
  steps = joinWrapped(steps.map((s) => s.replace(/^\s*\d+\s*[.)]\s*/, '')));
  const ingredients: ImportedIngredient[] = parts.ingredients.map((raw) => {
    if (isSubheader(raw)) return { text: raw, qty: null, unit: null, name: raw, unsure: unsureIn(raw, sources), subheader: true };
    const text = parseIngredient(raw);
    const p = ingredientParts(text);
    return { text, qty: p.qty, unit: p.unit, name: p.name, unsure: unsureIn(text, sources) };
  });
  const title = (parts.title ?? '').trim();
  return {
    title: { text: title, unsure: unsureIn(title, sources) },
    servings: servings ? { text: servings, unsure: unsureIn(servings, sources) } : null,
    ingredients,
    steps: steps.map((text) => ({ text, unsure: unsureIn(text, sources) })),
    notes: extra.map((text) => ({ text, unsure: unsureIn(text, sources) })),
  };
}

/** An ingredient row's text rebuilt from edited parts ('1 ½' + 'cups' + 'flour'). */
export function ingredientText(qty: string, unit: string, name: string): string {
  return [qty.trim(), unit.trim(), name.trim()].filter(Boolean).join(' ');
}

/**
 * The reviewed recipe as the note MealMind saves: the body recipeBody writes
 * (bold headings, bullets, numbered steps) and the notes after it, servings
 * first ('Serves 4'), so the card reads like any other recipe.
 */
export function importedRecipeNote(r: { title: string; servings: string; ingredients: string[]; steps: string[]; notes: string[] }): { title: string; body: string } {
  const ingredients = r.ingredients.map((i) => i.trim()).filter(Boolean);
  const steps = r.steps.map((s) => s.trim()).filter(Boolean);
  const notes = [r.servings.trim() ? `Serves ${r.servings.trim()}` : '', ...r.notes.map((n) => n.trim())].filter(Boolean);
  const body = [recipeBody(ingredients, steps), notes.join('\n')].filter(Boolean).join('\n\n');
  return { title: r.title.trim(), body };
}
