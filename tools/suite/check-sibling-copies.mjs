#!/usr/bin/env node
// Do the files two sibling repositories (neither of them this monorepo) carry as one still hold the same bytes?
//
//   node tools/suite/check-sibling-copies.mjs          compare every pair below
//   node tools/suite/check-sibling-copies.mjs --list   print the pairs
//
// tools/check-shared.mjs covers copies whose origin is in this monorepo (its `external` entries reach the site and
// NoteMind). The pairs here have no origin in the monorepo: both copies live in standalone repositories, each checked out
// beside the suite root (../<repo>; MIND_SIBLINGS_DIR names another parent directory). A pair whose checkouts are not both
// present prints `pair <id>: skipped (no checkout at <dir>)` and does not fail, like an absent external checkout; read the
// output, not the exit code. Exit 1 on a missing file, a link or directory where a file should be, or any difference.
// The last line is always `<N> pair(s): <C> compared, <D> drifted, <S> skipped, <F> failures`.
//
// Run by `npm run check:shared` after tools/check-shared.mjs --external. Node built-ins only.
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SUITE_ROOT = path.resolve(HERE, '..', '..');

/** Each pair: two { repo, path } sides that must be byte-identical. Paths are POSIX, relative to the repo. */
export const PAIRS = [
  {
    id: 'apple-signin-cjs',
    a: { repo: 'NoteMind', path: 'src/apple-signin.cjs' },
    b: { repo: 'ScrollMind', path: 'src/main/apple-signin.cjs' },
    note: 'Apple ID sign-in in the system browser (loopback to the site\'s /account/apple/); the file says to keep both identical.',
  },
];

function dirOf(parent, repo) {
  const dir = path.join(parent, repo);
  try { return statSync(dir).isDirectory() ? realpathSync(dir) : null; } catch { return null; }
}

function readPlain(base, rel) {
  const abs = path.join(base, ...rel.split('/'));
  let st;
  try { st = lstatSync(abs); } catch (e) {
    return { ok: false, msg: e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 'is gone' : `cannot be inspected (${e.code ?? e.message})` };
  }
  if (!st.isFile()) return { ok: false, msg: 'is not a plain file (a link or a directory)' };
  try { return { ok: true, data: readFileSync(abs) }; } catch (e) { return { ok: false, msg: `cannot be read (${e.code ?? e.message})` }; }
}

/** Run the check; returns the exit code. `pairs`, `parent` and `out` are injectable for tests. */
export function main(argv, { env = process.env, pairs = PAIRS, parent, out = console.log, err = console.error } = {}) {
  const list = argv.includes('--list');
  const unknown = argv.filter((a) => a !== '--list');
  if (unknown.length > 0) { err(`check-sibling-copies: unknown argument "${unknown[0]}"\nusage: node tools/suite/check-sibling-copies.mjs [--list]`); return 1; }
  if (list) {
    for (const p of pairs) out(`${p.id}: ${p.a.repo}/${p.a.path} <-> ${p.b.repo}/${p.b.path}${p.note ? ` (${p.note})` : ''}`);
    out(`${pairs.length} pair(s)`);
    return 0;
  }
  const base = parent ?? (env.MIND_SIBLINGS_DIR ? path.resolve(env.MIND_SIBLINGS_DIR) : path.dirname(SUITE_ROOT));
  let compared = 0, drifted = 0, skipped = 0, failures = 0;
  const fail = (line) => { failures += 1; out(`FAIL ${line}`); };
  for (const p of pairs) {
    const dirs = [p.a, p.b].map((side) => ({ side, dir: dirOf(base, side.repo) }));
    const absent = dirs.find((d) => d.dir === null);
    if (absent) { skipped += 1; out(`pair ${p.id}: skipped (no checkout at ${path.join(base, absent.side.repo)})`); continue; }
    const [a, b] = dirs.map(({ side, dir }) => ({ side, file: readPlain(dir, side.path) }));
    let missing = false;
    for (const { side, file } of [a, b]) if (!file.ok) { missing = true; fail(`missing ${p.id}: ${side.repo}/${side.path} ${file.msg}`); }
    if (missing) continue;
    compared += 1;
    if (!a.file.data.equals(b.file.data)) {
      drifted += 1;
      fail(`drift ${p.id}: ${p.b.repo}/${p.b.path} differs from ${p.a.repo}/${p.a.path}`);
    }
  }
  out(`${pairs.length} pair(s): ${compared} compared, ${drifted} drifted, ${skipped} skipped, ${failures} failures`);
  return failures === 0 ? 0 : 1;
}

function isMain() {
  try { return process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; }
}
if (isMain()) process.exitCode = main(process.argv.slice(2));
