#!/usr/bin/env node
// Every app icon raster in the suite, drawn from each app's assets/logo.svg by one renderer.
//
//   node tools/make-app-icons.mjs                    rewrite every raster in ICON_TARGETS
//   node tools/make-app-icons.mjs CalMind TaskMind   just those apps
//   node tools/make-app-icons.mjs --svg <logo.svg> --desktop <out.png> [--size 1024]
//                                                    one rounded desktop cut (ScrollMind, NoteMind)
//
// A mark is a #111111 tile and one stroked path (stroke 9, round caps and joins) in a 96 box. The renderer is
// pure Node and reads exactly that: M/L/H/V/A/C commands, absolute. No image toolchain is installed on the Mac
// (no rsvg, ImageMagick or Inkscape), and Chrome screenshots antialias differently from one run to the next.
//
// The cuts (check-icons.mjs holds each to its rule):
//   rounded    the tile with rx 20 on transparency: desktop, favicons, web pictures
//   square     the full-bleed tile, opaque RGB without alpha: iOS and watchOS (the system masks it; App Store
//              Connect refuses an alpha channel), Apple touch icons
//   foreground the stroke alone on transparency, the 96 box drawn FOREGROUND_UNITS across the image, so the
//              widest mark (T and S corners, 45 units from the centre) ends inside Android's 66/108 safe circle
//   monochrome the foreground in white (Android 13 themed icons)
//   background the tile colour, opaque
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

export const SUITE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const TILE = '#111111';
/** How many 96-box units span an Android foreground: 96/150 of the image, the same for every app. */
export const FOREGROUND_UNITS = 150;

/** Every raster made from an app's mark: [app, file, cut, size]. The source is `${app}/assets/logo.svg`. */
export const ICON_TARGETS = [
  ['AcctMind', 'AcctMind/assets/icon.png', 'square', 1024],
  ['AcctMind', 'AcctMind/assets/logo-512.png', 'rounded', 512],
  ['AcctMind', 'AcctMind/apps/app/assets/icon.png', 'square', 1024],
  ['AcctMind', 'AcctMind/apps/app/assets/adaptive-icon.png', 'foreground', 1024],
  ['AcctMind', 'AcctMind/apps/app/assets/favicon.png', 'rounded', 48],
  ['CalMind', 'CalMind/apps/app/assets/icon.png', 'square', 1024],
  ['CalMind', 'CalMind/apps/app/assets/android-icon-foreground.png', 'foreground', 1024],
  ['CalMind', 'CalMind/apps/app/assets/android-icon-background.png', 'background', 1024],
  ['CalMind', 'CalMind/apps/app/assets/android-icon-monochrome.png', 'monochrome', 1024],
  ['CalMind', 'CalMind/apps/app/assets/favicon.png', 'rounded', 64],
  ['CalMind', 'CalMind/apps/app/targets/watch/icon.png', 'square', 1024],
  ['CalMind', 'CalMind/apps/app/targets/watch/Assets.xcassets/AppIcon.appiconset/App-Icon-1024x1024@1x.png', 'square', 1024],
  ['MealMind', 'MealMind/app/assets/icon.png', 'square', 1024],
  ['MealMind', 'MealMind/app/assets/splash-icon.png', 'square', 512],
  ['MealMind', 'MealMind/app/assets/adaptive-icon.png', 'foreground', 1024],
  ['MealMind', 'MealMind/app/assets/android-icon-foreground.png', 'foreground', 1024],
  ['MealMind', 'MealMind/app/assets/android-icon-background.png', 'background', 1024],
  ['MealMind', 'MealMind/app/assets/android-icon-monochrome.png', 'monochrome', 1024],
  ['MealMind', 'MealMind/app/assets/favicon.png', 'rounded', 64],
  ['PlanMind', 'PlanMind/apps/app/assets/icon.png', 'square', 1024],
  ['PlanMind', 'PlanMind/apps/app/assets/android-icon-foreground.png', 'foreground', 1024],
  ['PlanMind', 'PlanMind/apps/app/assets/favicon.png', 'rounded', 64],
  ['ReadMind', 'ReadMind/public/icon-180.png', 'square', 180],
  ['ReadMind', 'ReadMind/public/icon-192.png', 'rounded', 192],
  ['ReadMind', 'ReadMind/public/icon-512.png', 'rounded', 512],
  ['TaskMind', 'TaskMind/apps/app/assets/icon.png', 'square', 1024],
  ['TaskMind', 'TaskMind/apps/app/assets/android-icon-foreground.png', 'foreground', 1024],
  ['TaskMind', 'TaskMind/apps/app/assets/favicon.png', 'rounded', 64],
];

