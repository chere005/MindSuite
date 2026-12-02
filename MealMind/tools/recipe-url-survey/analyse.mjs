// Recipe-link survey, parse half. Reads what fetch.php saved, runs the SHIPPED parser (recipeFromHtml from
// packages/mind-core) over every body, names why each failure failed, and measures what candidate parser
// changes would add. Prints JSON; --md prints the tables RECIPE-URLS.md carries.
//
//   node analyse.mjs <outdir> [--md] [--label NAME]
//
// The candidate extractors below are measuring sticks, not the fix: they are deliberately rough so the survey
// can say "this markup appears on N pages that fail today" before anyone builds it properly in recipe.ts.
import { registerHooks } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// mind-core imports siblings without an extension (bundler style); node needs one.
registerHooks({
  resolve(spec, ctx, next) {
    if (/^\.\.?\//.test(spec) && !/\.[cm]?[jt]s$/.test(spec)) {
      try { return next(spec + '.ts', ctx); } catch { /* fall through */ }
    }
    return next(spec, ctx);
  },
});
const here = dirname(fileURLToPath(import.meta.url));
// --parser <recipe.ts> measures another parser (e.g. main's, extracted with git archive) on the same bodies.
const pArg = process.argv.indexOf('--parser');
const parserPath = pArg > 0 ? process.argv[pArg + 1] : join(here, '../../../packages/mind-core/src/recipe.ts');
const { recipeFromHtml } = await import(pathToFileURL(parserPath).href);

