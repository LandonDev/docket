// aim-measure: S0's timings on the aim engine's own parts (docs/agents/capture-aim-handoff.md). Never shipped.
//
// It never presses ⌘: the installed app's appshot helper listens for the double ⌘ on this Mac. The aim starts
// at a marked F19 the engine's own tap takes, stamped by that event's time. It posts input only after two
// minutes with none, and stops the moment the person touches the Mac.
@testable import Aim
import AimKit
import AppKit
import ComputerProtocol
import Foundation
@preconcurrency import ScreenCaptureKit

@MainActor
enum Measure {
    static var lines: [AimOut] = []
    static var engine: AimEngine!
    static var lastPost = 0.0
    static var results: [String: Any] = [:]

    static func idleSeconds() -> Double {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/sbin/ioreg")
        p.arguments = ["-c", "IOHIDSystem", "-d", "4"]
        let pipe = Pipe()
        p.standardOutput = pipe
        try? p.run()
        p.waitUntilExit()
        let text = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        guard let line = text.split(separator: "\n").first(where: { $0.contains("HIDIdleTime") }), let n = line.split(separator: " ").last.flatMap({ Double($0) }) else { return 0 }
        return n / 1e9
    }

    /// The person touched the Mac since our last post: stop.
    static func personActive() -> Bool {
        let idle = idleSeconds()
        return idle + 0.5 < EventClock.now - lastPost
    }

    static func post(key: CGKeyCode, down: Bool) {
        let src = CGEventSource(stateID: .privateState)
        guard let e = CGEvent(keyboardEventSource: src, virtualKey: key, keyDown: down) else { return }
        e.setIntegerValueField(.eventSourceUserData, value: AimTap.mark)
        e.post(tap: .cghidEventTap)
        lastPost = EventClock.now
    }

    static func postFlags(_ flags: CGEventFlags) {
        let src = CGEventSource(stateID: .privateState)
        guard let e = CGEvent(keyboardEventSource: src, virtualKey: 55, keyDown: !flags.isEmpty) else { return }
        e.type = .flagsChanged
        e.flags = flags
        e.setIntegerValueField(.eventSourceUserData, value: AimTap.mark)
        e.post(tap: .cghidEventTap)
        lastPost = EventClock.now
    }

    static func postClick(at p: CGPoint) {
        let src = CGEventSource(stateID: .privateState)
        for type in [CGEventType.leftMouseDown, .leftMouseUp] {
            guard let e = CGEvent(mouseEventSource: src, mouseType: type, mouseCursorPosition: p, mouseButton: .left) else { continue }
            e.setIntegerValueField(.eventSourceUserData, value: AimTap.mark)
            e.post(tap: .cghidEventTap)
        }
        lastPost = EventClock.now
    }

    nonisolated static func postClickAnyThread(at p: CGPoint) {
        let src = CGEventSource(stateID: .privateState)
        for type in [CGEventType.leftMouseDown, .leftMouseUp] {
            guard let e = CGEvent(mouseEventSource: src, mouseType: type, mouseCursorPosition: p, mouseButton: .left) else { continue }
            e.setIntegerValueField(.eventSourceUserData, value: AimTap.mark)
            e.post(tap: .cghidEventTap)
        }
    }

    static func wait(_ seconds: Double) async {
        try? await Task.sleep(for: .milliseconds(Int(seconds * 1000)))
    }

    static func stats(_ xs: [Double]) -> [String: Double] {
        guard !xs.isEmpty else { return [:] }
        let s = xs.sorted()
        func q(_ p: Double) -> Double { s[min(s.count - 1, Int((Double(s.count - 1) * p).rounded()))] }
        return ["n": Double(s.count), "min": round(s[0]), "p50": round(q(0.5)), "p95": round(q(0.95)), "max": round(s[s.count - 1])]
    }

    static func round(_ v: Double) -> Double { (v * 10).rounded() / 10 }

    static func ms(_ body: () -> Void) -> Double {
        let t = EventClock.now
        body()
        return (EventClock.now - t) * 1000
    }

