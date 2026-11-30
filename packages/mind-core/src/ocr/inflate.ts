// inflate: a zlib/DEFLATE decoder (RFC 1950/1951) in plain TypeScript, for
// the PNG decoder beside it. No platform zlib: Hermes (React Native) has none,
// and the OCR pipeline must decode the same pixels everywhere.

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]

/** A canonical Huffman table: counts per length, symbols in code order. */
interface Huffman { counts: Uint16Array; symbols: Uint16Array }

function huffman(lengths: ArrayLike<number>, n: number): Huffman {
  const counts = new Uint16Array(16), offsets = new Uint16Array(16), symbols = new Uint16Array(n)
  for (let i = 0; i < n; i += 1) counts[lengths[i]!]! += 1
  counts[0] = 0
  for (let i = 1; i < 16; i += 1) offsets[i] = offsets[i - 1]! + counts[i - 1]!
  for (let i = 0; i < n; i += 1) if (lengths[i]! !== 0) symbols[offsets[lengths[i]!]!++] = i
  return { counts, symbols }
}

let FIXED: { lit: Huffman; dist: Huffman } | null = null
function fixedTables(): { lit: Huffman; dist: Huffman } {
  if (FIXED) return FIXED
  const lengths = new Uint8Array(288)
  for (let i = 0; i < 288; i += 1) lengths[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8
  const dist = new Uint8Array(30).fill(5)
  FIXED = { lit: huffman(lengths, 288), dist: huffman(dist, 30) }
  return FIXED
}

/**
 * Inflates a zlib stream (2-byte header, DEFLATE blocks, Adler-32 not
 * checked). Output past `limit` bytes throws: a small file that inflates to
 * gigabytes (a compression bomb) is refused, not allowed to exhaust memory.
 */
export function inflateZlib(input: Uint8Array, sizeHint = 0, limit = Infinity): Uint8Array {
  if (input.length < 2 || (input[0]! & 0x0f) !== 8 || ((input[0]! << 8) | input[1]!) % 31 !== 0) throw new Error("zlib: bad header")
  if (input[1]! & 0x20) throw new Error("zlib: preset dictionary")
  return inflateRaw(input.subarray(2), sizeHint, limit)
}

/** Inflates raw DEFLATE data, refusing output past `limit` bytes. */
export function inflateRaw(input: Uint8Array, sizeHint = 0, limit = Infinity): Uint8Array {
  let out = new Uint8Array(Math.max(1024, Math.min(sizeHint, limit))), length = 0
  let at = 0, bitBuf = 0, bitCount = 0
  const need = (extra: number) => {
    if (length + extra <= out.length) return
    if (length + extra > limit) throw new Error("inflate: more data than the picture holds")
    let size = out.length * 2
    while (size < length + extra) size *= 2
    const grown = new Uint8Array(size)
    grown.set(out.subarray(0, length))
    out = grown
  }
  const bits = (n: number): number => {
    while (bitCount < n) {
      if (at >= input.length) throw new Error("inflate: truncated")
      bitBuf |= input[at++]! << bitCount
      bitCount += 8
    }
    const v = bitBuf & ((1 << n) - 1)
    bitBuf >>>= n
    bitCount -= n
    return v
  }
  const decode = (h: Huffman): number => {
    let code = 0, first = 0, index = 0
    for (let len = 1; len < 16; len += 1) {
      code |= bits(1)
      const count = h.counts[len]!
      if (code - count < first) return h.symbols[index + (code - first)]!
      index += count
      first += count
      first <<= 1
      code <<= 1
    }
    throw new Error("inflate: bad code")
  }
  for (;;) {
    const last = bits(1), type = bits(2)
    if (type === 0) {
      bitBuf = 0; bitCount = 0
      if (at + 4 > input.length) throw new Error("inflate: truncated")
      const len = input[at]! | (input[at + 1]! << 8), nlen = input[at + 2]! | (input[at + 3]! << 8)
      if ((len ^ 0xffff) !== nlen) throw new Error("inflate: stored length")
      at += 4
      if (at + len > input.length) throw new Error("inflate: truncated")
      need(len)
      out.set(input.subarray(at, at + len), length)
      length += len
      at += len
    } else if (type === 1 || type === 2) {
      let lit: Huffman, dist: Huffman
      if (type === 1) ({ lit, dist } = fixedTables())
      else {
        const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4
        const codeLengths = new Uint8Array(19)
        for (let i = 0; i < hclen; i += 1) codeLengths[CODE_ORDER[i]!] = bits(3)
        const codes = huffman(codeLengths, 19)
        const lengths = new Uint8Array(hlit + hdist)
        for (let i = 0; i < hlit + hdist;) {
          const sym = decode(codes)
          if (sym < 16) lengths[i++] = sym
          else {
            let repeat = 0, value = 0
            if (sym === 16) { if (i === 0) throw new Error("inflate: repeat with no length"); value = lengths[i - 1]!; repeat = 3 + bits(2) }
            else if (sym === 17) repeat = 3 + bits(3)
            else repeat = 11 + bits(7)
            if (i + repeat > hlit + hdist) throw new Error("inflate: too many lengths")
            lengths.fill(value, i, i + repeat)
            i += repeat
          }
        }
        lit = huffman(lengths.subarray(0, hlit), hlit)
        dist = huffman(lengths.subarray(hlit), hdist)
      }
      for (;;) {
        const sym = decode(lit)
        if (sym < 256) { need(1); out[length++] = sym; continue }
        if (sym === 256) break
        const li = sym - 257
        if (li >= 29) throw new Error("inflate: bad length")
        const len = LENGTH_BASE[li]! + bits(LENGTH_EXTRA[li]!)
        const di = decode(dist)
        if (di >= 30) throw new Error("inflate: bad distance")
        const back = DIST_BASE[di]! + bits(DIST_EXTRA[di]!)
        if (back > length) throw new Error("inflate: distance too far")
        need(len)
        for (let k = 0; k < len; k += 1) { out[length] = out[length - back]!; length += 1 }
      }
    } else throw new Error("inflate: bad block type")
    if (last) break
  }
  return out.subarray(0, length)
}
