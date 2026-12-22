import { cp, mkdir, rm, writeFile, readFile, readdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
// The public side is the Expo web export (apps/app/dist, from `npm run export:web`) behind TaskMind's own PHP entrypoints: index.php
// renders the page (the shared sign-in gate, the CSP) and loads the export's bundle as assets/app.js; its other files (_expo/, assets/)
// ride beside it. Expo's own index.html is not shipped: the PHP page is the page.
// A removed or renamed server/lib file must never linger in dist: both sides start empty every time.
await rm('dist', { recursive: true, force: true });
await cp('server/public', 'dist/public', { recursive: true, filter: (src) => !/(^|\/)\.DS_Store$/.test(src) });
const pub = 'dist/public/TaskMind', exp = 'apps/app/dist';
const html = await readFile(path.join(exp, 'index.html'), 'utf8');
const entries = [...html.matchAll(/<script[^>]+src="([^"]+\.js)"/g)].map(m => m[1]);
if (entries.length !== 1) throw new Error(`the export's index.html names ${entries.length} scripts; expected one entry bundle`);
const entry = entries[0].replace(/^\/TaskMind\//, '');
await cp(path.join(exp, '_expo'), path.join(pub, '_expo'), { recursive: true });
try { await cp(path.join(exp, 'assets'), path.join(pub, 'assets'), { recursive: true }); } catch { /* an export with no static assets */ }
await mkdir(path.join(pub, 'assets'), { recursive: true });
await cp(path.join(exp, entry), path.join(pub, 'assets/app.js'));
await cp('../packages/typography/web', path.join(pub, 'assets/fonts'), { recursive: true });
await cp('apps/app/web/app.css', path.join(pub, 'assets/app.css'));
await mkdir('dist/protected', { recursive: true });
await cp('server/lib', 'dist/protected/lib', { recursive: true, filter: (src) => !/(^|\/)\.DS_Store$/.test(src) });
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
await writeFile(path.join(pub, 'build.txt'), version + '\n');
// The backup job names the release that made a backup (MANIFEST.json app_version); the lib has no other way to know it.
await writeFile('dist/protected/lib/version.txt', version + '\n');
const { STORE_VERSION } = await import(pathToFileURL(path.resolve('packages/core/src/model.ts')).href);
if (!Number.isSafeInteger(STORE_VERSION) || STORE_VERSION < 1) throw new Error(`STORE_VERSION must be a positive integer, got ${STORE_VERSION}`);
await writeFile('dist/protected/lib/store-version.txt', STORE_VERSION + '\n');
// No source maps ride a release.
for (const f of await readdir(pub, { recursive: true })) { if (String(f).endsWith('.map')) throw new Error(`a source map in the release: ${f}`); }
console.log(`Packaged TaskMind ${version} (store version ${STORE_VERSION}); the Expo web export and protected code only.`);
