'use strict';

// Everything MindSuite does differently on macOS, Windows and Linux, as plain functions of the platform, so the same
// checks run on the Mac that develops it (test/platform.test.cjs). main.cjs, scrollmind.cjs and notemind.cjs ask here.

const path = require('node:path');

const PLATFORMS = ['darwin', 'win32', 'linux'];

/**
 * The standalone NoteMind a hosted NoteMind starts for a project window of its own. The Windows installer is NSIS,
 * one-click and per user, so it lives under %LOCALAPPDATA%\Programs. NoteMind has no Linux release: null there.
 */
function noteMindExecutable(platform, env = process.env) {
  if (platform === 'darwin') return '/Applications/NoteMind.app/Contents/MacOS/NoteMind';
  if (platform === 'win32' && env.LOCALAPPDATA) return path.win32.join(env.LOCALAPPDATA, 'Programs', 'NoteMind', 'NoteMind.exe');
  return null;
}

/** ScrollMind's pen helper (scroll-pen) is a macOS binary; elsewhere the editor runs without it, as ScrollMind does. */
function scrollPenHelper(platform, root) {
  return platform === 'darwin' ? path.join(root, 'scroll-pen') : null;
}

/** Where the pen helper's Input Monitoring prompt sends people; only macOS has the setting. */
function inputMonitoringSettings(platform) {
  return platform === 'darwin' ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent' : null;
}

/**
 * Split View's shortcut. Ctrl+Alt is AltGr on Windows (and on Linux with many layouts), so Ctrl+Alt+S types a letter
 * there (ś on Polish keyboards) instead of reaching the menu: those systems use Ctrl+\ (split, as in code editors).
 */
function splitAccelerator(platform) {
  return platform === 'darwin' ? 'CmdOrCtrl+Alt+S' : 'Ctrl+\\';
}

/** Ids of the Window menu's Maximize and Restore items on Windows and Linux (main.cjs enables the one that applies). */
const MAXIMIZE_ID = 'window-maximize';
const RESTORE_ID = 'window-restore';

/**
 * The suite menu. macOS: the app menu holds About, Check for Updates and Quit. Windows and Linux have no app menu, so
 * File holds Quit and Help holds Check for Updates and About (the same places NoteMind and ScrollMind use there).
 * Their Window menu is spelled out: the windowMenu role's Zoom is a macOS action and does nothing there.
 */
function menuTemplate(platform, { appName, splitMenuItem, updateMenuItem, reloadItem, licenseItems = [], accountItems = [] }) {
  // The MindSuite account (Sign In to MindSuite…, Sign Out of MindSuite): the app menu on the Mac, File elsewhere.
  const account = accountItems.length ? [...accountItems, { type: 'separator' }] : [];
  const view = { label: 'View', submenu: [splitMenuItem, { type: 'separator' }, reloadItem, { role: 'togglefullscreen' }] };
  if (platform === 'darwin') {
    return [
      { label: appName, submenu: [
        { role: 'about' }, ...licenseItems, updateMenuItem, { type: 'separator' }, ...account, { role: 'services' }, { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' },
      ] },
      { role: 'editMenu' }, view, { role: 'windowMenu' },
    ];
  }
  return [
    { label: 'File', submenu: [...account, { role: 'quit', label: 'Exit' }] },
    { role: 'editMenu' }, view,
    { label: 'Window', submenu: [
      { role: 'minimize' },
      { id: MAXIMIZE_ID, label: 'Maximize', click: (_, window) => window?.maximize() },
      { id: RESTORE_ID, label: 'Restore', enabled: false, click: (_, window) => window?.unmaximize() },
      { type: 'separator' },
      { role: 'close' },
    ] },
    { label: 'Help', submenu: [updateMenuItem, { type: 'separator' }, { role: 'about', label: `About ${appName}` }, ...licenseItems] },
  ];
}

/** The electron-updater feed document each platform reads from the fixed feed release. */
function feedFile(platform) {
  return { darwin: 'latest-mac.yml', win32: 'latest.yml', linux: 'latest-linux.yml' }[platform] ?? null;
}

/** The .deb installs MindSuite under /opt/MindSuite as the dpkg package of Desktop/package.json's name. */
const DEB_PACKAGE = 'mindsuite-desktop';
const DEB_ROOT = '/opt/MindSuite/';
/** Is this the copy the .deb installed? dpkg lists the package and the running executable is inside its folder. */
function isDebInstall(execPath, exists) {
  return execPath.startsWith(DEB_ROOT) && exists(`/var/lib/dpkg/info/${DEB_PACKAGE}.list`);
}

/** The NSIS installer leaves its uninstaller beside the exe; a win-unpacked or copied folder has none. */
const NSIS_UNINSTALLER = 'Uninstall MindSuite.exe';
function isNsisInstall(execPath, exists) {
  return exists(path.win32.join(path.win32.dirname(execPath), NSIS_UNINSTALLER));
}

/**
 * An AppImage that had to start with --no-sandbox (Ubuntu 24.04 restricts unprivileged user namespaces) is relaunched
 * by AppImageUpdater with no arguments but this process's environment, so carry the switch over as Electron's
 * ELECTRON_DISABLE_SANDBOX. Returns whether it did.
 */
function keepNoSandbox(platform, { argv = process.argv, env = process.env } = {}) {
  if (platform !== 'linux' || !argv.includes('--no-sandbox')) return false;
  env.ELECTRON_DISABLE_SANDBOX = '1';
  return true;
}

/**
 * Which electron-updater class runs this copy: 'mac' (Squirrel.Mac behind update-guard.cjs), 'nsis' (the copy the
 * Windows installer put down, with its uninstaller beside it), 'appimage' (an AppImage: $APPIMAGE is set by its runtime) or 'deb' (the .deb's copy; electron-builder writes
 * no resources/package-type into it, so dpkg's own record decides). Anything else (an unpacked folder) does not update.
 */
function updaterKind(platform, { env = process.env, execPath = process.execPath, exists = () => false } = {}) {
  if (platform === 'darwin') return 'mac';
  if (platform === 'win32') return isNsisInstall(execPath, exists) ? 'nsis' : null;
  if (platform === 'linux') {
    if (env.APPIMAGE) return 'appimage';
    if (isDebInstall(execPath, exists)) return 'deb';
  }
  return null;
}

module.exports = { PLATFORMS, MAXIMIZE_ID, RESTORE_ID, splitAccelerator, DEB_PACKAGE, DEB_ROOT, NSIS_UNINSTALLER, isDebInstall, isNsisInstall, keepNoSandbox, noteMindExecutable, scrollPenHelper, inputMonitoringSettings, menuTemplate, feedFile, updaterKind };
