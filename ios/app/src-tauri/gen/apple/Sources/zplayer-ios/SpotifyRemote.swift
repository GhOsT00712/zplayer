import SpotifyiOS
import UIKit

/// Playback through the Spotify app, using Spotify's iOS SDK (App Remote). The page calls it through
/// android/frontend/src/platform/ios.ts, which gives it the same shape as Android's SpotifyRemote.kt.
///
/// What differs from Android: iOS suspends the Spotify app when it isn't playing, and then nothing
/// can connect to it. The only way to wake it is to open it with a song, after which it comes back
/// here. So a play with no connection first tries to connect, and opens Spotify if that fails.
@MainActor
final class SpotifyRemote: NSObject, SPTAppRemoteDelegate, SPTAppRemotePlayerStateDelegate {
  static let shared = SpotifyRemote()
  private static let redirect = URL(string: "io.zplayer.ios://callback")!

  private var remote: SPTAppRemote?
  private var clientId = ""
  private var connecting = false
  /// What to do once connected, and the song that wakes Spotify if it's asleep. The song is nil for
  /// commands that make no sense while nothing plays.
  private var waiting: (wake: String?, afterWake: (() -> Void)?, now: () -> Void)?
  /// Spotify was opened to wake it: run `afterWake` on the next connection.
  private var waking = false
  /// Counts plays, so a long list being queued stops when something else is played.
  private var selection = 0
  private var paused = true
  private var connectedAt = Date.distantPast
  var connected: Bool { remote?.isConnected == true }

