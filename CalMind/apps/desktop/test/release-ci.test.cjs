'use strict';

// tools/release-ci.cjs: the Windows and Linux half of a release, with fake installers and a fake gh.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const lib = require('../tools/release-lib.cjs');
const { assemble, publish } = require('../tools/release-ci.cjs');

const REPO = 'o/MindSuite';
const V = '0.5.0';
const MAGIC = { exe: 'MZ', AppImage: '\x7fELF', deb: '!<arch>\n' };

function built(platform, { asar = ['index.html', 'calmind.cjs', 'appsignin.cjs', 'preload.cjs'], feed = `provider: generic\nurl: ${lib.feedUrl(REPO)}\n`, skip = [] } = {}) {
  const dist = fs.mkdtempSync(join(tmpdir(), 'release-ci-'));
  const resources = join(dist, platform === 'win32' ? 'win-unpacked' : 'linux-unpacked', 'resources');
  fs.mkdirSync(resources, { recursive: true });
  fs.copyFileSync(join(__dirname, '../licenses/LICENSE.txt'), join(resources, 'LICENSE.txt'));
  fs.writeFileSync(join(resources, 'app-update.yml'), feed);
  // an asar's header names its files as JSON keys
  if (asar) fs.writeFileSync(join(resources, 'app.asar'), JSON.stringify({ files: Object.fromEntries(asar.map(name => [name, {}])) }));
  for (const name of lib.ciPlatform(platform).files(V)) {
    if (!skip.includes(name)) fs.writeFileSync(join(dist, name), MAGIC[name.split('.').pop()] + ` ${name} bytes`);
  }
  return dist;
}

test('assembly rejects a missing or substituted app license before copying installers', t => {
  for (const platform of ['win32', 'linux']) {
    const dist = built(platform);
    t.after(() => fs.rmSync(dist, { recursive: true, force: true }));
    const file = join(dist, platform === 'win32' ? 'win-unpacked' : 'linux-unpacked', 'resources', 'LICENSE.txt');
    const assembleRelease = () => assemble({ platform, dist, out: join(dist, 'out'), version: V, repo: REPO });
    fs.writeFileSync(file, 'unrelated notice');
    assert.throws(assembleRelease, /license differs/);
    fs.unlinkSync(file);
    assert.throws(assembleRelease, /LICENSE.txt/);
    assert.equal(fs.existsSync(join(dist, 'out')), false);
  }
});

function assembled(platform, extra) {
  const dist = built(platform);
  const out = join(dist, 'out');
  assemble({ platform, dist, out, version: V, repo: REPO, commit: 'c'.repeat(40), ...extra });
  const notes = join(dist, 'notes.md');
  fs.writeFileSync(notes, 'notes');
  return { dir: out, notes };
}

function fakes({ live = null, tag = true, existing = [], pageAssets = [], feedAssets = [], createFails = false, draft = false } = {}) {
  const calls = [];
  let uploaded = null;
  return {
    calls,
    deps: {
      gh: args => {
        calls.push(args.join(' '));
        if (args[1] === 'view' && args.includes('tagName,assets,isDraft')) {
          const there = existing.includes(args[2]);
          return { status: there ? 0 : 1, stdout: there ? JSON.stringify({ assets: pageAssets, isDraft: draft }) : '', stderr: 'release not found' };
        }
        if (args[1] === 'view' && args.includes('tagName')) return { status: existing.includes(args[2]) ? 0 : 1, stdout: '{}', stderr: '' };
        if (args[1] === 'view') return { status: 0, stdout: JSON.stringify({ assets: feedAssets.map(name => ({ name })) }), stderr: '' };
        if (args[1] === 'create' && createFails) { existing.push(args[2]); return { status: 1, stdout: '', stderr: 'already exists' }; }
        if (args[1] === 'upload' && /latest(-linux)?\.yml$/.test(args[3])) uploaded = fs.readFileSync(args[3], 'utf8');
        return { status: 0, stdout: '', stderr: '' };
      },
      fetchText: async () => uploaded ?? live,
      hasTag: () => tag,
      log: () => {},
    },
  };
}
const args = (platform, release, extra = {}) => ({ platform, dir: release.dir, repo: REPO, version: V, notesFile: release.notes, ...extra });
const writes = calls => calls.filter(call => /release (create|upload|delete-asset|edit)/.test(call));

test('assemble writes the platform feed, checksums and record for exactly the installers built', () => {
  for (const platform of ['win32', 'linux']) {
    const spec = lib.ciPlatform(platform);
    const { dir } = assembled(platform);
    const record = JSON.parse(fs.readFileSync(join(dir, spec.record), 'utf8'));
    assert.deepEqual(record.files, [...spec.files(V), spec.feed, spec.sums]);
    assert.equal(record.tag, 'CalMind/0.5.0');
    assert.equal(record.release, true);
    const feed = lib.parseFeedFiles(fs.readFileSync(join(dir, spec.feed), 'utf8'));
    assert.deepEqual(feed.files.map(entry => entry.file), spec.files(V));
    for (const entry of feed.files) assert.equal(entry.sha512, lib.sha512Base64(fs.readFileSync(join(dir, entry.file))));
  }
  assert.deepEqual(lib.ciPlatform('linux').files(V), ['CalMind-0.5.0-x86_64.AppImage', 'CalMind-0.5.0-amd64.deb']);
  assert.deepEqual(lib.ciPlatform('win32').files(V), ['CalMind-0.5.0-x64-setup.exe']);
  assert.throws(() => lib.ciPlatform('darwin'), /win32 or linux/);
});

