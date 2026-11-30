// engine: the one OCR engine every MealMind platform runs. Everything but the
// ONNX session lives here — decoding the picture, the shared PP-OCRv5
// pipeline (ppocr-core.ts), model loading and caching, cancellation and
// per-word confidence. A platform supplies only an OcrRuntime: how to read a
// model file's bytes and how to open an ONNX session on it
// (onnxruntime-react-native on iOS/Android, onnxruntime-web in a browser and
// the desktop shell, onnxruntime-node in tests).

import { decodeJpeg, isJpeg, jpegLayout } from "./jpeg"
import { decodePng, isPng } from "./png"
import { OCR_CONFIG, ctcAlphabet, ctcDecode, readText, type Emitted, type ModelName, type OcrConfig, type OcrLine, type OcrWord, type Rgba, type RunModel } from "./ppocr-core"

export class UnsupportedImage extends Error {
  constructor(message: string) { super(message); this.name = "UnsupportedImage" }
}

/**
 * The one picture size every platform reads (2026-11-29, the owner: "resize
 * on device first"). A photo whose longest side is larger is resized by the
 * platform's own image pipeline BEFORE the shared decoder sees it
 * (expo-image-manipulator on iOS and Android, createImageBitmap/canvas in a
 * browser and in MindSuite Desktop), to exactly resizeTarget(): longest side
 * PHOTO_MAX_SIDE, so the JS decoder never touches 12 MP. Only the resampler
 * differs per platform; its pixels differ slightly, so a resized photo reads
 * as text equal within a tolerance on every platform, not byte for byte
 * (MealMind app/test/ocr-consistency.test.ts). A picture at or below it is
 * read from its own bytes, untouched, as before.
 *
 * 2560: on the 23 rendered 12 MP phone photos of MealMind's resize benchmark
 * (MealMind ARCHITECTURE.md, "From photo"), the smallest target whose mean
 * CER stays within ~0.1 pt of reading the full 12 MP (2048 and below lose
 * 0.4-1.9 pt on photos taken from further away, where lines are small).
 */
export const PHOTO_MAX_SIDE = 2560

/**
 * How a native resize is stored for the shared decoder: JPEG at this quality.
 * JPEG, not PNG: at 2560 px it decodes ~37% faster in an interpreter (the
 * phones' Hermes) and is ~4.7x smaller to read, with CER within noise of PNG.
 */
export const PHOTO_JPEG_QUALITY = 0.95

/**
 * The exact size a picture of width x height (upright, after its EXIF
 * orientation) is resized to before reading, or null when it is read as it is.
 * Every platform asks for BOTH sides, so none rounds the short side its own way.
 */
export function resizeTarget(width: number, height: number, maxSide = PHOTO_MAX_SIDE): { width: number; height: number } | null {
  const longest = Math.max(width, height)
  if (!(longest > maxSide)) return null
  const scale = maxSide / longest
  return width >= height
    ? { width: maxSide, height: Math.max(1, Math.round(height * scale)) }
    : { width: Math.max(1, Math.round(width * scale)), height: maxSide }
}

/**
 * A picture file's UPRIGHT size (after its EXIF orientation) and that
 * orientation, from its headers alone: JPEG (SOFn + APP1) or PNG (IHDR).
 * Null for anything else (HEIC, WebP) or a header it cannot find. The
 * platforms ask this before decoding, so a picture at or below the target is
 * never decoded just to learn its size, and a photo that is resized is
 * resized to resizeTarget() of the size it is seen at.
 */
export function pictureLayout(bytes: Uint8Array): { width: number; height: number; orientation: number } | null {
  if (isJpeg(bytes)) {
    const l = jpegLayout(bytes)
    if (!l || l.width === 0 || l.height === 0) return null
    return l.orientation >= 5 ? { width: l.height, height: l.width, orientation: l.orientation } : l
  }
  if (isPng(bytes) && bytes.length >= 24) {
    const u32 = (o: number) => bytes[o]! * 16777216 + ((bytes[o + 1]! << 16) | (bytes[o + 2]! << 8) | bytes[o + 3]!)
    if (String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!) !== "IHDR") return null
    const width = u32(16), height = u32(20)
    return width > 0 && height > 0 ? { width, height, orientation: 1 } : null
  }
  return null
}

/**
 * Decodes a JPEG or PNG file with the shared JS decoders (never the
 * platform's). With maxSide the result is shrinkToFit(picture, maxSide); a
 * JPEG shrinks while it decodes, so a phone never holds the full-size picture.
 */
