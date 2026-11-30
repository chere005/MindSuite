// Recipe-link survey, Internet Archive half, parse step: runs the shipped parser (recipeFromHtml) over the copies
// archive.php saved and says how many links the archive fallback reads, overall and among the links the live readers
// left unread.
//
//   node archive-analyse.mjs <outdir> [--failed id,id,...]
import { registerHooks } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

registerHooks({
  resolve(spec, ctx, next) {
    if (/^\.\.?\//.test(spec) && !/\.[cm]?[jt]s$/.test(spec)) {
      try { return next(spec + '.ts', ctx); } catch { /* fall through */ }
    }
    return next(spec, ctx);
  },
});
const here = dirname(fileURLToPath(import.meta.url));
const { recipeFromHtml } = await import(pathToFileURL(join(here, '../../../packages/mind-core/src/recipe.ts')).href);
const outdir = process.argv[2];
if (!outdir) { console.error('usage: node archive-analyse.mjs <outdir> [--failed id,id]'); process.exit(2); }
const fArg = process.argv.indexOf('--failed');
const failed = new Set(fArg > 0 ? process.argv[fArg + 1].split(',') : []);
const corpus = JSON.parse(readFileSync(join(here, 'corpus.json'), 'utf8'));
const rows = new Map(readFileSync(join(outdir, 'archive.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.id, r]));
const out = [];
for (const c of corpus) {
  const r = rows.get(c.id);
  const p = join(outdir, 'archive', `${c.id}.html.gz`);
  const parts = existsSync(p) ? recipeFromHtml(gunzipSync(readFileSync(p)).toString('utf8')) : null;
  out.push({ id: c.id, copy: r?.ok ?? false, date: r?.date ?? null, error: r?.error ?? 'not run', ms: r?.ms ?? null,
    read: parts ? `${parts.title || '(untitled)'} ${parts.ingredients.length}/${parts.steps.length}` : null, failedLive: failed.has(c.id) });
}
const n = (f) => out.filter(f).length;
console.log(JSON.stringify({
  links: out.length,
  withCopy: n((o) => o.copy),
  recipeFromCopy: n((o) => o.read),
  failedLive: failed.size,
  rescued: out.filter((o) => o.failedLive && o.read).map((o) => `${o.id} (${o.date}: ${o.read})`),
  notRescued: out.filter((o) => o.failedLive && !o.read).map((o) => `${o.id}: ${o.copy ? 'copy has no recipe' : o.error}`),
  medianMs: out.map((o) => o.ms).filter((m) => m !== null).sort((a, b) => a - b)[Math.floor(out.length / 2)],
}, null, 1));
console.log(out.map((o) => `${o.id}\t${o.copy ? o.date : '-'}\t${o.read ?? (o.copy ? 'no recipe' : o.error)}`).join('\n'));
