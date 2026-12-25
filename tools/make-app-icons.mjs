#!/usr/bin/env node
// Every app icon raster in the suite, drawn from each app's one SVG mark by one renderer. Every app carries the FULL
// set (AgentSuite rule), even for platforms it does not ship on yet.
//
//   node tools/make-app-icons.mjs                    rewrite every raster in ICON_TARGETS
//   node tools/make-app-icons.mjs CalMind Desktop    just those apps
//   node tools/make-app-icons.mjs --svg <logo.svg> --out <dir>
//                                                    the full plain set into <dir> (DisplayMind:
//                                                    --svg assets/logo.svg --out assets/icons in its own repo)
//   node tools/make-app-icons.mjs --svg <logo.svg> --desktop <out.png> [--size 1024]
//                                                    one rounded desktop cut
//   node tools/make-app-icons.mjs --svg <logo.svg> --ico <out.ico>
//                                                    the Windows icon (ICO_SIZES), rounded
//
// THE SET (SCENARIOS), one file per scenario, in one of two layouts:
//   plain  every non-Expo app (ReadMind, MindSuite Desktop's suite logo, DisplayMind):
//          <app>/assets/icons/ ios/icon-1024.png  android/{foreground,background,monochrome}.png  desktop/icon.png
//                              web/{favicon-16,favicon-32,apple-touch-icon-180,icon-192,icon-512}.png
//   expo   the Expo apps keep Expo's names in their assets folder (icon.png, android-icon-{foreground,background,
//          monochrome}.png) and put the scenarios Expo does not use under icons/desktop/ and icons/web/ there.
// A repo's own desktop build input (MindSuite Desktop's assets/icon.png, DisplayMind's .icns) is made by that repo's own tool and is not replaced by the set.
//
// A mark is an SVG in a 96 box: <rect>s (the tile; fill a colour or a userSpaceOnUse <linearGradient>) and stroked
// <path>s (stroke a colour or a gradient, width and round caps from the path or its <g>). The suite monograms are a
// #111111 rx 20 tile and one path of stroke 9; the suite logo (Desktop/assets/logo.svg) is a gradient rim, an inner
// tile and two paths. Paths take absolute M/L/H/V/A/C. The renderer is pure Node: no image toolchain is installed on
// the Mac (no rsvg, ImageMagick or Inkscape), and Chrome screenshots antialias differently from one run to the next.
//
// The cuts (check-icons.mjs holds each to its rule):
//   rounded    the whole drawing on transparency: desktop, favicons, web pictures
//   square     cropped to the first <rect> drawn without its corner radius, opaque RGB without alpha: iOS and watchOS
//              (the system masks it; App Store Connect refuses an alpha channel), Apple touch icons
//   foreground the paths alone on transparency, the 96 box drawn FOREGROUND_UNITS across the image about the first
//              rect's centre, so the widest mark (T and S corners, 45 units out) ends inside Android's 66/108 safe circle
//   monochrome the foreground in white (Android 13 themed icons)
//   background the colour of the last <rect> (the tile under the strokes), opaque
//
// The Windows icon (.ico) holds every size Windows asks for at 100 to 250 % display scale. A size it lacks is shrunk from
// the next larger one, which blurs the letters: the notification area and title bars want 20 px at 125 % and 24 px at 150 %.
// Its frames under 48 px are drawn with `crisp`: strokes a whole number of pixels wide, their edges on pixel edges.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

export const SUITE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const TILE = '#111111';
/** How many 96-box units span an Android foreground: 96/150 of the image, the same for every app. */
export const FOREGROUND_UNITS = 150;

/** The frames of a Windows icon: small icons at 100, 125, 150, 200 and 250 %, large ones at 100 to 200 %, and Explorer's big views. */
export const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
/** Frames under this many pixels are drawn on the pixel grid. */
export const CRISP_BELOW = 48;

/** Each scenario of the full set: [scenario, plain path, expo path, cut, size]. */
export const SCENARIOS = [
  ['ios', 'ios/icon-1024.png', 'icon.png', 'square', 1024],
  ['android-foreground', 'android/foreground.png', 'android-icon-foreground.png', 'foreground', 1024],
  ['android-background', 'android/background.png', 'android-icon-background.png', 'background', 1024],
  ['android-monochrome', 'android/monochrome.png', 'android-icon-monochrome.png', 'monochrome', 1024],
  ['desktop', 'desktop/icon.png', 'icons/desktop/icon.png', 'rounded', 1024],
  ['favicon-16', 'web/favicon-16.png', 'icons/web/favicon-16.png', 'rounded', 16],
  ['favicon-32', 'web/favicon-32.png', 'icons/web/favicon-32.png', 'rounded', 32],
  ['apple-touch-icon', 'web/apple-touch-icon-180.png', 'icons/web/apple-touch-icon-180.png', 'square', 180],
  ['web-192', 'web/icon-192.png', 'icons/web/icon-192.png', 'rounded', 192],
  ['web-512', 'web/icon-512.png', 'icons/web/icon-512.png', 'rounded', 512],
];

