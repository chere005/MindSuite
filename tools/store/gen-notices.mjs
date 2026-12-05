#!/usr/bin/env node
// Build and verify the offline notices bundled with MindSuite applications.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('../../', import.meta.url));
const catalogPath = 'packages/mind-core/src/licenses.json';
const sourcePath = 'tools/store/license-sources.json';
const projectDirectories = {
  AcctMind: 'AcctMind',
  CalMind: 'CalMind',
  MealMind: 'MealMind',
  PlanMind: 'PlanMind',
  TaskMind: 'TaskMind',
  'CalMind Desktop': 'CalMind/apps/desktop',
  'MindSuite Desktop': 'Desktop',
  ReadMind: null,
};
const desktopOutputs = {
  'CalMind Desktop': 'CalMind/apps/desktop/THIRD-PARTY-NOTICES.txt',
  'MindSuite Desktop': 'Desktop/THIRD-PARTY-NOTICES.txt',
};
const licenseFile = /^(licen[cs]e|copying|notice|third[-_ ]?party[-_ ]?(notice|licen[cs]e)s?|copyright)([-_.].*)?$/i;

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

export function lockedPackages(base = root) {
  const apps = {};
  for (const [app, dir] of Object.entries(projectDirectories)) {
    const packages = new Map();
    if (dir) {
      const lock = readJson(path.join(base, dir, 'package-lock.json'));
      for (const [key, item] of Object.entries(lock.packages)) {
        const name = item.name ?? key.split('node_modules/').at(-1);
        if (!key.includes('node_modules/') || item.dev || item.link) continue;
        const id = `${name}@${item.version}`;
        if (!item.license || !item.integrity) throw new Error(`${app}: ${id} has no license or integrity in its lockfile`);
        const integrity = digest(item.integrity);
        const previous = packages.get(id);
        if (previous && previous.integrity !== integrity) throw new Error(`${app}: conflicting locked archives for ${id}`);
        const locations = [...(previous?.locations ?? []), path.join(dir, key)];
        packages.set(id, { name: id, version: item.version, license: item.license, integrity, locations });
      }
    }
    apps[app] = [...packages.values()].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  }
  return apps;
}

function digest(text) { return createHash('sha256').update(text).digest('hex'); }
function normalize(text) {
  // Keep the copyright holders and terms. Omit direct email addresses from the public app catalog.
  return text.replace(/\r\n?/g, '\n')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, '[email omitted]')
    .replace(/[ \t]+(?=\n)/g, '').trim();
}

