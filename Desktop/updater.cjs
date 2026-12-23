'use strict';

// The app updates itself from ONE fixed feed: the generic electron-updater provider reads the platform's feed document
// (latest-mac.yml, latest.yml for Windows, latest-linux.yml) from the app's own feed release of the public MindSuite
// repository (`MindSuiteDesktop-updates`, or `CalMindDesktop-updates` for the standalone CalMind app; the tracked
// app-update.yml, packed into the app's resources). The github provider is not used on
// purpose: it follows the repository's "Latest" release, which moves between the suite's apps. macOS updates go through
// update-guard.cjs before Squirrel.Mac; the Windows installer is unsigned by the suite's decision, so Windows and Linux
// updates rest on HTTPS and the SHA-512 in the feed (docs/PUBLISH.md).
//
// Updates are asked for, never pushed: a look shortly after launch and every 12 hours, one prompt per version per launch, a
// download only after "Download", and the restart only after "Restart to Update". Before the download is handed to
// Squirrel.Mac, update-guard.cjs verifies the app inside it.
//
// `before` (MindSuite's sister-updates.cjs; CalMind passes none) is work to do first: the suite's own installed apps,
// today CalMind. Its look() is asked only when there is something to say, its run() only after the person's yes, ahead
// of this app's own download.
//
// One file, two apps: MindSuite Desktop is its origin and the standalone CalMind app carries a byte copy
// (CalMind/apps/desktop/updater.cjs, tools/shared-files.json). `name` is the app's name in what a person reads (MindSuite
// when it is left out).

const { compareVersions, readSignature, verifyUpdateZip } = require('./update-guard.cjs');

const FIRST_CHECK_MS = 20_000;
const CHECK_EVERY_MS = 12 * 60 * 60 * 1000;
const STEP_MS = 15 * 60 * 1000; // timers stop while the computer sleeps, so each step asks the clock whether a check is due

/**
 * Can this copy replace itself? macOS: only a Developer ID signed, packaged install on a supported architecture in a place it can be swapped.
 * Windows: the packaged x64 install the NSIS installer made. Linux: a packaged x64 AppImage or .deb (`kind`, from
 * platform.updaterKind); an unpacked folder does not update.
 */
function updateEligibility({ platform, arch = 'arm64', universalMac = false, packaged, testing, feedOverride, hasFeedFile, bundle, signature, kind = null, name = 'MindSuite' }) {
  const signed = Boolean(signature?.developerId && !signature.adhoc && signature.team && signature.hardened);
  if (testing && !feedOverride) return { ok: false, why: 'Updates are off while testing.' };
  if (!packaged) return { ok: false, why: 'Updates are off in development builds.' };
  if (platform === 'win32' || platform === 'linux') {
    if (arch !== 'x64') return { ok: false, why: `${name} updates itself on x64 Windows and Linux only.` };
    if (!feedOverride && !hasFeedFile) return { ok: false, why: 'This copy has no update feed.' };
    if (platform === 'win32' && kind !== 'nsis') return { ok: false, why: 'Only the installed copy updates itself.' };
    if (platform === 'linux' && kind !== 'appimage' && kind !== 'deb') return { ok: false, why: `Install the AppImage or the .deb to update ${name}.` };
    return { ok: true };
  }
  if (platform !== 'darwin') return { ok: false, why: `${name} does not update itself on this system.` };
  if (arch !== 'arm64' && !(universalMac && arch === 'x64')) return { ok: false, why: `${name} cannot update this Mac architecture.` };
  if (!feedOverride && !hasFeedFile) return { ok: false, why: 'This copy has no update feed.' };
  if (typeof bundle !== 'string' || !bundle.endsWith('.app') || bundle.startsWith('/Volumes/') || bundle.includes('/AppTranslocation/')) {
    return { ok: false, why: `Move ${name} to the Applications folder to update it.` };
  }
  if (!signed) return { ok: false, why: 'Only the Developer ID signed build updates itself.' };
  return { ok: true };
}

/** A loopback feed for tests only; any other address is ignored. */
function loopbackFeed(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ? url.href : null;
  } catch { return null; }
}

/** The feed text electron-builder wrote into the packaged app must be the one fixed https address, nothing else. */
function checkFeedFile(text, expected) {
  const provider = /^provider:\s*(\S+)\s*$/m.exec(text)?.[1];
  const url = /^url:\s*(\S+)\s*$/m.exec(text)?.[1];
  if (provider !== 'generic' || !url || url.replace(/\/+$/, '') !== expected.replace(/\/+$/, '') || !url.startsWith('https://')) {
    throw new Error(`The packaged app's update feed is not ${expected}.`);
  }
}

/**
 * electron-updater's macOS updater with one addition: the downloaded zip is verified BEFORE it is given to Squirrel.Mac.
 * A failure rejects the download, so nothing is staged. (updateDownloaded is the hand-off point of electron-updater 6.8.12,
 * the exact version package.json pins.)
 */
function guardedMacUpdater(MacUpdater, { verify, getRunning, notarized = 'required' }) {
  return class GuardedMacUpdater extends MacUpdater {
    async updateDownloaded(zipFileInfo, event) {
      const announced = this.updateInfoAndProvider?.info?.version;
      await verify(event.downloadedFile, { announced, running: getRunning(), notarized });
      return super.updateDownloaded(zipFileInfo, event);
    }
  };
}

