#if canImport(AppKit)
import AimKit
import AppKit
import ApplicationServices
import AXText
import ComputerProtocol
import Foundation
import Input

/// `tc-computer aim` (docs/computer-protocol.md §32): one long-lived process that watches for the double ⌘, aims,
/// marks and writes the capture. Everything here runs on the main actor except the AX hit tests (a serial queue,
/// newest wins) and the shots (tasks).
@MainActor
public final class AimEngine {
    public enum OnDouble: String, Sendable {
        /// a double ⌘ aims
        case aim
        /// a double ⌘ takes the window under the pointer at once, as today's appshot does
        case shot
    }

    public struct Options: Sendable {
        public var out: URL
        public var watch: Bool
        public var onDouble: OnDouble
        /// a proof's opt-in: events a program posted count as his (`--accept-posted`; §32.4)
        public var acceptPosted: Bool

        public init(out: URL, watch: Bool = true, onDouble: OnDouble = .aim, acceptPosted: Bool = false) {
            self.out = out
            self.watch = watch
            self.onDouble = onDouble
            self.acceptPosted = acceptPosted
        }
    }

    /// One app message's cap while hovering (§32.3): a silent app keeps its window outline.
    nonisolated static let hitCap = 0.15

    struct Hover {
        var point: AimPoint
        var window: AimWindow
        var element: Rect?
        var ref: AXRef?
        var secure = false
        var docket: (what: String?, where: String?)?
    }

    /// The freeze's end: each display's shot, or refused because a refused app could not be left out for sure.
    enum Frozen: Sendable {
        case images([UInt32: ImageRef])
        case refused
    }

    struct Session {
        let t0: Double
        let windows: [AimWindow]
        let displays: [AimDisplay]
        var frozen: [UInt32: ImageRef] = [:]
        var freezing: Task<Frozen, Never>?
        var book = MarkBook()
        /// a press that began on the note sheet: the sheet's, never a mark
        var sheetPress = SheetPress()
        var hover: Hover?
        var refusedHover = false
        var press: AimPoint?
        var shift = false
        var timings = AimTimings()
        var sheet: Rect?
        /// what Docket said of a mark in its own window, by mark id
        var docket: [Int: (what: String?, where: String?)] = [:]
    }

    let options: Options
    let write: (AimOut) -> Void
    let overlay = Overlay()
    let shots = Shots()
    var tap: AimTap!
    private(set) var session: Session?
    /// the app under the pointer at the last hover, for S0
    private(set) var lastHoverApp: String?
    private var double = DoubleCommand()
    private var docketPids: Set<pid_t> = []
    private let ownPid = getpid()
    private let hitQueue = DispatchQueue(label: "tc-computer.aim-hit", qos: .userInteractive)
    private var hitBusy = false
    private var pendingHit: (AimPoint, AimWindow)?
    private var askedTree: Set<pid_t> = []
    private var nextAsk = 0
    private var askOpen: (id: Int, window: Int, at: Double)?
    private var pendingAsk: (AimWindow, AimPoint)?
    private var monitors: [Any] = []
    private var captures = 0
    private var heartbeat: Timer?
    private var stopObservers: [(NotificationCenter, NSObjectProtocol)] = []

    public init(options: Options, write: @escaping (AimOut) -> Void) {
        self.options = options
        self.write = write
        tap = AimTap { e in DispatchQueue.main.async { MainActor.assumeIsolated { self.tapped(e) } } }
        tap.set { $0.acceptPosted = options.acceptPosted }
    }

    public var aiming: Bool { session != nil }

    /// Starts the tap and the watch and says `ready`.
    public func start() {
        let ax = AXIsProcessTrusted(), screen = CGPreflightScreenCaptureAccess()
        if ax, tap.start() { tap.enable(false) }
        if options.watch && ax { watch() }
        // what ends an aim at once (AimStop): sleep, the screens sleeping, another user's session, a lock, new displays
        let centres: [(NotificationCenter, Set<String>)] = [(NSWorkspace.shared.notificationCenter, AimStop.workspace),
                                                            (DistributedNotificationCenter.default(), AimStop.distributed),
                                                            (NotificationCenter.default, AimStop.application)]
        for (centre, names) in centres {
            for name in names {
                let token = centre.addObserver(forName: Notification.Name(name), object: nil, queue: .main) { note in
                    let name = note.name.rawValue
                    MainActor.assumeIsolated { self.stopped(by: name) }
                }
                stopObservers.append((centre, token))
            }
        }
        Task { await shots.refresh() }
        write(.ready(accessibility: ax, screenRecording: screen, displays: overlay.screens.count))
    }