    static func run() async {
        let idle = idleSeconds()
        guard idle >= 120 else {
            print("skipped: the person is active (idle \(Int(idle)) s)")
            exit(3)
        }
        lastPost = EventClock.now - idle
        let out = URL(fileURLWithPath: "/tmp/aim-measure", isDirectory: true)
        engine = AimEngine(options: .init(out: out, watch: false, acceptPosted: true)) { lines.append($0) }
        engine.start()
        // Docket's own windows are asked about, never hit tested: no AX mode change in his app
        let docket = NSWorkspace.shared.runningApplications.filter { ($0.localizedName ?? "").hasPrefix("Docket") || ($0.bundleIdentifier ?? "").contains("tempcode") }
        engine.handle(.pids(docket.map(\.processIdentifier)))
        let displays = LiveWindows.displays()
        results["displays"] = displays.map { "\(Int($0.frame.w))×\(Int($0.frame.h)) pt @\($0.scale)x" }

        // 1. the window list read and the panels
        results["windowListMs"] = stats((0..<50).map { _ in ms { _ = LiveWindows.read() } })
        var show: [Double] = []
        for _ in 0..<20 {
            show.append(ms { engine.overlay.show(); engine.overlay.outline(Rect(x: 100, y: 100, w: 300, h: 200)); engine.overlay.commit() })
            engine.overlay.hide()
            await wait(0.05)
        }
        results["panelShowMs"] = stats(show)

        // 2. the key's moment to the window outline, element outline and freeze, through the real tap
        engine.tap.wanted = true
        engine.tap.enable(true)
        engine.triggerHook = { e in engine.begin(t0: e.time, via: "measure") }
        let home = CGEvent(source: nil)?.location ?? .zero
        let all = LiveWindows.read()
        var chains: [String: Any] = [:]
        for w in all where w.layer == 0 && !Refused.refuses(bundle: w.bundle, name: w.app) && !docket.contains(where: { $0.processIdentifier == w.pid }) && !scratchApp(w.pid) {
            // a point where this window is the one under the pointer
            var spot: AimPoint?
            for fx in stride(from: 0.1, through: 0.9, by: 0.1) {
                for fy in stride(from: 0.15, through: 0.9, by: 0.15) {
                    let p = AimPoint(x: w.frame.x + w.frame.w * fx, y: w.frame.y + w.frame.h * fy)
                    if spot == nil, WindowPick.under(p, in: all, skipping: [getpid()])?.id == w.id { spot = p }
                }
            }
            guard let spot else { continue }
            CGWarpMouseCursorPosition(CGPoint(x: spot.x, y: spot.y))
            await wait(0.2)
            var outlined: [Double] = [], element: [Double] = [], frozen: [Double] = []
            for _ in 0..<15 {
                if personActive() { results["stopped"] = "the person touched the Mac"; break }
                post(key: 80, down: true)
                post(key: 80, down: false)
                await wait(0.45)
                if let t = engine.session?.timings {
                    t.outlinedMs.map { outlined.append($0) }
                    t.elementMs.map { element.append($0) }
                    t.frozenMs.map { frozen.append($0) }
                }
                engine.cancel(why: "end")
                await wait(0.15)
            }
            chains["\(w.app)#\(w.id)"] = ["windowOutlinedMs": stats(outlined), "elementOutlinedMs": stats(element), "frozenMs": stats(frozen), "under": engine.lastHoverApp ?? "none"]
        }
        CGWarpMouseCursorPosition(home)
        results["chain"] = chains

        // 3. the element hit test per app, in its own window, with the panels shown and hidden; a Finder window of
        // /Applications opened for it (none was open) and closed after
        let finderBefore = Set(LiveWindows.read().filter { $0.bundle == "com.apple.finder" && $0.layer == 0 }.map(\.id))
        let config = NSWorkspace.OpenConfiguration()
        config.activates = false
        _ = try? await NSWorkspace.shared.open([URL(fileURLWithPath: "/Applications")], withApplicationAt: URL(fileURLWithPath: "/System/Library/CoreServices/Finder.app"), configuration: config)
        await wait(1.5)
        let windows = LiveWindows.read().filter { $0.layer == 0 && $0.frame.w > 200 && $0.frame.h > 150 }
        var perApp: [String: Any] = [:]
        for w in windows {
            if Refused.refuses(bundle: w.bundle, name: w.app) { perApp[w.app] = "refused: never hit tested"; continue }
            if docket.contains(where: { $0.processIdentifier == w.pid }) { perApp[w.app] = "Docket: asked over the wire, never hit tested"; continue }
            if scratchApp(w.pid) { perApp[w.app] = "another thread's scratch app: left alone"; continue }
            let tree = EventClock.now
            let electron = AXRead.askForTree(pid: w.pid)
            var first: Double?
            var points: [AimPoint] = []
            for fx in [0.2, 0.5, 0.8] { for fy in [0.25, 0.5, 0.75] { points.append(AimPoint(x: w.frame.x + w.frame.w * fx, y: w.frame.y + w.frame.h * fy)) } }
            if electron {
                // the first tree: until a hit lands deeper than the window, up to 3 s
                while EventClock.now - tree < 3 {
                    let r = AimEngine.hitTest(points[4], w)
                    if let f = r.frame, f != w.frame { first = (EventClock.now - tree) * 1000; break }
                    await wait(0.1)
                }
            }
            var times: [Double] = [], walked = 0, found = 0, same = 0, urls = 0, ids = 0, classes = 0, nearId = 0, nearClasses = 0
            for p in points {
                engine.overlay.show()
                engine.overlay.commit()
                let under = AimEngine.hitTest(p, w)
                engine.overlay.hide()
                let bare = AimEngine.hitTest(p, w)
                times += [under.ms, bare.ms]
                walked += (under.walked ? 1 : 0) + (bare.walked ? 1 : 0)
                if under.frame != nil { found += 1 }
                if under.frame == bare.frame { same += 1 }
                if let ref = under.ref {
                    let f = AXRead.facts(ref.element)
                    if f.url != nil { urls += 1 }
                    if f.domId != nil { ids += 1 }
                    if !f.classes.isEmpty { classes += 1 }
                    let near = domNear(ref.element)
                    if near.id { nearId += 1 }
                    if near.classes { nearClasses += 1 }
                }
            }
            perApp["\(w.app)#\(w.id)"] = ["bundle": w.bundle ?? "", "electron": electron, "firstTreeMs": first.map(round) as Any, "hitMs": stats(times),
                                         "walkedOf": "\(walked)/\(times.count)", "foundOf": "\(found)/\(points.count)", "sameUnderPanelOf": "\(same)/\(points.count)",
                                         "webUrlOf": "\(urls)/\(points.count)", "domIdOf": "\(ids)/\(points.count)", "classesOf": "\(classes)/\(points.count)",
                                         "domIdWithin6AncestorsOf": "\(nearId)/\(points.count)", "classesWithin6AncestorsOf": "\(nearClasses)/\(points.count)"]
        }
        results["perApp"] = perApp
        for w in LiveWindows.read() where w.bundle == "com.apple.finder" && w.layer == 0 && !finderBefore.contains(w.id) {
            if let ax = AXRead.window(pid: w.pid, id: w.id, frame: w.frame, cap: 1), let close = AXRead.element(ax, "AXCloseButton") {
                AXUIElementPerformAction(close, "AXPress" as CFString)
            }
        }

        // 4. display shots through the engine's fail-closed freeze: the kept list and a fresh one
        let refused = refusedPids()
        let onScreen = Set(LiveWindows.read().filter { Refused.refuses(bundle: $0.bundle, name: $0.app) }.map(\.pid))
        var kept: [Double] = [], fresh: [Double] = [], refusedFreezes = 0
        for _ in 0..<10 {
            var t = EventClock.now
            if case .refused = await engine.frozenShots(windows: LiveWindows.read(), displays: displays) { refusedFreezes += 1 }
            kept.append((EventClock.now - t) * 1000)
            t = EventClock.now
            await engine.shots.refresh()
            if case .refused = await engine.frozenShots(windows: LiveWindows.read(), displays: displays) { refusedFreezes += 1 }
            fresh.append((EventClock.now - t) * 1000)
        }
        results["freezesRefused"] = refusedFreezes
        results["displayShotMs"] = ["keptList": stats(kept), "freshList": stats(fresh)]

        // 5. refused windows: listed, and left out of the shot's filter
        let refusedWindows = LiveWindows.read().filter { Refused.refuses(bundle: $0.bundle, name: $0.app) }
        if let content = await engine.shots.content(onScreen: onScreen, fresh: false) {
            let excluded = Shots.excludedPids(content.value, pids: [], refused: refused)
            results["refused"] = ["windows": refusedWindows.map { "\($0.app) (\($0.bundle ?? "?"))" }, "pidsRunning": refused.count, "pidsWithWindows": onScreen.count,
                                  "pidsExcludedFromShot": excluded.count, "everyOneWithAWindowExcluded": onScreen.isSubset(of: excluded)]
        }
        results["shotBySize"] = await shotSizes(displays[0])

        // 6. the tap takes the four keys and clicks while aiming: a listen-only tap after it sees none of them
        if !personActive() { await tapCheck() }
        engine.tap.wanted = false
        engine.tap.enable(false)

        let data = try! JSONSerialization.data(withJSONObject: results, options: [.prettyPrinted, .sortedKeys])
        print(String(decoding: data, as: UTF8.self))
        exit(0)
    }

