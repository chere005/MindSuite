'use strict';

const { execFileSync } = require('node:child_process');
const { copyFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');

module.exports = function afterPack({ arch, appOutDir, electronPlatformName, packager }) {
  // electron-builder invokes afterPack on each thin staging bundle and again after merging them.
  if (electronPlatformName !== 'darwin' || arch !== require('electron-builder').Arch.universal) return;

  const appContents = join(appOutDir, packager.appInfo.productFilename + '.app', 'Contents');
  const bundleName = packager.platformSpecificBuildOptions.extendInfo.NSDockTilePlugIn;
  const plugin = join(appContents, 'PlugIns', bundleName);
  const contents = join(plugin, 'Contents');
  const source = join(__dirname, '..', 'macos');
  const minimum = execFileSync('/usr/libexec/PlistBuddy', [
    '-c', 'Print :LSMinimumSystemVersion', join(appContents, 'Info.plist'),
  ], { encoding: 'utf8' }).trim();
  const executable = join(contents, 'MacOS', 'CalMindDockTile');

  mkdirSync(join(contents, 'MacOS'), { recursive: true });
  copyFileSync(join(source, 'DockTile-Info.plist'), join(contents, 'Info.plist'));
  execFileSync('xcrun', [
    '--sdk', 'macosx', 'clang', '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=' + minimum, '-fobjc-arc',
    '-bundle', '-framework', 'AppKit', '-framework', 'CoreText', join(source, 'CalMindDockTile.m'), '-o', executable,
  ], { stdio: 'inherit' });
  // electron-builder skips Contents/PlugIns. The release signer replaces this signature.
  execFileSync('codesign', ['--force', '--sign', '-', plugin], { stdio: 'inherit' });
};
