import AVFoundation
import CryptoKit
import Network
import UIKit

/// Signs in ZPLAYER on Android TV: scans the code on the TV, then sends it a Spotify sign-in code over
/// the home network. The same protocol as Android's PairPlugin.kt. Used from the main thread only: the
/// connection's callbacks run on the main queue, but aren't marked as main actor code.
final class TvPairing {
  static let shared = TvPairing()

  private var target: TvCode?

  func scan(_ done: @escaping (Result<Any, Problem>) -> Void) {
    target = nil
    AVCaptureDevice.requestAccess(for: .video) { allowed in
      DispatchQueue.main.async {
        guard allowed else { return done(.failure(Problem(message: "Allow camera access in Settings to scan the TV code."))) }
        guard let top = Bridge.shared.topController, let scanner = Scanner({ text in
          guard let text else { return done(.failure(Problem(message: "Scan cancelled."))) }
          guard let target = TvCode(text) else { return done(.failure(Problem(message: "Scan a ZPLAYER TV pairing code."))) }
          self.target = target
          done(.success(["challenge": target.challenge]))
        }) else { return done(.failure(Problem(message: "The camera isn't available."))) }
        top.present(scanner, animated: true)
      }
    }
  }

  func send(client: String, code: String, _ done: @escaping (Result<Any, Problem>) -> Void) {
    guard let target else { return done(.failure(Problem(message: "Scan a new code."))) }
    self.target = nil
    let tls = NWProtocolTLS.Options()
    // the TV makes its own certificate; its fingerprint is in the code that was scanned
    sec_protocol_options_set_verify_block(tls.securityProtocolOptions, { _, trust, verdict in
      let chain = SecTrustCopyCertificateChain(sec_trust_copy_ref(trust).takeRetainedValue()) as? [SecCertificate]
      let leaf = chain?.first.map { Data(SHA256.hash(data: SecCertificateCopyData($0) as Data)) }
      verdict(leaf == target.pin)
    }, .main)
    let connection = NWConnection(host: NWEndpoint.Host(target.ip), port: NWEndpoint.Port(rawValue: target.port)!,
                                  using: NWParameters(tls: tls))
    var answer: ((Result<Any, Problem>) -> Void)? = done
    let finish = { (ok: Bool) in
      guard let done = answer else { return }
      answer = nil
      connection.cancel()
      done(ok ? .success(NSNull()) : .failure(Problem(message:
        "TV unreachable or code expired. Allow local network access for ZPLAYER, check both devices are on the same network and scan a new code.")))
    }
    // long enough to answer iOS's local network question the first time
    DispatchQueue.main.asyncAfter(deadline: .now() + 25) { finish(false) }
    // the TV reads it with Java's readUTF: a two-byte length, then the text
    let body = Data(json(["client": client, "code": code, "session": target.session]).utf8)
    let packet = Data([UInt8(body.count >> 8), UInt8(body.count & 0xff)]) + body
    connection.stateUpdateHandler = { state in
      switch state {
      case .ready:
        connection.send(content: packet, completion: .contentProcessed { if $0 != nil { finish(false) } })
        connection.receive(minimumIncompleteLength: 1, maximumLength: 1) { data, _, _, _ in finish(data == Data([1])) }
      case .failed: finish(false)
      default: break // .waiting: iOS is asking about the local network
      }
    }
    connection.start(queue: .main)
  }
}

/// A full-screen camera that reports the first QR code it sees, or nil when cancelled.
private final class Scanner: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
  private let session = AVCaptureSession()
  private var report: ((String?) -> Void)?
  private var preview: AVCaptureVideoPreviewLayer?

  init?(_ report: @escaping (String?) -> Void) {
    guard let camera = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: camera),
          session.canAddInput(input) else { return nil }
    self.report = report
    super.init(nibName: nil, bundle: nil)
    session.addInput(input)
    let output = AVCaptureMetadataOutput()
    session.addOutput(output)
    output.setMetadataObjectsDelegate(self, queue: .main)
    output.metadataObjectTypes = [.qr]
    modalPresentationStyle = .fullScreen
  }

  required init?(coder: NSCoder) { nil }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .black
    let layer = AVCaptureVideoPreviewLayer(session: session)
    layer.videoGravity = .resizeAspectFill
    view.layer.addSublayer(layer)
    preview = layer
    let hint = UILabel()
    hint.text = "scan the code on your own ZPLAYER TV"
    hint.textColor = .white
    hint.numberOfLines = 0
    hint.font = .systemFont(ofSize: 24, weight: .light)
    let cancel = UIButton(type: .system, primaryAction: UIAction(title: "cancel") { [weak self] _ in self?.finish(nil) })
    cancel.tintColor = .white
    cancel.titleLabel?.font = .systemFont(ofSize: 20, weight: .light)
    for item in [hint, cancel] {
      item.translatesAutoresizingMaskIntoConstraints = false
      view.addSubview(item)
      item.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 20).isActive = true
    }
    NSLayoutConstraint.activate([
      hint.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 16),
      hint.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -20),
      cancel.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -16),
      cancel.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
    ])
    let session = session
    DispatchQueue.global(qos: .userInitiated).async { session.startRunning() }
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    preview?.frame = view.bounds
  }

  func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
    if let text = (objects.first as? AVMetadataMachineReadableCodeObject)?.stringValue { finish(text) }
  }

  private func finish(_ text: String?) {
    guard let report else { return }
    self.report = nil
    session.stopRunning()
    dismiss(animated: true) { report(text) }
  }
}
