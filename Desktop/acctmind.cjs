'use strict';

// AcctMind's native half inside MindSuite: what its retired Tauri shell's Rust did, and nothing more.
//
// 1. The four iCloud commands (icloud_read, icloud_write, icloud_available, icloud_status). They move one opaque string
//    between the page and ONE fixed file, ~/Library/Mobile Documents/iCloud~com~seancheren~acctmind/Documents/store.json,
//    which the phone app shares. No path ever comes from the page. Off macOS there is no such file (every command answers
//    "none", as the Tauri shell did). The container is never created here: the system registers it when the phone app
//    first runs, and a folder of that name made by anything else is never synced. `Documents` inside it is ours to make.
//    Writes go to a neighbour and are renamed, so a reader never sees half a ledger, and only over the text the page
//    read (`base`): when another device's has arrived since, the answer is 'moved' and the page merges again. A file
//    that is there but cannot be read is an error, never "no file", and is never written over: a page from before
//    December 2026 takes the error for "no file" and publishes, so the refusal is here as well as in the page.
// 2. The one-time handoff from the standalone app: its final release writes its ledger to <userData>/handoff/acctmind.json
//    (the same folder on every platform: ~/Library/Application Support/MindSuite, %APPDATA%\MindSuite, ~/.config/MindSuite).
//    MindSuite's AcctMind takes it only while it has no ledger of its own, then renames it *.imported (kept, never deleted).
//
// The page reaches these through acctmind-preload.cjs, as window.__TAURI__.core.invoke (the one bridge the bundle knows).
// Only the AcctMind view's own main frame, on its own local address, is answered.

const { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, lstatSync, writeFileSync } = require('node:fs');
const { basename, dirname, join } = require('node:path');

const CONTAINER = 'iCloud~com~seancheren~acctmind';
const STORE_KEY = 'acctmind.store.v1';
const PAGE = 'https://seancheren.com/AcctMind/';
// What bytes that are not UTF-8 are read as: no ledger, so the page calls the file damaged. Decoded leniently they could
// pass for a ledger with letters swapped, and be published as one.
const NOT_TEXT = '\uFFFD';

function storePath({ platform = process.platform, home } = {}) {
  if (platform !== 'darwin' || !home) return null;
  return join(home, 'Library/Mobile Documents', CONTAINER, 'Documents/store.json');
}

/** Older macOS keeps a file it has not downloaded as `.store.json.icloud`, with nothing at its own path. */
const notDownloaded = path => existsSync(join(dirname(path), `.${basename(path)}.icloud`));

/** The file's text, or null when there is no file. Throws when there is one that cannot be read. */
function readShared(path) {
  let bytes;
  try { bytes = readFileSync(path); } catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`the shared file could not be read (${error.code || error.message})`);
    if (notDownloaded(path)) throw new Error('the shared file is not downloaded');
    return null;
  }
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return NOT_TEXT; }
}

function commands(path) {
  const container = path ? dirname(dirname(path)) : null;
  return {
    icloud_read() {
      return path ? readShared(path) : null;
    },
    /**
     * `replace`: the person confirmed writing over a file that is not text. `base`: what the page read, null for no
     * file; a page from before December 2026 sends none, and nothing is compared.
     */
    icloud_write(value, replace, base) {
      if (!path || typeof value !== 'string') return false;
      try { if (!statSync(container).isDirectory()) return false; } catch { return false; }
      const temp = join(dirname(path), 'store.json.writing');
      try {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(temp, value);
        // Last, with nothing but the rename after it: iCloud can put another device's file here at any moment.
        const now = readShared(path);
        const refused = base !== undefined && now !== base ? 'moved' : now === NOT_TEXT && replace !== true ? false : null;
        if (refused === null) { renameSync(temp, path); return true; }
        rmSync(temp, { force: true });
        return refused;
      } catch {
        try { rmSync(temp, { force: true }); } catch { /* nothing left to tidy */ }
        return false;
      }
    },
    icloud_available() {
      if (!container) return false;
      try { return statSync(container).isDirectory(); } catch { return false; }
    },
    icloud_status() {
      if (!path) return 'not macOS';
      let info;
      try { info = lstatSync(container); } catch (error) { return `container unavailable: ${error.message}`; }
      if (!info.isDirectory()) return 'container path is not a directory';
      try { readdirSync(container); } catch (error) { return `container present but unreadable: ${error.message}`; }
      return `container readable; file ${existsSync(path) ? 'present' : notDownloaded(path) ? 'not downloaded' : 'absent'}`;
    },
  };
}

function handoff(userData) {
  const file = join(userData, 'handoff', 'acctmind.json');
  return {
    file,
    /** The standalone app's ledger, or null when there is none waiting. */
    read() {
      try {
        const value = JSON.parse(readFileSync(file, 'utf8'));
        return value && value.key === STORE_KEY && typeof value.value === 'string' ? value.value : null;
      } catch { return null; }
    },
    done() {
      try { if (existsSync(file)) renameSync(file, file.replace(/\.json$/, `.${Date.now()}.imported`)); } catch { /* asked again next time */ }
    },
  };
}

function isAcctMindPage(event, contents) {
  return contents && !contents.isDestroyed() && event.sender === contents && event.senderFrame === contents.mainFrame
    && typeof event.senderFrame?.url === 'string' && event.senderFrame.url.startsWith(PAGE);
}

/** Answer the AcctMind view's bridge. `view()` is its WebContents (or null while it is closed). */
function installAcctMind(ipcMain, { view, home, userData, platform = process.platform }) {
  const run = commands(storePath({ platform, home }));
  const waiting = handoff(userData);
  for (const name of Object.keys(run)) {
    ipcMain.handle('acctmind:' + name, (event, value, replace, base) => {
      if (!isAcctMindPage(event, view())) throw new Error('This action is unavailable.');
      return run[name](value, replace, base);
    });
  }
  ipcMain.on('acctmind:handoff', event => {
    event.returnValue = isAcctMindPage(event, view()) ? waiting.read() : null;
  });
  ipcMain.on('acctmind:handoff-done', event => { if (isAcctMindPage(event, view())) waiting.done(); });
}

module.exports = { CONTAINER, STORE_KEY, storePath, commands, handoff, installAcctMind };
