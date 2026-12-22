#!/usr/bin/env node
'use strict';

// CalMind's carry-over gate in front of every MindSuite Desktop release: reminders are on the calendar, and open ones from
// earlier days carry over to today (../CalMind/tools/carryover-gate.sh). MindSuite ships no CalMind, so what its tab shows
// passed the gate in CalMind's own release (its page included, --dist); this runs the rule (--core) on the commit MindSuite
// is released from. There is no skip.
//
//   node tools/calmind-carryover-gate.cjs --out <file>
//
// Writes { carryover: 'passed', at }. release-mac.cjs and release-ci.cjs record it, and both publishers refuse a release
// without it.

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const GATE = path.resolve(__dirname, '../..', 'CalMind', 'tools', 'carryover-gate.sh');
/** Runs CalMind's gate with `args`, output shown; its exit status. */
const shExec = (args, gate) => spawnSync('sh', [gate, ...args], { stdio: 'inherit' }).status ?? 1;

function runGate({ exec = shExec, gate = GATE, now = () => new Date() } = {}) {
  if (!fs.existsSync(gate)) throw new Error(`${gate} is missing; the carry-over gate could not run, so nothing is built or published`);
  const status = exec(['--core'], gate);
  if (status !== 0) throw new Error(`CalMind's carry-over gate --core failed (status ${status}); nothing is built or published`);
  return { carryover: 'passed', at: now().toISOString() };
}

/** Throws unless `gates` is a passed gate. */
function checkGate(gates) {
  if (!gates || gates.carryover !== 'passed') throw new Error('the release has no passed carry-over gate; rebuild it with the release tool, which runs CalMind\'s gate first');
}

module.exports = { runGate, checkGate, GATE };

if (require.main === module) {
  try {
    const [flag, out, ...rest] = process.argv.slice(2);
    if (flag !== '--out' || !out || rest.length) throw new Error('usage: calmind-carryover-gate.cjs --out <file>');
    const result = runGate();
    fs.writeFileSync(path.resolve(out), `${JSON.stringify(result, null, 2)}\n`);
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(`calmind-carryover-gate: ${error.message}`);
    process.exit(1);
  }
}