test('assemble refuses a wrong installer, feed address or an app without CalMind\'s export and shell', () => {
  const cases = [
    [() => { const dist = built('win32'); fs.writeFileSync(join(dist, lib.ciPlatform('win32').files(V)[0]), 'PK zip'); return dist; }, 'win32', /not a Windows executable/],
    [() => built('linux', { skip: ['CalMind-0.5.0-amd64.deb'] }), 'linux', /did not write CalMind-0\.5\.0-amd64\.deb/],
    [() => built('linux', { feed: 'provider: github\n' }), 'linux', /update feed/],
    [() => built('linux', { asar: ['calmind.cjs', 'appsignin.cjs', 'preload.cjs'] }), 'linux', /lacks index\.html/],
    [() => built('win32', { asar: null }), 'win32', /no app\.asar/],
  ];
  for (const [make, platform, message] of cases) {
    const dist = make();
    assert.throws(() => assemble({ platform, dist, out: join(dist, 'out'), version: V, repo: REPO }), message);
  }
  const dist = built('win32');
  assert.equal(assemble({ platform: 'win32', dist, out: join(dist, 'out'), version: V, repo: REPO, scratch: true }).release, false);
});

test('publish: the page, the feed release, the installers, the feed document last, then pruning of that platform only', async () => {
  const release = assembled('linux');
  const { calls, deps } = fakes({ feedAssets: ['CalMind-0.3.0-x86_64.AppImage', 'CalMind-0.4.0-x86_64.AppImage', 'CalMind-0.5.0-x86_64.AppImage',
    'CalMind-0.3.0-amd64.deb', 'CalMind-0.5.0-amd64.deb', 'CalMind-0.3.0-x64-setup.exe', 'CalMind-0.4.0-x64-setup.exe', 'CalMind-0.3.0-arm64-mac.zip'] });
  await publish(args('linux', release), deps);
  const list = writes(calls);
  assert.match(list[0], /^release create CalMind\/0\.5\.0 .*x86_64\.AppImage .*amd64\.deb .*SHA256SUMS-linux\.txt --repo o\/MindSuite --verify-tag .*--latest=false$/);
  assert.match(list[1], /^release create CalMindDesktop-updates .*--prerelease --latest=false/);
  assert.match(list[2], /^release upload CalMindDesktop-updates .*x86_64\.AppImage .*--clobber$/);
  assert.match(list[3], /^release upload CalMindDesktop-updates .*amd64\.deb .*--clobber$/);
  assert.match(list[4], /^release upload CalMindDesktop-updates .*latest-linux\.yml .*--clobber$/);
  assert.deepEqual(list.slice(5), ['release delete-asset CalMindDesktop-updates CalMind-0.3.0-x86_64.AppImage --repo o/MindSuite --yes']);
  assert.equal(calls.some(call => /--latest(?!=false)/.test(call)), false);
});

test('publish joins a page the Mac half made, adds only what is missing, and replaces an earlier attempt\'s files', async () => {
  const release = assembled('win32');
  const exe = lib.ciPlatform('win32').files(V)[0];
  const bytes = fs.readFileSync(join(release.dir, exe));
  const mac = [{ name: 'CalMind-0.5.0-arm64.dmg', size: 1 }, { name: 'SHA256SUMS', size: 1 }];
  const joined = fakes({ existing: ['CalMind/0.5.0', 'CalMindDesktop-updates'], pageAssets: [...mac, { name: exe, size: bytes.length, digest: `sha256:${lib.sha256Hex(bytes)}` }] });
  await publish(args('win32', release), joined.deps);
  const list = writes(joined.calls);
  assert.match(list[0], /^release upload CalMind\/0\.5\.0 .*SHA256SUMS-windows\.txt --repo o\/MindSuite$/);
  assert.equal(list.some(call => call.includes('release create')), false);
  assert.match(list.at(-1), /latest\.yml --repo o\/MindSuite --clobber$/);
  // the Mac half created the page between this run's look and its create: the create fails, the second look finds it
  const raced = fakes({ createFails: true, existing: ['CalMindDesktop-updates'], pageAssets: [] });
  await publish(args('win32', release), raced.deps);
  assert.equal(writes(raced.calls).filter(call => call.startsWith('release upload CalMind/0.5.0')).length, 2);
  // an earlier attempt uploaded its own (rebuilt, so different) exe and died before the feed: the feed is older, so it is replaced
  const other = fakes({ existing: ['CalMind/0.5.0', 'CalMindDesktop-updates'], pageAssets: [{ name: exe, size: bytes.length + 1 }] });
  await publish(args('win32', release), other.deps);
  const again = writes(other.calls);
  assert.ok(again.some(call => new RegExp(`^release upload CalMind/0\\.5\\.0 .*${exe.replace(/\./g, '\\.')} --repo o/MindSuite --clobber$`).test(call)), 'the stale exe is clobbered');
  assert.match(again.at(-1), /latest\.yml --repo o\/MindSuite --clobber$/);
  assert.equal(again.some(call => call.startsWith('release edit')), false, 'a published page is not edited');
});

