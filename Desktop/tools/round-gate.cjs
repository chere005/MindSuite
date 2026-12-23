#!/usr/bin/env node
'use strict';

// ROUNDED CORNERS, measured at every display scale and window size, in front of every MindSuite Desktop Mac release.
// The owner found stair-stepped pills on Windows at 125% after several UI passes had called the screens done (2026-12-22):
// nobody had looked at that scale, and no suite could. tools/round-check.mjs measures every rounded box of the shell page
// (AgentSuite/rounded.md has the rule); tools/release-mac.cjs runs this before anything is staged, built or signed, and
// --scratch runs it too. No flag or variable skips it. The count is checked as well as the status: a run that measured
// nothing must not pass.
//
//   node tools/round-gate.cjs      exit 0 only when every corner passed; the failing boxes and their crops are printed

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const CHECK = path.join(__dirname, 'round-check.mjs');

/** What a finished run proved: throws unless it passed and says how much it measured. */
function checkRound(status, output) {
  if (status !== 0) throw new Error(`a rounded corner looks pixelated at some display scale, or the check could not run (status ${status})`);
  const said = /^ok: 0 rounded-corner defects; (\d+) corners on (\d+) boxes measured in (\d+) views/m.exec(String(output || ''));
  if (!said || !(Number(said[1]) > 0 && Number(said[2]) > 0 && Number(said[3]) > 0)) throw new Error('the rounded-corner check exited 0 without saying that it measured a corner');
  return { corners: Number(said[1]), boxes: Number(said[2]), views: Number(said[3]) };
}

/** Runs the whole matrix, never the short one. exec(args) -> { status, output }. */
function runRound({ exec, check = CHECK } = {}) {
  if (!fs.existsSync(check)) throw new Error(`${check} is missing; the rounded-corner check could not run`);
  const run = exec || (args => {
    const result = spawnSync(process.execPath, args, { cwd: path.dirname(__dirname), encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 });
    return { status: result.status, output: result.stdout || '' };
  });
  const { status, output } = run([check]);
  try { return checkRound(status, output); } catch (error) { error.output = output; throw error; }
}

module.exports = { CHECK, checkRound, runRound };

if (require.main === module) {
  const started = Date.now();
  console.log('==> rounded corners at every display scale');
  try {
    const { corners, boxes, views } = runRound();
    console.log(`    ${corners} corners on ${boxes} boxes in ${views} views, in ${Math.round((Date.now() - started) / 1000)}s`);
  } catch (error) {
    if (error.output) process.stderr.write(`${error.output.trimEnd().split('\n').slice(-60).join('\n')}\n`);
    console.error(`rounded-corner check failed, nothing is built: ${error.message}`);
    process.exit(1);
  }
}
