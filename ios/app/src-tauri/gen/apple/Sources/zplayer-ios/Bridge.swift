import UIKit
import WebKit

/// The Swift end of src/native.rs. Everything here runs on the main thread, which UIKit and the
/// Spotify SDK both need.
@MainActor
final class Bridge: NSObject, UIGestureRecognizerDelegate {
  static let shared = Bridge()
  private(set) weak var webView: WKWebView?

  func attach(_ view: WKWebView) {
    guard webView !== view else { return }
    webView = view
    view.isOpaque = false
    view.backgroundColor = .black
    // the page draws to every edge and reads the safe area itself (env(safe-area-inset-*))
    view.scrollView.contentInsetAdjustmentBehavior = .never
    view.scrollView.bounces = false
    view.allowsLinkPreview = false
    // iPhone's back: a swipe from the left edge, as Android's back gesture does in the same screens
    let edge = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(backSwipe))
    edge.edges = .left
    edge.delegate = self
    view.addGestureRecognizer(edge)
    // the page's own scrolling waits for the edge swipe, not the other way round
    view.scrollView.panGestureRecognizer.require(toFail: edge)
  }

  @objc private func backSwipe(_ edge: UIScreenEdgePanGestureRecognizer) {
    guard edge.state == .ended, let view = edge.view else { return }
    if edge.translation(in: view).x > 72 || edge.velocity(in: view).x > 500 { run("window.zpMock?.back()") }
  }

  nonisolated func gestureRecognizer(_ gesture: UIGestureRecognizer,
                                     shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

  func run(_ script: String) { webView?.evaluateJavaScript(script) }

  /// Sends the page a player event (see RemoteEvent in appRemoteEngine.ts).
  func emit(_ event: [String: Any]) { run("window.zpRemoteEvent?.(\(json(event)))") }

  var topController: UIViewController? {
    var top = webView?.window?.rootViewController
    while let next = top?.presentedViewController { top = next }
    return top
  }

  fileprivate func handle(_ id: UInt64, _ args: [String: Any]) {
    let remote = SpotifyRemote.shared
    func text(_ key: String) -> String { args[key] as? String ?? "" }
    func flag(_ key: String) -> Bool { args[key] as? Bool ?? false }
    func number(_ key: String) -> Int { (args[key] as? NSNumber)?.intValue ?? 0 }
    switch args["method"] as? String {
    case "info":
      let spotify = URL(string: "spotify:")!
      return reply(id, ["installed": UIApplication.shared.canOpenURL(spotify),
                        "bundleId": Bundle.main.bundleIdentifier ?? ""])
    case "clipboard": return reply(id, UIPasteboard.general.string ?? "")
    case "openUrl": if let url = URL(string: text("url")) { remote.open(url) }
    case "connect": remote.connect(clientId: text("clientId"), token: text("token"))
    case "disconnect": remote.signOut()
    case "refreshState": remote.refresh()
    case "play": remote.play(text("uri"))
    case "playAt": remote.play(text("uri"), at: number("index"))
    case "playTracks": remote.play(tracks: args["uris"] as? [String] ?? [])
    case "pause": remote.pause()
    case "resume": remote.resume()
    case "next": remote.next()
    case "previous": remote.previous()
    case "seek": remote.seek(number("positionMs"))
    case "setShuffle": remote.setShuffle(flag("on"))
    case "setRepeat": remote.setRepeat(number("mode"))
    case "card":
      LockCard.shared.setExtras(nextTitle: args["nextTitle"] as? String, nextArtist: args["nextArtist"] as? String,
                                accent: args["accent"] as? String)
    case "keepAwake": UIApplication.shared.isIdleTimerDisabled = flag("on")
    case "scanTv": return TvPairing.shared.scan { self.finish(id, $0) }
    case "sendTv": return TvPairing.shared.send(client: text("client"), code: text("code")) { self.finish(id, $0) }
    default: return "Unknown command.".withCString { zp_reply(id, false, $0) }
    }
    reply(id, NSNull())
  }

  private func finish(_ id: UInt64, _ result: Result<Any, Problem>) {
    switch result {
    case .success(let value): reply(id, value)
    case .failure(let problem): problem.message.withCString { zp_reply(id, false, $0) }
    }
  }

  private func reply(_ id: UInt64, _ value: Any) { json(value).withCString { zp_reply(id, true, $0) } }
}

/// An error with a message written for the person using the app.
struct Problem: Error { let message: String }

func json(_ value: Any) -> String {
  guard let data = try? JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed) else { return "null" }
  return String(decoding: data, as: UTF8.self)
}

@_cdecl("zp_attach")
func zpAttach(_ webView: UnsafeMutableRawPointer) {
  let view = Unmanaged<WKWebView>.fromOpaque(webView).takeUnretainedValue()
  if Thread.isMainThread { MainActor.assumeIsolated { Bridge.shared.attach(view) } }
  else { DispatchQueue.main.async { Bridge.shared.attach(view) } }
}

@_cdecl("zp_call")
func zpCall(_ id: UInt64, _ text: UnsafePointer<CChar>) {
  let args = (try? JSONSerialization.jsonObject(with: Data(String(cString: text).utf8))) as? [String: Any] ?? [:]
  DispatchQueue.main.async { Bridge.shared.handle(id, args) }
}
