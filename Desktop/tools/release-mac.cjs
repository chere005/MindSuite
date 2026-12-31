#!/usr/bin/env node
'use strict';

// Build the MindSuite Desktop Mac release locally: rounded corners measured -> AcctMind staged -> CalMind's carry-over gate -> unsigned app -> Developer ID, hardened runtime,
// notarized and stapled app (tools/mac-sign-install.sh) -> zip + latest-mac.yml (the update feed document) -> dmg, notarized
// and stapled -> SHA256SUMS and release.json. Nothing is uploaded or installed; tools/publish-desktop.cjs publishes.
//
//   node tools/release-mac.cjs [--scratch] [--no-dmg] [--out DIR] [--repo OWNER/MindSuite]
//
// A release (no --scratch) needs a clean tracked tree and carries exactly the released AcctMind (../tools/check-hosted.mjs); no
// build ever carries CalMind (check-no-copies.cjs). --scratch keeps every step but marks the result as not releasable (publish refuses it).
// --no-dmg (scratch only) skips the dmg and its second Apple submission. The identity, team and notary profile come from
// .local/machine.env or MIND_SIGN_IDENTITY / MIND_NOTARY_PROFILE (see tools/mac-sign-install.sh).

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const lib = require('./release-lib.cjs');
const { checkMacArchive, checkWebBundle } = require('./check-mac-archive.cjs');
const { checkPackagedLicense, createLicensedDmg } = require('./installer-license.cjs');
const { checkGate } = require('./calmind-carryover-gate.cjs');
const { checkResources } = require('./check-no-copies.cjs');

const root = path.resolve(__dirname, '..');
const suite = path.resolve(root, '..');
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
  const dirty = run('git', ['status', '--porcelain', '--untracked-files=no', '--', '.'], { capture: true }).trim();
  if (dirty) die('tracked files under Desktop/ have uncommitted changes; a release is built from the commit that gets tagged');
  run('node', [path.join(suite, 'tools/check-hosted.mjs'), '--building']);
}
if (!fs.existsSync(path.join(root, 'node_modules/.bin/electron-builder'))) die('run npm ci in Desktop first');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const unsigned = path.join(root, 'dist/mac-universal/MindSuite.app');

// 1. measure the shell page's rounded corners at every display scale (tools/round-gate.cjs: no release ships an outline that
// looks stair-stepped at some scale; no flag skips it), stage AcctMind, run CalMind's carry-over gate
// (tools/calmind-carryover-gate.cjs: CalMind's most critical feature; no flag skips it), then build the unsigned universal app,
// all holding the heavy-build lock. A red gate stops here: nothing is built, signed, notarized or published. Both
// architectures use Electron's configured download cache.
say(`measuring rounded corners, staging, gating and building ${scratch ? 'a SCRATCH ' : ''}MindSuite ${version}`);
const stage = ['node', 'stage-local.cjs', ...(scratch ? [] : ['--release'])].join(' ');
const gateFile = path.join(out, 'carryover-gate.json');
fs.rmSync(path.join(root, 'dist/mac-universal'), { recursive: true, force: true });
const cache = process.env.electron_config_cache;
run('sh', ['-c', `. tools/heavy-lock.sh && heavy_lock "MindSuite Desktop release build" && node tools/round-gate.cjs && ${stage} && node tools/calmind-carryover-gate.cjs --out "$1" && node_modules/.bin/electron-builder --mac dir --universal --publish never \${2:+"$2"}`,
  'sh', gateFile, ...(cache ? [`--config.electronDownload.cache=${cache}`] : [])]);
const gates = JSON.parse(fs.readFileSync(gateFile, 'utf8'));
fs.rmSync(gateFile);