/** The tile and stroke of a mark SVG: { rx, fill, d, stroke, width }. */
export function parseMark(svg) {
  const rect = svg.match(/<rect\b[^>]*>/)?.[0] ?? '';
  const path = svg.match(/<path\b[^>]*>/)?.[0];
  if (!path) throw new Error('no <path> in the mark');
  const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
  return {
    rx: Number(attr(rect, 'rx') ?? 0), fill: attr(rect, 'fill') ?? TILE,
    d: attr(path, 'd'), stroke: attr(path, 'stroke'), width: Number(attr(path, 'stroke-width') ?? 9),
  };
}

/** An SVG path as polylines (arrays of [x, y]); arcs and cubics are flattened finely. */
export function flatten(d) {
  const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  const lines = [];
  let line = null, x = 0, y = 0, command = '', i = 0;
  const num = () => Number(tokens[i++]);
  const to = (nx, ny) => { line.push([nx, ny]); x = nx; y = ny; };
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) command = tokens[i++];
    if (command !== command.toUpperCase()) throw new Error(`relative command ${command} is not supported`);
    if (command === 'M') { x = num(); y = num(); line = [[x, y]]; lines.push(line); command = 'L'; }
    else if (command === 'L') to(num(), num());
    else if (command === 'H') to(num(), y);
    else if (command === 'V') to(x, num());
    else if (command === 'C') {
      const [x1, y1, x2, y2, ex, ey] = [num(), num(), num(), num(), num(), num()], sx = x, sy = y;
      for (let s = 1; s <= 32; s++) {
        const t = s / 32, u = 1 - t;
        to(u * u * u * sx + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * ex, u * u * u * sy + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * ey);
      }
    } else if (command === 'A') {
      let [rx, ry] = [Math.abs(num()), Math.abs(num())];
      const phi = (num() * Math.PI) / 180, large = num() !== 0, sweep = num() !== 0, ex = num(), ey = num();
      // SVG 1.1 F.6.5: endpoint to centre parameterisation.
      const cos = Math.cos(phi), sin = Math.sin(phi), dx = (x - ex) / 2, dy = (y - ey) / 2;
      const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy;
      const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
      if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
      const sign = large === sweep ? -1 : 1;
      const k = sign * Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1) / (rx * rx * y1 * y1 + ry * ry * x1 * x1)));
      const cx1 = (k * rx * y1) / ry, cy1 = (-k * ry * x1) / rx;
      const cx = cos * cx1 - sin * cy1 + (x + ex) / 2, cy = sin * cx1 + cos * cy1 + (y + ey) / 2;
      const angle = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
      const start = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
      let delta = angle((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
      if (!sweep && delta > 0) delta -= 2 * Math.PI;
      if (sweep && delta < 0) delta += 2 * Math.PI;
      const steps = Math.max(8, Math.ceil(Math.abs(delta) / (Math.PI / 96)));
      for (let s = 1; s <= steps; s++) {
        const a = start + (delta * s) / steps;
        if (s === steps) to(ex, ey);
        else to(cos * rx * Math.cos(a) - sin * ry * Math.sin(a) + cx, sin * rx * Math.cos(a) + cos * ry * Math.sin(a) + cy);
      }
    } else throw new Error(`path command ${command} is not supported`);
  }
  return lines;
}

const hex = (colour) => [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255);

/**
 * Draw a mark at `size` px as premultiplied RGBA floats. `cut` is one of rounded, square, foreground, monochrome,
 * background. Strokes get analytic antialiasing from their distance; small sizes are drawn larger and averaged down.
 */
