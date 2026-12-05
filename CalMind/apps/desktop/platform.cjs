'use strict';

// Everything the CalMind app does differently on macOS, Windows and Linux, as plain functions of the platform, so the same
// checks run on the Mac that develops it (test/platform.test.cjs).

const path = require('node:path');

/**
 * The menu bar. macOS: the app menu holds About, Check for Updates and Quit. Windows and Linux have no app menu, so File
 * holds Quit and Help holds Check for Updates and About. Their Window menu is spelled out: the windowMenu role's Zoom is a
 * macOS action and does nothing there.
 */
function menuTemplate(platform, { appName, updateMenuItem, reloadItem, licenseItems = [] }) {
  const view = { label: 'View', submenu: [reloadItem, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
    { type: 'separator' }, { role: 'togglefullscreen' }] };
  if (platform === 'darwin') {
    return [
      { label: appName, submenu: [
        { role: 'about' }, ...licenseItems, updateMenuItem, { type: 'separator' }, { role: 'services' }, { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' },
      ] },
      { role: 'editMenu' }, view, { role: 'windowMenu' },
    ];
  }
  return [
    { label: 'File', submenu: [{ role: 'quit', label: 'Exit' }] },
    { role: 'editMenu' }, view,
    { label: 'Window', submenu: [{ role: 'minimize' }, { type: 'separator' }, { role: 'close' }] },
    { label: 'Help', submenu: [updateMenuItem, { type: 'separator' }, { role: 'about', label: `About ${appName}` }, ...licenseItems] },
  ];
}

/** The .deb installs CalMind under /opt/CalMind as the dpkg package of package.json's name. */
const DEB_PACKAGE = 'calmind-desktop';
const DEB_ROOT = '/opt/CalMind/';
/** The NSIS installer leaves its uninstaller beside the exe; a win-unpacked or copied folder has none. */
const NSIS_UNINSTALLER = 'Uninstall CalMind.exe';

/**
 * Which electron-updater class runs this copy: 'mac' (Squirrel.Mac behind update-guard.cjs), 'nsis' (the installed
 * Windows copy), 'appimage' or 'deb'. Anything else (an unpacked folder) does not update.
 */
function updaterKind(platform, { env = process.env, execPath = process.execPath, exists = () => false } = {}) {
  if (platform === 'darwin') return 'mac';
  if (platform === 'win32') return exists(path.win32.join(path.win32.dirname(execPath), NSIS_UNINSTALLER)) ? 'nsis' : null;
  if (platform === 'linux') {
    if (env.APPIMAGE) return 'appimage';
    if (execPath.startsWith(DEB_ROOT) && exists(`/var/lib/dpkg/info/${DEB_PACKAGE}.list`)) return 'deb';
  }
  return null;
}

/** An AppImage started with --no-sandbox is relaunched by its updater without arguments: carry the switch over. */
function keepNoSandbox(platform, { argv = process.argv, env = process.env } = {}) {
  if (platform !== 'linux' || !argv.includes('--no-sandbox')) return false;
  env.ELECTRON_DISABLE_SANDBOX = '1';
  return true;
}

module.exports = { menuTemplate, updaterKind, keepNoSandbox, DEB_PACKAGE, DEB_ROOT, NSIS_UNINSTALLER };