    /// A process another thread started from a scratch folder: never driven.
    static func scratchApp(_ pid: pid_t) -> Bool {
        let path = NSRunningApplication(processIdentifier: pid)?.executableURL?.resolvingSymlinksInPath().path ?? ""
        return path.hasPrefix("/private/tmp/") || path.hasPrefix("/tmp/")
    }

    /// Whether the element or one of six ancestors has a DOM id, and classes.
    static func domNear(_ e: AXUIElement) -> (id: Bool, classes: Bool) {
        var cur: AXUIElement? = e
        var id = false, classes = false
        for _ in 0..<7 {
            guard let c = cur else { break }
            if !(AXRead.string(c, "AXDOMIdentifier") ?? "").isEmpty { id = true }
            if !AXRead.strings(c, "AXDOMClassList").isEmpty { classes = true }
            cur = AXRead.element(c, "AXParent")
        }
        return (id, classes)
    }

    /// One display shot at three output sizes: this display's, 4K's and the main display's 3200×1800 pt at 2x.
    static func shotSizes(_ d: AimDisplay) async -> [String: Any] {
        guard let content = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true),
              let sc = content.displays.first(where: { $0.displayID == d.id }) else { return [:] }
        var out: [String: Any] = [:]
        for (w, h) in [(Int(d.frame.w * d.scale), Int(d.frame.h * d.scale)), (3840, 2160), (6400, 3600)] {
            var times: [Double] = []
            for _ in 0..<8 {
                let filter = SCContentFilter(display: sc, excludingApplications: [], exceptingWindows: [])
                let config = SCStreamConfiguration()
                config.width = w
                config.height = h
                config.showsCursor = false
                config.captureResolution = .best
                let t = EventClock.now
                _ = try? await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
                times.append((EventClock.now - t) * 1000)
            }
            out["\(w)x\(h)"] = stats(times)
        }
        return out
    }

    static func tapCheck() async {
        let seen = TailCount()
        guard seen.start() else {
            results["tapCheck"] = "no listen-only tap (Input Monitoring is off): not checked"
            return
        }
        // a scratch window under the click: it counts any click that leaks
        let scratch = Scratch(frame: NSRect(x: 40, y: 40, width: 240, height: 160))
        scratch.orderFrontRegardless()
        await wait(0.3)
        lines = []
        engine.begin(t0: EventClock.now, via: "measure")
        await wait(0.3)
        let screenH = NSScreen.screens[0].frame.height
        postClick(at: CGPoint(x: 160, y: screenH - 120))
        await wait(0.2)
        postFlags(.maskShift)
        postFlags([])
        await wait(0.6)
        postFlags(.maskCommand)
        postFlags([])
        await wait(0.3)
        let marked = lines.contains { if case .mark = $0 { return true }; return false }
        post(key: 53, down: true)
        post(key: 53, down: false)
        await wait(0.3)
        let cancelled = lines.contains(.cancelled(why: "escape"))
        // the fail-safe: a main actor silent for 2.8 s; a click posted from another thread at 2.3 s must pass
        lines = []
        let before = seen.count
        engine.begin(t0: EventClock.now, via: "measure")
        await wait(0.3)
        let target = CGPoint(x: 160, y: screenH - 120)
        DispatchQueue.global().asyncAfter(deadline: .now() + 2.3) { Measure.postClickAnyThread(at: target) }
        usleep(2_800_000) // the main actor goes quiet on purpose
        await wait(0.5)
        let tripped = lines.contains(.cancelled(why: "stalled"))
        let passed = seen.count - before
        let aimingAfter = engine.tap.current.aiming
        scratch.orderOut(nil)
        seen.stop()
        results["failSafe"] = ["cancelled": tripped, "clickEventsPassed": passed, "scratchWindowClicks": scratch.clicks, "tapAimingAfter": aimingAfter]
        results["tapCheck"] = ["leakedToLaterTap": before, "clickMadeMark": marked, "escapeCancelled": cancelled,
                               "inputMonitoringGranted": CGPreflightListenEventAccess()]
    }
}

