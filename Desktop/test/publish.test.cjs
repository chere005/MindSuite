'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const lib = require('../tools/release-lib.cjs');
const { publish } = require('../tools/publish-desktop.cjs');

const REPO = 'o/MindSuite';
/** The staged CalMind and CalMind's carry-over gate on it, as tools/release-mac.cjs records them. */
const INDEX = 'a'.repeat(64);
const HOSTED = { calmind: { source: 'installed', version: '3.0.0', index: INDEX } };
const GATES = { carryover: 'passed', calmindIndex: INDEX, at: '2026-12-18T00:00:00.000Z' };

function release({ version = '0.4.0', releaseFlag = true, mutate = () => {} } = {}) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'publish-test-'));
  const files = { [lib.dmgName(version)]: 'dmg', [lib.zipName(version)]: 'zip' };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(join(dir, name), text);
  const zipBytes = Buffer.from('zip');
  fs.writeFileSync(join(dir, 'latest-mac.yml'), lib.feedYaml({ version, file: lib.zipName(version), sha512: lib.sha512Base64(zipBytes), size: zipBytes.length, releaseDate: 'now' }));
  fs.writeFileSync(join(dir, 'SHA256SUMS'), [lib.dmgName(version), lib.zipName(version), 'latest-mac.yml'].map(name => lib.sha256Line(lib.sha256Hex(fs.readFileSync(join(dir, name))), name)).join(''));
  fs.writeFileSync(join(dir, 'release.json'), JSON.stringify({ version, repo: REPO, tag: lib.releaseTag(version), feedTag: lib.FEED_TAG, team: 'ABCDE12345', release: releaseFlag, files: [lib.dmgName(version), lib.zipName(version), 'latest-mac.yml', 'SHA256SUMS'], hosted: HOSTED, gates: GATES }));
  mutate(dir);
  const notes = join(dir, 'notes.md');
  fs.writeFileSync(notes, 'notes');
  return { dir, notes };
}

function deps({ live = null, tag = true, existing = [], assets = [], pageAssets = [], draft = false } = {}) {
  const calls = [];
  let uploaded = null;
  return {
    calls,
    deps: {
      gh: args => {
        calls.push(args.join(' '));
        if (args[1] === 'view' && args.some(a => a.includes('tagName'))) {
          const there = existing.includes(args[2]);
          return { status: there ? 0 : 1, stdout: there ? JSON.stringify({ tagName: args[2], assets: pageAssets, isDraft: draft }) : '', stderr: 'release not found' };
        }
        if (args[1] === 'view') return { status: 0, stdout: JSON.stringify({ assets: assets.map(name => ({ name })) }), stderr: '' };
        if (args[1] === 'upload' && args.some(a => a.endsWith('latest-mac.yml'))) uploaded = fs.readFileSync(args.find(a => a.endsWith('latest-mac.yml')), 'utf8');
        return { status: 0, stdout: '', stderr: '' };
      },
      fetchText: async () => (uploaded ?? live),
      hasTag: () => tag,
      verifyDmg: () => {},
      log: () => {},
    },
  };
}

const publishArgs = (built, extra = {}) => ({ dir: built.dir, repo: REPO, version: '0.4.0', notesFile: built.notes, ...extra });

test('publishes the release page first, the feed zip next and latest-mac.yml last, then prunes', async () => {
  const built = release();
  const { calls, deps: fakes } = deps({ assets: ['MindSuite-0.2.0-arm64-mac.zip', 'MindSuite-0.3.0-arm64-mac.zip', lib.zipName('0.4.0'), 'latest-mac.yml'] });
  const live = fs.readFileSync(join(built.dir, 'latest-mac.yml'), 'utf8').replace(/0\.4\.0/g, '0.3.0').replaceAll('universal-mac', 'arm64-mac');
  fakes.fetchText = (original => async url => (calls.some(call => call.includes('upload') && call.includes('latest-mac.yml')) ? original(url) : live))(fakes.fetchText);
  await publish(publishArgs(built), fakes);
  const writes = calls.filter(call => /release (create|upload|delete-asset)/.test(call));
  assert.match(writes[0], /release create MindSuiteDesktop\/0\.4\.0 .*--verify-tag.*--latest=false/);
  assert.match(writes[1], /release create MindSuiteDesktop-updates .*--prerelease --latest=false/);
  assert.match(writes[2], /release upload MindSuiteDesktop-updates .*universal-mac\.zip --repo o\/MindSuite --clobber/);
  assert.match(writes[3], /release upload MindSuiteDesktop-updates .*latest-mac\.yml/);
  assert.match(writes[4], /delete-asset MindSuiteDesktop-updates MindSuite-0\.2\.0-arm64-mac\.zip/);
  assert.equal(writes.length, 5);
  assert.equal(calls.some(call => /releases\/latest|--latest(?!=false)/.test(call)), false);
});

