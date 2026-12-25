import ActivityKit
import UIKit

/// The playing song, from the Spotify app (while ZPLAYER is open) or the Web API (from a card button).
struct Song: Decodable {
  var title: String?
  var artist: String?
  var image: String?
  var paused: Bool?
  var positionMs: Double?
  var durationMs: Double?
  var nextTitle: String?
  var nextArtist: String?
  /// Spotify isn't playing anywhere.
  var stopped: Bool?
  /// When `positionMs` was true.
  var at = Date()

  private enum CodingKeys: CodingKey {
    case title, artist, image, paused, positionMs, durationMs, nextTitle, nextArtist, stopped
  }
}

/// Keeps the lock screen card (a Live Activity) in step with the music.
@MainActor
final class LockCard {
  static let shared = LockCard()

  private var art: (url: String, data: Data)?
  private var nextTitle: String?
  private var nextArtist: String?
  private var accent = UserDefaults.standard.string(forKey: "card-accent") ?? "#ff0097"
  private var last: Song?
  /// Swiped away: stay away until ZPLAYER is opened again.
  private var dismissed = false
  private var update: Task<Void, Never>?

  private init() {
    NotificationCenter.default.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { LockCard.shared.dismissed = false }
    }
  }

  private var card: Activity<PlayerCard>? {
    Activity<PlayerCard>.activities.first { $0.activityState == .active || $0.activityState == .stale }
  }

  /// From the page: the next song, and the accent colour.
  func setExtras(nextTitle: String?, nextArtist: String?, accent: String?) {
    self.nextTitle = nextTitle
    self.nextArtist = nextArtist
    if let accent {
      self.accent = accent
      UserDefaults.standard.set(accent, forKey: "card-accent")
    }
    if let last { show(last) }
  }

  func show(_ song: Song) {
    if song.title != last?.title { (nextTitle, nextArtist) = (song.nextTitle, song.nextArtist) }
    last = song
    // one at a time and in order, so a slow picture never puts an old song back
    let before = update
    before?.cancel()
    update = Task {
      await before?.value
      if !Task.isCancelled { await push(song) }
    }
  }

  func end() {
    last = nil
    update?.cancel()
    Task { for card in Activity<PlayerCard>.activities { await card.end(nil, dismissalPolicy: .immediate) } }
  }

  /// A button on the card, usually with ZPLAYER in the background.
  func press(_ action: String) async {
    if SpotifyRemote.shared.press(action) {
      // the new state arrives through `show`; give it time to, in case iOS suspends ZPLAYER after this
      try? await Task.sleep(for: .milliseconds(700))
      await update?.value
      return
    }
    let answer: String? = await withCheckedContinuation { waiting in
      let box = Unmanaged.passRetained(Box(waiting))
      zp_card_action(action, box.toOpaque()) { context, text in
        Unmanaged<Box>.fromOpaque(context!).takeRetainedValue().waiting.resume(returning: text.map { String(cString: $0) })
      }
    }
    guard let answer, let song = try? JSONDecoder().decode(Song.self, from: Data(answer.utf8)) else { return }
    if song.stopped == true { await pauseCard(); return }
    (nextTitle, nextArtist) = (song.nextTitle, song.nextArtist)
    last = song
    await push(song)
  }

  private final class Box {
    let waiting: CheckedContinuation<String?, Never>
    init(_ waiting: CheckedContinuation<String?, Never>) { self.waiting = waiting }
  }

  private func pauseCard() async {
    guard let card else { return }
    var state = card.content.state
    state.progress = Date().timeIntervalSince(state.start) / max(1, state.end.timeIntervalSince(state.start))
    state.paused = true
    await card.update(ActivityContent(state: state, staleDate: nil))
  }

  private func push(_ song: Song) async {
    let paused = song.paused ?? true
    if card == nil && (paused || dismissed) { return }
    let picture = await thumbnail(song.image)
    if Task.isCancelled { return }
    let start = song.at.addingTimeInterval(-(song.positionMs ?? 0) / 1000)
    let end = start.addingTimeInterval(max(1, (song.durationMs ?? 0) / 1000))
    let state = PlayerCard.ContentState(
      title: short(song.title) ?? "", artist: short(song.artist) ?? "", art: picture, paused: paused, start: start, end: end,
      progress: (song.positionMs ?? 0) / max(1, song.durationMs ?? 0),
      nextTitle: short(nextTitle), nextArtist: short(nextArtist), accent: accent)
    if card != nil && !paused && SpotifyRemote.shared.connected { StayAwake.shared.start() }
    // When the song is over the card goes "stale", which is when it shows the next one. While ZPLAYER
    // stays awake it hears about the next song itself, so that's only for when iOS stops it after all.
    let content = ActivityContent(state: state, staleDate: paused ? nil : end.addingTimeInterval(StayAwake.shared.running ? 8 : 0))
    if let card { await card.update(content); return }
    guard ActivityAuthorizationInfo().areActivitiesEnabled,
          let started = try? Activity.request(attributes: PlayerCard(), content: content, pushType: nil) else { return }
    if SpotifyRemote.shared.connected { StayAwake.shared.start() }
    Task {
      for await state in started.activityStateUpdates where state == .dismissed {
        self.dismissed = true
        StayAwake.shared.stop()
      }
    }
  }

  private func short(_ text: String?) -> String? {
    text.map(cardText)
  }

  private func thumbnail(_ address: String?) async -> Data? {
    guard let address, let url = URL(string: address), url.scheme == "https" else { return nil }
    if let art, art.url == address { return art.data }
    guard let (data, _) = try? await URLSession.shared.data(from: url), let small = cardThumbnail(data) else { return nil }
    art = (address, small)
    return small
  }
}
