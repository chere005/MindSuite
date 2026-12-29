/**
 * Recipe text out of OCR pages, into the note's marker conventions. OCR
 * output is messy — the heuristics stay humble: find an obvious title (a
 * short early line that isn't a sentence), bullet the ingredient block
 * (quantity-shaped lines, or lines under an INGREDIENTS-ish heading), keep
 * numbered steps as their own lines, and join hyphen-broken words.
 */

import { looksLikeDefaultNoteTitle } from './parse';

/**
 * What a note should be called after a recipe is imported into it (the owner,
 * 2026-08-21: "when getting a recipe from a url or image, try to name the
 * note/recipe after the recipe").
 *
 * The old rule was "only if the note has no title", which almost never fired:
 * a note made with + is born holding `defaultNoteTitle()` — "Aug 18, 2026 at
 * 5:50pm" — so every imported recipe kept the timestamp it happened to be
 * created at, and the name the page or the photo gave was thrown away.
 *
 * A title somebody TYPED still wins. That is the whole line being drawn here:
 * the generated stamp is a placeholder waiting to be replaced, and anything
 * else is a decision already made.
 */
export function importedRecipeTitle(current: string, parsed: string | undefined | null): string {
  const got = (parsed ?? '').trim();
  if (!got) return current;
  const cur = (current ?? '').trim();
  return cur === '' || looksLikeDefaultNoteTitle(cur) ? got : current;
}

const HEADING = /^(ingredients?|directions?|instructions?|method|steps?|preparation|prep|for the .{1,40})\s*:?\s*$/i;
const QTY = /^\s*(\d+([./]\d+)?|½|¼|¾|⅓|⅔|⅛|⅜|⅝|⅞|⅙|⅚)\s*(cups?|cup|tsp|tbsp|teaspoons?|tablespoons?|oz|ounces?|lbs?|pounds?|g|grams?|kg|ml|l|gal|gallons?|qts?|quarts?|pts?|pints?|cloves?|cans?|sticks?|pinch|dash|slices?|bunch|large|small|medium|eggs?)?\b/i;
const STEP = /^\s*(\d+)[.)]\s+/;

export type RecipeResult = { title: string | null; body: string };
export type RecipeParts = { title: string | null; ingredients: string[]; steps: string[]; extra: string[] };

const UNIT_MAP: Record<string, string> = {
  gram: 'g', grams: 'g', g: 'g', kilogram: 'kg', kilograms: 'kg', kg: 'kg',
  milliliter: 'ml', milliliters: 'ml', ml: 'ml', liter: 'l', liters: 'l', l: 'l',
  teaspoon: 'tsp', teaspoons: 'tsp', tsp: 'tsp', tablespoon: 'tbsp', tablespoons: 'tbsp', tbsp: 'tbsp',
  ounce: 'oz', ounces: 'oz', oz: 'oz', pound: 'lb', pounds: 'lb', lb: 'lb', lbs: 'lb',
  cup: 'cup', cups: 'cups', clove: 'clove', cloves: 'cloves', can: 'can', cans: 'cans',
  // The big US volumes. Missing until 2026-08-22, which showed up the first
  // time a recipe using them was totalled: '½ gal whole milk' and '1 gal whole
  // milk' had no unit between them, so 'gal' stayed part of the NAME and the
  // two combined into "1 ½ gal whole milk". Every recipe that says gallon,
  // quart or pint was parsing a quantity with no measure attached to it.
  gallon: 'gal', gallons: 'gal', gal: 'gal',
  quart: 'qt', quarts: 'qt', qt: 'qt', qts: 'qt',
  pint: 'pt', pints: 'pt', pt: 'pt', pts: 'pt',
  pinch: 'pinch', dash: 'dash', stick: 'stick', sticks: 'sticks', slice: 'slice', slices: 'slices',
  // ── Everything below joined 2026-11-29, from three audits of ~670 real
  // ingredient lines (US, metric, budget-site). Each spelling was seen on a
  // card or a site and parsed with no unit, so the unit stayed in the NAME:
  // '1 tbs soy sauce' had the pantry key 'tbs soy sauce', '1 litre stock'
  // never summed with '500 ml stock', '2 sprigs thyme' and '1 sprig thyme'
  // were two shopping rows. This table is the ONE alias table: every reader
  // of a unit word (the parser, the badge, the scaler's knownUnit) asks it.
  // Plurals of a count word map to themselves, like cups and cloves above,
  // so the scaler can print back the spelling the author used.
  tbs: 'tbsp', tbl: 'tbsp', tbls: 'tbsp', tblsp: 'tbsp', tblsps: 'tbsp', tbsps: 'tbsp', tb: 'tbsp',
  tablespoonful: 'tbsp', tablespoonfuls: 'tbsp',
  tsps: 'tsp', tspn: 'tsp', tspns: 'tsp', teasp: 'tsp', teaspoonful: 'tsp', teaspoonfuls: 'tsp',
  cupful: 'cup', cupfuls: 'cups',
  pinches: 'pinches', dashes: 'dashes', smidgen: 'smidgen', smidgens: 'smidgens',
  drop: 'drop', drops: 'drops', handful: 'handful', handfuls: 'handfuls',
  dessertspoon: 'dsp', dessertspoons: 'dsp', dsp: 'dsp',
  millilitre: 'ml', millilitres: 'ml', mls: 'ml', litre: 'l', litres: 'l',
  mg: 'mg', milligram: 'mg', milligrams: 'mg',
  cl: 'cl', centiliter: 'cl', centiliters: 'cl', centilitre: 'cl', centilitres: 'cl',
  dl: 'dl', deciliter: 'dl', deciliters: 'dl', decilitre: 'dl', decilitres: 'dl',
  gr: 'g', grs: 'g', gramme: 'g', grammes: 'g',
  kilo: 'kg', kilos: 'kg', kgs: 'kg', kilogramme: 'kg', kilogrammes: 'kg',
  floz: 'fl oz',
  // Count words: how many of a thing, not how much. Dimensionless, so each
  // sums only with itself (units.ts), but a unit all the same — the name is
  // the thing after it.
  sprig: 'sprig', sprigs: 'sprigs', bunch: 'bunch', bunches: 'bunches',
  head: 'head', heads: 'heads', stalk: 'stalk', stalks: 'stalks',
  rib: 'rib', ribs: 'ribs', ear: 'ear', ears: 'ears', bulb: 'bulb', bulbs: 'bulbs',
  piece: 'piece', pieces: 'pieces', fillet: 'fillet', fillets: 'fillets',
  strip: 'strip', strips: 'strips', rasher: 'rasher', rashers: 'rashers',
  wedge: 'wedge', wedges: 'wedges', sheet: 'sheet', sheets: 'sheets',
  knob: 'knob', knobs: 'knobs', scoop: 'scoop', scoops: 'scoops',
  loaf: 'loaf', loaves: 'loaves', dozen: 'dozen', doz: 'dozen',
  // Containers: where a thing is SOLD. A bracketed size after one is the size
  // of EACH (PER_ITEM below), never the same amount said twice.
  tin: 'tin', tins: 'tins', jar: 'jar', jars: 'jars', bottle: 'bottle', bottles: 'bottles',
  package: 'package', packages: 'packages', pkg: 'pkg', pkgs: 'pkgs',
  packet: 'packet', packets: 'packets', pack: 'pack', packs: 'packs',
  bag: 'bag', bags: 'bags', box: 'box', boxes: 'boxes', block: 'block', blocks: 'blocks',
  bar: 'bar', bars: 'bars', carton: 'carton', cartons: 'cartons', tub: 'tub', tubs: 'tubs',
  container: 'container', containers: 'containers', envelope: 'envelope', envelopes: 'envelopes',
  pouch: 'pouch', pouches: 'pouches', sachet: 'sachet', sachets: 'sachets',
  punnet: 'punnet', punnets: 'punnets',
  // German, French and Italian cards (case-folded; EL/TL are case-SENSITIVE,
  // in CASE_UNITS, because 'el' is a Spanish article).
  prise: 'pinch', prisen: 'pinch', msp: 'pinch', bund: 'bunch', pck: 'packet', pckg: 'packet',
  päckchen: 'packet', pkt: 'packet', stück: 'piece', stk: 'piece', zehe: 'clove', zehen: 'cloves',
  dose: 'can', dosen: 'cans', pincée: 'pinch', pincées: 'pinch', gousse: 'clove', gousses: 'cloves',
  cucchiaio: 'tbsp', cucchiai: 'tbsp', cucchiaino: 'tsp', cucchiaini: 'tsp',
  spicchio: 'clove', spicchi: 'cloves', pizzico: 'pinch',
};

/**
 * The unit words whose CASE decides them. 'T' is a tablespoon and 't' a
 * teaspoon on every hand-written US card, and 'c' a cup; asked BEFORE the
 * case-folded table, which can only hold one of each.
 */
const CASE_UNITS: Record<string, string> = {
  T: 'tbsp', Tb: 'tbsp', t: 'tsp', c: 'cup', C: 'cup', EL: 'tbsp', TL: 'tsp',
};

/**
 * Units that are two words, or carry punctuation inside: matched against the
 * text right after the quantity, before the one-word lookup. Their canonical
 * spelling is a key of UNIT_MAP or the 'fl oz' units.ts measures.
 */
