/** Disposable PHP server shared by the Chromium and WebKit harnesses. */
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } = require('node:fs');
const { createConnection, createServer } = require('node:net');
const { tmpdir } = require('node:os');
const { basename, dirname, isAbsolute, join, resolve } = require('node:path');

const channel = (id) => process.platform === 'win32'
  ? `\\\\.\\pipe\\calmind-e2e-${id}` : join(tmpdir(), `cm-e2e-${id}.sock`);

/**
 * The site lib the shared sign-in is read from: CALMIND_SITE_LIB_TEST (the variable the server suites and e2e-shared read),
 * else a seancheren-site checkout beside this repository's. There is no other sign-in, so without one the run stops here.
 */
function siteLib() {
  const lib = resolve(process.env.CALMIND_SITE_LIB_TEST || join(__dirname, '../../../seancheren-site/lib'));
  if (!existsSync(join(lib, 'mindsuite-site-auth.php'))) {
    throw new Error(`the gesture harness signs in through the suite's shared sign-in and needs the site lib: set CALMIND_SITE_LIB_TEST to a seancheren-site lib directory (looked in ${lib})`);
  }
  return lib;
}

/**
 * A path as the site library takes it: POSIX absolute (the host is Linux; that check is part of the sign-in contract, so the
 * harness adapts, never the library). On Windows: no drive letter, forward slashes, which PHP resolves against the drive of
 * its working directory (this checkout's). Unchanged on macOS and Linux.
 */
function phpRooted(p) {
  const drive = process.platform === 'win32' ? /^([A-Za-z]):[\\/]/.exec(p) : null;
  if (!drive) return p;
  if (!process.cwd().toUpperCase().startsWith(drive[1].toUpperCase() + ':')) throw new Error(`PHP reads ${p} from the drive of ${process.cwd()}: put TEMP on that drive`);
  return p.slice(2).replaceAll('\\', '/');
}

/**
 * CALMIND_E2E_DIST, when set: an exported bundle to serve instead of apps/app/dist (tools/carryover-gate.sh --dist DIR,
 * for a staged bundle such as MindSuite Desktop's). Absolute, holding an index.html, or the run stops here.
 */
function distDir() {
  const dir = process.env.CALMIND_E2E_DIST;
  if (dir === undefined || dir === '') return null;
  if (!isAbsolute(dir) || !existsSync(join(dir, 'index.html'))) {
    throw new Error(`CALMIND_E2E_DIST must be an absolute directory holding index.html, got '${dir}'`);
  }
  return dir;
}

/** The Playwright config of one harness server. `opts.loopbackCookie`: see e2e/router.php (WebKit only). */
function e2eServer(port, opts = {}) {
  siteLib();
  distDir();
  const id = randomBytes(12).toString('hex');
  return {
    metadata: { calmindServerId: id },
    globalTeardown: './e2e/serve.cjs',
    webServer: {
      command: 'node e2e/serve.cjs',
      env: {
        CALMIND_E2E_PORT: String(port), CALMIND_E2E_SERVER_ID: id, ...(opts.loopbackCookie ? { CALMIND_E2E_LOOPBACK_COOKIE: '1' } : {}),
        // The Playwright runner that owns this server (the config is read in it): see the watch in serve().
        ...(process.platform === 'win32' ? { CALMIND_E2E_RUNNER_PID: String(process.pid) } : {}),
      },
      url: `http://127.0.0.1:${port}/calmind/`,
      reuseExistingServer: false,
      timeout: 15_000,
    },
  };
}

// Global teardown runs before Playwright kills its shell process. Stop PHP
// ourselves so Windows never depends on taskkill traversing a process tree.
async function stopServer(config) {
  const id = config.metadata.calmindServerId;
  if (!id) return;
  await new Promise((done, fail) => {
    const socket = createConnection(channel(id));
    socket.setTimeout(5_000, () => socket.destroy(new Error('PHP test server did not stop')));
    socket.once('connect', () => socket.end('stop'));
    socket.once('close', done);
    socket.once('error', (error) => {
      if (error.code === 'ENOENT' || error.code === 'ECONNREFUSED') done();
      else fail(error);
    });
  });
}

