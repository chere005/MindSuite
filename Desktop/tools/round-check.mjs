#!/usr/bin/env node
// No rounded corner in the MindSuite Desktop window may look pixelated, at any display scale or window size.
//
//   node tools/round-check.mjs [--quick] [--out <dir for crops of what failed>] [--playwright <dir that has Playwright>]
//   (npm run test:round)
//
// It opens shell.html from disk in headless Chromium, in the states tools/round-check.config.mjs lists, and measures
// each rounded box in screenshots taken at true device pixels, with AgentSuite's round-check (rounded.md there has the
// rule: an outline on a rounded shape is var(--ring) wide). Windows shows this window at 100% to 175% scale, where a
// one-pixel outline breaks up on its curves; a Retina Mac hides that. No Electron, no server and no network.
// AGENTSUITE_DIR names the AgentSuite checkout (default ~/GIT/AgentSuite).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.dirname(HERE);
const args = process.argv.slice(2), arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const TOOL = path.join(process.env.AGENTSUITE_DIR || path.join(homedir(), 'GIT/AgentSuite'), 'tools/round-check/web.mjs');

/** A folder Playwright can be loaded from: the one named, else this app, the suite root or an app beside it that has it. */
function playwrightDir() {
  const named = arg('--playwright') || process.env.ROUND_CHECK_PLAYWRIGHT;
  const tries = named ? [named] : [ROOT, path.dirname(ROOT), ...['CalMind', 'PlanMind', 'TaskMind', 'AcctMind', 'MealMind/app'].map((d) => path.join(path.dirname(ROOT), d))];
  for (const dir of tries) for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
    try { createRequire(path.join(path.resolve(dir), 'x.js')).resolve(name); return path.resolve(dir); } catch { /* the next one */ }
  }
  throw new Error(`Playwright was not found in ${tries.join(', ')}. Pass --playwright <a folder that has it installed>.`);
}

try {
  if (!existsSync(TOOL)) throw new Error(`AgentSuite's round-check is not at ${TOOL}. Set AGENTSUITE_DIR to the AgentSuite checkout.`);
  const out = arg('--out');
  const check = spawn(process.execPath, [TOOL, '--config', path.join(HERE, 'round-check.config.mjs'), '--playwright', playwrightDir(), ...(out ? ['--out', out] : []), ...(args.includes('--quick') ? ['--quick'] : [])], { stdio: 'inherit' });
  check.once('exit', (code) => process.exit(code ?? 1));
  check.once('error', (e) => { console.error(String(e.message || e)); process.exit(1); });
} catch (e) { console.error(String(e.message || e)); process.exit(1); }