test('refuses a scratch build, a mismatch, a stale version, a missing tag and an existing release page', async () => {
  const cases = [
    [release({ releaseFlag: false }), {}, /scratch build/],
    [release({ mutate: dir => fs.appendFileSync(join(dir, lib.zipName('0.4.0')), 'x') }), {}, /SHA256SUMS/],
    [release({ mutate: dir => fs.writeFileSync(join(dir, 'latest-mac.yml'), fs.readFileSync(join(dir, 'latest-mac.yml'), 'utf8').replace('size: 3', 'size: 4')) }), {}, /SHA256SUMS/],
    [release(), { tag: false }, /not on origin/],
    [release(), { existing: ['MindSuiteDesktop/0.4.0'], pageAssets: [{ name: lib.dmgName('0.4.0'), size: 99 }] }, /differs from this build/],
    [release(), { existing: ['MindSuiteDesktop/0.4.0'], pageAssets: [{ name: lib.zipName('0.4.0'), size: 3, digest: `sha256:${'0'.repeat(64)}` }] }, /differs from this build/],
    [release(), { live: lib.feedYaml({ version: '0.4.0', file: lib.zipName('0.4.0'), sha512: 'A'.repeat(86) + '==', size: 1, releaseDate: 'x' }) }, /not newer/],
    [release(), { live: lib.feedYaml({ version: '0.5.0', file: lib.zipName('0.5.0'), sha512: 'A'.repeat(86) + '==', size: 1, releaseDate: 'x' }) }, /not newer/],
  ];
  for (const [built, options, message] of cases) {
    const { calls, deps: fakes } = deps(options);
    await assert.rejects(publish(publishArgs(built), fakes), message);
    assert.equal(calls.some(call => /release (create|upload)/.test(call)), false, 'nothing was written');
  }
  const built = release();
  await assert.rejects(publish(publishArgs(built, { notesFile: join(built.dir, 'none.md') }), deps().deps), /no release notes/);
  await assert.rejects(publish(publishArgs(built, { version: '0.5.0' }), deps().deps), /package.json/);
});

test('a dry run writes nothing', async () => {
  const built = release();
  const { calls, deps: fakes } = deps();
  const steps = await publish(publishArgs(built, { dryRun: true }), fakes);
  assert.equal(steps.length, 4, "the page, the feed release, the zip and the feed document");
  assert.equal(calls.some(call => /release (create|upload|delete-asset)/.test(call)), false);
});

