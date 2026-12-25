import ActivityKit
import SwiftUI
import WidgetKit

#if !ZPLAYER_TESTS
@main
struct ZPlayerWidgets: WidgetBundle {
  var body: some Widget { PlayerCardWidget() }
}
#endif

/// The lock screen card and the Dynamic Island, in the style of the app: light type, flat squares and
/// the accent colour.
struct PlayerCardWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: PlayerCard.self) { context in
      LockScreenCard(song: Shown(context.state, over: context.isStale))
        .activityBackgroundTint(.black.opacity(0.8))
        .activitySystemActionForegroundColor(.white)
    } dynamicIsland: { context in
      let song = Shown(context.state, over: context.isStale)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) { Art(song: song).frame(width: 56, height: 56) }
        DynamicIslandExpandedRegion(.center) { Names(song: song, size: 20).frame(maxWidth: .infinity, alignment: .leading) }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(spacing: 8) {
            Progress(song: song)
            Buttons(song: song)
          }
        }
      } compactLeading: {
        Art(song: song).frame(width: 24, height: 24)
      } compactTrailing: {
        Image(systemName: song.paused ? "pause.fill" : "play.fill").foregroundStyle(song.accent)
      } minimal: {
        Art(song: song).frame(width: 22, height: 22)
      }
      .keylineTint(song.accent)
    }
  }
}

/// What to draw: the song, or the one after it once its time is up.
struct Shown {
  var title: String, artist: String, art: Data?, paused: Bool, times: ClosedRange<Date>?, progress: Double, accent: Color

  init(_ state: PlayerCard.ContentState, over: Bool) {
    accent = Color(hex: state.accent)
    paused = state.paused
    progress = over ? 0 : min(1, max(0, state.progress))
    if over, let next = state.nextTitle {
      (title, artist, art, times) = (next, state.nextArtist ?? "", nil, nil)
    } else {
      (title, artist, art) = (state.title, state.artist, state.art)
      times = over ? nil : state.start...max(state.start, state.end)
    }
  }
}

struct LockScreenCard: View {
  let song: Shown

  var body: some View {
    HStack(spacing: 14) {
      Art(song: song).frame(width: 104, height: 104)
      VStack(alignment: .leading, spacing: 0) {
        Names(song: song, size: 24)
        Spacer(minLength: 6)
        Progress(song: song)
        Spacer(minLength: 6)
        Buttons(song: song)
      }
      .frame(height: 104)
    }
    .padding(16)
    .foregroundStyle(.white)
  }
}

struct Names: View {
  let song: Shown
  let size: CGFloat

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(song.title).font(.system(size: size, weight: .light)).lineLimit(1)
      Text(song.artist).font(.system(size: 14)).foregroundStyle(song.accent).lineLimit(1)
    }
  }
}

struct Art: View {
  let song: Shown

  var body: some View {
    // decoded here, because iOS draws the card in another process and shows nothing if that fails there;
    // and at the screen's scale, because it also leaves out pictures larger than the card
    if let data = song.art, let image = UIImage(data: data, scale: 3)?.preparingForDisplay() {
      Image(uiImage: image).resizable().interpolation(.high).aspectRatio(1, contentMode: .fit)
    } else {
      Rectangle().fill(song.accent).overlay(Image(systemName: "music.note").foregroundStyle(.white))
    }
  }
}

/// iOS moves this bar by itself, so it keeps going while ZPLAYER is suspended.
struct Progress: View {
  let song: Shown

  var body: some View {
    Group {
      if let times = song.times, !song.paused {
        ProgressView(timerInterval: times, countsDown: false, label: { EmptyView() }, currentValueLabel: { EmptyView() })
      } else {
        ProgressView(value: song.progress)
      }
    }
    .progressViewStyle(.linear)
    .tint(song.accent)
  }
}

struct Buttons: View {
  let song: Shown

  var body: some View {
    HStack(spacing: 26) {
      button("previous", "backward.fill", "Previous")
      button("toggle", song.paused ? "play.fill" : "pause.fill", song.paused ? "Play" : "Pause")
      button("next", "forward.fill", "Next")
    }
  }

  private func button(_ action: String, _ symbol: String, _ label: String) -> some View {
    Button(intent: CardButton(action)) {
      Image(systemName: symbol).font(.system(size: 18)).frame(width: 36, height: 36)
        .overlay(Circle().stroke(.white, lineWidth: 2))
    }
    .buttonStyle(.plain)
    .foregroundStyle(.white)
    .accessibilityLabel(label)
  }
}

extension Color {
  init(hex: String) {
    let value = UInt32(hex.dropFirst(), radix: 16) ?? 0xff0097
    self.init(red: Double(value >> 16 & 0xff) / 255, green: Double(value >> 8 & 0xff) / 255, blue: Double(value & 0xff) / 255)
  }
}
