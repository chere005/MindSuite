// tools/check-hosted.mjs on a throwaway repository: MindSuite Desktop and AcctMind cannot drift apart from either side.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { building, published } from './check-hosted.mjs';

test('MindSuite Desktop carries exactly the released AcctMind, and AcctMind waits for it', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'check-hosted-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { stdio: 'ignore' });
  const write = (file, text) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); };
  const commit = (tag) => { git('add', '-A'); git('commit', '-qm', 'x', '--allow-empty'); if (tag) git('tag', '-a', tag, '-m', tag); };
  const acctmind = (version, app) => { write('AcctMind/package.json', JSON.stringify({ version })); write('AcctMind/apps/app/src/a.ts', app); };
  git('init', '-q');
  assert.throws(() => published(root), /no MindSuiteDesktop\/<version> tag/);
  write('Desktop/calmind-host.cjs', "const MINIMUM = '4.0.0';\n");
  acctmind('2.0.0', 'one');
  commit('AcctMind/2.0.0');
  commit('MindSuiteDesktop/1.9.0');
  commit('MindSuiteDesktop/1.10.0');
  commit('CalMind/3.9.0');
  assert.match(published(root), /MindSuite Desktop 1\.10\.0 carries the released AcctMind 2\.0\.0/);
  assert.throws(() => building(root), /needs CalMind 4\.0\.0, and the released one is 3\.9\.0/);
  commit('CalMind/4.0.0');
  assert.match(building(root), /carries the released AcctMind 2\.0\.0/);
  // AcctMind moved on without a release: no MindSuite Desktop from here.
  write('AcctMind/apps/app/src/a.ts', 'two');
  assert.throws(() => building(root), /AcctMind has changed since 2\.0\.0/);
  acctmind('3.0.0', 'two');
  assert.throws(() => building(root), /this checkout's AcctMind is 3\.0\.0, and the released one is 2\.0\.0/);
  commit('AcctMind/3.0.0');
  // Released: MindSuite Desktop may follow, and the next AcctMind may not until it has.
  assert.match(building(root), /AcctMind 3\.0\.0/);
  assert.throws(() => published(root), /still carries AcctMind 2\.0\.0, and AcctMind 3\.0\.0 is released/);
  commit('MindSuiteDesktop/2.0.0');
  assert.match(published(root), /MindSuite Desktop 2\.0\.0 carries the released AcctMind 3\.0\.0/);
});