const args = process.argv.slice(2);
const outdir = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--parser' && args[i - 1] !== '--label');
const md = args.includes('--md');
if (!outdir) { console.error('usage: node analyse.mjs <outdir> [--md]'); process.exit(2); }
const corpus = JSON.parse(readFileSync(join(here, 'corpus.json'), 'utf8'));
const ids = new Set(corpus.map((c) => c.id));
// Rows for URLs since dropped from the corpus (dead links replaced) are not counted.
const rows = readFileSync(join(outdir, 'results.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => ids.has(r.id));

const read = (p) => (existsSync(p + '.gz') ? gunzipSync(readFileSync(p + '.gz')).toString('utf8') : existsSync(p) ? readFileSync(p, 'utf8') : '');

/** What stopped the fetch, from status, headers and body. '' when a page arrived. */
export function blockSignature(r, hdr, body) {
  const h = hdr.toLowerCase();
  // v0 is fetch_url(), whose error is a sentence for every non-2xx too; only status 0 is a transport failure.
  if (r.error && !r.status) return /^28 |timed out|took too long/i.test(r.error) ? 'timeout' : 'network error';
  if (r.status === 402 && /people\.inc|contentlicensing/i.test(body)) return 'People Inc 402';
  if (/cf-mitigated:\s*challenge/.test(h) || /challenges\.cloudflare\.com|<title>just a moment/i.test(body)) return 'Cloudflare challenge';
  if (/sorry, you have been blocked|attention required! \| cloudflare|cf-error-details/i.test(body)) return 'Cloudflare block';
  if (/captcha-delivery\.com|x-datadome|datadome/i.test(h + body.slice(0, 4000))) return 'DataDome';
  if (/px-captcha|perimeterx|_pxhd|_pxvid/i.test(h + body.slice(0, 4000))) return 'PerimeterX';
  if (/x-vercel-mitigated|vercel security checkpoint/i.test(h + body.slice(0, 4000))) return 'Vercel challenge';
  if (/_incapsula_resource|incap_ses/i.test(h + body.slice(0, 4000))) return 'Imperva';
  if (/server:\s*akamaighost/.test(h) && r.status >= 400) return 'Akamai';
  if (/sucuri/i.test(h) && r.status >= 400) return 'Sucuri';
  if (r.status === 429) return '429 rate limit';
  if (r.status === 404 || r.status === 410) return `${r.status} gone`;
  if (r.status === 403 || r.status === 401) return `${r.status} other`;
  if (r.status >= 500) return `${r.status} server`;
  if (!r.ok) return `status ${r.status}`;
  return '';
}

// ---- candidate parser measures -------------------------------------------------------------------------------
const stripTags = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ').trim();
function ldBlocks(html, { noscript = true } = {}) {
  const out = [];
  const re = /<script[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) out.push(m[1].trim());
  return noscript ? out : out;
}
/** JSON the strict parser refuses but a page meant: CDATA/comment wrappers, raw control characters in strings,
 *  trailing commas. */
function lenientParse(raw) {
  let s = raw.replace(/^\s*(<!--|\/\/\s*<!\[CDATA\[|<!\[CDATA\[)/, '').replace(/(-->|\/\/\s*\]\]>|\]\]>)\s*$/, '');
  s = s.replace(/"(?:[^"\\]|\\.)*"/gs, (str) => str.replace(/[\u0000-\u001f]/g, (c) => (c === '\n' ? '\\n' : c === '\t' ? '\\t' : ' ')));
  s = s.replace(/,\s*([}\]])/g, '$1');
  try { return JSON.parse(s); } catch { return undefined; }
}
const isRecipeType = (t) => (Array.isArray(t) ? t : [t]).some((x) => typeof x === 'string' && /^(https?:\/\/schema\.org\/)?recipe$/i.test(x));
/** A Recipe node anywhere: mainEntity, nested objects, case or URL-form types. */
function deepRecipe(d, depth = 0) {
  if (!d || typeof d !== 'object' || depth > 12) return null;
  if (Array.isArray(d)) { for (const x of d) { const f = deepRecipe(x, depth + 1); if (f) return f; } return null; }
  if (isRecipeType(d['@type']) && (d.recipeIngredient || d.ingredients || d.recipeInstructions)) return d;
  for (const v of Object.values(d)) { const f = deepRecipe(v, depth + 1); if (f) return f; }
  return null;
}
function listBy(html, re) {
  const out = []; let m;
  while ((m = re.exec(html))) { const t = stripTags(m[1]); if (t) out.push(t); }
  return out;
}
const candidates = {
  'JSON-LD needs lenient JSON': (html) => {
    for (const b of ldBlocks(html)) { try { JSON.parse(b); continue; } catch { /* only the ones strict refuses */ } const d = lenientParse(b); if (deepRecipe(d)) return true; }
    return false;
  },
  'JSON-LD missed (unquoted type= or deeper node)': (html) => ldBlocks(html).some((b) => { try { return !!deepRecipe(JSON.parse(b)); } catch { return false; } }),
  'Recipe in __NEXT_DATA__/app state': (html) => {
    const m = html.match(/<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i) || html.match(/window\.__(?:INITIAL|PRELOADED)_STATE__\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
    if (!m) return false; try { return !!deepRecipe(JSON.parse(m[1])); } catch { return false; }
  },
  'microdata itemprop=recipeIngredient': (html) => listBy(html, /<[^>]+itemprop=["'](?:recipeIngredient|ingredients)["'][^>]*>([\s\S]*?)<\/(?:li|span|p|div)>/gi).length >= 2,
  'h-recipe microformat': (html) => /class=["'][^"']*\bh-recipe\b/.test(html) && /\bp-ingredient\b/.test(html),
  'WPRM markup': (html) => listBy(html, /class=["'][^"']*wprm-recipe-ingredient\b[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi).length >= 2,
  'Tasty Recipes markup': (html) => /tasty-recipes-ingredients/.test(html),
  'Mediavine Create markup': (html) => /mv-create-ingredients/.test(html),
  'headed lists only': (html) => /<h[2-4][^>]*>\s*(?:<[^>]+>\s*)*ingredients?\s*(?:<[^>]+>\s*)*<\/h[2-4]>[\s\S]{0,400}?<(?:ul|ol)/i.test(html),
};
/** Why HTML arrived and the shipped parser still found nothing. */
function parseDiagnosis(html) {
  const blocks = ldBlocks(html);
  const bad = blocks.filter((b) => { try { JSON.parse(b); return false; } catch { return true; } }).length;
  const hits = Object.entries(candidates).filter(([, f]) => { try { return f(html); } catch { return false; } }).map(([k]) => k);
  const text = stripTags(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '')).length;
  let cause;
  if (hits.length) cause = hits[0];
  else if (/consent|cookie(?:s)? (?:policy|settings)|we value your privacy/i.test(html) && text < 3000) cause = 'consent wall';
  else if (text < 1500) cause = 'JS-only shell';
  else if (/recipeIngredient/.test(html)) cause = 'recipeIngredient present, unparsed';
  else cause = 'no recipe markup (prose only)';
  return { cause, hits, ldBlocks: blocks.length, ldInvalid: bad, textChars: text };
}

/** A WordPress REST answer is JSON: the Yoast schema graph and the rendered post, as a page the parser reads. */
function asHtml(body) {
  const t = body.trimStart();
  if (!(t.startsWith('[') || t.startsWith('{'))) return body;
  try {
    const d = JSON.parse(t);
    const post = Array.isArray(d) ? d[0] : d;
    if (!post) return '';
    const schema = post.yoast_head_json?.schema ? `<script type="application/ld+json">${JSON.stringify(post.yoast_head_json.schema)}</script>` : '';
    const content = post.content?.rendered ?? (typeof post.payload === 'object' ? `<script type="application/ld+json">${JSON.stringify(post.payload)}</script>` : '');
    return `<html>${schema}${content}</html>`;
  } catch { return body; }
}

function parse(html) {
  try { return recipeFromHtml(html); } catch (e) { return { error: String(e) }; }
}

// ---- per row ---------------------------------------------------------------------------------------------------
const results = rows.map((r) => {
  const dir = join(outdir, r.variant);
  const name = r.variant === 'fb' ? `${r.id}.${r.kind}` : r.id;
  const body = read(join(dir, name + '.body'));
  const hdr = read(join(dir, name + '.hdr'));
  // A 2xx page the shipped parser reads is a success whatever else it carries: nytimes ships the DataDome tag and
  // many WordPress blogs a Turnstile comment widget on pages that answer normally, so body signatures only name
  // a block when the page did NOT parse.
  let recipe = null, diag = null;
  const html = asHtml(body);
  if (r.ok) {
    const p = parse(html);
    if (p && !p.error && (p.ingredients.length || p.steps.length)) recipe = { title: p.title, ing: p.ingredients.length, steps: p.steps.length };
  }
  const block = recipe ? '' : blockSignature(r, hdr, body);
  if (!recipe && !block) diag = parseDiagnosis(html);
  return { ...r, block, recipe, diag, blockedButParses: false };
});

const variants = ['v0', 'v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'ns'].filter((v) => rows.some((r) => r.variant === v)); // ns = URLSession (urlsession.swift)
const byVariant = Object.fromEntries(variants.map((v) => [v, results.filter((r) => r.variant === v)]));
const summary = Object.fromEntries(variants.filter((v) => byVariant[v].length).map((v) => {
  const rs = byVariant[v];
  return [v, { urls: rs.length, fetched: rs.filter((r) => !r.block).length, recipe: rs.filter((r) => r.recipe).length,
    medianMs: rs.map((r) => r.ms).sort((a, b) => a - b)[rs.length >> 1] }];
}));
const count = (xs) => Object.entries(xs.reduce((a, k) => ((a[k] = (a[k] || 0) + 1), a), {})).sort((a, b) => b[1] - a[1]);
const causeOf = (r) => (r.recipe ? 'ok' : r.block || `parse: ${r.diag?.cause}`);
const causes = Object.fromEntries(variants.filter((v) => byVariant[v].length).map((v) => [v, count(byVariant[v].map(causeOf))]));

// Fallbacks: which alternatives produced a recipe for URLs the best plain variant missed.
const best = variants.includes('v7') ? 'v7' : variants.includes('v2') ? 'v2' : variants[0]; // v7 = what this branch ships
const missed = new Set(byVariant[best].filter((r) => !r.recipe).map((r) => r.id));
const fb = results.filter((r) => r.variant === 'fb');
const fbWins = {};
for (const r of fb) if (missed.has(r.id) && r.recipe) (fbWins[r.kind] ||= new Set()).add(r.id);
const fbRescued = new Set(Object.values(fbWins).flatMap((s) => [...s]));

// Candidate parser measures over pages that arrived but did not parse (any variant, one per URL).
const parseFails = new Map();
for (const r of results) if (r.variant !== 'fb' && r.diag && !parseFails.has(r.id)) parseFails.set(r.id, r.diag);
const candidateHits = count([...parseFails.values()].flatMap((d) => d.hits));

const perUrl = corpus.map((c) => {
  const cells = Object.fromEntries(variants.map((v) => { const r = byVariant[v].find((x) => x.id === c.id); return [v, r ? causeOf(r) : '-']; }));
  const okRow = variants.map((v) => byVariant[v].find((x) => x.id === c.id)).find((r) => r?.recipe);
  const v0 = byVariant.v0?.find((x) => x.id === c.id);   // a run without the plain v0 fetch (only ns, say) has no v0 rows
  return { id: c.id, url: c.url, v0status: v0?.status ?? 0, cells, title: okRow?.recipe.title ?? null,
    ing: okRow?.recipe.ing ?? 0, steps: okRow?.recipe.steps ?? 0, rescuedBy: Object.entries(fbWins).filter(([, s]) => s.has(c.id)).map(([k]) => k) };
});

const blockedButParses = [...new Set(results.filter((r) => r.blockedButParses).map((r) => `${r.id}@${r.variant}`))];
const out = { summary, blockedButParses, causes, fallback: { missedByBest: missed.size, rescued: fbRescued.size, byKind: Object.fromEntries(Object.entries(fbWins).map(([k, s]) => [k, [...s]])) },
  parseFailures: Object.fromEntries(parseFails), candidateHits, perUrl };

if (!md) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }
const lines = [];
lines.push('| variant | fetched | recipe | median ms |', '|---|---:|---:|---:|');
for (const [v, s] of Object.entries(summary)) lines.push(`| ${v} | ${s.fetched}/${s.urls} | ${s.recipe}/${s.urls} | ${s.medianMs} |`);
lines.push('', '| cause (v0) | URLs |', '|---|---:|');
for (const [k, n] of causes.v0 ?? []) lines.push(`| ${k} | ${n} |`);
const cols = variants.filter((v) => ['v0', 'v2', 'v3', 'v7', 'ns'].includes(v));
lines.push('', `| URL | ${cols.join(' | ')} | title, ingredients/steps |`, `|---|${cols.map(() => '---|').join('')}---|`);
for (const u of perUrl) lines.push(`| [${u.id}](${u.url}) | ${cols.map((v) => u.cells[v]).join(' | ')} | ${u.title ? `${u.title.replace(/\|/g, '/')} ${u.ing}/${u.steps}` : ''} |`);
console.log(lines.join('\n'));