/** The full set's files for a layout: [scenario, relative path, cut, size]. */
export function iconSet(layout = 'plain') {
  return SCENARIOS.map(([scenario, plain, expo, cut, size]) => [scenario, layout === 'expo' ? expo : plain, cut, size]);
}

/** Every app in this repo with a mark: its set's layout and folder. The source is `${app}/assets/logo.svg`. */
export const APPS = {
  AcctMind: ['expo', 'AcctMind/apps/app/assets'],
  CalMind: ['expo', 'CalMind/apps/app/assets'],
  MealMind: ['expo', 'MealMind/app/assets'],
  PlanMind: ['expo', 'PlanMind/apps/app/assets'],
  TaskMind: ['expo', 'TaskMind/apps/app/assets'],
  ReadMind: ['plain', 'ReadMind/assets/icons'],
  Desktop: ['plain', 'Desktop/assets/icons'], // the MindSuite suite logo
};

/** Rasters an app ships beyond its set (other sizes and names its builds read). */
const EXTRA_TARGETS = [
  ['AcctMind', 'AcctMind/assets/icon.png', 'square', 1024],
  ['AcctMind', 'AcctMind/assets/logo-512.png', 'rounded', 512],
  ['AcctMind', 'AcctMind/apps/app/assets/adaptive-icon.png', 'foreground', 1024],
  ['AcctMind', 'AcctMind/apps/app/assets/favicon.png', 'rounded', 48],
  ['CalMind', 'CalMind/apps/app/assets/favicon.png', 'rounded', 64],
  ['CalMind', 'CalMind/apps/desktop/assets/icon.png', 'rounded', 1024], // the standalone desktop app's build input
  ['CalMind', 'CalMind/apps/app/targets/watch/icon.png', 'square', 1024],
  ['CalMind', 'CalMind/apps/app/targets/watch/Assets.xcassets/AppIcon.appiconset/App-Icon-1024x1024@1x.png', 'square', 1024],
  ['MealMind', 'MealMind/app/assets/splash-icon.png', 'square', 512],
  ['MealMind', 'MealMind/app/assets/adaptive-icon.png', 'foreground', 1024],
  ['MealMind', 'MealMind/app/assets/favicon.png', 'rounded', 64],
  ['PlanMind', 'PlanMind/apps/app/assets/favicon.png', 'rounded', 64],
  ['ReadMind', 'ReadMind/public/icon-180.png', 'square', 180],
  ['ReadMind', 'ReadMind/public/icon-192.png', 'rounded', 192],
  ['ReadMind', 'ReadMind/public/icon-512.png', 'rounded', 512],
  ['TaskMind', 'TaskMind/apps/app/assets/favicon.png', 'rounded', 64],
];

/** The Windows icons made here: [app, file]. electron-builder takes them as they are; from a PNG it would leave out 20 and 40 px. */
export const ICO_TARGETS = [
  ['CalMind', 'CalMind/apps/desktop/assets/icon.ico'],
  ['Desktop', 'Desktop/assets/icon.ico'],
];

/** Every raster made from an app's mark: [app, file, cut, size], each app's full set first. */
export const ICON_TARGETS = [
  ...Object.entries(APPS).flatMap(([app, [layout, dir]]) => iconSet(layout).map(([, file, cut, size]) => [app, `${dir}/${file}`, cut, size])),
  ...EXTRA_TARGETS,
];

const hex = (colour) => [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255);
const attrsOf = (text) => Object.fromEntries([...text.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));

/**
 * A mark SVG as { layers, centre }: each layer a rect { kind, x, y, w, h, rx, paint } or a path { kind, d, width, paint },
 * in drawing order; a paint is { colour: [r, g, b] } or { gradient: { x1, y1, x2, y2, stops: [[offset, [r, g, b]]] } }.
 */
