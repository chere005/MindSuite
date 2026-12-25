'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const lib = require('../tools/release-lib.cjs');

const pkg = JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8'));
const read = file => readFileSync(join(__dirname, '..', file), 'utf8');
const SHA = 'A'.repeat(86) + '==';

test('the feed document names one zip with its version, hash and size', () => {
  const text = lib.feedYaml({ version: '0.4.0', file: lib.zipName('0.4.0'), sha512: SHA, size: 5, releaseDate: '2026-11-23T00:00:00.000Z' });
  assert.deepEqual(lib.parseFeed(text), { version: '0.4.0', file: 'MindSuite-0.4.0-universal-mac.zip', sha512: SHA, size: 5 });
  assert.throws(() => lib.feedYaml({ version: '0.4', file: 'a.zip', sha512: SHA, size: 5, releaseDate: 'x' }), /x\.y\.z/);
  assert.throws(() => lib.feedYaml({ version: '0.4.0', file: '../MindSuite-0.4.0-.zip', sha512: SHA, size: 5, releaseDate: 'x' }), /plain/);
  assert.throws(() => lib.feedYaml({ version: '0.4.0', file: 'MindSuite-0.5.0-universal-mac.zip', sha512: SHA, size: 5, releaseDate: 'x' }), /version/);
  assert.throws(() => lib.feedYaml({ version: '0.4.0', file: lib.zipName('0.4.0'), sha512: 'short', size: 5, releaseDate: 'x' }), /SHA-512/);
  assert.throws(() => lib.feedYaml({ version: '0.4.0', file: lib.zipName('0.4.0'), sha512: SHA, size: 0, releaseDate: 'x' }), /empty/);
  assert.throws(() => lib.parseFeed(text.replace('path: MindSuite-0.4.0-universal-mac.zip', 'path: other.zip')), /two different/);
});

