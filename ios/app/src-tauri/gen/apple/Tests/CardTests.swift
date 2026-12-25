import SwiftUI
import XCTest

@MainActor
final class CardTests: XCTestCase {
  /// Noisy, colourful art: much harder to compress than a real cover.
  private func cover(_ side: Int = 300) -> Data {
    var seed: UInt64 = 7
    func roll() -> CGFloat { seed = seed &* 6364136223846793005 &+ 1442695040888963407; return CGFloat(seed >> 40 & 0xff) / 255 }
    return UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).jpegData(withCompressionQuality: 0.9) { context in
      for y in stride(from: 0, to: side, by: 12) { for x in stride(from: 0, to: side, by: 12) {
        UIColor(hue: roll(), saturation: 0.8, brightness: 0.4 + roll() * 0.6, alpha: 1).setFill()
        context.fill(CGRect(x: x, y: y, width: 12, height: 12))
      } }
    }
  }

  private func state(paused: Bool = false) throws -> PlayerCard.ContentState {
    let long = cardText(String(repeating: "कि", count: 90))
    var state = PlayerCard.ContentState(title: long, artist: long, art: nil, paused: paused,
      start: .now.addingTimeInterval(-80), end: .now.addingTimeInterval(120), progress: 0.4,
      nextTitle: long, nextArtist: long, accent: "#ff0097")
    state.art = try XCTUnwrap(cardThumbnail(cover(), limit: state.roomForArt))
    return state
  }

  func testFitsInFourKilobytes() throws {
    XCTAssertLessThan(try JSONEncoder().encode(state()).count, 4096)
  }

  func testArtIsAPictureTheCardCanDraw() throws {
    let art = try XCTUnwrap(state().art)
    XCTAssertEqual([UInt8](art.prefix(2)), [0xff, 0xd8], "JPEG")
    let picture = try XCTUnwrap(UIImage(data: art, scale: 3)?.preparingForDisplay())
    print("card art: \(art.count) bytes, \(Int(picture.size.width * 3)) px")
    XCTAssertGreaterThanOrEqual(picture.size.width * 3, 48)
  }

  func testCutsLongNamesByTheirSize() {
    XCTAssertEqual(cardText("Paper Lanterns"), "Paper Lanterns")
    for long in [String(repeating: "a", count: 300), String(repeating: "कि", count: 90), String(repeating: "👨‍👩‍👧", count: 40)] {
      XCTAssertLessThanOrEqual(cardText(long).utf8.count, 120)
      XCTAssertTrue(cardText(long).hasSuffix("…"))
    }
  }

  func testShowsTheNextSongOnceThisOneIsOver() throws {
    var song = try state()
    song.nextTitle = "After"
    XCTAssertEqual(Shown(song, over: true).title, "After")
    XCTAssertNil(Shown(song, over: true).times)
    XCTAssertEqual(Shown(song, over: false).title, song.title)
    song.nextTitle = nil
    XCTAssertEqual(Shown(song, over: true).title, song.title)
  }

  /// Saves what the card looks like, for a person to check.
  func testPictures() throws {
    var song = try state()
    (song.title, song.artist, song.nextTitle, song.nextArtist) = ("Paper Lanterns", "The Night Ferry", "Glasshouse", "Marlow & Finch")
    var paused = song
    paused.paused = true
    let cards = [Shown(song, over: false), Shown(paused, over: false), Shown(song, over: true)]
    let views = VStack(spacing: 16) {
      ForEach(cards.indices, id: \.self) { index in
        LockScreenCard(song: cards[index]).frame(width: 370).background(.black.opacity(0.8)).clipShape(.rect(cornerRadius: 24))
      }
    }.padding(16).background(.gray)
    let renderer = ImageRenderer(content: views)
    renderer.scale = 2
    let png = try XCTUnwrap(renderer.uiImage?.pngData())
    let picture = XCTAttachment(data: png, uniformTypeIdentifier: "public.png")
    picture.name = "lock-screen-card"
    picture.lifetime = .keepAlways
    add(picture)
  }
}