/**
 * The electron-updater instance for this platform. `kind` is platform.updaterKind's answer; `updates` is the
 * electron-updater module (a stand-in in tests); `mac` carries guardedMacUpdater's options.
 */
function platformUpdater(kind, updates, { options, mac, name = 'MindSuite' } = {}) {
  if (kind === 'mac') return new (guardedMacUpdater(updates.MacUpdater, mac))(options);
  const classes = { nsis: 'NsisUpdater', appimage: 'AppImageUpdater', deb: 'DebUpdater' };
  if (!classes[kind]) throw new Error(`This copy of ${name} has no updater.`);
  return new updates[classes[kind]](options);
}

const oneLine = error => String(error?.message ?? error).split('\n')[0].slice(0, 300);

function createUpdater({
  autoUpdater, dialog, getWindow, version, install, log = () => {}, name = 'MindSuite', before = null,
  setTimer = setTimeout, setRepeat = setInterval, clear = clearTimeout, firstCheckMs = FIRST_CHECK_MS, now = Date.now,
}) {
  const putOff = new Set();
  let busy = false, downloading = null, ready = null, report = '', timers = [];

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.disableDifferentialDownload = true;
  autoUpdater.logger = { info: text => log('info', text), warn: text => log('warn', text), error: text => log('error', text), debug: () => {} };
  autoUpdater.on('error', error => log('error', oneLine(error)));
  autoUpdater.on('update-downloaded', info => { ready = info.version; downloading = null; log('info', `downloaded ${info.version}`); });

  const say = (message, detail, buttons = ['OK']) => {
    const options = { type: 'info', message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true };
    const window = getWindow();
    return window && !window.isDestroyed() ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options);
  };

  async function offerRestart(next) {
    const said = report;
    report = ''; // once: by a later press the other apps can have changed
    const { response } = await say(`${name} ${next} is ready`, `${said}Restart to finish updating. Your writing is saved first. Choose Later to keep working; the update stays ready until the next check.`, ['Restart to Update', 'Later']);
    if (response === 0) install();
  }

  async function download(next, others) {
    report = '';
    downloading = (async () => {
      if (others?.run) report = `${await others.run()}\n\n`;
      await autoUpdater.downloadUpdate();
    })();
    try {
      await downloading;
    } catch (error) {
      downloading = null;
      log('error', `download failed: ${oneLine(error)}`);
      await say(`${name} could not download the update`, report + oneLine(error));
      return;
    }
    if (ready) await offerRestart(next);
  }

  async function check({ manual = false } = {}) {
    if (ready) { if (manual) await offerRestart(ready); return; }
    if (downloading) { if (manual) await say('Updating', `${name} will tell you when it finishes.`); return; }
    if (busy) return;
    busy = true;
    try {
      const result = await autoUpdater.checkForUpdates();
      const next = result?.updateInfo?.version;
      const newer = Boolean(result?.isUpdateAvailable && next && compareVersions(next, version) > 0);
      if (!newer) log('info', `up to date at ${version}`);
      if (!manual && (!newer || putOff.has(next))) return;
      const others = before ? await before.look({ first: newer }) : null; // never rejects
      const list = others ? `${others.text}\n\n` : '';
      if (!newer) {
        const { response } = await say(`${name} is up to date`, `You have the latest version, ${version}.${others ? ` ${others.text}` : ''}`, others?.run ? ['Update', 'Later'] : ['OK']);
        if (!others?.run || response !== 0) return;
        downloading = others.run();
        const done = await downloading.finally(() => { downloading = null; });
        await say('App updates', done);
        return;
      }
      const { response } = await say(`${name} ${next} is available`, `You have ${version}. ${list}${others?.run ? `Update now? ${others.one ? 'It installs' : 'They install'} right away. ${name} installs` : 'Download the update now? It installs'} when you restart, and your writing is saved first.`, [others?.run ? 'Update' : 'Download', 'Later']);
      if (response !== 0) { putOff.add(next); return; }
      busy = false;
      await download(next, others);
    } catch (error) {
      log('error', `check failed: ${oneLine(error)}`);
      if (manual) await say(`${name} could not check for updates`, oneLine(error));
    } finally {
      busy = false;
    }
  }

  return {
    check,
    start() {
      let last = now();
      timers = [setTimer(() => { void check(); }, firstCheckMs), setRepeat(() => {
        if (Math.abs(now() - last) < CHECK_EVERY_MS) return;
        last = now();
        void check();
      }, STEP_MS)];
      for (const timer of timers) timer?.unref?.();
    },
    quitAndInstall: (forceRunAfter = true) => autoUpdater.quitAndInstall(false, forceRunAfter),
    dispose() { for (const timer of timers) clear(timer); timers = []; },
  };
}

module.exports = {
  updateEligibility, loopbackFeed, checkFeedFile, guardedMacUpdater, platformUpdater, createUpdater, readSignature, verifyUpdateZip,
  FIRST_CHECK_MS, CHECK_EVERY_MS, STEP_MS,
};
