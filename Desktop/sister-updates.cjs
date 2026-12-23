'use strict';

// A MindSuite update brings the suite's own apps that are installed up to date first, today CalMind: MealMind, PlanMind
// and TaskMind are the live site inside MindSuite and AcctMind is carried in it, so none of them has an app of its own
// to update. MindSuite reads the app's released feed, downloads and checks the file, and runs that app's own installer
// (on the Mac it swaps the app in), only where that installer puts it.
//
// An open app is never closed or asked to quit, on any system: it can hold unsaved work, and most installers end a running
// copy. So MindSuite looks before the download and again just before the installer starts, and an app it cannot tell about
// counts as open. After an installer, the installed version decides, never the exit code.
//
// fetch, run, start, programs and work have no defaults, so a test cannot reach the network or a real app by accident.

const crypto = require('node:crypto');
const fs = require('node:fs');
const { execFile, spawn } = require('node:child_process');
const path = require('node:path');
const { promisify } = require('node:util');
const { compareVersions, verifyUpdateBundle } = require('./update-guard.cjs');

const exec = promisify(execFile);
const GH = 'https://github.com/chere005/';
const LIMITS = { feedMs: 10_000, idleMs: 60_000, fileMs: 30 * 60_000, installMs: 5 * 60_000, verifyMs: 60_000, pollMs: 2_000 };
const FEED_BYTES = 8 << 20; // no feed is near this
const DOWNLOAD = 'mindsuite-sister-', UNPACKED = '.mindsuite-update-';
const LEFT_MS = 24 * 60 * 60_000;
const PLAIN = /^\d+\.\d+\.\d+$/;

// ---- the feeds: (get, file) -> { version, url, size, sha512 } ----

/** An electron-updater feed document, its files beside it in `folder`. The file must be named as this version's file is. */
const yml = (folder, document) => async (get, file) => {
  const text = String(await get(folder + document)).replace(/\r/g, '');
  const version = /^version: (\S+)$/m.exec(text)?.[1];
  if (!PLAIN.test(version ?? '')) throw new Error('the feed has no plain version');
  const name = file(version);
  const entry = text.split(/^ {2}- url: /m).slice(1).find(part => part.startsWith(`${name}\n`)) ?? '';
  const sha512 = /^ {4}sha512: ([A-Za-z0-9+/]{86}==)$/m.exec(entry)?.[1];
  const size = Number(/^ {4}size: (\d+)$/m.exec(entry)?.[1]);
  if (!Number.isSafeInteger(size) || size <= 0 || !sha512) throw new Error('the feed does not list the file');
  return { version, url: folder + name, size, sha512 };
};
const calmind = document => yml(`${GH}MindSuite/releases/download/CalMindDesktop-updates/`, document);

// ---- the apps ----

// The suite's apps that are installed separately from MindSuite. An installer is never told to start the app.
const SISTERS = [
  {
    name: 'CalMind', page: `${GH}MindSuite/releases`,
    win32: {
      folder: 'calmind-desktop', key: '9ddf27b4-73e9-52c4-ad49-e4fad35c9058', args: ['--updated', '/S'],
      file: v => `CalMind-${v}-x64-setup.exe`, feed: calmind('latest.yml'),
    },
    darwin: { id: 'com.seancheren.calmind.desktop', file: v => `CalMind-${v}-universal-mac.zip`, feed: calmind('latest-mac.yml') },
    linux: { pkg: 'calmind-desktop', folder: 'CalMind', command: 'calmind', file: v => `CalMind-${v}-amd64.deb`, feed: calmind('latest-linux.yml') },
  },
];

// ---- the system ----

/** The real commands: arguments as arrays, never a shell. An installer is left running if MindSuite quits. */
const system = {
  run: (file, args) => exec(file, args, { timeout: 120_000, windowsHide: true, maxBuffer: 16 << 20 }),
  start: (file, args) => new Promise((resolve, reject) => {
    // Detached so that Windows does not end it with MindSuite; not on Linux, where pkexec asks from this session.
    const child = spawn(file, args, { detached: process.platform !== 'linux', stdio: 'ignore', windowsHide: true });
    child.once('error', reject);
    child.once('exit', code => resolve(code));
    child.unref();
  }),
};

/** Where the apps are installed, or null. */
function programsFolder(platform = process.platform, env = process.env) {
  if (platform === 'darwin') return '/Applications';
  if (platform === 'linux') return '/opt';
  return platform === 'win32' && env.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, 'Programs') : null;
}

const https = value => {
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
};

