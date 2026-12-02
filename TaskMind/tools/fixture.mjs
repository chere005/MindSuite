import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { php, phpArgs } from './php-runtime.mjs';
export const root = fileURLToPath(new URL('..', import.meta.url));
export const password = 'taskmind-test-only';
/**
 * A path as the site library takes it: POSIX absolute (the host is Linux; that check is part of the sign-in contract, so the
 * harness adapts, never the library). On Windows that is the path without its drive letter, with forward slashes, which PHP
 * resolves against the drive of its working directory (the servers run in `root`); unchanged on macOS and Linux.
 */
export function phpRooted(p) {
  const drive = process.platform === 'win32' ? /^([A-Za-z]):[\\/]/.exec(p) : null;
  if (!drive) return p;
  if (!root.toUpperCase().startsWith(drive[1].toUpperCase() + ':')) throw new Error(`PHP reads ${p} from the drive of ${root}: put TEMP on that drive`);
  return p.slice(2).replaceAll('\\', '/');
}
/** The seed accounts in the scratch shared store: alex (owner) and sam (admin) are the team, outsider has an account but is not on it. */
export const accounts = ['alex', 'sam', 'outsider'];
/** The site's account library beside a standalone checkout or its containing MindSuite checkout; an explicit test override wins. */
export function siteLib(checkout = root) {
  if (process.env.TASKMIND_TEST_SITE_LIB) return process.env.TASKMIND_TEST_SITE_LIB;
  const candidates = [path.resolve(checkout, '../seancheren-site/lib'), path.resolve(checkout, '../../seancheren-site/lib')];
  return candidates.find(candidate => existsSync(path.join(candidate, 'auth.php'))) ?? candidates[0];
}
// A disposable server on the suite's shared sign-in, the only sign-in there is: the site's REAL library and /account/ pages
// (e2e/router.php serves them beside dist/public), a scratch site config (instance test, nothing held) and the site's fixture switch
// (SUITE_DATA_DIR + SUITE_MINDSUITE_AUTH_TEST=1: the instance is on with a disposable key and a store under the scratch directory,
// and this loopback origin is the relying party). Instance test, not prod: the site's passkey and password pages refuse a loopback
// relying party on prod. e2e/seed.php plants the seed accounts and TaskMind's team (alex owner, sam admin) before the server starts;
// a spec plants any other account it needs through the router's /__e2e/account. Nothing of the real site is read but its code, and
// nothing leaves localhost.
export async function fixture(port) {
  const lib = siteLib();
  if (!existsSync(path.join(lib, 'mindsuite-site-auth.php'))) {
    throw new Error(`the browser harness signs in through the suite's shared sign-in and needs the site lib: set TASKMIND_TEST_SITE_LIB=<seancheren-site>/lib (looked in ${lib})`);
  }
  await sweepOrphans('taskmind-test-');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'taskmind-test-'));
  // The scratch world names the process it belongs to, so a later run can remove it if that process was killed before it could.
  await writeFile(path.join(dir, OWNER), String(process.pid));
  try { return await start(dir, lib, port); }
  catch (error) { await rm(dir, { recursive: true, force: true }); throw error; }
}
const OWNER = 'owner.pid';
/**
 * Removes the scratch worlds of previews whose process is gone. A preview removes its own on a signal, but Windows has no SIGTERM:
 * Playwright stops the web server there by killing its process tree, so no cleanup runs. Only a directory that names its owner, and
 * whose owner no longer runs, is removed; anything else (another worktree's live preview, a directory from before this) is left alone.
 */
export async function sweepOrphans(prefix) {
  const tmp = os.tmpdir();
  for (const name of await readdir(tmp).catch(() => [])) {
    if (!name.startsWith(prefix)) continue;
    const pid = Number(await readFile(path.join(tmp, name, OWNER), 'utf8').catch(() => ''));
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) continue;
    try { process.kill(pid, 0); continue; } catch (error) { if (error.code !== 'ESRCH') continue; }
    await rm(path.join(tmp, name), { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}
async function start(dir, lib, port) {
  for (const sub of ['sessions', 'site', 'workspace']) await mkdir(path.join(dir, sub), { mode: 0o700 });
  const config = path.join(dir, 'site-config.php');
  await writeFile(config, "<?php return ['base' => 'test', 'mindsuite_auth_hold' => [], 'timezone' => 'America/Chicago'];");
  const env = {
    ...process.env,
    TASKMIND_SITE_LIB: lib,
    TASKMIND_DATA_DIR: path.join(dir, 'workspace'),
    TASKMIND_LIB_DIR: path.join(root, 'server/lib'),
    SUITE_CONFIG_FILE: config,
    SUITE_DATA_DIR: phpRooted(path.join(dir, 'site')),
    SUITE_MINDSUITE_AUTH_TEST: '1',
    SUITE_MINDSUITE_RESET_OUTBOX: path.join(dir, 'site', 'reset-outbox.jsonl'),
  };
  delete env.PHP_CLI_SERVER_WORKERS;
  const seeded = spawnSync(php, [...phpArgs, path.join(root, 'e2e/seed.php'), ...accounts.map(user => `${user}:${password}`)], { cwd: root, env, encoding: 'utf8' });
  if (seeded.status !== 0 || seeded.stdout.trim() !== 'seeded') throw new Error('Could not seed the preview: ' + seeded.stdout + seeded.stderr);
  const server = spawn(php, [...phpArgs, '-d', `session.save_path=${path.join(dir, 'sessions')}`, '-S', `127.0.0.1:${port}`, '-t', path.join(root, 'dist/public'), path.join(root, 'e2e/router.php')], {
    cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let diagnostics = ''; server.stderr.on('data', data => { diagnostics += data; });
  const url = `http://127.0.0.1:${port}/TaskMind/`;
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) throw new Error('Preview failed to start: ' + diagnostics);
    // Signed out, the page sends the browser to the account page: a 303 (to /account/?next=) is the server up and the gate on.
    try { const response = await fetch(url, { redirect: 'manual' }); if (response.status === 303) return { server, dir, url, diagnostics: () => diagnostics }; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  server.kill(); await new Promise(resolve => server.exitCode !== null ? resolve() : server.once('exit', resolve));
  throw new Error('Preview failed to start: ' + diagnostics);
}
