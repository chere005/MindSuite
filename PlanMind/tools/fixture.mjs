import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { php, phpArgs } from './php-runtime.mjs';
export const root = fileURLToPath(new URL('..', import.meta.url));
/** The password of every account the fixture plants in its scratch shared store (the two people and the specs' outsiders). */
export const password = 'planmind-test-only';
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
/** The main checkout of the repository that holds PlanMind (a linked worktree's sits elsewhere), or null outside git. */
function mainCheckout() {
  const common = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' });
  return common.status === 0 ? path.dirname(common.stdout.trim()) : null;
}
/** The site's library: PLANMIND_TEST_SITE_LIB, else a seancheren-site checkout beside PlanMind (standalone) or beside the MindSuite monorepo that holds PlanMind (its main checkout, for a worktree). */
export function siteLib() {
  if (process.env.PLANMIND_TEST_SITE_LIB) return process.env.PLANMIND_TEST_SITE_LIB;
  const main = mainCheckout();
  const candidates = [path.resolve(root, '../seancheren-site/lib'), path.resolve(root, '../../seancheren-site/lib'), ...(main ? [path.resolve(main, '../seancheren-site/lib')] : [])];
  return candidates.find(c => existsSync(path.join(c, 'auth.php'))) ?? candidates[0];
}
/** Which site checkout state the fixture serves (`lib/` and `public/account/` run live from it): its HEAD, branch and whether it has uncommitted changes. */
export function siteRevision(lib = siteLib()) {
  const git = args => spawnSync('git', args, { cwd: path.dirname(path.resolve(lib)), encoding: 'utf8' });
  const head = git(['rev-parse', '--short=12', 'HEAD']);
  if (head.status !== 0) return 'not a git checkout';
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim();
  const dirty = git(['status', '--porcelain', '--', 'lib', 'public']).stdout.trim() !== '';
  return `${head.stdout.trim()} (${branch}${dirty ? ', uncommitted changes in lib/ or public/' : ', clean'})`;
}
/** The two accounts the fixtures are written for, as the config's `people` names them: the v2 store fixture's person lists (order 0 the partner's, 1 the owner's), as server/tools/fixture-people.php reads them. */
export function fixturePeople() {
  const store = JSON.parse(readFileSync(path.join(root, 'server/tools/fixtures/v2-store.json'), 'utf8'));
  const [partner, owner] = Object.values(store.lists).filter(list => list.kind === 'person').sort((a, b) => a.order - b.order);
  return { owner: owner.id, partner: partner.id };
}
/**
 * A disposable PlanMind behind the suite's shared sign-in, its only sign-in: one `php -S` (tools/preview-router.php) serving the built
 * app from dist/public and the site checkout's REAL /account/ pages, against one scratch world. The site library is the checkout's own,
 * read in its fixture mode: SUITE_DATA_DIR (the shared store lives under it), SUITE_CONFIG_FILE (a scratch site config: instance `test`,
 * nothing held, the two `people`; a real lib/config.php is never read) and SUITE_MINDSUITE_AUTH_TEST=1 (the instance is on with a
 * disposable key and this loopback origin is the relying party; `test`, not prod, because prod refuses passkeys and password changes on
 * loopback). The two people are planted in the scratch store with `password`; a spec plants any other account it needs through the
 * router's /__e2e/account. Nothing here reads or writes a real config or store.
 */
export async function fixture(port, opts = {}) {
  const lib = path.resolve(siteLib());
  const sitePublic = path.join(path.dirname(lib), 'public');
  if (!existsSync(path.join(lib, 'mindsuite-site-auth.php')) || !existsSync(path.join(sitePublic, 'account/index.php'))) {
    throw new Error(`PlanMind signs in through the suite's shared sign-in only: the preview needs a seancheren-site checkout (its lib and public/account). Set PLANMIND_TEST_SITE_LIB to <seancheren-site>/lib (looked in ${lib}).`);
  }
  await sweepOrphans('planmind-test-');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'planmind-test-'));
  // The scratch world names the process it belongs to, so a later run can remove it if that process was killed before it could.
  await writeFile(path.join(dir, OWNER), String(process.pid));
  try { return await start(dir, lib, sitePublic, port, opts); }
  catch (error) { await rm(dir, { recursive: true, force: true, maxRetries: 5 }); throw error; }
}
async function start(dir, lib, sitePublic, port, opts) {
  await mkdir(path.join(dir, 'sessions'));
  await mkdir(path.join(dir, 'site'), { mode: 0o700 });
  // CalMind's store for the Day's CalMind events: the run's own directory when one is named (e2e/calmind.spec.ts writes it), else an empty one.
  const calmind = process.env.PLANMIND_CALMIND_DIR || path.join(dir, 'calmind');
  await mkdir(calmind, { recursive: true });
  const quote = value => "'" + value.replaceAll('\\', '/').replaceAll("'", "\\'") + "'";
  const people = fixturePeople();
  const config = path.join(dir, 'site-config.php');
  await writeFile(config, `<?php return ['base'=>'test','mindsuite_auth_hold'=>[],'people'=>['owner'=>${quote(people.owner)},'partner'=>${quote(people.partner)}],'timezone'=>'America/Chicago'];`);
  const env = {
    ...process.env,
    PLANMIND_SITE_LIB: lib, PLANMIND_DATA_DIR: path.join(dir, 'planner'), PLANMIND_LIB_DIR: path.join(root, 'server/lib'), PLANMIND_CALMIND_DIR: calmind,
    SUITE_CONFIG_FILE: config, SUITE_DATA_DIR: phpRooted(path.join(dir, 'site')), SUITE_MINDSUITE_AUTH_TEST: '1', SUITE_MINDSUITE_RESET_OUTBOX: path.join(dir, 'site', 'reset-outbox.jsonl'), PLANMIND_E2E_READY: path.join(dir, 'ready'),
    ...(opts.loopbackCookie || process.env.PLANMIND_E2E_LOOPBACK_COOKIE === '1' ? { PLANMIND_E2E_LOOPBACK_COOKIE: '1' } : {}),
  };
  delete env.PHP_CLI_SERVER_WORKERS;
  const server = spawn(php, [...phpArgs, '-d', `session.save_path=${path.join(dir, 'sessions')}`, '-S', `127.0.0.1:${port}`, '-t', path.join(root, 'dist/public'), path.join(root, 'tools/preview-router.php')], {
    cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let diagnostics = ''; server.stderr.on('data', data => { diagnostics += data; });
  const origin = `http://127.0.0.1:${port}`, url = `${origin}/PlanMind/`;
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) throw new Error('Preview failed to start: ' + diagnostics);
    try {
      // Up when the API's public health answer says the config names the two people; then the two are planted in the scratch store.
      const health = await fetch(`${origin}/PlanMind/api.php?health`);
      if (health.ok && (await health.json()).peopleConfigured === true) {
        for (const user of [people.owner, people.partner]) {
          const planted = await fetch(`${origin}/__e2e/account`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user, password }) });
          if (planted.status !== 200 && planted.status !== 409) throw new Error(`could not plant ${user}: ${planted.status} ${await planted.text()}`);
        }
        await writeFile(path.join(dir, 'ready'), '');
        return { server, dir, url, people, diagnostics: () => diagnostics };
      }
    } catch (error) { if (/could not plant/.test(String(error))) { await stopServer(server); throw error; } }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  await stopServer(server); throw new Error('Preview failed to start: ' + diagnostics);
}
/** Stops PHP and waits for it to be gone, so its pipes are closed before anything throws or exits. */
async function stopServer(server) {
  if (server.exitCode === null && server.signalCode === null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)); }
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
