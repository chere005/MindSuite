'use strict';

// Stage the hosted apps into Desktop/runtime, which electron-builder packs as resources/mindsuite-local.
//
// Two sources, one result:
//   macOS (default there): the INSTALLED NoteMind.app and ScrollMind.app, which must be intact, pinned and signed by a
//     Developer ID (with --release: notarized and hardened too).
//   Windows and Linux: Git checkouts of NoteMind and ScrollMind at
//     the commit runtime-pins.json pins, with no tracked file changed. MINDSUITE_NOTEMIND_SOURCE is a NoteMind checkout
//     after `npm run build` (its dist/NoteMind/resources/app is what a NoteMind install runs); MINDSUITE_SCROLLMIND_SOURCE
//     is a ScrollMind checkout (its runtime files are plain source, nothing is built).
// CalMind, MealMind and AcctMind are their web exports in both cases (CalMind/apps/app/dist, MealMind/app/dist and
// AcctMind/apps/app/dist, or MINDSUITE_<APP>_DIST), each built for the path the site serves it from (local-apps.cjs).
// The stage is for the platform it runs on: the hosted apps carry native parts (scroll-pen, NoteMind's koffi build) of the
// host, so `--for <platform>` (the build:* scripts pass it) refuses any other, and the Mac never stages from checkouts.

const { access, chmod, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { dirname, join, relative, resolve, sep } = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const exec = promisify(execFile);
const pins = require('./runtime-pins.json');
const { parseSignature } = require('./update-guard.cjs');
const { localApps } = require('./local-apps.cjs');

const WEB_EXPORTS = {
  calmind: { name: 'CalMind', dist: 'CalMind/apps/app/dist', variable: 'MINDSUITE_CALMIND_DIST' },
  mealmind: { name: 'MealMind', dist: 'MealMind/app/dist', variable: 'MINDSUITE_MEALMIND_DIST' },
  acctmind: { name: 'AcctMind', dist: 'AcctMind/apps/app/dist', variable: 'MINDSUITE_ACCTMIND_DIST' },
};

/** An export built for `prefix`: its index.html loads its bundle from there and every script it names is in the folder. */
async function checkExport(dir, name, prefix) {
  let html;
  try { html = await readFile(join(dir, 'index.html'), 'utf8'); } catch { throw new Error(`Export ${name} for web first (no ${join(dir, 'index.html')}).`); }
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const scripts = [...html.matchAll(new RegExp(`src="${escaped}([^"]+\\.js)"`, 'g'))].map(match => match[1]);
  if (!scripts.length) throw new Error(`Export ${name} for web with its ${prefix} base path first.`);
  await Promise.all(scripts.map(file => access(join(dir, file)).catch(() => { throw new Error(`${name}'s export lacks ${file}.`); })));
}

async function digestFile(file) { return createHash('sha256').update(await readFile(file)).digest('hex'); }

/** One digest for a folder: every file's relative path (always with /) and content hash, in name order. */
async function digestTree(root) {
  const lines = [];
  async function walk(folder) {
    for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = join(folder, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile()) lines.push(`${relative(root, file).split(sep).join('/')}\0${await digestFile(file)}\n`);
    }
  }
  await walk(root);
  return createHash('sha256').update(lines.join('')).digest('hex');
}

const SCROLL_BACKEND = new Set(['documents.cjs', 'workspace.cjs', 'storage.cjs', 'document-io.cjs',
  'preload.cjs', 'native-pen.cjs', 'pen-access.cjs', 'icloud-copy.cjs']);
/** The ScrollMind files MindSuite runs: the renderer and core, and the backend modules scrollmind.cjs loads. */
function isScrollMindRuntimeFile(file) {
  if (file.split('/').some(part => part.startsWith('.'))) return false;
  if (/^src\/(core|renderer)\/.+\.(mjs|css|html)$/.test(file)) return true;
  return file.startsWith('src/main/') && SCROLL_BACKEND.has(file.slice('src/main/'.length));
}
const NOTEMIND_FILES = ['src', 'node_modules', 'package.json', 'LICENSE', 'THIRD-PARTY-NOTICES.txt'];

function checkNoteMindPackage(pkg) {
  if (pkg.name !== 'notemind' || pkg.version !== pins.notemind.version || pkg.main !== 'src/main.cjs') {
    throw new Error('The hosted NoteMind runtime requires the pinned NoteMind app.');
  }
}

function checkScrollMindPackage(pkg) {
  if (pkg.name !== 'scrollmind') throw new Error('The selected ScrollMind source is not ScrollMind.');
  if (pkg.version !== pins.scrollmind.version) {
    throw new Error(`The hosted ScrollMind runtime requires ${pins.scrollmind.version} (runtime-pins.json); found ${pkg.version}.`);
  }
}