test('publish finishes a draft page that an interrupted create left behind', async () => {
  const release = assembled('linux');
  const left = fakes({ existing: ['CalMind/0.5.0', 'CalMindDesktop-updates'], pageAssets: [], draft: true });
  await publish(args('linux', release), left.deps);
  const list = writes(left.calls);
  const edit = list.findIndex(call => call.startsWith('release edit'));
  assert.equal(list[edit], 'release edit CalMind/0.5.0 --repo o/MindSuite --draft=false --latest=false');
  assert.equal(list.slice(0, edit).every(call => call.startsWith('release upload CalMind/0.5.0')), true, 'published after its files are in');
  assert.equal(edit, 3, 'AppImage, deb and checksums first');
});

test('publish refuses a scratch build, a mismatch, an older or equal version, a missing tag or notes', async () => {
  const live = version => lib.feedYamlFiles({ version, files: [{ file: `CalMind-${version}-x64-setup.exe`, sha512: 'A'.repeat(86) + '==', size: 1 }], releaseDate: 'x' });
  const tamper = (release, name) => { fs.appendFileSync(join(release.dir, name), 'x'); return release; };
  const cases = [
    [assembled('win32', { scratch: true }), {}, /scratch build/],
    [tamper(assembled('win32'), 'CalMind-0.5.0-x64-setup.exe'), {}, /SHA256SUMS-windows/],
    [assembled('win32'), { live: live('0.5.0') }, /not newer/],
    [assembled('win32'), { live: live('0.6.0') }, /not newer/],
    [assembled('win32'), { tag: false }, /not on origin/],
  ];
  for (const [release, options, message] of cases) {
    const { calls, deps } = fakes(options);
    await assert.rejects(publish(args('win32', release), deps), message);
    assert.equal(writes(calls).length, 0, 'nothing was written');
  }
  const release = assembled('linux');
  await assert.rejects(publish(args('win32', release), fakes().deps), /ENOENT/);
  await assert.rejects(publish(args('linux', release, { version: '0.6.0' }), fakes().deps), /not linux 0\.6\.0/);
});

test('a dry run writes nothing', async () => {
  const { calls, deps } = fakes();
  const steps = await publish(args('linux', assembled('linux'), { dryRun: true }), deps);
  assert.equal(steps.length, 5, 'the page, the feed release, two installers and the feed document');
  assert.equal(writes(calls).length, 0);
});

test('the release workflow builds both platforms with these tools, from CalMind alone, and publishes only in a release', { skip: !fs.existsSync(join(__dirname, '../../../../.github/workflows/calmind-desktop-release.yml')) && 'not in a full MindSuite checkout' }, () => {
  const text = fs.readFileSync(join(__dirname, '../../../../.github/workflows/calmind-desktop-release.yml'), 'utf8');
  assert.doesNotMatch(text, /^\s+tags:/m, 'dispatched by the CalMind lane only: a web-only dtp tag builds no desktop app');
  for (const [platform, os, feed] of [['win32', 'windows-latest', 'latest.yml'], ['linux', 'ubuntu-latest', 'latest-linux.yml']]) {
    assert.ok(text.includes(`win32 windows-latest latest.yml`) && text.includes(`linux ubuntu-latest latest-linux.yml`), platform);
    assert.equal(lib.ciPlatform(platform).feed, feed, os);
  }
  assert.match(text, /electron-builder\/cli\.js --win nsis --x64 --publish never/);
  assert.match(text, /electron-builder\/cli\.js --linux AppImage deb --x64 --publish never/);
  assert.match(text, /sparse-checkout: \|\n\s+CalMind\n/, 'the build sees only CalMind/');
  assert.match(text, /\n  prepare:\n(?:    .*\n)*?    permissions:\n      contents: read\n    outputs:/, 'prepare only reads');
  assert.match(text, /node test\/smoke\.cjs dist\/win-unpacked\/CalMind\.exe/);
  assert.match(text, /xvfb-run -a node test\/smoke\.cjs dist\/linux-unpacked\/calmind/);
  assert.match(text, /release-ci\.cjs assemble --platform "\$PLATFORM"/);
  assert.match(text, /- name: Publish[^\n]*\n\s+if: env\.PREFLIGHT != 'true'\n[^]*release-ci\.cjs publish --platform "\$PLATFORM"/);
  assert.match(text, /CalMindDesktop-updates/);
  assert.doesNotMatch(text, /chere005|uses:\s*actions\/(upload|download)-artifact|cancel-in-progress: true|gh run rerun|Desktop\//);
  const pkg = JSON.parse(fs.readFileSync(join(__dirname, '../package.json'), 'utf8'));
  assert.equal(pkg.productName, 'CalMind');
  assert.equal(pkg.build.linux.executableName, 'calmind');
});
