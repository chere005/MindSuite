#!/usr/bin/env node
'use strict';

// Stage CalMind's web export into the desktop app (apps/desktop/web, packed into the app):
//
//   node tools/stage-web.cjs [--from <export dir>]      default ../app/dist (`npm run export:web` at CalMind's root)
//
// The export must be built for the path the site serves it from (/calmind/: its base path is baked into the bundle), and
// every script its index.html names must be there. The service worker and the export's source digest are left out: the
// app's offline copy is this folder. Nothing outside CalMind/ is read.

const { access, cp, readFile, rm, writeFile } = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { join, relative, resolve } = require('node:path');

const root = resolve(__dirname, '..');
const PREFIX = '/calmind/';
const LEFT_OUT = new Set(['sw.js', '.sources.json']);

/** An export built for `prefix`: its index.html loads its bundle from there and every script it names is in the folder. */
async function checkExport(dir, prefix = PREFIX) {
  let html;
  try { html = await readFile(join(dir, 'index.html'), 'utf8'); } catch { throw new Error(`Export CalMind for the web first: no ${join(dir, 'index.html')} (npm --prefix ../.. run export:web).`); }
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const scripts = [...html.matchAll(new RegExp(`src="${escaped}([^"]+\\.js)"`, 'g'))].map(match => match[1]);
  if (!scripts.length) throw new Error(`The export is not built for ${prefix}: export CalMind for the web with its own base path.`);
  await Promise.all(scripts.map(file => access(join(dir, file)).catch(() => { throw new Error(`The export lacks ${file}.`); })));
  return html;
}

async function stageWeb({ from = join(root, '..', 'app', 'dist'), to = join(root, 'web') } = {}) {
  const source = resolve(from);
  const html = await checkExport(source);
  await rm(to, { recursive: true, force: true });
  await cp(source, to, { recursive: true, filter: file => !LEFT_OUT.has(relative(source, file)) });
  const stamp = { index: createHash('sha256').update(html).digest('hex') };
  await writeFile(join(to, '.staged.json'), JSON.stringify(stamp) + '\n');
  return stamp;
}

module.exports = { stageWeb, checkExport, PREFIX };

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--from');
  stageWeb(i >= 0 ? { from: args[i + 1] } : {}).then(
    stamp => console.log(`stage-web: CalMind's export staged in web/ (index ${stamp.index.slice(0, 12)})`),
    error => { console.error(`stage-web: ${error.message}`); process.exitCode = 1; },
  );
}
