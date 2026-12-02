// ppocr-core: the one OCR pipeline every MindSuite app runs (NoteMind desktop,
// MealMind iOS/Android/web/desktop). PaddleOCR PP-OCRv5 mobile models through
// whichever ONNX Runtime the platform has (onnxruntime-node, -react-native,
// -web); everything around the two models lives here, in plain TypeScript with
// no imports, so every app does byte-identical work on the same pixels.
//
// Canonical copy: see docs/OCR-BENCH.md ("Shared module"). Apps hold pinned
// copies checked for drift; change it only in the canonical place.
//
// Determinism: JavaScript arithmetic (+ - * / and Math.sqrt, floor, round,
// ceil, min, max, abs) is IEEE-754 exact and never fused, so V8, JavaScriptCore
// and Hermes produce the same bits. Math.hypot, exp, sin, cos, atan2 and pow
// are not required to be correctly rounded and are NOT used here. Ties are
// broken explicitly rather than by sort stability. The only remaining source
// of cross-platform difference is the runtime's own float kernels (measured in
// docs/OCR-BENCH.md) and the platform's JPEG/HEIC decoder in front of this.

// MARK: - Configuration

export type ModelName = "det" | "rec" | "recMulti"

/** The one shared configuration. Values chosen by test/ocr-bench (docs/OCR-BENCH.md). */
export interface OcrConfig {
  /** Bumped whenever a value below changes; part of any cache key. */
  version: number
  models: Record<ModelName, { file: string; sha256: string; bytes: number }>
  /** Contrast stretch before detection: luminance percentiles mapped to 0..255 ("none" keeps pixels). */
  normalise: "none" | "stretch"
  det: {
    /** Longest side the detector sees (downscale above it). */
    maxSide: number
    /** Shortest side the detector sees (upscale below it, capped by maxSide). */
    minSide: number
    /** Probability above which a map pixel is text. */
    threshold: number
    /** Mean probability a blob needs to be a line. */
    boxThreshold: number
    /** DB unclip ratio: how far a shrunk text kernel grows back out. */
    unclip: number
  }
  rec: {
    /** Which recogniser reads a line: "en" only, "multi" only, or "en+multi" (both, Japanese wins when found). */
    mode: "en" | "multi" | "en+multi"
    /** Lines per recogniser call (strips padded to the widest of the batch). 1 = one call per line. */
    batch: number
    /** A strip's zero padding rounds its width up to a multiple of this (at least 320 wide). 1 = no rounding. */
    padMultiple: number
  }
  /** Lines read with a lower mean character probability are dropped. */
  minConfidence: number
  /** Two lines share a row when their centres are closer than this share of the taller height. */
  rowOverlap: number
}

// Version 2 (2026-11-29, docs/OCR-BENCH.md): contrast stretch, detector at 1280 px, unclip 1.5,
// strip padding in steps of 160 px. Version 1 was NoteMind <= 1.3.0: none, 1600, 1.6, 1.
export const OCR_CONFIG: OcrConfig = {
  version: 2,
  models: {
    det: { file: "ch_PP-OCRv5_det_mobile.onnx", sha256: "4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae", bytes: 4819576 },
    rec: { file: "en_PP-OCRv5_rec_mobile.onnx", sha256: "c3461add59bb4323ecba96a492ab75e06dda42467c9e3d0c18db5d1d21924be8", bytes: 7872351 },
    recMulti: { file: "ch_PP-OCRv5_rec_mobile.onnx", sha256: "5825fc7ebf84ae7a412be049820b4d86d77620f204a041697b0494669b1742c5", bytes: 16631306 },
  },
  normalise: "stretch",
  det: { maxSide: 1280, minSide: 640, threshold: 0.3, boxThreshold: 0.5, unclip: 1.5 },
  rec: { mode: "en+multi", batch: 1, padMultiple: 160 },
  minConfidence: 0.5,
  rowOverlap: 0.45,
}

/** OCR_CONFIG with some values replaced (the benchmark's variants). */
export function withConfig(change: { normalise?: OcrConfig["normalise"]; det?: Partial<OcrConfig["det"]>; rec?: Partial<OcrConfig["rec"]>; minConfidence?: number; rowOverlap?: number }, base: OcrConfig = OCR_CONFIG): OcrConfig {
  return { ...base, ...change, det: { ...base.det, ...change.det }, rec: { ...base.rec, ...change.rec }, models: base.models }
}

