import Foundation
import Network

/// What the QR code on the TV says: where to send the sign-in code, and how to recognise the TV.
struct TvCode {
  let ip: String, port: UInt16, pin: Data, session: String, challenge: String

  /// Only a ZPLAYER TV code, and only for an address on the home network.
  init?(_ text: String) {
    guard let qr = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
          qr["v"] as? Int == 1, let ip = qr["ip"] as? String, Self.isPrivate(ip),
          let port = qr["port"] as? Int, (1024...65535).contains(port),
          let pin = (qr["pin"] as? String).flatMap({ Data(base64Encoded: $0) }), pin.count == 32,
          let session = qr["session"] as? String, let challenge = qr["challenge"] as? String,
          Self.isToken(session), Self.isToken(challenge) else { return nil }
    (self.ip, self.port, self.pin, self.session, self.challenge) = (ip, UInt16(port), pin, session, challenge)
  }

  private static func isToken(_ text: String) -> Bool {
    text.range(of: "^[a-zA-Z0-9_-]{43}$", options: .regularExpression) != nil
  }

  static func isPrivate(_ ip: String) -> Bool {
    guard let address = IPv4Address(ip), ip.split(separator: ".").count == 4 else { return false }
    let bytes = [UInt8](address.rawValue)
    return bytes[0] == 10 || (bytes[0] == 172 && (16...31).contains(bytes[1])) || (bytes[0] == 192 && bytes[1] == 168)
  }
}
