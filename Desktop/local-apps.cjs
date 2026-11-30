'use strict';

// The suite's web exports that MindSuite hosts from its own resources (resources/mindsuite-local/<key>), each at the path
// and origin the site serves it from, so not one byte of a bundle differs from the site's (its base path is baked into the
// JS). Each app has its own persistent session; its local files are answered by a protocol handler on that session, with
// the Content-Security-Policy its retired Tauri shell enforced (inline scripts allowed by hash, as Tauri did).
//   calmind   CalMind, signing in and syncing through the site's same-origin API and account pages.
//   mealmind  MealMind, which syncs through CalMind's API (/calmind/api/) with the same sign-in.
//   acctmind  AcctMind, which never reaches a network: its ledger is local, and on macOS shared through one iCloud Drive file
//             (acctmind.cjs). Every request that is not one of its files is refused.

const { createHash } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { extname, join } = require('node:path');

const origin = 'https://seancheren.com';
const localApps = {
  calmind: { prefix: '/calmind/', partition: 'persist:calmind-local', network: true },
  // MealMind's photo reader (onnxruntime-web: a wasm module, run in a worker from its own script) reads the picked photo
  // from its blob: URL; the policy adds exactly what its retired Tauri shell's did for it.
  mealmind: { prefix: '/MealMind/', partition: 'persist:mealmind-local', network: true,
    csp: { script: ["'wasm-unsafe-eval'"], connect: ['blob:'] } },
  acctmind: { prefix: '/AcctMind/', partition: 'persist:acctmind-local', network: false },
};
const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.ico': 'image/x-icon', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  // onnxruntime-web: its module loader is refused under nosniff without a JavaScript type, and wasm streams only as wasm.
  '.mjs': 'text/javascript', '.wasm': 'application/wasm',
};

/** The file under the app's folder that `url` names, null for a request that is not the app's, '' for a refused name. */
function assetPath(url, prefix = localApps.calmind.prefix) {
  if (url.origin !== origin || !url.pathname.startsWith(prefix)) return null;
  if (url.pathname.startsWith(prefix + 'api/')) return null;
  if (url.pathname === prefix) return 'index.html';
  let name;
  try { name = decodeURIComponent(url.pathname.slice(prefix.length)); } catch { return ''; }
  if (name.split('/').some(part => !part || part.startsWith('.') || part.includes('\\'))) return '';
  return name;
}

/** The sha256 source of every inline <script> in a page, as CSP spells it. */
function inlineScriptHashes(html) {
  const hashes = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(match[1]) || !match[2]) continue;
    hashes.push(`'sha256-${createHash('sha256').update(match[2]).digest('base64')}'`);
  }
  return hashes;
}

/** The policy a local page runs under: the Tauri shells' (connect-src 'self' is the site; AcctMind's handler answers none of it),
 *  plus an app's own `csp` additions. */
function contentSecurityPolicy(html, extra = {}) {
  return [
    "default-src 'self'", ["script-src 'self'", ...(extra.script || []), ...inlineScriptHashes(html)].join(' '),
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:",
    ["connect-src 'self'", ...(extra.connect || [])].join(' '), "object-src 'none'", "base-uri 'none'",
    "form-action 'none'", "frame-src 'none'", "frame-ancestors 'none'",
  ].join('; ');
}

/** Serve `directory` as the app `key` on `session`; everything else goes to the network, or (offline, or no network) nowhere. */
function installLocalApp(session, key, directory, { offline = false } = {}) {
  const { prefix, network, csp } = localApps[key];
  session.protocol.handle('https', async request => {
    let file = null;
    try { file = assetPath(new URL(request.url), prefix); } catch { return new Response(null, { status: 400 }); }
    if (file !== null && request.method === 'GET') {
      // The service worker is left out of the stage: the bundle's offline copy is this folder.
      if (!file || file === 'sw.js') return new Response(null, { status: 404 });
      try {
        const body = await readFile(join(directory, file));
        const headers = { 'Content-Type': contentTypes[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' };
        if (extname(file) === '.html') headers['Content-Security-Policy'] = contentSecurityPolicy(body.toString('utf8'), csp);
        return new Response(body, { headers });
      } catch { return new Response(null, { status: 404 }); }
    }
    if (offline || !network) return new Response(null, { status: 503 });
    // The export uses the site's own same-origin API and cookie sign-in.
    return session.fetch(request, { bypassCustomProtocolHandlers: true });
  });
}

module.exports = { origin, localApps, assetPath, contentSecurityPolicy, inlineScriptHashes, installLocalApp };