const MULTI_UNITS: [RegExp, string][] = [
  [/^(?:fl\.?\s?oz\.?|fluid\s+ounces?|fl\.?\s+ounces?)(?=[\s,(]|$)/i, 'fl oz'],
  [/^(?:c\.\s?(?:à|a)\.?\s?s\.?|c\.\s?(?:à|a)\s+soupe|cuill(?:ère|ere|\.)s?\s+(?:à|a)\s+soupe)(?=[\s,(]|$)/i, 'tbsp'],
  [/^(?:c\.\s?(?:à|a)\.?\s?c\.?|c\.\s?(?:à|a)\s+caf(?:é|e)|cuill(?:ère|ere|\.)s?\s+(?:à|a)\s+caf(?:é|e))(?=[\s,(]|$)/i, 'tsp'],
];
const FRACTIONS: Record<string, string> = {
  '1/2': '½', '1/4': '¼', '3/4': '¾', '1/3': '⅓', '2/3': '⅔', '1/8': '⅛',
  // The rest of the glyphs qtyText can EMIT. They were write-only: halving
  // ⅓ cup printed ⅙ (well, 0.17 before that was fixed) and nothing could
  // read it back — found running the owner's Key Lime Pie through the scaler.
  '3/8': '⅜', '5/8': '⅝', '7/8': '⅞', '1/6': '⅙', '5/6': '⅚',
};

/**
 * The units that may claim a fused word's front ('tspsalt'). Longest first
 * so 'tablespoons' beats 'tablespoon'. A NAMED list, not "every key": the
 * count and container words joined in 2026-11 would split real words
 * ('tinned' → 'tin ned', 'ribeye' → 'rib eye', 'baguettes' → 'bag uettes'),
 * and 'gal' took the front of 'galangal'. Single letters are out — 'g' would
 * take the front of 'garlic' — and so are can/cans: 'canned' and 'candied'.
 */
const UNIT_KEYS_BY_LENGTH = [
  'tablespoons', 'tablespoon', 'teaspoons', 'teaspoon', 'tbsp', 'tsp', 'tbs', 'cups', 'cup',
  'grams', 'gram', 'kilograms', 'kilogram', 'ounces', 'ounce', 'pounds', 'pound', 'lbs',
  'milliliters', 'milliliter', 'liters', 'liter', 'cloves', 'clove', 'pinch', 'sticks', 'stick',
  'slices', 'slice', 'quarts', 'quart', 'pints', 'pint', 'gallons', 'gallon', 'lb',
].sort((a, b) => b.length - a.length);
/** The s-words a fused SINGULAR unit runs into: '1 cupsugar' is a cup of
 *  sugar, where the longest-first rule read 'cups' and named it 'ugar'.
 *  '2 cupsflour' (no s-word after the singular) stays plural. */
const S_WORD_TAIL = /^s(?:ugar|alt|auce|ausage|hallots?|hredded|liced|oy|our|pinach|tock|trawberr|esame|emolina|riracha|callions?|hrimp|eeds?|weet|ifted|oftened|ingle|kim|moked|quash|ultanas|unflower|yrup|elf|ea\b|harp|hortening|parkling|ticky|ago|alsa|ardines?|avoy)/;
/** What is left after a fused unit that shows the "unit" was the front of a
 *  real word: '2 cupcakes', '1 cupful', '1 stickers', '1 tablespoonful'. */
const NOT_A_FUSED_TAIL = /^(?:fuls?|cakes?|ers?|ed|ing|boards?|s|es|y|ies)$/;

/** Every glyph a quantity can be written in. */
const GLYPHS = '½¼¾⅓⅔⅛⅜⅝⅞⅙⅚';

const GLUED_GLYPH = new RegExp(`(\\d)([${GLYPHS}])`);

/** One quantity token, normalised: decimal commas to points, fractions
 *  typographic, a whole-plus-fraction left as the pair it reads as. */
function oneQty(raw: string): string {
  const q = raw.trim().replace(',', '.')
    .replace(/(\d)\s*(?:and\s+)?(\d{1,2}\/\d{1,2})$/, (_s, a, f) => `${a} ${FRACTIONS[f] ?? f}`)
    // '1½' — the glyph glued to its whole number — reads as '1 ½'.
    .replace(GLUED_GLYPH, '$1 $2');
  return FRACTIONS[q] ?? q;
}

// A quantity is a fraction, a decimal, a whole number, or a whole number
// followed by either kind of fraction ('2 1/2', '1 ½', '1½'). Longest forms
// first, so '2 1/2 cups' can't be read as a bare 2 with '1/2' left in the
// name. Fractions take up to two digits a side ('1/16 tsp' used to read as
// '1/1' with '6 tsp' left over) but never three, so '200/250 g' is a range.
const NUM = String.raw`\d+\s+and\s+\d{1,2}\/\d{1,2}(?!\d)|\d+\s+\d{1,2}\/\d{1,2}(?!\d)|\d+\s*[½¼¾⅓⅔⅛⅜⅝⅞⅙⅚]|\d{1,2}\/\d{1,2}(?!\d)|\d+(?:[.,]\d+)?|[½¼¾⅓⅔⅛⅜⅝⅞⅙⅚]`;
/** The word after the quantity — a unit, or the first word of the name. Any
 *  Latin letter (jalapeños, crème fraîche) and hyphenated compounds
 *  (bone-in, sun-dried, all-purpose) stay ONE word; cut at the first
 *  non-ASCII letter or hyphen, the name came back as 'jalape ños' and
 *  'bone -in'. */
const WORD = '[a-zA-Z\\u00C0-\\u024F]+(?:-[a-zA-Z\\u00C0-\\u024F]+)*';
// …and a RANGE of two of them, written with a dash, the word 'to' or 'or'. A
// range is a pattern worth seeing: without it '2-3 cloves garlic' parsed as
// the bare 2 and left '-3 cloves garlic' as the ingredient's name, so the
// unit was never found and the text came back worse than it went in.
// The separator may also be a slash — '200/250 g' is a range on a real card.
// A slash between one- or two-digit numbers is a fraction instead ('3/4
// cup'), and NUM already claims that shape before this ever sees it.
const SEP = String.raw`\s*-\s*|\s+to\s+|\s+or\s+|\s*/\s*`;
const LEAD = new RegExp(`^(${NUM})(?:(${SEP})(${NUM}))?\\s*(${WORD})?\\s*(.*)$`);
const QTY_HEAD = new RegExp(`^(${NUM})(?:(${SEP})(${NUM}))?`);

/**
 * A hedge in front of the number. It rides along — about 2 cups doubled is
 * about 4, and the shopping list still sums the 2 — but it is not the
 * number, and before 2026-11-29 'about 1 cup water' had no quantity at all.
 * Every shape is off a real card: '~4 Tbsp butter/olive oil', 'about 2 cups
 * tomato sauce', 'scant 1/4 teaspoon ground nutmeg', 'optional: 1/8 cup
 * sugar', 'heaping 1/2 cup flour'.
 */
const HEDGE_BEFORE = new RegExp(String.raw`^(~|≈|(?:a\s+)?(?:scant|heaping|heaped|generous|good|rounded|level)|about|approx\.?|approximately|around|roughly|optional:)\s*(?=[\d${GLYPHS}])`, 'i');
/** …and one BETWEEN the number and its unit: '1 heaping tablespoon cocoa',
 *  '1 level tsp salt'. Only taken when a unit really follows. */
const HEDGE_MID = /^(heaping|heaped|level|rounded|scant|generous|good|big)\s+/i;
/** Hedge words a quantity's TEXT may carry, for qtyValue to read past. */
const HEDGE_WORDS = /^(?:~|≈|(?:a\s+)?(?:scant|heaping|heaped|generous|good|rounded|level|big)|about|approx\.?|approximately|around|roughly|optional:)\s*|\s+(?:heaping|heaped|level|rounded|scant|generous|good|big)$/gi;

/* ── Noise that is not the ingredient ─────────────────────────────────────
 * Budget sites write the cost of each line into the line itself: Budget
 * Bytes' '1 Tbsp olive oil ($0.16)' is the shape, and every price reached the
 * saved recipe, the shopping list ('15 ml olive oil ($0.16)') and the merge
 * key, so a priced line never combined with the same thing unpriced. The
 * owner, 2026-11-29: "make sure recipe import is dropping prices". This is
 * the one place that happens, for every route in: parseIngredient runs it
 * (a URL's JSON-LD, a typed or edited row, every OCR bullet), and scrubLine
 * runs it on photographed text before its character filter deletes the '$'
 * that says a number is money.
 *
 * What counts as a price is narrow on purpose — the lines that LOOK like
 * prices and are not ('(14.5 oz)', '(240 ml)', '85% lean', '2% milk', '1 lb
 * 80/20 ground beef') must survive: a currency mark ($ £ € ¥ ₹ ¢, 'USD',
 * 'CA$'), or a bracket holding nothing but a two-decimal number ('(0.32)'),
 * pence ('(45p)') or the word 'free'.
 */
const CUR = String.raw`(?:(?:US|CA|C|AU|A|NZ)\$|\$|USD\s?|CAD\s?|AUD\s?|EUR\s?|GBP\s?|[£€¥₹])`;
const AMT = String.raw`(?:\d+(?:[.,]\d{1,2})?|[.,]\d{2})`;
const PRICE_CORE = String.raw`(?:${CUR}\s?${AMT}|\d+(?:[.,]\d{1,2})?\s?[€£¢]|\d+[.,]\d{2}\s?\$)`;
const PRICE_BEFORE = String.raw`(?:@\s*|(?:about|approx\.?|approximately|around|roughly|ca\.?|~|≈)\s*|\d+\s*(?:for|\/)\s*)?`;
const PRICE_AFTER = String.raw`(?:\s*\*+)?(?:\s*(?:\/\s*[a-z]+\.?|per\s+[a-z]+\.?|each|ea\.?|apiece|total|(?:a\s+|per\s+)?(?:serving|recipe|batch)|for\s+(?:\d+|two|three|four)))?(?:\s*\*+)?`;
const PRICE = new RegExp(`${PRICE_BEFORE}${PRICE_CORE}${PRICE_AFTER}`, 'gi');
/** A price as it reads in a line: with the dash, comma or dot leader that
 *  set it apart ('– $0.45', ', $0.89', '............$0.68'). */
const PRICE_IN_LINE = new RegExp(`(?:\\s*(?:[,;:–—]|\\s-(?=\\s)|\\.{2,})\\s*|\\s+|^)${PRICE_BEFORE}${PRICE_CORE}${PRICE_AFTER}`, 'gi');
/** A bracket holding nothing but an amount of money, the cent-shaped
 *  numbers OCR leaves when it drops the '$', or the word free. */
const PRICE_ONLY_BRACKET = new RegExp(String.raw`^\s*(?:${PRICE_BEFORE}(?:\d*[.,]\d{2}|\d+p|S\d*\.\d{2}|\$\s?[O0-9]*[.,][O0-9]{2}|\$\s?\d+\s\d{2})${PRICE_AFTER}|free)\s*\*?\s*$`, 'i');
const HAS_PRICE = new RegExp(PRICE_CORE, 'i');
const PRICE_LEADING = new RegExp(`^\\s*${PRICE_CORE}\\s*(?:for\\s+(?=\\d)|(?=\\s))`, 'i');
/** A footnote or a shop link, in a bracket: '(see note 1)', '(Note 2)',
 *  '(affiliate link)', '(#ad)', '[1]', '[note]'. Never the ingredient. */
const FOOTNOTE_BRACKET = /^\s*(?:(?:see\s+)?(?:the\s+)?(?:recipe\s+)?(?:notes?|footnotes?)(?:\s*#?\s*\d+)?(?:\s+(?:below|above))?|affiliate(?:\s+link)?|paid\s+link|sponsored|#?\s*ad|shop\s+now|buy\s+(?:it\s+)?(?:here|now|on\s+amazon)|(?:this\s+one:?\s*)?https?:\/\/\S+)\s*$/i;
/** The same, written after the ingredient without a bracket. */
const FOOTNOTE_TAIL = /(?:\s*[,;]?\s*see\s+(?:the\s+)?notes?(?:\s*#?\s*\d+)?|\s*[-–—]?\s*buy\s+(?:it\s+)?on\s+amazon)\s*\.?\s*$/i;
/** A whole line that is the site's own footnote about its prices. */
const PRICE_FOOTNOTE_LINE = /^\W*prices?\b.{0,40}?\b(?:at\s+(?:the\s+)?time|as\s+of|of\s+(?:posting|publishing|publication)|calculated|may\s+vary|are\s+(?:approximate|estimates?))/i;

/** The named entities an ingredient line meets, beyond the few decodeEntities
 *  knows — so '2 &ndash;3 cloves' and '&frac13; cup' stop reaching the note. */
const LINE_ENTITIES: Record<string, string> = {
  ndash: '–', mdash: '—', minus: '−', frasl: '⁄', times: '×', deg: '°', hellip: '…',
  frac12: '½', frac14: '¼', frac34: '¾', frac13: '⅓', frac23: '⅔', frac18: '⅛',
  frac38: '⅜', frac58: '⅝', frac78: '⅞', frac16: '⅙', frac56: '⅚', frac15: '⅕',
  nbsp: ' ', thinsp: ' ', ensp: ' ', emsp: ' ', amp: '&', quot: '"', apos: "'",
  rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"',
  pound: '£', euro: '€', cent: '¢', yen: '¥', dollar: '$',
};

function decodeLineEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = parseInt(e.slice(e[1] === 'x' || e[1] === 'X' ? 2 : 1), e[1] === 'x' || e[1] === 'X' ? 16 : 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return LINE_ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * The ingredient line with what is NOT the ingredient taken off: entities and
 * markup a page left in, prices, footnote and shop-link markers, superscript
 * note numbers and daggers. Exported for scrubLine's photographed lines and
 * for shopping's fallback text. A line that was nothing but noise ('*Prices
 * at time of posting', '$1.99 for 2') comes back as ''.
 */
export function stripIngredientNoise(raw: string): string {
  // Most lines carry none of it; they skip the work (every pantry and list
  // reading runs through here).
  if (!MAYBE_NOISE.test(raw)) return raw.replace(/\s+/g, ' ').trim();
  let s = decodeLineEntities(raw).replace(/<\/?[a-z][^>]*>/gi, ' ');
  if (PRICE_FOOTNOTE_LINE.test(s)) return '';
  s = s.replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰†‡§]+/g, ' ');
  // Brackets first: a price inside one goes with the bracket when nothing
  // else is in it, and alone when something is ('(with juices, $0.50)').
  let dropped = false;
  s = s.replace(/\(([^()]*)\)|\[([^[\]]*)\]/g, (m, a?: string, b?: string) => {
    const inner = (a ?? b) as string;
    // '[1]' is a footnote; '(2)' after a name may be a count, and stays.
    if (PRICE_ONLY_BRACKET.test(inner) || FOOTNOTE_BRACKET.test(inner)
      || (b !== undefined && /^\s*(?:\d{1,2}|[*†‡]+)\s*$/.test(inner))) {
      dropped = true;
      return ' ';
    }
    if (!HAS_PRICE.test(inner)) return m;
    dropped = true;
    const left = inner.replace(PRICE, ' ').replace(/\s+/g, ' ')
      .replace(/^[\s,;:=–—-]+|[\s,;:=–—-]+$/g, '').replace(/\s+([,;])/g, '$1').replace(/([,;])\s*([,;])/g, '$1');
    // '($1.20 for 4 cups)' leaves 'cups': the price's own measure, not an aside.
    if (!/[\p{L}\p{N}]/u.test(left) || priceLeftover(left)) return ' ';
    return a !== undefined ? `(${left})` : `[${left}]`;
  });
  // A price that leads the line is gone, and so is the 'for' that tied it
  // to the count after it: '$1.99 for 2 avocados' is 2 avocados.
  const noisy = s;
  s = s.replace(UNCLOSED_PRICE, '');
  s = s.replace(PRICE_LEADING, '');
  s = s.replace(PRICE_IN_LINE, ' ').replace(FOOTNOTE_TAIL, '');
  const priced = dropped || s !== noisy;
  s = s
    .replace(/\s+/g, ' ')
    .replace(/\s+([,;)])/g, '$1')
    .replace(/,\s*,/g, ',')
    // Footnote stars: '1/2 lb ground beef*', 'buttermilk*, (see note)'.
    .replace(/^\s*\*+\s*/, '').replace(/\s*\*+(?=\s*(?:[,(]|$))/g, '')
    .trim();
  // A dash or comma left dangling by a price taken off the end. Only then:
  // OCR's 'coco-' is half a word waiting for the next line.
  if (priced) s = s.replace(/[\s,;:–—-]+$/, '');
  // What is left of a priced line with no word in it ('$1.99 for 2' → '2')
  // was the price's own count, not an ingredient.
  // Half-and-half ('1/2 & 1/2 ($0.40)') is the one ingredient with no letter.
  if (priced && /^[\d\s½¼¾⅓⅔⅛⅜⅝⅞⅙⅚.,/-]*$/.test(s)) return '';
  // …and the cost summary a budget card ends on ('Total: $5.67', 'Recipe
  // cost: $8.12', '$8.12 recipe / $2.03 serving') is not an ingredient.
  if (priced && COST_SUMMARY.test(s)) return '';
  return /[\p{L}\p{N}]/u.test(s) ? s : '';
}

/** What a priced bracket may leave that is still only the price's own
 *  measure or count: 'cups' of '($1.20 for 4 cups)', 'each', 'servings'. */
function priceLeftover(left: string): boolean {
  return left.split(/\s+/).every((w) => {
    const bare = w.replace(/\.$/, '');
    return /^(?:each|ea|apiece|servings?|portions?|pieces?|items?)$/i.test(bare) || unitWord(bare) !== null;
  });
}
/** A price whose bracket a wrapped or cut line never closed: '($0.42'. */
const UNCLOSED_PRICE = new RegExp(String.raw`\s*\(\s*${PRICE_BEFORE}${PRICE_CORE}${PRICE_AFTER}\s*$`, 'i');
/** A line left with only the words of a cost summary once its prices went. */
const COST_SUMMARY = /^(?:\s*(?:total|estimated|est\.?|approx\.?|recipe|costs?|price|per|a|serving|servings|batch|budget|\/|:|-|=)\s*)+$/i;

/** A character or word without which none of the noise rules can match. */
const MAYBE_NOISE = /[$£€¥₹¢([&<*¹²³⁴⁵⁶⁷⁸⁹⁰†‡§]|\bsee\b|\bbuy\b|\bprices?\b|\b(?:USD|CAD|AUD|EUR|GBP)\b/i;

/** Two-to-twelve, spelled out — read as a number only before a unit, a size
 *  or a plural noun, so 'Five spice powder' and 'three cheese blend' keep
 *  their names. 'one' reads as 1 before anything but a hyphen. */
const NUMBER_WORDS: Record<string, string> = {
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8',
  nine: '9', ten: '10', eleven: '11', twelve: '12',
};
const SIZE_WORDS = /^(?:large|medium|small|big|whole|lg|med|sm|extra-large|jumbo)\b/i;
const EXTRA_GLYPHS: Record<string, string> = {
  '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5', '⅐': '1/7', '⅑': '1/9', '⅒': '1/10',
};
/** The units a thousands separator can only mean thousands in front of:
 *  nobody weighs out 1.000 g meaning one gram. */
const SMALL_UNIT = String.raw`(?:g|grams?|gr|grs|ml|mls|millilit(?:er|re)s?|mg)\b`;
const PACK_WORD = String.raw`(?:tins?|cans?|jars?|packs?|packets?|bags?|box(?:es)?|bottles?|cartons?|tubs?|blocks?|punnets?|sachets?|pouch(?:es)?|containers?)\b`;

const H = String.raw`((?:~|≈|(?:a\s+)?(?:scant|heaping|heaped|generous|good|rounded|level)\s+|about\s+|approx\.?\s*|around\s+|roughly\s+)?)`;
const HYPHEN_MIXED = new RegExp(`^${H}(\\d+)\\s*-\\s*(\\d{1,2})\\/(\\d{1,2})(?!\\d)`, 'i');
const OCR_FUSED_MIXED = new RegExp(`^${H}(\\d)(\\d)\\/(\\d)(?![\\d.,])`, 'i');
const THOUSANDS_MARK = new RegExp(`^${H}(\\d{1,3})[,.](\\d{3})(?![\\d.,])(?=\\s*${SMALL_UNIT})`, 'i');
const THOUSANDS_SPACE = new RegExp(`^${H}(\\d{1,3})[ \u00a0\u2009\u202f](\\d{3})(?=\\s+${SMALL_UNIT}(?!\\.?\\s*${PACK_WORD}))`, 'i');
const TIMES_LEAD = new RegExp(`^(${NUM})\\s*x\\s+(?=[A-Za-z\\u00C0-\\u024F])`);

/**
 * The quantity, in the shape the parser reads. Each rewrite is a spelling
 * the audit found reading wrong, most of them as a quantity read wrongly
 * rather than not at all:
 *   '1–2 cups' (en dash) was qty 1 named '–2 cups broth';
 *   '1⁄2 cup' (fraction slash) was qty 1 named '⁄2 cup butter';
 *   '1-1/2 cups' (US one-and-a-half) was the range 1 to ½;
 *   '11/2 cups' (OCR's 1 1/2) was the range 11 to 2;
 *   '1,000 g' and '1.000 g' were one gram; '1 000 g' was 1 named '000 g';
 *   '.5 cup', '⅕ cup' and 'two eggs' had no quantity;
 *   '2 × 400g tins' doubled to four times the tomatoes;
 *   '2# ground beef' had no unit.
 */
function normalizeAmounts(raw: string): string {
  let s = raw
    // Full-width digits ('１ cup rice') from a CJK keyboard or page.
    .replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0))
    .replace(/(\d)\s*[⁄∕]\s*(\d)/g, '$1/$2')
    .replace(/[‐-―−](?=\s*[\d½¼¾⅓⅔⅛⅜⅝⅞⅙⅚])/g, (d, at: number, str: string) =>
      /[\d½¼¾⅓⅔⅛⅜⅝⅞⅙⅚]\s*$/.test(str.slice(0, at)) ? '-' : d)
    .replace(/(\d)?(\s*)([⅕⅖⅗⅘⅐⅑⅒])/g, (_m, d: string | undefined, sp: string, g: string) => (d ? `${d} ` : sp) + EXTRA_GLYPHS[g])
    .replace(/(^|[\s(~-])\.(\d)/g, (_m, a: string, d: string) => `${a}0.${d}`)
    .replace(/(\d)\s*×\s*/g, '$1 x ');
  s = s
    .replace(HYPHEN_MIXED, (m, h: string, w: string, n: string, d: string) =>
      Number(n) < Number(d) ? `${h}${w} ${n}/${d}` : m)
    .replace(OCR_FUSED_MIXED, (m, h: string, w: string, n: string, d: string) =>
      Number(n) < Number(d) ? `${h}${w} ${n}/${d}` : m)
    .replace(THOUSANDS_MARK, '$1$2$3')
    // A space between the groups only when the unit stands apart too ('1 000
    // g'): '4 100g bars' is four bars and '1 400g tin' one tin.
    .replace(THOUSANDS_SPACE, '$1$2$3')
    // '200g-250g flour' is the range 200-250 g.
    .replace(/^(\d+(?:[.,]\d+)?)\s*([a-zA-Z]+)\.?\s*-\s*(\d+(?:[.,]\d+)?)\s*\2\b/, '$1-$3 $2')
    .replace(/^(\d+(?:[.,]\d+)?|\d+\s+\d\/\d|\d\/\d)\s*#(?=\s|$)/, '$1 lb')
    // 'half a cup milk', 'half an onion'.
    .replace(/^half\s+an?\s+/i, '½ ');
  const w = /^([A-Za-z]+)\s+(?=(\S+))/.exec(s);
  if (w) {
    const n = NUMBER_WORDS[w[1]!.toLowerCase()];
    const next = w[2]!;
    const nextWord = /^[A-Za-zÀ-ɏ]+/.exec(next)?.[0] ?? '';
    if (n !== undefined && !/^-/.test(next) && (n === '1' ||
        /^\d/.test(next) || SIZE_WORDS.test(next) || unitWord(nextWord) !== null ||
        (/s$/i.test(nextWord) && !/ss$/i.test(nextWord)))) {
      s = n + s.slice(w[1]!.length);
    }
  }
  // '6 x eggs' is six eggs; '2 x 400g tins' keeps its x, which is how the
  // scaler knows the 400g is the size of each.
  s = s.replace(TIMES_LEAD, '$1 ');
  return s;
}

const WORD_AT_START = new RegExp(`^${WORD}`);
const SLASH_DUAL = new RegExp(`^\\.?\\s*\\/\\s*(${NUM})\\s*`);

/** A unit word's canonical spelling, or null. Case-sensitive single letters
 *  and EL/TL first, then the case-folded table. */
function unitWord(word: string): string | null {
  if (word === '') return null;
  return CASE_UNITS[word] ?? UNIT_MAP[word.toLowerCase()] ?? null;
}

/** The unit at the front of `s` (the text after a quantity): its canonical
 *  spelling and how many characters of `s` it took, or null. */
function readUnit(s: string): { unit: string; len: number; fused?: string } | null {
  if (/^[fFcC]/.test(s)) {
    for (const [re, unit] of MULTI_UNITS) {
      const m = re.exec(s);
      if (m) return { unit, len: m[0].length };
    }
  }
  const m = WORD_AT_START.exec(s);
  if (!m) return null;
  const word = m[0];
  const u = unitWord(word);
  if (u) return { unit: u, len: word.length };
  // 'tspsalt' — OCR fused the unit to its ingredient. The longest known
  // unit that PREFIXES the word takes it, provided enough word remains to
  // name something and what remains is not just the end of an English word
  // ('cupcakes', 'stickers'); 'cupboard' survives because this only fires
  // when the line LED with a quantity, and '2 cupboard' is not a thing a
  // recipe says.
  const low = word.toLowerCase();
  for (const key0 of UNIT_KEYS_BY_LENGTH) {
    if (!low.startsWith(key0)) continue;
    // 'cupsugar', 'tablespoonsugar', 'lbsausage': the s belongs to the word.
    const key = key0.endsWith('s') && UNIT_MAP[key0.slice(0, -1)] !== undefined
      && S_WORD_TAIL.test(low.slice(key0.length - 1)) ? key0.slice(0, -1) : key0;
    const tail = low.slice(key.length);
    if (tail.length >= 3 && !NOT_A_FUSED_TAIL.test(tail) && !/^-/.test(tail)) {
      return { unit: UNIT_MAP[key]!, len: word.length, fused: word.slice(key.length) };
    }
  }
  return null;
}

/** A unit word's canonical spelling as the parser writes it ('Tbls' →
 *  'tbsp', 'litres' → 'l', 'fl. oz.' → 'fl oz'), or null for a word that is
 *  not a unit. The one alias table, for callers outside this file. */
export function canonicalUnit(word: string): string | null {
  const t = word.trim();
  const u = readUnit(t);
  return u !== null && !u.fused && u.len >= t.replace(/\.$/, '').length ? u.unit : null;
}

/** A line's quantity, unit and the rest, read once for every caller. */
type Lead = {
  hedge: string; q1: string; sep: string; q2: string; mid: string;
  unit: string | null; word: string; rest: string;
};

function readLead(t: string): Lead | null {
  const h = /^[\d½¼¾⅓⅔⅛⅜⅝⅞⅙⅚]/.test(t) ? null : HEDGE_BEFORE.exec(t);
  const s = h ? t.slice(h[0].length) : t;
  const m = QTY_HEAD.exec(s);
  if (!m) return null;
  let after = s.slice(m[0].length);
  // Not a quantity at all: '7-Up', '5-spice powder', '2% milk', '00 flour',
  // '1/2 & 1/2' (half and half), '180°C', '350 degrees'. Each read as one
  // and doubled to '14 -Up' and '360 °C oven'.
  if (/^0+$/.test(m[1]!) || /^(?:-[A-Za-z\u00C0-\u024F]|\s*%|\s*[°º]|\s*degrees?\b|\s*&\s*[\d½¼¾⅓⅔⅛])/.test(after)) return null;
  let sep = m[2] ?? '';
  let q2 = m[3] ?? '';
  // A slash range must climb ('200/250 g'); '250/200' is not one, and the
  // second number is left for the name rather than read as a fall.
  if (q2 && /\//.test(sep) && (qtyValue(q2) ?? 0) <= (qtyValue(m[1]!) ?? 0)) {
    after = s.slice(m[1]!.length);
    sep = ''; q2 = '';
  }
  const lead = after.replace(/^\s+/, '');
  let mid = '';
  let body = lead;
  const hm = /^[hlrsgb]/i.test(body) ? HEDGE_MID.exec(body) : null;
  if (hm) {
    const u = readUnit(body.slice(hm[0].length));
    if (u) { mid = hm[1]!; body = body.slice(hm[0].length); }
  }
  const u = readUnit(body);
  const hedge = h ? h[1]!.replace(/\s+/g, ' ') : '';
  if (u) {
    let rest = (u.fused ?? '') + body.slice(u.len);
    // An abbreviation's dot goes with a spelling it no longer has: '1 T.
    // sugar' is '1 tbsp sugar', while '1 lb. ground lamb' keeps its own.
    if (!u.fused && u.unit !== body.slice(0, u.len).toLowerCase()) rest = rest.replace(/^\./, '');
    // A second measure written with a slash — '225 g/8 oz plain flour', '1
    // tbsp/15 ml oil' — is the same amount said twice; it takes the bracket
    // shape the rest of the code already reads ('225 g (8 oz) plain flour')
    // instead of leaving '/8 oz' as the start of the name.
    // readUnit, not one word: '100 ml / 3.5 fl oz cream' has a two-word unit.
    const dual = SLASH_DUAL.exec(rest);
    const u2 = dual ? readUnit(rest.slice(dual[0].length)) : null;
    if (dual && u2 && !u2.fused) {
      const after = rest.slice(dual[0].length + u2.len).replace(/^\./, '');
      rest = ` (${oneQty(dual[1]!)} ${u2.unit})` + after;
    }
    return { hedge, q1: m[1]!, sep, q2, mid, unit: u.unit, word: '', rest: rest.trim() };
  }
  const wm = WORD_AT_START.exec(body);
  const word = wm ? wm[0] : '';
  return { hedge, q1: m[1]!, sep, q2, mid: '', unit: null, word, rest: body.slice(word.length).trim() };
}

/** The quantity text of a lead: normalised, the range separator kept as the
 *  author wrote it ('to' and 'or' are their words, not ours to rewrite). */
function leadQty(l: Lead, norm: (q: string) => string): string {
  const core = l.q2 ? norm(l.q1) + (/to/.test(l.sep) ? ' to ' : /or/.test(l.sep) ? ' or ' : '-') + norm(l.q2) : norm(l.q1);
  const pre = l.hedge === '' ? '' : l.hedge === '~' || l.hedge === '≈' ? l.hedge : l.hedge + ' ';
  return pre + core + (l.mid ? ' ' + l.mid.toLowerCase() : '');
}

/** A trailing multiplier: '1 cup rice x2', 'eggs x6', '2 cups flour (x2)'. */
const TIMES_TAIL = /(?:\s*\(\s*[x×]\s?(\d{1,2})\s*\)|\s+[x×]\s?(\d{1,2}))\s*$/i;

/** '2tbsp olive oil' → '2 tbsp olive oil'; '1/2 CUP milk' → '½ cup milk';
 *  '2-3 cloves garlic' keeps its range and finds its unit; '1 Tbsp olive
 *  oil ($0.16)' → '1 tbsp olive oil'. */
export function parseIngredient(text: string): string {
  return measured(stripIngredientNoise(text.replace(/\s+/g, ' ').trim()));
}

/** An ingredient somebody TYPED: its measures written the same way, and nothing taken off as noise (a price, a mark). */
export const typedIngredient = (text: string): string => measured(text.replace(/\s+/g, ' ').trim());

function measured(text: string): string {
  if (text === '') return '';
  let t = normalizeAmounts(text);
  // A multiplier at the end multiplies a plain quantity, or becomes one.
  const times = TIMES_TAIL.exec(t);
  const timesN = times ? Number(times[1] ?? times[2]) : 0;
  if (times && timesN > 0) {
    const body = t.slice(0, times.index);
    const l = readLead(body);
    const n = timesN;
    if (l === null && /\p{L}/u.test(body)) t = `${n} ${body}`;
    // …through the scaler, which already knows that 2 cup is 2 cups.
    else if (l !== null && !l.q2) t = scaleClean(body, n);
  }
  const l = readLead(t);
  if (!l) return tidy(dropTrailingDot(t));
  const qty = leadQty(l, oneQty);
  if (l.unit) return tidy(dropTrailingDot([qty, l.unit, l.rest].filter(Boolean).join(' ')));
  // Not a known unit: the word belongs to the ingredient itself.
  return tidy(dropTrailingDot([qty, [l.word, l.rest].filter(Boolean).join(' ').trim()].filter(Boolean).join(' ')));
}

/** '1 tsp salt.' — a sentence's full stop, not an abbreviation's. */
function dropTrailingDot(s: string): string {
  const m = /(\p{L}{2,})\.$/u.exec(s);
  return m && unitWord(m[1]!) === null && !/^(?:etc|approx|oz|lb|pkg)$/i.test(m[1]!) ? s.slice(0, -1) : s;
}

/** The pieces are re-joined with spaces, so a rest that began with a comma
 *  ('1 onion, chopped' → word 'onion', rest ', chopped') would come back
 *  holding a space before its punctuation. Close it up. */
const tidy = (s: string) => s.replace(/\s+([,.;:!?)])/g, '$1');

/**
 * The ingredient's measure as DATA — for the row's badge, the way a parsed
 * date wears one on a reminder. Runs on parseIngredient's own output, so
 * the quantity is already normalised and the unit already canonical; a line
 * with no quantity ('a pinch of salt', 'large egg') has no badge, which is
 * the honest rendering of not knowing.
 */
export type IngredientParts = { qty: string | null; unit: string | null; name: string };

export function ingredientParts(text: string): IngredientParts {
  const t = parseIngredient(text);
  const l = readLead(t);
  if (!l) return { qty: null, unit: null, name: t };
  // parseIngredient already normalised the quantity; the hedge ('about',
  // '~', 'heaping') rides on the badge with it, and qtyValue reads past it.
  const qty = leadQty(l, (q) => q);
  // The unit's own abbreviation dot goes with it: '1 lb. ground lamb' splits
  // as unit 'lb' + rest '. ground lamb', and the badge row was printing
  // '. ground lamb' — seen on the owner's Pastitsio the day the subheaders landed.
  // 'of' after a unit is grammar, not the thing: '4 ears of corn', '1 cup of
  // sugar' — and the 'de', 'di' and elided d' of a French or Italian card.
  if (l.unit) return { qty, unit: l.unit, name: l.rest.replace(/^\.\s*/, '').replace(/^(?:of|de|di|du|del|della)\s+(?=\S)|^d['’](?=\p{L})/iu, '') };
  // tidy, as parseIngredient does: '4 eggs, beaten' splits into the word
  // 'eggs' and the rest ', beaten', and a plain space-join hands back
  // 'eggs , beaten' — seen the moment the badge left the name on screen.
  const name = tidy([l.word, l.rest].filter(Boolean).join(' '));
  // '1 (14.5 oz) can diced tomatoes', '1 15-ounce can chickpeas', '2 x 400g
  // tins chickpeas': the container is what the number counts, hiding behind
  // the size of each. Lifted out as the unit, the size kept in brackets with
  // the name, so '1 can diced tomatoes' and this line are the same thing.
  const box = CONTAINER_AFTER_SIZE.exec(name);
  if (box) {
    const size = box[1]!.startsWith('(') ? box[1]! : `(${box[1]!.replace(/\.$/, '')})`;
    return { qty, unit: UNIT_MAP[box[2]!.toLowerCase()]!, name: tidy(`${size} ${box[3] ?? ''}`.trim()) };
  }
  return { qty, unit: null, name };
}

/** A size, then the container it is the size of — see ingredientParts. */
const CONTAINER_AFTER_SIZE = new RegExp(String.raw`^(?:x\s+)?(\([^)]*\)|\d+(?:[.,]\d+)?\s*-?\s*(?:fl\.?\s?oz|oz|ounces?|g|grams?|ml|l|lbs?|pounds?|kg)\.?)\s+(cans?|tins?|jars?|packages?|pkgs?|packets?|packs?|bags?|box(?:es)?|bottles?|blocks?|cartons?|tubs?|containers?|sachets?|pouch(?:es)?|envelopes?)\b\.?\s*(.*)$`, 'i');

/**
 * A subheader inside the recipe blob — "For the béchamel:", "Prepare the
 * sandwich:" (the owner's ask, 2026-08-19, his Croque Madame the example). The
 * shape is a short line ending in a colon with no quantity in front of it:
 * exactly what a cook writes above a phase of the work. Typing one as an
 * ordinary row on the Recipe page is the whole gesture — no extra control.
 * It lives in the ingredients/steps arrays like any row, so dragging and
 * editing already work on it.
 */
export function isSubheader(line: string): boolean {
  const t = line.trim();
  return t.length >= 2 && t.length <= 60 && /:$/.test(t) && !QTY.test(t) && /\p{L}/u.test(t);
}

/** The marker shape a subheader wears in a saved body: bold, colon kept —
 *  the colon is what tells it apart from the section headings. */
const SUBHEAD_MARKER = /^\*\*(.+:)\*\*$/;

/** The marker body the structured page saves: bold headings, ingredient
 *  bullets, numbered steps — the same shape the reader renders. A subheader
 *  row goes bold with its colon; the step numbers walk past it. */
export function recipeBody(ingredients: string[], steps: string[]): string {
  const out: string[] = [];
  if (ingredients.length) {
    out.push('**Ingredients**');
    for (const i of ingredients) out.push(isSubheader(i) ? '**' + i + '**' : '- ' + i);
  }
  if (steps.length) {
    if (out.length) out.push('');
    out.push('**Directions**');
    let n = 0;
    for (const st of steps) {
      if (isSubheader(st)) out.push('**' + st + '**');
      else out.push(`${++n}. ${st.replace(STEP, '')}`);
    }
  }
  return out.join('\n');
}

/**
 * OCR junk never reaches the note: smart quotes and long dashes normalise,
 * bullet glyphs become plain markers, and anything that isn't a letter,
 * number, cooking fraction or ordinary punctuation goes. Imperfect words are
 * fine — the user fixes those — but stray symbol noise is not.
 */
/**
 * A URL is not OCR noise and must come out the other side usable.
 *
 * Two of the rules below are right for a photographed card and wrong for a
 * link: the character filter drops '_', and the de-duplicator collapses
 * repeated punctuation. Between them they turned one of the owner's own source
 * lines — "*From https://…/Pasta_AglioOlioPeperoncino.html*" — into
 * "https:/…/Pasta AglioOlioPeperoncino.html": a dead link, silently, the
 * first time he pressed Recipe on that note. Several of his recipes carry a
 * line like it.
 */
const URL_IN_TEXT = /\bhttps?:\/\/\S+/gi;

/** A price as a photo garbles it, at the end of the line: a dot leader to
 *  cents with the '$' lost ('........ 0.68'), the '$' read as S or its 0 as
 *  O ('S0.50', '$O.50'), pence ('15p'), or a '$' with its number lost.
 *  OCR path only: a typed '1 cup sugar 0.68' is not a photo's. */
const OCR_PRICE_TAIL = /\s*[,;:]?(?:\s*\.{2,}\s*\$?\s*\d*[.,]\d{2}|\s+(?:S|\$\s?)[O0-9]*[.,][O0-9]{2}|\s+\d{1,3}p|\s*,?\s*\$)\s*$/;

export function scrubLine(raw: string): string {
  // Lifted out before scrubbing and put back after. The placeholder is
  // letters and digits only, so the character filter cannot eat it either.
  const urls: string[] = [];
  const masked = raw.replace(URL_IN_TEXT, (u) => {
    // Trailing punctuation belongs to the sentence, not the link: the '*' that
    // closes "*From …*" is emphasis, and a full stop is a full stop. Hand it
    // back to the scrubber, which knows what to do with it.
    const tail = /[*.,;:!?)'"\]]+$/.exec(u);
    const url = tail ? u.slice(0, -tail[0].length) : u;
    urls.push(url);
    return `zzurlz${urls.length - 1}zz${tail ? tail[0] : ''}`;
  });
  // Prices and footnote marks go BEFORE the character filter below, which
  // deletes the '$' that is the only thing saying '0.68' is money.
  const cleaned = stripIngredientNoise(masked.replace(OCR_PRICE_TAIL, '').replace(/\(\s*\$\s*\)/g, ' '))
    .replace(/(\d)\s*[\u2044\u2215]\s*(\d)/g, '$1/$2')
    .replace(/[\u2019\u2018`\u00b4]/g, "'")
    .replace(/[\u201c\u201d\u00ab\u00bb]/g, '"')
    .replace(/[\u2013\u2014\u2015]/g, '-')
    .replace(/[\u2022\u25cf\u25aa\u2023\u00b7\u25e6*]/g, ' ')
    .replace(/[^\p{L}\p{N}\s,.:;!?()/&%_\u00b0'"\u00bd\u00bc\u00be\u2150-\u215e-]/gu, ' ')
    .replace(/([,.:;!?/-])\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.replace(/zzurlz(\d+)zz/g, (_m, i) => urls[Number(i)] ?? '');
}

/**
 * What tesseract actually does to a recipe card, fixed shape by shape. Every
 * rule here chased an observed failure from a real screenshot (2026-08-09,
 * four sites: King Arthur, Budget Bytes, RecipeTin Eats, Sally's) — none of
 * it is predicted. The glyph strips run only where a quantity follows, so a
 * real word keeps its letters.
 */
export function precleanOcrLine(l: string): string {
  return (
    l
      // A checkbox reads as J / TJ / OO / EJ before nearly every ingredient
      // on the checkbox-list sites. Bare J strips always; a pair only when a
      // quantity follows, so 'TO SERVE' keeps its TO.
      .replace(/^J\s+/, '')
      .replace(/^[JOTEDU]{1,2}\s+(?=[\d½¼¾⅓⅔⅛])/, '')
      // A card's own dash bullet: formatRecipe re-bullets what it keeps, so
      // a leading dash here only hides the quantity from every later rule.
      .replace(/^-\s+/, '')
      // '1and 1/2 cups' — the OCR fuses the written-out 'and'.
      .replace(/^(\d)and\s+/, '$1 and ')
      // '1l/2 cups' is OCR's 11/2 (one and a half), never 1 litre of '/2
      // cups'; 'l cup', 'I tsp' lead with a 1; 'O.5 tsp' with a 0.
      .replace(/^(\d)[lI](?=\/\d)/, '$1 1')
      .replace(/^[lI](?=\s+(?:cups?|c\.?|tsp|tbsp|tbs|teaspoons?|tablespoons?|[tT]\.?|oz|lbs?|pinch|clove|can|egg)\b)/, '1')
      .replace(/^[lI](?=\/\d)/, '1')
      .replace(/^O(?=[.,]\d)/, '0')
      // "11/4tspsalt": a multi-digit run before a fraction is a whole number
      // and a fraction fused — '1 1/4', never eleven quarters.
      .replace(/^(\d)(\d\/\d)/, '$1 $2')
      // '2OOg flour', '1Og butter', 'l50ml milk': O for 0 and l or I for 1,
      // inside a number that a metric unit follows — and only there, so a
      // word keeps its letters.
      .replace(/^([0-9OolI]*\d[0-9OolI]*)(?=\s*(?:g|kg|mg|ml|l|cl|dl)\b)/, (n) => n.replace(/[Oo]/g, '0').replace(/[lI]/g, '1'))
      // "1'teaspoon" — a stray apostrophe where the space was.
      .replace(/(\d)['’](?=[a-zA-Z])/g, '$1 ')
      // Price chatter: '($0.32)' — and its scrubbed ghost '( 0.32)' — is
      // noise on a card; '(with juices, $0.50)' keeps its words only.
      .replace(/\(\s*\$?\s*\d+\.\d{2}\s*\)/g, '')
      .replace(/,\s*\$?\s*\d+\.\d{2}(\s*\))/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/** Site chrome that OCR walks straight through: ratings, serving widgets,
 *  video overlays. A candidate ingredient that is mostly symbols is the
 *  video-player garbage ('V7, Yi e') by another name. */
export function looksLikeChrome(l: string): boolean {
  if (/^(video|print|save|description|reviews?|notes?|nutrition( information)?|instructions?|equipment|watch on\b.*|cook mode\b.*|tap or hover\b.*|servings?\b.*|prep\b.*|cook\b.*|total\b.*|\d+(\.\d+)?\s+from\s+\d+.*)$/i.test(l)) return true;
  // The ratio test never touches a line that LEADS with a quantity: real
  // ingredients are digit-heavy ('1/2 cup (8 Tbsp; 113g) unsalted' is a
  // third letters by weight) and the garbage never opens with an amount.
  if (QTY.test(l)) return false;
  const alpha = (l.match(/[a-zA-Z]/g) ?? []).length;
  return l.length >= 4 && alpha / l.length < 0.6;
}

export function formatRecipe(pages: string[]): RecipeResult {
  const lines: string[] = [];
  for (const page of pages) {
    for (const raw of page.split('\n')) {
      const l = precleanOcrLine(scrubLine(raw));
      if (l !== '') lines.push(l);
    }
  }
  if (lines.length === 0) return { title: null, body: '' };

  // Join words OCR broke across lines with a trailing hyphen.
  for (let i = 0; i < lines.length - 1; i++) {
    if (/[a-z]-$/.test(lines[i]!)) {
      lines[i] = lines[i]!.slice(0, -1) + lines[i + 1]!;
      lines.splice(i + 1, 1);
      i--;
    }
  }

  // The title: the first of the early lines that reads as a NAME — short,
  // not a quantity, not a heading, no sentence period, not shouting a URL.
  let title: string | null = null;
  let titleAt = -1;
  for (let i = 0; i < Math.min(lines.length, 5); i++) {
    const l = lines[i]!;
    // A name comes BEFORE the sections. Merely skipping headings meant the
    // scan walked past "Ingredients", over the quantities, and took the first
    // numberless ingredient as the title — on the owner's Croque Madame that was
    // "fresh cracked black pepper to taste", which then left the list
    // entirely. Once a heading has gone by there is no title left to find.
    if (HEADING.test(l)) break;
    if (l.length >= 4 && l.length <= 60 && !QTY.test(l) && !HEADING.test(l) && !STEP.test(l) &&
        !/[.:;]$/.test(l) && !/https?:|www\./i.test(l) && /[a-zA-Z]/.test(l)) {
      title = l.replace(/\s*\|.*$/, '').trim();
      titleAt = i;
      break;
    }
  }

  const out: string[] = [];
  // Which block the reader is standing in. Plenty of recipe cards NUMBER
  // nothing — a Method heading and then prose, one instruction to a line —
  // and those lines used to fall through as loose text, which meant the
  // structured page showed no instructions at all for them. Under a
  // directions heading a line is a step whether it wears a number or not.
  let block: 'none' | 'ingredients' | 'steps' = 'none';
  let stepNo = 0;
  // Most recipes people type or paste carry no INGREDIENTS heading at all —
  // the quantities just start. Once a run of them has begun, a line with no
  // number in front of it is still almost always an ingredient: "a pinch of
  // salt", "salt and pepper to taste", "zest of one lemon". Those were
  // falling through to the leftovers, so the Recipe page dropped them from
  // the list entirely and left them sitting under "Include notes".
  let sawQty = false;
  // …but the closing line of a card is prose, and prose must not be dragged
  // in with them. A trailing sentence gives itself away: it runs long, or it
  // ends in a full stop. Humble, like the rest of these heuristics.
  const readsLikeIngredient = (l: string) => l.length <= 40 && !/[.!?]$/.test(l);
  for (let i = 0; i < lines.length; i++) {
    if (i === titleAt) continue;
    const l = lines[i]!;
    if (HEADING.test(l)) {
      const forThe = /^for the /i.test(l);
      // "For the béchamel:" INSIDE a list is a subheader of that list, not a
      // second Ingredients opening — the owner's Croque Madame has one above step
      // 1 (his ask, 2026-08-19). Only at the top, before any list has begun,
      // does a for-the line open the ingredients the old way.
      if (forThe && block !== 'none') {
        out.push('**' + l.replace(/\s*:\s*$/, '') + ':**');
        continue;
      }
      block = /^(ingredients?|for the )/i.test(l) ? 'ingredients' : 'steps';
      if (out.length) out.push('');
      // A for-the heading keeps its colon: that is the subheader shape, and
      // what lets the round trip tell it from **Ingredients** itself.
      out.push('**' + l.replace(/\s*:\s*$/, '') + (forThe ? ':' : '') + '**');
      continue;
    }
    // "Prepare the sandwich:" partway down a list — a short colon line with
    // no quantity subdivides whichever list it is in.
    if (block !== 'none' && isSubheader(l)) {
      out.push('**' + l + '**');
      continue;
    }
    if (STEP.test(l)) {
      // A numbered line ends an ingredient list but does NOT open the steps
      // block: only a heading does that. Otherwise one stray "1." partway
      // down a card turns every remaining line — the note at the bottom
      // about Grandma doubling the butter — into an instruction.
      if (block === 'ingredients') block = 'none';
      // Renumber as they come: OCR skips and repeats numbers, and a step
      // list that reads 1, 3, 3, 7 is worse than no numbers at all.
      out.push(`${++stepNo}. ${l.replace(STEP, '')}`);
      continue;
    }
    if (block === 'steps') {
      out.push(`${++stepNo}. ${l}`);
      continue;
    }
    // An explicit "Ingredients" heading used to swallow everything after it,
    // because nothing closed the block but another heading. On a note whose
    // method is plain prose — no METHOD line, just a paragraph — the whole
    // rest of the page became ingredients: the instructions, the word
    // References, and a YouTube link, all bulleted, with no steps at all.
    // A sentence ends the run: full stop and no quantity in front of it.
    // "300 g pasta (spaghetti is traditional…)" keeps its place because it
    // opens with a quantity, and "2 cups flour." because it does too.
    if (block === 'ingredients' && !QTY.test(l) && /[.!?]$/.test(l)) {
      block = 'none';
      sawQty = false;      // …and what follows is prose too, not more of the list
      out.push(l);
      continue;
    }
    if (block === 'ingredients' || QTY.test(l)) {
      // Ratings widgets and video-player garbage sit INSIDE the ingredient
      // region on real pages, so the block test alone waved them through.
      if (looksLikeChrome(l)) { out.push(l); continue; }
      sawQty = true;
      out.push('- ' + l);
      continue;
    }
    if (sawQty && readsLikeIngredient(l) && !looksLikeChrome(l)) {
      out.push('- ' + l);
      continue;
    }
    out.push(l);
  }
  return { title, body: out.join('\n').replace(/\n{3,}/g, '\n\n').trim() };
}

/** The marker shape recipeBody writes. Anything carrying these headings is
 *  OUR OWN output being read back, not a photograph. */
const OURS = /^\*\*(Ingredients|Directions)\*\*$/i;

/**
 * Read back what recipeBody wrote, structurally — no guessing.
 *
 * Re-opening a saved recipe used to run it through the OCR heuristics again,
 * and they mangled it three ways in one pass: the first ingredient qualified
 * as a "title" and was consumed, the second collected a second dash ("- - a
 * pinch of salt"), and the closing personal line landed under DIRECTIONS as
 * another step — eating the very text the Include-notes checkbox exists to
 * protect. Two saves and the ingredients were gone. Editing a recipe twice is
 * the most ordinary thing anyone does with one.
 */
function fromMarkers(text: string): RecipeParts {
  const ingredients: string[] = [];
  const steps: string[] = [];
  const extra: string[] = [];
  let block: 'none' | 'ing' | 'steps' = 'none';
  for (const raw of text.split('\n')) {
    const l = raw.trim();
    if (l === '') continue;
    const head = l.match(OURS);
    if (head) {
      block = /ingredients/i.test(head[1]!) ? 'ing' : 'steps';
      continue;
    }
    // A subheader stays in the list it subdivides, as the plain row it was
    // typed as — round-tripping through the editor must not shed it.
    const sub = l.match(SUBHEAD_MARKER);
    if (sub && block !== 'none') {
      (block === 'ing' ? ingredients : steps).push(sub[1]!.trim());
      continue;
    }
    if (block === 'ing' && l.startsWith('- ')) {
      ingredients.push(l.slice(2).trim());
      continue;
    }
    if (block === 'steps' && /^\d+[.)]\s/.test(l)) {
      steps.push(l.replace(/^\d+[.)]\s*/, ''));
      continue;
    }
    // Anything else ends the block: prose after the steps is prose, not step
    // four. The note keeps its own title, so nothing is taken as one here.
    block = 'none';
    extra.push(l);
  }
  return { title: null, ingredients, steps, extra };
}

/** A note as the Recipe page edits it: the two lists, and everything else exactly as typed, above and below them. */
export type NoteRecipe = { title: string | null; before: string; ingredients: string[]; steps: string[]; after: string };

/**
 * A NOTE somebody typed, read into the Recipe page. Nothing here is a photograph: no character is cleaned away, and a
 * line that is neither an ingredient nor a step stays as it was typed, in its order. Of the rest only the marks the
 * lists wear themselves go (a bullet, a step's number, an "Ingredients" line over ingredients): noteFromRecipe puts
 * them back.
 *
 * The lines are told apart as formatRecipe tells them. `untitled` lifts a first line that reads as a name out as the
 * title; a note that has a title keeps that line.
 */
export function recipeFromNote(body: string, untitled = false): NoteRecipe {
  const ingredients: string[] = [];
  const steps: string[] = [];
  const texts = { before: [] as string[], after: [] as string[] };
  const lines = body.split('\n');
  // Our own marks count as such only with our rows under them; a heading somebody made bold is just a heading.
  const ours = lines.some((l, i) => {
    const next = OURS.test(l.trim()) ? lines.slice(i + 1).find((x) => x.trim() !== '')?.trim() ?? '' : '';
    return next.startsWith('- ') || STEP.test(next) || SUBHEAD_MARKER.test(next);
  });
  let title: string | null = null;
  let block: 'none' | 'ing' | 'steps' = 'none';
  const seen = { ing: false, steps: false }; // the headings met
  let numbered = false; // do the steps wear numbers?
  let closed = false; // past the end of the first recipe: all the rest is text
  let started = false;
  let run = false; // among ingredients that have no heading over them
  let heading: string | null = null; // a typed heading, until its first row replaces it
  let lastKept = false; // was the last line with words on it kept as text?
  let gap = false; // is there a blank line right above?

  const keepOne = (raw: string) => {
    const to = started ? texts.after : texts.before;
    if (!lastKept && to.length && to[to.length - 1] !== '') to.push(''); // what stood between was lifted out
    to.push(raw);
    lastKept = true;
  };
  const keep = (raw: string) => {
    if (heading !== null) keepOne(heading);
    heading = null;
    keepOne(raw);
  };
  const lift = (to: string[], row: string) => {
    to.push(row);
    heading = null;
    started = true;
    lastKept = false;
  };

  for (const raw of lines) {
    const l = raw.trim();
    if (l === '') {
      if (heading !== null) heading += '\n';
      else if (lastKept) (started ? texts.after : texts.before).push('');
      if (!ours) run = false;
      gap = true;
      continue;
    }
    const spaced = gap;
    gap = false;
    if (closed) {
      keep(raw);
      continue;
    }
    const list = block === 'steps' ? steps : ingredients;
    if (ours) {
      const head = OURS.exec(l);
      const sub = SUBHEAD_MARKER.exec(l);
      if (head) {
        const kind = /ingredients/i.test(head[1]!) ? 'ing' : 'steps';
        closed = seen[kind];
        if (closed) {
          keep(raw);
          continue;
        }
        if (heading !== null) keepOne(heading);
        heading = raw;
        seen[kind] = true;
        block = kind;
      } else if (sub && block !== 'none') lift(list, sub[1]!.trim());
      else if (block === 'ing' && l.startsWith('- ')) lift(ingredients, l.slice(2).trim());
      // Past a blank line only the next number is the next step: any other starts a list of somebody's own.
      else if (block === 'steps' && STEP.test(l) && (!spaced || parseInt(l, 10) === steps.filter((x) => !isSubheader(x)).length + 1)) lift(steps, l.replace(STEP, ''));
      else {
        block = 'none';
        keep(raw);
      }
      continue;
    }
    const bare = l.replace(/^[-*\u2022\u25aa\u25e6\u2023\u00b7]\s+/, '');
    const name = l.replace(/^#{1,6}\s+/, '').replace(/^(\*\*|__)(.+)\1$/, '$2').trim();
    if (untitled && title === null && !started && !lastKept && name.length >= 4 && name.length <= 60 && /\p{L}/u.test(name) &&
        !QTY.test(name) && !HEADING.test(name) && !STEP.test(name) && !/[.:;]$/.test(name) && !/https?:|www\./i.test(name)) {
      title = name;
    } else if (HEADING.test(name)) {
      if (/^for the /i.test(name)) {
        if (block === 'none') block = 'ing';
        lift(block === 'steps' ? steps : ingredients, name.replace(/\s*:?$/, ':'));
      } else {
        const kind = /^ingredients?/i.test(name) ? 'ing' : 'steps';
        if (kind === 'ing' && steps.length && ingredients.length) {
          closed = true; // a second recipe in the same note
          keep(raw);
        } else if (kind === block && list.length) lift(list, name.replace(/\s*:?$/, ':')); // "Prep", then "Method"
        else {
          if (heading !== null) keepOne(heading);
          heading = raw;
          block = kind;
        }
      }
    } else if (l.startsWith('|')) { // a table's row
      block = 'none';
      run = false;
      keep(raw);
    } else if (block !== 'none' && isSubheader(name)) lift(list, name);
    else if (STEP.test(bare)) {
      lift(steps, bare.replace(STEP, ''));
      if (block === 'ing') block = 'none';
      numbered = true;
      run = false;
    } else if (block === 'steps' && numbered && spaced) { // below a numbered list, and not of it
      block = 'none';
      keep(raw);
    } else if (block === 'steps') lift(steps, bare);
    else if (QTY.test(bare)) {
      lift(ingredients, bare);
      run = true;
    } else if (/[.!?]$/.test(bare)) {
      block = 'none'; // a sentence ends the list
      run = false;
      keep(raw);
    } else if (block === 'ing' || (run && bare.length <= 40)) lift(ingredients, bare);
    else keep(raw);
  }
  if (heading !== null) keepOne(heading);
  const text = (rows: string[]) => rows.join('\n').replace(/^(?:[^\S\n]*\n)+/, '').trimEnd();
  return { title, before: text(texts.before), ingredients, steps, after: text(texts.after) };
}

/** The note's text again: what stood above the recipe, the recipe, what stood below. */
export function noteFromRecipe(r: Pick<NoteRecipe, 'before' | 'ingredients' | 'steps' | 'after'>): string {
  return [r.before, recipeBody(r.ingredients, r.steps), r.after].filter(Boolean).join('\n\n');
}

/** OCR pages into the structured parts the Add-Recipe page edits. */
export function recipeFromPages(pages: string[], opts: { joinWrapped?: boolean } = {}): RecipeParts {
  const joinWrapped = opts.joinWrapped ?? true;
  // Ours reads back as ours. Only a photograph gets the heuristics.
  const joined = pages.join('\n');
  if (joined.split('\n').some((l) => OURS.test(l.trim()))) return fromMarkers(joined);
  const flat = formatRecipe(pages);
  const ingredients: string[] = [];
  const steps: string[] = [];
  const extra: string[] = [];
  // Which list a subheader belongs to. Bold section headings are consumed
  // (recipeBody writes its own), but a bold COLON line is a subheader and
  // stays — it used to be dropped here with the headings, which silently ate
  // every "For the sauce:" a photograph carried.
  let block: 'ing' | 'steps' = 'ing';
  for (const line of flat.body.split('\n')) {
    const l = line.trim();
    if (l === '') continue;
    const bold = /^\*\*(.*)\*\*$/.exec(l);
    if (bold) {
      const text = bold[1]!.trim();
      if (/:$/.test(text)) (block === 'ing' ? ingredients : steps).push(text);
      else block = /^ingredients?$/i.test(text) ? 'ing' : 'steps';
      continue;
    }
    if (l.startsWith('- ')) {
      const txt = l.slice(2);
      // A narrow column wraps most ingredients onto a second line, and each
      // fragment arrived as its own bullet: '2 cups (250g) all-purpose' /
      // 'flour (spooned and leveled)'. But 'a pinch of salt' is a WHOLE
      // ingredient that also starts lowercase — the spec's own shape — so
      // lowercase alone must not join. A fragment joins when the line above
      // is visibly unfinished: ends on a comma or &, has an unclosed
      // parenthesis, or ends mid-phrase — approximated as NOT ending in one
      // of the pantry nouns a complete line ends with. Capitalised
      // fragments (a wrapped brand name) stay split either way: gluing real
      // neighbours is worse than a split fragment a tap can mend.
      const prev = ingredients[ingredients.length - 1];
      const unclosed = (s: string) => (s.match(/\(/g) ?? []).length > (s.match(/\)/g) ?? []).length;
      const endsComplete = /(salt|pepper|taste|oil|milk|flour|sugar|butter|cream|water|eggs?|cheese|juice|rice|extract|chips?|onion|garlic|soda|vinegar|cinnamon|yogurt|honey|shortening)\)?$/i;
      // Text that came as real lines (a paste, a web page) never wrapped, so
      // nothing joins there: 'salt and pepper to taste' is its own row.
      const continues = joinWrapped && prev !== undefined && !QTY.test(txt) &&
        (unclosed(prev) || /^[(]/.test(txt) ||
          (/^[a-z]/.test(txt) && (/[,&;]$/.test(prev) || !endsComplete.test(prev))));
      if (continues) ingredients[ingredients.length - 1] = parseIngredient(`${prev} ${txt}`);
      else ingredients.push(parseIngredient(txt));
    }
    else if (/^\d+[.)]\s/.test(l)) {
      // A numbered line means the steps have begun even with no Directions
      // heading, so a later subheader files with them.
      block = 'steps';
      steps.push(l.replace(/^\d+[.)]\s*/, ''));
    }
    else extra.push(l);
  }
  // NOTE for callers: the title line is CONSUMED — it comes back as `title`
  // and is not in `extra`. A caller that doesn't use the title must put the
  // line back, or it is simply gone. RecipeEditor does exactly that.
  return { title: flat.title, ingredients, steps, extra };
}

/**
 * A recipe someone PASTED: copied from a page, a message, a document. Real
 * lines, so nothing is re-joined as an OCR wrap would be, and the first line
 * is the name when it reads as one — up to 120 characters, where a photo's
 * title test stops at 60 because a long OCR line is usually not a title.
 * "Serves 4" and its kin are dropped: the yield is not a recipe line.
 */
export function recipeFromText(text: string): RecipeParts {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim());
  const first = lines.findIndex((l) => l !== '');
  let title: string | null = null;
  if (first >= 0) {
    const l = lines[first]!;
    if (l.length <= 120 && !QTY.test(l) && !HEADING.test(l) && !STEP.test(l) && !/[.:;]$/.test(l) && /[a-zA-Z]/.test(l) && !/https?:|www\./i.test(l)) {
      title = l;
      lines.splice(first, 1);
    }
  }
  const body = lines.filter((l) => !/^(serves|servings|yield|makes)\b[\s:]*\d[^.]*$/i.test(l));
  const parts = recipeFromPages([body.join('\n')], { joinWrapped: false });
  // recipeFromPages consumes a title of its own; when the first line already
  // was the name, that second line is kept as a note rather than lost.
  if (title && parts.title) return { ...parts, title, extra: [parts.title, ...parts.extra] };
  return { ...parts, title: title ?? parts.title };
}

/**
 * The marker region as ONE PIECE of the note — for the inset card the
 * rendered note draws and the un-deletable blob the editor shows (the owner,
 * 2026-08-18: "the recipe itself should be a single blob… text can go above
 * or below the blob but it can't be removed itself"). The region runs from
 * the **Ingredients** heading through the last line still wearing the marker
 * shape — bullets under Ingredients, the **Directions** heading, numbered
 * steps — and everything before and after is the note's own prose. null on a
 * note that carries no marker, which is every note the Recipe page never
 * touched.
 */
export function splitRecipeBody(body: string): { before: string; recipe: string; after: string } | null {
  const lines = body.split('\n');
  const start = lines.findIndex((l) => /^\*\*Ingredients\*\*$/i.test(l.trim()));
  if (start < 0) return null;
  let end = start + 1; // exclusive; blank lines join only if the shape resumes
  let block: 'ing' | 'steps' = 'ing';
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i]!.trim();
    if (l === '') continue;
    if (/^\*\*Directions\*\*$/i.test(l)) {
      block = 'steps';
      end = i + 1;
      continue;
    }
    // "**For the béchamel:**" — a subheader belongs to the blob in either
    // block; a plain bold line (someone's own emphasis after the recipe)
    // still ends it.
    if (SUBHEAD_MARKER.test(l)) {
      end = i + 1;
      continue;
    }
    if (block === 'ing' && l.startsWith('- ')) {
      end = i + 1;
      continue;
    }
    if (block === 'steps' && /^\d+[.)]\s/.test(l)) {
      end = i + 1;
      continue;
    }
    break;
  }
  return {
    before: lines.slice(0, start).join('\n').trim(),
    recipe: lines.slice(start, end).join('\n').trim(),
    after: lines.slice(end).join('\n').trim(),
  };
}

/** The split, put back: the shape recipeBody itself writes — blank lines
 *  between the pieces, none doubled, nothing invented. */
export function joinRecipeBody(before: string, recipe: string, after: string): string {
  return [before.trim(), recipe.trim(), after.trim()].filter(Boolean).join('\n\n');
}

/**
 * Whether a note gets the recipe TREATMENT — the inset card, the measure
 * badges, the scale row, the blob editor. The marker shape alone is not the
 * test: the owner's own hand-written notes carry an **Ingredients** heading and
 * bullets from before the recipe feature existed, and the day the card
 * landed they all started rendering as recipes he never made ("i wanted the
 * recipes to be a copy but in proper recipe form" — 2026-08-19). A recipe is
 * a note the Recipe page SAVED, which is the one place `recipe: true` is
 * written. The shape still has to hold too, or a flagged note whose markers
 * were edited away would draw a card around nothing.
 */
export function isRecipeNote(n: { body: string; recipe?: boolean; noteType?: string }): boolean {
  return n.noteType !== 'note' && n.noteType !== 'daily-log' && n.recipe === true && splitRecipeBody(n.body) !== null;
}

/* ── Scaling ──────────────────────────────────────────────────────────────
 * Halving or doubling is the one arithmetic a recipe actually asks of you,
 * and it is exactly the arithmetic nobody wants to do holding a phone with
 * one floury hand. It reads quantities only: a line with no number in front
 * of it ('a pinch of salt', 'salt to taste') is returned untouched, because
 * guessing what half a pinch is would be worse than leaving it alone.
 */

const FRACTION_VALUES: Record<string, number> = {
  '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125,
  '⅜': 0.375, '⅝': 0.625, '⅞': 0.875, '⅙': 1 / 6, '⅚': 5 / 6,
  '⅕': 0.2, '⅖': 0.4, '⅗': 0.6, '⅘': 0.8, '⅐': 1 / 7, '⅑': 1 / 9, '⅒': 0.1,
};
// Rendered back to the fractions a kitchen owns measuring cups for. The
// sixths are here because halving a third lands on one: ⅓ cup of melted
// butter halved printed '0.17 cup' on the owner's Key Lime Pie.
const NICE: [number, string][] = [
  [0.125, '⅛'], [1 / 6, '⅙'], [0.25, '¼'], [1 / 3, '⅓'], [0.375, '⅜'], [0.5, '½'],
  [0.625, '⅝'], [2 / 3, '⅔'], [0.75, '¾'], [5 / 6, '⅚'], [0.875, '⅞'],
];
// Abbreviations never take an 's'; 2 tbsp, not 2 tbsps.
const INVARIANT = new Set(['g', 'kg', 'ml', 'l', 'tsp', 'tbsp', 'oz', 'lb', 'lbs']);
// Words that count the thing rather than name it. '1 clove garlic' doubled is
// '2 cloves garlic', but '3 egg yolks' doubled is '6 egg yolks' — 'egg' heads
// a compound noun there, and pluralising it gives the tell-tale 'eggs yolks'.
const MEASURE = new Set([
  'cup', 'clove', 'can', 'stick', 'slice', 'pinch', 'dash', 'sprig', 'head',
  'bunch', 'package', 'packet', 'jar', 'bottle', 'tin', 'strip', 'piece',
  'fillet', 'rasher', 'knob', 'handful', 'scoop', 'sheet', 'stalk', 'pint',
  'quart', 'gallon',
  // Found by running the scaler over ordinary shopping-list shapes rather
  // than by brainstorming: 'loaf' was in the irregular-plural table but not
  // here, so '1 loaf crusty bread' doubled to '2 loaf', and 'rib' was in
  // neither, so '2 ribs celery' doubled to '4 ribs celerys' — the count fell
  // through to the name, which is a mass noun and takes no plural at all.
  'loaf', 'rib', 'bulb', 'wedge', 'sachet', 'tub', 'punnet', 'block', 'bar',
  'drop', 'splash', 'pack',
  // The units people SPELL OUT. These were in UNIT_MAP, which is about
  // normalising 'teaspoons' to 'tsp', and nowhere near this set, which is
  // what decides whether a word gets recounted — so '2 teaspoons mustard'
  // halved to '1 teaspoons' and '2 ounces deli ham' to '1 ounces'. Both off
  // The owner's own cards. The abbreviations stay out: 'g', 'tsp' and 'oz' are
  // INVARIANT and never take an 's' in the first place.
  'teaspoon', 'tablespoon', 'ounce', 'pound', 'gram', 'kilogram',
  'milliliter', 'millilitre', 'liter', 'litre',
]);

/**
 * The plurals English refuses to make by rule. Kitchen words, because that is
 * what turns up: '2 bay leaf' is the tell that a scaler pluralised the word
 * after the number instead of the word that names the thing.
 */
const IRREGULAR: Record<string, string> = {
  leaf: 'leaves', loaf: 'loaves', half: 'halves', knife: 'knives',
  potato: 'potatoes', tomato: 'tomatoes',
  chili: 'chilies', chilli: 'chillies',
};
const SINGULAR_OF: Record<string, string> = Object.fromEntries(
  Object.entries(IRREGULAR).map(([one, many]) => [many, one]),
);

/** 'cloves' → 'clove'. Exported for shopping.ts, which has to treat the two
 *  spellings as one unit or '1 clove garlic' and '3 cloves garlic' stay two
 *  rows — UNIT_MAP canonicalises each plural to ITSELF, deliberately, so the
 *  scaler can print the one the author wrote. */
export function singularOf(word: string): string {
  const low = word.toLowerCase();
  if (SINGULAR_OF[low]) return SINGULAR_OF[low];
  // Words that end in s and are not plurals: 'plus' read as 'plu' kept a
  // pantry of flour from holding '1 cup plus 2 tablespoons flour', and
  // hummus, asparagus and molasses each lost a letter.
  if (NOT_PLURAL.has(low) || /(?:us|ss|is)$/i.test(word)) return word;
  // -ies is -y (strawberries, cherries, anchovies), bar the -ie nouns
  // (cookies, brownies) which keep their e.
  if (/ies$/i.test(word) && word.length > 4) {
    const ie = word.slice(0, -1);
    return IE_NOUNS.has(ie.toLowerCase()) ? ie : word.slice(0, -3) + (/[A-Z]$/.test(word) ? 'Y' : 'y');
  }
  // -oes is -o (mangoes, avocadoes); 'shoes' is not a kitchen word.
  if (/[^aeiou]oes$/i.test(word)) return word.slice(0, -2);
  if (/(?:ch|sh|x|zz|ss)es$/i.test(word)) return word.slice(0, -2);
  return /s$/i.test(word) ? word.slice(0, -1) : word;
}

/** Ends in s, is singular. */
const NOT_PLURAL = new Set(['molasses', 'swiss', 'gas', 'series', 'species', 'citrus']);
/** -ies plurals whose singular ends in -ie. 'chilies' is 'chili' by IRREGULAR. */
const IE_NOUNS = new Set(['cookie', 'brownie', 'veggie', 'smoothie', 'pie', 'beanie', 'hoagie', 'birdie', 'calorie', 'prairie', 'genie', 'goodie', 'sweetie', 'rotini']);

const WHOLE_AND_PART = new RegExp(`^(\\d+)(?:\\s+and\\s+|\\s+|(?=[${GLYPHS}⅕⅖⅗⅘⅐⅑⅒]))(.+)$`);

export function qtyValue(raw: string): number | null {
  // A hedge rides on the quantity's text ('about 2', '~1', '1 heaping') and
  // says nothing about its value.
  const q = raw.replace(HEDGE_WORDS, '').trim().replace(',', '.');
  const whole = WHOLE_AND_PART.exec(q);
  if (whole) {
    const rest = qtyValue(whole[2]!);
    return rest === null ? null : Number(whole[1]) + rest;
  }
  if (FRACTION_VALUES[q] !== undefined) return FRACTION_VALUES[q]!;
  const frac = /^(\d+)\/(\d+)$/.exec(q);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  return /^\d+(?:\.\d+)?$/.test(q) ? Number(q) : null;
}

export function qtyText(v: number): string {
  if (v <= 0) return '0';
  const whole = Math.floor(v + 1e-9);
  const frac = v - whole;
  if (frac < 0.02) return String(whole);
  for (const [value, glyph] of NICE) {
    if (Math.abs(frac - value) < 0.02) return whole === 0 ? glyph : `${whole} ${glyph}`;
  }
  return String(Math.round(v * 100) / 100);
}

/** 'cups' at one, 'cup'; 'egg' at two, 'eggs'. Abbreviations stay put. */
export function countWord(word: string, n: number): string {
  const low = word.toLowerCase();
  // Half a cup is a cup, not cups — English pluralises above one, not away
  // from it.
  const plural = n > 1 + 1e-9;
  // 'lbs' is the one abbreviation that arrives already plural-marked, so it
  // alone has somewhere to go: '2 lbs lamb shank' halved read '1 lbs' off
  // The owner's Gohrme Sabzi. The other invariants have no 's' to shed.
  if (low === 'lbs' && !plural) return word.slice(0, -1);
  if (INVARIANT.has(low)) return word;
  const isPlural = SINGULAR_OF[low] !== undefined
    || /(?:ch|sh|s|x|z)es$/i.test(word) || (/s$/i.test(word) && !/ss$/i.test(word));
  if (plural === isPlural) return word;
  if (plural) {
    if (IRREGULAR[low]) return IRREGULAR[low];
    // '1 CUP SUGAR' doubled is '2 CUPS SUGAR', not '2 CUPs SUGAR'.
    const shout = /[A-Z]/.test(word) && word === word.toUpperCase();
    const es = /(?:ch|sh|s|x|z)$/i.test(word) ? 'es' : 's';
    return word + (shout ? es.toUpperCase() : es);
  }
  if (SINGULAR_OF[low]) return SINGULAR_OF[low];
  return /(?:ch|sh|s|x|z)es$/i.test(word) ? word.slice(0, -2) : word.slice(0, -1);
}

/**
 * A second measure of the SAME amount, written straight after the first —
 * '3 tablespoons 45 g all purpose flour'. Scaling only the leading quantity
 * leaves a line that contradicts itself, which is worse than not scaling at
 * all: six tablespoons is not 45 g, and the cook has no way to tell which
 * number to trust. The second unit must be one we recognise, so '1 cup 2%
 * milk' and '1 tsp 5 spice powder' are left alone.
 *
 * A parenthesised size is a different thing — '1 (14 oz) can tomatoes' means
 * two cans, not one 28 oz can — and never matches here.
 */
const SECOND_MEASURE = new RegExp(`^(${NUM})\\s*([a-zA-Z]+)\\b(.*)$`);

/** '(300 g)' straight after a known unit — the same amount in a second
 *  measure, bracketed. */
const PAREN_DUAL = new RegExp(String.raw`^\(\s*(${NUM})\s*(fl\.?\s?oz\.?|[a-zA-Z]+)\s*\)`);

/** '… or ½ tsp. Morton kosher salt' — an alternative amount of the thing. */
const OR_ALT = new RegExp(String.raw`\bor\s+(${NUM})\s*([a-zA-Z]+)`, 'i');

export function knownUnit(word: string): boolean {
  const w = word.toLowerCase();
  // unitWord first: 'T' is a tablespoon only in capitals, and '1 T butter'
  // doubled to '2 T butters' while it was asked in lower case.
  return unitWord(word) !== null || INVARIANT.has(w) || MEASURE.has(singularOf(w));
}

/** A hedge word in front of the number — every shape here is off the owner's own
 *  cards: '~4 Tbsp butter/olive oil' (Pastitsio), 'about 2 cups tomato
 *  sauce' (Pappa col Pomodoro), 'scant 1/4 teaspoon ground nutmeg' (Croque
 *  Madame), 'optional: 1/8 cup sugar' (Key Lime Pie). The hedge rides
 *  along; the number under it still scales, because about 2 cups doubled
 *  is about 4. */
const APPROX = /^(~|≈|(?:a\s+)?(?:scant|heaping|heaped|generous|good|rounded|level)|about|approx\.?|approximately|around|roughly|optional:)\s*/i;

/**
 * Containers whose bracketed size is the size of EACH: '1 can (15 oz) black
 * beans' doubled is two 15 oz cans. Scaling the bracket too printed '2 cans
 * (30 oz)', which reads as two 30 oz cans — four times the beans. 'stick (½
 * cup)' and 'lb (450 g)' restate the same amount and still scale.
 */
const PER_ITEM = new Set([
  'can', 'tin', 'jar', 'package', 'pkg', 'packet', 'pack', 'bag', 'box', 'bottle', 'block',
  'bar', 'carton', 'tub', 'container', 'envelope', 'pouch', 'sachet', 'punnet',
]);

/** A hedge between the number and its unit: '1 heaping tablespoon'. */
const MID_HEDGE_LINE = new RegExp(`^((?:${NUM})(?:(?:${SEP})(?:${NUM}))?)\\s+(heaping|heaped|level|rounded|scant|generous|good|big)\\s+`, 'i');

/** '1 ½ cups flour' doubled is '3 cups flour'; '2-3 cloves' halved is '1-1 ½'. */
export function scaleIngredient(text: string, factor: number): string {
  const raw = text.replace(/\s+/g, ' ').trim();
  // The same reading of the amount the parser makes — a body typed straight
  // into a note never went through parseIngredient, and '1½ cups', '1–2
  // cups' and '1-1/2 cups' doubled to '2 1 cup', '2 –2' and '2-1 cup'. A
  // price goes too: it does not double with the rice. A line with no
  // quantity comes back exactly as written.
  const clean = stripIngredientNoise(raw);
  if (clean === '') return raw;
  const t = normalizeAmounts(clean);
  const out = scaleClean(t, factor);
  return out === t ? raw : out;
}

function scaleClean(t: string, factor: number): string {
  const pre = APPROX.exec(t);
  if (pre) {
    const rest = t.slice(pre[0].length);
    const scaled = scaleClean(rest, factor);
    if (scaled === rest) return t; // no quantity under the hedge — untouched
    return pre[0].trim() === '~' ? '~' + scaled : pre[0].trim() + ' ' + scaled;
  }
  const mh = MID_HEDGE_LINE.exec(t);
  if (mh && readUnit(t.slice(mh[0].length))) {
    const scaled = scaleClean(`${mh[1]} ${t.slice(mh[0].length)}`, factor);
    const q = QTY_HEAD.exec(scaled);
    return q ? `${q[0]} ${mh[2]}${scaled.slice(q[0].length)}` : t;
  }
  if (readLead(t) === null) return t;
  const m = t.match(LEAD);
  if (!m) return t;
  const first = qtyValue(m[1]!);
  if (first === null) return t;
  const second = m[3] ? qtyValue(m[3]) : null;
  const unit = m[4] ?? '';
  const rest = m[5] ?? '';
  const scaled = first * factor;
  const qty = m[3] && second !== null
    ? `${qtyText(scaled)}${m[2]}${qtyText(second * factor)}`
    : qtyText(scaled);
  // A range takes its plural from the top of the range: 2-3 cloves, not clove.
  const count = second !== null ? second * factor : scaled;
  // Only recount a word that is doing the counting: a measure word, or the
  // whole name of the thing. 'egg' in '3 egg yolks' is neither.
  const tail = rest.trim();
  // An 'or' after the word means the word still names the thing — '1 onion
  // or 2 shallots' is an onion with an alternative, and doubling owes it
  // its plural.
  const namesTheThing = tail === '' || /^[,;(]/.test(tail) || /^or\s/i.test(tail);
  // 'lbs' joins the recount so a halving can shed its 's' (countWord's own
  // special case); every other invariant abbreviation recounts to itself.
  const recount = unit !== '' && (MEASURE.has(singularOf(unit).toLowerCase()) || namesTheThing || unit.toLowerCase() === 'lbs');
  const word = unit === '' ? '' : recount ? countWord(unit, count) : unit;

  // If the word after the number was NOT the thing being counted — 'bay' in
  // '1 bay leaf', 'large' in '1 large egg' — then the thing is the noun that
  // follows, and that is what takes the count. Only when it is a single bare
  // word: '600 g fresh tagliatelle (see Pasta all'Uovo)' has no such noun to
  // find, and guessing at one would be worse than leaving it.
  // Only when that word is not a unit AT ALL. 'tbsp' and 'g' are units that
  // simply never take an 's', and treating them as adjectives turned
  // '2-3 tbsp sugar' into 'sugars' — caught by the tests that were already
  // there, which is what they are for.
  let head = rest;
  // Set when the leading number counts ITEMS and the size after it is the
  // size of one of them, so that size must not be scaled. Read with perItem
  // below, which is the same question asked of the 'x' spelling.
  let sizeIsPerItem = false;
  // '1 x 400g tin coconut milk' — the size shields the word doing the
  // counting exactly as a bracket does, and 'x' has to be asked about first
  // because it is not a unit, so the general branch below would claim it and
  // then find nothing single-word to count.
  if (unit.toLowerCase() === 'x') {
    const per = /^([\d.,/]+\s*[a-zA-Z]+\s+)([A-Za-z]+)\b/.exec(rest);
    if (per && MEASURE.has(singularOf(per[2]!).toLowerCase())) {
      head = per[1]! + countWord(per[2]!, count) + rest.slice(per[0].length);
    }
  } else if (unit !== '' && !knownUnit(unit)) {
    const cut = rest.search(/[,;(]/);
    const front = (cut < 0 ? rest : rest.slice(0, cut)).trim();
    // A single bare word is the thing. So is the last of several when the
    // words before it only describe it — '1 medium chopped onion' is off
    // The owner's Pastitsio, and '1 large free range egg', '1 large yellow
    // onion' and '1 finely diced garlic clove' are off his cards too. A
    // participle-only (-ed) test used to stand guard here and stopped at
    // plain adjectives: 'free', 'range' and 'yellow' kept each of those
    // nouns singular through a doubling.
    //
    // What keeps this safe, and why the rule is still not "take the last
    // word": no word on the way to the noun may itself be a measure or a
    // unit. '1 small handful parsley' has 'handful' in that position, so
    // nothing is counted and 'parsley' — which has no plural — is left
    // alone. That guards everything the -ed test did, since a participle
    // is never a measure word.
    const words = front.split(/\s+/);
    const countable =
      /^[A-Za-z]+$/.test(front) ||
      (words.length > 1 &&
        words.every((w) => /^[A-Za-z]+$/.test(w)) &&
        words.slice(0, -1).every((w) => !knownUnit(w)));
    if (countable) {
      const lead = words.slice(0, -1).join(' ');
      const counted = countWord(words[words.length - 1]!, count);
      // The space before a bracket is the author's: '1 yellow onion (chopped)'
      // doubled read '2 yellow onions(chopped)' once `front` was trimmed.
      const gap = cut > 0 && /\s$/.test(rest.slice(0, cut)) ? ' ' : '';
      head = (lead === '' ? '' : lead + ' ') + counted + (cut < 0 ? '' : gap + rest.slice(cut));
    }
  } else if (unit === '') {
    // '1 (14 oz) can tomatoes' — the number is followed by a bracket, so the
    // unit group above matched nothing and the word doing the counting is
    // hiding behind the size. Two of these is two CANS; the tin does not grow.
    // Reaching past one parenthesis finds it. Only a bare word directly after
    // the bracket, for the same reason as above: anything less certain is
    // better left as the author wrote it.
    const par = /^(\([^)]*\)\s*)([A-Za-z]+)\b/.exec(rest);
    // The word has to be one that MEASURES, exactly as in the 'x' case below.
    // Without that guard this reaches for whatever follows any bracket, and
    // The owner's Carbonara opens "This makes enough for 3 (skinny) or 2 (hungry)
    // people." — which doubles to "6 (skinny) ors 2 (hungry) people." It is
    // prose and never reaches the scaler, but being saved by where a line
    // happens to sit is not the same as being right.
    if (par && MEASURE.has(singularOf(par[2]!).toLowerCase())) {
      head = par[1]! + countWord(par[2]!, count) + rest.slice(par[0].length);
    }
    // '1 400g tin chopped tomatoes' — the 'x' line above with the 'x' left
    // out, which is how a tin is usually written down. The size shields the
    // counting word identically, and means the same thing: two of these are
    // two 400g tins, not two 800g ones.
    //
    // Without this the leading 1 AND the 400 both doubled — '2 800 g tin',
    // 1600g of tomatoes for a line that asked for 800. That is the very
    // four-times error the 'x' guard below was written against, reached
    // through the one spelling it does not cover. Of the four ways to write
    // this line, '1 x 400g tin', '1 (400g) tin' and '1 tin' were all right;
    // only the bare one was wrong, which is why it survived.
    //
    // `unit === ''` is what makes it safe to assume: it means no word stands
    // between the count and the size. '3 eggs 200g flour' has one, so it is
    // two separate amounts rather than a count and a size, and both of ITS
    // numbers still scale. The MEASURE test is the same conservatism as the
    // two branches above — without a container word to count, the line is
    // left as the author wrote it.
    // The size may carry a hyphen or a dot: '1 14.5-ounce can', '1 15oz. can'.
    const bare = /^([\d.,/]+\s*-?\s*[a-zA-Z]+\.?\s+)([A-Za-z]+)\b/.exec(rest);
    if (!par && bare && MEASURE.has(singularOf(bare[2]!).toLowerCase())) {
      head = bare[1]! + countWord(bare[2]!, count) + rest.slice(bare[0].length);
      sizeIsPerItem = true;
    }
  }

  let after = head;
  const dual = SECOND_MEASURE.exec(head);
  // '1 x 400g tin coconut milk' is NOT one amount written twice. The 400g is
  // the size of each tin, so doubling the line means two of those tins, not
  // two of a tin twice as big — scaling both gave '2 x 800 g', which is four
  // times what the recipe asked for and reads as though it were right. The
  // leading count is the only thing that moves.
  const perItem = unit.toLowerCase() === 'x' || sizeIsPerItem;
  if (dual && !perItem && knownUnit(dual[2]!)) {
    const v = qtyValue(dual[1]!);
    if (v !== null) {
      const scaledDual = v * factor;
      after = [qtyText(scaledDual), countWord(dual[2]!, scaledDual), (dual[3] ?? '').trim()]
        .filter((p) => p !== '')
        .join(' ');
    }
  }
  // '1 ½ cups (300 g) sugar' — with a KNOWN unit in front, the bracket
  // restates the same amount in a second measure and must move with it:
  // doubling gave '3 cups (300 g) sugar' off the owner's Basque cheesecake, a
  // line that contradicts itself. '1 (14 oz) can tomatoes' is the other
  // bracket — no unit in front, the size of each can — and holds still.
  if (unit !== '' && knownUnit(unit) && !PER_ITEM.has(singularOf(unitWord(unit) ?? unit.toLowerCase()).toLowerCase())) {
    after = after.replace(PAREN_DUAL, (mm, num: string, u2: string) => {
      const v = qtyValue(num);
      // 'fl oz' is two words and never takes a plural.
      if (/^fl/i.test(u2)) return v === null ? mm : `(${qtyText(v * factor)} ${u2})`;
      if (v === null || !knownUnit(u2)) return mm;
      return `(${qtyText(v * factor)} ${countWord(u2, v * factor)})`;
    });
  }
  // '1 tsp. Diamond Crystal or ½ tsp. Morton kosher salt' — the OR names an
  // alternative amount of the same thing, and scaling one side only hands
  // the cook a contradiction (also the owner's Basque cheesecake). Only when the
  // word after the number is a unit we know: '1 onion or 2 shallots' counts
  // things, not amounts, and stays as written.
  after = after.replace(OR_ALT, (mm, num: string, u2: string) => {
    const v = qtyValue(num);
    if (v === null || !knownUnit(u2)) return mm;
    return `or ${qtyText(v * factor)} ${countWord(u2, v * factor)}`;
  });
  return tidy([qty, word, after].filter((p) => p !== '').join(' ').trim());
}

/**
 * Scales the ingredients of one of OUR bodies and nothing else. The method is
 * left exactly as written — '- bake 20-25 minutes' is a time, not a yield,
 * and doubling it would ruin the dish rather than the arithmetic.
 */
export function scaleRecipeBody(body: string, factor: number): string {
  if (factor === 1) return body;
  let inIngredients = false;
  return body
    .split('\n')
    .map((raw) => {
      const t = raw.trim();
      if (/^\*\*.+\*\*$/.test(t)) {
        // A subheader ("**For the béchamel:**") subdivides the block it is
        // in rather than ending it — the rows after it still scale.
        if (!SUBHEAD_MARKER.test(t)) inIngredients = /^\*\*ingredients\*\*$/i.test(t);
        return raw;
      }
      if (!inIngredients || !raw.startsWith('- ')) return raw;
      return '- ' + scaleIngredient(raw.slice(2), factor);
    })
    .join('\n');
}

/**
 * A recipe from a web page's own structured data.
 *
 * Nearly every recipe site publishes schema.org/Recipe as JSON-LD, which
 * names the ingredients and the steps EXACTLY — no heuristics, no chatter,
 * no "this reminds me of my grandmother" preamble. That is why this path
 * exists beside the OCR one: when a site says what its recipe is, believe
 * it rather than guessing from pixels.
 *
 * The owner's rule for both paths, verbatim: ingredients and steps ONLY. The
 * description, the notes, the nutrition block and the author's story are
 * deliberately dropped.
 *
 * Takes HTML rather than a URL: fetching belongs to the app (it has the
 * network and the CORS story), parsing belongs here where it can be tested.
 */
export function recipeFromHtml(html: string): RecipeParts | null {
  for (const raw of jsonLdBlocks(html)) {
    // One malformed block must not lose the page, and a block the strict
    // parser refuses is often one the page plainly meant (lenientJson).
    const data = lenientJson(raw);
    if (data === undefined) continue;
    const node = findRecipeNode(data);
    if (!node) continue;
    const ingredients = asStrings(node.recipeIngredient ?? node.ingredients).map(parseIngredient).filter(Boolean);
    const steps = instructionStrings(node.recipeInstructions);
    if (ingredients.length === 0 && steps.length === 0) continue;
    const title = typeof node.name === 'string' ? decodeEntities(node.name).trim() : null;
    return { title: title || null, ingredients, steps, extra: [] };
  }
  // No JSON-LD recipe. The survey (MealMind/docs/RECIPE-URLS.md) found two
  // more shapes on pages that arrive fine: schema.org MICRODATA on the
  // element itself (Jetpack's recipe block, store sites), and plain
  // Ingredients/Directions headings over lists (Webflow, hand-built sites).
  // Then the recipe-card plugins' own markup, for a page whose JSON-LD was
  // stripped or broken (WP Recipe Maker, Tasty Recipes, Mediavine Create —
  // between them most food blogs).
  return recipeFromMicrodata(html) ?? recipeFromPluginCard(html) ?? recipeFromHeadedLists(html);
}

/**
 * Every <script type="application/ld+json"> body on the page.
 *
 * The attribute may be UNQUOTED: minified WordPress pages (Yoast's
 * yoast-schema-graph on loveandlemons.com, 2026-11-29) write
 * type=application/ld+json, which is valid HTML and was invisible here.
 */
function jsonLdBlocks(html: string): string[] {
  const out: string[] = [];
  const re = /<script\b[^>]*?\btype\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) out.push(m[1]!.trim());
  return out;
}

/**
 * JSON.parse, then the repairs a page plainly meant: an HTML comment or CDATA
 * wrapper, raw newlines and tabs inside strings (inspiredtaste.net's recipe
 * block, 2026-11-29), and trailing commas. undefined when even that fails.
 */
export function lenientJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    /* repaired below */
  }
  let src = raw.trim()
    .replace(/^(?:<!--|\/\/\s*<!\[CDATA\[|<!\[CDATA\[)\s*/, '')
    .replace(/\s*(?:-->|\/\/\s*\]\]>|\]\]>)$/, '');
  let out = '';
  let inStr = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (inStr) {
      if (c === '\\') { out += c + (src[i + 1] ?? ''); i++; continue; }
      if (c === '"') { inStr = false; out += c; continue; }
      const code = c.charCodeAt(0);
      if (code < 0x20) { out += c === '\n' ? '\\n' : c === '\t' ? '\\t' : c === '\r' ? '\\r' : ' '; continue; }
      out += c;
      continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === ',') {
      let j = i + 1;
      while (j < src.length && /\s/.test(src[j]!)) j++;
      if (src[j] === '}' || src[j] === ']') continue; // a trailing comma
    }
    out += c;
  }
  src = out;
  try {
    return JSON.parse(src);
  } catch {
    return undefined;
  }
}

type LdNode = Record<string, unknown> & { recipeIngredient?: unknown; ingredients?: unknown; recipeInstructions?: unknown; name?: unknown };

/** 'Recipe', 'https://schema.org/Recipe', 'schema:Recipe', or an array holding one. */
function isRecipeType(t: unknown): boolean {
  const one = (x: unknown) => typeof x === 'string' && /^(?:https?:\/\/schema\.org\/|schema:)?recipe$/i.test(x.trim());
  return Array.isArray(t) ? t.some(one) : one(t);
}

/** The Recipe node, wherever it hides: bare, in @graph, in an array, or as a page's mainEntity. */
function findRecipeNode(data: unknown, depth = 0): LdNode | null {
  if (depth > 8) return null;
  if (Array.isArray(data)) {
    for (const d of data) {
      const found = findRecipeNode(d, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const o = data as LdNode;
  if (isRecipeType(o['@type'])) return o;
  return findRecipeNode(o['@graph'], depth + 1) ?? findRecipeNode(o.mainEntity, depth + 1);
}

/* ── Pages without JSON-LD ────────────────────────────────────────────────
 * Rough HTML reading, enough for the two shapes the survey met. Regexes, not
 * a DOM: mind-core runs in Hermes, Node and the browser alike, and none of
 * these pages needs more than "the element that starts here, to its close".
 */

/** The inner HTML of the element whose opening tag starts at `at`, matched to its own close by counting that tag name. */
function elementAt(html: string, at: number): string {
  const open = /^<([a-zA-Z][\w-]*)[^>]*>/.exec(html.slice(at));
  if (!open) return '';
  const name = open[1]!.toLowerCase();
  if (/^(meta|link|img|br|hr|input)$/.test(name) || open[0].endsWith('/>')) return '';
  const start = at + open[0].length;
  const re = new RegExp(`<(/?)${name}\\b[^>]*>`, 'gi');
  re.lastIndex = start;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, m.index);
  }
  return html.slice(start, start + 20000);
}

/** Markup to lines of text: block boundaries become newlines, everything else a space. */
function htmlLines(fragment: string, markHeadings = false): string[] {
  return fragment
    .replace(/<(script|style|noscript|svg|template|button|form|select)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<h[1-6]\b[^>]*>/gi, markHeadings ? '\n\u0001' : '\n')
    .replace(/<\/?(?:p|div|li|ul|ol|h[1-6]|br|tr|td|section|article|header|footer|aside|nav|table|dt|dd|figure|figcaption|blockquote)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .split('\n')
    .map((l) => decodeEntities(l).trim())
    .filter((l) => l !== '');
}

const tagText = (fragment: string) => decodeEntities(fragment.replace(/<[^>]+>/g, ' ')).trim();

/**
 * The text an itemprop carries: its content attribute (meta) or its element's
 * text. RDFa's property="recipeIngredient" (or "schema:recipeIngredient")
 * names the same schema.org property and is read the same way.
 */
function itempropTexts(html: string, props: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<[a-zA-Z][^>]*\\b(?:itemprop|property)=["']?(?:schema:|https?://schema\\.org/)?(?:${props})["']?[^>]*>`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const content = /\bcontent=(?:"([^"]*)"|'([^']*)')/i.exec(m[0]);
    const t = content ? decodeEntities(content[1] ?? content[2] ?? '').trim() : tagText(elementAt(html, m.index));
    if (t) out.push(t);
  }
  return out;
}

/**
 * schema.org/Recipe as MICRODATA: itemprop="recipeIngredient" on each row,
 * itemprop="recipeInstructions" on the method (one block, or one per step),
 * itemprop="name" for the title. Jetpack's recipe block marks its method
 * with the h-recipe class e-instructions instead, read the same way.
 */
function recipeFromMicrodata(html: string): RecipeParts | null {
  const micro = html.search(/\bitemtype=["']?https?:\/\/schema\.org\/Recipe\b/i);
  // RDFa: typeof="Recipe" under vocab="https://schema.org/", or typeof="schema:Recipe".
  const rdfa = html.search(/\btypeof=["']?(?:schema:|https?:\/\/schema\.org\/)?Recipe\b/i);
  const scope = micro >= 0 ? micro : rdfa;
  const hscope = html.search(/class=["'][^"']*\bh-recipe\b/);
  const from = scope >= 0 ? scope : hscope;
  if (from < 0) return null;
  const tagStart = Math.max(0, html.lastIndexOf('<', from));
  // The recipe's OWN element, so a second recipe or a related-recipe card
  // further down the page does not merge into this one. A scope whose element
  // does not close (broken markup) falls back to the rest of the page.
  const own = /^<[^>]*>/.exec(html.slice(tagStart))?.[0] ?? '';
  const bounded = own + elementAt(html, tagStart);
  const read = (page: string) => {
    let rows = itempropTexts(page, 'recipeIngredient|ingredients');
    if (rows.length === 0) rows = classTexts(page, 'p-ingredient');
    return rows.map(parseIngredient).filter(Boolean);
  };
  let page = bounded;
  let ingredients = read(page);
  if (ingredients.length < 2) {
    page = html.slice(tagStart);
    ingredients = read(page);
  }
  if (ingredients.length < 2) return null;
  const steps: string[] = [];
  const stepBlocks: string[] = [];
  const re = /<[a-zA-Z][^>]*(?:\b(?:itemprop|property)=["']?(?:schema:)?recipeInstructions["']?|class=["'][^"']*\be-instructions\b[^"']*["'])[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(page)) !== null) {
    const content = /\bcontent=(?:"([^"]*)"|'([^']*)')/i.exec(m[0]);
    stepBlocks.push(content ? content[1] ?? content[2] ?? '' : elementAt(page, m.index));
  }
  for (const block of stepBlocks) {
    const items = [...block.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((x) => tagText(x[1]!)).filter(Boolean);
    steps.push(...(items.length ? items : htmlLines(block)));
  }
  // The recipe's name, not its author's (author > Person > name) or a
  // nutrition or review block's: names inside a nested scope are not it.
  const name = itempropTexts(own + withoutNestedScopes(page.slice(own.length)), 'name')[0] ?? null;
  return { title: name, ingredients, steps: steps.filter((s) => s.length > 1), extra: [] };
}

/** Markup with every nested microdata or RDFa scope (itemscope, typeof=) cut out, whole. */
function withoutNestedScopes(html: string): string {
  let out = '';
  let at = 0;
  const re = /<[a-zA-Z][\w-]*\b[^>]*\b(?:itemscope|typeof=)[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    if (m.index < at) continue;
    out += html.slice(at, m.index);
    const inner = elementAt(html, m.index);
    at = m.index + m[0].length + inner.length;
    // Past the closing tag too, when there is one right there.
    const close = /^<\/[a-zA-Z][\w-]*\s*>/.exec(html.slice(at));
    if (close) at += close[0].length;
    re.lastIndex = at;
  }
  return out + html.slice(at);
}

function classTexts(html: string, cls: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<[a-zA-Z][^>]*class=["'][^"']*\\b${cls}\\b[^"']*["'][^>]*>`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const t = tagText(elementAt(html, m.index));
    if (t) out.push(t);
  }
  return out;
}

/** Elements whose class list holds exactly the token `cls` (not `cls-amount`): each one's inner HTML. */
function classBlocks(html: string, cls: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<[a-zA-Z][^>]*\\bclass=["']?(?:[^"'>]*\\s)?${cls}(?=[\\s"'>])[^>]*>`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) out.push(elementAt(html, m.index));
  return out;
}

/** The list items inside `blocks`, as text; a block with no <li> counts as its lines. */
function itemsIn(blocks: string[]): string[] {
  return blocks.flatMap((b) => {
    const li = [...b.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((x) => tagText(x[1]!)).filter(Boolean);
    return li.length ? li : htmlLines(b);
  });
}

/**
 * The three recipe-card plugins most food blogs use, read from their markup:
 * each puts its ingredients and its method in containers with a fixed class.
 * They emit JSON-LD too, which wins when it is there; this is for the page
 * whose block a theme or an optimiser dropped or broke.
 */
const PLUGIN_CARDS: { title: string; ingredients: string; steps: string }[] = [
  { title: 'wprm-recipe-name', ingredients: 'wprm-recipe-ingredients', steps: 'wprm-recipe-instructions' },
  { title: 'tasty-recipes-title', ingredients: 'tasty-recipes-ingredients', steps: 'tasty-recipes-instructions' },
  { title: 'mv-create-title', ingredients: 'mv-create-ingredients', steps: 'mv-create-instructions' },
];

function recipeFromPluginCard(html: string): RecipeParts | null {
  for (const card of PLUGIN_CARDS) {
    const ingredients = itemsIn(classBlocks(html, card.ingredients)).filter((l) => !ING_HEAD.test(l)).map(parseIngredient).filter(Boolean);
    if (ingredients.length < 2) continue;
    const steps = itemsIn(classBlocks(html, card.steps)).filter((l) => !DIR_HEAD.test(l) && l.length > 1);
    if (steps.length === 0) continue;
    const title = classBlocks(html, card.title).map(tagText).find(Boolean) ?? pageTitle(html);
    return { title, ingredients, steps, extra: [] };
  }
  return null;
}

const ING_HEAD = /^ingredients?\s*:?$/i;
const DIR_HEAD = /^(directions?|instructions?|method|steps|preparation|how to make it)\s*:?$/i;
/** Page furniture that follows a method with no heading of its own to stop at. */
const FURNITURE = /^(subscribe\b|sign up\b|join (our|the|my)\b|get (the|our|my) (free )?(newsletter|recipes)|(our |the )?newsletter\b|follow (us|me)\b|share (this|on)\b|pin (it|this)\b|privacy policy|terms (of|and)\b|cookie (policy|settings)|copyright\b|©|all rights reserved|about (us|me)$|contact( us)?$|back to top$)/i;
/** The most method lines a headed page gives when nothing ends the method sooner. */
const HEADED_MAX_STEPS = 40;
const STOP_HEAD = /^(notes?|nutrition(?: facts| information)?|comments?|reviews?|related( recipes)?|you may also like|more recipes|share this|leave a (comment|reply))\s*:?$/i;

/**
 * The last resort: a page with an "Ingredients" heading and, after it, a
 * "Directions"/"Method" heading — joshuaweissman.com's Webflow pages are
 * exactly this, 2026-11-29. The text between them goes through the same
 * reader the photo import and Paste text use, and counts only when it reads
 * as a recipe: two ingredients and a step at least. A page that merely
 * MENTIONS ingredients in prose has no such headings and is left alone.
 */
function recipeFromHeadedLists(html: string): RecipeParts | null {
  const body = html.replace(/^[\s\S]*?<body\b[^>]*>/i, '');
  // Real headings (<h1>–<h6>) are marked so the method can end at the next
  // one ("Comments & Ratings"), not run on into the page's furniture.
  const marked = htmlLines(body, true);
  const isHead = (l: string) => l.startsWith('\u0001');
  const lines = marked.map((l) => l.replace(/^\u0001\s*/, ''));
  const ing = lines.findIndex((l) => ING_HEAD.test(l));
  if (ing < 0) return null;
  const dir = lines.findIndex((l, i) => i > ing && DIR_HEAD.test(l));
  if (dir < 0) return null;
  // The method ends at the next real heading or stop word, else at the
  // page's furniture (a newsletter box, share links, the footer), else after
  // HEADED_MAX_STEPS lines: never the rest of the page.
  let end = lines.findIndex((l, i) => i > dir && (STOP_HEAD.test(l) || FURNITURE.test(l) || (isHead(marked[i]!) && !/:$/.test(l))));
  if (end < 0 || end > dir + 1 + HEADED_MAX_STEPS) end = Math.min(lines.length, dir + 1 + HEADED_MAX_STEPS);
  const slice = ['Ingredients', ...lines.slice(ing + 1, dir), 'Directions', ...lines.slice(dir + 1, end)];
  const parts = recipeFromPages([slice.join('\n')], { joinWrapped: false });
  if (parts.ingredients.length < 2 || parts.steps.length < 1) return null;
  return { title: pageTitle(html), ingredients: parts.ingredients, steps: parts.steps, extra: [] };
}

/** The page's own name for itself: og:title, else <title>, less a trailing " | Site" or " - Site". */
function pageTitle(html: string): string | null {
  const og = /<meta[^>]+property=["']og:title["'][^>]*content=(?:"([^"]*)"|'([^']*)')/i.exec(html) ??
    /<meta[^>]+content=(?:"([^"]*)"|'([^']*)')[^>]*property=["']og:title["']/i.exec(html);
  const t = og ? decodeEntities(og[1] ?? og[2] ?? '') : tagText(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '');
  return t.replace(/\s+[|–—-]\s+[^|–—-]*$/, '').replace(/\s+\|.*$/, '').trim() || null;
}

function asStrings(v: unknown): string[] {
  if (typeof v === 'string') return [decodeEntities(v).trim()].filter(Boolean);
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => (typeof x === 'string' ? [decodeEntities(x).trim()] : [])).filter(Boolean);
}

/**
 * Instructions come three ways in the wild: plain strings, HowToStep objects
 * with a `text`, and HowToSection objects wrapping their own itemListElement.
 * A section's name ("For the sauce") used to be dropped — "a heading is not
 * a step" — but subheaders exist now (the owner, 2026-08-19), so it arrives as
 * one: colon and all, the shape isSubheader knows.
 */
function instructionStrings(v: unknown): string[] {
  if (typeof v === 'string') {
    // Some sites hand over one blob with markup or newlines in it.
    //
    // SPLIT BEFORE DECODING. decodeEntities collapses runs of whitespace —
    // including the newlines this puts in for each tag — so decoding first
    // turned a three-step blob into a single line, silently. The steps were
    // not lost, they were welded together, which is worse: it looks like a
    // recipe with one very long instruction.
    return v
      .replace(/<[^>]+>/g, '\n')
      .split('\n')
      .map((l) => decodeEntities(l).trim())
      .filter((l) => l.length > 1);
  }
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    if (typeof x === 'string') return [decodeEntities(x).trim()];
    if (!x || typeof x !== 'object') return [];
    const o = x as Record<string, unknown>;
    if (o.itemListElement) {
      const inner = instructionStrings(o.itemListElement);
      const name = typeof o.name === 'string' ? decodeEntities(o.name).trim() : '';
      return name !== '' && inner.length ? [name.replace(/:*$/, ':'), ...inner] : inner;
    }
    const t = o.text ?? o.name;
    return typeof t === 'string' ? [decodeEntities(t).trim()] : [];
  }).filter((s) => s.length > 1);
}

/**
 * JSON-LD carries HTML entities through; a fraction must survive them.
 *
 * The named list is deliberately short — the ones a MEASUREMENT meets. Any
 * other named entity ('&eacute;', '&mdash;', '&deg;') is left as written,
 * which is visible but harmless, and a full table is not worth carrying for
 * pages that overwhelmingly serve UTF-8 already.
 *
 * The numeric branch is TOTAL, and that is not tidiness. `String.fromCodePoint`
 * THROWS on anything outside 0..0x10FFFF, and on the NaN that a malformed
 * '&#abc;' parses to — so one bad character anywhere on a fetched page threw a
 * RangeError out of the whole parse. RecipeEditor catches it, which is why the
 * app did not fall over; what the owner got instead was the entire recipe refused
 * with "Invalid code point 1114112" written across the import box. This reads
 * arbitrary pages from a URL somebody typed, so malformed input is the normal
 * case rather than the exception, and an unreadable entity is not worth the
 * recipe. Anything it cannot turn into a character it leaves exactly as it
 * found it.
 *
 * NUL is refused with them: '&#0;' produced a real \0 in the note body, which
 * is not a character anyone typed and makes the record awkward everywhere
 * downstream.
 */
function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;|&rsquo;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&frac12;/g, '½').replace(/&frac14;/g, '¼').replace(/&frac34;/g, '¾')
    .replace(/&#x?([0-9a-f]+);/gi, (m, code) => {
      const n = parseInt(code, /^&#x/i.test(m) ? 16 : 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    })
    .replace(/\s+/g, ' ');
}

/* ── First order for a fresh list ─────────────────────────────────────────
 * The owner, 2026-08-19: "always bring unitless ingredients to the bottom of the
 * list, and try to group dry then wet then remaining" — and, minutes later,
 * the boundary: "always respect manual ordering, this is just when things
 * are first added or created." So this runs ONCE, on what an import hands
 * over (a photograph's OCR, a page's JSON-LD), and never on a list a person
 * has since touched — the editor's drags and the saved body are the order.
 */

// The words that class an ingredient, matched against the NAME's last words
// first — the noun that heads '1 cup milk chocolate chips' is 'chips', and
// walking from the end is what keeps the 'milk' in it from calling it wet.
const DRY_WORDS = new Set([
  'flour', 'sugar', 'salt', 'pepper', 'powder', 'soda', 'cocoa', 'oat',
  'oatmeal', 'cornstarch', 'cornflour', 'semolina', 'breadcrumb', 'panko',
  'yeast', 'cinnamon', 'nutmeg', 'paprika', 'cumin', 'turmeric', 'oregano',
  'spice', 'rice', 'pasta', 'spaghetti', 'macaroni', 'noodle', 'lentil',
  'chickpea', 'flake', 'seed', 'sesame', 'almond', 'walnut', 'pecan', 'nut',
  'chip', 'polenta', 'couscous', 'quinoa', 'fenugreek', 'cardamom',
  'coriander', 'saffron',
]);
const WET_WORDS = new Set([
  'water', 'milk', 'buttermilk', 'cream', 'butter', 'margarine', 'oil',
  'egg', 'honey', 'syrup', 'molasses', 'vinegar', 'juice', 'wine', 'beer',
  'stock', 'broth', 'yogurt', 'yoghurt', 'sauce', 'extract', 'vanilla',
  'paste', 'puree', 'ketchup', 'mayonnaise', 'tahini',
]);

/** dry 0 · wet 1 · remaining 2 · unitless 3 — the sort key of one row. */
function ingredientClass(row: string): 0 | 1 | 2 | 3 {
  const p = ingredientParts(row);
  if (p.qty === null) return 3; // 'a pinch of salt', 'salt to taste' sink
  const words = p.name.toLowerCase().split(/[^a-zà-ÿ]+/).filter(Boolean);
  for (let i = words.length - 1; i >= 0; i--) {
    const w = singularOf(words[i]!);
    if (DRY_WORDS.has(w)) return 0;
    if (WET_WORDS.has(w)) return 1;
  }
  return 2;
}

/**
 * A fresh list's first order: dry, wet, the rest, unitless — STABLE within
 * each class, so two cups of flour stay in the order the card gave them.
 * Subheaders fence the sort: each group orders within itself and the
 * headers keep their places.
 */
export function orderIngredients(rows: string[]): string[] {
  const out: string[] = [];
  let seg: { r: string; i: number; c: number }[] = [];
  const flush = () => {
    out.push(...seg.sort((a, b) => a.c - b.c || a.i - b.i).map((x) => x.r));
    seg = [];
  };
  for (const r of rows) {
    if (isSubheader(r)) {
      flush();
      out.push(r);
    } else {
      seg.push({ r, i: seg.length, c: ingredientClass(r) });
    }
  }
  flush();
  return out;
}
