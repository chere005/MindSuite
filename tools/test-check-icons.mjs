import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { APPS, ICO_SIZES, ICO_TARGETS, ICON_TARGETS, SCENARIOS, fitToPixels, flatten, iconSet, parseMark, drawMark, renderIco, renderIcon } from './make-app-icons.mjs';
import { spawnSync } from 'node:child_process';
import { SUITE_ROOT, expoConfigProblems, icoProblems, repoProblems, MONOGRAMS, MARKS, STANDARD_M, DESKTOP_ICONS, IOS_ICONS, ADAPTIVE_FOREGROUNDS, staleRasters, scenarioProblems, decodeIco, decodePng, desktopIcons, iconProblems, monogramProblems, mobileProblems, iosIcons, adaptiveForegrounds, opaqueRgbPng } from './check-icons.mjs';

function scratch(t) {
  const root = mkdtempSync(join(tmpdir(), 'check-icons-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

/** An RGBA PNG of `size` px: opaque, or with the four corner pixels transparent. */
function png(size, rounded) {
  return rgbaPng(size, (x, y) => ((x === 0 || x === size - 1) && (y === 0 || y === size - 1) && rounded ? 0x11111100 : 0x111111ff));
}

/** An RGBA PNG of `size` px whose pixel (x, y) is `pixel(x, y)` as 0xRRGGBBAA. */
function rgbaPng(size, pixel) {
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let x = 0; x < size; x++) row.writeUInt32BE(pixel(x, y), 1 + x * 4);
    rows.push(row);
  }
  const chunk = (kind, body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(kind, 4, 'ascii');
    return Buffer.concat([head, body, Buffer.alloc(4)]); // the decoder does not check CRCs
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

function ico(frames) {
  const header = Buffer.alloc(6 + 16 * frames.length);
  header.writeUInt16LE(1, 2); header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  frames.forEach(([size, bytes], i) => {
    header[6 + i * 16] = size === 256 ? 0 : size;
    header.writeUInt32LE(bytes.length, 6 + i * 16 + 8); header.writeUInt32LE(offset, 6 + i * 16 + 12);
    offset += bytes.length;
  });
  return Buffer.concat([header, ...frames.map(([, bytes]) => bytes)]);
}

const SIZES = [16, 24, 32, 48, 64, 256];
const ICO = 'App/icons/icon.ico';
function writeIco(root, squareAt) {
  mkdirSync(join(root, dirname(ICO)), { recursive: true });
  writeFileSync(join(root, ICO), ico(SIZES.map((s) => [s, png(s, s !== squareAt)])));
}

test('the shipped desktop icons and monograms pass', () => {
  assert.deepEqual(desktopIcons(), DESKTOP_ICONS);
  assert.deepEqual(iconProblems(), []);
  assert.deepEqual(monogramProblems(), []);
  assert.deepEqual(iosIcons(), IOS_ICONS);
  assert.deepEqual(adaptiveForegrounds(), ADAPTIVE_FOREGROUNDS);
  assert.deepEqual(mobileProblems(), []);
  assert.deepEqual(staleRasters(), []);
  assert.deepEqual(scenarioProblems(), []);
  assert.deepEqual(expoConfigProblems(), []);
  assert.deepEqual(icoProblems(), []);
});

test('every app carries every scenario, shipped or not, and every app has its marks checked', () => {
  assert.deepEqual(Object.keys(APPS).sort(), ['AcctMind', 'CalMind', 'Desktop', 'MealMind', 'PlanMind', 'ReadMind', 'TaskMind']);
  assert.deepEqual(SCENARIOS.map(([s]) => s), ['ios', 'android-foreground', 'android-background', 'android-monochrome', 'desktop', 'favicon-16', 'favicon-32', 'apple-touch-icon', 'web-192', 'web-512']);
  for (const [app, [layout, dir]] of Object.entries(APPS)) {
    for (const [, file, cut, size] of iconSet(layout)) assert.ok(ICON_TARGETS.some(([a, f, c, s]) => a === app && f === `${dir}/${file}` && c === cut && s === size), `${app} ${file}`);
  }
  for (const app of ['AcctMind', 'CalMind', 'MealMind', 'PlanMind', 'ReadMind', 'TaskMind']) assert.ok(MARKS[app]?.length, app);
  assert.ok(MONOGRAMS.includes('CalMind/assets/logo.svg') && MONOGRAMS.includes('MealMind/app/app.json'));
});

test('an iOS icon with an alpha channel fails even when every pixel is opaque, and opaqueRgbPng fixes it', (t) => {
  const root = scratch(t);
  const file = 'App/icons/ios/AppIcon-512@2x.png';
  mkdirSync(join(root, dirname(file)), { recursive: true });
  const rgba = rgbaPng(8, (x, y) => (x === 3 && y === 4 ? 0xd58deeff : 0x111111ff));
  writeFileSync(join(root, file), rgba);
  assert.match(mobileProblems(root, [file], []).join('\n'), /AppIcon-512@2x\.png: has an alpha channel \(PNG colour type 6\)/);
  const flat = opaqueRgbPng(rgba);
  writeFileSync(join(root, file), flat);
  assert.deepEqual(mobileProblems(root, [file], []), []);
  const image = decodePng(flat);
  assert.equal(image.type, 2);
  assert.deepEqual(image.rgba(3, 4), [0xd5, 0x8d, 0xee, 255]);
  assert.deepEqual(image.rgba(0, 0), [0x11, 0x11, 0x11, 255]);
  // Translucency is composited onto the background rather than dropped.
  assert.deepEqual(decodePng(opaqueRgbPng(rgbaPng(2, () => 0xffffff00), '#111111')).rgba(1, 1), [0x11, 0x11, 0x11, 255]);
});

test('an Android foreground passes inside the safe zone and fails past it', (t) => {
  const root = scratch(t);
  const file = 'App/icons/android/mipmap-mdpi/ic_launcher_foreground.png';
  mkdirSync(join(root, dirname(file)), { recursive: true });
  // 108 px: the safe circle has a 33 px radius about (54, 54).
  writeFileSync(join(root, file), rgbaPng(108, (x, y) => (Math.hypot(x + 0.5 - 54, y + 0.5 - 54) < 32 ? 0xd58deeff : 0)));
  assert.deepEqual(mobileProblems(root, [], [file]), []);
  writeFileSync(join(root, file), rgbaPng(108, (x, y) => (x === 10 && y === 54 ? 0xd58deeff : 0)));
  assert.match(mobileProblems(root, [], [file]).join('\n'), /the 108px foreground draws 43\.5px from the centre; Android's safe zone ends at 33\.0px/);
  // The full-bleed tile (what Tauri made from the square cut) fails.
  writeFileSync(join(root, file), rgbaPng(108, () => 0x111111ff));
  assert.equal(mobileProblems(root, [], [file]).length, 1);
});

test('an ICO with transparent corners at every size passes', (t) => {
  const root = scratch(t);
  writeIco(root, null);
  assert.equal(decodeIco(ico([[16, png(16, true)]]))[0].alpha(0, 0), 0);
  assert.deepEqual(iconProblems(root, [ICO]), []);
});

for (const size of SIZES) {
  test(`an ICO whose ${size}px frame is the square cut fails`, (t) => {
    const root = scratch(t);
    writeIco(root, size);
    const problems = iconProblems(root, [ICO]);
    assert.equal(problems.length, 1);
    assert.match(problems[0], new RegExp(`the ${size}px image has opaque corners`));
  });
}

test('a square desktop PNG fails', (t) => {
  const root = scratch(t);
  writeIco(root, null);
  writeFileSync(join(root, 'icon.png'), png(64, false));
  assert.match(iconProblems(root, [ICO, 'icon.png']).join('\n'), /icon\.png: the 64px image has opaque corners/);
});

test("TaskMind's former M fails, in any copy", (t) => {
  const root = scratch(t);
  for (const file of MONOGRAMS) {
    mkdirSync(join(root, dirname(file)), { recursive: true });
    copyFileSync(join(SUITE_ROOT, file), join(root, file));
  }
  assert.deepEqual(monogramProblems(root), []);
  for (const file of ['TaskMind/assets/logo-square.svg', 'TaskMind/apps/app/src/shell/Mark.tsx', 'Desktop/assets/apps/taskmind.svg']) {
    const path = join(root, file);
    writeFileSync(path, readFileSync(path, 'utf8').replace(STANDARD_M, 'M 56 70 V 44 L 68 57 L 80 44 V 70'));
    assert.match(monogramProblems(root).join('\n'), new RegExp(`${file.replace(/[.]/g, '\\.')}: the M is not the suite's short M`));
    copyFileSync(join(SUITE_ROOT, file), path);
  }
});

function copyMarks(t) {
  const root = scratch(t);
  for (const file of MONOGRAMS) {
    mkdirSync(join(root, dirname(file)), { recursive: true });
    copyFileSync(join(SUITE_ROOT, file), join(root, file));
  }
  return root;
}

test("CalMind's joined CM passes only with the short M, and only in CalMind's marks", (t) => {
  const root = copyMarks(t);
  assert.deepEqual(monogramProblems(root), []);
  const logo = join(root, 'CalMind/assets/logo.svg');
  writeFileSync(logo, readFileSync(logo, 'utf8').replace('L 58 40 L 68 54 L 78 40 L 78 70', 'L 58 44 L 69 57 L 80 44 L 80 70'));
  assert.match(monogramProblems(root).join('\n'), /CalMind\/assets\/logo\.svg: the M is not the suite's short M/);
  // A joined M elsewhere (PlanMind's picker copy) fails.
  const picker = join(root, 'Desktop/assets/apps/planmind.svg');
  writeFileSync(picker, readFileSync(picker, 'utf8').replace(/ M 58 70 L 58 40/, ' A 5 5 0 0 1 58 70 L 58 40'));
  assert.match(monogramProblems(root).join('\n'), /planmind\.svg: the M is not the suite's short M/);
});

test("a copy that draws a different mark from its app's logo.svg fails", (t) => {
  const root = copyMarks(t);
  const json = join(root, 'MealMind/app/app.json');
  writeFileSync(json, readFileSync(json, 'utf8').replace('M 18 70 V 26 L 31 48 L 44 26', 'M 15 70 V 26 L 31 48 L 47 26'));
  assert.match(monogramProblems(root).join('\n'), /MealMind\/app\/app\.json: draws M 15 70 .*, not MealMind\/assets\/logo\.svg's/);
});

test('make-app-icons cuts: square is opaque RGB, foreground stays in the safe zone, rounded has clear corners', (t) => {
  const svg = readFileSync(join(SUITE_ROOT, 'TaskMind/assets/logo.svg'), 'utf8'); // T corners reach furthest from the centre
  const root = scratch(t);
  for (const [cut, size] of [['square', 64], ['foreground', 216], ['monochrome', 216], ['rounded', 48], ['rounded', 16]]) writeFileSync(join(root, `${cut}-${size}.png`), renderIcon(svg, cut, size));
  assert.deepEqual(mobileProblems(root, ['square-64.png'], ['foreground-216.png', 'monochrome-216.png']), []);
  assert.deepEqual(iconProblems(root, ['rounded-48.png', 'rounded-16.png']), []);
  assert.equal(decodePng(readFileSync(join(root, 'square-64.png'))).type, 2);
  assert.deepEqual(decodePng(readFileSync(join(root, 'monochrome-216.png'))).rgba(150, 108).slice(0, 3), [255, 255, 255]); // the M's right stem
});

test('a raster left behind by a changed mark is stale', (t) => {
  const root = scratch(t);
  const target = ICON_TARGETS.find(([app, file]) => app === 'ReadMind' && file.endsWith('public/icon-180.png'));
  const [app, file] = target;
  mkdirSync(join(root, app, 'assets'), { recursive: true });
  mkdirSync(join(root, dirname(file)), { recursive: true });
  copyFileSync(join(SUITE_ROOT, app, 'assets/logo.svg'), join(root, app, 'assets/logo.svg'));
  copyFileSync(join(SUITE_ROOT, file), join(root, file));
  assert.deepEqual(staleRasters(root, [target]), []);
  const logo = join(root, app, 'assets/logo.svg');
  writeFileSync(logo, readFileSync(logo, 'utf8').replace('#f0b429', '#f0b42a').replace('M 30 54 L 44 70', 'M 30 54 L 46 70'));
  assert.match(staleRasters(root, [target]).join('\n'), /icon-180\.png: not what make-app-icons\.mjs draws/);
});

test('a missing scenario fails, and so does an app with a mark but no set', (t) => {
  const root = scratch(t);
  const apps = { App: ['plain', 'App/assets/icons'] };
  mkdirSync(join(root, 'App/assets'), { recursive: true });
  copyFileSync(join(SUITE_ROOT, 'ReadMind/assets/logo.svg'), join(root, 'App/assets/logo.svg'));
  for (const [, file] of iconSet('plain')) { mkdirSync(join(root, 'App/assets/icons', dirname(file)), { recursive: true }); writeFileSync(join(root, 'App/assets/icons', file), ''); }
  assert.deepEqual(scenarioProblems(root, apps), []);
  rmSync(join(root, 'App/assets/icons/android/monochrome.png'));
  assert.match(scenarioProblems(root, apps).join('\n'), /App: no android-monochrome icon \(App\/assets\/icons\/android\/monochrome\.png\)/);
  mkdirSync(join(root, 'Other/assets'), { recursive: true });
  copyFileSync(join(SUITE_ROOT, 'ReadMind/assets/logo.svg'), join(root, 'Other/assets/logo.svg'));
  assert.match(scenarioProblems(root, apps).join('\n'), /Other: has assets\/logo\.svg but no icon set/);
});

test('gradients, several paths and an inset rim: the suite logo and a silver gradient stroke render', (t) => {
  const suite = parseMark(readFileSync(join(SUITE_ROOT, 'Desktop/assets/logo.svg'), 'utf8'));
  assert.deepEqual(suite.layers.map((l) => l.kind), ['rect', 'rect', 'path', 'path']);
  assert.equal(suite.layers[2].width, 5.2); // from the <g>
  const root = scratch(t);
  const svg = readFileSync(join(SUITE_ROOT, 'Desktop/assets/logo.svg'), 'utf8');
  for (const [cut, size] of [['square', 64], ['foreground', 216], ['rounded', 64], ['background', 8]]) writeFileSync(join(root, `${cut}.png`), renderIcon(svg, cut, size));
  assert.deepEqual(mobileProblems(root, ['square.png', 'background.png'], ['foreground.png']), []);
  assert.deepEqual(iconProblems(root, ['rounded.png']), []);
  assert.deepEqual(decodePng(readFileSync(join(root, 'background.png'))).rgba(4, 4), [0x15, 0x16, 0x22, 255]); // the inner tile
  assert.notDeepEqual(decodePng(readFileSync(join(root, 'square.png'))).rgba(0, 0), [0x15, 0x16, 0x22, 255]); // the rim fills the square's corner
  // A vertical gradient stroke is lighter at its top stop than at its shaded middle.
  const silver = '<svg viewBox="0 0 96 96"><defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="20" x2="0" y2="76"><stop offset="0" stop-color="#ffffff"/><stop offset="0.5" stop-color="#808080"/><stop offset="1" stop-color="#ffffff"/></linearGradient></defs>'
    + '<rect width="96" height="96" rx="20" fill="#111111"/><path d="M 48 24 L 48 72" fill="none" stroke="url(#g)" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const pixels = drawMark(parseMark(silver), 'rounded', 96);
  const at = (y) => pixels[(y * 96 + 48) * 4] / pixels[(y * 96 + 48) * 4 + 3];
  assert.ok(at(22) > 0.95 && Math.abs(at(48) - 0.5) < 0.03, `${at(22)} ${at(48)}`);
});

test('every Expo config points icon, adaptive layers and favicon at the generator files', (t) => {
  const root = scratch(t);
  for (const [, [layout, dir]] of Object.entries(APPS)) {
    if (layout !== 'expo') continue;
    for (const f of ['app.json', 'app.config.js']) {
      try { mkdirSync(join(root, dirname(dir)), { recursive: true }); copyFileSync(join(SUITE_ROOT, dirname(dir), f), join(root, dirname(dir), f)); } catch {}
    }
  }
  assert.deepEqual(expoConfigProblems(root), []);
  const json = join(root, 'TaskMind/apps/app/app.json');
  writeFileSync(json, readFileSync(json, 'utf8').replace('"monochromeImage": "./assets/android-icon-monochrome.png"', '"monochromeImage": "./assets/other.png"'));
  assert.match(expoConfigProblems(root).join('\n'), /TaskMind\/apps\/app\/app\.json: monochromeImage is \.\/assets\/other\.png, not \.\/assets\/android-icon-monochrome\.png/);
  writeFileSync(json, readFileSync(json, 'utf8').replace(/\s*"backgroundImage": "[^"]*",/, ''));
  assert.match(expoConfigProblems(root).join('\n'), /expected one backgroundImage, found 0/);
});

test('a Windows icon has every size, on the pixel grid, and a missing or old picture fails', (t) => {
  const root = scratch(t), svg = readFileSync(join(SUITE_ROOT, 'ReadMind/assets/logo.svg'), 'utf8');
  assert.deepEqual(ICO_SIZES, [16, 20, 24, 32, 40, 48, 64, 128, 256]);
  assert.deepEqual(ICO_TARGETS.map(([app]) => app).sort(), ['CalMind', 'Desktop']);
  mkdirSync(join(root, 'App/assets'), { recursive: true });
  writeFileSync(join(root, 'App/assets/logo.svg'), svg);
  const targets = [['App', 'App/icon.ico']], save = (bytes) => writeFileSync(join(root, 'App/icon.ico'), bytes);
  save(renderIco(svg));
  assert.deepEqual(decodeIco(renderIco(svg)).map((f) => f.width), ICO_SIZES);
  assert.deepEqual(icoProblems(root, targets), []);
  save(renderIco(svg, ICO_SIZES.filter((size) => size !== 20)));
  assert.match(icoProblems(root, targets).join('\n'), /icon\.ico: no 20 px picture/);
  save(renderIco(svg.replace(/stroke-width="9"/, 'stroke-width="14"')));
  assert.match(icoProblems(root, targets).join('\n'), /the 20px picture is not what make-app-icons\.mjs draws/);
  // An upright stem at 20 px: full columns of ink with clean columns beside them, where the plain drawing smears it over three.
  const stem = parseMark('<svg viewBox="0 0 96 96"><rect width="96" height="96" rx="20" fill="#000000"/><path d="M 40 20 L 40 76" fill="none" stroke="#ffffff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>');
  const ink = (crisp) => { const p = drawMark(stem, 'rounded', 20, crisp); return Array.from({ length: 20 }, (_, x) => p[(10 * 20 + x) * 4]).filter((v) => v > 0.02); };
  assert.deepEqual(ink(true).map((v) => Math.round(v * 100) / 100), [1, 1]);
  assert.ok(ink(false).some((v) => v < 0.9));
  // Nothing moves by more than about half a pixel.
  const lines = flatten('M 14 26 L 14 70 M 58 70 L 58 40 L 68 54 L 78 40 L 78 70');
  const moved = fitToPixels(lines, 9, 20 / 96).lines;
  lines.forEach((line, i) => line.forEach((point, k) => point.forEach((v, axis) => assert.ok(Math.abs(moved[i][k][axis] - v) * (20 / 96) <= 0.76))));
});

test('--root checks a plain-layout repo with all four checks', (t) => {
  const repo = join(scratch(t), 'Sibling');
  mkdirSync(join(repo, 'assets'), { recursive: true });
  copyFileSync(join(SUITE_ROOT, 'ReadMind/assets/logo.svg'), join(repo, 'assets/logo.svg'));
  const make = spawnSync('node', [join(SUITE_ROOT, 'tools/make-app-icons.mjs'), '--svg', join(repo, 'assets/logo.svg'), '--out', join(repo, 'assets/icons')], { encoding: 'utf8' });
  assert.equal(make.status, 0, make.stderr);
  assert.deepEqual(repoProblems(repo), []);
  const run = () => spawnSync('node', [join(SUITE_ROOT, 'tools/check-icons.mjs'), '--root', repo], { encoding: 'utf8' });
  assert.equal(run().status, 0);
  // A sibling's Windows icon is checked where there is one.
  mkdirSync(join(repo, 'assets/icons/windows'), { recursive: true });
  const icon = join(repo, 'assets/icons/windows/icon.ico');
  const drawn = spawnSync('node', [join(SUITE_ROOT, 'tools/make-app-icons.mjs'), '--svg', join(repo, 'assets/logo.svg'), '--ico', icon], { encoding: 'utf8' });
  assert.equal(drawn.status, 0, drawn.stderr);
  assert.deepEqual(repoProblems(repo), []);
  writeFileSync(icon, ico([[16, png(16, true)], [32, png(32, true)]]));
  assert.match(repoProblems(repo).join('\n'), /windows\/icon\.ico: no 20, 24, 40, 48, 64, 128, 256 px picture/);
  rmSync(icon);
  // stale: the mark changes after the set was drawn
  const logo = join(repo, 'assets/logo.svg');
  writeFileSync(logo, readFileSync(logo, 'utf8').replace('#f0b429', '#f0b42a').replace('M 30 54 L 44 70', 'M 30 54 L 46 70'));
  assert.match(repoProblems(repo).join('\n'), /icon-192\.png: not what make-app-icons\.mjs draws/);
  // a square desktop icon, and a missing scenario
  writeFileSync(join(repo, 'assets/icons/desktop/icon.png'), png(64, false));
  assert.match(repoProblems(repo).join('\n'), /desktop\/icon\.png: the 64px image has opaque corners/);
  rmSync(join(repo, 'assets/icons/android/monochrome.png'));
  const failed = run();
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /no android-monochrome icon/);
});
