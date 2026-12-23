'use strict';

// The other apps' updates, with temporary folders for the program folders, a fetch that throws on any address it was not
// given, and recorded commands: nothing here reaches the network, this computer's registry or an installed app.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { SISTERS, createSisterUpdates, netFetch, productVersion, programsFolder } = require('../sister-updates.cjs');

const GH = 'https://github.com/chere005/';
const CALMIND = `${GH}MindSuite/releases/download/CalMindDesktop-updates/`;
const TEAM = 'ABCDE12345';
const KEYS = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const sha = (algorithm, data, encoding) => crypto.createHash(algorithm).update(data).digest(encoding);
const spec = name => SISTERS.find(sister => sister.name === name);
const temporary = t => {
  const folder = fs.mkdtempSync(path.join(tmpdir(), 'sister-test-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
};

const yml = (version, name, data, { size = data.length, hash = sha('sha512', data, 'base64') } = {}) =>
  `version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${hash}\n    size: ${size}\npath: ${name}\nsha512: ${hash}\n`;
const ELECTRON = {
  CalMind: [`${CALMIND}latest.yml`, () => CALMIND],
  NoteMind: [`${GH}NoteMind/releases/latest/download/latest.yml`, v => `${GH}NoteMind/releases/download/v${v}/`],
  ScrollMind: [`${GH}ScrollMind/releases/latest/download/latest.yml`, v => `${GH}ScrollMind/releases/download/v${v}/`],
  KinoMind: [`${GH}KinoMind/releases/latest/download/latest.yml`, v => `${GH}KinoMind/releases/download/v${v}/`],
};

/** Publish a release of an app for Windows into `web` (address -> bytes). */
function publish(web, name, version, data = Buffer.from(`setup of ${name} ${version}`), changes = {}) {
  const file = spec(name).win32.file(version);
  if (ELECTRON[name]) {
    const [feed, folder] = ELECTRON[name];
    web.set(feed, yml(version, changes.name ?? file, data, changes));
    web.set(folder(version) + file, changes.served ?? data);
  } else if (name === 'DisplayMind') {
    const folder = `${GH}DisplayMind/releases/download/windows-v${version}/`;
    const release = (tag, extra = {}) => ({ tag_name: tag, assets: [{ name: file, size: data.length }], ...extra });
    web.set('https://api.github.com/repos/chere005/DisplayMind/releases?per_page=100', JSON.stringify([
      release('v99.0.0'), release('windows-v98.0.0', { draft: true }), release(`windows-v${version}`), release('windows-v0.0.1'),
    ]));
    web.set(`${folder}${file}.sha256`, `${sha('sha256', data, 'hex')}  ${changes.name ?? file}\n`);
    web.set(folder + file, changes.served ?? data);
  } else {
    const folder = `https://seancheren.com/${name.toLowerCase()}/downloads/`;
    const sums = Buffer.from(`${sha('sha256', data, 'hex')}  ${changes.name ?? file}\n`);
    web.set(`${folder}release.json`, JSON.stringify({ tag_name: version, assets: [{ name: file, size: data.length }] }));
    web.set(`${folder}SHA256SUMS.txt`, sums);
    web.set(`${folder}SHA256SUMS.txt.sig`, crypto.sign('sha256', changes.signedText ?? sums, KEYS.privateKey));
    web.set(folder + file, changes.served ?? data);
  }
  return data;
}

function fakeFetch(web, asked = []) {
  return async url => {
    asked.push(url);
    const bare = url.replace(/\?x=[\w-]+$/, '');
    if (!web.has(bare)) throw new Error(`unexpected address ${url}`);
    const answer = web.get(bare);
    if (typeof answer === 'number') return { ok: false, status: answer, body: Readable.from([]) };
    if (typeof answer === 'function') return answer();
    return { ok: true, status: 200, body: Readable.from([Buffer.from(answer)]) };
  };
}

/** A Windows computer: what is installed, what runs, and what each setup does when started. */
function windows(t, installed, { setup, busy, ...options } = {}) {
  const root = temporary(t), programs = path.join(root, 'Programs'), work = path.join(root, 'work');
  fs.mkdirSync(work, { recursive: true });
  const web = new Map(), versions = new Map(), running = new Set(), started = [], commands = [], asked = [];
  const exe = name => path.join(programs, spec(name).win32.folder, `${name}.exe`);
  const put = (name, version) => {
    fs.mkdirSync(path.dirname(exe(name)), { recursive: true });
    fs.writeFileSync(exe(name), '');
    versions.set(spec(name).win32.key, version);
  };
  for (const [name, version] of Object.entries(installed)) put(name, version);
  const world = {
    web, running, started, commands, asked, put, work, versions,
    remove: name => fs.rmSync(exe(name)),
    run: async (file, args) => {
      commands.push([file, args]);
      if (file.endsWith('reg.exe')) {
        const version = versions.get(args[1].split('\\').at(-1));
        if (!version) throw new Error('no such key');
        return { stdout: `\r\n    DisplayVersion    REG_SZ    ${version}\r\n` };
      }
      if (file.endsWith('tasklist.exe')) return { stdout: ['System', ...running].map(name => `"${name}.exe","4","Console","1","1 K"`).join('\r\n') };
      throw new Error(`unexpected command ${file}`);
    },
    start: async (file, args) => {
      const name = SISTERS.find(sister => path.basename(file).startsWith(sister.name)).name;
      started.push({ name, file, args, bytes: fs.readFileSync(file) });
      const version = /\d+\.\d+\.\d+/.exec(path.basename(file))[0];
      if (setup) return setup({ name, version, put, world });
      put(name, version);
      return 0;
    },
  };
  world.updates = createSisterUpdates({
    platform: 'win32', arch: 'x64', programs, work, fetch: fakeFetch(web, asked), run: world.run, start: world.start, busy,
    key: KEYS.publicKey, env: {}, limits: { pollMs: 1, verifyMs: 5, installMs: 40, feedMs: 100, idleMs: 40 }, ...options,
  });
  return world;
}

test('every outside door has to be handed in', () => {
  const all = { fetch: () => {}, run: () => {}, start: () => {}, programs: '/x', work: '/y' };
  assert.ok(createSisterUpdates(all).look);
  for (const name of Object.keys(all)) assert.throws(() => createSisterUpdates({ ...all, [name]: undefined }), new RegExp(name));
  assert.equal(programsFolder('win32', {}), null);
  assert.equal(programsFolder('win32', { LOCALAPPDATA: 'C:\\L' }), 'C:\\L\\Programs');
  assert.equal(programsFolder('darwin', {}), '/Applications');
});

test('nothing installed, or nothing newer, is nothing to say', async t => {
  const none = windows(t, {});
  assert.equal(await none.updates.look({ first: true }), null);
  assert.deepEqual(none.asked, [], 'an app that is not installed has no feed read');
  const same = windows(t, { CalMind: '4.4.0', BoardMind: '1.8.0' });
  publish(same.web, 'CalMind', '4.4.0');
  publish(same.web, 'BoardMind', '1.7.0');
  assert.equal(await same.updates.look({ first: true }), null);
});

test('each app is found in its own feed, updated one after another with its own switches, and the checked file is run', async t => {
  const names = SISTERS.map(sister => sister.name);
  const calls = [];
  const world = windows(t, Object.fromEntries(names.map(name => [name, '1.0.0'])), { busy: on => calls.push(on) });
  const files = new Map();
  for (const name of names) if (name !== 'DisplayMind') files.set(name, publish(world.web, name, '2.0.0'));
  files.set('DisplayMind', publish(world.web, 'DisplayMind', '2.0.0', peWithVersion(2, 0, 0)));
  const found = await world.updates.look({ first: true });
  assert.equal(found.text, ['These apps are updated first:', ...names.map(name => `${name} 1.0.0 → 2.0.0`)].join('\n'));
  assert.equal(await found.run(), names.map(name => `${name} is now 2.0.0.`).join('\n'));
  assert.deepEqual(world.started.map(entry => [entry.name, entry.args]), names.map((name, i) => [name, i < 4 ? ['--updated', '/S'] : ['/S']]));
  for (const entry of world.started) {
    assert.deepEqual(entry.bytes, files.get(entry.name), entry.name);
    assert.equal(path.basename(entry.file), spec(entry.name).win32.file('2.0.0'));
  }
  assert.deepEqual(calls, [true, false]);
  assert.deepEqual(fs.readdirSync(world.work), [], 'the downloads are removed');
  assert.ok(world.asked.every(url => url.startsWith('https://')));
  assert.ok(world.asked.some(url => /release\.json\?x=/.test(url)), 'past the website\'s cache');
});

test('a feed that is offline, refused or wrong names that app and the rest goes on', async t => {
  const good = Buffer.from('x');
  const cases = {
    'another file name': ['CalMind', web => publish(web, 'CalMind', '2.0.0', good, { name: 'other.exe' })],
    'no hash': ['ScrollMind', web => publish(web, 'ScrollMind', '2.0.0', good, { hash: '' })],
    'no plain version': ['KinoMind', web => publish(web, 'KinoMind', '2.0.0-beta.1')],
    'rate limited': ['DisplayMind', web => web.set('https://api.github.com/repos/chere005/DisplayMind/releases?per_page=100', 403)],
    'not signed by us': ['BoardMind', web => publish(web, 'BoardMind', '2.0.0', good, { signedText: 'something else' })],
    'not in the signed list': ['GameMind', web => publish(web, 'GameMind', '2.0.0', good, { name: 'GameMind-1.0.0-windows-x64-setup.exe' })],
    offline: ['JestMind', () => {}],
    'no answer': ['NoteMind', web => web.set(ELECTRON.NoteMind[0], () => new Promise(() => {}))],
  };
  for (const [what, [name, spoil]] of Object.entries(cases)) {
    const world = windows(t, { [name]: '1.0.0' });
    spoil(world.web);
    const found = await world.updates.look();
    assert.deepEqual(found, { text: `${name} could not be checked, so it stays at 1.0.0.` }, what);
  }
  const world = windows(t, { CalMind: '1.0.0', ScrollMind: '1.0.0' });
  publish(world.web, 'ScrollMind', '2.0.0');
  const found = await world.updates.look();
  assert.equal(found.text, 'These apps have an update:\nScrollMind 1.0.0 → 2.0.0\nCalMind could not be checked, so it stays at 1.0.0.');
  assert.equal(await found.run(), 'ScrollMind is now 2.0.0.');
});

test('an open app is named and left alone, whether it was open at the look or opened meanwhile', async t => {
  const world = windows(t, { NoteMind: '3.5.0' });
  publish(world.web, 'NoteMind', '3.6.0');
  world.running.add('NoteMind');
  const found = await world.updates.look({ first: true });
  assert.match(found.text, /NoteMind 3\.5\.0 → 3\.6\.0 \(open: quit it now, or it is skipped\)/);
  const skipped = 'NoteMind is open, so it stays at 3.5.0. It offers the update itself while it is open.';
  const before = world.asked.length;
  assert.equal(await found.run(), skipped);
  assert.equal(world.asked.length, before, 'not even downloaded');

  // opened during the download
  const late = windows(t, { NoteMind: '3.5.0' });
  const data = publish(late.web, 'NoteMind', '3.6.0');
  late.web.set(`${ELECTRON.NoteMind[1]('3.6.0')}${spec('NoteMind').win32.file('3.6.0')}`, () => {
    late.running.add('notemind');
    return { ok: true, status: 200, body: Readable.from([data]) };
  });
  assert.equal(await (await late.updates.look()).run(), skipped);
  assert.deepEqual([...world.started, ...late.started], []);
});

test('an app that cannot be told to be closed counts as open', async t => {
  const world = windows(t, { CalMind: '1.0.0' });
  publish(world.web, 'CalMind', '2.0.0');
  for (const answer of [async () => { throw new Error('denied'); }, async () => ({ stdout: '' })]) {
    const updates = createSisterUpdates({
      platform: 'win32', arch: 'x64', programs: path.join(world.work, '../Programs'), work: world.work, fetch: fakeFetch(world.web),
      run: (file, args) => (file.endsWith('tasklist.exe') ? answer() : world.run(file, args)), start: world.start, env: {},
    });
    assert.match(await (await updates.look()).run(), /^CalMind is open/);
  }
  assert.deepEqual(world.started, []);
});

test('a download of the wrong size or bytes, or one that stops, is never run', async t => {
  const data = Buffer.from('the real setup');
  const stalls = () => ({ ok: true, status: 200, body: new Readable({ read() {} }) });
  for (const [served, why] of [
    [Buffer.from('the fake setup'), 'the download does not match its checksum'],
    [Buffer.from('short'), 'the download is not the announced size'],
    [Buffer.concat([data, data]), 'the download is larger than announced'],
    [stalls, 'the download stopped'],
    [404, 'the server answered 404'],
  ]) {
    const world = windows(t, { CalMind: '1.0.0', ScrollMind: '1.0.0' });
    publish(world.web, 'CalMind', '2.0.0', data, { served });
    publish(world.web, 'ScrollMind', '2.0.0');
    assert.equal(await (await world.updates.look()).run(),
      `CalMind could not be updated and stays at 1.0.0: ${why}.\nScrollMind is now 2.0.0.`);
    assert.deepEqual(world.started.map(entry => entry.name), ['ScrollMind']);
    assert.deepEqual(fs.readdirSync(world.work), []);
  }
});

test('after the installer the installed version decides, not the exit code', async t => {
  const outcome = async setup => {
    const world = windows(t, { CalMind: '1.0.0' }, { setup });
    publish(world.web, 'CalMind', '2.0.0');
    return { world, line: await (await world.updates.look()).run() };
  };
  assert.equal((await outcome(async () => 0)).line, 'CalMind could not be updated and stays at 1.0.0: its installer did not change the version.');
  assert.equal((await outcome(async () => 2)).line, 'CalMind could not be updated and stays at 1.0.0: its installer ended with code 2.');
  assert.equal((await outcome(async ({ name, version, put }) => { put(name, version); return 2; })).line, 'CalMind is now 2.0.0.');
  assert.equal((await outcome(async ({ name, version, put }) => { setTimeout(put, 1, name, version); return 0; })).line, 'CalMind is now 2.0.0.');
  assert.equal((await outcome(async ({ world }) => { world.remove('CalMind'); return 1; })).line,
    `CalMind's installer did not finish. Install CalMind again: ${GH}MindSuite/releases.`);
  assert.equal((await outcome(async () => { throw new Error('spawn EACCES'); })).line,
    'CalMind could not be updated and stays at 1.0.0: spawn EACCES.');
  // a hidden question: stop waiting, leave it and its file alone
  const hung = await outcome(() => new Promise(() => {}));
  assert.equal(hung.line, 'CalMind\'s installer is still working. Check CalMind later.');
  assert.equal(fs.readdirSync(hung.world.work).length, 1);
});

test('an app updated or removed since the look is not installed again', async t => {
  const world = windows(t, { CalMind: '1.0.0', ScrollMind: '1.0.0' });
  publish(world.web, 'CalMind', '2.0.0');
  publish(world.web, 'ScrollMind', '2.0.0');
  const found = await world.updates.look();
  world.put('CalMind', '2.0.0');
  world.remove('ScrollMind');
  assert.equal(await found.run(), 'CalMind is now 2.0.0.\nScrollMind is no longer installed.');
  assert.deepEqual(world.started, []);

  // while its file downloads: it installs its own waiting update, or it is removed
  for (const [change, line] of [
    [late => late.put('CalMind', '2.0.0'), 'CalMind is now 2.0.0.'],
    [late => late.remove('CalMind'), 'CalMind is no longer installed.'],
  ]) {
    const late = windows(t, { CalMind: '1.0.0' });
    const data = publish(late.web, 'CalMind', '2.0.0');
    late.web.set(CALMIND + spec('CalMind').win32.file('2.0.0'), () => {
      change(late);
      return { ok: true, status: 200, body: Readable.from([data]) };
    });
    assert.equal(await (await late.updates.look()).run(), line);
    assert.deepEqual(late.started, []);
  }
});

test('a download that only trickles is given up after a total time', async t => {
  const world = windows(t, { CalMind: '1.0.0' }, { limits: { feedMs: 1000, idleMs: 500, fileMs: 40 } });
  const data = publish(world.web, 'CalMind', '2.0.0', Buffer.alloc(40));
  world.web.set(CALMIND + spec('CalMind').win32.file('2.0.0'), () => ({
    ok: true, status: 200,
    body: (async function* () {
      for (const byte of data) { await new Promise(resolve => setTimeout(resolve, 5)); yield [byte]; }
    })(),
  }));
  assert.equal(await (await world.updates.look()).run(), 'CalMind could not be updated and stays at 1.0.0: the download took too long.');
  assert.deepEqual(world.started, []);
  assert.deepEqual(fs.readdirSync(world.work), []);
});

test('no second installer is started while the first has not ended', async t => {
  let end;
  const world = windows(t, { BoardMind: '1.0.0' }, { setup: () => new Promise(resolve => { end = resolve; }) });
  publish(world.web, 'BoardMind', '2.0.0');
  const still = 'BoardMind\'s installer is still working. Check BoardMind later.';
  assert.equal(await (await world.updates.look()).run(), still);
  assert.equal(await (await world.updates.look()).run(), still);
  assert.equal(world.started.length, 1);
  end(1);
  await new Promise(resolve => setImmediate(resolve));
  const again = (await world.updates.look()).run();
  assert.equal(await again, still);
  assert.equal(world.started.length, 2, 'once the first has ended it can be tried again');
});

/** Folders as a run that was cut off leaves them: one two days old, one of just now. */
function leftovers(place, prefix) {
  const old = fs.mkdtempSync(path.join(place, prefix)), fresh = fs.mkdtempSync(path.join(place, prefix));
  fs.writeFileSync(path.join(old, 'file'), 'x');
  const then = new Date(Date.now() - 2 * 24 * 60 * 60_000);
  fs.utimesSync(old, then, then);
  return { old, fresh };
}

test('what a cut off run left is removed after a day, and nothing younger', async t => {
  const world = windows(t, { CalMind: '1.0.0' });
  const { old, fresh } = leftovers(world.work, 'mindsuite-sister-');
  const other = leftovers(world.work, 'someone-else-').old;
  await world.updates.look();
  assert.deepEqual([old, fresh, other].map(folder => fs.existsSync(folder)), [false, true, true]);

  const apple = mac(t, { NoteMind: '3.5.0' });
  const unpacked = leftovers(apple.programs, '.mindsuite-update-');
  await apple.updates.look();
  assert.deepEqual([unpacked.old, unpacked.fresh].map(folder => fs.existsSync(folder)), [false, true]);
});

/** The smallest Windows program with a version resource. */
function peWithVersion(major, minor, patch) {
  const data = Buffer.alloc(0x400);
  data.writeUInt32LE(0x80, 0x3c);
  data.writeUInt32LE(0x4550, 0x80);
  data.writeUInt16LE(1, 0x86); // one section
  data.writeUInt16LE(240, 0x94);
  data.writeUInt16LE(0x20b, 0x98);
  data.writeUInt32LE(0x1000, 0x98 + 112 + 16); // the resource directory's address
  const section = 0x98 + 240;
  data.writeUInt32LE(0x1000, section + 12);
  data.writeUInt32LE(0x200, section + 16);
  data.writeUInt32LE(0x200, section + 20);
  const folder = (at, id, to) => {
    data.writeUInt16LE(1, 0x200 + at + 14);
    data.writeUInt32LE(id, 0x200 + at + 16);
    data.writeUInt32LE(to, 0x200 + at + 20);
  };
  folder(0, 16, 0x80000000 + 24);
  folder(24, 1, 0x80000000 + 48);
  folder(48, 0x409, 72);
  data.writeUInt32LE(0x1000 + 88, 0x200 + 72);
  data.writeUInt32LE(52, 0x200 + 76);
  const fixed = 0x200 + 88;
  data.writeUInt32LE(0xfeef04bd, fixed);
  data.writeUInt32LE(major * 65536 + minor, fixed + 16);
  data.writeUInt32LE(patch * 65536, fixed + 20);
  return data;
}

test('a setup that names its own version must be the announced one', async t => {
  assert.equal(productVersion(peWithVersion(2, 8, 1)), '2.8.1');
  assert.equal(productVersion(Buffer.from('not a program')), null);
  const world = windows(t, { DisplayMind: '1.0.0' });
  publish(world.web, 'DisplayMind', '2.0.0', peWithVersion(1, 9, 0));
  assert.equal(await (await world.updates.look()).run(), 'DisplayMind could not be updated and stays at 1.0.0: the setup is not version 2.0.0.');
  assert.deepEqual(world.started, []);
});

test('Linux installs CalMind\'s .deb through pkexec, and says when the password was not given', async t => {
  for (const code of [0, 126]) {
    const root = temporary(t), web = new Map(), started = [];
    const data = Buffer.from('deb'), name = 'CalMind-4.4.0-amd64.deb';
    web.set(`${CALMIND}latest-linux.yml`, yml('4.4.0', name, data));
    web.set(CALMIND + name, data);
    let version = '4.3.0';
    const updates = createSisterUpdates({
      platform: 'linux', arch: 'x64', programs: '/opt', work: root, fetch: fakeFetch(web),
      run: async file => (file.endsWith('dpkg-query') ? { stdout: `install ok installed|${version}` } : { stdout: '/sbin/init\n' }),
      start: async (file, args) => { started.push([file, args.slice(0, 2), path.basename(args[2])]); if (!code) version = '4.4.0'; return code; },
    });
    assert.equal(await (await updates.look()).run(),
      code ? 'CalMind could not be updated and stays at 4.3.0: the password was not accepted.' : 'CalMind is now 4.4.0.');
    assert.deepEqual(started, [['/usr/bin/pkexec', ['/usr/bin/dpkg', '-i'], name]]);
  }
});

/** A Mac: apps are folders holding a note of their id, team, version and processor. */
function mac(t, installed, { arch = 'arm64' } = {}) {
  const root = temporary(t), programs = path.join(root, 'Applications'), work = path.join(root, 'work');
  fs.mkdirSync(programs);
  fs.mkdirSync(work);
  const web = new Map(), running = [], started = [], zips = new Map();
  const note = app => JSON.parse(fs.readFileSync(path.join(app, 'note.json'), 'utf8'));
  const put = (name, version, changes = {}, folder = programs) => {
    const app = path.join(folder, `${name}.app`);
    fs.mkdirSync(app, { recursive: true });
    fs.writeFileSync(path.join(app, 'note.json'), JSON.stringify({ id: spec(name).darwin.id, team: TEAM, cpu: arch === 'x64' ? 'x86_64' : 'arm64', version, ...changes }));
  };
  for (const [name, version] of Object.entries(installed)) put(name, version);
  const run = async (file, args) => {
    if (file.endsWith('codesign')) {
      const signature = note(args.at(-1));
      if (args.includes('-R')) {
        if (!args[args.indexOf('-R') + 1].includes(`"${signature.id}"`) || signature.team !== TEAM) throw new Error('requirement not met');
        return { stdout: '', stderr: '' };
      }
      if (args[0] !== '-dvv') return { stdout: '', stderr: '' };
      return { stdout: '', stderr: `Identifier=${signature.id}\nCodeDirectory v=20500 flags=0x10000(runtime)\nAuthority=Developer ID Application: X\nTimestamp=now\nTeamIdentifier=${signature.team}\n` };
    }
    if (file.endsWith('defaults')) {
      const app = path.dirname(path.dirname(args[1]));
      return { stdout: `${args[2] === 'CFBundleExecutable' ? 'program' : note(app).version}\n` };
    }
    if (file.endsWith('spctl')) return { stdout: '', stderr: 'source=Notarized Developer ID' };
    if (file.endsWith('/file')) return { stdout: `Mach-O 64-bit executable ${note(path.resolve(args[1], '../../..')).cpu}` };
    if (file.endsWith('ps')) return { stdout: ['/sbin/launchd', ...running].join('\n') };
    if (file.endsWith('ditto')) {
      const [name, version, changes] = zips.get(fs.readFileSync(args[2], 'utf8'));
      put(name, version, changes, args[3]);
      return { stdout: '' };
    }
    if (file.endsWith('rm')) { fs.rmSync(args[1], { recursive: true, force: true }); return { stdout: '' }; }
    throw new Error(`unexpected command ${file}`);
  };
  /** A release whose zip unpacks to that app. */
  const release = (name, version, changes) => {
    const data = Buffer.from(`${name} ${version} zip`), file = spec(name).darwin.file(version, arch);
    zips.set(data.toString(), [name, version, changes]);
    if (name === 'NoteMind') {
      const folder = `${GH}NoteMind/releases/download/v${version}/`;
      web.set('https://api.github.com/repos/chere005/NoteMind/releases/latest', JSON.stringify({ tag_name: `v${version}`, assets: [{ name: file, size: data.length }] }));
      web.set(`${folder}NoteMind-${version}-mac-SHA256SUMS.txt`, `${sha('sha256', data, 'hex')}  ${file}\n`);
      web.set(folder + file, data);
    } else {
      web.set(`${GH}${name}/releases/latest/download/latest-mac.yml`, yml(version, file, data));
      web.set(`${GH}${name}/releases/download/v${version}/${file}`, data);
    }
  };
  const updates = createSisterUpdates({
    platform: 'darwin', arch, programs, work, team: TEAM, fetch: fakeFetch(web), run,
    start: async (file, args) => { started.push([file, args]); put('DisplayMind', '2.5.0'); return 0; },
    limits: { pollMs: 1, verifyMs: 5 },
  });
  const version = name => note(path.join(programs, `${name}.app`)).version;
  return { updates, release, put, programs, web, running, started, version, left: () => fs.readdirSync(programs).sort() };
}

test('the Mac swaps a checked app in and leaves nothing beside it', async t => {
  for (const arch of ['arm64', 'x64']) {
    const world = mac(t, { NoteMind: '3.5.0', ScrollMind: '3.1.0' }, { arch });
    world.release('NoteMind', '3.6.0');
    world.release('ScrollMind', '3.2.0');
    assert.equal(await (await world.updates.look()).run(), 'NoteMind is now 3.6.0.\nScrollMind is now 3.2.0.');
    assert.equal(world.version('NoteMind'), '3.6.0');
    assert.deepEqual(world.left(), ['NoteMind.app', 'ScrollMind.app']);
  }
});

test('the Mac refuses another app, team or processor, and an open app', async t => {
  for (const [changes, why] of [
    [{ id: 'com.example.other' }, 'the downloaded app is not NoteMind'],
    [{ team: 'ZZZZZ99999' }, 'signed by a different team'],
    [{ cpu: 'x86_64' }, 'another kind of Mac'],
  ]) {
    const world = mac(t, { NoteMind: '3.5.0' });
    world.release('NoteMind', '3.6.0', changes);
    assert.match(await (await world.updates.look()).run(), new RegExp(`stays at 3\\.5\\.0.*${why}`, 'i'));
    assert.equal(world.version('NoteMind'), '3.5.0');
    assert.deepEqual(world.left(), ['NoteMind.app']);
  }
  const world = mac(t, { NoteMind: '3.5.0' });
  world.release('NoteMind', '3.6.0');
  world.running.push(path.join(world.programs, 'NoteMind.app', 'Contents', 'MacOS', 'NoteMind'));
  assert.match(await (await world.updates.look()).run(), /^NoteMind is open/);
  // a quarantined app that macOS runs from elsewhere, and the data volume's own name for the folder
  for (const from of ['/private/var/folders/ab/cd/X/AppTranslocation/0F1E/d', '/System/Volumes/Data/Applications']) {
    world.running.splice(0, 1, path.join(from, 'NoteMind.app', 'Contents', 'MacOS', 'NoteMind'));
    const found = await world.updates.look();
    assert.match(found.text, /\(open: quit it now/, from);
    assert.match(await found.run(), /^NoteMind is open/, from);
    assert.equal(world.version('NoteMind'), '3.5.0');
  }
  const foreign = mac(t, {});
  foreign.put('NoteMind', '3.5.0', { team: 'ZZZZZ99999' });
  assert.equal(await foreign.updates.look(), null, 'a copy another team signed is not ours to replace');
});

test('a Mac swap that fails puts the old copy back, and so does the look after a power cut', async t => {
  const world = mac(t, { ScrollMind: '3.1.0' });
  world.release('ScrollMind', '3.2.0');
  const found = await world.updates.look();
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (from.includes('.mindsuite-update-')) throw new Error('operation not permitted');
    rename(from, to);
  });
  assert.equal(await found.run(), 'ScrollMind could not be updated and stays at 3.1.0: operation not permitted.');
  t.mock.restoreAll();
  assert.deepEqual(world.left(), ['ScrollMind.app']);
  assert.equal(world.version('ScrollMind'), '3.1.0');
  fs.renameSync(path.join(world.programs, 'ScrollMind.app'), path.join(world.programs, '.ScrollMind.app.mindsuite-old'));
  await world.updates.look();
  assert.deepEqual(world.left(), ['ScrollMind.app']);
});

test('DisplayMind on the Mac installs itself with its own switch, from the first version that has it', async t => {
  const releases = 'https://api.github.com/repos/chere005/DisplayMind/releases?per_page=100';
  const world = mac(t, { DisplayMind: '2.4.0' });
  world.web.set(releases, JSON.stringify([{ tag_name: 'v2.5.0' }, { tag_name: 'windows-v2.8.0' }]));
  assert.equal(await (await world.updates.look()).run(), 'DisplayMind is now 2.5.0.');
  assert.deepEqual(world.started, [[path.join(world.programs, 'DisplayMind.app', 'Contents', 'MacOS', 'DisplayMind'), ['--install-update']]]);
  const old = mac(t, { DisplayMind: '1.0.0' });
  old.web.set(releases, JSON.stringify([{ tag_name: 'v2.5.0' }]));
  assert.match(await (await old.updates.look()).run(), /too old/);
  assert.deepEqual(old.started, []);
});

test('the app\'s fetch follows redirects only to https', async () => {
  const make = to => {
    const requests = [];
    const net = {
      request: options => {
        const request = new EventEmitter();
        Object.assign(request, {
          options, followed: false, aborted: false,
          followRedirect: () => { request.followed = true; },
          abort: () => { request.aborted = true; },
          end: () => setImmediate(() => {
            request.emit('redirect', 302, 'GET', to);
            if (request.followed) request.emit('response', Object.assign(Readable.from([Buffer.from('ok')]), { statusCode: 200 }));
          }),
        });
        requests.push(request);
        return request;
      },
    };
    return { fetch: netFetch(net), requests };
  };
  const good = make('https://objects.example/file');
  assert.equal((await good.fetch('https://example.com/a')).ok, true);
  assert.deepEqual(good.requests[0].options, { url: 'https://example.com/a', redirect: 'manual', credentials: 'omit', cache: 'no-store' });
  const bad = make('http://objects.example/file');
  await assert.rejects(bad.fetch('https://example.com/a'), /away from https/);
  assert.equal(bad.requests[0].aborted, true);
  await assert.rejects(bad.fetch('http://example.com/a'), /not https/);
  assert.equal(bad.requests.length, 1);
});

test('an installer is started so that it outlives MindSuite, except where pkexec asks', async t => {
  const calls = [];
  t.mock.method(childProcess, 'spawn', (file, args, options) => {
    const child = Object.assign(new EventEmitter(), { unref: () => { calls.push('unref'); } });
    calls.push([file, args, options]);
    setImmediate(() => child.emit('exit', 3));
    return child;
  });
  const id = require.resolve('../sister-updates.cjs'), loaded = require.cache[id];
  delete require.cache[id];
  t.after(() => { require.cache[id] = loaded; });
  assert.equal(await require(id).system.start('setup.exe', ['/S']), 3);
  assert.deepEqual(calls, [['setup.exe', ['/S'], { detached: process.platform !== 'linux', stdio: 'ignore', windowsHide: true }], 'unref']);
});

test('without a key of its own it checks the games against the built-in one', async t => {
  const keys = [];
  t.mock.method(crypto, 'verify', (algorithm, data, key) => { keys.push(key); return false; });
  const world = windows(t, { BoardMind: '1.0.0' }, { key: undefined });
  publish(world.web, 'BoardMind', '2.0.0');
  await world.updates.look();
  const der = crypto.createPublicKey(keys[0]).export({ type: 'spki', format: 'der' });
  assert.equal(sha('sha256', der, 'hex'), 'db8904e334fd6af2ea9c46d68aadb50cdbc3762a2722976d8620d4db33d69d35');
});

test('MindSuite looks for no real app while testing, and leaves CalMind\'s tab alone while updating', () => {
  const main = fs.readFileSync(path.join(__dirname, '../main.cjs'), 'utf8');
  assert.match(main, /before: testing \? null : sisterUpdates\(/);
  assert.match(main, /if \(closing \|\| following \|\| updatingOthers \|\| pending\.has\('calmind'\)\) return;/);
  for (const [, file] of main.matchAll(/require\('(\.\/[^']+)'\)/g)) assert.ok(fs.existsSync(path.join(__dirname, '..', file)), file);
});

test('main.cjs builds the other apps\' updater with its own doors, and shows it at work', () => {
  const main = fs.readFileSync(path.join(__dirname, '../main.cjs'), 'utf8');
  const source = /^  function sisterUpdates\(team\) \{[\s\S]*?\r?\n  \}/m.exec(main)[0];
  for (const translated of [false, true]) {
    const bar = [], made = [];
    let followed = 0;
    const stubs = {
      programsFolder: () => path.resolve('programs'),
      createSisterUpdates: options => { made.push(options); return createSisterUpdates(options); },
      system: { run: () => {}, start: () => {} },
      netFetch, net: {}, logUpdate: () => {},
      app: { getPath: name => path.resolve(name), runningUnderARM64Translation: translated },
      window: { isDestroyed: () => false, setProgressBar: value => bar.push(value) },
      followCalMind: async () => { followed++; },
    };
    const built = new Function(...Object.keys(stubs), `let updatingOthers = false;\n${source}\nreturn { sisterUpdates, updating: () => updatingOthers };`)(...Object.values(stubs));
    assert.ok(built.sisterUpdates(TEAM).look);
    assert.equal(made[0].team, TEAM);
    assert.equal(made[0].arch, translated ? 'arm64' : process.arch);
    assert.equal(made[0].work, path.resolve('temp'));
    made[0].busy(true);
    assert.deepEqual([built.updating(), bar, followed], [true, [2], 0]);
    made[0].busy(false);
    assert.deepEqual([built.updating(), bar, followed], [false, [2, -1], 1]);
  }
});
