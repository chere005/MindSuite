// Stand-ins for the phones' resamplers, for the OCR resize fixtures
// (tools/ocr-resize/make-fixtures.mjs). macOS only. STAND-INS: neither ran
// on a phone; the real resize is expo-image-manipulator on the device.
//   ios      the photo turned upright from its EXIF (UIKit's FixOrientation),
//            drawn at the default interpolation into an exact-size DISPLAY P3
//            bitmap and stored as JPEG with that P3 profile: what
//            expo-image-manipulator's UIGraphicsImageRenderer (default format,
//            wide colour on every recent iPhone) + UIImage.jpegData do on iOS.
//            The shared decoder ignores ICC profiles, so it reads P3 values
//            as they are stored, as it does on the phone.
//   android  turned upright from its EXIF (Glide), then bilinear sampling,
//            pixel centres aligned, no mipmaps: what
//            Bitmap.createScaledBitmap(filter = true) does; JPEG through
//            ImageIO (the phone uses Skia's libjpeg-turbo; the quality matches).
//   exif6    not a resampler: stores the (upright) input turned a quarter
//            anticlockwise with EXIF orientation 6, at the given quality, so
//            it is seen upright only by a reader that applies EXIF: a phone
//            held sideways. Width and height are ignored.
// Usage: resample <ios|android|exif6> <in.jpg> <out.jpg> <width> <height> <quality>
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let a = CommandLine.arguments
guard a.count == 7, let w = Int(a[4]), let h = Int(a[5]), let q = Double(a[6]) else { FileHandle.standardError.write("usage: resample <ios|android|exif6> in out width height quality\n".data(using: .utf8)!); exit(2) }
let srgb = CGColorSpace(name: CGColorSpace.sRGB)!, p3 = CGColorSpace(name: CGColorSpace.displayP3)!
guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: a[2]) as CFURL, nil), let stored = CGImageSourceCreateImageAtIndex(src, 0, nil) else { exit(3) }
// Upright at full size: ImageIO applies the EXIF orientation, with no scaling at the stored long side.
let upright = CGImageSourceCreateThumbnailAtIndex(src, 0, [
  kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
  kCGImageSourceThumbnailMaxPixelSize: max(stored.width, stored.height), kCGImageSourceShouldCacheImmediately: true,
] as CFDictionary)!
func ctx(_ w: Int, _ h: Int, _ space: CGColorSpace = srgb) -> CGContext { CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)! }
var out: CGImage
var props: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: q]
switch a[1] {
case "ios":
  let c = ctx(w, h, p3)
  c.interpolationQuality = .default
  c.draw(upright, in: CGRect(x: 0, y: 0, width: w, height: h))
  out = c.makeImage()!
case "exif6":
  // Stored = upright turned a quarter anticlockwise; EXIF 6 says "turn me clockwise to view".
  let c = ctx(upright.height, upright.width)
  // CG is y-up: rotate a quarter anticlockwise, then shift back into the H x W frame.
  c.translateBy(x: CGFloat(upright.height), y: 0)
  c.rotate(by: .pi / 2)
  c.draw(upright, in: CGRect(x: 0, y: 0, width: upright.width, height: upright.height))
  out = c.makeImage()!
  props[kCGImagePropertyOrientation] = 6
default:
  let sw = upright.width, sh = upright.height
  let s = ctx(sw, sh); s.draw(upright, in: CGRect(x: 0, y: 0, width: sw, height: sh))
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
CGImageDestinationAddImage(dest, out, props as CFDictionary)
if !CGImageDestinationFinalize(dest) { exit(4) }