// MARK: - The runtime seam

/** Runs one model on one float32 NCHW tensor and returns its first output. */
export type RunModel = (model: ModelName, input: Float32Array, dims: number[]) => Promise<{ data: Float32Array; dims: readonly number[] }>

/** Decoded pixels, RGBA 8-bit, row-major, no padding. Alpha composes over white. */
export interface Rgba { width: number; height: number; data: Uint8Array | Uint8ClampedArray }
/** Pixels read through a tone map: each channel, composed over white, is looked up in `map` (the contrast stretch without a copy). */
export interface MappedRgba extends Rgba { map: Uint8Array }

export interface OcrWord { text: string; x: number; y: number; width: number; height: number }
/** A line of text; boxes are fractions of the picture, top-left origin. */
export interface OcrLine { text: string; confidence: number; x: number; y: number; width: number; height: number; words: OcrWord[] }
export interface OcrResult {
  lines: OcrLine[]
  /** lines in reading order: rows top to bottom, a row's lines left to right joined by a space. */
  text: string
  timing: { detect: number; recognise: number; boxes: number; recCalls: number }
}

/** A recogniser's alphabet, or a loader for it (called once, when a line first needs that recogniser). */
export type AlphabetSource = string[] | (() => Promise<string[]>)
export interface Alphabets { rec: AlphabetSource; recMulti?: AlphabetSource }

export interface ReadOptions {
  config?: OcrConfig
  /** "auto" follows config.rec.mode; "en" reads with the English recogniser only. */
  language?: "auto" | "en"
  shouldStop?: () => boolean
  now?: () => number
  /**
   * Told about each array the read no longer uses: the tensors it built and the
   * outputs `run` returned. An app that owns them may free them at once
   * instead of waiting for the garbage collector; the read never touches them again.
   */
  release?: (data: Float32Array) => void
}

const stop = (shouldStop?: () => boolean): void => {
  if (shouldStop?.()) throw Object.assign(new Error("cancelled"), { name: "AbortError" })
}
const length = (x: number, y: number): number => Math.sqrt(x * x + y * y)

// MARK: - Model metadata

function varint(bytes: Uint8Array, at: number): [number, number] {
  let value = 0, scale = 1, next = at
  for (;;) {
    if (next >= bytes.length) throw new Error("ONNX: truncated varint")
    const byte = bytes[next++]!
    value += (byte & 0x7f) * scale
    if ((byte & 0x80) === 0) return [value, next]
    scale *= 128
  }
}
function* fields(bytes: Uint8Array): Generator<[number, Uint8Array]> {
  let at = 0
  while (at < bytes.length) {
    const [tag, next] = varint(bytes, at)
    at = next
    const field = Math.floor(tag / 8), wire = tag & 7
    if (wire === 0) at = varint(bytes, at)[1]
    else if (wire === 1) at += 8
    else if (wire === 5) at += 4
    else if (wire === 2) { const [size, start] = varint(bytes, at); yield [field, bytes.subarray(start, start + size)]; at = start + size }
    else throw new Error(`ONNX: wire type ${wire}`)
  }
}
function utf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(bytes)
  let out = ""
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i]!
    const n = b < 0x80 ? 1 : b < 0xe0 ? 2 : b < 0xf0 ? 3 : 4
    let cp = n === 1 ? b : b & (0xff >> (n + 1))
    for (let k = 1; k < n; k += 1) cp = cp * 64 + (bytes[i + k]! & 0x3f)
    out += String.fromCodePoint(cp)
    i += n
  }
  return out
}

/** The CTC alphabet a PaddleOCR recogniser carries in its "character" metadata: blank first, space last. */
export function ctcAlphabet(model: Uint8Array): string[] | null {
  for (const [field, body] of fields(model)) {
    if (field !== 14) continue
    let key = "", value = ""
    for (const [inner, text] of fields(body)) {
      if (inner === 1) key = utf8(text)
      else if (inner === 2) value = utf8(text)
    }
    if (key === "character") return alphabetFromKeys(value)
  }
  return null
}

/** The same alphabet from the dictionary text (one character per line), for apps that ship it beside the model. */
export function alphabetFromKeys(keys: string): string[] {
  return ["", ...keys.split(/\r?\n/).filter((line, at, all) => line !== "" || at < all.length - 1), " "]
}

