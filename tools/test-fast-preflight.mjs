import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import test from 'node:test';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'mind-preflight-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const trace = join(root, 'trace');
  // NODE_TEST_CONTEXT would make preflight's own `node --test` skip its files, as a test run nested in this one.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_') && key !== 'NODE_TEST_CONTEXT'));
  Object.assign(env, {
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    AGENTSUITE_DIR: join(root, 'agentsuite'),
    PATH: [join(root, 'bin'), env.PATH].join(delimiter),
    TRACE: trace,
  });
  const git = (...args) => execFileSync('git', args, { cwd: root, env });
  function write(file, content, mode) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, { mode });
  }
  mkdirSync(join(root, 'tools/suite'), { recursive: true });
  copyFileSync(new URL('./suite/python.sh', import.meta.url), join(root, 'tools/suite/python.sh'));
  copyFileSync(new URL('./preflight.sh', import.meta.url), join(root, 'tools/preflight.sh'));
  write('agentsuite/tools/check-workflows.py', 'import os\nwith open(os.environ["TRACE"], "a") as log: log.write("workflows\\n")\n');
  copyFileSync(new URL('./suite/arm-name-check.sh', import.meta.url), join(root, 'tools/suite/arm-name-check.sh'));
  write('tools/suite/check-names.sh', 'printf "names:%s\\n" "$1" >> "$TRACE"\n');
  write('tools/suite/check-personal-data.sh', 'printf "personal-data\\n" >> "$TRACE"\n');
  write('tools/check-shared.mjs', 'console.log("Full preflight reached shared checks"); process.exit(27);\n');
  write('tools/test-carryover-gate-wiring.mjs', 'import { appendFileSync } from "node:fs";\nappendFileSync(process.env.TRACE, "carryover-wiring\\n");\n');
  write('bin/npm', '#!/bin/sh\n[ "$*" = "run --silent test:core" ] || exit 91\nprintf "core:%s\\n" "$(basename "$PWD")" >> "$TRACE"\n', 0o755);
  for (const app of ['CalMind', 'MealMind', 'PlanMind', 'TaskMind', 'ReadMind', 'AcctMind']) {
    write(`${app}/AGENTS.md`, 'Fixture\n');
    write(`${app}/tools/dtp.sh`, 'exit 90\n');
  }
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.test');
  git('add', '.');
  git('commit', '-qm', 'Fixture baseline');
  git('switch', '-qc', 'feature');
  function run(...args) {
    writeFileSync(trace, '');
    const result = spawnSync('sh', ['tools/preflight.sh', ...args], { cwd: root, env, encoding: 'utf8' });
    return { ...result, calls: readFileSync(trace, 'utf8').trim().split(/\r?\n/).filter(Boolean) };
  }
  return { git, run, write };
}

const guards = ['workflows', 'personal-data', 'names:tree', 'names:literals', 'names:staged', 'carryover-wiring'];

test('fast preflight always runs its guards and selects changed pilot apps', (t) => {
  const { git, run, write } = fixture(t);
  const clean = run('--fast');
  assert.equal(clean.status, 0, clean.stderr);
  assert.deepEqual(clean.calls, guards);

  write('PlanMind/entry.txt', 'Committed change\n');
  git('add', 'PlanMind/entry.txt');
  git('commit', '-qm', 'Change planning');
  const plan = run('--fast');
  assert.equal(plan.status, 0, plan.stderr);
  assert.deepEqual(plan.calls, [...guards, 'core:PlanMind']);

  write('TaskMind/entry.txt', 'Local change\n');
  const both = run('--fast');
  assert.equal(both.status, 0, both.stderr);
  assert.deepEqual(both.calls, [...guards, 'core:PlanMind', 'core:TaskMind']);

  const one = run('--fast', 'TaskMind');
  assert.equal(one.status, 0, one.stderr);
  assert.deepEqual(one.calls, [...guards, 'core:TaskMind']);
});

test('shared core changes trigger both pilot app suites', (t) => {
  const { run, write } = fixture(t);
  write('packages/mind-core/shared.txt', 'Local shared change\n');
  const result = run('--fast');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls, [...guards, 'core:PlanMind', 'core:TaskMind']);
});

test('committed whitespace failures stop the focused tests', (t) => {
  const { git, run, write } = fixture(t);
  write('PlanMind/entry.txt', 'Bad space \n');
  git('add', 'PlanMind/entry.txt');
  git('commit', '-qm', 'Change planning');
  const result = run('--fast');
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /trailing whitespace/);
  assert.deepEqual(result.calls, ['workflows']);
});

test('default preflight reaches the full tier and unknown modes fail closed', (t) => {
  const { run } = fixture(t);
  const full = run();
  assert.equal(full.status, 27, full.stderr);
  assert.match(full.stdout, /Full preflight reached shared checks/);

  const invalid = run('--fast', 'CalMind');
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /usage:/);
  assert.deepEqual(invalid.calls, []);
});
