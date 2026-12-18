import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// MealMind and AcctMind build no desktop app (MindSuite Desktop shows them): their lanes refuse --mac outright. CalMind
// ships its own desktop app (CalMind/apps/desktop), a universal app built on an Apple Silicon host.
const RETIRED = ['MealMind', 'AcctMind'];

test('Mac release lanes reject an Intel host before building; iOS plans remain available', { skip: process.platform === 'win32' }, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'mindsuite-mac-target-'));
  try {
    const bin = join(tmp, 'bin'); mkdirSync(bin);
    const uname = join(bin, 'uname');
    writeFileSync(uname, '#!/bin/sh\ncase "$1" in -s) echo Darwin;; -m) echo "${TEST_UNAME_ARCH:-x86_64}";; esac\n'); chmodSync(uname, 0o755);
    for (const command of ['npm', 'npx', 'cargo', 'xcodebuild', 'xcrun', 'git', 'ditto', 'open', 'pkill']) {
      const shim = join(bin, command); writeFileSync(shim, '#!/bin/sh\necho "unexpected build" >&2\nexit 97\n'); chmodSync(shim, 0o755);
    }
    // 'suite' is the fallback lane, tools/suite/build-platforms.sh, run from a fixture suite root (tmp) beside the app fixtures.
    for (const app of ['CalMind', 'MealMind', 'AcctMind', 'suite']) {
      const fixture = app === 'suite' ? tmp : join(tmp, app), scripts = app === 'suite' ? join(tmp, 'tools', 'suite') : join(fixture, 'tools');
      mkdirSync(scripts, { recursive: true });
      const source = app === 'suite' ? 'tools/suite/build-platforms.sh' : `${app}/tools/build-platforms.sh`;
      const script = join(scripts, 'build-platforms.sh'); copyFileSync(join(root, source), script);
      const tools = join(fixture, 'tools'); mkdirSync(tools, { recursive: true });
      if (app !== 'suite') copyFileSync(join(root, app, 'tools', 'machine-env.sh'), join(tools, 'machine-env.sh'));
      writeFileSync(join(tools, 'heavy-lock.sh'), 'heavy_lock() { echo "unexpected build" >&2; return 1; }\nheavy_unlock() { :; }\n');
      // CalMind's carry-over gate runs first in every lane (its own tests cover it); a passing stand-in here.
      if (app === 'CalMind') writeFileSync(join(tools, 'carryover-gate.sh'), 'exit 0\n');
      const args = app === 'suite' ? [script, 'CalMind', '--mac'] : [script, '--mac'];
      if (RETIRED.includes(app)) {
        // Their desktop app is MindSuite Desktop: --mac is refused on any host, naming it, before anything builds.
        for (const arch of ['x86_64', 'arm64']) {
          const r = spawnSync('sh', args, { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TEST_UNAME_ARCH: arch } });
          assert.notEqual(r.status, 0, `${app} accepted --mac`);
          assert.match(r.stderr, /MindSuite Desktop/, `${app} did not name MindSuite Desktop: ${r.stderr}`);
          assert.doesNotMatch(r.stderr, /unexpected build/, `${app} started a build`);
        }
        const ios = spawnSync('sh', [script, '--ios', '--dry-run'], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
        assert.equal(ios.status, 0, `${app} blocked an iOS-only plan: ${ios.stderr}`);
        continue;
      }
      if (app === 'CalMind') {
        const intel = spawnSync('sh', args, { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TEST_UNAME_ARCH: 'x86_64' } });
        assert.notEqual(intel.status, 0, 'CalMind accepted an Intel Mac desktop build');
        assert.match(intel.stderr, /Apple Silicon/, `CalMind did not explain the refusal: ${intel.stderr}`);
        assert.doesNotMatch(intel.stderr, /unexpected build/, 'CalMind started a build');
        for (const plan of [['--ios', '--dry-run'], ['--mac', '--windows', '--dry-run']]) {
          const r = spawnSync('sh', [script, ...plan], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
          assert.equal(r.status, 0, `CalMind blocked a plan ${plan}: ${r.stderr}`);
        }
        continue;
      }
      const result = spawnSync('sh', args, { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TEST_UNAME_ARCH: 'x86_64', CARGO_BUILD_TARGET: '' } });
      assert.notEqual(result.status, 0, `${app} accepted an Intel Mac build`);
      assert.match(result.stderr, /Apple Silicon/, `${app} did not explain the refusal: ${result.stderr}`);
      assert.doesNotMatch(result.stderr, /unexpected build/, `${app} started a build`);
      const cross = spawnSync('sh', args, { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TEST_UNAME_ARCH: 'arm64', CARGO_BUILD_TARGET: 'x86_64-apple-darwin' } });
      assert.notEqual(cross.status, 0, `${app} accepted an Intel cross-target`);
      assert.match(cross.stderr, /Apple Silicon/, `${app} did not explain the cross-target refusal: ${cross.stderr}`);
      assert.doesNotMatch(cross.stderr, /unexpected build/, `${app} started a cross-build`);
      const native = spawnSync('sh', args, { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TEST_UNAME_ARCH: 'arm64', CARGO_BUILD_TARGET: 'aarch64-apple-darwin' } });
      assert.doesNotMatch(native.stderr, /Apple Silicon/, `${app} rejected Apple Silicon`);
      if (app !== 'suite') {
        const ios = spawnSync('sh', [script, '--ios', '--dry-run'], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
        assert.equal(ios.status, 0, `${app} blocked an iOS-only plan: ${ios.stderr}`);
      }
    }
    // PlanMind and TaskMind build only their phone apps (the desktop is MindSuite Desktop's), and only on Apple Silicon too.
    for (const phoneApp of ['PlanMind', 'TaskMind']) {
      const appTools = join(tmp, phoneApp, 'tools'); mkdirSync(appTools, { recursive: true });
      copyFileSync(join(root, `${phoneApp}/tools/build-platforms.sh`), join(appTools, 'build-platforms.sh'));
      copyFileSync(join(root, `${phoneApp}/tools/machine-env.sh`), join(appTools, 'machine-env.sh'));
      writeFileSync(join(appTools, 'heavy-lock.sh'), 'heavy_lock() { echo "unexpected build" >&2; return 1; }\nheavy_unlock() { :; }\n');
      for (const args of [['--ios'], ['--android'], []]) {
        const r = spawnSync('sh', [join(appTools, 'build-platforms.sh'), ...args], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TEST_UNAME_ARCH: 'x86_64' } });
        assert.notEqual(r.status, 0, `${phoneApp} accepted an Intel build ${args}`);
        assert.match(r.stderr, /Apple Silicon/, `${phoneApp} did not explain the refusal: ${r.stderr}`);
        assert.doesNotMatch(r.stderr, /unexpected build/, `${phoneApp} started a build`);
      }
      for (const flag of ['--mac', '--windows']) {
        const r = spawnSync('sh', [join(appTools, 'build-platforms.sh'), flag], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TEST_UNAME_ARCH: 'arm64' } });
        assert.notEqual(r.status, 0, `${phoneApp} accepted ${flag}`);
        assert.match(r.stderr, /MindSuite Desktop/);
      }
      const plans = spawnSync('sh', [join(appTools, 'build-platforms.sh'), '--dry-run'], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TEST_UNAME_ARCH: 'x86_64' } });
      assert.equal(plans.status, 0, `${phoneApp} blocked a plan: ${plans.stderr}`);
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
