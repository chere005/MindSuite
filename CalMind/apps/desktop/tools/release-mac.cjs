#!/usr/bin/env node
'use strict';

// Build the CalMind desktop Mac release locally: CalMind's web export staged -> unsigned app -> Developer ID, hardened
// runtime, notarized and stapled app (tools/mac-sign-install.sh) -> zip + latest-mac.yml (the update feed document) -> dmg, notarized
// and stapled -> SHA256SUMS and release.json. Nothing is uploaded or installed; tools/publish-desktop.cjs publishes.
//
//   node tools/release-mac.cjs [--scratch] [--no-dmg] [--out DIR] [--repo OWNER/MindSuite]
//
// A release (no --scratch) needs a clean tracked tree under CalMind/ (the export is built from it: run CalMind's
// `npm run export:web` first; tools/stage-web.cjs refuses an export built for another path). --scratch keeps every step but marks the result as not releasable (publish refuses it).
// --no-dmg (scratch only) skips the dmg and its second Apple submission. The identity, team and notary profile come from
// CalMind's .local/machine.env (APPLE_TEAM_ID, MAC_SIGN_IDENTITY, NOTARY_PROFILE; ../../tools/machine-env.sh) or
// MIND_SIGN_IDENTITY / MIND_NOTARY_PROFILE (see tools/mac-sign-install.sh). Everything it runs is under CalMind/.

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const lib = require('./release-lib.cjs');
const { checkMacArchive, checkWebBundle } = require('./check-mac-archive.cjs');
const { checkPackagedLicense, createLicensedDmg } = require('./installer-license.cjs');

const root = path.resolve(__dirname, '..');
const calmind = path.resolve(root, '../..');
const args = process.argv.slice(2);
const flag = name => args.includes(name);
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const scratch = flag('--scratch');
const noDmg = flag('--no-dmg');
const repo = option('--repo', 'chere005/MindSuite');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version;
const out = path.resolve(option('--out', path.join(root, 'dist', scratch ? 'scratch' : 'release')));

function die(message) { console.error(`release-mac: ${message}`); process.exit(1); }
function say(message) { console.log(`release-mac: ${message}`); }
function run(file, fileArgs, { cwd = root, env = process.env, capture = false } = {}) {
  const result = spawnSync(file, fileArgs, { cwd, env, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'inherit', 'inherit'], maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) die(`${path.basename(file)} ${fileArgs.slice(0, 2).join(' ')} failed${capture ? `: ${(result.stderr || result.stdout || '').trim().split('\n').slice(-3).join(' | ')}` : ''}`);
  return result.stdout;
}

if (process.platform !== 'darwin' || process.arch !== 'arm64') die('build the universal macOS release with an arm64 node on an Apple silicon Mac.');
if (!scratch) {
  if (noDmg) die('a release always includes the notarized dmg; --no-dmg is for --scratch only');
  const dirty = run('git', ['status', '--porcelain', '--untracked-files=no', '--', '.'], { cwd: calmind, capture: true }).trim();
  if (dirty) die('tracked files under CalMind/ have uncommitted changes; a release is built from the commit that gets tagged');
}
if (!fs.existsSync(path.join(root, 'node_modules/.bin/electron-builder'))) die('run npm ci in CalMind/apps/desktop first');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const unsigned = path.join(root, 'dist/mac-universal/CalMind.app');

// 0. the carry-over gate (CalMind's most critical feature): the rule, then the web export this build packs. No way around it.
say('carry-over gate');
const gateScript = path.join(calmind, 'tools/carryover-gate.sh');
run('sh', [gateScript, '--core'], { cwd: calmind });
run('sh', [gateScript, '--dist'], { cwd: calmind });
const gates = { carryover: 'passed', calmindIndex: lib.sha256Hex(fs.readFileSync(path.join(calmind, 'apps/app/dist/index.html'))), at: new Date().toISOString() };

