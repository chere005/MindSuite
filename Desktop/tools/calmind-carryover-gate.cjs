#!/usr/bin/env node
'use strict';

// CalMind's carry-over gate for MindSuite Desktop, which ships the PINNED CalMind bundle (runtime-pins.json), not HEAD.
// CalMind's most critical feature: reminders are on the calendar, and open ones from earlier days carry over to today
// (../CalMind/tools/carryover-gate.sh). A release runs this before it builds, signs or publishes anything; there is no skip.
//
//   node tools/calmind-carryover-gate.cjs <staged calmind dir> [--out <file>]
//       the Mac release (tools/release-mac.cjs): --core on this checkout's rule, then --dist on <dir>/web, the bundle that
//       ships. Prints {carryover, calmindIndex (SHA-256 of <dir>/web/index.html), at}; publish-desktop.cjs refuses a
//       release whose gate is missing or names another bundle.
//   node tools/calmind-carryover-gate.cjs --core-only --core-of <pinned tree> --out <file>
//       Windows and Linux (desktop-release.yml): --core, then --core-of <pinned tree> (this checkout's vectors against the
//       pinned CalMind's rule). Writes {carryover, scope: 'core', calmindCommit, at}; release-ci.cjs records it and its
//       publish refuses a release without it or for another CalMind commit. (The bundle check needs the site library for
//       sign-in, which CI does not have.)

const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const GATE = path.resolve(root, '..', 'CalMind', 'tools', 'carryover-gate.sh');

const sha256 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
/** Runs CalMind's gate with `args`, output shown; its exit status. */
const shExec = (args, gate) => spawnSync('sh', [gate, ...args], { stdio: 'inherit' }).status ?? 1;
const gitHead = dir => {
  const r = spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${dir} is not a Git checkout`);
  return r.stdout.trim();
};

function step(exec, gate, args) {
  const status = exec(args, gate);
  if (status !== 0) throw new Error(`CalMind's carry-over gate ${args.join(' ')} failed (status ${status}); nothing is built or published`);
}

function needGate(gate) {
  if (!fs.existsSync(gate)) throw new Error(`${gate} is missing; the carry-over gate could not run, so nothing is built or published`);
}

/** The Mac release's gate: HEAD's rule, then the staged CalMind bundle itself. */
function runGate(calmindDir, { exec = shExec, gate = GATE, now = () => new Date() } = {}) {
  needGate(gate);
  const web = path.resolve(calmindDir, 'web');
  const index = path.join(web, 'index.html');
  if (!fs.existsSync(index)) throw new Error(`${index} is missing; stage CalMind first`);
  const before = sha256(index);
  step(exec, gate, ['--core']);
  step(exec, gate, ['--dist', web]);
  if (sha256(index) !== before) throw new Error('the staged CalMind bundle changed while the carry-over gate ran');
  return { carryover: 'passed', calmindIndex: before, at: now().toISOString() };
}

/** Windows and Linux: HEAD's rule, then the pinned CalMind tree's rule through this checkout's vectors. */
function runCoreGate(pinnedTree, { exec = shExec, gate = GATE, head = gitHead, now = () => new Date() } = {}) {
  needGate(gate);
  const tree = path.resolve(pinnedTree);
  if (!fs.existsSync(path.join(tree, 'packages', 'mind-core', 'src', 'index.ts'))) throw new Error(`${tree} holds no packages/mind-core; point --core-of at the pinned CalMind checkout`);
  const calmindCommit = head(tree);
  step(exec, gate, ['--core']);
  step(exec, gate, ['--core-of', tree]);
  return { carryover: 'passed', scope: 'core', calmindCommit, at: now().toISOString() };
}

/** Throws unless `gates` is a passed gate for the hosted CalMind of a release record (Mac: its index; CI: its commit). */
function checkGate(gates, hosted, { scope = 'dist' } = {}) {
  const fail = message => { throw new Error(message); };
  if (!gates || gates.carryover !== 'passed') fail('the release has no passed carry-over gate; rebuild it with the release tool, which runs CalMind\'s gate first');
  if (scope === 'dist') {
    if (!/^[0-9a-f]{64}$/.test(gates.calmindIndex || '') || gates.calmindIndex !== hosted?.calmind?.index) fail('the carry-over gate ran on another CalMind bundle than the one this release hosts');
  } else if (!/^[0-9a-f]{40}$/.test(gates.calmindCommit || '') || gates.calmindCommit !== hosted?.calmind?.commit) {
    fail('the carry-over gate ran on another CalMind commit than the one this release hosts');
  }
}

module.exports = { runGate, runCoreGate, checkGate, GATE };

if (require.main === module) {
  const args = process.argv.slice(2);
  const option = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  try {
    let result;
    if (args.includes('--core-only')) {
      const tree = option('--core-of'), out = option('--out');
      if (!tree || !out) throw new Error('usage: calmind-carryover-gate.cjs --core-only --core-of <pinned tree> --out <file>');
      result = runCoreGate(tree);
      fs.writeFileSync(path.resolve(out), `${JSON.stringify(result, null, 2)}\n`);
    } else {
      const out = option('--out');
      const rest = args.filter((arg, i) => arg !== '--out' && args[i - 1] !== '--out');
      if (rest.length !== 1 || rest[0].startsWith('-') || (args.includes('--out') && !out)) throw new Error('usage: calmind-carryover-gate.cjs <staged calmind dir> [--out <file>]');
      result = runGate(rest[0]);
      if (out) fs.writeFileSync(path.resolve(out), `${JSON.stringify(result, null, 2)}\n`);
    }
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(`calmind-carryover-gate: ${error.message}`);
    process.exit(1);
  }
}
