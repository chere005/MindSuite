// Page-reader survey, parse half: scores what reader-run.cjs saved (<dir>/out/<n>.html or <n>.err,
// n = the link's place in corpus.json) with the branch's recipeFromHtml, beside a host run's v7 bodies when given.
//
//   node reader-analyse.mjs <dir> [<host outdir>]
import { registerHooks } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

registerHooks({
  resolve(spec, ctx, next) {
    if (/^\.\.?\//.test(spec) && !/\.[cm]?[jt]s$/.test(spec)) {
      try { return next(spec + '.ts', ctx); } catch { /* fall through */ }
    }
    return next(spec, ctx);
  },
});
const { recipeFromHtml } = await import(new URL('../../../packages/mind-core/src/recipe.ts', import.meta.url).href);

const [run, host] = process.argv.slice(2);
if (!run) { console.error('usage: node reader-analyse.mjs <dir> [<host outdir>]'); process.exit(2); }
const corpus = JSON.parse(readFileSync(new URL('corpus.json', import.meta.url), 'utf8'));
const parse = (html) => { try { return recipeFromHtml(html); } catch { return null; } };
const hostRead = (id) => {
  const p = host && join(host, 'v7', id + '.body.gz');
  return !!p && existsSync(p) && !!parse(gunzipSync(readFileSync(p)).toString('utf8'));
};

let reader = 0; let hostN = 0; let either = 0;
const misses = [];
corpus.forEach((c, n) => {
  const html = join(run, 'out', `${n}.html`); const err = join(run, 'out', `${n}.err`);
  let what = 'not run'; let ok = false;
  if (existsSync(html)) {
    const r = parse(readFileSync(html, 'utf8'));
    ok = !!r;
    what = r ? `ok ${r.ingredients.length}/${r.steps.length}` : 'no recipe';
  } else if (existsSync(err)) {
    what = readFileSync(err, 'utf8');
  }
  const h = hostRead(c.id);
  reader += ok; hostN += h; either += ok || h;
  if (!ok) misses.push(`${c.id}: ${what}${host ? (h ? ' (host reads it)' : '') : ''}`);
});
console.log(JSON.stringify({ links: corpus.length, reader, ...(host ? { host: hostN, hostThenReader: either } : {}) }));
for (const m of misses) console.log(m);