/** Facts about a hosted app bundle; throws unless it is intact, pinned and signed by a Developer ID. */
async function inspectInstalled(app, name, release) {
  const pin = pins[name];
  await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  const { stdout: bundleId } = await exec('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleIdentifier', join(app, 'Contents/Info.plist')]);
  const { stdout: version } = await exec('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', join(app, 'Contents/Info.plist')]);
  if (bundleId.trim() !== pin.bundleId || version.trim() !== pin.version) {
    throw new Error(`The hosted ${name} runtime requires ${pin.bundleId} ${pin.version} (runtime-pins.json); found ${bundleId.trim()} ${version.trim()}.`);
  }
  const shown = await exec('/usr/bin/codesign', ['-dvv', app]).catch(error => error);
  const signature = parseSignature(`${shown.stderr ?? ''}${shown.stdout ?? ''}`);
  if (signature.adhoc || !signature.developerId || !signature.team) throw new Error(`The hosted ${name} app is not signed by a Developer ID.`);
  const assessed = await exec('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=4', app]).catch(error => error);
  const notarized = /Notarized Developer ID/.test(`${assessed.stderr ?? ''}${assessed.stdout ?? ''}`);
  if (release && (!notarized || !signature.hardened)) {
    throw new Error(`A release hosts only the notarized, hardened ${name} build; this one is ${notarized ? 'notarized' : 'not notarized'} and ${signature.hardened ? 'hardened' : 'not hardened'}. Release ${name} first.`);
  }
  return { version: version.trim(), team: signature.team, notarized, hardened: signature.hardened };
}

const git = async (dir, args) => (await exec('git', ['-C', dir, ...args], { maxBuffer: 64 * 1024 * 1024 })).stdout;

/**
 * A checkout of a hosted app: exactly the pinned commit, and (unless `built`) no tracked file changed. Returns { commit, tag }.
 * NoteMind's own `npm run build` regenerates tracked files (its icons, worker bundles), so its checkout is `built`: the
 * release workflow checks it is clean right after the clone, before that build, and stages only the build's output.
 */
async function inspectCheckout(dir, name, { run = git, built = false } = {}) {
  const pin = pins[name];
  const commit = (await run(dir, ['rev-parse', 'HEAD'])).trim();
  if (commit !== pin.commit) throw new Error(`The ${name} checkout is at ${commit.slice(0, 12)}, not the pinned ${pin.tag} (${pin.commit.slice(0, 12)}; runtime-pins.json).`);
  if (built) return { commit, tag: pin.tag };
  const changed = (await run(dir, ['status', '--porcelain', '--untracked-files=no'])).split('\n').filter(Boolean).map(line => line.slice(3));
  if (changed.length) throw new Error(`The ${name} checkout has changed tracked files (${changed.join(', ')}); stage only the pinned ${pin.tag} as it is.`);
  return { commit, tag: pin.tag };
}

/** Copy the NoteMind app folder (an installed app's Resources/app, or a build's resources/app) into build/notemind. */
async function copyNoteMind(source, build) {
  checkNoteMindPackage(JSON.parse(await readFile(join(source, 'package.json'), 'utf8')));
  const target = join(build, 'notemind');
  await mkdir(target);
  for (const file of NOTEMIND_FILES) await cp(join(source, file), join(target, file), { recursive: true });
  return target;
}

/** Write the ScrollMind runtime files named by `files` (paths with /) into build/scrollmind; read(file) gives the bytes. */
async function copyScrollMind(files, read, build, version) {
  const scrollDir = join(build, 'scrollmind');
  for (const file of files) {
    if (!isScrollMindRuntimeFile(file)) continue;
    const dest = join(scrollDir, ...file.split('/'));
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, await read(file));
  }
  await access(join(scrollDir, 'src/renderer/index.html'));
  await access(join(scrollDir, 'src/main/preload.cjs'));
  await writeFile(join(scrollDir, 'version.json'), JSON.stringify({ version }));
  return scrollDir;
}

