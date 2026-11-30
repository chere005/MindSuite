// png: a portable PNG decoder (every colour type and bit depth, Adam7) to RGBA
// 8-bit, on the inflate beside it. NoteMind's src/ocr/png.ts leans on
// node:zlib; this one runs on Hermes, JavaScriptCore and V8 alike, so a PNG
// gives the OCR pipeline the same pixels on every platform.

import { inflateZlib } from "./inflate"
import type { Rgba } from "./ppocr-core"

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
export const MAX_PIXELS = 40_000_000
const PASSES: [number, number, number, number][] = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]

export const isPng = (bytes: Uint8Array): boolean => bytes.length > 8 && SIGNATURE.every((value, at) => bytes[at] === value)

const u32 = (b: Uint8Array, at: number): number => ((b[at]! << 24) >>> 0) + (b[at + 1]! << 16) + (b[at + 2]! << 8) + b[at + 3]!

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/** Reverses the scanline filters of one (sub-)image in place; returns the rows and where the next image starts. */
function unfilter(data: Uint8Array, offset: number, width: number, height: number, bitsPerPixel: number): { rows: Uint8Array; stride: number; next: number } {
  const stride = Math.ceil((width * bitsPerPixel) / 8), bpp = Math.max(1, bitsPerPixel >> 3)
  const rows = new Uint8Array(stride * height)
  let at = offset
  for (let y = 0; y < height; y += 1) {
    if (at + 1 + stride > data.length) throw new Error("PNG: truncated image data")
    const filter = data[at++]!, row = y * stride, prior = row - stride
    for (let x = 0; x < stride; x += 1) {
      const raw = data[at + x]!
      const a = x >= bpp ? rows[row + x - bpp]! : 0, b = y > 0 ? rows[prior + x]! : 0, c = y > 0 && x >= bpp ? rows[prior + x - bpp]! : 0
      let v: number
      switch (filter) {
        case 0: v = raw; break
        case 1: v = raw + a; break
        case 2: v = raw + b; break
        case 3: v = raw + ((a + b) >> 1); break
        case 4: v = raw + paeth(a, b, c); break
        default: throw new Error(`PNG: filter ${filter}`)
      }
      rows[row + x] = v & 0xff
    }
    at += stride
  }
  return { rows, stride, next: at }
}

/** Decodes a PNG to RGBA 8-bit (16-bit samples keep their high byte; tRNS honoured). */
export function decodePng(bytes: Uint8Array): Rgba {
  if (!isPng(bytes)) throw new Error("not a PNG")
  let at = 8, width = 0, height = 0, depth = 0, colour = 0, interlace = 0
  let palette: Uint8Array | null = null, trns: Uint8Array | null = null
  const chunks: Uint8Array[] = []
  let total = 0
  while (at + 8 <= bytes.length) {
    const size = u32(bytes, at), type = String.fromCharCode(bytes[at + 4]!, bytes[at + 5]!, bytes[at + 6]!, bytes[at + 7]!)
    const body = bytes.subarray(at + 8, at + 8 + size)
    if (body.length !== size) throw new Error("PNG: truncated chunk")
    if (type === "IHDR") {
      width = u32(body, 0); height = u32(body, 4); depth = body[8]!; colour = body[9]!; interlace = body[12]!
      if (body[10] !== 0 || body[11] !== 0) throw new Error("PNG: unknown compression or filter method")
    } else if (type === "PLTE") palette = body
    else if (type === "tRNS") trns = body
    else if (type === "IDAT") { chunks.push(body); total += size }
    else if (type === "IEND") break
    at += 12 + size
  }
  if (width <= 0 || height <= 0) throw new Error("PNG: no header")
  if (width * height > MAX_PIXELS) throw new Error("PNG: too many pixels")
  const channels = colour === 0 ? 1 : colour === 2 ? 3 : colour === 3 ? 1 : colour === 4 ? 2 : colour === 6 ? 4 : 0
  if (channels === 0) throw new Error(`PNG: colour type ${colour}`)
  if (![1, 2, 4, 8, 16].includes(depth)) throw new Error(`PNG: bit depth ${depth}`)
  if (colour === 3 && !palette) throw new Error("PNG: palette missing")
  const joined = new Uint8Array(total)
  let o = 0
  for (const c of chunks) { joined.set(c, o); o += c.length }
  const bitsPerPixel = channels * depth
  // What the rows hold (each with its filter byte); Adam7's seven passes add at
  // most one filter byte per pass row, well inside twice that.
  const expected = (Math.ceil((width * bitsPerPixel) / 8) + 1) * height + 64
  const data = inflateZlib(joined, expected, expected * 2)
  const out = new Uint8Array(width * height * 4)
  const maxValue = (1 << depth) - 1
  // Transparent colour keys, compared on the full-depth sample.
  const keyGrey = trns && colour === 0 && trns.length >= 2 ? (trns[0]! << 8) | trns[1]! : -1
  const keyRgb = trns && colour === 2 && trns.length >= 6 ? [(trns[0]! << 8) | trns[1]!, (trns[2]! << 8) | trns[3]!, (trns[4]! << 8) | trns[5]!] : null
  const sample = (rows: Uint8Array, row: number, index: number): number => {
    if (depth === 8) return rows[row + index]!
    if (depth === 16) return (rows[row + index * 2]! << 8) | rows[row + index * 2 + 1]!
    const bit = index * depth
    return (rows[row + (bit >> 3)]! >> (8 - depth - (bit & 7))) & maxValue
  }
  const to8 = (v: number): number => depth === 16 ? v >> 8 : depth === 8 ? v : Math.round((v * 255) / maxValue)
  const put = (rows: Uint8Array, stride: number, x: number, y: number, px: number, py: number) => {
    const row = y * stride, p = (py * width + px) * 4
    if (colour === 3) {
      const i = sample(rows, row, x)
      out[p] = palette![i * 3] ?? 0; out[p + 1] = palette![i * 3 + 1] ?? 0; out[p + 2] = palette![i * 3 + 2] ?? 0
      out[p + 3] = trns && i < trns.length ? trns[i]! : 255
      return
    }
    const s0 = sample(rows, row, x * channels)
    if (channels <= 2) {
      const g = to8(s0)
      out[p] = g; out[p + 1] = g; out[p + 2] = g
      out[p + 3] = channels === 2 ? to8(sample(rows, row, x * channels + 1)) : s0 === keyGrey ? 0 : 255
      return
    }
    const s1 = sample(rows, row, x * channels + 1), s2 = sample(rows, row, x * channels + 2)
    out[p] = to8(s0); out[p + 1] = to8(s1); out[p + 2] = to8(s2)
    out[p + 3] = channels === 4 ? to8(sample(rows, row, x * channels + 3)) : keyRgb && s0 === keyRgb[0] && s1 === keyRgb[1] && s2 === keyRgb[2] ? 0 : 255
  }
  if (interlace === 0) {
    const { rows, stride } = unfilter(data, 0, width, height, bitsPerPixel)
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) put(rows, stride, x, y, x, y)
  } else {
    let offset = 0
    for (const [x0, y0, dx, dy] of PASSES) {
      const pw = Math.ceil((width - x0) / dx), ph = Math.ceil((height - y0) / dy)
      if (pw <= 0 || ph <= 0) continue
      const { rows, stride, next } = unfilter(data, offset, pw, ph, bitsPerPixel)
      offset = next
      for (let y = 0; y < ph; y += 1) for (let x = 0; x < pw; x += 1) put(rows, stride, x, y, x0 + x * dx, y0 + y * dy)
    }
  }
  return { width, height, data: out }
}