/// A listen-only tap at the tail: it counts marked events that got past the aim tap.
final class TailCount: @unchecked Sendable {
    var count = 0
    private var port: CFMachPort?

    func start() -> Bool {
        let types: [CGEventType] = [.leftMouseDown, .leftMouseUp, .keyDown, .keyUp, .flagsChanged]
        let mask = types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }
        guard let port = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .listenOnly, eventsOfInterest: mask,
                                           callback: { _, _, e, info in
                                               if e.getIntegerValueField(.eventSourceUserData) == AimTap.mark, let info {
                                                   Unmanaged<TailCount>.fromOpaque(info).takeUnretainedValue().count += 1
                                               }
                                               return Unmanaged.passUnretained(e)
                                           }, userInfo: Unmanaged.passUnretained(self).toOpaque()) else { return false }
        self.port = port
        CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, port, 0), .commonModes)
        CGEvent.tapEnable(tap: port, enable: true)
        return true
    }

    func stop() {
        if let port { CFMachPortInvalidate(port) }
    }
}

final class Scratch: NSWindow {
    var clicks = 0

    init(frame: NSRect) {
        super.init(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
        backgroundColor = NSColor(white: 0.5, alpha: 1)
        isReleasedWhenClosed = false
    }

    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }

    override func mouseDown(with event: NSEvent) {
        clicks += 1
    }
}