/** macOS: the installed apps. */
async function stageInstalled(build, { env, release }) {
  const asar = await import('@electron/asar');
  const scrollmind = resolve(env.MINDSUITE_SCROLLMIND_APP || '/Applications/ScrollMind.app');
  const resources = join(scrollmind, 'Contents/Resources');
  const archive = join(resources, 'app.asar');
  const scrollFacts = await inspectInstalled(scrollmind, 'scrollmind', release);
  const pkg = JSON.parse(asar.extractFile(archive, 'package.json'));
  checkScrollMindPackage(pkg);
  const scrollDir = await copyScrollMind(asar.listPackage(archive).map(item => item.slice(1).split(sep).join('/')),
    async file => asar.extractFile(archive, file), build, pkg.version);
  const helper = join(scrollDir, 'scroll-pen');
  await cp(join(resources, 'scroll-pen'), helper);
  await chmod(helper, 0o755);

  const noteApp = resolve(env.MINDSUITE_NOTEMIND_APP || '/Applications/NoteMind.app');
  const noteFacts = await inspectInstalled(noteApp, 'notemind', release);
  const noteDir = await copyNoteMind(join(noteApp, 'Contents/Resources/app'), build);
  if (noteFacts.team !== scrollFacts.team) throw new Error('The hosted NoteMind and ScrollMind apps are signed by different teams.');
  return {
    source: 'installed', team: noteFacts.team,
    notemind: { ...noteFacts, sha256: await digestTree(noteDir) },
    scrollmind: { ...scrollFacts, sha256: { 'app.asar': await digestFile(archive), 'scroll-pen': await digestFile(helper) } },
  };
}

/** Windows and Linux: the pinned checkouts. */
async function stageCheckouts(build, { env, run = git }) {
  if (!env.MINDSUITE_NOTEMIND_SOURCE || !env.MINDSUITE_SCROLLMIND_SOURCE) {
    throw new Error('Set MINDSUITE_NOTEMIND_SOURCE and MINDSUITE_SCROLLMIND_SOURCE to checkouts of the pinned NoteMind and ScrollMind (runtime-pins.json).');
  }
  const scrollRoot = resolve(env.MINDSUITE_SCROLLMIND_SOURCE);
  const scrollFacts = await inspectCheckout(scrollRoot, 'scrollmind', { run });
  const pkg = JSON.parse(await readFile(join(scrollRoot, 'package.json'), 'utf8'));
  checkScrollMindPackage(pkg);
  const tracked = (await run(scrollRoot, ['ls-files', '-z', '--', 'src'])).split('\0').filter(Boolean);
  const scrollDir = await copyScrollMind(tracked, file => readFile(join(scrollRoot, ...file.split('/'))), build, pkg.version);

  const noteRoot = resolve(env.MINDSUITE_NOTEMIND_SOURCE);
  const noteFacts = await inspectCheckout(noteRoot, 'notemind', { run, built: true });
  const noteBuilt = join(noteRoot, 'dist/NoteMind/resources/app');
  try { await access(join(noteBuilt, 'package.json')); } catch {
    throw new Error(`${noteBuilt} is missing: run npm ci, node node_modules/electron/install.js and npm run build in the NoteMind checkout first.`);
  }
  const noteDir = await copyNoteMind(noteBuilt, build);
  return {
    source: 'git',
    notemind: { version: pins.notemind.version, ...noteFacts, sha256: await digestTree(noteDir) },
    scrollmind: { version: pkg.version, ...scrollFacts, sha256: await digestTree(scrollDir) },
  };
}

async function stage({ platform = process.platform, env = process.env, argv = process.argv, run = git, target = join(__dirname, 'runtime') } = {}) {
  const release = argv.includes('--release') || env.MINDSUITE_STAGE_RELEASE === '1';
  const forIndex = argv.indexOf('--for');
  const wanted = forIndex >= 0 ? argv[forIndex + 1] : platform;
  if (wanted !== platform) throw new Error(`a ${wanted} build is staged on ${wanted}, not on ${platform}: the hosted apps' native parts are the host's (the release workflow builds it)`);
  const fromSource = platform !== 'darwin';
  const exports = {};
  for (const [key, { name, dist, variable }] of Object.entries(WEB_EXPORTS)) {
    exports[key] = resolve(env[variable] || join(__dirname, '..', dist));
    await checkExport(exports[key], name, localApps[key].prefix);
  }

  const build = await mkdtemp(join(dirname(target), 'runtime-'));
  try {
    const web = {};
    for (const [key, source] of Object.entries(exports)) {
      await cp(source, join(build, key), { recursive: true, filter: file => !['.sources.json', 'sw.js'].includes(relative(source, file)) });
      web[key] = { sha256: await digestFile(join(source, 'index.html')), files: await digestTree(join(build, key)) };
    }
    const hosted = fromSource ? await stageCheckouts(build, { env, run }) : await stageInstalled(build, { env, release });
    // What went into this build, kept inside the app (resources/mindsuite-local/MANIFEST.json) and read by the release tools.
    const manifest = { release, platform, ...hosted, ...web };
    await writeFile(join(build, 'MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n');
    await rm(target, { recursive: true, force: true });
    await rename(build, target);
    return manifest;
  } finally {
    await rm(build, { recursive: true, force: true });
  }
}

module.exports = { stage, digestTree, isScrollMindRuntimeFile, inspectCheckout, checkExport, WEB_EXPORTS };

if (require.main === module) {
  stage().catch(error => {
    console.error(`Cannot stage the local apps: ${error.message}`);
    process.exitCode = 1;
  });
}