// 1. stage the web export and build the unsigned app, holding the heavy-build lock (CalMind's own tools/heavy-lock.sh)
say(`staging and building ${scratch ? 'a SCRATCH ' : ''}CalMind ${version}`);
const appVersion = JSON.parse(fs.readFileSync(path.join(calmind, 'apps/app/app.json'), 'utf8')).expo.version;
if (appVersion !== version) die(`apps/desktop/package.json says ${version} but CalMind is ${appVersion}; the lane keeps them equal`);
fs.rmSync(path.join(root, 'dist/mac-universal'), { recursive: true, force: true });
// Use the same build-volume cache as Electron's install script for both CPU downloads.
const cache = process.env.electron_config_cache;
run('sh', ['-c', '. ../../tools/heavy-lock.sh && heavy_lock "CalMind desktop release build" && npm run -s build:mac -- "$@"',
  'sh', ...(cache ? [`--config.electronDownload.cache=${cache}`] : [])]);

// 2. what was built must be what the lane promises, and the export it packs the one the gate passed
if (JSON.parse(fs.readFileSync(path.join(root, 'web/.staged.json'), 'utf8')).index !== gates.calmindIndex) die('the staged web export is not the one the carry-over gate passed');
const plist = key => run('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, path.join(unsigned, 'Contents/Info.plist')], { capture: true }).trim();
if (plist('CFBundleShortVersionString') !== version) die('the built app version does not match package.json');
const resources = path.join(unsigned, 'Contents/Resources');
const headerHash = plist('ElectronAsarIntegrity:Resources/app.asar:hash');
const readArchive = checkMacArchive(resources, pkg, headerHash, [
  'dock-icon.cjs', 'platform.cjs', 'updater.cjs', 'update-guard.cjs',
  'shell/calmind.cjs', 'shell/local-app.cjs', 'shell/preload.cjs', 'shell/appsignin.cjs', 'shell/signin-loopback.cjs', 'shell/window.cjs',
]);
checkWebBundle(readArchive, 'web', '/calmind/');
checkPackagedLicense(resources);
lib.checkAppFeedFile(fs.readFileSync(path.join(resources, 'app-update.yml'), 'utf8'), repo);
if (plist('CFBundleIdentifier') !== 'com.seancheren.calmind.desktop') die('the built app is not com.seancheren.calmind.desktop');
const dockTile = plist('NSDockTilePlugIn');
if (dockTile !== pkg.build.mac.extendInfo.NSDockTilePlugIn) die('the built app registers the wrong Dock tile plug-in');
run('codesign', ['--verify', '--strict', path.join(unsigned, 'Contents', 'PlugIns', dockTile)], { capture: true });

// Use the same configured team or identity for signing and archive verification, and the same notary profile for
// the app and the dmg. Explicit environment variables win over CalMind's untracked .local/machine.env.
function machineValue(name) {
  const fromFile = spawnSync('sh', ['-c', `. "$1/tools/machine-env.sh" && machine_load "$1" >/dev/null 2>&1 && printf %s "\${${name}:-}"`, 'sh', calmind], { encoding: 'utf8' });
  return fromFile.status === 0 ? fromFile.stdout.trim() : '';
}
const profile = process.env.MIND_NOTARY_PROFILE || machineValue('NOTARY_PROFILE') || 'DisplayMind';
const signEnv = {
  ...process.env,
  MIND_SIGN_IDENTITY: process.env.MIND_SIGN_IDENTITY || machineValue('MAC_SIGN_IDENTITY'),
  APPLE_TEAM_ID: process.env.APPLE_TEAM_ID || machineValue('APPLE_TEAM_ID'),
};
if (!/^[A-Za-z0-9._ -]+$/.test(profile)) die('the notary profile name has unexpected characters');
say(process.env.ASC_KEY_ID && process.env.ASC_ISSUER_ID ? 'notarizing with the App Store Connect key' : `notarizing with the keychain profile '${profile}'`);

// 3. sign (hardened runtime, every nested Mach-O), notarize, staple, verify
run('plutil', ['-lint', path.join(root, 'entitlements.mac.plist')], { capture: true });
const signedDir = path.join(out, 'signed');
run('sh', [path.join(root, 'tools/mac-sign-install.sh'), '--universal', '--no-install', '--notary-profile', profile, '--out', signedDir,
  '--entitlements', path.join(root, 'entitlements.mac.plist'), '--nested-entitlements', path.join(root, 'entitlements.mac.plist'), unsigned], { env: signEnv });
const app = path.join(signedDir, 'CalMind.app');
const shown = spawnSync('/usr/bin/codesign', ['-dvv', app], { encoding: 'utf8' });
const team = /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(`${shown.stderr}${shown.stdout}`)?.[1];
if (!team) die('the signed app has no team identifier');
const entitlements = spawnSync('/usr/bin/codesign', ['-d', '--entitlements', ':-', app], { encoding: 'utf8' });
const granted = [...`${entitlements.stdout}${entitlements.stderr}`.matchAll(/<key>([^<]+)<\/key>/g)].map(match => match[1]).sort();
if (granted.join() !== ['com.apple.security.cs.allow-jit'].join()) die(`unexpected entitlements: ${granted.join(', ')}`);

// 4. the zip the updater downloads, and the feed document that describes exactly it
const zip = path.join(out, lib.zipName(version));
run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip]);
run('unzip', ['-tq', zip], { capture: true });
const data = fs.readFileSync(zip);
const feedText = lib.feedYaml({ version, file: path.basename(zip), sha512: lib.sha512Base64(data), size: data.length, releaseDate: new Date().toISOString() });
fs.writeFileSync(path.join(out, 'latest-mac.yml'), feedText);
(async () => {
  await lib.checkFeedAgainstZip(feedText, zip, version);
  // The zip must unpack to the same verified app.
  const probe = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'calmind-zip-'));
  try {
    run('ditto', ['-x', '-k', zip, probe]);
    run('sh', [path.join(root, 'tools/mac-sign-install.sh'), '--universal', '--verify-only', path.join(probe, 'CalMind.app')], { env: signEnv, capture: true });
  } finally { fs.rmSync(probe, { recursive: true, force: true }); }

  // 5. the dmg, notarized and stapled, then the shared gate over it and the app inside
  const files = [path.basename(zip), 'latest-mac.yml'];
  let dmg = null;
  if (!noDmg) {
    dmg = path.join(out, lib.dmgName(version));
    createLicensedDmg(app, dmg);
    // the dmg is signed by the same identity that signed the app (its leaf Authority line)
    const identity = /^Authority=(Developer ID Application: .*)$/m.exec(`${shown.stderr}${shown.stdout}`)?.[1];
    if (!identity) die('could not read the signing identity for the dmg');
    run('bash', [path.join(__dirname, 'notarize-dmg.sh'), '--profile', profile, dmg], { env: { ...process.env, APPLE_SIGNING_IDENTITY: identity } });
    run('bash', [path.join(__dirname, 'verify-macos-dmg.sh'), dmg, 'CalMind', '--universal'], { env: { ...process.env, APPLE_TEAM_ID: team } });
    files.unshift(path.basename(dmg));
  }

  // 6. checksums and the record the publisher reads
  fs.writeFileSync(path.join(out, 'SHA256SUMS'), files.map(name => lib.sha256Line(lib.sha256Hex(fs.readFileSync(path.join(out, name))), name)).join(''));
  const commit = run('git', ['rev-parse', 'HEAD'], { cwd: calmind, capture: true }).trim();
  fs.writeFileSync(path.join(out, 'release.json'), `${JSON.stringify({
    app: 'CalMind', version, repo, tag: lib.releaseTag(version), feedTag: lib.FEED_TAG, team, commit,
    release: !scratch && !noDmg, files: [...files, 'SHA256SUMS'], gates,
  }, null, 2)}\n`);
  say(`${scratch ? 'scratch ' : ''}release ready in ${out}: ${files.join(', ')}`);
})().catch(error => die(error.message));
