// Reads the screen for mac-smoke.sh: saves a screenshot and prints its text.
// usage: mac-screen <png> [text to click]   With a text, scrolls the middle of the screen until the
// text shows, clicks it and then takes the screenshot.
import AppKit
import Vision

func capture(_ path: String) -> CGImage {
    let task = Process()
    task.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    task.arguments = ["-x", "-m", path]
    try! task.run()
    task.waitUntilExit()
    let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil)!
    return CGImageSourceCreateImageAtIndex(source, 0, nil)!
}

func lines(_ image: CGImage) -> [(text: String, box: CGRect)] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    try! VNImageRequestHandler(cgImage: image).perform([request])
    return (request.results ?? []).compactMap { line in
        line.topCandidates(1).first.map { ($0.string, line.boundingBox) }
    }
}

func post(_ type: CGEventType, _ point: CGPoint) {
    CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
    usleep(150_000)
}

let path = CommandLine.arguments[1]
let screen = CGDisplayBounds(CGMainDisplayID())
if CommandLine.arguments.count > 2 {
    let wanted = CommandLine.arguments[2]
    post(.mouseMoved, CGPoint(x: screen.midX, y: screen.midY))
    var clicked = false
    for _ in 0..<15 where !clicked {
        if let hit = lines(capture(path)).first(where: { $0.text.lowercased().contains(wanted) }) {
            // Vision counts from the bottom left, the mouse from the top left.
            let point = CGPoint(x: hit.box.midX * screen.width, y: (1 - hit.box.midY) * screen.height)
            for type in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] { post(type, point) }
            clicked = true
        } else {
            CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: -300, wheel2: 0, wheel3: 0)?.post(tap: .cghidEventTap)
            usleep(500_000)
        }
    }
    if !clicked { print("(\"\(wanted)\" not found)") }
    sleep(7)
}
for line in lines(capture(path)) { print(line.text) }
