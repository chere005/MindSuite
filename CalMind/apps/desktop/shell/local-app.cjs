'use strict';

// A suite web export served from local files at the path and origin the site serves it from, so not one byte of a bundle
// differs from the site's (its base path is baked into the JS). A protocol handler on the app's own session answers the
// export's files, with the Content-Security-Policy the retired Tauri shells enforced (inline scripts allowed by hash, as
// Tauri did); everything else goes to the network, or (offline, or an app with no network) nowhere.
//
// One file, two hosts: the standalone CalMind app (CalMind/apps/desktop) is its origin, and MindSuite Desktop carries a
// byte copy (Desktop/local-app.cjs, tools/shared-files.json) for the MealMind and AcctMind exports it hosts itself.
//   app        { prefix, network, csp }: the path the export is built for ('/calmind/'), whether anything but its files may
//              load, and its policy additions ({ script: [...], connect: [...] })

const { createHash } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { extname, join } = require('node:path');

const origin = 'https://seancheren.com';
const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.ico': 'image/x-icon', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  // onnxruntime-web: its module loader is refused under nosniff without a JavaScript type, and wasm streams only as wasm.
  '.mjs': 'text/javascript', '.wasm': 'application/wasm',
};

/** The file under the app's folder that `url` names, null for a request that is not the app's, '' for a refused name. */
function assetPath(url, prefix) {
  if (typeof prefix !== 'string' || !prefix.startsWith('/') || !prefix.endsWith('/')) throw new Error('assetPath needs the app\'s path');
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

/** The policy a local page runs under: the Tauri shells' (connect-src 'self' is the site; a no-network app's handler answers
 *  none of it), plus an app's own `csp` additions. */
function contentSecurityPolicy(html, extra = {}) {
  return [
    "default-src 'self'", ["script-src 'self'", ...(extra.script || []), ...inlineScriptHashes(html)].join(' '),
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:",
    ["connect-src 'self'", ...(extra.connect || [])].join(' '), "object-src 'none'", "base-uri 'none'",
    "form-action 'none'", "frame-src 'none'", "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * Serve `directory` as `app` on `session`. Everything that is not one of its files goes to the network (the site's own
 * same-origin API and account pages), unless the app has no network or `offline` is set (503). `forward(request)`, a
 * test's stand-in for the network, answers those requests instead.
 */
function installLocalApp(session, app, directory, { offline = false, forward = null } = {}) {
  const { prefix, network, csp } = app;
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
    if (!network) return new Response(null, { status: 503 });
    if (forward) return forward(request);
    if (offline) return new Response(null, { status: 503 });
    return session.fetch(request, { bypassCustomProtocolHandlers: true });
  });
}

module.exports = { origin, assetPath, contentSecurityPolicy, inlineScriptHashes, installLocalApp };