test('one universal app ships in both the Mac installer and the update', () => {
  assert.equal(lib.dmgName('0.4.0'), 'MindSuite-0.4.0-universal.dmg');
  assert.match(pkg.scripts['build:mac'], /--mac dir --universal/);
  assert.equal(pkg.build.mac.mergeASARs, false, 'preserve the identical JS archive across both CPUs');
  const lane = read('tools/release-mac.cjs');
  assert.match(lane, /checkMacArchive\(resources, pkg, headerHash,[\s\S]*checkWebBundle\([\s\S]*'--universal', '--no-install'/);
  assert.match(pkg.scripts['install:mac'], /--universal --install-prebuilt/);
  assert.match(read('main.cjs'), /universalMac: true/);
  const release = read('tools/release-mac.cjs');
  assert.match(release, /electron-builder --mac dir --universal --publish never/);
  assert.match(release, /'--universal', '--no-install'/);
  assert.match(release, /'--universal', '--verify-only'/);
  for (const tool of [release, read('tools/publish-desktop.cjs')]) {
    assert.match(tool, /'tools\/ci\/verify-macos-dmg\.sh'\), dmg, 'MindSuite', '--universal'/);
  }
});

test('the Mac release rejects an empty, incomplete or damaged app.asar even with a matching header hash', async t => {
  const asar = require('@electron/asar');
  const { createHash } = require('node:crypto');
  const { Readable } = require('node:stream');
  const { finished } = require('node:stream/promises');
  const { checkMacArchive, checkWebBundle } = require('../tools/check-mac-archive.cjs');
  const resources = mkdtempSync(join(tmpdir(), 'mac-archive-'));
  const archive = join(resources, 'app.asar');
  t.after(() => { asar.uncache(archive); rmSync(resources, { recursive: true, force: true }); });
  const pack = async files => {
    const streams = Object.entries(files).map(([path, text]) => ({
      type: 'file', path, unpacked: false, stat: { size: Buffer.byteLength(text), mode: 0o644 },
      streamGenerator: () => Readable.from([Buffer.from(text)]),
    }));
    await finished(await asar.createPackageFromStreams(archive, streams));
    return createHash('sha256').update(asar.getRawHeader(archive).headerString).digest('hex');
  };
  const check = hash => checkMacArchive(resources, pkg, hash, ['shell.js']);
  const empty = await pack({});
  assert.throws(() => check(empty), /app.asar is empty/);
  const missing = await pack({ 'package.json': JSON.stringify(pkg) });
  assert.throws(() => check(missing), /main\.cjs/);
  const files = {
    'package.json': JSON.stringify(pkg), 'main.cjs': 'require("./shell.js")', 'shell.js': 'ready()',
    'node_modules/electron-updater/out/main.js': 'start()', 'web/index.html': '<script src="/calmind/app.js"></script>',
  };
  const read = check(await pack(files));
  assert.throws(() => checkWebBundle(read, 'web', '/calmind/'), /app\.js/);
  const valid = await pack({ ...files, 'web/app.js': 'render()' });
  checkWebBundle(check(valid), 'web', '/calmind/');
  assert.throws(() => check(empty), /ElectronAsarIntegrity/);
  writeFileSync(archive, readFileSync(archive).subarray(0, -1));
  assert.throws(() => checkWebBundle(check(valid), 'web', '/calmind/'), /integrity check failed/);
});

test('a feed must describe exactly the zip it ships with', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'release-test-'));
  try {
    const zip = join(folder, lib.zipName('0.4.0'));
    writeFileSync(zip, 'zip bytes');
    const make = bytes => lib.feedYaml({ version: '0.4.0', file: lib.zipName('0.4.0'), sha512: lib.sha512Base64(bytes), size: bytes.length, releaseDate: 'now' });
    await lib.checkFeedAgainstZip(make(Buffer.from('zip bytes')), zip, '0.4.0');
    await assert.rejects(lib.checkFeedAgainstZip(make(Buffer.from('other bytes')), zip, '0.4.0'), /size and SHA-512/);
    await assert.rejects(lib.checkFeedAgainstZip(make(Buffer.from('zip bytes')), zip, '0.5.0'), /does not name/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('release names are fixed and never use the repository-wide Latest address', () => {
  assert.equal(lib.releaseTag('0.4.0'), 'MindSuiteDesktop/0.4.0');
  assert.equal(lib.feedUrl('o/MindSuite'), 'https://github.com/o/MindSuite/releases/download/MindSuiteDesktop-updates');
  assert.doesNotMatch(lib.feedUrl('o/MindSuite'), /latest/i);
  assert.equal(lib.sha256Line('ab', 'f.zip'), 'ab  f.zip\n');
});

test('the packaged feed file, the app and the release lane agree on one fixed feed', () => {
  lib.checkAppFeedFile(read('app-update.yml'), 'chere005/MindSuite');
  assert.match(read('main.cjs'), new RegExp(lib.feedUrl('chere005/MindSuite').replace(/[.]/g, '\\.')));
  assert.ok(pkg.build.extraResources.some(entry => entry.from === 'app-update.yml' && entry.to === 'app-update.yml'), 'every platform carries the feed file');
  assert.ok(pkg.build.extraResources.some(entry => entry.from === 'runtime' && entry.to === 'mindsuite-local'), 'every platform carries the hosted apps');
  assert.equal(pkg.build.mac.extraResources, undefined);
  assert.equal(pkg.dependencies['electron-updater'], '6.8.12', 'the updater hand-off the guard overrides is pinned exactly');
  assert.equal(pkg.build.mac.identity, '-', 'electron-builder only builds; tools/mac-sign-install.sh signs');
  assert.equal(pkg.build.mac.notarize, false);
  assert.doesNotMatch(JSON.stringify(pkg), /signCommand|certificateFile|certificateSubjectName|azureSignOptions|--latest(?!=false)/);
});

test('entitlements grant exactly JIT', () => {
  const keys = [...read('entitlements.mac.plist').matchAll(/<key>([^<]+)<\/key>\s*<true\/>/g)].map(match => match[1]);
  assert.deepEqual(keys, ['com.apple.security.cs.allow-jit']);
  assert.equal(pkg.build.mac.extendInfo, undefined);
});

test('installers and the installed app use the full BSD license alongside third-party notices', () => {
  const { build } = pkg;
  const license = read('licenses/LICENSE.txt');
  assert.equal(pkg.license, 'BSD-3-Clause');
  assert.equal(license, read('../LICENSE'));
  assert.ok(read('THIRD-PARTY-NOTICES.txt').includes(license.trim()));
  assert.ok(build.extraResources.includes('THIRD-PARTY-NOTICES.txt'));
  assert.equal(build.nsis.license, 'licenses/LICENSE.txt');
  assert.equal(build.appImage.license, build.nsis.license);
  assert.deepEqual(build.extraResources.find(entry => entry.to === 'LICENSE.txt'), { from: build.nsis.license, to: 'LICENSE.txt' });
  assert.deepEqual(build.deb.fpm, [`THIRD-PARTY-NOTICES.txt=/usr/share/doc/${pkg.name}/copyright`]);
  const { dmgLicensePlist } = require('../tools/installer-license.cjs');
  const plist = dmgLicensePlist(license);
  assert.ok(plist.includes(`<data>${Buffer.from(license).toString('base64')}</data>`));
  for (const key of ['LPic', 'STR#', 'TEXT']) assert.ok(plist.includes(`<key>${key}</key>`));
  assert.throws(() => dmgLicensePlist(''), /nonempty/);
  assert.throws(() => dmgLicensePlist('©'), /ASCII/);
});

test('Windows and Linux are x64 installers named as the release tools expect, unsigned, with a per-user NSIS', () => {
  const v = '9.8.7';
  const name = (template, arch) => template.replaceAll('${version}', v).replaceAll('${ext}', template.includes('setup') ? 'exe' : arch);
  assert.deepEqual(pkg.build.win.target, [{ target: 'nsis', arch: ['x64'] }]);
  assert.deepEqual(pkg.build.win.extraFiles, [{ from: 'licenses/windows-installer', to: 'Installer Licenses' }]);
  assert.deepEqual(pkg.build.linux.extraFiles, [{ from: 'licenses/linux-appimage', to: 'Installer Licenses' }]);
  assert.match(read('licenses/windows-installer/README.txt'), /NSIS 3\.0\.4\.1/);
  assert.deepEqual(pkg.build.linux.target, [{ target: 'AppImage', arch: ['x64'] }, { target: 'deb', arch: ['x64'] }]);
  assert.deepEqual([name(pkg.build.win.artifactName)], lib.ciPlatform('win32').files(v));
  // Windows: the .ico with every size Windows asks for, in the exe and packed for the window.
  assert.equal(pkg.build.win.icon, 'assets/icon.ico');
  assert.ok(pkg.build.files.includes('assets/icon.ico'));
  assert.deepEqual([name(pkg.build.appImage.artifactName, 'AppImage'), name(pkg.build.deb.artifactName, 'deb')], lib.ciPlatform('linux').files(v));
  assert.equal(pkg.build.nsis.oneClick, true);
  assert.equal(pkg.build.nsis.perMachine, false, 'a per-user install updates without elevation');
  assert.equal(pkg.build.nsis.deleteAppDataOnUninstall, false);
  assert.ok(pkg.build.linux.maintainer, 'a .deb needs a maintainer');
  assert.match(pkg.scripts['build:windows'], /stage-local\.cjs --for win32 && electron-builder --win nsis --x64 /);
  assert.match(pkg.scripts['build:linux'], /stage-local\.cjs --for linux && electron-builder --linux AppImage deb --x64 /);
  assert.doesNotMatch(JSON.stringify(pkg.build.win), /certificate|sign/i);
});

test('Windows: the Start menu shortcut sits in the MindSuite folder, and an install deletes only the old top-level one', () => {
  // electron-builder makes $SMPROGRAMS\<menuCategory>\<shortcutName>.lnk and records the folder for its uninstaller.
  assert.equal(pkg.build.nsis.menuCategory, 'MindSuite');
  const include = pkg.build.nsis.include;
  assert.equal(include, 'installer-start-menu.nsh', 'a path from the project directory (there is no build/ resources folder)');
  const lines = read(include).split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith(';')).map(l => l.trim());
  // customInstall runs after addStartMenuLink made (or, on an update that keeps shortcuts, moved) the new one.
  assert.deepEqual(lines, ['!macro customInstall', `Delete "$SMPROGRAMS\\${pkg.build.nsis.shortcutName}.lnk"`, '!macroend'],
    'one Delete of the pre-folder shortcut, nothing recursive and nothing else');
});

test('a feed read back too soon after its upload is read again before it counts as wrong', async () => {
  const { readsBack } = require('../tools/release-lib.cjs');
  const waits = [];
  const wait = async ms => { waits.push(ms); };
  const served = ['old', 'old', 'new'];
  assert.equal(await readsBack(async () => served.shift() ?? 'new', 'feed', 'new', { wait }), true);
  assert.deepEqual(waits, [5000, 6000]);
  assert.equal(await readsBack(async () => 'old', 'feed', 'new', { wait, attempts: 3 }), false);
});

test('the read-back window is about three minutes, with growing waits, and a failed read is read again', async () => {
  const { readsBack } = require('../tools/release-lib.cjs');
  const waits = [];
  let reads = 0;
  assert.equal(await readsBack(async () => { reads += 1; throw new Error('HTTP 502'); }, 'feed', 'new', { wait: async ms => { waits.push(ms); } }), false);
  assert.equal(reads, 24);
  assert.deepEqual(waits.slice(0, 4), [5000, 6000, 7000, 8000]);
  assert.ok(waits.every(ms => ms <= 8000));
  const total = waits.reduce((a, b) => a + b, 0);
  assert.ok(total >= 150000 && total <= 200000, `${total} ms`);
});

test('a CDN still serving the old feed counts as published when the release asset matches the upload, with a warning', async () => {
  const { readsBack, assetMatches, sha256Hex } = require('../tools/release-lib.cjs');
  const bytes = Buffer.from('version: 9.9.0\n');
  const asset = (over = {}) => ({ name: 'latest-mac.yml', size: bytes.length, digest: `sha256:${sha256Hex(bytes)}`, ...over });
  const gh = assets => args => {
    assert.deepEqual(args, ['release', 'view', 'feed-tag', '--repo', 'o/r', '--json', 'assets']);
    return { status: 0, stdout: JSON.stringify({ assets }), stderr: '' };
  };
  assert.equal(assetMatches(gh([asset()]), 'o/r', 'feed-tag', 'latest-mac.yml', bytes), true);
  assert.equal(assetMatches(gh([asset({ size: 1 })]), 'o/r', 'feed-tag', 'latest-mac.yml', bytes), false);
  assert.equal(assetMatches(gh([asset({ digest: 'sha256:00' })]), 'o/r', 'feed-tag', 'latest-mac.yml', bytes), false);
  assert.equal(assetMatches(gh([asset({ digest: undefined })]), 'o/r', 'feed-tag', 'latest-mac.yml', bytes), false, 'no digest, no proof');
  assert.equal(assetMatches(gh([]), 'o/r', 'feed-tag', 'latest-mac.yml', bytes), false);
  assert.equal(assetMatches(() => ({ status: 1, stdout: '', stderr: 'boom' }), 'o/r', 'feed-tag', 'latest-mac.yml', bytes), false);
  const warned = [];
  const stale = async () => 'version: 9.8.0\n';
  const wait = async () => {};
  assert.equal(await readsBack(stale, 'feed', bytes.toString(), { wait, uploaded: () => assetMatches(gh([asset()]), 'o/r', 'feed-tag', 'latest-mac.yml', bytes), warn: m => warned.push(m) }), true);
  assert.equal(warned.length, 1);
  assert.match(warned[0], /^warning: .*matches the upload/);
  assert.equal(await readsBack(stale, 'feed', bytes.toString(), { wait, uploaded: () => assetMatches(gh([asset({ size: 3 })]), 'o/r', 'feed-tag', 'latest-mac.yml', bytes), warn: m => warned.push(m) }), false);
  assert.equal(warned.length, 1);
});

test('the Mac release measures the rounded corners before anything is staged or built, and nothing skips it', () => {
  const { runRound, checkRound, CHECK } = require('../tools/round-gate.cjs');
  const ok = 'ok: 0 rounded-corner defects; 8098 corners on 2332 boxes measured in 396 views. Not measured: 5 ::before/::after shapes (look at those by eye).\n';
  assert.deepEqual(checkRound(0, ok), { corners: 8098, boxes: 2332, views: 396 });
  assert.throws(() => checkRound(1, 'FAILED: 16 rounded-corner defects; 2868 corners on 836 boxes measured in 396 views'), /looks pixelated at some display scale, or the check could not run \(status 1\)/);
  assert.throws(() => checkRound(1, ok), /status 1/, 'the status counts whatever was printed');
  assert.throws(() => checkRound(null, ''), /status null/, 'a run that was killed');
  for (const said of ['', 'ok', 'ok: 0 rounded-corner defects; 0 corners on 0 boxes measured in 396 views', 'not ok: 0 rounded-corner defects; 9 corners on 3 boxes measured in 2 views']) {
    assert.throws(() => checkRound(0, said), /exited 0 without saying that it measured a corner/, said);
  }
  const calls = [];
  assert.deepEqual(runRound({ exec: args => { calls.push(args); return { status: 0, output: ok }; } }), { corners: 8098, boxes: 2332, views: 396 });
  assert.deepEqual(calls, [[CHECK]], 'the whole matrix: no --quick');
  assert.equal(CHECK, join(__dirname, '..', 'tools', 'round-check.mjs'));
  assert.throws(() => runRound({ exec: () => ({ status: 1, output: 'FAIL dialog' }) }), error => /status 1/.test(error.message) && error.output === 'FAIL dialog');
  assert.throws(() => runRound({ exec: () => ({ status: 0, output: ok }), check: join(__dirname, 'absent.mjs') }), /is missing; the rounded-corner check could not run/);

  const lane = read('tools/release-mac.cjs');
  const line = lane.split('\n').find(l => l.includes('heavy_lock "MindSuite Desktop release build"'));
  assert.match(line, /heavy_lock "MindSuite Desktop release build" && node tools\/round-gate\.cjs && \$\{stage\} && /, 'first under the lock, and the chain stops at it');
  assert.doesNotMatch(line, /round-gate\.cjs (\|\||;)/, 'never optional');
  assert.equal(lane.split('round-gate.cjs &&').length, 2, 'one call, the same for a release and for --scratch');
  const gate = read('tools/round-gate.cjs'), runner = read('tools/round-check.mjs'), config = read('tools/round-check.config.mjs');
  assert.doesNotMatch(gate, /process\.env|--quick|scratch \?/, 'no variable or flag skips it or makes it smaller');
  assert.doesNotMatch(runner, /SKIP|process\.exit\(0\)/, 'and the runner has no way to pass without running');
  assert.match(config, /^  ignore: \[\],$/m, 'nothing on the page is excused');
  assert.equal(pkg.scripts['test:round'], 'node tools/round-check.mjs');
});
