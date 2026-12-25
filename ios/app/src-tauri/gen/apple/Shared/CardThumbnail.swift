import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Cuts long names to 120 bytes. Bytes, not letters: Hindi or Japanese takes three or more for each,
/// and iOS drops the whole card when it's over 4 KB.
func cardText(_ text: String) -> String {
  if text.utf8.count <= 120 { return text }
  var short = text
  while short.utf8.count > 117 { short.removeLast() }
  return short + "…"
}

/// Shrinks album art to the sharpest JPEG of at most `limit` bytes. JPEG and not the smaller HEIC: with
/// HEIC the art stayed blank on a real iPhone, probably because iOS couldn't decode it for the card.
func cardThumbnail(_ data: Data, limit: Int) -> Data? {
  guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
  for size in [160, 128, 112, 96, 80, 64, 48] {
    let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: size]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    for quality in [0.6, 0.45, 0.3, 0.2, 0.1] {
      let out = NSMutableData()
      guard let writer = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
      CGImageDestinationAddImage(writer, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
      guard CGImageDestinationFinalize(writer) else { return nil }
      let small = withoutMetadata(out as Data)
      if small.count <= limit { return small }
    }
  }
  return nil
}

/// Drops a JPEG's metadata and colour profile, which can be bigger than so small a picture.
private func withoutMetadata(_ jpeg: Data) -> Data {
  let bytes = [UInt8](jpeg)
  guard bytes.count > 4, bytes[0] == 0xff, bytes[1] == 0xd8 else { return jpeg }
  var out = Data(bytes[0..<2])
  var at = 2
  while at + 4 <= bytes.count, bytes[at] == 0xff, bytes[at + 1] != 0xda {
    let end = at + 2 + (Int(bytes[at + 2]) << 8) + Int(bytes[at + 3])
    guard end <= bytes.count else { return jpeg }
    // APP1 to APP15, and comments
    if !(0xe1...0xef).contains(bytes[at + 1]) && bytes[at + 1] != 0xfe { out.append(contentsOf: bytes[at..<end]) }
    at = end
  }
  out.append(contentsOf: bytes[at...])
  return out
}
