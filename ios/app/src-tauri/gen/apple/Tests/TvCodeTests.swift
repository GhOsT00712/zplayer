import XCTest

final class TvCodeTests: XCTestCase {
  private func code(ip: String = "192.168.1.20", port: Int = 40000, version: Int = 1, pin: Data = Data(count: 32),
                    session: String = String(repeating: "s", count: 43)) -> TvCode? {
    let qr: [String: Any] = ["v": version, "ip": ip, "port": port, "pin": pin.base64EncodedString(), "session": session,
                             "challenge": String(repeating: "c", count: 43)]
    return TvCode(String(decoding: try! JSONSerialization.data(withJSONObject: qr), as: UTF8.self))
  }

  func testReadsATvCode() {
    XCTAssertEqual(code()?.port, 40000)
    XCTAssertEqual(code()?.ip, "192.168.1.20")
  }

  func testTurnsDownAnythingElse() {
    XCTAssertNil(TvCode("https://example.com"))
    XCTAssertNil(code(version: 2))
    XCTAssertNil(code(port: 80))
    XCTAssertNil(code(pin: Data(count: 31)))
    XCTAssertNil(code(session: "short"))
  }

  func testOnlySendsToTheHomeNetwork() {
    for ip in ["10.0.0.4", "172.16.0.1", "172.31.255.1", "192.168.0.9"] { XCTAssertNotNil(code(ip: ip), ip) }
    for ip in ["8.8.8.8", "172.32.0.1", "127.0.0.1", "tv.example.com", "192.168.1"] { XCTAssertNil(code(ip: ip), ip) }
  }
}