NSApplication.shared.setActivationPolicy(.accessory)
let mode = CommandLine.arguments.dropFirst().first
Task { @MainActor in
    switch mode {
    case "--scratch": ScratchApp.run(secret: CommandLine.arguments.last ?? "")
    case "--proof": await Proof.run()
    case "--wake": await Wake.run()
    default: await Measure.run()
    }
}
NSApp.run()

/// The foreign app of the proof: a second process with one window holding a password field, a text field and a
/// button. It prints the window's and the controls' frames in global top-left points, then waits for stdin to close.
@MainActor
enum ScratchApp {
    static var window: NSWindow?

    static func run(secret: String) {
        let frame = NSRect(x: 300, y: 300, width: 460, height: 240)
        let w = NSWindow(contentRect: frame, styleMask: [.titled], backing: .buffered, defer: false)
        w.title = "Aim proof"
        w.isReleasedWhenClosed = false
        let view = NSView(frame: NSRect(origin: .zero, size: frame.size))
        let secure = NSSecureTextField(frame: NSRect(x: 20, y: 170, width: 200, height: 24))
        secure.stringValue = secret
        secure.placeholderString = "Password"
        let field = NSTextField(frame: NSRect(x: 240, y: 170, width: 200, height: 24))
        field.stringValue = "Visible words"
        let button = NSButton(title: "Book a mooring", target: nil, action: nil)
        button.frame = NSRect(x: 20, y: 110, width: 200, height: 32)
        let area = NSTextView(frame: NSRect(x: 240, y: 60, width: 200, height: 80))
        area.string = "Body words of a document"
        for v in [secure, field, button, area] as [NSView] { view.addSubview(v) }
        w.contentView = view
        w.orderFrontRegardless()
        window = w
        let screenH = NSScreen.screens[0].frame.height
        func global(_ v: NSView) -> [String: Double] {
            let r = w.convertToScreen(v.convert(v.bounds, to: nil))
            return ["x": r.minX, "y": screenH - r.maxY, "w": r.width, "h": r.height]
        }
        let wf = w.frame
        let out: [String: Any] = ["window": ["x": wf.minX, "y": screenH - wf.maxY, "w": wf.width, "h": wf.height], "secure": global(secure), "field": global(field),
                                  "button": global(button), "pid": Int(getpid())]
        let data = try! JSONSerialization.data(withJSONObject: out)
        FileHandle.standardOutput.write(data + Data([0x0A]))
        FileHandle.standardInput.readabilityHandler = { h in if h.availableData.isEmpty { exit(0) } }
    }
}

/// S1's live proof on the real engine: marks in a foreign window with a password field, a removal by number, the
/// send, a whole-window take; the secret appears in no line and no text. And a refused app left out of a shot.
@MainActor
enum Proof {
    static var lines: [AimOut] = []
    static var checks: [String: Any] = [:]

    static func rect(_ d: Any?) -> Rect {
        let m = d as? [String: Double] ?? [:]
        return Rect(x: m["x"] ?? 0, y: m["y"] ?? 0, w: m["w"] ?? 0, h: m["h"] ?? 0)
    }