/** fetch over Electron's net: the system's proxy, no cookies, and no redirect away from https. */
function netFetch(net) {
  return (url, { signal } = {}) => new Promise((resolve, reject) => {
    if (!https(url)) { reject(new Error('the address is not https')); return; }
    const request = net.request({ url, redirect: 'manual', credentials: 'omit', cache: 'no-store' });
    let response = null;
    const stop = error => { reject(error); request.abort(); response?.destroy(error); };
    signal?.addEventListener('abort', () => stop(new Error('the connection was stopped')), { once: true });
    request.on('redirect', (status, method, to) => {
      if (https(to)) request.followRedirect(); else stop(new Error('the address redirects away from https'));
    });
    request.on('response', answer => {
      response = answer;
      answer.on('error', () => {}); // whoever reads it gets the error
      resolve({ ok: answer.statusCode >= 200 && answer.statusCode < 300, status: answer.statusCode, body: answer });
    });
    request.on('error', reject);
    request.end();
  });
}

const oneLine = error => String(error?.stderr || error?.message || error).trim().split('\n')[0].slice(0, 200).replace(/[.\s]+$/, '');
const LATE = Symbol('late');
/** `promise`, or LATE after `ms`. The work is not stopped. */
function within(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise(resolve => { timer = setTimeout(resolve, ms, LATE); })]).finally(() => clearTimeout(timer));
}

