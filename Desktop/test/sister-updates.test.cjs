'use strict';

// The suite apps' updates, with temporary folders for the program folders, a fetch that throws on any address it was not
// given, and recorded commands: nothing here reaches the network, this computer's registry or an installed app.
// CalMind is the one real entry; where a list of two is needed, the test gives a made-up SideMind as the second.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { SISTERS, createSisterUpdates, netFetch, programsFolder } = require('../sister-updates.cjs');

const GH = 'https://github.com/chere005/';
const CALMIND = `${GH}MindSuite/releases/download/CalMindDesktop-updates/`;
const TEAM = 'ABCDE12345';
const sha = (algorithm, data, encoding) => crypto.createHash(algorithm).update(data).digest(encoding);

// A made-up second app with its own installer and feed, as another suite app would be added.
const SIDE = 'https://example.test/sidemind/';
const sideFeed = document => async (get, file) => {
  const { version, size, sha512 } = JSON.parse(await get(SIDE + document));
  return { version, url: SIDE + file(version), size, sha512 };
};
const SIDEMIND = {
  name: 'SideMind', page: SIDE,
  win32: { folder: 'sidemind', key: 'sidemind-key', args: ['/S'], file: v => `SideMind-${v}-setup.exe`, feed: sideFeed('win.json') },
  darwin: { id: 'com.example.sidemind', file: v => `SideMind-${v}.zip`, feed: sideFeed('mac.json') },
};
const BOTH = [...SISTERS, SIDEMIND];
const spec = name => BOTH.find(sister => sister.name === name);
const temporary = t => {
  const folder = fs.mkdtempSync(path.join(tmpdir(), 'sister-test-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
};

const yml = (version, name, data, { size = data.length, hash = sha('sha512', data, 'base64') } = {}) =>
  `version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${hash}\n    size: ${size}\npath: ${name}\nsha512: ${hash}\n`;

/** Publish a release of an app for Windows into `web` (address -> bytes). */
function publish(web, name, version, data = Buffer.from(`setup of ${name} ${version}`), changes = {}) {
  const file = spec(name).win32.file(version);
  if (name === 'CalMind') {
    web.set(`${CALMIND}latest.yml`, yml(version, changes.name ?? file, data, changes));
    web.set(CALMIND + file, changes.served ?? data);
  } else {
    web.set(`${SIDE}win.json`, JSON.stringify({ version, size: data.length, sha512: sha('sha512', data, 'base64') }));
    web.set(SIDE + file, changes.served ?? data);
  }
  return data;
}

function fakeFetch(web, asked = []) {
  return async url => {
    asked.push(url);
    if (!web.has(url)) throw new Error(`unexpected address ${url}`);
    const answer = web.get(url);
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
      const name = BOTH.find(sister => path.basename(file).startsWith(sister.name)).name;
      started.push({ name, file, args, bytes: fs.readFileSync(file) });
      const version = /\d+\.\d+\.\d+/.exec(path.basename(file))[0];
      if (setup) return setup({ name, version, put, world });
      put(name, version);
      return 0;
    },
  };
  world.updates = createSisterUpdates({
    platform: 'win32', programs, work, fetch: fakeFetch(web, asked), run: world.run, start: world.start, busy,
    env: {}, limits: { pollMs: 1, verifyMs: 5, installMs: 40, feedMs: 100, idleMs: 40 }, ...options,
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

test('the list holds the suite\'s own apps that are installed separately, today CalMind alone', () => {
  assert.deepEqual(SISTERS.map(sister => sister.name), ['CalMind']);
  assert.deepEqual(Object.keys(SISTERS[0]), ['name', 'page', 'win32', 'darwin', 'linux']);
});

test('CalMind\'s entry names what CalMind\'s own build installs and publishes', () => {
  const pkg = require('../../CalMind/apps/desktop/package.json');
  const { zipName } = require('../../CalMind/apps/desktop/tools/release-lib.cjs');
  const [{ name, win32, darwin, linux }] = SISTERS;
  const artifact = (pattern, ext) => pattern.replace('${version}', '1.2.3').replace('${ext}', ext);
  // electron-builder's uninstall key: the UUID v5 of the appId in its own namespace
  const hash = sha('sha1', Buffer.concat([Buffer.from('50e065bc313411e69bab38c9862bdaf3', 'hex'), Buffer.from(pkg.build.appId)]));
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const key = hash.toString('hex', 0, 16).replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
  assert.equal(name, pkg.productName, 'the .exe and the .app');
  assert.deepEqual([win32.folder, win32.key, win32.file('1.2.3')], [pkg.name, key, artifact(pkg.build.win.artifactName, 'exe')]);
  assert.deepEqual([darwin.id, darwin.file('1.2.3')], [pkg.build.appId, zipName('1.2.3')]);
  assert.deepEqual([linux.pkg, linux.folder, linux.command, linux.file('1.2.3')],
    [pkg.name, pkg.productName, pkg.build.linux.executableName, artifact(pkg.build.deb.artifactName, 'deb')]);
});

test('nothing installed, or nothing newer, is nothing to say', async t => {
  const none = windows(t, {});
  assert.equal(await none.updates.look({ first: true }), null);
  assert.deepEqual(none.asked, [], 'an app that is not installed has no feed read');
  const same = windows(t, { CalMind: '4.4.0' });
  publish(same.web, 'CalMind', '4.3.0');
  assert.equal(await same.updates.look({ first: true }), null);
  publish(same.web, 'CalMind', '4.4.0');
  assert.equal(await same.updates.look({ first: true }), null);
});

test('CalMind is found in its feed, updated with its own switches, and the checked file is run', async t => {
  const calls = [];
  const world = windows(t, { CalMind: '1.0.0' }, { busy: on => calls.push(on) });
  const data = publish(world.web, 'CalMind', '2.0.0');
  const found = await world.updates.look({ first: true });
  assert.equal(found.text, 'This app is updated first:\nCalMind 1.0.0 → 2.0.0');
  assert.equal(found.one, true);
  assert.equal((await world.updates.look()).text, 'This app has an update:\nCalMind 1.0.0 → 2.0.0');
  assert.equal(await found.run(), 'CalMind is now 2.0.0.');
  assert.deepEqual(world.started.map(entry => [entry.name, entry.args]), [['CalMind', ['--updated', '/S']]]);
  assert.deepEqual(world.started[0].bytes, data);
  assert.equal(path.basename(world.started[0].file), 'CalMind-2.0.0-x64-setup.exe');
  assert.deepEqual(calls, [true, false]);
  assert.deepEqual(fs.readdirSync(world.work), [], 'the download is removed');
  assert.ok(world.asked.every(url => url.startsWith(CALMIND)));
});

test('a longer list is updated one after another, each with its own feed and switches', async t => {
  const calls = [];
  const world = windows(t, { CalMind: '1.0.0', SideMind: '1.0.0' }, { apps: BOTH, busy: on => calls.push(on) });
  publish(world.web, 'CalMind', '2.0.0');
  publish(world.web, 'SideMind', '2.0.0');
  const found = await world.updates.look({ first: true });
  assert.equal(found.text, 'These apps are updated first:\nCalMind 1.0.0 → 2.0.0\nSideMind 1.0.0 → 2.0.0');
  assert.equal(found.one, false);
  assert.match((await world.updates.look()).text, /^These apps have an update:\n/);
  assert.equal(await found.run(), 'CalMind is now 2.0.0.\nSideMind is now 2.0.0.');
  assert.deepEqual(world.started.map(entry => [entry.name, entry.args]), [['CalMind', ['--updated', '/S']], ['SideMind', ['/S']]]);
  assert.deepEqual(calls, [true, false]);
});

test('a feed that is offline, refused or wrong names that app and the rest goes on', async t => {
  const good = Buffer.from('x');
  const feed = `${CALMIND}latest.yml`;
  const cases = {
    'another file name': web => publish(web, 'CalMind', '2.0.0', good, { name: 'other.exe' }),
    'no hash': web => publish(web, 'CalMind', '2.0.0', good, { hash: '' }),
    'no size': web => publish(web, 'CalMind', '2.0.0', good, { size: 0 }),
    'no plain version': web => publish(web, 'CalMind', '2.0.0-beta.1'),
    'rate limited': web => web.set(feed, 403),
    offline: () => {},
    'no answer': web => web.set(feed, () => new Promise(() => {})),
  };
  for (const [what, spoil] of Object.entries(cases)) {
    const world = windows(t, { CalMind: '1.0.0' });
    spoil(world.web);
    const found = await world.updates.look();
    assert.deepEqual(found, { text: 'CalMind could not be checked, so it stays at 1.0.0.' }, what);
  }
  const world = windows(t, { CalMind: '1.0.0', SideMind: '1.0.0' }, { apps: BOTH });
  publish(world.web, 'SideMind', '2.0.0');
  const found = await world.updates.look();
  assert.equal(found.text, 'This app has an update:\nSideMind 1.0.0 → 2.0.0\nCalMind could not be checked, so it stays at 1.0.0.');
  assert.equal(await found.run(), 'SideMind is now 2.0.0.');
});

test('an open app is named and left alone, whether it was open at the look or opened meanwhile', async t => {
  const world = windows(t, { CalMind: '3.5.0' });
  publish(world.web, 'CalMind', '3.6.0');
  world.running.add('CalMind');
  const found = await world.updates.look({ first: true });
  assert.match(found.text, /CalMind 3\.5\.0 → 3\.6\.0 \(open: quit it now, or it is skipped\)/);
  const skipped = 'CalMind is open, so it stays at 3.5.0. It offers the update itself while it is open.';
  const before = world.asked.length;
  assert.equal(await found.run(), skipped);
  assert.equal(world.asked.length, before, 'not even downloaded');

  // opened during the download
  const late = windows(t, { CalMind: '3.5.0' });
  const data = publish(late.web, 'CalMind', '3.6.0');
  late.web.set(CALMIND + spec('CalMind').win32.file('3.6.0'), () => {
    late.running.add('calmind');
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
      platform: 'win32', programs: path.join(world.work, '../Programs'), work: world.work, fetch: fakeFetch(world.web),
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
    const world = windows(t, { CalMind: '1.0.0', SideMind: '1.0.0' }, { apps: BOTH });
    publish(world.web, 'CalMind', '2.0.0', data, { served });
    publish(world.web, 'SideMind', '2.0.0');
    assert.equal(await (await world.updates.look()).run(),
      `CalMind could not be updated and stays at 1.0.0: ${why}.\nSideMind is now 2.0.0.`);
    assert.deepEqual(world.started.map(entry => entry.name), ['SideMind']);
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
  const world = windows(t, { CalMind: '1.0.0', SideMind: '1.0.0' }, { apps: BOTH });
  publish(world.web, 'CalMind', '2.0.0');
  publish(world.web, 'SideMind', '2.0.0');
  const found = await world.updates.look();
  world.put('CalMind', '2.0.0');
  world.remove('SideMind');
  assert.equal(await found.run(), 'CalMind is now 2.0.0.\nSideMind is no longer installed.');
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
  const world = windows(t, { CalMind: '1.0.0' }, { setup: () => new Promise(resolve => { end = resolve; }) });
  publish(world.web, 'CalMind', '2.0.0');
  const still = 'CalMind\'s installer is still working. Check CalMind later.';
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

  const apple = mac(t, { CalMind: '3.5.0' });
  const unpacked = leftovers(apple.programs, '.mindsuite-update-');
  await apple.updates.look();
  assert.deepEqual([unpacked.old, unpacked.fresh].map(folder => fs.existsSync(folder)), [false, true]);
});

test('Linux installs CalMind\'s .deb through pkexec, and says when the password was not given', async t => {
  for (const code of [0, 126, 127]) {
    const root = temporary(t), web = new Map(), started = [];
    const data = Buffer.from('deb'), name = 'CalMind-4.4.0-amd64.deb';
    web.set(`${CALMIND}latest-linux.yml`, yml('4.4.0', name, data));
    web.set(CALMIND + name, data);
    let version = '4.3.0';
    const updates = createSisterUpdates({
      platform: 'linux', programs: '/opt', work: root, fetch: fakeFetch(web), limits: { pollMs: 1, verifyMs: 5 },
      run: async file => (file.endsWith('dpkg-query') ? { stdout: `install ok installed|${version}` } : { stdout: '/sbin/init\n' }),
      start: async (file, args) => { started.push([file, args.slice(0, 2), path.basename(args[2])]); if (!code) version = '4.4.0'; return code; },
    });
    assert.equal(await (await updates.look()).run(),
      code ? 'CalMind could not be updated and stays at 4.3.0: the password was not accepted.' : 'CalMind is now 4.4.0.');
    assert.deepEqual(started, [['/usr/bin/pkexec', ['/usr/bin/dpkg', '-i'], name]]);
  }

  // open, or nothing to tell by: named, and no installer is started
  for (const stdout of [`/sbin/init\n${path.join('/opt', 'CalMind', 'calmind')} --x\n`, '/sbin/init\ncalmind\n', `/sbin/init\n${path.join('/opt', 'CalMind', 'chrome_crashpad_handler')}\n`, '']) {
    const root = temporary(t), web = new Map(), started = [];
    const data = Buffer.from('deb'), name = 'CalMind-4.4.0-amd64.deb';
    web.set(`${CALMIND}latest-linux.yml`, yml('4.4.0', name, data));
    web.set(CALMIND + name, data);
    const updates = createSisterUpdates({
      platform: 'linux', programs: '/opt', work: root, fetch: fakeFetch(web), limits: { pollMs: 1, verifyMs: 5 },
      run: async file => (file.endsWith('dpkg-query') ? { stdout: 'install ok installed|4.3.0' } : { stdout }),
      start: async file => { started.push(file); return 0; },
    });
    assert.match(await (await updates.look()).run(), /^CalMind is open, so it stays at 4\.3\.0\./, JSON.stringify(stdout));
    assert.deepEqual(started, []);
  }
});

test('a package that dpkg lists as removed but configured is not installed', async t => {
  const asked = [];
  const updates = createSisterUpdates({
    platform: 'linux', programs: '/opt', work: temporary(t), fetch: fakeFetch(new Map(), asked),
    run: async () => ({ stdout: 'deinstall ok config-files|4.3.0' }), start: async () => 0,
  });
  assert.equal(await updates.look(), null);
  assert.deepEqual(asked, []);
});

test('a file address that is not https is never fetched', async t => {
  const address = 'http://example.test/sidemind/SideMind-2.0.0-setup.exe';
  const data = Buffer.from('setup');
  const feed = async () => ({ version: '2.0.0', url: address, size: data.length, sha512: sha('sha512', data, 'base64') });
  const world = windows(t, { SideMind: '1.0.0' }, { apps: [{ ...SIDEMIND, win32: { ...SIDEMIND.win32, feed } }] });
  world.web.set(address, data);
  assert.equal(await (await world.updates.look()).run(), 'SideMind could not be updated and stays at 1.0.0: the address is not https.');
  assert.deepEqual([world.asked, world.started], [[], []]);
});

test('a feed over the size limit is not read', async t => {
  const world = windows(t, { CalMind: '1.0.0' }, { limits: { feedMs: 5000 } });
  publish(world.web, 'CalMind', '2.0.0');
  const feed = `${CALMIND}latest.yml`;
  world.web.set(feed, world.web.get(feed) + '#'.repeat(8 << 20));
  assert.deepEqual(await world.updates.look(), { text: 'CalMind could not be checked, so it stays at 1.0.0.' });
});

test('a look whose feed and log both throw still answers', async t => {
  const said = [];
  const log = level => { said.push(level); if (level === 'warn') throw new Error('the log is closed'); };
  const world = windows(t, { CalMind: '1.0.0' }, { log }); // no feed is published
  assert.equal(await world.updates.look(), null);
  assert.deepEqual(said, ['warn', 'error']);
});

/** A Mac: apps are folders holding a note of their id, team and version. */
function mac(t, installed, options = {}) {
  const root = temporary(t), programs = path.join(root, 'Applications'), work = path.join(root, 'work');
  fs.mkdirSync(programs);
  fs.mkdirSync(work);
  const web = new Map(), running = [], started = [], zips = new Map();
  const note = app => JSON.parse(fs.readFileSync(path.join(app, 'note.json'), 'utf8'));
  const put = (name, version, changes = {}, folder = programs) => {
    const app = path.join(folder, `${name}.app`);
    fs.mkdirSync(app, { recursive: true });
    fs.writeFileSync(path.join(app, 'note.json'), JSON.stringify({ id: spec(name).darwin.id, team: TEAM, version, ...changes }));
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
    if (file.endsWith('defaults')) return { stdout: `${note(path.dirname(path.dirname(args[1]))).version}\n` };
    if (file.endsWith('spctl')) return { stdout: '', stderr: 'source=Notarized Developer ID' };
    if (file.endsWith('ps')) return { stdout: running.listed ?? ['/sbin/launchd', ...running].join('\n') };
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
    const data = Buffer.from(`${name} ${version} zip`), file = spec(name).darwin.file(version);
    zips.set(data.toString(), [name, version, changes]);
    if (name === 'CalMind') {
      web.set(`${CALMIND}latest-mac.yml`, yml(version, file, data));
      web.set(CALMIND + file, data);
    } else {
      web.set(`${SIDE}mac.json`, JSON.stringify({ version, size: data.length, sha512: sha('sha512', data, 'base64') }));
      web.set(SIDE + file, data);
    }
  };
  const updates = createSisterUpdates({
    platform: 'darwin', programs, work, team: TEAM, fetch: fakeFetch(web), run,
    start: async (file, args) => { started.push([file, args]); throw new Error('the Mac runs no installer'); },
    limits: { pollMs: 1, verifyMs: 5 }, ...options,
  });
  const version = name => note(path.join(programs, `${name}.app`)).version;
  return { updates, release, put, programs, web, running, started, version, left: () => fs.readdirSync(programs).sort() };
}

test('the Mac swaps a checked app in and leaves nothing beside it', async t => {
  const world = mac(t, { CalMind: '3.5.0' });
  world.release('CalMind', '3.6.0');
  assert.equal(await (await world.updates.look()).run(), 'CalMind is now 3.6.0.');
  assert.equal(world.version('CalMind'), '3.6.0');
  assert.deepEqual(world.left(), ['CalMind.app']);

  const two = mac(t, { CalMind: '3.5.0', SideMind: '3.1.0' }, { apps: BOTH });
  two.release('CalMind', '3.6.0');
  two.release('SideMind', '3.2.0');
  assert.equal(await (await two.updates.look()).run(), 'CalMind is now 3.6.0.\nSideMind is now 3.2.0.');
  assert.deepEqual(two.left(), ['CalMind.app', 'SideMind.app']);
  assert.deepEqual([...world.started, ...two.started], []);
});

test('the Mac refuses another app or team, and an open app', async t => {
  for (const [changes, why] of [
    [{ id: 'com.example.other' }, 'the downloaded app is not CalMind'],
    [{ team: 'ZZZZZ99999' }, 'signed by a different team'],
  ]) {
    const world = mac(t, { CalMind: '3.5.0' });
    world.release('CalMind', '3.6.0', changes);
    assert.match(await (await world.updates.look()).run(), new RegExp(`stays at 3\\.5\\.0.*${why}`, 'i'));
    assert.equal(world.version('CalMind'), '3.5.0');
    assert.deepEqual(world.left(), ['CalMind.app']);
  }
  const world = mac(t, { CalMind: '3.5.0' });
  world.release('CalMind', '3.6.0');
  world.running.push(path.join(world.programs, 'CalMind.app', 'Contents', 'MacOS', 'CalMind'));
  assert.match(await (await world.updates.look()).run(), /^CalMind is open/);
  // a process list that comes back empty tells nothing
  const silent = mac(t, { CalMind: '3.5.0' }, {});
  silent.release('CalMind', '3.6.0');
  silent.running.listed = '';
  assert.match(await (await silent.updates.look()).run(), /^CalMind is open/);
  assert.equal(silent.version('CalMind'), '3.5.0');
  // a quarantined app that macOS runs from elsewhere, and the data volume's own name for the folder
  for (const from of ['/private/var/folders/ab/cd/X/AppTranslocation/0F1E/d', '/System/Volumes/Data/Applications']) {
    world.running.splice(0, 1, path.join(from, 'CalMind.app', 'Contents', 'MacOS', 'CalMind'));
    const found = await world.updates.look();
    assert.match(found.text, /\(open: quit it now/, from);
    assert.match(await found.run(), /^CalMind is open/, from);
    assert.equal(world.version('CalMind'), '3.5.0');
  }
  const foreign = mac(t, {});
  foreign.put('CalMind', '3.5.0', { team: 'ZZZZZ99999' });
  assert.equal(await foreign.updates.look(), null, 'a copy another team signed is not ours to replace');
});

test('a Mac swap that fails puts the old copy back, and so does the look after a power cut', async t => {
  const world = mac(t, { CalMind: '3.1.0' });
  world.release('CalMind', '3.2.0');
  const found = await world.updates.look();
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (from.includes('.mindsuite-update-')) throw new Error('operation not permitted');
    rename(from, to);
  });
  assert.equal(await found.run(), 'CalMind could not be updated and stays at 3.1.0: operation not permitted.');
  t.mock.restoreAll();
  assert.deepEqual(world.left(), ['CalMind.app']);
  assert.equal(world.version('CalMind'), '3.1.0');
  fs.renameSync(path.join(world.programs, 'CalMind.app'), path.join(world.programs, '.CalMind.app.mindsuite-old'));
  await world.updates.look();
  assert.deepEqual(world.left(), ['CalMind.app']);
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

test('MindSuite looks for no real app while testing, and leaves CalMind\'s tab alone while updating', () => {
  const main = fs.readFileSync(path.join(__dirname, '../main.cjs'), 'utf8');
  assert.match(main, /before: testing \? null : sisterUpdates\(/);
  assert.match(main, /if \(closing \|\| following \|\| updatingOthers \|\| pending\.has\('calmind'\)\) return;/);
  for (const [, file] of main.matchAll(/require\('(\.\/[^']+)'\)/g)) assert.ok(fs.existsSync(path.join(__dirname, '..', file)), file);
});

test('main.cjs builds the suite apps\' updater with its own doors, and shows it at work', () => {
  const main = fs.readFileSync(path.join(__dirname, '../main.cjs'), 'utf8');
  const source = /^  function sisterUpdates\(team\) \{[\s\S]*?\r?\n  \}/m.exec(main)[0];
  const bar = [], made = [];
  let followed = 0;
  const stubs = {
    programsFolder: () => path.resolve('programs'),
    createSisterUpdates: options => { made.push(options); return createSisterUpdates(options); },
    system: { run: () => {}, start: () => {} },
    netFetch, net: {}, logUpdate: () => {},
    app: { getPath: name => path.resolve(name) },
    window: { isDestroyed: () => false, setProgressBar: value => bar.push(value) },
    followCalMind: async () => { followed++; },
  };
  const built = new Function(...Object.keys(stubs), `let updatingOthers = false;\n${source}\nreturn { sisterUpdates, updating: () => updatingOthers };`)(...Object.values(stubs));
  assert.ok(built.sisterUpdates(TEAM).look);
  assert.equal(made[0].team, TEAM);
  assert.equal(made[0].apps, undefined, 'the app takes the module\'s own list');
  assert.equal(made[0].work, path.resolve('temp'));
  made[0].busy(true);
  assert.deepEqual([built.updating(), bar, followed], [true, [2], 0]);
  made[0].busy(false);
  assert.deepEqual([built.updating(), bar, followed], [false, [2, -1], 1]);
});