  private override init() {
    super.init()
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(leaving), name: UIApplication.didEnterBackgroundNotification, object: nil)
  }

  // MARK: Connection

  func connect(clientId: String, token: String) {
    if remote == nil || clientId != self.clientId {
      remote?.disconnect()
      self.clientId = clientId
      let app = SPTAppRemote(configuration: SPTConfiguration(clientID: clientId, redirectURL: Self.redirect), logLevel: .error)
      app.delegate = self
      remote = app
    }
    remote?.connectionParameters.accessToken = token
    if remote?.isConnected == true { Bridge.shared.emit(["type": "connected"]); refresh(); return }
    attempt()
  }

  private func attempt() {
    guard let remote, !connecting else { return }
    connecting = true
    remote.connect()
  }

  func signOut() {
    selection += 1
    waiting = nil
    waking = false
    remote?.disconnect()
    remote = nil
    StayAwake.shared.stop()
    LockCard.shared.end()
  }

  /// Spotify asks apps to let go when they leave the screen, and the page reconnects when it's back.
  /// While the lock screen card is up the connection stays, because the card follows it.
  @objc private func leaving() {
    if !waking && !StayAwake.shared.running { remote?.disconnect() }
  }

  /// A lock screen button, when there's a connection. False when there isn't.
  func press(_ action: String) -> Bool {
    guard connected else { return false }
    switch action {
    case "toggle": if paused { resume() } else { pause() }
    case "next": next()
    case "previous": previous()
    default: refresh()
    }
    return true
  }

  /// Spotify's answer after `authorizeAndPlayURI`.
  func open(_ url: URL) {
    guard let remote, let answer = remote.authorizationParameters(from: url) else { return }
    if let token = answer[SPTAppRemoteAccessTokenKey] {
      remote.connectionParameters.accessToken = token
      attempt()
    } else {
      waking = false
      waiting = nil
      fail("AuthorizationFailed", answer[SPTAppRemoteErrorDescriptionKey] ?? "")
    }
  }

  /// Runs `now` with a connection. `afterWake` replaces it when `wake` itself already started the music.
  private func ensure(wake: String?, afterWake: (() -> Void)? = nil, _ now: @escaping () -> Void) {
    guard remote != nil else { return fail("NotConnected", "") }
    if remote?.isConnected == true { return now() }
    waiting = (wake, afterWake, now)
    attempt()
  }

  nonisolated func appRemoteDidEstablishConnection(_ appRemote: SPTAppRemote) {
    MainActor.assumeIsolated {
      connecting = false
      connectedAt = Date()
      appRemote.playerAPI?.delegate = self
      appRemote.playerAPI?.subscribe(toPlayerState: nil)
      Bridge.shared.emit(["type": "connected"])
      refresh()
      let task = waiting
      let woke = waking
      waiting = nil
      waking = false
      if woke { task?.afterWake?() } else { task?.now() }
    }
  }

  nonisolated func appRemote(_ appRemote: SPTAppRemote, didFailConnectionAttemptWithError error: Error?) {
    MainActor.assumeIsolated {
      connecting = false
      StayAwake.shared.stop()
      // the usual case: Spotify isn't playing, so iOS has suspended it
      Bridge.shared.emit(["type": "asleep"])
      guard !waking, let wake = waiting?.wake else { waiting = nil; waking = false; return }
      waking = true
      appRemote.authorizeAndPlayURI(wake) { opened in
        DispatchQueue.main.async {
          guard !opened else { return }
          self.waking = false
          self.waiting = nil
          self.fail("CouldNotFindSpotifyApp", "")
        }
      }
    }
  }

  nonisolated func appRemote(_ appRemote: SPTAppRemote, didDisconnectWithError error: Error?) {
    MainActor.assumeIsolated {
      connecting = false
      Bridge.shared.emit(["type": "asleep"])
      // dropped in the middle of a song: try once more, for the lock screen card
      if StayAwake.shared.running, !paused, Date().timeIntervalSince(connectedAt) > 10 { attempt() } else { StayAwake.shared.stop() }
    }
  }

  // MARK: Commands

  func play(_ uri: String) {
    selection += 1
    ensure(wake: uri) { self.player?.play(uri, callback: self.report("play")) }
  }

  /// Plays an album or playlist from one of its songs.
  func play(_ context: String, at index: Int) {
    selection += 1
    let jump = { [self] in
      remote?.contentAPI?.fetchContentItem(forURI: context) { item, error in
        MainActor.assumeIsolated {
          if let item = item as? SPTAppRemoteContentItem {
            self.player?.play(item, skipToTrackIndex: index, callback: self.report("play"))
          } else {
            self.report("play")(nil, error)
          }
        }
      }
    }
    ensure(wake: context, afterWake: { if index > 0 { _ = jump() } }) { _ = jump() }
  }

  /// Plays songs that aren't one Spotify list: the first now, the others through Spotify's queue.
  func play(tracks: [String]) {
    guard let first = tracks.first else { return }
    selection += 1
    let request = selection
    ensure(wake: first, afterWake: { self.queue(tracks, from: 1, request) }) {
      self.player?.play(first) { _, error in
        MainActor.assumeIsolated {
          if error != nil { self.report("play")(nil, error) } else { self.queue(tracks, from: 1, request) }
        }
      }
    }
  }

  private func queue(_ tracks: [String], from index: Int, _ request: Int) {
    guard request == selection, index < tracks.count else { return }
    player?.enqueueTrackUri(tracks[index]) { _, error in
      MainActor.assumeIsolated { if error == nil { self.queue(tracks, from: index + 1, request) } }
    }
  }

  func pause() { ensure(wake: nil) { self.player?.pause(self.report("pause")) } }
  /// An empty URI wakes Spotify with whatever it played last.
  func resume() { ensure(wake: "") { self.player?.resume(self.report("resume")) } }
  func next() { ensure(wake: nil) { self.player?.skip(toNext: self.report("next")) } }
  func previous() { ensure(wake: nil) { self.player?.skip(toPrevious: self.report("previous")) } }
  func seek(_ ms: Int) { ensure(wake: nil) { self.player?.seek(toPosition: ms, callback: self.report("seek")) } }
  func setShuffle(_ on: Bool) { ensure(wake: nil) { self.player?.setShuffle(on, callback: self.report("shuffle")) } }
  /// 0 off, 1 one song, 2 all: the SDK's own numbers.
  func setRepeat(_ mode: Int) {
    guard let mode = SPTAppRemotePlaybackOptionsRepeatMode(rawValue: UInt(max(0, mode))) else { return }
    ensure(wake: nil) { self.player?.setRepeatMode(mode, callback: self.report("repeat")) }
  }

  func refresh() {
    player?.getPlayerState { state, _ in
      MainActor.assumeIsolated { if let state = state as? SPTAppRemotePlayerState { self.show(state) } }
    }
  }

  private var player: SPTAppRemotePlayerAPI? { remote?.playerAPI }

  private func report(_ call: String) -> SPTAppRemoteCallback {
    { _, error in
      guard let error else { return }
      MainActor.assumeIsolated { self.fail("RemoteCallFailed", error.localizedDescription, call: call) }
    }
  }

  private func fail(_ code: String, _ message: String, call: String? = nil) {
    var event: [String: Any] = ["type": "error", "code": code, "message": message]
    if let call { event["call"] = call }
    Bridge.shared.emit(event)
  }

  // MARK: State

  nonisolated func playerStateDidChange(_ playerState: SPTAppRemotePlayerState) {
    MainActor.assumeIsolated { show(playerState) }
  }

  private func show(_ state: SPTAppRemotePlayerState) {
    let track = state.track
    paused = state.isPaused
    Bridge.shared.emit([
      "type": "state", "paused": state.isPaused, "positionMs": state.playbackPosition,
      "at": Int(Date().timeIntervalSince1970 * 1000),
      "shuffle": state.playbackOptions.isShuffling, "repeat": state.playbackOptions.repeatMode.rawValue,
      "canSeek": state.playbackRestrictions.canSeek, "contextUri": state.contextURI.absoluteString,
      "track": [
        "uri": track.uri, "name": track.name, "artist": track.artist.name, "artists": track.artist.name,
        "album": track.album.name, "albumUri": track.album.uri, "durationMs": track.duration,
        "image": track.imageIdentifier, "isEpisode": track.isEpisode,
      ] as [String: Any],
    ])
    LockCard.shared.show(Song(
      title: track.name, artist: track.artist.name, image: imageURL(track.imageIdentifier),
      paused: state.isPaused, positionMs: Double(state.playbackPosition), durationMs: Double(track.duration)))
  }

  /// `spotify:image:<id>`, as a web address.
  private func imageURL(_ identifier: String) -> String? {
    identifier.split(separator: ":").last.map { "https://i.scdn.co/image/\($0)" }
  }
}