function createSisterUpdates({
  platform = process.platform, programs, team = null, fetch, run, start, work,
  log = () => {}, busy = () => {}, limits = {}, env = process.env, apps = SISTERS,
}) {
  for (const [name, value] of Object.entries({ fetch, run, start, programs, work })) {
    if (!value) throw new Error(`Sister updates need \`${name}\`.`);
  }
  const limit = { ...LIMITS, ...limits };
  const working = new Set(); // apps whose installer has not ended
  const sys = name => path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', name);
  const bundle = sister => path.join(programs, `${sister.name}.app`);
  const aside = sister => path.join(programs, `.${sister.name}.app.mindsuite-old`);
  const remove = folder => run('/bin/rm', ['-rf', folder]); // not fs.rm: Electron's fs reads an app.asar as a folder
  const info = async (app, name) => (await run('/usr/bin/defaults', ['read', path.join(app, 'Contents', 'Info'), name])).stdout.trim();

  /** The installed version, or null when the app is not installed where its installer puts it. */
  async function installed(sister) {
    const spec = sister[platform];
    try {
      let version;
      if (platform === 'win32') {
        if (!fs.existsSync(path.join(programs, spec.folder, `${sister.name}.exe`))) return null;
        const answer = await run(sys('reg.exe'), ['query', `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${spec.key}`, '/v', 'DisplayVersion']);
        version = /DisplayVersion\s+REG_SZ\s+(\S+)/.exec(answer.stdout)?.[1];
      } else if (platform === 'darwin') {
        if (!/^[A-Z0-9]{10}$/.test(team ?? '') || !fs.existsSync(bundle(sister))) return null;
        const requirement = `=anchor apple generic and identifier "${spec.id}" and certificate leaf[subject.OU] = "${team}"`;
        await run('/usr/bin/codesign', ['--verify', '--strict', '-R', requirement, bundle(sister)]);
        version = await info(bundle(sister), 'CFBundleShortVersionString');
      } else {
        const answer = await run('/usr/bin/dpkg-query', ['-W', '-f=${Status}|${Version}', spec.pkg]);
        version = /^install ok installed\|(.+)$/.exec(answer.stdout.trim())?.[1];
      }
      return PLAIN.test(version ?? '') ? version : null;
    } catch { return null; }
  }

  /** Is it running? When that cannot be told, yes. */
  async function open(sister) {
    try {
      if (platform === 'win32') {
        const names = [...(await run(sys('tasklist.exe'), ['/FO', 'CSV', '/NH'])).stdout.matchAll(/^"([^"]+)"/gm)];
        return !names.length || names.some(match => match[1].toLowerCase() === `${sister.name}.exe`.toLowerCase());
      }
      const mac = platform === 'darwin';
      const lines = (await run('/bin/ps', mac ? ['-axww', '-o', 'comm='] : ['-eww', '-o', 'args='])).stdout.split('\n').filter(Boolean);
      // On the Mac wherever it was started from: macOS can run it from another path than the one it lies at.
      if (mac) {
        const inside = path.join(path.sep, `${sister.name}.app`, 'Contents', path.sep);
        return !lines.length || lines.some(line => line.includes(inside));
      }
      const inside = path.join(programs, sister.linux.folder) + path.sep;
      return !lines.length || lines.some(line => line.startsWith(inside)
        || path.posix.basename(line.split(' ')[0]) === sister.linux.command);
    } catch { return true; }
  }

  /** Power lost between the two renames of a Mac swap: the old copy goes back. */
  async function repair(sister) {
    if (platform !== 'darwin' || !fs.existsSync(aside(sister))) return;
    try {
      if (fs.existsSync(bundle(sister))) await remove(aside(sister));
      else fs.renameSync(aside(sister), bundle(sister));
    } catch (error) { log('error', `${sister.name}: ${oneLine(error)}`); }
  }

  /** What a run that was cut off left behind: a download, or on the Mac an unpacked app. After a day no installer needs it. */
  async function sweep() {
    const places = [[work, DOWNLOAD, folder => fs.promises.rm(folder, { recursive: true, force: true })]];
    if (platform === 'darwin') places.push([programs, UNPACKED, remove]);
    for (const [place, prefix, drop] of places) {
      for (const name of await fs.promises.readdir(place).catch(() => [])) {
        if (!name.startsWith(prefix)) continue;
        const folder = path.join(place, name);
        try {
          if (Date.now() - fs.lstatSync(folder).mtimeMs > LEFT_MS) await drop(folder);
        } catch (error) { log('warn', oneLine(error)); }
      }
    }
  }

  async function request(url, controller, ms) {
    if (!https(url)) throw new Error('the address is not https');
    const response = await within(fetch(url, { signal: controller.signal }), ms);
    if (response === LATE) { controller.abort(); throw new Error('the server did not answer'); }
    if (!response.ok) { controller.abort(); throw new Error(`the server answered ${response.status}`); }
    return response;
  }

  /** Each piece of a response, giving up after `ms` without one. */
  async function read(response, controller, ms, take) {
    const pieces = response.body[Symbol.asyncIterator]();
    for (;;) {
      const next = await within(pieces.next(), ms);
      if (next === LATE) { controller.abort(); throw new Error('the download stopped'); }
      if (next.done) return;
      await take(Buffer.from(next.value));
    }
  }

  /** The newest release of an app, all of its feed within one time limit. */
  async function newest(sister) {
    const controller = new AbortController();
    const get = async url => {
      const response = await request(url, controller, limit.feedMs);
      const parts = [];
      let size = 0;
      await read(response, controller, limit.feedMs, part => {
        if ((size += part.length) > FEED_BYTES) throw new Error('the feed is too large');
        parts.push(part);
      });
      return Buffer.concat(parts);
    };
    const spec = sister[platform];
    try {
      const release = await within(spec.feed(get, spec.file), limit.feedMs);
      if (release === LATE) throw new Error('the server did not answer');
      return release;
    } finally { controller.abort(); }
  }

  /** The whole file on disk, then its size and hash. */
  async function download({ url, size, sha512 }, file) {
    const controller = new AbortController();
    const until = Date.now() + limit.fileMs;
    const response = await request(url, controller, limit.idleMs);
    const handle = await fs.promises.open(file, 'wx', 0o600);
    try {
      let total = 0;
      await read(response, controller, limit.idleMs, async part => {
        if (Date.now() > until) { controller.abort(); throw new Error('the download took too long'); }
        if ((total += part.length) > size) { controller.abort(); throw new Error('the download is larger than announced'); }
        await handle.writeFile(part);
      });
    } finally { await handle.close(); }
    if (fs.statSync(file).size !== size) throw new Error('the download is not the announced size');
    const hash = crypto.createHash('sha512');
    for await (const part of fs.createReadStream(file)) hash.update(part);
    if (hash.digest('base64') !== sha512) throw new Error('the download does not match its checksum');
  }

  /** Unpack beside the installed app and check the copy; the answer swaps it in. */
  async function prepareSwap(sister, zip, stage, have, version) {
    const spec = sister.darwin, app = `${sister.name}.app`, staged = path.join(stage, app);
    await run('/usr/bin/ditto', ['-x', '-k', zip, stage]);
    await verifyUpdateBundle({ bundle: staged, announced: version, running: { version: have, team }, app: { name: sister.name, bundleId: spec.id }, run });
    return async () => {
      if (fs.existsSync(aside(sister))) await remove(aside(sister));
      fs.renameSync(bundle(sister), aside(sister)); // in this process: macOS lets an app replace one of its own team
      try {
        fs.renameSync(staged, bundle(sister));
      } catch (error) {
        fs.renameSync(aside(sister), bundle(sister));
        throw error;
      }
      await remove(aside(sister)).catch(() => {});
      return 0;
    };
  }

  /** Update one app; the answer is its line. */
  async function update({ sister, release, have: seen }) {
    const { name } = sister, spec = sister[platform], { version } = release;
    const done = current => `${name} is now ${current}.`;
    const skipped = current => `${name} is open, so it stays at ${current}. It offers the update itself while it is open.`;
    const failed = (current, why) => `${name} could not be updated and stays at ${current}: ${why}.`;
    const enough = current => current !== null && compareVersions(current, version) >= 0;
    const gone = `${name} is no longer installed.`, busyStill = `${name}'s installer is still working. Check ${name} later.`;
    let have = seen, folder = null, stage = null, keep = false;
    try {
      have = await installed(sister);
      if (have === null) return gone;
      if (enough(have)) return done(have);
      if (working.has(name)) return busyStill;
      if (await open(sister)) return skipped(have);

      folder = await fs.promises.mkdtemp(path.join(work, DOWNLOAD));
      const file = path.join(folder, spec.file(version));
      await download(release, file);
      let install;
      if (platform === 'darwin') {
        stage = await fs.promises.mkdtemp(path.join(programs, UNPACKED));
        install = await prepareSwap(sister, file, stage, have, version);
      } else if (platform === 'win32') install = () => start(file, spec.args);
      else install = () => start('/usr/bin/pkexec', ['/usr/bin/dpkg', '-i', file]);

      const current = await installed(sister);
      if (current === null) return gone; // removed, or its own installer is between the old copy and the new one
      if (enough(current)) return done(current);
      if (await open(sister)) return skipped(have);

      const job = install();
      working.add(name);
      job.finally(() => working.delete(name)).catch(() => {});
      const code = await within(job, limit.installMs);
      if (platform === 'linux' && (code === 126 || code === 127)) return failed(have, 'the password was not accepted');
      // The version decides. An installer can end before its files are in place, or another one can be at work.
      const until = Date.now() + (code === LATE ? 0 : limit.verifyMs);
      for (;;) {
        const after = await installed(sister);
        if (enough(after)) return done(after);
        if (Date.now() >= until) {
          if (code === LATE) { keep = true; return busyStill; }
          if (after === null) return `${name}'s installer did not finish. Install ${name} again: ${sister.page}.`;
          return failed(after, code === 0 ? 'its installer did not change the version' : `its installer ended with code ${code}`);
        }
        await new Promise(resolve => setTimeout(resolve, limit.pollMs));
      }
    } catch (error) {
      log('error', `${name}: ${oneLine(error)}`);
      return failed(have, oneLine(error));
    } finally {
      if (stage) await remove(stage).catch(() => {});
      // An installer still at work keeps its file.
      if (folder && !keep) await fs.promises.rm(folder, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** One after another: installers are not run side by side. */
  async function runAll(behind) {
    const lines = [];
    const tell = on => { try { busy(on); } catch (error) { log('error', oneLine(error)); } };
    try {
      tell(true);
      for (const entry of behind) {
        const line = await update(entry);
        log('info', line);
        lines.push(line);
      }
    } finally { tell(false); }
    return lines.join('\n');
  }

  /**
   * What is behind: null, or { text, one?, run? }. `first`: MindSuite has an update of its own, which these come before.
   * run() updates them and returns their lines; it is absent when there is nothing to update. `one`: a single app is
   * behind. Neither rejects.
   */
  async function look({ first = false } = {}) {
    try {
      await sweep();
      const rows = await Promise.all(apps.filter(sister => sister[platform]).map(async sister => {
        await repair(sister);
        const have = await installed(sister);
        if (have === null) return null;
        try {
          const release = await newest(sister);
          if (!(compareVersions(release.version, have) > 0)) return null;
          return { sister, release, have, open: await open(sister) };
        } catch (error) {
          log('warn', `${sister.name}: ${oneLine(error)}`);
          return { sister, have };
        }
      }));
      const behind = rows.filter(row => row?.release), unknown = rows.filter(row => row && !row.release);
      if (!behind.length && !unknown.length) return null;
      const one = behind.length === 1;
      const heading = first
        ? (one ? 'This app is updated first:' : 'These apps are updated first:')
        : (one ? 'This app has an update:' : 'These apps have an update:');
      const lines = [
        ...(behind.length ? [heading] : []),
        ...behind.map(row => `${row.sister.name} ${row.have} → ${row.release.version}${row.open ? ' (open: quit it now, or it is skipped)' : ''}`),
        ...unknown.map(row => `${row.sister.name} could not be checked, so it stays at ${row.have}.`),
      ];
      return { text: lines.join('\n'), ...(behind.length && { one, run: () => runAll(behind) }) };
    } catch (error) {
      log('error', `the suite's apps: ${oneLine(error)}`);
      return null;
    }
  }

  return { look };
}

module.exports = { SISTERS, system, programsFolder, netFetch, createSisterUpdates };
