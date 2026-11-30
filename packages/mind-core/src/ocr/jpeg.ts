// jpeg: a baseline JPEG decoder in plain TypeScript, so a photo reaches the
// OCR pipeline as the same pixels on every platform. The OCR benchmark found
// that macOS ImageIO and libjpeg hand back slightly different pixels for one
// photo, and that this alone changes the text read on 4 of 6 photos; one
// shared decoder removes that difference.
//
// Scope: baseline and extended sequential Huffman (SOF0/SOF1), 8-bit,
// greyscale or YCbCr (or Adobe RGB), any sampling factors, restart intervals,
// multi-scan baseline, and the EXIF orientation. What phone cameras and image
// pickers write. Progressive (SOF2), arithmetic coding, 12-bit and CMYK throw
// UnsupportedJpeg, and the caller decides what to do instead.
//
// Determinism: integer IDCT (the libjpeg "islow" algorithm, exact in doubles
// with floor division), integer colour conversion and a fixed triangle filter
// for 2x chroma upsampling. No Math.cos, no float rounding differences.

import type { Rgba } from "./ppocr-core"

export class UnsupportedJpeg extends Error {
  constructor(message: string) { super(message); this.name = "UnsupportedJpeg" }
}

export const isJpeg = (bytes: Uint8Array): boolean => bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff

export const MAX_JPEG_PIXELS = 50_000_000

const ZIGZAG = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21,
  28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61,
  54, 47, 55, 62, 63,
])

interface HuffTable { lut: Uint16Array; maxcode: Int32Array; valptr: Int32Array; mincode: Int32Array; values: Uint8Array }

function buildHuffman(counts: Uint8Array, values: Uint8Array): HuffTable {
  const lut = new Uint16Array(256), maxcode = new Int32Array(18).fill(-1), valptr = new Int32Array(17), mincode = new Int32Array(17)
  let code = 0, k = 0
  for (let len = 1; len <= 16; len += 1) {
    const n = counts[len - 1]!
    valptr[len] = k
    mincode[len] = code
    for (let i = 0; i < n; i += 1) {
      if (len <= 8) {
        const shift = 8 - len, base = code << shift
        for (let fill = 0; fill < 1 << shift; fill += 1) lut[base | fill] = (len << 8) | values[k]!
      }
      code += 1
      k += 1
    }
    maxcode[len] = n > 0 ? code - 1 : -1
    code <<= 1
  }
  return { lut, maxcode, valptr, mincode, values }
}

interface Component { id: number; h: number; v: number; tq: number; plane: Uint8Array; planeW: number; planeH: number; pred: number; dc: number; ac: number; blocksW: number; blocksH: number }

const DESCALE = (x: number, n: number): number => Math.floor((x + 2 ** (n - 1)) / 2 ** n)
const F_0_298 = 2446, F_0_390 = 3196, F_0_541 = 4433, F_0_765 = 6270, F_0_899 = 7373, F_1_175 = 9633, F_1_501 = 12299
const F_1_847 = 15137, F_1_961 = 16069, F_2_053 = 16819, F_2_562 = 20995, F_3_072 = 25172
const CONST_BITS = 13, PASS1 = 2

