'use strict';

// Pure helpers of the CalMind desktop app's release lanes (tools/release-mac.cjs and tools/publish-desktop.cjs on the Mac,
// tools/release-ci.cjs for Windows and Linux in .github/workflows/calmind-desktop-release.yml); tested in
// test/release.test.cjs. Adapted from MindSuite Desktop's own (same feed format, same rules), with CalMind's names: its
// release page is the CalMind/<version> tag the CalMind lane already pushes, and its feed is CalMindDesktop-updates (never
// the retired Tauri shell's CalMind-updates).

const { createHash } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { basename } = require('node:path');

const SAFE_NAME = /^[A-Za-z0-9._-]+$/;
const VERSION = /^\d+\.\d+\.\d+$/;

/** The fixed, per-app feed: one pre-release of the public repository holds latest-mac.yml and the zip it names. */
const FEED_TAG = 'CalMindDesktop-updates';
const feedUrl = repo => `https://github.com/${repo}/releases/download/${FEED_TAG}`;
/** The release page of one version: CalMind's own tag (never flagged Latest). */
const releaseTag = version => `CalMind/${version}`;
const zipName = version => `CalMind-${version}-universal-mac.zip`;
const dmgName = version => `CalMind-${version}-universal.dmg`;
/** The page's title and, when CalMind/apps/desktop/docs/releases/<version>.md is absent, its plain notes. */
const pageTitle = version => `CalMind ${version} (desktop)`;
const defaultNotes = version => `CalMind ${version} for macOS (Apple silicon and Intel), Windows (x64) and Linux (x64). The installed app updates itself from here; CalMind on the web, iPhone and Android is the same release.`;
/** gh's notes arguments: the notes file when there is one, else the plain notes. */
const notesArgs = (notesFile, version, exists) => (notesFile && exists(notesFile) ? ['--notes-file', notesFile] : ['--notes', defaultNotes(version)]);

/**
 * Windows and Linux (x64 only): the files of one platform on the release page and in the feed, the feed document
 * electron-updater reads there, and the checksum file. The Linux feed lists the AppImage first (AppImageUpdater) and the
 * .deb second (DebUpdater); each picks its file by extension.
 */
const CI_PLATFORMS = {
  win32: { name: 'windows', feed: 'latest.yml', files: v => [`CalMind-${v}-x64-setup.exe`] },
  linux: { name: 'linux', feed: 'latest-linux.yml', files: v => [`CalMind-${v}-x86_64.AppImage`, `CalMind-${v}-amd64.deb`] },
};
function ciPlatform(platform) {
  const entry = CI_PLATFORMS[platform];
  if (!entry) throw new Error(`No Windows or Linux release for platform '${platform}' (win32 or linux).`);
  return { ...entry, sums: `SHA256SUMS-${entry.name}.txt`, record: `release-${entry.name}.json` };
}

/** The electron-updater feed document (latest-mac.yml) for the one zip. */
function feedYaml({ version, file, sha512, size, releaseDate }) {
  if (!VERSION.test(version)) throw new Error('The update feed needs a plain x.y.z version.');
  if (!SAFE_NAME.test(file) || !file.includes(`-${version}-`)) throw new Error('The update file name must be plain and carry its version between dashes.');
  if (!/^[A-Za-z0-9+/]{86}==$/.test(sha512)) throw new Error('The update feed needs a base64 SHA-512.');
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('The update file is empty.');
  return [`version: ${version}`, 'files:', `  - url: ${file}`, `    sha512: ${sha512}`, `    size: ${size}`, `path: ${file}`, `sha512: ${sha512}`, `releaseDate: '${releaseDate}'`, ''].join('\n');
}

/** A feed document that lists several files (the first is also the top-level path); same rules per file as feedYaml. */
function feedYamlFiles({ version, files, releaseDate }) {
  if (!VERSION.test(version)) throw new Error('The update feed needs a plain x.y.z version.');
  if (!Array.isArray(files) || !files.length) throw new Error('The update feed needs at least one file.');
  const lines = [`version: ${version}`, 'files:'];
  for (const { file, sha512, size } of files) {
    if (!SAFE_NAME.test(file) || !file.includes(`-${version}-`)) throw new Error('The update file name must be plain and carry its version between dashes.');
    if (!/^[A-Za-z0-9+/]{86}==$/.test(sha512)) throw new Error('The update feed needs a base64 SHA-512.');
    if (!Number.isSafeInteger(size) || size <= 0) throw new Error('The update file is empty.');
    lines.push(`  - url: ${file}`, `    sha512: ${sha512}`, `    size: ${size}`);
  }
  lines.push(`path: ${files[0].file}`, `sha512: ${files[0].sha512}`, `releaseDate: '${releaseDate}'`, '');
  return lines.join('\n');
}

