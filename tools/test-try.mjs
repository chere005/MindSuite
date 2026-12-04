import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

function fixture(t) {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'mindsuite-try-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : os.devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    MIND_HEAVY_LOCK: path.join(cwd, 'build.lock'),
    PATH: path.join(cwd, 'bin') + path.delimiter + process.env.PATH,
  };
  const write = (file, contents, mode) => {
    const result = path.join(cwd, file);
    mkdirSync(path.dirname(result), { recursive: true });
    writeFileSync(result, contents, { mode });
  };
  for (const file of ['tools/suite/try.sh', 'CalMind/tools/heavy-lock.sh']) {
    mkdirSync(path.join(cwd, path.dirname(file)), { recursive: true });
    copyFileSync(new URL('../' + file, import.meta.url), path.join(cwd, file));
  }
  write('.gitignore', '/build.lock*\n**/dist/\n');
  write('mindsuite.json', '{"version":"9.0.0"}\n');
  for (const app of ['PlanMind', 'TaskMind']) {
    write(app + '/package.json', '{"version":"1.2.0"}\n');
    const port = app.toUpperCase() + '_PORT';
    write(app + '/tools/preview.mjs', 'console.log(JSON.stringify({ port: process.env.' + port + ', calmind: process.env.PLANMIND_CALMIND_DIR }));\n');
  }
  write('bin/npm', [
    '#!/bin/sh',
    'set -eu',
    '[ "$#" -eq 4 ] && [ "$1" = --prefix ] && [ "$3" = run ] && [ "$4" = build ] || exit 99',
    '[ "$EXPO_OFFLINE,$EXPO_NO_TELEMETRY,$EXPO_NO_DOTENV,$npm_config_offline" = 1,1,1,true ]',
    '[ "${TRY_TEST_BUILD_FAIL:-0}" = 0 ] || exit 42',
    'mkdir -p "$2/dist/public/$2"',
    'echo 1.2.0 > "$2/dist/public/$2/build.txt"',
    '',
  ].join('\n'), 0o755);
  for (const program of ['ssh', 'rsync', 'curl', 'gh']) write('bin/' + program, '#!/bin/sh\nexit 99\n', 0o755);
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgSign=false', 'commit', '-qm', 'fixture');
  git('tag', 'PlanMind/1.2.0');
  const run = (args, extra = {}) => spawnSync('sh', ['tools/suite/try.sh', ...args], { cwd, env: { ...env, ...extra }, encoding: 'utf8' });
  return { cwd, git, run, text: file => readFileSync(path.join(cwd, file), 'utf8') };
}

test('try builds stamp local output without touching releases', t => {
  const { git, run, text } = fixture(t);
  git('switch', '-q', '-c', 'codex/try-fixture');
  const refs = git('show-ref');
  const head = git('rev-parse', '--short=12', 'HEAD');
  for (const app of ['PlanMind', 'TaskMind']) {
    const result = run([app, '--build-only']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(text(app + '/dist/public/' + app + '/build.txt'), '1.2.0-dev+' + head + '\n');
    assert.equal(JSON.parse(text(app + '/package.json')).version, '1.2.0');
  }
  assert.equal(git('show-ref'), refs);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(JSON.parse(text('mindsuite.json')).version, '9.0.0');
});

test('try launches a loopback fixture without an inherited CalMind data override', t => {
  const { git, run } = fixture(t);
  git('switch', '-q', '-c', 'codex/try-fixture');
  const result = run(['PlanMind'], { PLANMIND_CALMIND_DIR: 'must-not-be-used' });
  assert.equal(result.status, 0, result.stderr);
  const env = JSON.parse(result.stdout.trim().split('\n').at(-1));
  assert.match(env.port, /^[1-9]\d*$/);
  assert.equal(env.calmind, undefined);
});

test('try leaves another loopback server alone when its port is occupied', async t => {
  const server = createServer();
  await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { git, run } = fixture(t);
  git('switch', '-q', '-c', 'codex/try-fixture');
  const result = run(['TaskMind', '--port', String(server.address().port)]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /EADDRINUSE/);
  assert.equal(server.listening, true);
});

test('try refuses unsupported, release and uncommitted builds and preserves build errors', t => {
  const { cwd, git, run } = fixture(t);
  assert.equal(run(['PlanMind', '--port', '65536']).status, 2);
  assert.equal(run(['CalMind']).status, 2);
  assert.match(run(['PlanMind', '--build-only']).stderr, /feature branch/);
  git('switch', '-q', '-c', 'codex/try-fixture');
  const tracked = path.join(cwd, 'mindsuite.json');
  writeFileSync(tracked, '{}\n');
  assert.match(run(['PlanMind', '--build-only']).stderr, /Commit your work/);
  git('restore', 'mindsuite.json');
  const failed = run(['PlanMind', '--build-only'], { TRY_TEST_BUILD_FAIL: '1' });
  assert.equal(failed.status, 42, failed.stderr);
  assert.equal(existsSync(path.join(cwd, 'build.lock')), false);
  assert.equal(existsSync(path.join(cwd, 'PlanMind/dist')), false);
});