/** libjpeg's accurate integer IDCT of one dequantised block (natural order), into a plane. */
function idct(coef: Int32Array, ws: Float64Array, out: Uint8Array, at: number, stride: number): void {
  for (let c = 0; c < 8; c += 1) {
    const i1 = coef[8 + c]!, i2 = coef[16 + c]!, i3 = coef[24 + c]!, i4 = coef[32 + c]!, i5 = coef[40 + c]!, i6 = coef[48 + c]!, i7 = coef[56 + c]!
    if (i1 === 0 && i2 === 0 && i3 === 0 && i4 === 0 && i5 === 0 && i6 === 0 && i7 === 0) {
      const dc = coef[c]! * 4
      for (let r = 0; r < 8; r += 1) ws[r * 8 + c] = dc
      continue
    }
    const z1 = (i2 + i6) * F_0_541
    const t2 = z1 - i6 * F_1_847, t3 = z1 + i2 * F_0_765
    const t0 = (coef[c]! + i4) * 8192, t1 = (coef[c]! - i4) * 8192
    const t10 = t0 + t3, t13 = t0 - t3, t11 = t1 + t2, t12 = t1 - t2
    let o0 = i7, o1 = i5, o2 = i3, o3 = i1
    const y1 = o0 + o3, y2 = o1 + o2, y3 = o0 + o2, y4 = o1 + o3
    const y5 = (y3 + y4) * F_1_175
    o0 *= F_0_298; o1 *= F_2_053; o2 *= F_3_072; o3 *= F_1_501
    const a1 = -y1 * F_0_899, a2 = -y2 * F_2_562, a3 = -y3 * F_1_961 + y5, a4 = -y4 * F_0_390 + y5
    o0 += a1 + a3; o1 += a2 + a4; o2 += a2 + a3; o3 += a1 + a4
    const n = CONST_BITS - PASS1
    ws[c] = DESCALE(t10 + o3, n); ws[56 + c] = DESCALE(t10 - o3, n)
    ws[8 + c] = DESCALE(t11 + o2, n); ws[48 + c] = DESCALE(t11 - o2, n)
    ws[16 + c] = DESCALE(t12 + o1, n); ws[40 + c] = DESCALE(t12 - o1, n)
    ws[24 + c] = DESCALE(t13 + o0, n); ws[32 + c] = DESCALE(t13 - o0, n)
  }
  const n = CONST_BITS + PASS1 + 3
  for (let r = 0; r < 8; r += 1) {
    const w = r * 8
    const i0 = ws[w]!, i1 = ws[w + 1]!, i2 = ws[w + 2]!, i3 = ws[w + 3]!, i4 = ws[w + 4]!, i5 = ws[w + 5]!, i6 = ws[w + 6]!, i7 = ws[w + 7]!
    const z1 = (i2 + i6) * F_0_541
    const t2 = z1 - i6 * F_1_847, t3 = z1 + i2 * F_0_765
    const t0 = (i0 + i4) * 8192, t1 = (i0 - i4) * 8192
    const t10 = t0 + t3, t13 = t0 - t3, t11 = t1 + t2, t12 = t1 - t2
    let o0 = i7, o1 = i5, o2 = i3, o3 = i1
    const y1 = o0 + o3, y2 = o1 + o2, y3 = o0 + o2, y4 = o1 + o3
    const y5 = (y3 + y4) * F_1_175
    o0 *= F_0_298; o1 *= F_2_053; o2 *= F_3_072; o3 *= F_1_501
    const a1 = -y1 * F_0_899, a2 = -y2 * F_2_562, a3 = -y3 * F_1_961 + y5, a4 = -y4 * F_0_390 + y5
    o0 += a1 + a3; o1 += a2 + a4; o2 += a2 + a3; o3 += a1 + a4
    const row = at + r * stride
    const put = (x: number, v: number) => { const s = DESCALE(v, n) + 128; out[row + x] = s < 0 ? 0 : s > 255 ? 255 : s }
    put(0, t10 + o3); put(7, t10 - o3); put(1, t11 + o2); put(6, t11 - o2)
    put(2, t12 + o1); put(5, t12 - o1); put(3, t13 + o0); put(4, t13 - o0)
  }
}

/** EXIF orientation (1..8) from an APP1 body, 1 when absent or unreadable. */
function exifOrientation(body: Uint8Array): number {
  if (body.length < 14 || String.fromCharCode(body[0]!, body[1]!, body[2]!, body[3]!) !== "Exif") return 1
  const t = 6, little = body[t] === 0x49
  const u16 = (o: number) => little ? body[o]! | (body[o + 1]! << 8) : (body[o]! << 8) | body[o + 1]!
  const u32 = (o: number) => little ? (body[o]! | (body[o + 1]! << 8) | (body[o + 2]! << 16)) + body[o + 3]! * 16777216 : body[o]! * 16777216 + ((body[o + 1]! << 16) | (body[o + 2]! << 8) | body[o + 3]!)
  const ifd = t + u32(t + 4)
  if (ifd + 2 > body.length) return 1
  const count = u16(ifd)
  for (let i = 0; i < count; i += 1) {
    const e = ifd + 2 + i * 12
    if (e + 12 > body.length) return 1
    if (u16(e) === 0x0112) { const v = u16(e + 8); return v >= 1 && v <= 8 ? v : 1 }
  }
  return 1
}