/** Read a multi-file feed back as {version, files: [{file, sha512, size}]}; throws on anything feedYamlFiles would not write. */
function parseFeedFiles(text) {
  const version = /^version:\s*(\S+)\s*$/m.exec(text)?.[1];
  const block = /^files:\n((?: {2}- url: \S+\n {4}sha512: \S+\n {4}size: \d+\n)+)/m.exec(text)?.[1];
  if (!version || !block) throw new Error('The feed lists no files.');
  const files = [...block.matchAll(/ {2}- url: (\S+)\n {4}sha512: (\S+)\n {4}size: (\d+)\n/g)].map(m => ({ file: m[1], sha512: m[2], size: Number(m[3]) }));
  if ((text.match(/^ {2}- url:/gm) || []).length !== files.length) throw new Error('The feed lists files in an unexpected form.');
  const path = /^path:\s*(\S+)\s*$/m.exec(text)?.[1], sha512 = /^sha512:\s*(\S+)\s*$/m.exec(text)?.[1];
  if (path !== files[0].file || sha512 !== files[0].sha512) throw new Error('The feed names two different files.');
  return { version, files };
}

/** Read a feed back as {version, file, sha512, size}; throws on anything the writer above would not have written. */
function parseFeed(text) {
  const field = key => new RegExp(`^${key}:\\s*'?([^'\\n]+)'?\\s*$`, 'm').exec(text)?.[1];
  const entry = /^files:\n {2}- url: (\S+)\n {4}sha512: (\S+)\n {4}size: (\d+)\n/m.exec(text);
  if (!entry || (text.match(/^ {2}- url:/gm) || []).length !== 1) throw new Error('The feed must list exactly one file.');
  const result = { version: field('version'), file: entry[1], sha512: entry[2], size: Number(entry[3]) };
  if (field('path') !== result.file || field('sha512') !== result.sha512) throw new Error('The feed names two different files.');
  return result;
}

const sha512Base64 = data => createHash('sha512').update(data).digest('base64');
const sha256Hex = data => createHash('sha256').update(data).digest('hex');

/** The feed must describe exactly these bytes. */
async function checkFeedAgainstZip(feedText, zipFile, version) {
  const feed = parseFeed(feedText);
  const data = await readFile(zipFile);
  if (feed.version !== version || feed.file !== basename(zipFile) || feed.file !== zipName(version)) throw new Error('The feed does not name this release\'s zip.');
  if (feed.size !== data.length || feed.sha512 !== sha512Base64(data)) throw new Error('The feed does not match the zip\'s size and SHA-512.');
  return feed;
}

/** sha256sum format: "<hex>  <name>\n". */
const sha256Line = (hex, name) => `${hex}  ${name}\n`;

/** The app-update.yml electron-builder put in the app must be the generic provider at the fixed https feed. */
function checkAppFeedFile(text, repo) {
  const provider = /^provider:\s*(\S+)\s*$/m.exec(text)?.[1];
  const url = /^url:\s*(\S+)\s*$/m.exec(text)?.[1]?.replace(/\/+$/, '');
  if (provider !== 'generic' || url !== feedUrl(repo)) throw new Error(`The packaged app's update feed is not ${feedUrl(repo)}.`);
}

/**
 * Read a just-uploaded feed document back until it matches what was uploaded. GitHub's download URL can serve the
 * previous copy for a few seconds after an upload, so a first mismatch is retried before it counts.
 */
/** The wait before read-back `attempt` (1-based): 5 s, a second longer each time, at most 8 s: 24 reads span about 3 minutes. */
const readBackDelay = attempt => Math.min(5000 + (attempt - 1) * 1000, 8000);

/**
 * Reads the uploaded feed document back from its public URL until it is what was uploaded. The releases/download CDN can serve
 * the previous copy for minutes after an upload, so it is asked up to `attempts` times; if it never catches up, `uploaded()`
 * (the release asset's size and SHA-256 compared with the upload, through the API) still counts as success, with a warning.
 */
async function readsBack(fetchText, url, expected, { attempts = 24, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), uploaded = null, warn = () => {} } = {}) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt) await wait(readBackDelay(attempt));
    let text = null;
    try { text = await fetchText(url); } catch { /* a failed read is read again */ }
    if (text === expected) return true;
  }
  if (uploaded && await uploaded()) {
    warn(`warning: ${url} still served an older copy after ${attempts} reads, but the release asset matches the upload (size and SHA-256); the CDN will catch up`);
    return true;
  }
  return false;
}

/** Whether release `tag` holds asset `name` with exactly these bytes, by `gh release view` (its size and sha256 digest). */
function assetMatches(gh, repo, tag, name, bytes) {
  const view = gh(['release', 'view', tag, '--repo', repo, '--json', 'assets']);
  if (view.status !== 0) return false;
  let assets;
  try { ({ assets = [] } = JSON.parse(view.stdout)); } catch { return false; }
  const there = assets.find(asset => asset.name === name);
  return Boolean(there && there.size === bytes.length && there.digest === `sha256:${sha256Hex(bytes)}`);
}

module.exports = { readsBack, readBackDelay, assetMatches,
  CI_PLATFORMS, ciPlatform, feedYamlFiles, parseFeedFiles,
  FEED_TAG, feedUrl, releaseTag, zipName, dmgName, pageTitle, defaultNotes, notesArgs, feedYaml, parseFeed, sha512Base64, sha256Hex, checkFeedAgainstZip, sha256Line, checkAppFeedFile,
};
