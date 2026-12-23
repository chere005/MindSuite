#!/usr/bin/env node
// No rounded corner in ReadMind may look pixelated, at any display scale or window size.
//
//   node tools/round-check.mjs [--quick] [--out <dir for crops of what failed>] [--playwright <dir that has Playwright>]
//
// It serves the real page (public/index.php) to a fixture reader with a shelf of books, walks every screen in a dark and
// a light theme (tools/round-check.config.mjs) and measures each rounded box in screenshots taken at true device pixels,
// with AgentSuite's round-check (rounded.md there has the rule: an outline on a rounded shape is var(--ring) wide).
//
// The reader is a stand-in for the shared sign-in, made in a scratch folder and handed to the app through
// READMIND_SITE_LIB, the seam tools/test.php uses; nothing here signs anyone in, and the web server never sets it.
// Nothing reaches the network: covers are a local picture and the search answers from the config.
// AGENTSUITE_DIR names the AgentSuite checkout (default ~/GIT/AgentSuite); READMIND_ROUND_PORT the port (default 8801).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { THEMES } from './round-check.config.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.dirname(HERE);
const args = process.argv.slice(2), arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const PORT = Number(process.env.READMIND_ROUND_PORT || 8801), BASE = `http://127.0.0.1:${PORT}`;
const TOOL = path.join(process.env.AGENTSUITE_DIR || path.join(homedir(), 'GIT/AgentSuite'), 'tools/round-check/web.mjs');

/** A folder Playwright can be loaded from: the one named, else this app, the suite root or an app beside it that has it. */
export function playwrightDir() {
  const named = arg('--playwright') || process.env.ROUND_CHECK_PLAYWRIGHT;
  const tries = named ? [named] : [ROOT, path.dirname(ROOT), ...['CalMind', 'PlanMind', 'TaskMind', 'AcctMind', 'MealMind/app'].map((d) => path.join(path.dirname(ROOT), d))];
  for (const dir of tries) for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
    try { createRequire(path.join(path.resolve(dir), 'x.js')).resolve(name); return path.resolve(dir); } catch { /* the next one */ }
  }
  throw new Error(`Playwright was not found in ${tries.join(', ')}. Pass --playwright <a folder that has it installed>.`);
}

/** A book cover the size Open Library's medium one is, as a PNG: two bands of colour. */
function coverPng(w = 180, h = 270) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const at = y * (w * 3 + 1) + 1 + x * 3, band = y < h * 0.62;
    raw[at] = band ? 46 + x / 6 : 222; raw[at + 1] = band ? 92 + y / 5 : 205; raw[at + 2] = band ? 120 : 160;
  }
  const chunk = (tag, body) => { const b = Buffer.alloc(12 + body.length); b.writeUInt32BE(body.length, 0); b.write(tag, 4, 'latin1'); body.copy(b, 8); b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + body.length)), 8 + body.length); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** One reader's shelf: loose books and books in folders, rated and not, with and without a cover, and notes on the first. */
function shelf(theme, base = BASE) {
  const now = Math.floor(Date.now() / 1000), day = 86400, cover = `${base}/fixture/cover.png`;
  const book = (id, title, author, more = {}) => ({ id, title, author, rating: 0, created: now - 40 * day, updated: now - day, ...more });
  const books = [
    book('b1', 'The Left Hand of Darkness', 'Ursula K. Le Guin', { rating: 5, read_at: now - 60, cover_url: cover, want: true }),
    book('b2', 'A Psalm for the Wild-Built', 'Becky Chambers', { rating: 4, read_at: now - 60, cover_url: cover }),
    book('b3', 'The Unabridged and Annotated History of Nearly Everything That Ever Happened, Volume Two', 'An Author With a Long Name, and a Second One', { want: true }),
    book('b4', 'Piranesi', 'Susanna Clarke', { rating: 3, read_at: now - 400 * day, cover_url: cover, past: true }),
    book('b5', 'Untitled draft', '', { want: true }),
    book('b6', 'Braiding Sweetgrass', 'Robin Wall Kimmerer', { rating: 2, read_at: now - 60, cover_url: cover }),
    book('b7', 'Dune', 'Frank Herbert', { rating: 5, read_at: now - 60, cover_url: cover, folders: ['Science fiction'] }),
    book('b8', 'Neuromancer', 'William Gibson', { folders: ['Science fiction'] }),
    book('b9', 'Bird by Bird', 'Anne Lamott', { rating: 4, read_at: now - 60, cover_url: cover, folders: ['Writing, craft and the long shelf name'] }),
  ];
  const note = (id, title, more = {}) => ({ id, title, body: '<div>The first line of the note.</div><blockquote>A line the book says.</blockquote><div class="rt-meta">p. 73</div><ul><li>One point</li><li>Another</li></ul>', created: now - 9 * day, updated: now - day, ...more });
  const notes = { b1: [
    note('n1', 'First impressions'), note('n2', 'A much longer note title that runs on well past the width of a phone and has to wrap onto another line'),
    { type: 'section', name: 'Quotes' }, { type: 'section', name: 'Nothing here yet' },
    note('n3', 'On winter', { section: 'Quotes' }), note('n4', 'On the ice', { section: 'Quotes' }),
    note('c1', 'Chapter 1', { chapter: true }), note('c2', 'Chapter 2', { chapter: true }),
  ] };
  return { books, booknotes: notes, prefs: { book_theme: theme } };
}