export function decodeImage(bytes: Uint8Array, maxSide?: number): Rgba {
  if (isJpeg(bytes)) return decodeJpeg(bytes, { maxSide })
  if (isPng(bytes)) return maxSide ? shrinkToFit(decodePng(bytes), maxSide) : decodePng(bytes)
  throw new UnsupportedImage("only JPEG and PNG pictures can be read")
}

/**
 * Shrinks a picture whose longest side exceeds maxSide by the smallest whole
 * factor that fits, averaging each factor x factor box (integer maths, so
 * every platform gets the same pixels). A 4032 x 3024 phone photo becomes
 * 2016 x 1512: plenty for 48 px recogniser strips, a quarter of the work.
 */
export function shrinkToFit(image: Rgba, maxSide: number): Rgba {
  const factor = Math.ceil(Math.max(image.width, image.height) / Math.max(1, maxSide))
  if (factor <= 1) return image
  const width = Math.floor(image.width / factor), height = Math.floor(image.height / factor)
  const out = new Uint8Array(width * height * 4), n = factor * factor, src = image.data, stride = image.width * 4
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    let r = 0, g = 0, b = 0, a = 0
    for (let dy = 0; dy < factor; dy += 1) {
      let p = (y * factor + dy) * stride + x * factor * 4
      for (let dx = 0; dx < factor; dx += 1) { r += src[p]!; g += src[p + 1]!; b += src[p + 2]!; a += src[p + 3]!; p += 4 }
    }
    const o = (y * width + x) * 4
    out[o] = Math.floor((r + (n >> 1)) / n); out[o + 1] = Math.floor((g + (n >> 1)) / n)
    out[o + 2] = Math.floor((b + (n >> 1)) / n); out[o + 3] = Math.floor((a + (n >> 1)) / n)
  }
  return { width, height, data: out }
}

/** One open ONNX session: run it on one float32 tensor, get its first output. */
export interface OcrSession { run(input: Float32Array, dims: number[]): Promise<{ data: Float32Array; dims: readonly number[] }> }

/** What differs per platform. Both are called lazily, once per model. */
export interface OcrRuntime {
  /** The model file's bytes (read once, for the recogniser's alphabet). */
  modelBytes(model: ModelName): Promise<Uint8Array>
  /** Opens a session on the model. */
  openSession(model: ModelName): Promise<OcrSession>
}

export interface ScoredWord extends OcrWord { confidence: number }
export interface ScoredLine extends Omit<OcrLine, "words"> { words: ScoredWord[] }
export interface PageReading {
  lines: ScoredLine[]
  text: string
  /** The size of the picture read (after orientation and shrinking). */
  width: number
  height: number
  timing: { decode: number; detect: number; recognise: number; boxes: number; recCalls: number }
}

export interface EngineOptions {
  config?: OcrConfig
  /** Read with the English recogniser only (skips the 16.6 MB multilingual model). */
  language?: "auto" | "en"
  /** Longest side read (default PHOTO_MAX_SIDE); a larger picture the platform did not
   *  resize first shrinks by a whole factor (shrinkToFit) instead. */
  maxSide?: number
  now?: () => number
}

export interface ReadCall {
  shouldStop?: () => boolean
  /** Reports each stage, so a progress line can move. */
  onStage?: (stage: "decode" | "load" | "read") => void
}

const later = () => new Promise<void>(resolve => setTimeout(resolve, 0))

/** The text a decoded strip becomes, exactly as ppocr-core's lineFrom writes it. */
const textOf = (emitted: Emitted[]): string => emitted.map(one => one.char).join("").replace(/\s+/g, " ").trim()

/** Per-word mean character probability, in lineFrom's word order. */
function wordConfidences(emitted: Emitted[]): number[] {
  const out: number[] = []
  let sum = 0, count = 0
  const flush = () => { if (count > 0) out.push(sum / count); sum = 0; count = 0 }
  for (const one of emitted) { if (one.char.trim() === "") flush(); else { sum += one.probability; count += 1 } }
  flush()
  return out
}

/** A line's confidence exactly as ppocr-core's lineFrom computes it (same sum, same order). */
const lineConfidence = (emitted: Emitted[]): number => {
  const kept = emitted.filter(one => one.char.trim() !== "")
  return kept.reduce((sum, one) => sum + one.probability, 0) / Math.max(1, kept.length)
}

/** One recogniser output, as the line it reads and its words' confidences. */
export interface DecodedStrip { text: string; confidence: number; words: number[] }

