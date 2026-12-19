#!/usr/bin/env node
'use strict';

// The Windows and Linux half of a MindSuite Desktop release, run by .github/workflows/desktop-release.yml on the runner of
// that platform (x64). The Mac half stays local (tools/release-mac.cjs, tools/publish-desktop.cjs); the two halves share
// the release page MindSuiteDesktop/<version> and the feed release MindSuiteDesktop-updates, and each platform has its
// own feed document there, so neither half waits for the other.
//
//   node tools/release-ci.cjs assemble --platform win32|linux --gate FILE [--dist dist] [--out dist/ci-release] [--scratch] [--repo OWNER/MindSuite]
//   node tools/release-ci.cjs publish  --platform win32|linux [--dir dist/ci-release] [--repo OWNER/MindSuite] [--keep 2] [--dry-run]
//
// assemble: after `electron-builder`, checks what was built (installers by their magic bytes, the packaged update feed
// address, the staged hosted apps at their pinned commits) and writes the platform's feed document (latest.yml or
// latest-linux.yml), SHA256SUMS-<windows|linux>.txt and release-<windows|linux>.json beside copies of the installers. It
// refuses without CalMind's passed carry-over gate for the hosted CalMind's commit (--gate: the file
// tools/calmind-carryover-gate.cjs --core-only wrote) and records it as `gates`; publish refuses a record without it.
// publish: the checks again, then the release page (created, or the missing files added to an existing one; a file
// that is there with other bytes is refused), the feed release if it does not exist, the installers, the feed document
// LAST, a read-back, and pruning of that platform's installers beyond --keep. Installers are not Authenticode signed
// (the suite's decision): Windows and Linux updates rest on HTTPS and the SHA-512 in the feed.

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const lib = require('./release-lib.cjs');
const pins = require('../runtime-pins.json');
const { checkGate } = require('./calmind-carryover-gate.cjs');

const root = path.resolve(__dirname, '..');
const compare = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MAGIC = { '.exe': ['MZ', 'a Windows executable'], '.AppImage': ['\x7fELF', 'an ELF executable'], '.deb': ['!<arch>\n', 'a Debian package'] };

function checkMagic(file) {
  const [magic, what] = MAGIC[path.extname(file)] || [];
  if (!magic) throw new Error(`${path.basename(file)} is not a known installer type`);
  const head = Buffer.alloc(magic.length);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, head, 0, magic.length, 0); } finally { fs.closeSync(fd); }
  if (head.toString('latin1') !== magic) throw new Error(`${path.basename(file)} is not ${what}`);
}

/** The staged hosted apps recorded in the packaged app must be the pinned checkouts (and a release's). */
function checkManifest(manifest, platform, { scratch }) {
  if (manifest.source !== 'git' || manifest.platform !== platform) throw new Error(`the hosted apps were not staged from the pinned checkouts for ${platform}`);
  if (!scratch && manifest.release !== true) throw new Error('the hosted apps were staged without --release');
  for (const name of ['calmind']) {
    if (manifest[name]?.commit !== pins[name].commit || manifest[name]?.version !== pins[name].version) throw new Error(`the hosted ${name} is not the pinned ${pins[name].tag}`);
  }
}

