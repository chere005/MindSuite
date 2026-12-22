'use strict';

// App sign-in, the desktop's half of the return (RFC 8252 section 7.3): a Node port of the retired Tauri shells' listener
// (the retired tauri-plugin-mind-signin's loopback.rs, in git history).
//
// The page signs in through the suite's /account/app/ in the system browser, which ends in a redirect to
// http://127.0.0.1:<port>/signin?code=...&state=...; this is the one-shot listener that catches it. It binds 127.0.0.1
// only, on a port the system picks, and waits for ONE `GET /signin` that carries the exact state the caller made up. That
// request's query string is the result and the listener closes. Any other request gets a plain 400 (a sign-in return with
// another state, or none) or 404 (anything else) and the listener keeps waiting. A cancel answers null; the limit (ten
// minutes, as the Rust shells) rejects with 'timeout'. Nothing here logs a code or a state, and the answer page reflects
// nothing from the request.

const http = require('node:http');
const { timingSafeEqual } = require('node:crypto');

/** How long the browser half may take (desktop.rs LIMIT, CalMind's signin_wait). */
const LIMIT_MS = 10 * 60 * 1000;
/** How long one connection may take to send its request head (loopback.rs read_request). */
const READ_MS = 5000;

/** The state a page makes is 32 random bytes in base64url (43 characters); the bounds are 43 to 128 of [A-Za-z0-9_-]. */
function validState(s) {
  return typeof s === 'string' && /^[A-Za-z0-9_-]{43,128}$/.test(s);
}

/** The first value of `name` in a raw query string, as written (no decoding: the state and the code are URL-safe). */
function queryParam(q, name) {
  for (const pair of q.split('&')) {
    const i = pair.indexOf('=');
    const [k, v] = i < 0 ? [pair, ''] : [pair.slice(0, i), pair.slice(i + 1)];
    if (k === name) return v;
  }
  return null;
}

/** Equal without stopping at the first difference. */
function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

function escape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function page(title, text) {
  // A missing presentation asset must never interrupt the sign-in callback.
  let face = '';
  try {
    const file = require('node:path').join(__dirname, 'fonts/source-sans-3.woff2');
    const data = require('node:fs').readFileSync(file, 'base64');
    face = `@font-face{font-family:"Source Sans 3";src:url(data:font/woff2;base64,${data})}`;
  } catch { /* use the sans-serif fallback */ }
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    + `<title>${escape(title)}</title><style>${face}body{font:16px/1.45 "Source Sans 3",sans-serif;margin:0;padding:2rem 1rem;background:#111;color:#eee}`
    + `main{max-width:30rem;margin:0 auto}</style></head><body><main><p>${escape(text)}</p></main></body></html>`;
}

function respond(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; font-src data:; style-src 'unsafe-inline'", Connection: 'close',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

/**
 * Bind 127.0.0.1 (never another address) on port 0 and wait for `state`. Resolves to the pending sign-in:
 *   port      the port the system picked
 *   wait()    the query string of the request that carried our state (`code=..&state=..` or `error=..&state=..`), null
 *             after cancel(), or a rejection with Error('timeout') once `limitMs` has gone by since listen
 *   cancel()  end the wait (it answers null) and close the listener
 */
function listen(state, options = {}) {
  if (!validState(state)) return Promise.reject(new Error('invalid state'));
  return listenFor(query => {
    const got = queryParam(query, 'state');
    return got !== null && same(got, state);
  }, options);
}

/**
 * The same listener for a return whose state the caller judges: `match(query)` is true for the request that ends the wait
 * (MindSuite's one sign-in for several apps, suite-signin.cjs, whose states can still be added while it waits). Everything
 * else is listen()'s.
 */
function listenFor(match, { appName = 'MindSuite', limitMs = LIMIT_MS, readMs = READ_MS } = {}) {
  let settled = null, resolveWait, rejectWait;
  const outcome = new Promise((resolve, reject) => { resolveWait = resolve; rejectWait = reject; });
  outcome.catch(() => {});
  const sockets = new Set();
  const server = http.createServer({ requestTimeout: readMs, headersTimeout: readMs, maxHeaderSize: 8192, keepAliveTimeout: 1,
    connectionsCheckingInterval: Math.min(1000, readMs) });
  let timer = null;

  function finish(result) {
    if (settled) return;
    settled = result;
    clearTimeout(timer);
    server.close();
    // An idle or half-sent connection never holds the listener open past its outcome.
    setImmediate(() => { for (const socket of sockets) socket.destroy(); });
    if (result.error) rejectWait(result.error); else resolveWait(result.value);
  }

  server.on('connection', socket => {
    if (settled) { socket.destroy(); return; }
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('clientError', (_error, socket) => socket.destroy());
  server.on('request', (req, res) => {
    if (settled) { req.socket.destroy(); return; }
    const target = req.url || '';
    const at = target.indexOf('?');
    const path = at < 0 ? target : target.slice(0, at);
    if (req.method !== 'GET' || path !== '/signin') {
      respond(res, 404, page('Not found', 'Not found.'));
      return;
    }
    const query = at < 0 ? '' : target.slice(at + 1);
    let ok = false;
    try { ok = match(query) === true; } catch { ok = false; }
    if (!ok) {
      respond(res, 400, page('Not a sign-in', 'This page is not part of a sign-in.'));
      return;
    }
    respond(res, 200, page(appName, `${appName} has your sign-in. You can close this tab and go back to ${appName}.`));
    finish({ value: query });
  });

  return new Promise((resolve, reject) => {
    server.once('error', () => reject(new Error('could not listen')));
    server.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => {
      timer = setTimeout(() => finish({ error: new Error('timeout') }), limitMs);
      resolve({
        port: server.address().port,
        wait: () => outcome,
        cancel: () => finish({ value: null }),
        get done() { return settled !== null; },
      });
    });
  });
}

/** The suite's instance hosts an account page may be opened on: the suite's own and its test and dev instances. */
function instanceHosts(origin) {
  const host = new URL(origin).hostname;
  return new Set([host, `test.${host}`, `dev.${host}`]);
}

/**
 * Is this a page the desktop may open in the system browser for a sign-in? An https address with no port or userinfo on
 * one of the suite's instance hosts, of its account pages (`/account/`, `/account/app/`, optionally under `/test` or
 * `/dev`), with a plain query and no fragment (loopback.rs check_url, without its local-harness http form).
 */
function checkUrl(url, origin) {
  if (typeof url !== 'string' || url.length > 2048 || !url.startsWith('https://')) return false;
  const rest = url.slice('https://'.length);
  const slash = rest.indexOf('/');
  if (slash < 0) return false;
  const host = rest.slice(0, slash), pathQuery = rest.slice(slash);
  if (!/^[a-z0-9.-]+$/.test(host) || !instanceHosts(origin).has(host)) return false;
  const q = pathQuery.indexOf('?');
  const path = q < 0 ? pathQuery : pathQuery.slice(0, q);
  const query = q < 0 ? null : pathQuery.slice(q + 1);
  const tail = path.startsWith('/test/') ? path.slice(5) : path.startsWith('/dev/') ? path.slice(4) : path;
  if (tail !== '/account/' && tail !== '/account/app/') return false;
  return query === null || /^[A-Za-z0-9._~%&=+-]*$/.test(query);
}

module.exports = { LIMIT_MS, checkUrl, listen, listenFor, page, queryParam, same, validState };
