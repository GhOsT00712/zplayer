import ActivityKit
import AppIntents
import Foundation

/// What the lock screen card shows. iOS limits all of it to 4 KB, the picture included, which is why
/// the art travels as a tiny JPEG (see CardThumbnail.swift) and long titles are cut.
struct PlayerCard: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var title: String
    var artist: String
    var art: Data?
    var paused: Bool
    /// When the song started and will end, so iOS can move the progress bar by itself.
    var start: Date
    var end: Date
    /// How far through the song it is (0 to 1), for the bar while paused.
    var progress: Double
    /// iOS stops ZPLAYER in the background, so the card can't hear about a new song. It knows the one
    /// after this in advance and shows it once this one's time is up.
    var nextTitle: String?
    var nextArtist: String?
    /// The accent chosen in settings, as #rrggbb.
    var accent: String

    /// How many bytes of art still fit. Art is sent as base64, 4 bytes for every 3 and a few more for
    /// escapes, and 100 bytes are kept free.
    var roomForArt: Int {
      var bare = self
      bare.art = nil
      let used = (try? JSONEncoder().encode(bare).count) ?? 1000
      return max(0, (4096 - 100 - used) * 72 / 100)
    }
  }
}

/// A card button. iOS runs it inside the app, in the background, not in the widget.
struct CardButton: LiveActivityIntent {
  static var title: LocalizedStringResource = "Control ZPLAYER"
  static var isDiscoverable = false

  @Parameter(title: "Action") var action: String

  init() {}
  init(_ action: String) { self.action = action }

  func perform() async throws -> some IntentResult {
    #if ZPLAYER_APP
    await LockCard.shared.press(action)
    #endif
    return .result()
  }
}