    static func centre(_ r: Rect) -> CGPoint { CGPoint(x: r.x + r.w / 2, y: r.y + r.h / 2) }

    static func mouse(_ type: CGEventType, _ p: CGPoint) {
        let src = CGEventSource(stateID: .privateState)
        guard let e = CGEvent(mouseEventSource: src, mouseType: type, mouseCursorPosition: p, mouseButton: .left) else { return }
        e.setIntegerValueField(.eventSourceUserData, value: AimTap.mark)
        e.post(tap: .cghidEventTap)
        Measure.lastPost = EventClock.now
    }

    static func click(_ p: CGPoint) async {
        mouse(.mouseMoved, p)
        await Measure.wait(0.12)
        mouse(.leftMouseDown, p)
        mouse(.leftMouseUp, p)
        await Measure.wait(0.25)
    }

    static func run() async {
        let idle = Measure.idleSeconds()
        guard idle >= 120 else {
            print("skipped: the person is active (idle \(Int(idle)) s)")
            exit(3)
        }
        Measure.lastPost = EventClock.now - idle
        let secret = "tc-secret-\(UInt32.random(in: 100_000...999_999))"
        let scratch = Process()
        scratch.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
        scratch.arguments = ["--scratch", secret]
        let outPipe = Pipe(), inPipe = Pipe()
        scratch.standardOutput = outPipe
        scratch.standardInput = inPipe
        try! scratch.run()
        let first = outPipe.fileHandleForReading.availableData
        let info = (try? JSONSerialization.jsonObject(with: first)) as? [String: Any] ?? [:]
        let win = rect(info["window"]), secure = rect(info["secure"]), button = rect(info["button"])
        await Measure.wait(0.5)

        let outDir = URL(fileURLWithPath: "/tmp/aim-proof", isDirectory: true)
        try? FileManager.default.removeItem(at: outDir)
        let engine = AimEngine(options: .init(out: outDir, watch: false, acceptPosted: true)) { lines.append($0) }
        engine.start()
        let home = CGEvent(source: nil)?.location ?? .zero

        // 1. marks: the password field, the button, an area; the button's mark removed by its number; Return sends
        engine.begin(t0: EventClock.now, via: "proof")
        await Measure.wait(0.5)
        await click(centre(secure))
        await click(centre(button))
        let a = CGPoint(x: win.x + 250, y: win.y + 120), b = CGPoint(x: win.x + 420, y: win.y + 200)
        mouse(.mouseMoved, a)
        mouse(.leftMouseDown, a)
        for k in 1...5 { mouse(.leftMouseDragged, CGPoint(x: a.x + (b.x - a.x) * Double(k) / 5, y: a.y + (b.y - a.y) * Double(k) / 5)) }
        mouse(.leftMouseUp, b)
        await Measure.wait(0.3)
        let buttonMark = engine.session?.book.marks.first { $0.kind == .thing && $0.facts?.role == "AXButton" }
        if let m = buttonMark { await click(CGPoint(x: m.frame.x + 2, y: m.frame.y + 2)) }
        Measure.post(key: 36, down: true)
        Measure.post(key: 36, down: false)
        for _ in 0..<40 where !lines.contains(where: { if case .done = $0 { return true }; return false }) { await Measure.wait(0.1) }
        let marked = lines
        checks["markedRun"] = marked.compactMap { l -> String? in
            switch l {
            case .mark(let m): return "mark \(m.n)"
            case .unmark(let n, _): return "unmark \(n)"
            case .done: return "done"
            case .cancelled(let why): return "cancelled \(why)"
            case .refused(let why): return "refused \(why)"
            case .started: return "started"
            default: return nil
            }
        }

        // 1b. Send while the freeze may still be under way: the tap is off and the aim gone before any wait
        lines = []
        engine.begin(t0: EventClock.now, via: "proof")
        await click(centre(button))
        engine.finish()
        checks["sendEndsAimAtOnce"] = !engine.tap.current.aiming && engine.session == nil
        for _ in 0..<30 where !lines.contains(where: { if case .done = $0 { return true }; if case .refused = $0 { return true }; return false }) { await Measure.wait(0.1) }
        checks["sendAfterFreezeWrote"] = lines.compactMap { l -> String? in
            if case .done = l { return "done" }
            if case .refused(let why) = l { return "refused \(why)" }
            return nil
        }
        let sent = lines
        // the picture's folder and file are his alone
        if case let .done(p, _, _, _, _)? = sent.first(where: { if case .done = $0 { return true }; return false }) {
            let fm = FileManager.default
            let fileMode = (try? fm.attributesOfItem(atPath: p.path)[.posixPermissions] as? Int) ?? -1
            let dirMode = (try? fm.attributesOfItem(atPath: (p.path as NSString).deletingLastPathComponent)[.posixPermissions] as? Int) ?? -1
            checks["pictureModes"] = String(format: "file %o, folder %o", fileMode, dirMode)
        }

        // 2. a whole-window take: Return with no mark, the pointer on the scratch window
        lines = []
        CGWarpMouseCursorPosition(centre(win))
        await Measure.wait(0.2)
        engine.begin(t0: EventClock.now, via: "proof")
        await Measure.wait(0.4)
        Measure.post(key: 36, down: true)
        Measure.post(key: 36, down: false)
        for _ in 0..<80 where !lines.contains(where: { if case .done = $0 { return true }; return false }) { await Measure.wait(0.1) }
        let whole = lines
        CGWarpMouseCursorPosition(home)

        let encoded = (marked + sent + whole).compactMap { try? $0.line() }.map { String(decoding: $0, as: UTF8.self) }
        checks["secretInAnyLine"] = encoded.contains { $0.contains(secret) }
        var markLines: [AimMarkLine] = []
        var unmarks = 0
        var done: (AimPicture, [AimCrop], [AimMarkLine])?
        for l in marked {
            switch l {
            case .mark(let m): markLines.append(m)
            case .unmark: unmarks += 1
            case let .done(p, c, m, _, _): done = (p, c, m)
            default: break
            }
        }
        checks["markLines"] = markLines.map { "\($0.n) \($0.kind) \($0.what)\($0.role.map { " role " + $0 } ?? "")" }
        checks["unmarks"] = unmarks
        if let (p, c, m) = done {
            checks["done"] = ["of": p.of, "size": "\(p.width)x\(p.height)", "exists": FileManager.default.fileExists(atPath: p.path), "crops": c.count,
                              "marks": m.map { "\($0.n) \($0.kind) \($0.what) rect \($0.rect.map { "\($0.x),\($0.y),\($0.w),\($0.h)" } ?? "-")" }]
        } else { checks["done"] = "no done line" }
        for l in whole {
            if case let .done(p, _, _, w, _) = l {
                checks["whole"] = ["of": p.of, "size": "\(p.width)x\(p.height)", "app": w?.app ?? "-", "textHasSecret": w?.text.contains(secret) ?? false,
                                   "textHasSingleLineFieldValue": w?.text.contains("Visible words") ?? false, "textHasTextAreaBody": w?.text.contains("Body words") ?? false,
                                   "textHasButton": w?.text.contains("Book a mooring") ?? false]
            }
        }

        // 3. the old helper on the same window, for comparison: does its text carry the secret?
        let helper = "/tmp/aim-old-appshot-helper"
        if FileManager.default.isExecutableFile(atPath: helper), let pid = info["pid"] as? Int {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: helper)
            p.arguments = ["axdump", "--pid", "\(pid)", "--title", "Aim proof"]
            let pipe = Pipe()
            p.standardOutput = pipe
            try? p.run()
            p.waitUntilExit()
            let text = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
            checks["oldHelperTextHasSecret"] = text.contains(secret)
        }

