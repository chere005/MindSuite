// Stand-ins for the phones' resamplers, for the OCR resize fixtures
// (tools/ocr-resize/make-fixtures.mjs). macOS only.
//   ios      CGContext draw at the default interpolation into an exact-size
//            bitmap, JPEG through ImageIO: what expo-image-manipulator's
//            UIGraphicsImageRenderer + UIImage.jpegData do on iOS.
//   android  bilinear sampling, pixel centres aligned, no mipmaps: what
//            Bitmap.createScaledBitmap(filter = true) does; JPEG through
//            ImageIO (the phone uses Skia's libjpeg-turbo; the quality matches).
// Usage: resample <ios|android> <in.jpg> <out.jpg> <width> <height> <quality>
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let a = CommandLine.arguments
guard a.count == 7, let w = Int(a[4]), let h = Int(a[5]), let q = Double(a[6]) else { FileHandle.standardError.write("usage: resample <ios|android> in out width height quality\n".data(using: .utf8)!); exit(2) }
let space = CGColorSpace(name: CGColorSpace.sRGB)!
guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: a[2]) as CFURL, nil), let image = CGImageSourceCreateImageAtIndex(src, 0, nil) else { exit(3) }
func ctx(_ w: Int, _ h: Int) -> CGContext { CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)! }
var out: CGImage
if a[1] == "ios" {
  let c = ctx(w, h)
  c.interpolationQuality = .default
  c.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
  out = c.makeImage()!
} else {
  let sw = image.width, sh = image.height
  let s = ctx(sw, sh); s.draw(image, in: CGRect(x: 0, y: 0, width: sw, height: sh))
  let sp = s.data!.bindMemory(to: UInt8.self, capacity: sw * sh * 4)
  let d = ctx(w, h); let dp = d.data!.bindMemory(to: UInt8.self, capacity: w * h * 4)
  let fx = Double(sw) / Double(w), fy = Double(sh) / Double(h)
  for y in 0..<h {
    let syf = max(0, min(Double(sh - 1), (Double(y) + 0.5) * fy - 0.5)); let y0 = Int(syf), y1 = min(sh - 1, y0 + 1), ty = syf - Double(y0)
    for x in 0..<w {
      let sxf = max(0, min(Double(sw - 1), (Double(x) + 0.5) * fx - 0.5)); let x0 = Int(sxf), x1 = min(sw - 1, x0 + 1), tx = sxf - Double(x0)
      for k in 0..<4 {
        let p = { (xx: Int, yy: Int) in Double(sp[(yy * sw + xx) * 4 + k]) }
        let v = (p(x0, y0) * (1 - tx) + p(x1, y0) * tx) * (1 - ty) + (p(x0, y1) * (1 - tx) + p(x1, y1) * tx) * ty
        dp[(y * w + x) * 4 + k] = UInt8(max(0, min(255, v.rounded())))
      }
    }
  }
  out = d.makeImage()!
}
let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: a[3]) as CFURL, UTType.jpeg.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(dest, out, [kCGImageDestinationLossyCompressionQuality: q] as CFDictionary)
if !CGImageDestinationFinalize(dest) { exit(4) }