    private func stopped(by name: String) {
        if name == NSApplication.didChangeScreenParametersNotification.rawValue {
            // a display waking from sleep sends this notice with nothing changed: it ends no aim
            guard AimStop.displaysChanged(before: overlay.screens.map(\.display), after: LiveWindows.displays()) else { return }
            overlay.rebuild()
        }
        if AimStop.cancels(name) { cancel(why: AimStop.why(name)) }
    }

    // MARK: the watch

    /// The bare double ⌘ while not aiming, through global monitors as the helper had it (Accessibility alone).
    private func watch() {
        let accept = options.acceptPosted
        // a program's ⌘ ⌘ starts no aim (§32.4): only the keyboard's own events are heard
        let posted = { (ev: NSEvent) -> Bool in
            guard let cg = ev.cgEvent else { return false }
            return !Posted.heard(sourcePid: cg.getIntegerValueField(.eventSourceUnixProcessID), userData: cg.getIntegerValueField(.eventSourceUserData), acceptPosted: accept)
        }
        let keys = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown]) { ev in
            let skip = posted(ev)
            MainActor.assumeIsolated { if !self.aiming, !skip { self.double.key() } }
        }
        let flags = NSEvent.addGlobalMonitorForEvents(matching: [.flagsChanged]) { ev in
            guard !posted(ev) else { return }
            let f = ev.modifierFlags.intersection(.deviceIndependentFlagsMask)
            let kind: DoubleCommand.Flags = f == .command ? .command : (f.isEmpty ? .released : .other)
            let time = ev.timestamp
            MainActor.assumeIsolated {
                guard !self.aiming, self.double.flags(kind, at: time) else { return }
                self.doubled(at: time)
            }
        }
        monitors = [keys, flags].compactMap { $0 }
    }

    private func doubled(at time: Double) {
        switch options.onDouble {
        case .aim: begin(t0: time, via: "double-command")
        case .shot: Task { await self.takeWindowNow(t0: time) }
        }
    }

    // MARK: the wire in

    public func handle(_ line: AimIn) {
        switch line {
        case .begin:
            begin(t0: EventClock.now, via: "begin")
        case let .answer(id, frame, what, where_, _):
            answered(id: id, frame: frame, what: what, where: where_)
        case .panel(let frame):
            session?.sheet = frame
            tap.set { $0.sheet = frame }
        case .end(let send):
            if send { finish() } else { cancel(why: "end") }
        case .pids(let pids):
            docketPids = Set(pids)
        }
    }

    // MARK: an aim

    /// The key's moment: outline the window under the pointer first, then the element and the frozen screen.
    public func begin(t0: Double, via: String) {
        guard session == nil else { return }
        // no tap, no aim: a click would reach the app below
        guard AXIsProcessTrusted(), tap.start() else { return write(.refused(why: "accessibility")) }
        guard CGPreflightScreenCaptureAccess() else { return write(.refused(why: "screen-recording")) }
        let windows = LiveWindows.read()
        let displays = LiveWindows.displays()
        session = Session(t0: t0, windows: windows, displays: displays)
        let now = EventClock.now
        let mods = CGEventSource.flagsState(.combinedSessionState).intersection(AimTap.watched)
        tap.set {
            $0.aiming = true
            $0.sheet = nil
            $0.beat = now
            $0.started = now
            $0.mods = mods
        }
        tap.enable(true)
        // the beat the tap's fail-safe listens for: a quiet main actor lets every event through
        heartbeat = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { _ in
            let now = EventClock.now
            MainActor.assumeIsolated { self.tap.set { $0.beat = now } }
        }
        overlay.show()
        hover(to: pointer())
        overlay.commit()
        let outlined = (EventClock.now - t0) * 1000
        session?.timings.outlinedMs = outlined
        write(.started(t0: t0, via: via, outlinedMs: outlined))
        freeze(windows: windows, displays: displays)
    }

    /// Every display shot with our app and the refused ones left out, failing closed (§32.6, `ShotGuard`).
    private func freeze(windows: [AimWindow], displays: [AimDisplay]) {
        let t0 = session?.t0 ?? 0
        session?.freezing = Task {
            let result = await self.frozenShots(windows: windows, displays: displays)
            guard self.session?.t0 == t0 else { return result }
            switch result {
            case .images(let images):
                for (id, image) in images { self.overlay.freeze(display: id, image: image.image) }
                self.overlay.commit()
                self.session?.frozen = images
                self.session?.timings.frozenMs = (EventClock.now - t0) * 1000
            case .refused:
                self.teardown()
                self.write(.refused(why: "refused-app"))
            }
            return result
        }
    }

    /// Before the shot every refused app on screen must be among the excluded, else a fresh list, else no shot.
    /// After it the window list is read again: a refused window from a pid the shot did not exclude means a second
    /// shot with a fresh list, and if one is still there its frame is painted black.
    func frozenShots(windows: [AimWindow], displays: [AimDisplay]) async -> Frozen {
        var shown = Set(windows.filter { Refused.refuses(bundle: $0.bundle, name: $0.app) }.map(\.pid))
        var refused = refusedPids().union(shown)
        for attempt in 0..<2 {
            guard let content = await shots.content(onScreen: shown, fresh: attempt > 0) else { return .refused }
            let excluded = Shots.excludedPids(content.value, pids: [ownPid], refused: refused)
            guard ShotGuard.missing(onScreen: shown, excluded: excluded).isEmpty else {
                if attempt == 0 { continue }
                return .refused
            }
            let images = await shots.shoot(displays, content: content, excluding: excluded)
            let late = ShotGuard.late(LiveWindows.read(), excluded: excluded)
            if late.isEmpty { return .images(images) }
            if attempt == 0 {
                shown.formUnion(late.map(\.pid))
                refused.formUnion(late.map(\.pid))
                continue
            }
            return .images(Picture.blackout(images, ShotGuard.blackout(late, displays: displays), displays: displays))
        }
        return .refused
    }

    /// The pointer in global top-left points.
    func pointer() -> AimPoint {
        let p = CGEvent(source: nil)?.location ?? .zero
        return AimPoint(x: p.x, y: p.y)
    }

    private func tapped(_ e: TapEvent) {
        if case .trigger = e.kind { return triggerHook?(e) ?? () }
        if case .tripped = e.kind { return cancel(why: "stalled") }
        guard let s = session else { return }
        switch e.kind {
        case .moved:
            hover(to: e.point)
        case .down:
            if session?.sheetPress.down(at: e.point, sheet: s.sheet) == true { return }
            hover(to: e.point)
            session?.press = e.point
        case .dragged:
            if s.sheetPress.dragged() { return }
            if let down = s.press, Gesture.dragging(down: down, now: e.point) {
                overlay.area(Gesture.of(down: down, up: e.point).rect)
                overlay.outline(nil)
            }
        case .up:
            if session?.sheetPress.up() == true { return }
            guard let down = s.press else { return }
            session?.press = nil
            overlay.area(nil)
            placed(Gesture.of(down: down, up: e.point), down: down)
        case .key(let code, let isDown):
            guard isDown else { return }
            // another key in a chord (⌘C in the sheet) is never half of a double ⌘
            if code == -1 { return double.key() }
            guard s.sheet == nil else { return }
            if code == TapRule.escape { cancel(why: "escape") } else { finish() }
        case .flags(let kind, let shift):
            session?.shift = shift
            if double.flags(kind, at: e.time) { finish() }
            if let h = s.hover { outline(h) }
        case .otherMouse, .trigger, .tripped:
            break
        }
    }

    /// S0's hook: the harness's marked F19.
    public var triggerHook: ((TapEvent) -> Void)?

    // MARK: hover

    func hover(to p: AimPoint) {
        guard var s = session else { return }
        guard let w = WindowPick.under(p, in: s.windows, skipping: [ownPid]) else {
            s.hover = nil
            s.refusedHover = false
            session = s
            overlay.outline(nil)
            return
        }
        if Refused.refuses(bundle: w.bundle, name: w.app) {
            s.hover = nil
            s.refusedHover = true
            session = s
            overlay.outline(nil)
            return
        }
        lastHoverApp = w.app
        var h = Hover(point: p, window: w)
        if let kept = s.hover, kept.window.id == w.id { h = kept }
        h.point = p
        if let r = h.element, !WindowPick.contains(r, p) {
            h.element = nil
            h.ref = nil
            h.docket = nil
        }
        s.hover = h
        s.refusedHover = false
        session = s
        outline(h)
        if docketPids.contains(w.pid) { ask(w, p) } else { requestHit(p, w) }
    }

    private func outline(_ h: Hover) {
        let shift = session?.shift ?? false
        overlay.outline(shift ? h.window.frame : (h.element.flatMap { PictureRule.intersect($0, h.window.frame) } ?? h.window.frame))
    }

    private func requestHit(_ p: AimPoint, _ w: AimWindow) {
        guard !hitBusy else {
            pendingHit = (p, w)
            return
        }
        hitBusy = true
        let pid = w.pid
        let askTree = !askedTree.contains(pid)
        askedTree.insert(pid)
        hitQueue.async {
            if askTree { AXRead.askForTree(pid: pid) }
            let result = Self.hitTest(p, w)
            DispatchQueue.main.async { MainActor.assumeIsolated { self.hitDone(w, p, result) } }
        }
    }

    public struct HitResult: Sendable {
        var ref: AXRef?
        public var frame: Rect?
        public var secure = false
        public var walked = false
        public var ms: Double
    }

    /// The element at the point in the window: its frame and whether it is a secure field. Off the main actor.
    nonisolated static func hitTest(_ p: AimPoint, _ w: AimWindow) -> HitResult {
        let start = EventClock.now
        guard let axWindow = AXRead.window(pid: w.pid, id: w.id, frame: w.frame, cap: hitCap) else {
            return HitResult(ms: (EventClock.now - start) * 1000)
        }
        let hit = PointHit.element(at: ScreenPoint(x: p.x, y: p.y), pid: w.pid, window: axWindow, cap: hitCap)
        guard let e = hit.element else { return HitResult(walked: hit.walked, ms: (EventClock.now - start) * 1000) }
        let secure = !mayName(role: AXRead.string(e, "AXRole"), subrole: AXRead.string(e, "AXSubrole"))
        return HitResult(ref: AXRef(element: e), frame: AXRead.frame(e), secure: secure, walked: hit.walked, ms: (EventClock.now - start) * 1000)
    }

    private func hitDone(_ w: AimWindow, _ p: AimPoint, _ r: HitResult) {
        hitBusy = false
        lastHit = r
        // the newest wins: an answer counts only for the window and point he is on now
        if var s = session, var h = s.hover, h.window.id == w.id {
            if let f = r.frame, WindowPick.contains(f, h.point) {
                h.element = f
                h.ref = r.ref
                h.secure = r.secure
                s.hover = h
                if s.timings.elementMs == nil { s.timings.elementMs = (EventClock.now - s.t0) * 1000 }
                session = s
                outline(h)
                overlay.commit()
            }
        }
        if let (np, nw) = pendingHit {
            pendingHit = nil
            requestHit(np, nw)
        }
    }

    /// The last hit test's answer, for S0.
    public private(set) var lastHit: HitResult?

    /// One question to Docket at a time: a newer point waits for the answer, or for the cap to pass.
    private func ask(_ w: AimWindow, _ p: AimPoint) {
        if let open = askOpen, EventClock.now - open.at < Self.hitCap {
            pendingAsk = (w, p)
            return
        }
        nextAsk += 1
        askOpen = (nextAsk, w.id, EventClock.now)
        pendingAsk = nil
        write(.ask(id: nextAsk, windowId: w.id, x: p.x, y: p.y))
    }

    private func answered(id: Int, frame: Rect?, what: String?, where: String?) {
        guard let open = askOpen, open.id == id else { return }
        askOpen = nil
        if let (w, p) = pendingAsk { ask(w, p) }
        guard var s = session, var h = s.hover, h.window.id == open.window else { return }
        h.element = frame
        h.docket = (what, `where`)
        s.hover = h
        session = s
        outline(h)
    }

    // MARK: marks

    private func placed(_ g: Gesture, down: AimPoint) {
        guard var s = session else { return }
        if case .click = g, let n = s.book.badge(at: down) {
            let moved = s.book.remove(n)
            session = s
            overlay.draw(s.book.marks)
            write(.unmark(n: n, moved: moved.map { [$0.from, $0.to] }))
            return
        }
        switch g {
        case .drag(let r):
            let w = PictureRule.window(holding: r, in: s.windows, skipping: [ownPid])
            if let w, Refused.refuses(bundle: w.bundle, name: w.app) { return write(.skipped(app: w.app)) }
            add(AimMark(kind: .area, frame: r, window: w, source: .picture))
        case .click:
            guard let h = s.hover else {
                // a password app's window: no mark, and the sheet says why once
                if s.refusedHover, let w = WindowPick.under(down, in: s.windows, skipping: [ownPid]), Refused.refuses(bundle: w.bundle, name: w.app) {
                    write(.skipped(app: w.app))
                }
                return
            }
            let live = LiveWindows.frame(of: h.window.id)
            guard Drift.keepsThing(frozen: h.window.frame, live: live) else {
                // the window moved since the freeze: an area of what was drawn
                add(AimMark(kind: .area, frame: h.element ?? h.window.frame, window: h.window, source: .picture))
                return
            }
            if let d = h.docket, let f = h.element, !s.shift {
                add(AimMark(kind: .thing, frame: f, window: h.window, source: .docket), docket: d)
            } else if let f = h.element, let ref = h.ref, !s.shift {
                let id = add(AimMark(kind: .thing, frame: f, window: h.window, facts: h.secure ? ThingFacts(role: "AXTextField", subrole: "AXSecureTextField") : nil, source: .ax), emit: h.secure)
                guard !h.secure, let id else { return }
                hitQueue.async {
                    let facts = AXRead.facts(ref.element)
                    DispatchQueue.main.async { MainActor.assumeIsolated { self.factsFound(id, facts) } }
                }
            } else {
                add(AimMark(kind: .thing, frame: h.window.frame, window: h.window, facts: ThingFacts(role: "AXWindow", name: h.window.title), source: .ax))
            }
        }
    }

    @discardableResult
    private func add(_ mark: AimMark, docket: (what: String?, where: String?)? = nil, emit: Bool = true) -> Int? {
        guard session != nil, session!.book.add(mark) != nil, let placed = session!.book.marks.last else { return nil }
        if let docket { session!.docket[placed.id] = docket }
        overlay.draw(session!.book.marks)
        overlay.commit()
        if emit { write(.mark(line(placed, picture: nil))) }
        return placed.id
    }

    private func factsFound(_ id: Int, _ facts: ThingFacts) {
        guard session != nil, session!.book.update(id: id, { $0.facts = facts }), let m = session!.book.marks.first(where: { $0.id == id }) else { return }
        write(.mark(line(m, picture: nil)))
    }

    func line(_ m: AimMark, picture: Rect?, in s: Session? = nil) -> AimMarkLine {
        let facts = m.facts?.named
        let docket = (s ?? session)?.docket[m.id]
        let isWindow = facts?.role == "AXWindow"
        return AimMarkLine(n: m.n, kind: m.kind.rawValue, frame: m.frame, rect: picture.map { PictureRule.fraction(m.frame, of: $0) },
                           what: docket?.what ?? m.what, where: docket?.where ?? WhatLine.whereLine(isWindow ? nil : facts, app: m.window?.app, window: m.window?.title),
                           source: m.source.rawValue, app: m.window?.app, bundle: m.window?.bundle, window: m.window?.title,
                           role: facts?.role, name: facts?.name, url: facts?.url, domId: facts?.domId, classes: facts.flatMap { $0.classes.isEmpty ? nil : $0.classes })
    }

    // MARK: the end

    public func cancel(why: String) {
        guard session != nil else { return }
        teardown()
        write(.cancelled(why: why))
    }

    /// How long Send waits for a freeze still under way.
    static let freezeWait = 1.0

    /// Send: the marked picture and its crops; with no mark, the window under the pointer whole. The aim ends first,
    /// before any wait: the tap is off and the panels gone, so a slow shot never holds his mouse or keys.
    public func finish() {
        guard let s = session else { return }
        teardown()
        if s.book.marks.isEmpty {
            let w = s.hover?.window ?? WindowPick.under(pointer(), in: s.windows, skipping: [ownPid])
            guard let w, !Refused.refuses(bundle: w.bundle, name: w.app) else { return write(.refused(why: "app")) }
            Task { await self.takeWindow(w, timings: s.timings) }
            return
        }
        Task {
            var done = s
            if done.frozen.isEmpty, let freezing = s.freezing {
                guard case .images(let images)? = await within(Self.freezeWait, { await freezing.value }), !images.isEmpty else {
                    return self.write(.refused(why: "picture"))
                }
                done.frozen = images
            }
            guard !done.frozen.isEmpty else { return self.write(.refused(why: "picture")) }
            self.writeMarked(done)
        }
    }

    private func teardown() {
        heartbeat?.invalidate()
        heartbeat = nil
        session = nil
        pendingHit = nil
        askOpen = nil
        pendingAsk = nil
        tap.set { $0.aiming = false; $0.sheet = nil }
        if !tap.wanted { tap.offUnlessHeld() }
        overlay.hide()
    }

    /// The next picture's path; the folder is his alone (0700), each picture 0600 (`Picture.jpeg`).
    private func stem() -> URL {
        captures += 1
        try? FileManager.default.createDirectory(at: options.out, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: options.out.path)
        return options.out.appendingPathComponent("aim-\(getpid())-\(captures)")
    }

    private func writeMarked(_ s: Session) {
        guard let extent = PictureRule.extent(of: s.book.marks, displays: s.displays),
              let image = Picture.render(extent, displays: s.displays, frozen: s.frozen, marks: s.book.marks) else { return write(.refused(why: "picture")) }
        let base = stem()
        let url = base.appendingPathExtension("jpg")
        guard Picture.jpeg(image, to: url) else { return write(.refused(why: "picture")) }
        var crops: [AimCrop] = []
        for c in PictureRule.crops(s.book.marks, picture: extent.frame) {
            guard let img = Picture.crop(c.rect, displays: s.displays, frozen: s.frozen) else { continue }
            let cu = URL(fileURLWithPath: base.path + "-\(c.n).jpg")
            if Picture.jpeg(img, to: cu) { crops.append(AimCrop(n: c.n, path: cu.path, width: img.width, height: img.height)) }
        }
        write(.done(picture: AimPicture(path: url.path, width: image.width, height: image.height, of: extent.of), crops: crops,
                    marks: s.book.marks.map { line($0, picture: extent.frame, in: s) }, window: nil, timings: s.timings))
    }

    /// Today's appshot, unchanged: the front window whole, never one of Docket's own, no aim, no freeze.
    func takeWindowNow(t0: Double) async {
        guard AXIsProcessTrusted() else { return write(.refused(why: "accessibility")) }
        guard CGPreflightScreenCaptureAccess() else { return write(.refused(why: "screen-recording")) }
        guard let w = WindowPick.front(in: LiveWindows.read(), skipping: docketPids.union([ownPid])) else { return write(.refused(why: "no-window")) }
        guard !Refused.refuses(bundle: w.bundle, name: w.app) else { return write(.refused(why: "app")) }
        write(.started(t0: t0, via: "double-command", outlinedMs: nil))
        await takeWindow(w, timings: AimTimings())
    }

    private func takeWindow(_ w: AimWindow, timings: AimTimings) async {
        guard let shot = await shots.window(id: w.id) else { return write(.refused(why: "window-gone")) }
        let url = stem().appendingPathExtension("jpg")
        guard Picture.jpeg(shot.image, to: url) else { return write(.refused(why: "picture")) }
        let pid = w.pid, title = w.title ?? ""
        let text = await Task.detached { WindowText.axText(pid: pid, windowTitle: title) }.value
        write(.done(picture: AimPicture(path: url.path, width: shot.image.width, height: shot.image.height, of: "window"), crops: [], marks: [],
                    window: AimWindowText(app: w.app, bundle: w.bundle, title: title, text: text.text, thin: text.thin), timings: timings))
    }
}

extension Gesture {
    var rect: Rect? {
        if case .drag(let r) = self { return r }
        return nil
    }
}
#endif
