'use strict';

// A MindSuite update brings the other apps of the suite that are installed up to date first. MindSuite reads each one's
// released feed, downloads and checks the file, and runs that app's own installer (on the Mac it swaps the app in). Only
// apps with a public feed are here, and only where their own installers put them.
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
const SITE = 'https://seancheren.com/';
const LIMITS = { feedMs: 10_000, idleMs: 60_000, fileMs: 30 * 60_000, installMs: 5 * 60_000, verifyMs: 60_000, pollMs: 2_000 };
const FEED_BYTES = 8 << 20; // no feed is near this
const DOWNLOAD = 'mindsuite-sister-', UNPACKED = '.mindsuite-update-';
const LEFT_MS = 24 * 60 * 60_000;
const PLAIN = /^\d+\.\d+\.\d+$/;

// The key the games' checksum lists are signed with (the public half, as the games themselves carry it).
const GAMES_KEY = `-----BEGIN PUBLIC KEY-----
MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEA5IjgcGKTF8suTtzfh7Gc
+8hZWE7a1x85g3mv7Uv6w2p2otoN5FKJT4KAm0Q+2sitViEBnb0U+zHUvIWsIlZl
MoHRGFFfGWvBqw+BYyyS+EQq05aWcUHssU77EaK3qRTaT5nqVapLQ6+3FI+pMVZs
jtQPYZfMS77uu5y/yONSkx/3aUpJe4bPudd8ox1TqI38x4/6WbOGG/Kyv741h1eH
VSbxGpV6IGCW4iZB1DSarN6jgsAWtyVvU+ml07s85XHFQchSqgy8BxmL6TmuLqce
HsuVjZyxrdM4GAVhOqVjN+hI5vGh+q2ZBfAosj7v8xBoxMJdHG6J2viLfu1ngPw1
IVbmY1RguDAXepEhEhv+WyWJTHJJtS4RKiqXis/VZZaBAuT75y2goCLAapMfH7pR
+4NxuUaiJ3gynQqj7SJRvECklJ32CZaQb20BUw4v60IPHckMqvc8puRw/K1QUhJY
HqxQTvD2qm1I576KCtJ19P/QkW+JeSjtAWSrEO5jUrG/AgMBAAE=
-----END PUBLIC KEY-----
`;

// ---- the feeds: (get, file, { key }) -> { version, url, size, hash: [algorithm, encoding, digest] } ----

const plain = version => {
  if (!PLAIN.test(String(version))) throw new Error('the feed has no plain version');
  return String(version);
};

function found(version, url, size, algorithm, encoding, digest) {
  if (!Number.isSafeInteger(size) || size <= 0 || !digest) throw new Error('the feed does not list the file');
  return { version, url, size, hash: [algorithm, encoding, digest] };
}

/** `<hex>  <name>` lines: the digest of exactly this file. */
function listed(text, name) {
  const lines = String(text).split(/\r?\n/).map(line => /^([0-9a-f]{64}) [ *](.+)$/i.exec(line));
  return lines.find(match => match?.[2] === name)?.[1].toLowerCase();
}

/** An electron-updater feed document. The file must be named as this version's file is. */
const yml = (feed, folder) => async (get, file) => {
  const text = String(await get(feed)).replace(/\r/g, '');
  const version = plain(/^version: (\S+)$/m.exec(text)?.[1]), name = file(version);
  const entry = text.split(/^ {2}- url: /m).slice(1).find(part => part.startsWith(`${name}\n`)) ?? '';
  const sha512 = /^ {4}sha512: ([A-Za-z0-9+/]{86}==)$/m.exec(entry)?.[1];
  return found(version, folder(version) + name, Number(/^ {4}size: (\d+)$/m.exec(entry)?.[1]), 'sha512', 'base64', sha512);
};
const own = (repo, document) => yml(`${GH}${repo}/releases/latest/download/${document}`, v => `${GH}${repo}/releases/download/v${v}/`);
const CALMIND_FEED = `${GH}MindSuite/releases/download/CalMindDesktop-updates/`;
const calmind = document => yml(CALMIND_FEED + document, () => CALMIND_FEED);

/** GitHub's release API, for the files no feed document lists. Without `sums` only the version is read. */
const github = (repo, { prefix, latest = false, sums }) => async (get, file) => {
  const answer = JSON.parse(await get(`https://api.github.com/repos/chere005/${repo}/releases${latest ? '/latest' : '?per_page=100'}`));
  const version = release => release.tag_name.slice(prefix.length);
  const newest = (latest ? [answer] : answer)
    .filter(release => !release.draft && !release.prerelease && release.tag_name?.startsWith(prefix) && PLAIN.test(version(release)))
    .sort((a, b) => compareVersions(version(a), version(b))).at(-1);
  const next = plain(newest && version(newest));
  if (!sums) return { version: next };
  const name = file(next), folder = `${GH}${repo}/releases/download/${prefix}${next}/`;
  const size = newest.assets?.find(asset => asset.name === name)?.size;
  return found(next, folder + name, size, 'sha256', 'hex', listed(await get(folder + sums(next, name)), name));
};

