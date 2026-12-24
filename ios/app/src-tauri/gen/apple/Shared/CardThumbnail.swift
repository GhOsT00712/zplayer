import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Shrinks album art to the sharpest HEIC that leaves room for the text within the card's 4 KB.
func cardThumbnail(_ data: Data, limit: Int = 1900) -> Data? {
  guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
  for size in [160, 120, 96, 64, 48] {
    let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: size]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    for quality in [0.5, 0.3, 0.15] {
      let out = NSMutableData()
      guard let writer = CGImageDestinationCreateWithData(out, UTType.heic.identifier as CFString, 1, nil) else { return nil }
      CGImageDestinationAddImage(writer, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
      if CGImageDestinationFinalize(writer), out.length <= limit { return out as Data }
    }
  }
  return nil
}