// MARK: - Pixels

/** The contrast stretch's tone map: luminance percentiles (0.5% and 99.5%) to full range, per channel alike; null when the picture needs none. Integer maths only. */
export function contrastMap(image: Rgba): Uint8Array | null {
  const { width, height, data } = image
  const histogram = new Uint32Array(256)
  const luma = (o: number): number => {
    const a = data[o + 3]!
    const r = (data[o]! * a + 255 * (255 - a) + 127) / 255 | 0, g = (data[o + 1]! * a + 255 * (255 - a) + 127) / 255 | 0, b = (data[o + 2]! * a + 255 * (255 - a) + 127) / 255 | 0
    return (r * 77 + g * 150 + b * 29) >> 8
  }
  const step = Math.max(1, Math.floor((width * height) / 262144))
  let count = 0
  for (let p = 0; p < width * height; p += step) { histogram[luma(p * 4)]! += 1; count += 1 }
  const at = (share: number): number => {
    const want = Math.floor(count * share)
    let seen = 0
    for (let v = 0; v < 256; v += 1) { seen += histogram[v]!; if (seen > want) return v }
    return 255
  }
  const lo = at(0.005), hi = at(0.995)
  if (hi - lo < 16 || (lo <= 8 && hi >= 247)) return null
  const map = new Uint8Array(256)
  for (let v = 0; v < 256; v += 1) map[v] = v <= lo ? 0 : v >= hi ? 255 : ((v - lo) * 255 + ((hi - lo) >> 1)) / (hi - lo) | 0
  return map
}

/** The contrast-stretched picture as a new opaque RGBA copy (readText samples through the map instead, without the copy). */
export function stretchContrast(image: Rgba): Rgba {
  const map = contrastMap(image)
  if (!map) return image
  const { width, height, data } = image
  const out = new Uint8Array(width * height * 4)
  for (let o = 0; o < out.length; o += 4) {
    const a = data[o + 3]!
    for (let c = 0; c < 3; c += 1) out[o + c] = map[(data[o + c]! * a + 255 * (255 - a) + 127) / 255 | 0]!
    out[o + 3] = 255
  }
  return { width, height, data: out }
}

/** Bilinear sampler at pixel centres, alpha composed over white (then through the tone map, if any). */
function sampler(image: Rgba | MappedRgba): (x: number, y: number, out: Float32Array) => void {
  const { width, height, data } = image
  const map = (image as MappedRgba).map
  if (map) {
    // Exactly what sampling the opaque stretched copy gives: its alpha is 1, so v * 1 + 255 * (1 - 1) is v.
    const tone = (o: number, c: number): number => { const a = data[o + 3]!; return map[(data[o + c]! * a + 255 * (255 - a) + 127) / 255 | 0]! }
    return (x, y, out) => {
      const fx = Math.min(width - 1, Math.max(0, x - 0.5)), fy = Math.min(height - 1, Math.max(0, y - 0.5))
      const x0 = Math.floor(fx), y0 = Math.floor(fy)
      const x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1)
      const ax = fx - x0, ay = fy - y0
      const p00 = (y0 * width + x0) * 4, p10 = (y0 * width + x1) * 4, p01 = (y1 * width + x0) * 4, p11 = (y1 * width + x1) * 4
      for (let c = 0; c < 3; c += 1) {
        const top = tone(p00, c) * (1 - ax) + tone(p10, c) * ax
        const bottom = tone(p01, c) * (1 - ax) + tone(p11, c) * ax
        out[c] = top * (1 - ay) + bottom * ay
      }
    }
  }
  return (x, y, out) => {
    const fx = Math.min(width - 1, Math.max(0, x - 0.5)), fy = Math.min(height - 1, Math.max(0, y - 0.5))
    const x0 = Math.floor(fx), y0 = Math.floor(fy)
    const x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1)
    const ax = fx - x0, ay = fy - y0
    const p00 = (y0 * width + x0) * 4, p10 = (y0 * width + x1) * 4, p01 = (y1 * width + x0) * 4, p11 = (y1 * width + x1) * 4
    const a00 = data[p00 + 3]! / 255, a10 = data[p10 + 3]! / 255, a01 = data[p01 + 3]! / 255, a11 = data[p11 + 3]! / 255
    for (let c = 0; c < 3; c += 1) {
      const top = (data[p00 + c]! * a00 + 255 * (1 - a00)) * (1 - ax) + (data[p10 + c]! * a10 + 255 * (1 - a10)) * ax
      const bottom = (data[p01 + c]! * a01 + 255 * (1 - a01)) * (1 - ax) + (data[p11 + c]! * a11 + 255 * (1 - a11)) * ax
      out[c] = top * (1 - ay) + bottom * ay
    }
  }
}