/** The stand-in for the site's sign-in door: it names the fixture reader whose theme the address asks for (?as=) and checks nothing. */
const DOOR = `<?php
function mss_instance(array $site): string { $i = bm_instance(); return $i === '' ? 'prod' : $i; }
function mss_url_prefix(array $site, array $server): string { return ''; }
function mss_account_url(array $site, array $server, string $next): string { return '/account/?next=' . rawurlencode($next); }
function mss_app_gate_with(array $site, string $app, array $opts): ?array {
    $themes = ${JSON.stringify(THEMES)};
    $as = (string) ($_GET['as'] ?? $_COOKIE['round_as'] ?? '');
    if (!in_array($as, $themes, true)) { $as = $themes[0]; }
    if (isset($_GET['as'])) { setcookie('round_as', $as, ['path' => '/']); }
    $reader = "reader-$as";
    return ['user' => $reader, 'csrf' => str_repeat('c', 32)];
}
`;

/** The app as the host serves it, under /ReadMind/, plus the fixture cover. */
const ROUTER = `<?php
$public = getenv('READMIND_ROUND_PUBLIC');
$path = (string) parse_url((string) $_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($path === '/fixture/cover.png') { header('Content-Type: image/png'); readfile(__DIR__ . '/cover.png'); return true; }
if (strncmp($path, '/ReadMind/', 10) !== 0) { http_response_code(404); return true; }
$rel = substr($path, 10);
if ($rel === '' || $rel === 'index.php') { require $public . '/index.php'; return true; }
$file = realpath($public . '/' . $rel);
if ($file === false || !is_file($file) || strncmp($file, realpath($public) . DIRECTORY_SEPARATOR, strlen(realpath($public)) + 1) !== 0) { http_response_code(404); return true; }
$types = ['css' => 'text/css', 'js' => 'text/javascript', 'html' => 'text/html; charset=utf-8', 'png' => 'image/png', 'woff2' => 'font/woff2', 'webmanifest' => 'application/manifest+json'];
header('Content-Type: ' . ($types[pathinfo($file, PATHINFO_EXTENSION)] ?? 'application/octet-stream'));
readfile($file);
return true;
`;

/** The fixture reader's app on this machine: the real page of `root` (a ReadMind folder) on `port`, until stop(). */
export async function serveFixture(root, port) {
  const listening = () => new Promise((yes) => { const s = connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); yes(true); }); s.once('error', () => yes(false)); });
  if (await listening()) throw new Error(`Port ${port} is in use (an earlier run?). Set READMIND_ROUND_PORT to a free one.`);
  const scratch = mkdtempSync(path.join(tmpdir(), 'readmind-round-'));
  let server = null;
  // The server and the scratch folder go when this ends, however it ends.
  const stop = () => { if (server) server.kill(); server = null; rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); };
  process.once('exit', stop);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(130));
  for (const d of ['lib', 'data']) mkdirSync(path.join(scratch, d));
  writeFileSync(path.join(scratch, 'lib/mindsuite-site-auth.php'), DOOR);
  writeFileSync(path.join(scratch, 'lib/config.php'), '<?php return [];\n');
  writeFileSync(path.join(scratch, 'router.php'), ROUTER);
  writeFileSync(path.join(scratch, 'cover.png'), coverPng());
  const base = `http://127.0.0.1:${port}`;
  for (const theme of THEMES) for (const [name, data] of Object.entries(shelf(theme, base))) writeFileSync(path.join(scratch, 'data', `${name}-reader-${theme}.json`), JSON.stringify(data));
  server = spawn('php', ['-d', 'display_errors=1', '-d', `error_log=${path.join(scratch, 'php.log')}`, '-d', 'log_errors=1', '-S', `127.0.0.1:${port}`, path.join(scratch, 'router.php')], {
    stdio: 'ignore', env: { ...process.env, PHP_CLI_SERVER_WORKERS: '', READMIND_ROUND_PUBLIC: path.join(root, 'public'), READMIND_SITE_LIB: path.join(scratch, 'lib'), READMIND_TEST_DATA: path.join(scratch, 'data'), READMIND_CONFIG: path.join(scratch, 'none.php') },
  });
  for (let i = 0; i < 200 && !(await listening()); i++) await new Promise((r) => setTimeout(r, 25));
  if (!(await listening())) { stop(); throw new Error('The fixture server did not come up (is php installed?).'); }
  return { base, stop };
}

async function main() {
  if (!existsSync(TOOL)) throw new Error(`AgentSuite's round-check is not at ${TOOL}. Set AGENTSUITE_DIR to the AgentSuite checkout.`);
  const playwright = playwrightDir();
  const fixture = await serveFixture(ROOT, PORT);
  let status = 1;
  try {
    const out = arg('--out');
    const check = spawn(process.execPath, [TOOL, '--config', path.join(HERE, 'round-check.config.mjs'), '--playwright', playwright, ...(out ? ['--out', out] : []), ...(args.includes('--quick') ? ['--quick'] : [])],
      { stdio: 'inherit', env: { ...process.env, READMIND_ROUND_URL: BASE } });
    status = await new Promise((done) => { check.once('exit', (code) => done(code ?? 1)); check.once('error', () => done(1)); });
  } finally {
    fixture.stop();
  }
  process.exit(status);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(String(e.message || e)); process.exit(1); });