/** The games' website: a release list, and a checksum list that must be signed. ?x= passes its cache. */
const signed = slug => async (get, file, { key }) => {
  const folder = `${SITE}${slug}/downloads/`, fresh = `?x=${crypto.randomUUID()}`;
  const release = JSON.parse(await get(`${folder}release.json${fresh}`));
  const version = plain(release.tag_name), name = file(version);
  const sums = await get(`${folder}SHA256SUMS.txt${fresh}`);
  if (!crypto.verify('sha256', sums, key, await get(`${folder}SHA256SUMS.txt.sig${fresh}`))) throw new Error('the checksums are not signed by us');
  return found(version, folder + name, release.assets?.find(asset => asset.name === name)?.size, 'sha256', 'hex', listed(sums, name));
};

// ---- the apps ----

const UPDATED = ['--updated', '/S']; // the Electron installers; never a switch that starts the app
const electron = (folder, key, file, feed) => ({ folder, key, args: UPDATED, file, feed });
const game = (name, id) => {
  const slug = name.toLowerCase(), feed = signed(slug);
  return {
    name, page: `${SITE}${slug}/`,
    win32: { folder: name, key: name, args: ['/S'], file: v => `${name}-${v}-windows-x64-setup.exe`, feed },
    darwin: { id: `com.seancheren.${id}`, perArch: true, file: (v, arch) => `${name}-${v}-macOS-${arch === 'x64' ? 'x86_64' : 'arm64'}.zip`, feed },
  };
};

const SISTERS = [
  {
    name: 'CalMind', page: `${GH}MindSuite/releases`,
    win32: electron('calmind-desktop', '9ddf27b4-73e9-52c4-ad49-e4fad35c9058', v => `CalMind-${v}-x64-setup.exe`, calmind('latest.yml')),
    darwin: { id: 'com.seancheren.calmind.desktop', file: v => `CalMind-${v}-universal-mac.zip`, feed: calmind('latest-mac.yml') },
    linux: { pkg: 'calmind-desktop', folder: 'CalMind', command: 'calmind', file: v => `CalMind-${v}-amd64.deb`, feed: calmind('latest-linux.yml') },
  },
  {
    name: 'NoteMind', page: `${GH}NoteMind/releases`,
    win32: electron('notemind', '26165485-1525-5cf7-8f9a-ccb230785d07', v => `NoteMind-${v}-win-x64-setup.exe`, own('NoteMind', 'latest.yml')),
    darwin: {
      id: 'com.seancheren.notemind', perArch: true, file: (v, arch) => `NoteMind-${v}-mac-${arch}.zip`,
      feed: github('NoteMind', { prefix: 'v', latest: true, sums: v => `NoteMind-${v}-mac-SHA256SUMS.txt` }),
    },
  },
  {
    name: 'ScrollMind', page: `${GH}ScrollMind/releases`,
    win32: electron('scrollmind', 'f829a980-362f-57ed-9a6f-d74246bf3090', v => `ScrollMind-Setup-${v}.exe`, own('ScrollMind', 'latest.yml')),
    darwin: { id: 'com.seancheren.scrollmind', file: v => `ScrollMind-${v}-universal.zip`, feed: own('ScrollMind', 'latest-mac.yml') },
  },
  {
    name: 'KinoMind', page: `${GH}KinoMind/releases`,
    win32: electron('kinomind', '8cac5db9-cc44-5085-b8ef-72b44ebcac27', v => `KinoMind-${v}-win-x64-setup.exe`, own('KinoMind', 'latest.yml')),
    darwin: { id: 'net.mindsuite.scriptmind', file: v => `KinoMind-${v}-universal.zip`, feed: own('KinoMind', 'latest-mac.yml') },
  },
  {
    name: 'DisplayMind', page: `${GH}DisplayMind/releases`,
    win32: {
      folder: 'DisplayMind', key: 'DisplayMind', args: ['/S'], versioned: true, file: v => `DisplayMind-Setup-${v}-x64.exe`,
      feed: github('DisplayMind', { prefix: 'windows-v', sums: (v, name) => `${name}.sha256` }),
    },
    // Its own switch downloads, verifies and swaps; an older copy does not know it and would just open.
    darwin: { id: 'com.seancheren.DisplayMind', itself: '1.1.0', feed: github('DisplayMind', { prefix: 'v' }) },
  },
  game('BoardMind', 'boardmind'),
  game('GameMind', 'sudokumind'),
  game('JestMind', 'jestmind'),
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

/** The product version in a Windows program's own version resource (not in the programs it carries), or null. */
function productVersion(data) {
  try {
    const pe = data.readUInt32LE(0x3c);
    if (data.readUInt32LE(pe) !== 0x4550) return null;
    const optional = pe + 24, table = optional + data.readUInt16LE(pe + 20);
    const directories = optional + (data.readUInt16LE(optional) === 0x20b ? 112 : 96);
    const offset = address => {
      for (let i = 0; i < data.readUInt16LE(pe + 6); i++) {
        const at = table + i * 40, start = data.readUInt32LE(at + 12);
        if (address >= start && address < start + data.readUInt32LE(at + 16)) return address - start + data.readUInt32LE(at + 20);
      }
      throw new Error('outside every section');
    };
    const root = offset(data.readUInt32LE(directories + 16));
    const child = (folder, id) => {
      const count = data.readUInt16LE(folder + 12) + data.readUInt16LE(folder + 14);
      for (let i = 0; i < count; i++) {
        const at = folder + 16 + i * 8;
        if (id === undefined || data.readUInt32LE(at) === id) return root + (data.readUInt32LE(at + 4) & 0x7fffffff);
      }
      throw new Error('no such resource');
    };
    const leaf = child(child(child(root, 16))); // RT_VERSION, its first name, its first language
    const block = data.subarray(offset(data.readUInt32LE(leaf)), offset(data.readUInt32LE(leaf)) + data.readUInt32LE(leaf + 4));
    const fixed = block.indexOf(Buffer.from([0xbd, 0x04, 0xef, 0xfe]));
    if (fixed < 0) return null;
    const ms = block.readUInt32LE(fixed + 16), ls = block.readUInt32LE(fixed + 20);
    return `${ms >>> 16}.${ms & 0xffff}.${ls >>> 16}`;
  } catch { return null; }
}

const oneLine = error => String(error?.stderr || error?.message || error).trim().split('\n')[0].slice(0, 200).replace(/[.\s]+$/, '');
const LATE = Symbol('late');
/** `promise`, or LATE after `ms`. The work is not stopped. */
function within(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise(resolve => { timer = setTimeout(resolve, ms, LATE); })]).finally(() => clearTimeout(timer));
}