        // 4. a refused app left out of a display shot: the scene holds only the refused app's windows
        checks["refusedShot"] = await refusedShot()

        try? inPipe.fileHandleForWriting.close()
        scratch.waitUntilExit()
        let data = try! JSONSerialization.data(withJSONObject: checks, options: [.prettyPrinted, .sortedKeys])
        print(String(decoding: data, as: UTF8.self))
        exit(0)
    }

    /// Two shots of the display with every app but the refused ones left out: one by that alone (the refused app
    /// shows), one with the engine's exclusion added. The refused windows' pixels must differ between them and
    /// the second must match a shot with nothing in it. Pixels stay in memory.
    static func refusedShot() async -> [String: Any] {
        guard let content = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true),
              let d = LiveWindows.displays().first, let sc = content.displays.first(where: { $0.displayID == d.id }) else { return ["error": "no content"] }
        let refused = refusedPids()
        let wins = LiveWindows.read().filter { Refused.refuses(bundle: $0.bundle, name: $0.app) && $0.layer == 0 }
        guard let target = wins.first else { return ["skipped": "no refused window on screen"] }
        let others = content.applications.filter { !refused.contains($0.processID) }
        let excluded = Shots.excludedPids(content, pids: Set(others.map(\.processID)).union([getpid()]), refused: refused)
        let withEngine = content.applications.filter { excluded.contains($0.processID) }
        func shot(_ apps: [SCRunningApplication]) async -> CGImage? {
            let config = SCStreamConfiguration()
            config.width = Int(d.frame.w * d.scale)
            config.height = Int(d.frame.h * d.scale)
            config.showsCursor = false
            return try? await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(display: sc, excludingApplications: apps, exceptingWindows: []), configuration: config)
        }
        guard let shows = await shot(others), let engineShot = await shot(withEngine), let empty = await shot(content.applications) else { return ["error": "no shot"] }
        let r = CGRect(x: target.frame.x - d.frame.x, y: target.frame.y - d.frame.y, width: target.frame.w, height: target.frame.h)
        return ["window": target.app, "refusedVisibleDiff": diff(shows, empty, r), "engineDiffFromEmpty": diff(engineShot, empty, r)]
    }

    /// The mean absolute difference of two images over a rect (points at scale 1 of image width / display width).
    static func diff(_ a: CGImage, _ b: CGImage, _ r: CGRect) -> Double {
        func bytes(_ img: CGImage) -> [UInt8] {
            var out = [UInt8](repeating: 0, count: img.width * img.height * 4)
            let ctx = CGContext(data: &out, width: img.width, height: img.height, bitsPerComponent: 8, bytesPerRow: img.width * 4,
                                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
            ctx.draw(img, in: CGRect(x: 0, y: 0, width: img.width, height: img.height))
            return out
        }
        let pa = bytes(a), pb = bytes(b)
        let k = Double(a.width) / Double(NSScreen.screens[0].frame.width)
        let x0 = max(0, Int(r.minX * k)), x1 = min(a.width, Int(r.maxX * k)), y0 = max(0, Int(r.minY * k)), y1 = min(a.height, Int(r.maxY * k))
        var sum = 0.0, n = 0.0
        for y in stride(from: y0, to: y1, by: 4) {
            for x in stride(from: x0, to: x1, by: 4) {
                let i = (y * a.width + x) * 4
                sum += abs(Double(pa[i]) - Double(pb[i])) + abs(Double(pa[i + 1]) - Double(pb[i + 1])) + abs(Double(pa[i + 2]) - Double(pb[i + 2]))
                n += 3
            }
        }
        return n > 0 ? (sum / n * 10).rounded() / 10 : -1
    }
}