function installedNotice(dir, version) {
  try {
    if (readJson(path.join(dir, 'package.json')).version !== version) return null;
    const files = fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && licenseFile.test(entry.name))
      .map((entry) => entry.name).sort();
    if (!files.length) return null;
    return files.map((file) => normalize(fs.readFileSync(path.join(dir, file), 'utf8'))).join('\n\n---\n\n');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function readExtras(base) {
  const extras = readJson(path.join(base, sourcePath)).extras;
  return Object.fromEntries(Object.keys(projectDirectories).map((app) => [
    app,
    [{ name: app, license: 'BSD-3-Clause', file: 'LICENSE', source: 'MindSuite source repository' },
      ...extras.filter((entry) => entry.apps.includes(app))],
  ]));
}

function makeCatalog(locks, extras, getText) {
  const texts = {};
  const apps = {};
  function record(item, result) {
    const text = normalize(result.text ?? '');
    if (!text) throw new Error(`No complete license text for ${item.name}`);
    const hash = digest(text);
    texts[hash] = text;
    return { name: item.name, license: item.license, ...(item.integrity && { integrity: item.integrity }), source: result.source, text: hash };
  }
  for (const [app, packages] of Object.entries(locks)) {
    apps[app] = [
      ...extras[app].map((item) => record(item, getText.extra(item))),
      ...packages.map((item) => record(item, getText.package(item))),
    ];
  }
  return { apps, texts };
}

function sourceExtras(base) {
  return (item) => ({
    source: item.source,
    text: item.file ? [item.credit, fs.readFileSync(path.join(base, item.file), 'utf8')].filter(Boolean).join('\n\n') : item.text,
  });
}

function catalogEntry(catalog, item, app) {
  const entry = catalog.apps[app]?.find((row) => row.name === item.name);
  const text = catalog.texts[entry?.text];
  if (entry?.license !== item.license || entry.integrity !== item.integrity || !entry.source || !text || digest(text) !== entry.text) {
    throw new Error(`${app}: missing or stale license text for ${item.name}; refresh ${catalogPath}`);
  }
  return { text, source: entry.source };
}

const html = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function renderedFiles(catalog) {
  const files = {};
  for (const [app, file] of Object.entries(desktopOutputs)) {
    files[file] = `${app} software licenses\n\nElectron and Chromium ship their own notices with this app.\n\n` +
      catalog.apps[app].map((entry) => `${entry.name} (${entry.license})\nSource: ${entry.source}\n\n${catalog.texts[entry.text]}\n`).join('\n---\n\n');
  }
  const readMind = catalog.apps.ReadMind.map((entry) => `<h2>${html(entry.name)}</h2>\n<pre>${html(catalog.texts[entry.text])}</pre>`).join('\n');
  files['ReadMind/public/licenses.html'] = `<!DOCTYPE html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>ReadMind software licenses</title>
<style>
  body { margin: 2rem auto; padding: 0 1rem; max-width: 48rem; font: 1rem/1.55 system-ui; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; }
</style>
<main>
<h1>ReadMind software licenses</h1>
<p>Book metadata and cover images are provided by the Internet Archive’s <a href="https://openlibrary.org/">Open Library</a>.
See its <a href="https://openlibrary.org/help/faq/using">data information</a> and <a href="https://openlibrary.org/dev/docs/api/covers">Covers API</a>.</p>
${readMind}
</main>
</html>
`;
  return files;
}

function check(base, locks, extras) {
  const catalog = readJson(path.join(base, catalogPath));
  const apps = {};
  const texts = {};
  for (const [app, packages] of Object.entries(locks)) {
    apps[app] = makeCatalog({ [app]: packages }, extras, {
      extra: sourceExtras(base),
      package: (item) => catalogEntry(catalog, item, app),
    }).apps[app];
    for (const entry of apps[app]) texts[entry.text] = catalog.texts[entry.text];
  }
  if (JSON.stringify({ apps, texts }) !== JSON.stringify(catalog) || Object.values(texts).some((text) => !text)) {
    throw new Error(`${catalogPath} has stale attribution or unexpected entries; run with --write`);
  }
  for (const [file, text] of Object.entries(renderedFiles(catalog))) {
    if (fs.readFileSync(path.join(base, file), 'utf8') !== text) throw new Error(`${file} is stale; run with --write`);
  }
  return Object.values(locks).reduce((sum, entries) => sum + entries.length, 0);
}

function write(base, modules, overrides, locks, extras) {
  const catalogFile = path.join(base, catalogPath);
  const previous = fs.existsSync(catalogFile) ? readJson(catalogFile) : { apps: {}, texts: {} };
  const saved = new Map(Object.values(previous.apps).flat().map((entry) => [entry.integrity, entry]));
  const locations = new Map();
  for (const item of Object.values(locks).flat()) {
    locations.set(item.name, [...(locations.get(item.name) ?? []), ...item.locations]);
  }
  const catalog = makeCatalog(locks, extras, {
    extra: sourceExtras(base),
    package(item) {
      if (overrides[item.name]) return overrides[item.name];
      const entry = saved.get(item.integrity);
      if (entry?.license === item.license && entry.source && previous.texts[entry.text]) {
        return { text: previous.texts[entry.text], source: entry.source };
      }
      for (const dir of locations.get(item.name)) {
        const text = installedNotice(path.join(modules, dir), item.version);
        if (text) return { text, source: `npm package ${item.name}` };
      }
      throw new Error(`No notice for ${item.name}; install the locked package or supply a verified upstream license with --overrides`);
    },
  });
  fs.writeFileSync(catalogFile, JSON.stringify(catalog, null, 2) + '\n');
  for (const [file, text] of Object.entries(renderedFiles(catalog))) fs.writeFileSync(path.join(base, file), text);
}

export function main(args) {
  const { values } = parseArgs({ args, options: {
    check: { type: 'boolean' }, write: { type: 'boolean' },
    root: { type: 'string', default: root }, modules: { type: 'string' }, overrides: { type: 'string' },
  } });
  if (Boolean(values.check) === Boolean(values.write)) throw new Error('Choose --check or --write');
  const base = path.resolve(values.root);
  const locks = lockedPackages(base);
  const extras = readExtras(base);
  if (values.write) write(base, values.modules ?? base, values.overrides ? readJson(values.overrides) : {}, locks, extras);
  console.log(`Software notices checked: ${check(base, locks, extras)} locked package entries across ${Object.keys(locks).length} apps.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
