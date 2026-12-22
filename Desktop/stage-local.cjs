'use strict';

// Stage what MindSuite carries into Desktop/runtime, which electron-builder packs as resources/mindsuite-local: AcctMind's web
// export (AcctMind/apps/app/dist, or MINDSUITE_ACCTMIND_DIST), built for the path the site serves it from, and nothing else.
// CalMind is the installed app (calmind-host.cjs); MealMind, PlanMind and TaskMind are the live site.
//
//   node stage-local.cjs [--release] [--for <platform>]
//
// --release: the export must come from this checkout's AcctMind, which must be the released one (tools/check-hosted.mjs).

const { access, cp, mkdtemp, readFile, readdir, rename, rm, writeFile } = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { dirname, join, relative, resolve, sep } = require('node:path');
const { localApps } = require('./local-apps.cjs');
const { checkNoCopies, listFolder } = require('./tools/check-no-copies.cjs');

const WEB_EXPORTS = { acctmind: { name: 'AcctMind', dist: 'AcctMind/apps/app/dist', variable: 'MINDSUITE_ACCTMIND_DIST' } };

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

async function stage({ platform = process.platform, env = process.env, argv = process.argv, target = join(__dirname, 'runtime'), suite = join(__dirname, '..') } = {}) {
  const release = argv.includes('--release');
  const forIndex = argv.indexOf('--for');
  const wanted = forIndex >= 0 ? argv[forIndex + 1] : platform;
  if (wanted !== platform) throw new Error(`a ${wanted} build is staged on ${wanted}, not on ${platform}`);
  const build = await mkdtemp(join(dirname(target), 'runtime-'));
  try {
    const manifest = { release, platform };
    for (const [key, { name, dist, variable }] of Object.entries(WEB_EXPORTS)) {
      if (release && env[variable]) throw new Error(`A release carries this checkout's ${name}; ${variable} is for development.`);
      const source = resolve(env[variable] || join(suite, dist));
      await checkExport(source, name, localApps[key].prefix);
      await cp(source, join(build, key), { recursive: true, filter: file => !['.sources.json', 'sw.js'].includes(relative(source, file)) });
      const { version } = JSON.parse(await readFile(join(suite, name, 'package.json'), 'utf8'));
      manifest[key] = { version, sha256: await digestFile(join(source, 'index.html')), files: await digestTree(join(build, key)) };
    }
    // What went into this build, kept inside the app (resources/mindsuite-local/MANIFEST.json) and read by the release tools.
    await writeFile(join(build, 'MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n');
    checkNoCopies(listFolder(build));
    await rm(target, { recursive: true, force: true });
    await rename(build, target);
    return manifest;
  } finally {
    await rm(build, { recursive: true, force: true });
  }
}

module.exports = { stage, digestTree, checkExport, WEB_EXPORTS };

if (require.main === module) {
  stage().catch(error => {
    console.error(`Cannot stage the local apps: ${error.message}`);
    process.exitCode = 1;
  });
}
