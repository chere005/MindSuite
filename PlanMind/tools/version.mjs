// PlanMind's version lives in several files that must agree (the lane refuses a release when they do not):
//   package.json, apps/app/package.json, packages/core/package.json, apps/app/app.json (expo.version: what the iOS and Android
//   builds report) and package-lock.json (its root and the two workspace entries, so npm never rewrites it on the next install).
//
//   node tools/version.mjs check     exit 1 naming every file that disagrees with package.json; prints the version
//   node tools/version.mjs bump [--major]   next minor or requested major, plus ios.buildNumber + 1 and android.versionCode
//                                    raised past both its old value and the Tauri shell's code for the new version; prints it
//
// android.versionCode: the APK must update the installed Tauri shell (same package, same release key), whose code Tauri derived as
// major*1000000 + minor*1000 + patch (1.6.0 = 1006000). Android refuses a lower code, so a bump never goes below that formula.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.PLANMIND_VERSION_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKGS = ['package.json', 'apps/app/package.json', 'packages/core/package.json'];
const APP_JSON = 'apps/app/app.json';
const LOCK = 'package-lock.json';
const LOCK_KEYS = ['', 'apps/app', 'packages/core'];
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

const read = (rel) => JSON.parse(readFileSync(path.join(ROOT, rel), 'utf8'));
// Written the way npm and the repo write them: two-space JSON and a final newline.
const write = (rel, json) => writeFileSync(path.join(ROOT, rel), JSON.stringify(json, null, 2) + '\n');
export const tauriCode = (v) => { const [, a, b, c] = SEMVER.exec(v).map(Number); return a * 1000000 + b * 1000 + c; };

/** Every place a version is written, with what it says. */
function places() {
  const out = PKGS.map((rel) => ({ where: rel, value: read(rel).version }));
  out.push({ where: `${APP_JSON} expo.version`, value: read(APP_JSON).expo?.version });
  const lock = read(LOCK);
  out.push({ where: `${LOCK} version`, value: lock.version });
  for (const k of LOCK_KEYS) out.push({ where: `${LOCK} packages["${k}"].version`, value: lock.packages?.[k]?.version });
  return out;
}

export function problems() {
  const want = read('package.json').version;
  const bad = [];
  if (typeof want !== 'string' || !SEMVER.test(want)) bad.push(`package.json version '${want}' is not x.y.z`);
  for (const { where, value } of places()) if (value !== want) bad.push(`${where} is '${value}', package.json says '${want}'`);
  const expo = read(APP_JSON).expo ?? {};
  if (!/^[1-9]\d*$/.test(String(expo.ios?.buildNumber ?? ''))) bad.push(`${APP_JSON} ios.buildNumber '${expo.ios?.buildNumber}' is not a positive whole number`);
  if (!Number.isSafeInteger(expo.android?.versionCode) || expo.android.versionCode < 1) bad.push(`${APP_JSON} android.versionCode '${expo.android?.versionCode}' is not a positive whole number`);
  return { version: want, bad };
}

export function bump({ majorRelease = false } = {}) {
  const { version, bad } = problems();
  if (bad.length) throw new Error(`the version files disagree; nothing was bumped:\n  ${bad.join('\n  ')}`);
  const [, major, minor] = SEMVER.exec(version).map(Number);
  const next = majorRelease ? `${major + 1}.0.0` : `${major}.${minor + 1}.0`;
  for (const rel of PKGS) { const j = read(rel); j.version = next; write(rel, j); }
  // app.json is edited in place (its hand layout kept); each value is replaced exactly once and read back below.
  const app = read(APP_JSON).expo;
  const build = String(Number(app.ios.buildNumber) + 1);
  const code = Math.max(app.android.versionCode + 1, tauriCode(next));
  let text = readFileSync(path.join(ROOT, APP_JSON), 'utf8');
  for (const [re, to] of [[/("version"\s*:\s*)"[^"]*"/g, `$1"${next}"`], [/("buildNumber"\s*:\s*)"[^"]*"/g, `$1"${build}"`], [/("versionCode"\s*:\s*)\d+/g, `$1${code}`]]) {
    if ((text.match(re) ?? []).length !== 1) throw new Error(`${APP_JSON}: expected exactly one ${re.source.split('"')[1]}; nothing was bumped there`);
    text = text.replace(re, to);
  }
  writeFileSync(path.join(ROOT, APP_JSON), text);
  const landed = read(APP_JSON).expo;
  if (landed.ios.buildNumber !== build || landed.android.versionCode !== code) throw new Error(`${APP_JSON}: the build number or version code did not land`);
  const lock = read(LOCK);
  lock.version = next;
  for (const k of LOCK_KEYS) lock.packages[k].version = next;
  write(LOCK, lock);
  const after = problems();
  if (after.bad.length || after.version !== next) throw new Error(`the bump to ${next} did not land everywhere:\n  ${after.bad.join('\n  ')}`);
  return next;
}

const cmd = process.argv[2];
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (cmd === 'check') {
      const { version, bad } = problems();
      if (bad.length) { console.error(`version: the files disagree:\n  ${bad.join('\n  ')}`); process.exitCode = 1; }
      else console.log(version);
    } else if (cmd === 'bump' && (process.argv.length === 3 || (process.argv.length === 4 && process.argv[3] === '--major'))) {
      console.log(bump({ majorRelease: process.argv[3] === '--major' }));
    } else {
      console.error('usage: node tools/version.mjs check|bump [--major]'); process.exitCode = 2;
    }
  } catch (e) { console.error(`version: ${e.message}`); process.exitCode = 1; }
}
