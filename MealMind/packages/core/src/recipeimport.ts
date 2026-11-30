/**
 * A photographed (often HANDWRITTEN) recipe card, from OCR lines into the
 * recipe the review screen edits: title, servings, ingredients with their
 * quantities and units, steps and notes — and which words the OCR was unsure
 * of, so the review screen can mark them.
 *
 * MealMind only, like shopping.ts: it reads the ingredient's name the way the
 * pantry does (pantryRowKey — units and preparation words off, kind words kept:
 * 'red pepper' stays itself, 'fresh ground pepper' is pepper).
 *
 * The section heuristics are recipe.ts's recipeFromPages, tuned over months
 * of real cards; this file adds what a handwritten card needs on top:
 *  - fractions as handwriting reads: '½' and '¼' come back as '%' or '/4'
 *    (the OCR benchmark's one systematic miss), '1½' fused to its whole number;
 *  - servings ('Serves 4', 'Makes 2 loaves', '(serves 4-6)' in the title);
 *  - steps written as prose under no heading, and a step wrapped over lines;
 *  - quantities as numbers, ranges included ('2-3', '2 to 3').
 */

import { ingredientParts, parseIngredient, qtyValue, recipeBody, recipeFromPages, isSubheader } from './recipe';
import { pantryRowKey } from './shopping';

/** One line of OCR text, with the engine's confidences when it has them (0..1). */
export type OcrTextLine = { text: string; confidence?: number; words?: { text: string; confidence: number }[] };

export type ImportedIngredient = {
  /** The line as the recipe will hold it ('1 ½ cups flour'). */
  text: string;
  /** The quantity as written after normalising ('1 ½', '2-3'); null when none. */
  qty: string | null;
  /** The quantity's value (the low end of a range). */
  amount: number | null;
  /** The high end of a range, else null. */
  amountMax: number | null;
  unit: string | null;
  /** The thing itself, as the recipe writes it ('red onion, finely chopped'). */
  name: string;
  /** What the pantry matches on ('red onion'). */
  key: string;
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
 * Handwritten fractions as the recogniser reads them, put back.
 *  - '%' standing alone where an amount goes is '½': '1 % cups', '% tsp'.
 *    '2% milk' keeps its percent (no space before it); '1% cup' is a
 *    fraction (a unit follows), '1% milk' is not.
 *  - '/4', '/2', '/3' standing alone are '¼', '½', '⅓': the numerator's stroke
 *    lost ('/4 tsp salt'). '1/4' is untouched.
 *  - '1½' becomes '1 ½', the shape every reader downstream expects.
 *  - 'l½', 'I ½': a 1 read as a letter before a fraction.
 */
export function fixHandwrittenFractions(line: string): string {
  let t = line;
  // '¼' drawn as 1-over-4 reads as '%4' or '½4': '1%4 cups' is '1 ¼ cups'.
  t = t.replace(/(^|\s)(\d?)[%½]4(?=\s|$)/g, (_m, pre: string, whole: string) => `${pre}${whole ? `${whole} ` : ''}¼`);
  // A doubled glyph for one fraction: '3 %½ tsp'.
  t = t.replace(/[%½]½|½%/g, '½');
  // '11/ cups': a whole number, then a half whose 2 was lost.
  t = t.replace(/(^|\s)(\d)1\/(?=\s)/g, '$1$2 ½');
  // '14 tsp salt': a ¼ whose stroke vanished leaves a 1 and a 4. Fourteen
  // teaspoons of anything is not a recipe; twelve cups can be, so 12 counts
  // as ½ only for spoons.
  t = t.replace(/^1([348])(?=\s+(?:tsps?|tbsps?|teaspoons?|tablespoons?|cups?)\b)/i, (_m, d: string) => (d === '3' ? '⅓' : d === '4' ? '¼' : '⅛'));
  t = t.replace(/^12(?=\s+(?:tsps?|tbsps?|teaspoons?|tablespoons?)\b)/i, '½');
  // '2.Whisk': a step number whose space was lost.
  t = t.replace(/^(\d{1,2})[.)](?=[A-Za-z])/, '$1. ');
  // '1egg', '2eggs': the space after an amount lost (not '2nd', not '350F').
  t = t.replace(/^(\d+)(?!st\b|nd\b|rd\b|th\b)(?=[a-zA-Z]{3,})/, '$1 ');
  t = t.replace(new RegExp(String.raw`(^|\s)%(?=\s)`, 'g'), '$1½');
  t = t.replace(new RegExp(String.raw`(\d)%(?=\s*${UNIT_WORD})`, 'gi'), '$1 ½');
  t = t.replace(/(^|\s)\/([234])(?=\s|$)/g, (_m, pre: string, d: string) => `${pre}${d === '2' ? '½' : d === '3' ? '⅓' : '¼'}`);
  t = t.replace(new RegExp(`(\\d)([${UNICODE_FRACTIONS}])`, 'g'), '$1 $2');
  t = t.replace(new RegExp(`(^|\\s)[lI]\\s?(?=[${UNICODE_FRACTIONS}])`, 'g'), '$11 ');
  return t;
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

/** A quantity's value and, for a range, its top: '1 ½' → 1.5; '2-3' → 2..3; 'a' → null. */
export function quantityRange(qty: string | null): { amount: number | null; amountMax: number | null } {
  if (!qty) return { amount: null, amountMax: null };
  const range = /^(.+?)\s*(?:-|–|to)\s*(.+)$/.exec(qty.trim());
  if (range) {
    const lo = qtyValue(range[1]!), hi = qtyValue(range[2]!);
    if (lo !== null && hi !== null) return { amount: lo, amountMax: hi };
  }
  return { amount: qtyValue(qty), amountMax: null };
}

const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}½⅓⅔¼¾⅛]/gu, '');
const tokens = (text: string) => text.split(/\s+/).map(norm).filter(Boolean);
const bare = (w: string) => w.replace(/^[^\p{L}\p{N}½⅓⅔¼¾⅛]+|[^\p{L}\p{N}½⅓⅔¼¾⅛]+$/gu, '') || w;

