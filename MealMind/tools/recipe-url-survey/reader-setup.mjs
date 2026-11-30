// Page-reader survey, setup half: writes state.js and snapshot.js (the scripts MealMind/app/src/pagereader.ts hands
// the in-app browser) and urls.txt (corpus.json) into <dir>, for reader-run.cjs (MindSuite Desktop's reader). Then
// reader-analyse.mjs scores what the run saved. docs/RECIPE-URLS.md, "Re-running it".
//
//   node reader-setup.mjs <dir>
import { registerHooks } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';

// The app and mind-core import siblings without an extension (bundler style), and the core by package name.
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@calmind/core') return next(new URL('../../../packages/mind-core/src/index.ts', import.meta.url).href, ctx);
    if (/^\.\.?\//.test(spec) && !/\.[cm]?[jt]s$/.test(spec)) {
      try { return next(spec + '.ts', ctx); } catch { /* fall through */ }
    }
    return next(spec, ctx);
  },
});

const out = process.argv[2];
if (!out) { console.error('usage: node reader-setup.mjs <dir>'); process.exit(2); }
const m = await import(new URL('../../app/src/pagereader.ts', import.meta.url).href);
writeFileSync(out + '/state.js', m.PAGE_STATE_JS);
writeFileSync(out + '/snapshot.js', m.PAGE_SNAPSHOT_JS);
const corpus = JSON.parse(readFileSync(new URL('corpus.json', import.meta.url), 'utf8'));
writeFileSync(out + '/urls.txt', corpus.map((c) => c.url).join('\n') + '\n');
console.log(`${corpus.length} links and the page scripts in ${out}`);