export interface Point { x: number; y: number }

/** Samples the quad origin + s*u + t*v (s, t in 0..1) into outW x outH RGB, k x k supersampled when shrinking. */
function sampleQuad(image: Rgba, origin: Point, u: Point, v: Point, outW: number, outH: number, each: (index: number, r: number, g: number, b: number) => void): void {
  const take = sampler(image)
  const k = Math.max(1, Math.min(4, Math.ceil(Math.max(length(u.x, u.y) / outW, length(v.x, v.y) / outH))))
  // float32 scratch and results, as the shipped pipeline rounds them (kept byte-identical).
  const rgb = new Float32Array(3), n = k * k
  for (let j = 0; j < outH; j += 1) {
    for (let i = 0; i < outW; i += 1) {
      let r = 0, g = 0, b = 0
      for (let sj = 0; sj < k; sj += 1) {
        for (let si = 0; si < k; si += 1) {
          const s = (i + (si + 0.5) / k) / outW, t = (j + (sj + 0.5) / k) / outH
          take(origin.x + u.x * s + v.x * t, origin.y + u.y * s + v.y * t, rgb)
          r += rgb[0]!; g += rgb[1]!; b += rgb[2]!
        }
      }
      each(j * outW + i, Math.fround(r / n), Math.fround(g / n), Math.fround(b / n))
    }
  }
}

// MARK: - Detection

export interface LineBox { center: Point; u: Point; v: Point; halfWidth: number; halfHeight: number; score: number }

/** The detector's input size: scaled into [minSide, maxSide], each side a multiple of 32. */
export function detectorSize(width: number, height: number, det: OcrConfig["det"] = OCR_CONFIG.det): { width: number; height: number } {
  let scale = 1
  if (Math.max(width, height) > det.maxSide) scale = det.maxSide / Math.max(width, height)
  else if (Math.min(width, height) < det.minSide) scale = Math.min(det.minSide / Math.min(width, height), det.maxSide / Math.max(width, height))
  const round = (side: number) => Math.max(32, Math.round((side * scale) / 32) * 32)
  return { width: round(width), height: round(height) }
}

const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225]

/** The detector tensor [1, 3, h, w]: BGR, ImageNet mean/std. */
export function detectorInput(image: Rgba, size: { width: number; height: number }): Float32Array {
  const plane = size.width * size.height, out = new Float32Array(plane * 3)
  sampleQuad(image, { x: 0, y: 0 }, { x: image.width, y: 0 }, { x: 0, y: image.height }, size.width, size.height, (p, r, g, b) => {
    out[p] = (b / 255 - MEAN[0]!) / STD[0]!
    out[plane + p] = (g / 255 - MEAN[1]!) / STD[1]!
    out[2 * plane + p] = (r / 255 - MEAN[2]!) / STD[2]!
  })
  return out
}

const cross = (o: Point, a: Point, b: Point): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)

export function convexHull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  if (sorted.length <= 2) return sorted
  const lower: Point[] = [], upper: Point[] = []
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop()
    lower.push(p)
  }
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const p = sorted[i]!
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop()
    upper.push(p)
  }
  upper.pop(); lower.pop()
  return lower.concat(upper)
}