/// The display asleep, then woken as an aim begins: the aim must survive the wake's display notice.
@MainActor
enum Wake {
    static func sh(_ path: String, _ args: [String]) -> Process {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: path)
        p.arguments = args
        try? p.run()
        return p
    }

    static func run() async {
        let idle = Measure.idleSeconds()
        guard idle >= 120 else {
            print("skipped: the person is active (idle \(Int(idle)) s)")
            exit(3)
        }
        var lines: [AimOut] = []
        var notices = 0
        let engine = AimEngine(options: .init(out: URL(fileURLWithPath: "/tmp/aim-wake"), watch: false, acceptPosted: true)) { lines.append($0) }
        engine.start()
        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { notices += 1 }
        }
        sh("/usr/bin/pmset", ["displaysleepnow"]).waitUntilExit()
        await Measure.wait(6)
        let asleep = CGDisplayIsAsleep(CGMainDisplayID()) != 0
        // wake it as an aim begins
        let wake = sh("/usr/bin/caffeinate", ["-u", "-t", "2"])
        engine.begin(t0: EventClock.now, via: "wake")
        await Measure.wait(5)
        let survived = engine.session != nil
        engine.cancel(why: "end")
        wake.waitUntilExit()
        let out: [String: Any] = ["displayAsleepBefore": asleep, "screenNotices": notices, "aimSurvivedWake": survived,
                                  "lines": lines.compactMap { l -> String? in
                                      switch l {
                                      case .started: return "started"
                                      case .cancelled(let why): return "cancelled \(why)"
                                      case .refused(let why): return "refused \(why)"
                                      default: return nil
                                      }
                                  }]
        print(String(decoding: try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), as: UTF8.self))
        exit(0)
    }
}