function serve() {
  const port = process.env.CALMIND_E2E_PORT;
  const id = process.env.CALMIND_E2E_SERVER_ID;
  if (!/^\d+$/.test(port ?? '') || Number(port) < 1024 || Number(port) > 65535 || !/^[a-f0-9]{24}$/.test(id ?? '')) {
    throw new Error('invalid PHP test server port or run id');
  }
  const root = realpathSync(tmpdir());
  const prefix = `calmind-e2e-${port}-`;
  const data = mkdtempSync(join(root, prefix));
  // One scratch world per server: CalMind's data, the site's data (the shared store lives under it) and the scratch site
  // config the API and the site's pages read (no hold: CalMind follows the shared sign-in). SUITE_MINDSUITE_AUTH_TEST is the site's fixture
  // switch: the instance is on with a disposable key, and this loopback origin is the relying party. The reset outbox
  // catches what /account/ would mail. Nothing here reads or writes a real site config or store.
  mkdirSync(join(data, 'calmind'), { mode: 0o700 });
  mkdirSync(join(data, 'site'), { mode: 0o700 });
  // Instance `test`, not prod: the site's passkey and password pages refuse a loopback relying party on prod. The site's
  // own pages read the same file (SUITE_CONFIG_FILE), so the account page and the API open the same store.
  writeFileSync(join(data, 'site-config.php'), "<?php return ['base' => 'test', 'mindsuite_auth_hold' => []];");
  const env = {
    ...process.env,
    CALMIND_DATA_DIR: join(data, 'calmind'),
    CALMIND_MEETREQ_USER: 'alex',
    CALMIND_SITE_LIB: phpRooted(siteLib()),
    CALMIND_SITE_CONFIG: join(data, 'site-config.php'),
    SUITE_CONFIG_FILE: join(data, 'site-config.php'),
    SUITE_DATA_DIR: phpRooted(join(data, 'site')),
    SUITE_MINDSUITE_AUTH_TEST: '1',
    SUITE_MINDSUITE_RESET_OUTBOX: join(data, 'site', 'reset-outbox.jsonl'),
  };
  delete env.PHP_CLI_SERVER_WORKERS; // Own one PHP process on every platform.
  const control = createServer({ allowHalfOpen: true });
  const clients = new Set();
  let php;
  let stopping = false;
  let cleaned = false;
  const clean = () => {
    if (cleaned) return;
    cleaned = true;
    // Only the exact direct child we created under the real OS temp directory
    // may be removed. A replaced symlink/junction must never redirect cleanup.
    const target = resolve(data);
    if (dirname(target) !== root || !basename(target).startsWith(prefix) || realpathSync(target) !== target) {
      throw new Error('refusing to remove an unexpected PHP test data directory');
    }
    rmSync(target, { recursive: true, force: true, maxRetries: 5 });
  };
  const stop = () => {
    stopping = true;
    if (php && php.exitCode === null && php.signalCode === null) php.kill();
  };
  control.on('connection', (socket) => {
    clients.add(socket);
    socket.on('close', () => clients.delete(socket));
    socket.once('data', (data) => { if (data.toString() === 'stop') stop(); });
  });
  control.on('error', (error) => { console.error(error.message); stop(); process.exitCode = 1; });
  control.listen(channel(id), () => {
    php = spawn('php', ['-S', `127.0.0.1:${port}`, 'e2e/router.php'], {
      cwd: process.cwd(), env, windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    php.stdout.pipe(process.stdout);
    php.stderr.pipe(process.stderr);
    php.once('error', (error) => console.error(`PHP test server: ${error.message}`));
    php.once('close', (code) => {
      control.close();
      for (const socket of clients) socket.end();
      clean();
      process.exitCode = stopping ? (process.exitCode ?? 0) : (code ?? 1);
    });
  });
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, stop);
  // Windows: a Playwright runner that dies without its teardown (killed, crashed, its terminal closed) leaves this process and
  // PHP holding the port, since a Windows child outlives its parent. Stop with the runner instead.
  const runner = Number(process.env.CALMIND_E2E_RUNNER_PID);
  if (process.platform === 'win32' && Number.isInteger(runner) && runner > 0) {
    const watch = setInterval(() => {
      try { process.kill(runner, 0); } catch (error) { if (error.code === 'ESRCH') { clearInterval(watch); stop(); } }
    }, 1_000);
    watch.unref();
  }
  process.once('exit', () => { stop(); clean(); });
}

module.exports = stopServer;
module.exports.e2eServer = e2eServer;
module.exports.siteLib = siteLib;
module.exports.distDir = distDir;
if (require.main === module) serve();