/** Minimum-area rectangle; u runs along the line (rightwards), v across it (downwards). */
export function minAreaRect(points: Point[]): Omit<LineBox, "score"> {
  const hull = convexHull(points)
  let best = { area: Infinity, center: { x: 0, y: 0 }, u: { x: 1, y: 0 }, w: 0, h: 0 }
  const edges = hull.length >= 2 ? hull.length : 1
  for (let i = 0; i < edges; i += 1) {
    const a = hull[i] ?? { x: 0, y: 0 }, b = hull[(i + 1) % hull.length] ?? a
    let ux = b.x - a.x, uy = b.y - a.y
    const size = length(ux, uy)
    if (size === 0) { ux = 1; uy = 0 } else { ux /= size; uy /= size }
    let minS = Infinity, maxS = -Infinity, minT = Infinity, maxT = -Infinity
    for (const p of hull) {
      const s = p.x * ux + p.y * uy, t = -p.x * uy + p.y * ux
      minS = Math.min(minS, s); maxS = Math.max(maxS, s); minT = Math.min(minT, t); maxT = Math.max(maxT, t)
    }
    const area = (maxS - minS) * (maxT - minT)
    if (area < best.area) {
      const cs = (minS + maxS) / 2, ct = (minT + maxT) / 2
      best = { area, center: { x: cs * ux - ct * uy, y: cs * uy + ct * ux }, u: { x: ux, y: uy }, w: maxS - minS, h: maxT - minT }
    }
  }
  let u = best.u, w = best.w, h = best.h
  const swap = h > w * 1.25 ? true : w > h * 1.25 ? false : Math.abs(u.y) > Math.abs(u.x)
  if (swap) { u = { x: -u.y, y: u.x }; [w, h] = [h, w] }
  if (u.x < 0 || (u.x === 0 && u.y < 0)) u = { x: -u.x, y: -u.y }
  const v = { x: -u.y, y: u.x }
  return { center: best.center, u, v: v.y < 0 ? { x: -v.x, y: -v.y } : v, halfWidth: w / 2, halfHeight: h / 2 }
}

/** DB post-processing: 8-connected blobs above threshold, their min-area boxes, scored and unclipped (map pixels). */
export function linesInMap(map: Float32Array, width: number, height: number, det: OcrConfig["det"] = OCR_CONFIG.det): LineBox[] {
  const label = new Int32Array(width * height), lines: LineBox[] = [], stack: number[] = []
  let next = 0
  for (let start = 0; start < width * height; start += 1) {
    if (label[start] !== 0 || map[start]! <= det.threshold) continue
    next += 1
    label[start] = next
    stack.push(start)
    const rowMin = new Map<number, number>(), rowMax = new Map<number, number>()
    let count = 0, sum = 0
    while (stack.length > 0) {
      const at = stack.pop()!
      const x = at % width, y = (at - x) / width
      count += 1
      sum += map[at]!
      if (!(rowMin.get(y)! <= x)) rowMin.set(y, x)
      if (!(rowMax.get(y)! >= x)) rowMax.set(y, x)
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy
        if (ny < 0 || ny >= height) continue
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx
          if (nx < 0 || nx >= width || (dx === 0 && dy === 0)) continue
          const n = ny * width + nx
          if (label[n] === 0 && map[n]! > det.threshold) { label[n] = next; stack.push(n) }
        }
      }
    }
    if (count < 4) continue
    const points: Point[] = []
    for (const [y, x] of rowMin) {
      const right = rowMax.get(y)!
      points.push({ x, y }, { x: x + 1, y }, { x, y: y + 1 }, { x: x + 1, y: y + 1 }, { x: right, y }, { x: right + 1, y }, { x: right, y: y + 1 }, { x: right + 1, y: y + 1 })
    }
    const rect = minAreaRect(points)
    if (Math.min(rect.halfWidth, rect.halfHeight) * 2 < 3) continue
    const score = sum / count
    if (score < det.boxThreshold) continue
    const w = rect.halfWidth * 2, h = rect.halfHeight * 2
    const grow = (w * h * det.unclip) / (2 * (w + h))
    lines.push({ ...rect, halfWidth: rect.halfWidth + grow, halfHeight: rect.halfHeight + grow, score })
  }
  return lines
}

/** A map-pixel box in picture pixels (the two scales differ only by the rounding to 32). */
function toPicture(box: LineBox, scaleX: number, scaleY: number): LineBox {
  const at = (p: Point) => ({ x: p.x * scaleX, y: p.y * scaleY })
  const e0 = at({ x: box.center.x - box.u.x * box.halfWidth, y: box.center.y - box.u.y * box.halfWidth })
  const e1 = at({ x: box.center.x + box.u.x * box.halfWidth, y: box.center.y + box.u.y * box.halfWidth })
  const s0 = at({ x: box.center.x - box.v.x * box.halfHeight, y: box.center.y - box.v.y * box.halfHeight })
  const s1 = at({ x: box.center.x + box.v.x * box.halfHeight, y: box.center.y + box.v.y * box.halfHeight })
  const halfWidth = length(e1.x - e0.x, e1.y - e0.y) / 2, halfHeight = length(s1.x - s0.x, s1.y - s0.y) / 2
  const u = { x: (e1.x - e0.x) / (2 * halfWidth || 1), y: (e1.y - e0.y) / (2 * halfWidth || 1) }
  const v = { x: (s1.x - s0.x) / (2 * halfHeight || 1), y: (s1.y - s0.y) / (2 * halfHeight || 1) }
  return { center: at(box.center), u, v, halfWidth, halfHeight, score: box.score }
}