function assemble({ platform, dist, out, version, repo, scratch = false, commit = null, gate = null }) {
  const spec = lib.ciPlatform(platform);
  const unpacked = path.join(dist, platform === 'win32' ? 'win-unpacked' : 'linux-unpacked', 'resources');
  require('./installer-license.cjs').checkPackagedLicense(unpacked);
  lib.checkAppFeedFile(fs.readFileSync(path.join(unpacked, 'app-update.yml'), 'utf8'), repo);
  const manifest = JSON.parse(fs.readFileSync(path.join(unpacked, 'mindsuite-local', 'MANIFEST.json'), 'utf8'));
  checkManifest(manifest, platform, { scratch });
  checkGate(gate, { calmind: manifest.calmind }, { scope: 'core' });
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const files = spec.files(version).map(name => {
    const source = path.join(dist, name);
    if (!fs.existsSync(source)) throw new Error(`electron-builder did not write ${name}`);
    checkMagic(source);
    fs.copyFileSync(source, path.join(out, name));
    const data = fs.readFileSync(source);
    return { file: name, sha512: lib.sha512Base64(data), size: data.length };
  });
  fs.writeFileSync(path.join(out, spec.feed), lib.feedYamlFiles({ version, files, releaseDate: new Date().toISOString() }));
  const listed = [...files.map(entry => entry.file), spec.feed];
  fs.writeFileSync(path.join(out, spec.sums), listed.map(name => lib.sha256Line(lib.sha256Hex(fs.readFileSync(path.join(out, name))), name)).join(''));
  const record = {
    app: 'MindSuite', version, platform, repo, tag: lib.releaseTag(version), feedTag: lib.FEED_TAG, commit, release: !scratch,
    files: [...listed, spec.sums], hosted: { calmind: manifest.calmind }, gates: gate,
  };
  fs.writeFileSync(path.join(out, spec.record), `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

/**
 * deps: { gh(args) -> {status, stdout, stderr}, fetchText(url) -> string|null (null when 404), hasTag(tag) -> boolean, log(text) }
 */
async function publish({ platform, dir, repo, keep = 2, dryRun = false, version, notesFile }, deps) {
  const { gh, fetchText, hasTag, log } = deps;
  const fail = message => { throw new Error(message); };
  const spec = lib.ciPlatform(platform);
  const installers = spec.files(version);
  const record = JSON.parse(fs.readFileSync(path.join(dir, spec.record), 'utf8'));
  if (record.release !== true) fail(`this is a scratch build (${spec.record} says release: false)`);
  if (record.platform !== platform || record.version !== version) fail(`the build is ${record.platform} ${record.version}, not ${platform} ${version}`);
  if (record.tag !== lib.releaseTag(version) || record.feedTag !== lib.FEED_TAG || record.repo !== repo) fail(`${spec.record} names another tag, feed or repository`);
  checkGate(record.gates, record.hosted, { scope: 'core' });
  const expected = [...installers, spec.feed, spec.sums];
  if (JSON.stringify([...record.files].sort()) !== JSON.stringify([...expected].sort())) fail(`${spec.record} lists other files than the release`);
  for (const name of expected) if (!fs.existsSync(path.join(dir, name))) fail(`${name} is missing from ${dir}`);
  const sums = new Map(fs.readFileSync(path.join(dir, spec.sums), 'utf8').trim().split('\n').map(line => { const [hex, name] = line.split(/ {2}/); return [name, hex]; }));
  for (const name of [...installers, spec.feed]) {
    if (sums.get(name) !== lib.sha256Hex(fs.readFileSync(path.join(dir, name)))) fail(`${name} does not match ${spec.sums}`);
  }
  const feedText = fs.readFileSync(path.join(dir, spec.feed), 'utf8');
  const feed = lib.parseFeedFiles(feedText);
  if (feed.version !== version || JSON.stringify(feed.files.map(entry => entry.file)) !== JSON.stringify(installers)) fail(`${spec.feed} does not name this release's installers`);
  for (const entry of feed.files) {
    const data = fs.readFileSync(path.join(dir, entry.file));
    if (entry.size !== data.length || entry.sha512 !== lib.sha512Base64(data)) fail(`${spec.feed} does not match ${entry.file}'s size and SHA-512`);
  }
  if (!notesFile || !fs.existsSync(notesFile)) fail(`no release notes at ${notesFile || 'Desktop/docs/releases/<version>.md'}`);

  const live = await fetchText(`${lib.feedUrl(repo)}/${spec.feed}`);
  if (live) {
    const liveVersion = lib.parseFeedFiles(live).version;
    if (compare(version, liveVersion) <= 0) fail(`${version} is not newer than the live ${spec.feed}'s ${liveVersion}`);
  }
  if (!hasTag(record.tag)) fail(`${record.tag} is not on origin; the release lane pushes the tag first`);

  const steps = [];
  const doGh = (args, why) => {
    steps.push(`gh ${args.join(' ')}`);
    if (dryRun) return { status: 0, stdout: '', stderr: '' };
    const result = gh(args);
    if (result.status !== 0) fail(`${why} failed: ${(result.stderr || result.stdout).trim().split('\n')[0]}`);
    return result;
  };
  const file = name => path.join(dir, name);
  const pageFiles = [...installers, spec.sums];
  const viewPage = () => gh(['release', 'view', record.tag, '--repo', repo, '--json', 'tagName,assets,isDraft']);
  let page = viewPage();
  if (page.status !== 0) {
    // The Mac half may create the page at the same moment; a failed create is resolved by looking again.
    steps.push(`gh release create ${record.tag}`);
    const created = dryRun ? { status: 0 } : gh(['release', 'create', record.tag, ...pageFiles.map(file), '--repo', repo, '--verify-tag', '--title', `MindSuite ${version}`, '--notes-file', notesFile, '--latest=false']);
    if (created.status !== 0) {
      page = viewPage();
      if (page.status !== 0) fail(`the release page failed: ${(created.stderr || created.stdout || '').trim().split('\n')[0]}`);
    } else page = null;
  }
  if (page) {
    let listed, draft;
    try { ({ assets: listed = [], isDraft: draft = false } = JSON.parse(page.stdout)); } catch { fail(`${record.tag} has a release page that could not be read; check it with gh release view`); }
    // The live feed is older than this version (checked above), so nothing announces this platform's page files yet: an
    // earlier attempt that died before its feed upload left them, and this build's (rebuilt, never byte-identical) replace them.
    for (const name of pageFiles) {
      const there = listed.find(asset => asset.name === name);
      const bytes = fs.readFileSync(file(name));
      if (!there) { doGh(['release', 'upload', record.tag, file(name), '--repo', repo], `adding ${name} to the release page`); continue; }
      const same = there.size === bytes.length && (!there.digest || there.digest === `sha256:${lib.sha256Hex(bytes)}`);
      if (!same) doGh(['release', 'upload', record.tag, file(name), '--repo', repo, '--clobber'], `replacing the unannounced ${name}`);
    }
    // gh release create makes a draft, uploads, then publishes; a create that died partway leaves the draft behind.
    if (draft) doGh(['release', 'edit', record.tag, '--repo', repo, '--draft=false', '--latest=false'], `publishing the draft ${record.tag}`);
    log(`${record.tag} exists; its ${platform} files are in place`);
  }
  const viewFeed = () => gh(['release', 'view', lib.FEED_TAG, '--repo', repo, '--json', 'tagName']);
  if (viewFeed().status !== 0) {
    steps.push(`gh release create ${lib.FEED_TAG}`);
    const created = dryRun ? { status: 0 } : gh(['release', 'create', lib.FEED_TAG, '--repo', repo, '--prerelease', '--latest=false', '--target', 'main', '--title', 'MindSuite Desktop updates', '--notes', 'The fixed update feed of MindSuite Desktop. Not a release: install from a MindSuite Desktop release page.']);
    if (created.status !== 0 && viewFeed().status !== 0) fail(`the feed release failed: ${(created.stderr || created.stdout || '').trim().split('\n')[0]}`);
  }
  for (const name of installers) doGh(['release', 'upload', lib.FEED_TAG, file(name), '--repo', repo, '--clobber'], `the feed upload of ${name}`);
  doGh(['release', 'upload', lib.FEED_TAG, file(spec.feed), '--repo', repo, '--clobber'], 'the feed document upload');
  if (!dryRun) {
    if (!(await lib.readsBack(fetchText, `${lib.feedUrl(repo)}/${spec.feed}`, feedText, { wait: deps.wait, warn: log, uploaded: () => lib.assetMatches(gh, repo, lib.FEED_TAG, spec.feed, fs.readFileSync(file(spec.feed))) }))) fail('the live feed does not read back as what was uploaded; dispatch the release again');
    const patterns = spec.files('VERSION').map(name => new RegExp(`^${escape(name).replace('VERSION', '(\\d+\\.\\d+\\.\\d+)')}$`));
    const assets = JSON.parse(doGh(['release', 'view', lib.FEED_TAG, '--repo', repo, '--json', 'assets'], 'listing the feed').stdout || '{"assets":[]}').assets;
    for (const pattern of patterns) {
      const old = assets.map(asset => ({ name: asset.name, version: pattern.exec(asset.name)?.[1] })).filter(asset => asset.version)
        .sort((a, b) => compare(b.version, a.version)).slice(Math.max(1, keep));
      for (const asset of old) doGh(['release', 'delete-asset', lib.FEED_TAG, asset.name, '--repo', repo, '--yes'], 'pruning');
    }
  }
  log(`${dryRun ? 'would publish' : 'published'} MindSuite ${version} for ${platform}`);
  return steps;
}

module.exports = { assemble, publish, checkManifest, checkMagic };

if (require.main === module) {
  const args = process.argv.slice(2);
  const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const repo = option('--repo', process.env.GITHUB_REPOSITORY || 'chere005/MindSuite');
  const platform = option('--platform', process.platform);
  const run = (file, list) => { const result = spawnSync(file, list, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '' }; };
  const main = async () => {
    if (args[0] === 'assemble') {
      const commit = run('git', ['rev-parse', 'HEAD']).stdout.trim() || null;
      const gateFile = option('--gate');
      if (!gateFile || !fs.existsSync(gateFile)) throw new Error('no carry-over gate result (--gate FILE, written by tools/calmind-carryover-gate.cjs --core-only); CalMind\'s gate runs before every release');
      const record = assemble({ platform, repo, version: pkg.version, commit, scratch: args.includes('--scratch'), gate: JSON.parse(fs.readFileSync(gateFile, 'utf8')),
        dist: path.resolve(option('--dist', path.join(root, 'dist'))), out: path.resolve(option('--out', path.join(root, 'dist/ci-release'))) });
      console.log(`release-ci: ${record.files.join(', ')}`);
    } else if (args[0] === 'publish') {
      await publish({
        platform, repo, version: pkg.version, keep: Number(option('--keep', 2)), dryRun: args.includes('--dry-run'),
        dir: path.resolve(option('--dir', path.join(root, 'dist/ci-release'))), notesFile: path.join(root, 'docs/releases', `${pkg.version}.md`),
      }, {
        gh: list => run(process.env.MIND_GH || 'gh', list),
        fetchText: async url => { const response = await fetch(url, { redirect: 'follow' }); return response.status === 404 ? null : response.ok ? response.text() : (() => { throw new Error(`${url}: HTTP ${response.status}`); })(); },
        hasTag: tag => run(process.env.MIND_GH || 'gh', ['api', `repos/${repo}/git/ref/tags/${tag}`, '--silent']).status === 0,
        log: console.log,
      });
    } else throw new Error('usage: release-ci.cjs assemble|publish --platform win32|linux');
  };
  main().catch(error => { console.error(`release-ci: ${error.message}`); process.exit(1); });
}