/** Applies an EXIF orientation so the picture stands upright. */
export function orient(image: Rgba, orientation: number): Rgba {
  if (orientation <= 1 || orientation > 8) return image
  const { width: w, height: h, data } = image
  const swap = orientation >= 5
  const ow = swap ? h : w, oh = swap ? w : h
  const out = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let nx: number, ny: number
    switch (orientation) {
      case 2: nx = w - 1 - x; ny = y; break
      case 3: nx = w - 1 - x; ny = h - 1 - y; break
      case 4: nx = x; ny = h - 1 - y; break
      case 5: nx = y; ny = x; break
      case 6: nx = h - 1 - y; ny = x; break
      case 7: nx = h - 1 - y; ny = w - 1 - x; break
      default: nx = y; ny = w - 1 - x; break
    }
    const s = (y * w + x) * 4, d = (ny * ow + nx) * 4
    out[d] = data[s]!; out[d + 1] = data[s + 1]!; out[d + 2] = data[s + 2]!; out[d + 3] = data[s + 3]!
  }
  return { width: ow, height: oh, data: out }
}

/** Decodes a baseline JPEG to RGBA, upright per its EXIF orientation. */
export function decodeJpeg(bytes: Uint8Array, options: { ignoreOrientation?: boolean } = {}): Rgba {
  if (!isJpeg(bytes)) throw new Error("not a JPEG")
  const quant: Int32Array[] = []
  const dcTables: HuffTable[] = [], acTables: HuffTable[] = []
  let frame: { width: number; height: number; components: Component[]; hmax: number; vmax: number; mcusX: number; mcusY: number } | null = null
  let restart = 0, orientation = 1, adobeTransform = -1
  let pos = 2
  const u16 = (o: number) => (bytes[o]! << 8) | bytes[o + 1]!
  const coef = new Int32Array(64), ws = new Float64Array(64)

  const decodeScan = (scan: Component[]): void => {
    const f = frame!
    let buf = 0, cnt = 0, markerHit = false
    const fill = () => {
      while (cnt <= 24) {
        let b = 0
        if (!markerHit && pos < bytes.length) {
          b = bytes[pos]!
          if (b === 0xff) {
            const next = bytes[pos + 1]
            if (next === 0x00) pos += 2
            else { markerHit = true; b = 0 }
          } else pos += 1
        }
        buf = ((buf << 8) | b) >>> 0
        cnt += 8
      }
    }
    const consume = (n: number) => { cnt -= n; buf = cnt === 0 ? 0 : (buf & (0xffffffff >>> (32 - cnt))) >>> 0 }
    const peek = (n: number) => (buf >>> (cnt - n)) & ((1 << n) - 1)
    const decode = (t: HuffTable): number => {
      fill()
      const e = t.lut[peek(8)]!
      if (e !== 0) { consume(e >> 8); return e & 0xff }
      for (let len = 9; len <= 16; len += 1) {
        const code = peek(len)
        if (code <= t.maxcode[len]!) { consume(len); return t.values[t.valptr[len]! + code - t.mincode[len]!]! }
      }
      throw new Error("JPEG: bad Huffman code")
    }
    const receive = (s: number): number => {
      if (s === 0) return 0
      fill()
      const v = peek(s)
      consume(s)
      return v < 1 << (s - 1) ? v - (1 << s) + 1 : v
    }
    const block = (c: Component, bx: number, by: number) => {
      coef.fill(0)
      const q = quant[c.tq]
      if (!q) throw new Error("JPEG: missing quantisation table")
      const dc = dcTables[c.dc], ac = acTables[c.ac]
      if (!dc || !ac) throw new Error("JPEG: missing Huffman table")
      c.pred += receive(decode(dc))
      coef[0] = c.pred * q[0]!
      for (let k = 1; k < 64;) {
        const rs = decode(ac), s = rs & 15, r = rs >> 4
        if (s === 0) { if (r === 15) { k += 16; continue } break }
        k += r
        if (k > 63) break
        const z = ZIGZAG[k]!
        coef[z] = receive(s) * q[z]!
        k += 1
      }
      if (bx < c.blocksW && by < c.blocksH) idct(coef, ws, c.plane, by * 8 * c.planeW + bx * 8, c.planeW)
    }
    const resetAtRestart = () => {
      buf = 0; cnt = 0; markerHit = false
      for (const c of scan) c.pred = 0
      // Find the RSTn marker (normally right here) and step past it.
      while (pos + 1 < bytes.length && !(bytes[pos] === 0xff && bytes[pos + 1]! >= 0xd0 && bytes[pos + 1]! <= 0xd7)) {
        if (bytes[pos] === 0xff && bytes[pos + 1] !== 0 && bytes[pos + 1] !== 0xff) return
        pos += 1
      }
      if (pos + 1 < bytes.length) pos += 2
    }
    for (const c of scan) c.pred = 0
    let mcu = 0
    if (scan.length === 1) {
      const c = scan[0]!
      // A non-interleaved scan covers the component's own blocks only.
      const w = Math.ceil(Math.ceil((f.width * c.h) / f.hmax) / 8), h = Math.ceil(Math.ceil((f.height * c.v) / f.vmax) / 8)
      for (let by = 0; by < h; by += 1) for (let bx = 0; bx < w; bx += 1) {
        if (restart && mcu > 0 && mcu % restart === 0) resetAtRestart()
        block(c, bx, by)
        mcu += 1
      }
    } else {
      for (let my = 0; my < f.mcusY; my += 1) for (let mx = 0; mx < f.mcusX; mx += 1) {
        if (restart && mcu > 0 && mcu % restart === 0) resetAtRestart()
        for (const c of scan) for (let v = 0; v < c.v; v += 1) for (let h = 0; h < c.h; h += 1) block(c, mx * c.h + h, my * c.v + v)
        mcu += 1
      }
    }
  }

  while (pos < bytes.length) {
    if (bytes[pos] !== 0xff) { pos += 1; continue }
    const marker = bytes[pos + 1]!
    if (marker === 0xff) { pos += 1; continue }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { pos += 2; continue }
    if (marker === 0xd9) break
    if (pos + 4 > bytes.length) break
    const len = u16(pos + 2), body = bytes.subarray(pos + 4, pos + 2 + len)
    const after = pos + 2 + len
    if (marker === 0xdb) {
      for (let o = 0; o < body.length;) {
        const pq = body[o]! >> 4, tq = body[o]! & 15
        o += 1
        const table = new Int32Array(64)
        for (let i = 0; i < 64; i += 1) { table[ZIGZAG[i]!] = pq ? (body[o]! << 8) | body[o + 1]! : body[o]!; o += pq ? 2 : 1 }
        quant[tq] = table
      }
    } else if (marker === 0xc4) {
      for (let o = 0; o < body.length;) {
        const tc = body[o]! >> 4, th = body[o]! & 15
        const counts = body.subarray(o + 1, o + 17)
        let total = 0
        for (let i = 0; i < 16; i += 1) total += counts[i]!
        const values = body.subarray(o + 17, o + 17 + total)
        ;(tc === 0 ? dcTables : acTables)[th] = buildHuffman(counts, values)
        o += 17 + total
      }
    } else if (marker === 0xc0 || marker === 0xc1) {
      if (body[0] !== 8) throw new UnsupportedJpeg(`${body[0]}-bit JPEG`)
      const height = u16(pos + 5), width = u16(pos + 7), n = body[5]!
      if (width === 0 || height === 0) throw new UnsupportedJpeg("JPEG with no height (DNL)")
      if (width * height > MAX_JPEG_PIXELS) throw new Error("JPEG: too many pixels")
      if (n !== 1 && n !== 3) throw new UnsupportedJpeg(`${n}-component JPEG`)
      const raw = Array.from({ length: n }, (_, i) => ({ id: body[6 + i * 3]!, h: body[7 + i * 3]! >> 4, v: body[7 + i * 3]! & 15, tq: body[8 + i * 3]! }))
      const hmax = Math.max(...raw.map(c => c.h)), vmax = Math.max(...raw.map(c => c.v))
      const mcusX = Math.ceil(width / (8 * hmax)), mcusY = Math.ceil(height / (8 * vmax))
      const components = raw.map(c => {
        const blocksW = mcusX * c.h, blocksH = mcusY * c.v
        return { ...c, blocksW, blocksH, planeW: blocksW * 8, planeH: blocksH * 8, plane: new Uint8Array(blocksW * 8 * blocksH * 8), pred: 0, dc: 0, ac: 0 }
      })
      frame = { width, height, components, hmax, vmax, mcusX, mcusY }
    } else if (marker === 0xc2 || marker === 0xc6 || marker === 0xca || marker === 0xce) {
      throw new UnsupportedJpeg("progressive JPEG")
    } else if ((marker >= 0xc3 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      throw new UnsupportedJpeg(`JPEG process 0x${marker.toString(16)}`)
    } else if (marker === 0xcc) {
      throw new UnsupportedJpeg("arithmetic-coded JPEG")
    } else if (marker === 0xdd) {
      restart = u16(pos + 4)
    } else if (marker === 0xe1) {
      if (orientation === 1) orientation = exifOrientation(body)
    } else if (marker === 0xee) {
      if (body.length >= 12 && String.fromCharCode(body[0]!, body[1]!, body[2]!, body[3]!, body[4]!) === "Adobe") adobeTransform = body[11]!
    } else if (marker === 0xda) {
      if (!frame) throw new Error("JPEG: scan before frame")
      const n = body[0]!, scan: Component[] = []
      for (let i = 0; i < n; i += 1) {
        const c = frame.components.find(one => one.id === body[1 + i * 2])
        if (!c) throw new Error("JPEG: scan names an unknown component")
        c.dc = body[2 + i * 2]! >> 4
        c.ac = body[2 + i * 2]! & 15
        scan.push(c)
      }
      pos = after
      decodeScan(scan)
      continue
    }
    pos = after
  }
  if (!frame) throw new Error("JPEG: no frame")
  const { width, height, components, hmax, vmax } = frame
  const out = new Uint8Array(width * height * 4)
  // Each component sampled at output pixel centres: a 2x factor uses
  // libjpeg's triangle filter (3/4, 1/4), 1x copies, any other factor repeats.
  const axis = (size: number, factor: number, limit: number) => {
    const i0 = new Int32Array(size), i1 = new Int32Array(size), w0 = new Int32Array(size)
    for (let x = 0; x < size; x += 1) {
      if (factor === 2) {
        const half = x >> 1, other = x & 1 ? Math.min(limit - 1, half + 1) : Math.max(0, half - 1)
        i0[x] = half; i1[x] = other; w0[x] = 3
      } else { const s = Math.min(limit - 1, Math.floor(x / factor)); i0[x] = s; i1[x] = s; w0[x] = 4 }
    }
    return { i0, i1, w0 }
  }
  const planes = components.map(c => {
    const fx = hmax / c.h, fy = vmax / c.v
    const limitX = Math.ceil((width * c.h) / hmax), limitY = Math.ceil((height * c.v) / vmax)
    const ax = axis(width, Number.isInteger(fx) ? fx : 1, limitX), ay = axis(height, Number.isInteger(fy) ? fy : 1, limitY)
    return { c, ax, ay, simple: fx === 1 && fy === 1 }
  })
  const sampleAt = (p: (typeof planes)[number], x: number, y: number): number => {
    const { c, ax, ay } = p
    if (p.simple) return c.plane[y * c.planeW + x]!
    const r0 = ay.i0[y]! * c.planeW, r1 = ay.i1[y]! * c.planeW, wy0 = ay.w0[y]!, wy1 = 4 - wy0
    const x0 = ax.i0[x]!, x1 = ax.i1[x]!, wx0 = ax.w0[x]!, wx1 = 4 - wx0
    return (c.plane[r0 + x0]! * wx0 * wy0 + c.plane[r0 + x1]! * wx1 * wy0 + c.plane[r1 + x0]! * wx0 * wy1 + c.plane[r1 + x1]! * wx1 * wy1 + 8) >> 4
  }
  const rgb = components.length === 3 && (adobeTransform === 0 || (adobeTransform === -1 && components[0]!.id === 82 && components[1]!.id === 71 && components[2]!.id === 66))
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const o = (y * width + x) * 4
    if (components.length === 1) {
      const g = sampleAt(planes[0]!, x, y)
      out[o] = g; out[o + 1] = g; out[o + 2] = g
    } else {
      const Y = sampleAt(planes[0]!, x, y), cb = sampleAt(planes[1]!, x, y), cr = sampleAt(planes[2]!, x, y)
      if (rgb) { out[o] = Y; out[o + 1] = cb; out[o + 2] = cr }
      else {
        const b = cb - 128, r = cr - 128
        const R = Y + ((91881 * r + 32768) >> 16), G = Y + ((-22554 * b - 46802 * r + 32768) >> 16), B = Y + ((116130 * b + 32768) >> 16)
        out[o] = R < 0 ? 0 : R > 255 ? 255 : R
        out[o + 1] = G < 0 ? 0 : G > 255 ? 255 : G
        out[o + 2] = B < 0 ? 0 : B > 255 ? 255 : B
      }
    }
    out[o + 3] = 255
  }
  const image = { width, height, data: out }
  return options.ignoreOrientation ? image : orient(image, orientation)
}
