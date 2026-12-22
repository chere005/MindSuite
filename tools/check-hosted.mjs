#!/usr/bin/env node
// MindSuite shows every app's one current version, never one of its own:
//   CalMind    the installed app itself (Desktop/calmind-host.cjs)
//   MealMind, PlanMind, TaskMind   the live site
//   AcctMind   the one app MindSuite Desktop carries, because AcctMind works with no network at all
// So AcctMind is the only one that could fall behind, and this holds the two together from both sides:
//
//   node tools/check-hosted.mjs --building    in every MindSuite Desktop release: the AcctMind in this checkout is the
//                                             released one (its files are those of the newest AcctMind/<version> tag), and
//                                             the CalMind that MindSuite asks for is released
//   node tools/check-hosted.mjs --published   in every AcctMind release, before anything ships: the newest MindSuite
//                                             Desktop carries the newest AcctMind, so AcctMind is never two releases ahead
//   node tools/check-hosted.mjs --owed        after an AcctMind release: exit 1 while MindSuite Desktop has yet to follow
//
// Tags only, no network. A tag that is missing is a failure, never a skip.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SUITE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** What AcctMind's web export is built from. */
export const ACCTMIND_SOURCES = ['AcctMind/apps/app', 'AcctMind/packages', 'AcctMind/package-lock.json', 'AcctMind/tools/patch-web-html.mjs', 'packages/mind-core/src'];

const gitIn = (root) => (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

/** The newest released x.y.z of `app`, from its <app>/<x.y.z> tags. */
export function newest(git, app) {
  const versions = git('tag', '--list', `${app}/*`).split('\n').map((t) => t.slice(app.length + 1)).filter((v) => /^\d+\.\d+\.\d+$/.test(v)).sort(newer);
  if (!versions.length) throw new Error(`no ${app}/<version> tag here; fetch the tags first`);
  return versions.at(-1);
}

export function building(root = SUITE_ROOT) {
  const git = gitIn(root);
  const released = newest(git, 'AcctMind');
  const here = JSON.parse(readFileSync(path.join(root, 'AcctMind/package.json'), 'utf8')).version;
  if (here !== released) throw new Error(`this checkout's AcctMind is ${here}, and the released one is ${released}; release AcctMind first, or update this checkout`);
  const changed = git('diff', '--name-only', `AcctMind/${released}`, '--', ...ACCTMIND_SOURCES).split('\n').filter(Boolean);
  if (changed.length) throw new Error(`AcctMind has changed since ${released} (${changed.slice(0, 3).join(', ')}${changed.length > 3 ? `, ${changed.length - 3} more` : ''}); release AcctMind first, so MindSuite carries exactly the released one`);
  const [, minimum] = /^const MINIMUM = '(\d+\.\d+\.\d+)';$/m.exec(readFileSync(path.join(root, 'Desktop/calmind-host.cjs'), 'utf8')) ?? [];
  if (!minimum) throw new Error('Desktop/calmind-host.cjs names no MINIMUM CalMind');
  const calmind = newest(git, 'CalMind');
  if (newer(calmind, minimum) < 0) throw new Error(`MindSuite needs CalMind ${minimum}, and the released one is ${calmind}; release CalMind first`);
  return `MindSuite carries the released AcctMind ${released} and opens CalMind ${minimum} or newer (released: ${calmind})`;
}

export function published(root = SUITE_ROOT) {
  const git = gitIn(root);
  const desktop = newest(git, 'MindSuiteDesktop'), released = newest(git, 'AcctMind');
  const carried = JSON.parse(git('show', `MindSuiteDesktop/${desktop}:AcctMind/package.json`)).version;
  if (newer(carried, released) < 0) throw new Error(`MindSuite Desktop ${desktop} still carries AcctMind ${carried}, and AcctMind ${released} is released; release MindSuite Desktop first`);
  return `MindSuite Desktop ${desktop} carries the released AcctMind ${released}`;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, ...rest] = process.argv.slice(2);
  try {
    const run = { '--building': building, '--published': published, '--owed': published }[mode];
    if (!run || rest.length) throw new Error('usage: check-hosted.mjs --building | --published | --owed');
    console.log(`check-hosted: ${run()}`);
  } catch (error) {
    console.error(`check-hosted: ${String(error.message).split('\n')[0]}`);
    process.exit(1);
  }
}