// 2. what was built must be what the lane promises
const plist = key => run('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, path.join(unsigned, 'Contents/Info.plist')], { capture: true }).trim();
if (plist('CFBundleShortVersionString') !== version) die('the built app version does not match package.json');
const resources = path.join(unsigned, 'Contents/Resources');
const headerHash = plist('ElectronAsarIntegrity:Resources/app.asar:hash');
checkMacArchive(resources, pkg, headerHash, [
  'shell.html', 'shell.js', 'shell-preload.cjs', 'apps.json', 'picker.js', 'calmind-host.cjs',
  'appsignin.cjs', 'local-apps.cjs', 'mealmind-preload.cjs', 'acctmind-preload.cjs', 'updater.cjs', 'update-guard.cjs', 'sister-updates.cjs',
]);
const runtime = path.join(resources, 'mindsuite-local');
const readHosted = file => fs.readFileSync(path.join(runtime, file));
try { checkResources(resources); } catch (error) { die(error.message); }
checkWebBundle(readHosted, 'acctmind', '/AcctMind/');
checkPackagedLicense(resources);
lib.checkAppFeedFile(fs.readFileSync(path.join(resources, 'app-update.yml'), 'utf8'), repo);
const staged = JSON.parse(readHosted('MANIFEST.json'));
if (!scratch && !staged.release) die('the staged AcctMind is not a release\'s');
try { checkGate(gates); } catch (error) { die(error.message); }

// The notary profile is resolved ONCE and handed to both submissions (the app and the dmg), in the order
// mac-sign-install.sh uses: MIND_NOTARY_PROFILE, NOTARY_PROFILE in .local/machine.env, then DisplayMind.
function notaryProfile() {
  if (process.env.MIND_NOTARY_PROFILE) return process.env.MIND_NOTARY_PROFILE;
  const fromFile = spawnSync('sh', ['-c', '. "$1/tools/machine-env.sh" && machine_load "$1" >/dev/null 2>&1 && printf %s "${NOTARY_PROFILE:-}"', 'sh', root], { encoding: 'utf8' });
  return (fromFile.status === 0 && fromFile.stdout.trim()) || 'DisplayMind';
}
const profile = notaryProfile();
if (!/^[A-Za-z0-9._ -]+$/.test(profile)) die('the notary profile name has unexpected characters');
say(process.env.ASC_KEY_ID && process.env.ASC_ISSUER_ID ? 'notarizing with the App Store Connect key' : `notarizing with the keychain profile '${profile}'`);

// 3. sign (hardened runtime, every nested Mach-O), notarize, staple, verify
run('plutil', ['-lint', path.join(root, 'entitlements.mac.plist')], { capture: true });
const signedDir = path.join(out, 'signed');
run('sh', [path.join(root, 'tools/mac-sign-install.sh'), '--universal', '--no-install', '--notary-profile', profile, '--out', signedDir,
  '--entitlements', path.join(root, 'entitlements.mac.plist'), '--nested-entitlements', path.join(root, 'entitlements.mac.plist'), unsigned]);
const app = path.join(signedDir, 'MindSuite.app');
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
  const probe = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'mindsuite-zip-'));
  try {
    run('ditto', ['-x', '-k', zip, probe]);
    run('sh', [path.join(root, 'tools/mac-sign-install.sh'), '--universal', '--verify-only', path.join(probe, 'MindSuite.app')], { capture: true });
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
    run('bash', [path.join(suite, 'tools/ci/notarize-dmg.sh'), '--profile', profile, dmg], { env: { ...process.env, APPLE_SIGNING_IDENTITY: identity } });
    run('bash', [path.join(suite, 'tools/ci/verify-macos-dmg.sh'), dmg, 'MindSuite', '--universal'], { env: { ...process.env, APPLE_TEAM_ID: team } });
    files.unshift(path.basename(dmg));
  }

  // 6. checksums and the record the publisher reads
  fs.writeFileSync(path.join(out, 'SHA256SUMS'), files.map(name => lib.sha256Line(lib.sha256Hex(fs.readFileSync(path.join(out, name))), name)).join(''));
  const commit = run('git', ['rev-parse', 'HEAD'], { capture: true }).trim();
  fs.writeFileSync(path.join(out, 'release.json'), `${JSON.stringify({
    app: 'MindSuite', version, repo, tag: lib.releaseTag(version), feedTag: lib.FEED_TAG, team, commit,
    release: !scratch && !noDmg, files: [...files, 'SHA256SUMS'], hosted: { acctmind: staged.acctmind }, gates,
  }, null, 2)}\n`);
  say(`${scratch ? 'scratch ' : ''}release ready in ${out}: ${files.join(', ')}`);
})().catch(error => die(error.message));