export function parseMark(svg) {
  const gradients = {}, layers = [], groups = [{}];
  let gradient = null;
  const paintOf = (value) => {
    if (!value || value === 'none') return null;
    const ref = value.match(/^url\(#([^)]+)\)$/);
    if (ref) { if (!gradients[ref[1]]) throw new Error(`no gradient ${ref[1]}`); return { gradient: gradients[ref[1]] }; }
    if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`colour ${value} is not #rrggbb`);
    return { colour: hex(value) };
  };
  for (const [, close, name, body] of svg.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(\/?)(\w+)([^>]*)>/g)) {
    const own = attrsOf(body), selfClosing = body.trim().endsWith('/');
    if (name === 'g') { if (close) groups.pop(); else if (!selfClosing) groups.push({ ...groups.at(-1), ...own }); continue; }
    if (name === 'linearGradient') {
      if (close) { gradient = null; continue; }
      if (own.gradientUnits !== 'userSpaceOnUse') throw new Error('gradients must use userSpaceOnUse');
      gradient = gradients[own.id] = { x1: Number(own.x1 ?? 0), y1: Number(own.y1 ?? 0), x2: Number(own.x2 ?? 0), y2: Number(own.y2 ?? 0), stops: [] };
      continue;
    }
    if (close) continue;
    if (name === 'stop' && gradient) { gradient.stops.push([Number(own.offset), hex(own['stop-color'])]); continue; }
    const a = { ...groups.at(-1), ...own };
    if (name === 'rect') {
      layers.push({ kind: 'rect', x: Number(a.x ?? 0), y: Number(a.y ?? 0), w: Number(a.width), h: Number(a.height), rx: Number(a.rx ?? 0), paint: paintOf(a.fill ?? '#000000') });
    } else if (name === 'path') {
      if (a.fill && a.fill !== 'none') throw new Error('filled paths are not supported');
      if (a['stroke-linecap'] !== 'round' || a['stroke-linejoin'] !== 'round') throw new Error('strokes must have round caps and joins');
      layers.push({ kind: 'path', d: a.d, width: Number(a['stroke-width'] ?? 1), paint: paintOf(a.stroke) });
    }
  }
  const rects = layers.filter((l) => l.kind === 'rect');
  if (!rects.length) throw new Error('no <rect> tile in the mark');
  if (!layers.some((l) => l.kind === 'path')) throw new Error('no <path> in the mark');
  return { layers, tile: rects[0], under: rects.at(-1) };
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

/**
 * Polylines moved onto the pixel grid of an image `px` pixels per unit: { lines, width }. The stroke becomes a whole number
 * of pixels wide, and the centre of every upright or level stem and of every outermost point of a curve moves (by half a
 * pixel at most) so the stroke's edges fall on pixel edges; the points between follow in proportion.
 */
export function fitToPixels(lines, width, px) {
  const pixels = Math.max(1, Math.round(width * px)), half = (pixels % 2) / 2;
  const snap = (v) => (Math.round(v * px - half) + half) / px;
  const along = (axis) => {
    const anchors = new Set(), other = 1 - axis;
    for (const line of lines) {
      for (let k = 0; k < line.length; k++) {
        const at = line[k][axis], before = line[k - 1]?.[axis], after = line[k + 1]?.[axis];
        if (before === undefined || after === undefined || (at - before) * (after - at) <= 0) anchors.add(at); // an end or a turn
        if (before !== undefined && Math.abs(at - before) < 1e-6 && Math.abs(line[k][other] - line[k - 1][other]) > width) anchors.add(at); // a stem
      }
    }
    // Anchors closer than a pixel share the first one's shift, so no stroke is pulled two ways.
    const stops = [];
    for (const at of [...anchors].sort((a, b) => a - b)) {
      const last = stops.at(-1);
      stops.push(last && (at - last[0]) * px < 1 ? [at, last[1] + at - last[0]] : [at, snap(at)]);
    }
    return (v) => {
      if (v <= stops[0][0]) return v + stops[0][1] - stops[0][0];
      for (let k = 1; k < stops.length; k++) {
        const [a, to] = stops[k - 1], [b, next] = stops[k];
        if (v <= b) return to + ((v - a) / (b - a || 1)) * (next - to);
      }
      return v + stops.at(-1)[1] - stops.at(-1)[0];
    };
  };
  const mapX = along(0), mapY = along(1);
  return { lines: lines.map((line) => line.map(([x, y]) => [mapX(x), mapY(y)])), width: pixels / px };
}

/** A paint's colour at (u, v) in the 96 box; gradients interpolate their stops in sRGB, padded at the ends. */
function colourAt(paint, u, v) {
  if (paint.colour) return paint.colour;
  const { x1, y1, x2, y2, stops } = paint.gradient, dx = x2 - x1, dy = y2 - y1;
  const t = Math.min(1, Math.max(0, ((u - x1) * dx + (v - y1) * dy) / (dx * dx + dy * dy || 1)));
  if (t <= stops[0][0]) return stops[0][1];
  for (let k = 1; k < stops.length; k++) {
    const [o1, c1] = stops[k];
    if (t <= o1) {
      const [o0, c0] = stops[k - 1], f = o1 > o0 ? (t - o0) / (o1 - o0) : 1;
      return [0, 1, 2].map((c) => c0[c] + (c1[c] - c0[c]) * f);
    }
  }
  return stops.at(-1)[1];
}

/**
 * Draw a mark (parseMark's result) at `size` px as premultiplied RGBA floats. `cut` is one of rounded, square,
 * foreground, monochrome, background. Edges get analytic antialiasing from their distance; small sizes are drawn
 * larger and averaged down. Each layer is composited over the ones before it. `crisp` puts the strokes on the pixel grid.
 */
export function drawMark(mark, cut, size, crisp = false) {
  const factor = size >= 256 ? 1 : Math.ceil(256 / size), big = size * factor;
  const { tile } = mark;
  // The viewport in 96-box units: [left, top, width].
  const view = cut === 'square' ? [tile.x, tile.y, tile.w]
    : cut === 'foreground' || cut === 'monochrome' ? [tile.x + tile.w / 2 - FOREGROUND_UNITS / 2, tile.y + tile.h / 2 - FOREGROUND_UNITS / 2, FOREGROUND_UNITS]
      : [0, 0, 96];
  const px = big / view[2], unitU = (i) => (i + 0.5) / px + view[0], unitV = (j) => (j + 0.5) / px + view[1];
  const acc = new Float32Array(big * big * 4);
  const over = (k, cover, [r, g, b]) => {
    const o = k * 4, keep = 1 - cover;
    acc[o] = r * cover + acc[o] * keep; acc[o + 1] = g * cover + acc[o + 1] * keep; acc[o + 2] = b * cover + acc[o + 2] * keep; acc[o + 3] = cover + acc[o + 3] * keep;
  };
  let layers;
  if (cut === 'background') layers = [{ kind: 'rect', x: view[0], y: view[1], w: view[2], h: view[2], rx: 0, paint: mark.under.paint }];
  else if (cut === 'foreground') layers = mark.layers.filter((l) => l.kind === 'path');
  else if (cut === 'monochrome') layers = mark.layers.filter((l) => l.kind === 'path').map((l) => ({ ...l, paint: { colour: [1, 1, 1] } }));
  else if (cut === 'square') layers = mark.layers.map((l) => (l === tile ? { ...l, rx: 0 } : l));
  else layers = mark.layers;
  for (const layer of layers) {
    if (!layer.paint) continue;
    if (layer.kind === 'rect') {
      const { x, y, w, h } = layer, rx = Math.min(layer.rx, w / 2, h / 2);
      for (let j = 0; j < big; j++) {
        const v = unitV(j);
        for (let i = 0; i < big; i++) {
          const u = unitU(i);
          const qx = Math.abs(u - x - w / 2) - (w / 2 - rx), qy = Math.abs(v - y - h / 2) - (h / 2 - rx);
          const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rx;
          const cover = Math.min(1, Math.max(0, 0.5 - dist * px));
          if (cover > 0) over(j * big + i, cover, colourAt(layer.paint, u, v));
        }
      }
      continue;
    }
    const fitted = crisp ? fitToPixels(flatten(layer.d), layer.width, size / view[2]) : { lines: flatten(layer.d), width: layer.width };
    const r = fitted.width / 2, ink = new Float32Array(big * big);
    let i0 = big, i1 = -1, j0 = big, j1 = -1;
    for (const line of fitted.lines) {
      const segments = line.length === 1 ? [[line[0], line[0]]] : line.slice(1).map((p, k) => [line[k], p]);
      for (const [[ax, ay], [bx, by]] of segments) {
        const pad = r + 1 / px;
        const si0 = Math.max(0, Math.floor((Math.min(ax, bx) - pad - view[0]) * px)), si1 = Math.min(big - 1, Math.ceil((Math.max(ax, bx) + pad - view[0]) * px));
        const sj0 = Math.max(0, Math.floor((Math.min(ay, by) - pad - view[1]) * px)), sj1 = Math.min(big - 1, Math.ceil((Math.max(ay, by) + pad - view[1]) * px));
        i0 = Math.min(i0, si0); i1 = Math.max(i1, si1); j0 = Math.min(j0, sj0); j1 = Math.max(j1, sj1);
        const ex = bx - ax, ey = by - ay, len2 = ex * ex + ey * ey;
        for (let j = sj0; j <= sj1; j++) {
          for (let i = si0; i <= si1; i++) {
            const u = unitU(i), v = unitV(j);
            const t = len2 ? Math.min(1, Math.max(0, ((u - ax) * ex + (v - ay) * ey) / len2)) : 0;
            const dist = Math.hypot(u - ax - t * ex, v - ay - t * ey);
            const cover = Math.min(1, Math.max(0, (r - dist) * px + 0.5));
            if (cover > ink[j * big + i]) ink[j * big + i] = cover;
          }
        }
      }
    }
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (ink[j * big + i] > 0) over(j * big + i, ink[j * big + i], colourAt(layer.paint, unitU(i), unitV(j)));
  }
  const out = new Float32Array(size * size * 4), share = 1 / (factor * factor);
  for (let j = 0; j < big; j++) {
    for (let i = 0; i < big; i++) {
      const k = (j * big + i) * 4, o = ((j / factor | 0) * size + (i / factor | 0)) * 4;
      out[o] += acc[k] * share; out[o + 1] += acc[k + 1] * share; out[o + 2] += acc[k + 2] * share; out[o + 3] += acc[k + 3] * share;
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

/** A mark SVG's text as a Windows icon: every size of ICO_SIZES, rounded, as PNG frames. */
export function renderIco(svg, sizes = ICO_SIZES) {
  const mark = parseMark(svg);
  const frames = sizes.map((size) => encodePng(drawMark(mark, 'rounded', size, size < CRISP_BELOW), size, false));
  const head = Buffer.alloc(6 + 16 * frames.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(frames.length, 4);
  let offset = head.length;
  frames.forEach((frame, k) => {
    const at = 6 + 16 * k;
    head[at] = head[at + 1] = sizes[k] % 256; // 0 means 256
    head.writeUInt16LE(1, at + 4); head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(frame.length, at + 8); head.writeUInt32LE(offset, at + 12);
    offset += frame.length;
  });
  return Buffer.concat([head, ...frames]);
}

function write(file, bytes) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

/** Write the full plain set drawn from `svg` (its text) into `dir`; returns the files written. */
export function writeSet(svg, dir) {
  const mark = parseMark(svg);
  return iconSet('plain').map(([, file, cut, size]) => {
    write(join(dir, file), encodePng(drawMark(mark, cut, size), size, cut === 'square' || cut === 'background'));
    return join(dir, file);
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const option = (name) => args[args.indexOf(name) + 1];
  if (args[0] === '--svg' && args.includes('--out')) {
    for (const file of writeSet(readFileSync(resolve(option('--svg')), 'utf8'), resolve(option('--out')))) console.log(`  ${file}`);
  } else if (args[0] === '--svg' && args.includes('--ico')) {
    const out = resolve(option('--ico'));
    write(out, renderIco(readFileSync(resolve(option('--svg')), 'utf8')));
    console.log(`  ${out}  ${ICO_SIZES.join(', ')} px`);
  } else if (args[0] === '--svg') {
    const out = resolve(option('--desktop')), size = Number(args.includes('--size') ? option('--size') : 1024);
    write(out, renderIcon(readFileSync(resolve(option('--svg')), 'utf8'), 'rounded', size));
    console.log(`  ${out}  rounded ${size}px`);
  } else {
    const apps = new Set(args), marks = {};
    for (const [app, file, cut, size] of ICON_TARGETS) {
      if (apps.size && !apps.has(app)) continue;
      marks[app] ??= parseMark(readFileSync(join(SUITE_ROOT, app, 'assets/logo.svg'), 'utf8'));
      write(join(SUITE_ROOT, file), encodePng(drawMark(marks[app], cut, size), size, cut === 'square' || cut === 'background'));
      console.log(`  ${file.padEnd(92)} ${cut} ${size}px`);
    }
    for (const [app, file] of ICO_TARGETS) {
      if (apps.size && !apps.has(app)) continue;
      write(join(SUITE_ROOT, file), renderIco(readFileSync(join(SUITE_ROOT, app, 'assets/logo.svg'), 'utf8')));
      console.log(`  ${file.padEnd(92)} ico ${ICO_SIZES.join(', ')} px`);
    }
  }
}