// MARK: - Recognition

export const REC_HEIGHT = 48
const REC_MIN_WIDTH = 320, REC_MAX_WIDTH = 3200

export interface Strip { data: Float32Array; width: number; padded: number; origin: Point; along: Point; across: Point }

export type StripShape = Omit<Strip, "data">

/** Where a line box's strip lies and how wide it is, without sampling it (cheap; strips are sampled when read). */
export function stripShape(box: LineBox, padMultiple = 1): StripShape {
  let u = box.u, v = box.v, hw = box.halfWidth, hh = box.halfHeight
  if (hh * 2 >= hw * 2 * 1.5) { const nu = v, nv = { x: -u.x, y: -u.y }; u = nu; v = nv; [hw, hh] = [hh, hw] }
  const along = { x: u.x * hw * 2, y: u.y * hw * 2 }, across = { x: v.x * hh * 2, y: v.y * hh * 2 }
  const origin = { x: box.center.x - u.x * hw - v.x * hh, y: box.center.y - u.y * hw - v.y * hh }
  const width = Math.max(1, Math.min(REC_MAX_WIDTH, Math.ceil((REC_HEIGHT * hw) / Math.max(1e-6, hh))))
  const padded = Math.max(REC_MIN_WIDTH, Math.ceil(width / Math.max(1, padMultiple)) * Math.max(1, padMultiple))
  return { width, padded, origin, along, across }
}

/** Samples a strip: upright at 48 px high, [-1, 1] BGR, zero-padded to its padded width. */
export function sampleStrip(image: Rgba, shape: StripShape): Strip {
  const { width, padded, origin, along, across } = shape, plane = padded * REC_HEIGHT
  const data = new Float32Array(plane * 3)
  sampleQuad(image, origin, along, across, width, REC_HEIGHT, (p, r, g, b) => {
    const y = (p - (p % width)) / width, at = y * padded + (p % width)
    data[at] = b / 127.5 - 1
    data[plane + at] = g / 127.5 - 1
    data[2 * plane + at] = r / 127.5 - 1
  })
  return { data, ...shape }
}

/** A line box cut out upright at 48 px high, [-1, 1] BGR, zero-padded to at least 320 wide. */
export function cutStrip(image: Rgba, box: LineBox, padMultiple = 1): Strip {
  return sampleStrip(image, stripShape(box, padMultiple))
}

export interface Emitted { char: string; first: number; last: number; probability: number }

/** Greedy CTC: argmax per step (lowest class on ties), repeats merged, blanks (class 0) dropped. */
export function ctcDecode(probabilities: Float32Array, steps: number, classes: number, alphabet: string[]): Emitted[] {
  const out: Emitted[] = []
  let previous = -1
  for (let t = 0; t < steps; t += 1) {
    let best = 0, bestP = -Infinity
    const row = t * classes
    for (let c = 0; c < classes; c += 1) { const p = probabilities[row + c]!; if (p > bestP) { bestP = p; best = c } }
    if (best !== 0 && best === previous && out.length > 0) { const last = out[out.length - 1]!; last.last = t; last.probability = Math.max(last.probability, bestP) }
    else if (best !== 0) out.push({ char: alphabet[best] ?? "", first: t, last: t, probability: bestP })
    previous = best
  }
  return out
}