function createSisterUpdates({
  platform = process.platform, arch = process.arch, programs, team = null, fetch, run, start, work,
  log = () => {}, busy = () => {}, limits = {}, key = GAMES_KEY, env = process.env,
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
      const release = await within(spec.feed(get, version => spec.file(version, arch), { key }), limit.feedMs);
      if (release === LATE) throw new Error('the server did not answer');
      return release;
    } finally { controller.abort(); }
  }

  /** The whole file on disk, then its size and hash. */
  async function download({ url, size, hash: [algorithm, encoding, digest] }, file) {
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
    const hash = crypto.createHash(algorithm);
    for await (const part of fs.createReadStream(file)) hash.update(part);
    if (hash.digest(encoding) !== digest) throw new Error('the download does not match its checksum');
  }

  /** Unpack beside the installed app and check the copy; the answer swaps it in. */
  async function prepareSwap(sister, zip, stage, have, version) {
    const spec = sister.darwin, app = `${sister.name}.app`, staged = path.join(stage, app);
    await run('/usr/bin/ditto', ['-x', '-k', zip, stage]);
    await verifyUpdateBundle({ bundle: staged, announced: version, running: { version: have, team }, app: { name: sister.name, bundleId: spec.id }, run });
    if (spec.perArch) {
      const program = path.join(staged, 'Contents', 'MacOS', await info(staged, 'CFBundleExecutable'));
      const cpu = arch === 'x64' ? 'x86_64' : 'arm64';
      if (!(await run('/usr/bin/file', ['-b', program])).stdout.includes(cpu)) throw new Error('the download is for another kind of Mac');
    }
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

      let install;
      if (spec.itself) {
        if (!(compareVersions(have, spec.itself) >= 0)) throw new Error('this copy is too old to be updated from outside');
        install = () => start(path.join(bundle(sister), 'Contents', 'MacOS', name), ['--install-update']);
      } else {
        folder = await fs.promises.mkdtemp(path.join(work, DOWNLOAD));
        const file = path.join(folder, spec.file(version, arch));
        await download(release, file);
        if (spec.versioned && productVersion(fs.readFileSync(file)) !== version) throw new Error(`the setup is not version ${version}`);
        if (platform === 'darwin') {
          stage = await fs.promises.mkdtemp(path.join(programs, UNPACKED));
          install = await prepareSwap(sister, file, stage, have, version);
        } else if (platform === 'win32') install = () => start(file, spec.args);
        else install = () => start('/usr/bin/pkexec', ['/usr/bin/dpkg', '-i', file]);
      }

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
   * What is behind: null, or { text, run? }. `first`: MindSuite has an update of its own, which these come before.
   * run() updates them and returns their lines; it is absent when there is nothing to update. Neither rejects.
   */
  async function look({ first = false } = {}) {
    try {
      await sweep();
      const rows = await Promise.all(SISTERS.filter(sister => sister[platform]).map(async sister => {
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
      const lines = [
        ...(behind.length ? [first ? 'These apps are updated first:' : 'These apps have an update:'] : []),
        ...behind.map(row => `${row.sister.name} ${row.have} → ${row.release.version}${row.open ? ' (open: quit it now, or it is skipped)' : ''}`),
        ...unknown.map(row => `${row.sister.name} could not be checked, so it stays at ${row.have}.`),
      ];
      return { text: lines.join('\n'), ...(behind.length && { run: () => runAll(behind) }) };
    } catch (error) {
      log('error', `the other apps: ${oneLine(error)}`);
      return null;
    }
  }

  return { look };
}

module.exports = { SISTERS, system, programsFolder, netFetch, productVersion, createSisterUpdates };