test('an earlier run that died after the release page is resumed at the feed, and nothing is created twice', async () => {
  const built = release();
  const page = [lib.dmgName('0.4.0'), lib.zipName('0.4.0'), 'SHA256SUMS'].map(name => ({ name, size: fs.statSync(join(built.dir, name)).size, digest: `sha256:${lib.sha256Hex(fs.readFileSync(join(built.dir, name)))}` }));
  const { calls, deps: fakes } = deps({ existing: ['MindSuiteDesktop/0.4.0', 'MindSuiteDesktop-updates'], pageAssets: page, assets: [lib.zipName('0.4.0'), 'latest-mac.yml'] });
  const live = fs.readFileSync(join(built.dir, 'latest-mac.yml'), 'utf8').replace(/0\.4\.0/g, '0.3.0');
  fakes.fetchText = (original => async url => (calls.some(call => call.includes('upload') && call.includes('latest-mac.yml')) ? original(url) : live))(fakes.fetchText);
  await publish(publishArgs(built), fakes);
  const writes = calls.filter(call => /release (create|upload|delete-asset)/.test(call));
  assert.equal(writes.some(call => call.includes('release create MindSuiteDesktop/0.4.0')), false, 'the page was not created again');
  assert.match(writes[0], /release upload MindSuiteDesktop-updates .*universal-mac\.zip .*--clobber/);
  assert.match(writes[1], /release upload MindSuiteDesktop-updates .*latest-mac\.yml/);
  // a page that lacks a file gets it added (never replaced), then the feed follows
  const half = deps({ existing: ['MindSuiteDesktop/0.4.0', 'MindSuiteDesktop-updates'], pageAssets: page.slice(0, 2), assets: [lib.zipName('0.4.0')] });
  const again = release();
  const liveAgain = fs.readFileSync(join(again.dir, 'latest-mac.yml'), 'utf8').replace(/0\.4\.0/g, '0.3.0');
  half.deps.fetchText = (original => async url => (half.calls.some(call => call.includes('upload') && call.includes('latest-mac.yml')) ? original(url) : liveAgain))(half.deps.fetchText);
  await publish(publishArgs(again), half.deps);
  const added = half.calls.filter(call => /release upload MindSuiteDesktop\/0\.4\.0/.test(call));
  assert.equal(added.length, 1);
  assert.match(added[0], /SHA256SUMS --repo o\/MindSuite$/);
  assert.equal(half.calls.some(call => call.startsWith('release edit')), false, 'a published page is not edited');
  // a create that died partway left a draft: its missing file goes in, then the draft is published, then the feed
  const drafted = deps({ existing: ['MindSuiteDesktop/0.4.0', 'MindSuiteDesktop-updates'], pageAssets: page.slice(0, 2), assets: [lib.zipName('0.4.0')], draft: true });
  const third = release();
  const liveThird = fs.readFileSync(join(third.dir, 'latest-mac.yml'), 'utf8').replace(/0\.4\.0/g, '0.3.0');
  drafted.deps.fetchText = (original => async url => (drafted.calls.some(call => call.includes('upload') && call.includes('latest-mac.yml')) ? original(url) : liveThird))(drafted.deps.fetchText);
  await publish(publishArgs(third), drafted.deps);
  const order = drafted.calls.filter(call => /release (upload|edit)/.test(call));
  assert.match(order[0], /^release upload MindSuiteDesktop\/0\.4\.0 .*SHA256SUMS/);
  assert.equal(order[1], 'release edit MindSuiteDesktop/0.4.0 --repo o/MindSuite --draft=false --latest=false');
  assert.match(order[2], /^release upload MindSuiteDesktop-updates /);
});

test('refuses a release without CalMind\'s passed carry-over gate on the CalMind bundle it hosts', async () => {
  const edit = change => dir => {
    const file = join(dir, 'release.json');
    fs.writeFileSync(file, JSON.stringify(change(JSON.parse(fs.readFileSync(file, 'utf8')))));
  };
  for (const [change, message] of [
    [r => { delete r.gates; return r; }, /no passed carry-over gate; rebuild with npm run release:mac/],
    [r => ({ ...r, gates: { ...r.gates, carryover: 'failed' } }), /no passed carry-over gate/],
    [r => ({ ...r, gates: { ...r.gates, calmindIndex: 'b'.repeat(64) } }), /another CalMind bundle/],
    [r => ({ ...r, hosted: { calmind: { ...r.hosted.calmind, index: 'c'.repeat(64) } } }), /another CalMind bundle/],
    [r => { delete r.hosted; return r; }, /another CalMind bundle/],
  ]) {
    const built = release({ mutate: edit(change) });
    const { calls, deps: d } = deps();
    await assert.rejects(publish(publishArgs(built), d), message);
    assert.equal(calls.length, 0, 'nothing was asked of GitHub');
  }
  const { calls, deps: d } = deps();
  await publish(publishArgs(release(), { dryRun: true }), d);
  assert.ok(calls.length > 0, 'a release with a passed gate goes on');
});