/** A decoded strip as a line with word boxes; stepWidth is the strip pixels per CTC step. */
export function lineFrom(emitted: Emitted[], stepWidth: number, strip: StripShape, pictureWidth: number, pictureHeight: number): OcrLine | null {
  const text = emitted.map(one => one.char).join("").replace(/\s+/g, " ").trim()
  if (text === "") return null
  const kept = emitted.filter(one => one.char.trim() !== "")
  const confidence = kept.reduce((sum, one) => sum + one.probability, 0) / Math.max(1, kept.length)
  const boxBetween = (from: number, to: number) => {
    const s0 = Math.max(0, Math.min(1, from / strip.width)), s1 = Math.max(0, Math.min(1, to / strip.width))
    const xs: number[] = [], ys: number[] = []
    for (const s of [s0, s1]) for (const t of [0, 1]) {
      xs.push(Math.max(0, Math.min(pictureWidth, strip.origin.x + strip.along.x * s + strip.across.x * t)))
      ys.push(Math.max(0, Math.min(pictureHeight, strip.origin.y + strip.along.y * s + strip.across.y * t)))
    }
    const x = Math.min(...xs), y = Math.min(...ys)
    return { x: x / pictureWidth, y: y / pictureHeight, width: (Math.max(...xs) - x) / pictureWidth, height: (Math.max(...ys) - y) / pictureHeight }
  }
  const words: OcrWord[] = []
  let current: Emitted[] = []
  const flush = () => {
    if (current.length === 0) return
    const from = current[0]!.first * stepWidth, to = (current[current.length - 1]!.last + 1) * stepWidth
    words.push({ text: current.map(one => one.char).join(""), ...boxBetween(from - stepWidth / 2, to + stepWidth / 2) })
    current = []
  }
  for (const one of emitted) { if (one.char.trim() === "") flush(); else current.push(one) }
  flush()
  return { text, confidence, ...boxBetween(0, strip.width), words }
}

export const hasJapanese = (text: string): boolean => /[぀-ヿㇰ-ㇿ㐀-䶿一-鿿ｦ-ﾝ]/.test(text)

/** The multilingual reading wins when it found Japanese and is not clearly less sure. */
export function pickReading(english: OcrLine | null, multi: OcrLine | null): OcrLine | null {
  if (multi && hasJapanese(multi.text) && multi.confidence >= (english?.confidence ?? 0) - 0.05) return multi
  return english
}

interface Reader { model: ModelName; alphabet: AlphabetSource; lines: Map<number, OcrLine | null> }

/**
 * Reads every strip with each reader, `batch` strips at a time (grouped by
 * width so padding stays small). A group is sampled, read by every reader and
 * released before the next, so only one group of strips is ever held.
 */
async function recogniseAll(run: RunModel, readers: Reader[], shapes: StripShape[], batch: number, image: Rgba, options: ReadOptions): Promise<number> {
  const { shouldStop, release } = options
  const order = shapes.map((_, i) => i).sort((a, b) => shapes[a]!.padded - shapes[b]!.padded || a - b)
  const size = Math.max(1, batch), alphabets = new Map<Reader, string[]>()
  let calls = 0
  for (let at = 0; at < order.length; at += size) {
    stop(shouldStop)
    const group = order.slice(at, at + size)
    const width = Math.max(...group.map(i => shapes[i]!.padded)), plane = REC_HEIGHT * width
    const strips = group.map(i => sampleStrip(image, shapes[i]!))
    let input: Float32Array
    // A single unpadded strip IS the input: one buffer with two names, read by
    // every reader and released once, as `input`, after the group. Release a
    // strip early only in the batched branch below, where it was copied.
    if (group.length === 1 && strips[0]!.padded === width) input = strips[0]!.data
    else {
      input = new Float32Array(group.length * 3 * plane)
      strips.forEach((strip, n) => {
        const from = strip.padded * REC_HEIGHT
        for (let c = 0; c < 3; c += 1) for (let y = 0; y < REC_HEIGHT; y += 1) {
          input.set(strip.data.subarray(c * from + y * strip.padded, c * from + (y + 1) * strip.padded), n * 3 * plane + c * plane + y * width)
        }
      })
      for (const strip of strips) release?.(strip.data)
    }
    try {
      for (const reader of readers) {
        let alphabet = alphabets.get(reader)
        if (!alphabet) {
          alphabet = typeof reader.alphabet === "function" ? await reader.alphabet() : reader.alphabet
          alphabets.set(reader, alphabet)
          stop(shouldStop)
        }
        const out = await run(reader.model, input, [group.length, 3, REC_HEIGHT, width])
        calls += 1
        try {
          const steps = out.dims[1]!, classes = out.dims[2]!
          if (classes !== alphabet.length) throw new Error(`the ${reader.model} recogniser has ${classes} classes and its alphabet ${alphabet.length}`)
          group.forEach((i, n) => {
            const emitted = ctcDecode(out.data.subarray(n * steps * classes, (n + 1) * steps * classes), steps, classes, alphabet!)
            reader.lines.set(i, lineFrom(emitted, width / Math.max(1, steps), shapes[i]!, image.width, image.height))
          })
        } finally { release?.(out.data) }
        stop(shouldStop)
      }
    } finally { release?.(input) }
  }
  return calls
}