/**
 * Each line read, with its words' own confidences. A line is matched to the
 * recogniser output it came from by its text AND its confidence (the same
 * double lineFrom computes), so two lines that read alike ("1 tsp salt"
 * twice) each keep their own scores.
 */
export function scoreLines(lines: readonly OcrLine[], decoded: readonly DecodedStrip[]): ScoredLine[] {
  const byKey = new Map<string, number[][]>()
  for (const d of decoded) {
    const key = `${d.confidence}\u0000${d.text}`, list = byKey.get(key) ?? []
    list.push(d.words)
    byKey.set(key, list)
  }
  return lines.map(line => {
    const scores = byKey.get(`${line.confidence}\u0000${line.text}`)?.shift() ?? []
    return { ...line, words: line.words.map((w, i) => ({ ...w, confidence: scores[i] ?? line.confidence })) }
  })
}

export interface OcrEngine {
  /** Reads one picture file (JPEG or PNG bytes). */
  read(bytes: Uint8Array, call?: ReadCall): Promise<PageReading>
  /** Reads already-decoded pixels (the platform decoder's, where the shared one cannot). */
  readPixels(image: Rgba, call?: ReadCall): Promise<PageReading>
  /** Loads the models now (they otherwise load on the first read). */
  warm(): Promise<void>
  readonly config: OcrConfig
}

export function createOcrEngine(runtime: OcrRuntime, options: EngineOptions = {}): OcrEngine {
  const config = options.config ?? OCR_CONFIG
  const language = options.language ?? "auto"
  const maxSide = options.maxSide ?? PHOTO_MAX_SIDE
  const now = options.now ?? (() => Date.now())
  const wanted: ModelName[] = language === "en" || config.rec.mode === "en" ? ["det", "rec"] : config.rec.mode === "multi" ? ["det", "recMulti"] : ["det", "rec", "recMulti"]
  const sessions = new Map<ModelName, Promise<OcrSession>>()
  const alphabets = new Map<ModelName, Promise<string[]>>()
  const session = (m: ModelName) => {
    let s = sessions.get(m)
    if (!s) { s = runtime.openSession(m); s.catch(() => sessions.delete(m)); sessions.set(m, s) }
    return s
  }
  const alphabet = (m: ModelName) => {
    let a = alphabets.get(m)
    if (!a) {
      a = runtime.modelBytes(m).then(bytes => {
        const found = ctcAlphabet(bytes)
        if (!found) throw new Error(`the ${m} model carries no alphabet`)
        return found
      })
      a.catch(() => alphabets.delete(m))
      alphabets.set(m, a)
    }
    return a
  }
  const warm = async () => {
    await Promise.all(wanted.map(m => Promise.all([session(m), m === "det" ? null : alphabet(m)])))
  }

  const readPixels = async (picture: Rgba, call: ReadCall = {}, decodeMs = 0): Promise<PageReading> => {
    const image = shrinkToFit(picture, maxSide)
    call.onStage?.("load")
    await warm()
    call.onStage?.("read")
    const rec = wanted.includes("rec") ? await alphabet("rec") : null
    const recMulti = wanted.includes("recMulti") ? await alphabet("recMulti") : null
    // Every recogniser output decoded once more here, so each line read can
    // carry its words' own confidences (scoreLines matches them up).
    const decoded: DecodedStrip[] = []
    const run: RunModel = async (model, input, dims) => {
      const out = await (await session(model)).run(input, dims)
      if (model !== "det") {
        const letters = model === "rec" ? rec : recMulti
        const [n, steps, classes] = [out.dims[0] ?? 1, out.dims[1] ?? 0, out.dims[2] ?? 0]
        if (letters && classes === letters.length) for (let i = 0; i < n; i += 1) {
          const emitted = ctcDecode(out.data.subarray(i * steps * classes, (i + 1) * steps * classes), steps, classes, letters)
          decoded.push({ text: textOf(emitted), confidence: lineConfidence(emitted), words: wordConfidences(emitted) })
        }
      }
      return out
    }
    await later()
    const result = await readText(image, run, recMulti ? { rec: rec ?? recMulti, recMulti } : { rec: rec! }, { config, language, shouldStop: call.shouldStop, now })
    const lines = scoreLines(result.lines, decoded)
    return { lines, text: result.text, width: image.width, height: image.height, timing: { decode: decodeMs, ...result.timing } }
  }

  return {
    config,
    warm,
    readPixels: (image, call) => readPixels(image, call),
    read: async (bytes, call = {}) => {
      call.onStage?.("decode")
      await later()
      const started = now()
      const image = decodeImage(bytes, maxSide)
      return readPixels(image, call, now() - started)
    },
  }
}
