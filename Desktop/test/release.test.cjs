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

test('the hosted apps are pinned, and a release stages only notarized builds', () => {
  const pins = JSON.parse(read('runtime-pins.json'));
  assert.deepEqual(Object.keys(pins).sort(), ['calmind']);
  // CalMind is the canonical CalMind desktop app: its own bundle id (never the phone's), and its release tag in this repository.
  assert.equal(pins.calmind.bundleId, 'com.seancheren.calmind.desktop');
  assert.equal(pins.calmind.repo, 'MindSuite');
  assert.equal(pins.calmind.tag, `CalMind/${pins.calmind.version}`);
  for (const pin of Object.values(pins)) assert.match(pin.version, /^\d+\.\d+\.\d+$/);
  assert.match(read('stage-local.cjs'), /notarized, hardened/);
  assert.match(read('tools/release-mac.cjs'), /'--release'/);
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
  assert.deepEqual([name(pkg.build.appImage.artifactName, 'AppImage'), name(pkg.build.deb.artifactName, 'deb')], lib.ciPlatform('linux').files(v));
  assert.equal(pkg.build.nsis.oneClick, true);
  assert.equal(pkg.build.nsis.perMachine, false, 'a per-user install updates without elevation');
  assert.equal(pkg.build.nsis.deleteAppDataOnUninstall, false);
  assert.ok(pkg.build.linux.maintainer, 'a .deb needs a maintainer');
  assert.match(pkg.scripts['build:windows'], /stage-local\.cjs --for win32 && electron-builder --win nsis --x64 /);
  assert.match(pkg.scripts['build:linux'], /stage-local\.cjs --for linux && electron-builder --linux AppImage deb --x64 /);
  assert.doesNotMatch(JSON.stringify(pkg.build.win), /certificate|sign/i);
});

test('a feed read back too soon after its upload is read again before it counts as wrong', async () => {
  const { readsBack } = require('../tools/release-lib.cjs');
  const waits = [];
  const wait = async ms => { waits.push(ms); };
  const served = ['old', 'old', 'new'];
  assert.equal(await readsBack(async () => served.shift() ?? 'new', 'feed', 'new', { wait }), true);
  assert.deepEqual(waits, [5000, 5000]);
  assert.equal(await readsBack(async () => 'old', 'feed', 'new', { wait, attempts: 3 }), false);
});
