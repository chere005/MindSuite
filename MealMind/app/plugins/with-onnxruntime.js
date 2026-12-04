/**
 * Expo config plugin: the photo reader's ONNX Runtime, made to build here and
 * pinned to the version of the JS package (onnxruntime-react-native).
 *
 * onnxruntime-react-native is autolinked like any React Native library, but
 * its native side as published does not build with this toolchain and does
 * not say which runtime it wants:
 *  - android/build.gradle calls Gradle's internal `VersionNumber`, which
 *    Gradle 9 (React Native 0.86) no longer has, so the whole Android build
 *    fails at configuration ("Could not get unknown property 'VersionNumber'");
 *    the call only guards React Native < 0.71, so it is removed;
 *  - it asks for onnxruntime-android `latest.integration` and the
 *    `onnxruntime-c` pod unversioned: every build could pick up a different
 *    runtime. Both are pinned to the package's own version.
 *
 * The gradle file lives in node_modules, so it is patched at prebuild.
 * On iOS, the checked-in podspec pins Microsoft's NuGet artifact because the
 * CocoaPods release archive is unavailable.
 */
const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');
const iosPod = require('./onnxruntime-c.podspec.json');

function ortPackageDir(projectRoot) {
  return path.dirname(require.resolve('onnxruntime-react-native/package.json', { paths: [projectRoot] }));
}

/** Rewrites onnxruntime-react-native's android/build.gradle; returns the new text. */
function patchGradle(text, version) {
  return text
    .replace(/\n\s*if \(VersionNumber\.parse\(REACT_NATIVE_VERSION\) < VersionNumber\.parse\("0\.71"\)\) \{[^}]*\}\n/, '\n')
    .replace(/(com\.microsoft\.onnxruntime:onnxruntime-android(?:-qnn)?):latest\.integration@aar/g, `$1:${version}@aar`);
}

function iosPodVersion(version) {
  if (iosPod.version !== version) {
    throw new Error(`with-onnxruntime: iOS podspec is ${iosPod.version}, but onnxruntime-react-native is ${version}`);
  }
  return version;
}

function patchPodfile(text, version) {
  iosPodVersion(version);
  const declaration = "  pod 'onnxruntime-c', :podspec => '../plugins/onnxruntime-c.podspec.json'";
  const existing = /^[ \t]*pod ['"]onnxruntime-c['"].*$/m;
  if (existing.test(text)) return text.replace(existing, declaration);

  const pinned = text.replace(/^(target .+ do\n)/m, `$1${declaration}\n`);
  if (pinned === text) throw new Error('with-onnxruntime: no target block in the Podfile');
  return pinned;
}

const withOnnxruntime = (config) => {
  config = withDangerousMod(config, ['android', (cfg) => {
    const dir = ortPackageDir(cfg.modRequest.projectRoot);
    const version = require(path.join(dir, 'package.json')).version;
    const file = path.join(dir, 'android', 'build.gradle');
    const before = fs.readFileSync(file, 'utf8');
    const after = patchGradle(before, version);
    if (after.includes('VersionNumber') || after.includes('onnxruntime-android:latest')) {
      throw new Error('with-onnxruntime: onnxruntime-react-native android/build.gradle changed shape; update app/plugins/with-onnxruntime.js');
    }
    if (after !== before) fs.writeFileSync(file, after);
    return cfg;
  }]);
  config = withDangerousMod(config, ['ios', (cfg) => {
    const version = require(path.join(ortPackageDir(cfg.modRequest.projectRoot), 'package.json')).version;
    const file = path.join(cfg.modRequest.platformProjectRoot, 'Podfile');
    const before = fs.readFileSync(file, 'utf8');
    const after = patchPodfile(before, version);
    if (after !== before) fs.writeFileSync(file, after);
    return cfg;
  }]);
  return config;
};

module.exports = withOnnxruntime;
module.exports.patchGradle = patchGradle;
module.exports.patchPodfile = patchPodfile;
module.exports.iosPodVersion = iosPodVersion;