export function drawMark(mark, cut, size) {
  const factor = size >= 256 ? 1 : Math.ceil(256 / size), big = size * factor;
  const tile = cut === 'rounded' || cut === 'square' || cut === 'background';
  const strokeOn = cut !== 'background';
  const units = cut === 'foreground' || cut === 'monochrome' ? FOREGROUND_UNITS : 96;
  const px = big / units, origin = (units - 96) / 2; // image px = (unit + origin) * px
  const rx = cut === 'rounded' ? mark.rx || 20 : 0;
  const tileAlpha = new Float32Array(big * big), ink = new Float32Array(big * big);
  if (tile) {
    for (let j = 0; j < big; j++) {
      for (let i = 0; i < big; i++) {
        if (!rx) { tileAlpha[j * big + i] = 1; continue; }
        const u = (i + 0.5) / px - origin, v = (j + 0.5) / px - origin;
        const qx = Math.abs(u - 48) - (48 - rx), qy = Math.abs(v - 48) - (48 - rx);
        const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rx;
        tileAlpha[j * big + i] = Math.min(1, Math.max(0, 0.5 - dist * px));
      }
    }
  }
  if (strokeOn) {
    const r = mark.width / 2;
    for (const line of flatten(mark.d)) {
      const segments = line.length === 1 ? [[line[0], line[0]]] : line.slice(1).map((p, k) => [line[k], p]);
      for (const [[ax, ay], [bx, by]] of segments) {
        const pad = r + 1 / px;
        const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - pad + origin) * px)), i1 = Math.min(big - 1, Math.ceil((Math.max(ax, bx) + pad + origin) * px));
        const j0 = Math.max(0, Math.floor((Math.min(ay, by) - pad + origin) * px)), j1 = Math.min(big - 1, Math.ceil((Math.max(ay, by) + pad + origin) * px));
        const ex = bx - ax, ey = by - ay, len2 = ex * ex + ey * ey;
        for (let j = j0; j <= j1; j++) {
          for (let i = i0; i <= i1; i++) {
            const u = (i + 0.5) / px - origin, v = (j + 0.5) / px - origin;
            const t = len2 ? Math.min(1, Math.max(0, ((u - ax) * ex + (v - ay) * ey) / len2)) : 0;
            const dist = Math.hypot(u - ax - t * ex, v - ay - t * ey);
            const cover = Math.min(1, Math.max(0, (r - dist) * px + 0.5));
            if (cover > ink[j * big + i]) ink[j * big + i] = cover;
          }
        }
      }
    }
  }
  const [tr, tg, tb] = hex(mark.fill || TILE), [sr, sg, sb] = cut === 'monochrome' ? [1, 1, 1] : hex(mark.stroke);
  const out = new Float32Array(size * size * 4), share = 1 / (factor * factor);
  for (let j = 0; j < big; j++) {
    for (let i = 0; i < big; i++) {
      const k = j * big + i, s = ink[k], t = tileAlpha[k] * (1 - s), o = ((j / factor | 0) * size + (i / factor | 0)) * 4;
      out[o] += (sr * s + tr * t) * share; out[o + 1] += (sg * s + tg * t) * share; out[o + 2] += (sb * s + tb * t) * share; out[o + 3] += (s + t) * share;
    }
  }
  return out;
}

function chunk(kind, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(kind, 4, 'ascii');
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

/** Premultiplied RGBA floats (`size` wide, `height` tall) as a PNG: colour type 2 (no alpha channel) when `opaque`, else 6. */
export function encodePng(pixels, size, opaque, height = size) {
  const channels = opaque ? 3 : 4, stride = 1 + size * channels, raw = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < size; x++) {
      const p = (y * size + x) * 4, a = pixels[p + 3], o = y * stride + 1 + x * channels;
      for (let c = 0; c < 3; c++) raw[o + c] = Math.round(Math.min(1, opaque ? pixels[p + c] : a ? pixels[p + c] / a : 0) * 255);
      if (!opaque) raw[o + 3] = Math.round(Math.min(1, a) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = opaque ? 2 : 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** One cut of a mark SVG's text as PNG bytes. */
export function renderIcon(svg, cut, size) {
  return encodePng(drawMark(parseMark(svg), cut, size), size, cut === 'square' || cut === 'background');
}

function write(file, bytes) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  if (args[0] === '--svg') {
    const option = (name) => args[args.indexOf(name) + 1];
    const out = resolve(option('--desktop')), size = Number(args.includes('--size') ? option('--size') : 1024);
    write(out, renderIcon(readFileSync(resolve(option('--svg')), 'utf8'), 'rounded', size));
    console.log(`  ${out}  rounded ${size}px`);
  } else {
    const apps = new Set(args);
    for (const [app, file, cut, size] of ICON_TARGETS) {
      if (apps.size && !apps.has(app)) continue;
      write(join(SUITE_ROOT, file), renderIcon(readFileSync(join(SUITE_ROOT, app, 'assets/logo.svg'), 'utf8'), cut, size));
      console.log(`  ${file.padEnd(92)} ${cut} ${size}px`);
    }
  }
}