/** Each OCR line's words, and which of them the engine was unsure of. */
type SourceLine = { words: string[]; low: Set<string> };

function sourceLines(pages: OcrTextLine[][], threshold: number): SourceLine[] {
  const out: SourceLine[] = [];
  for (const page of pages) for (const line of page) {
    const words = line.words ?? line.text.split(/\s+/).map((text) => ({ text, confidence: line.confidence ?? 1 }));
    // A word is matched as the parser will print it: '1%4' as '1' and '¼',
    // a lone 'I' or 'l' where an amount goes as '1'.
    const low = new Set(words.filter((w) => w.confidence < threshold)
      .flatMap((w) => tokens(fixHandwrittenFractions(w.text.replace(/^[lI]$/, '1')))));
    out.push({ words: tokens(fixHandwrittenFractions(line.text)), low });
  }
  return out;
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
  const sources = sourceLines(pages, options.threshold ?? LOW_CONFIDENCE);
  let servings: string | null = null;
  const texts: string[] = [];
  const pageNotes: string[] = [];
  for (const page of pages) {
    const kept: string[] = [];
    for (const line of page) {
      let t = fixHandwrittenFractions(line.text.replace(/\s+/g, ' ').trim());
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
    if (isSubheader(raw)) return { text: raw, qty: null, amount: null, amountMax: null, unit: null, name: raw, key: '', unsure: unsureIn(raw, sources), subheader: true };
    const text = parseIngredient(raw);
    const p = ingredientParts(text);
    return { text, qty: p.qty, ...quantityRange(p.qty), unit: p.unit, name: p.name, key: pantryRowKey(text), unsure: unsureIn(text, sources) };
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