// MARK: - Reading order

/**
 * Rows, top to bottom; a row's lines left to right, joined by one space.
 * Lines are taken top-first (then leftmost); each joins the earliest-made row
 * whose centre is within rowOverlap x the taller of the two heights.
 */
export function readingOrder(lines: readonly { text: string; x: number; y: number; height: number }[], rowOverlap = OCR_CONFIG.rowOverlap): string {
  const sorted = lines.map((line, at) => ({ line, at })).sort((a, b) => a.line.y - b.line.y || a.line.x - b.line.x || a.at - b.at)
  const rows: { cy: number; height: number; order: number; lines: { text: string; x: number; at: number }[] }[] = []
  for (const { line, at } of sorted) {
    const cy = line.y + line.height / 2
    const row = rows.find(r => Math.abs(r.cy - cy) < Math.max(r.height, line.height) * rowOverlap)
    if (row) { row.lines.push({ text: line.text, x: line.x, at }); row.height = Math.max(row.height, line.height) }
    else rows.push({ cy, height: line.height, order: rows.length, lines: [{ text: line.text, x: line.x, at }] })
  }
  rows.sort((a, b) => a.cy - b.cy || a.order - b.order)
  return rows.map(r => r.lines.sort((a, b) => a.x - b.x || a.at - b.at).map(l => l.text).join(" ")).join("\n")
}

// MARK: - The whole read

/** Reads a picture: detect lines, recognise each, order them. */
export async function readText(image: Rgba, run: RunModel, alphabets: Alphabets, options: ReadOptions = {}): Promise<OcrResult> {
  const config = options.config ?? OCR_CONFIG, now = options.now ?? (() => Date.now()), { shouldStop, release } = options
  const started = now()
  const tone = config.normalise === "stretch" ? contrastMap(image) : null
  const source: Rgba | MappedRgba = tone ? { width: image.width, height: image.height, data: image.data, map: tone } : image
  {
    const size = detectorSize(source.width, source.height, config.det)
    stop(shouldStop)
    const detInput = detectorInput(source, size)
    let boxes: LineBox[]
    try {
      const map = await run("det", detInput, [1, 3, size.height, size.width])
      try {
        stop(shouldStop)
        const mapH = map.dims[2]!, mapW = map.dims[3]!
        boxes = linesInMap(map.data, mapW, mapH, config.det).map(box => toPicture(box, source.width / mapW, source.height / mapH))
      } finally { release?.(map.data) }
    } finally { release?.(detInput) }
    const detect = now() - started

    const shapes = boxes.map(box => stripShape(box, config.rec.padMultiple))
    const mode = options.language === "en" || !alphabets.recMulti ? "en" : config.rec.mode
    const en: Reader = { model: "rec", alphabet: alphabets.rec, lines: new Map() }
    const multi: Reader | undefined = alphabets.recMulti ? { model: "recMulti", alphabet: alphabets.recMulti, lines: new Map() } : undefined
    const readers = mode === "multi" ? [multi!] : mode === "en+multi" ? [en, multi!] : [en]
    const recCalls = await recogniseAll(run, readers, shapes, config.rec.batch, source, options)
    const chosen = shapes.map((_, i) => mode === "multi" ? multi!.lines.get(i) ?? null
      : mode === "en+multi" ? pickReading(en.lines.get(i) ?? null, multi!.lines.get(i) ?? null) : en.lines.get(i) ?? null)
    const lines = chosen.filter((line): line is OcrLine => !!line && line.confidence >= config.minConfidence)
    lines.sort((a, b) => (a.y + a.height / 2) - (b.y + b.height / 2) || a.x - b.x)
    return { lines, text: readingOrder(lines, config.rowOverlap), timing: { detect, recognise: now() - started - detect, boxes: boxes.length, recCalls } }
  }
}
