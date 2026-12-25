import AVFoundation

/// Keeps ZPLAYER running while music plays and the phone is locked, so the lock screen card follows
/// every song. iOS suspends an app in the background unless it's playing sound, so this plays
/// silence, mixed under Spotify. Fine for an app you install yourself; the App Store wouldn't take it.
///
/// It has to start while ZPLAYER is on screen. It ends with the connection to the Spotify app, which
/// iOS suspends soon after the music pauses.
@MainActor
final class StayAwake {
  static let shared = StayAwake()
  private var player: AVAudioPlayer?
  var running: Bool { player?.isPlaying == true }

  private init() {
    // a phone call or an alarm stops the silence too
    NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { note in
      let ended = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.ended.rawValue
      MainActor.assumeIsolated {
        guard ended, let player = StayAwake.shared.player else { return }
        try? AVAudioSession.sharedInstance().setActive(true)
        player.play()
      }
    }
  }

  func start() {
    if running { return }
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playback, options: .mixWithOthers)
      try session.setActive(true)
      let silence = try AVAudioPlayer(data: Self.silence)
      silence.numberOfLoops = -1
      player = silence.play() ? silence : nil
    } catch {
      player = nil
    }
  }

  func stop() {
    guard let player else { return }
    player.stop()
    self.player = nil
    try? AVAudioSession.sharedInstance().setActive(false)
  }

  /// Ten seconds of nothing: a WAV file, 8 kHz, 16 bit, one channel.
  static let silence: Data = {
    let rate: UInt32 = 8000
    let size = rate * 2 * 10
    var file = Data()
    func add<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { file.append(contentsOf: $0) } }
    file.append(contentsOf: "RIFF".utf8); add(36 + size); file.append(contentsOf: "WAVEfmt ".utf8)
    add(UInt32(16)); add(UInt16(1)); add(UInt16(1)); add(rate); add(rate * 2); add(UInt16(2)); add(UInt16(16))
    file.append(contentsOf: "data".utf8); add(size)
    file.append(Data(count: Int(size)))
    return file
  }()
}
