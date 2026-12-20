#if canImport(AppKit)
import AimKit
import ApplicationServices
import ComputerCore
import ComputerProtocol
import Foundation

/// One event the tap saw, handed to the main actor.
public struct TapEvent: Sendable {
    public enum Kind: Sendable {
        case moved, down, dragged, up, otherMouse, key(code: Int64, down: Bool), flags(DoubleCommand.Flags, shift: Bool), trigger
        /// the fail-safe turned the tap off: the main actor went quiet or the aim grew too old
        case tripped
    }

    public let kind: Kind
    public let point: AimPoint
    /// the event's own time, seconds since boot
    public let time: Double
}

/// The aim's session event tap (§32.4): an active tap, head-inserted, on a thread of its own. It needs the
/// Accessibility grant alone (an active tap; Input Monitoring is for listen-only key taps). `TapRule` decides each
/// event from `State`, which the main actor sets.
final class AimTap: @unchecked Sendable {
    struct State: Sendable {
        var aiming = false
        var sheet: Rect?
        /// the main actor's last beat, and when the aim began (seconds since boot)
        var beat = 0.0
        var started = 0.0
        /// Shift and ⌘ as the tap last saw them
        var mods: CGEventFlags = []
        /// a proof's opt-in (`--accept-posted`): posted events count as his
        var acceptPosted = false
    }

    static let watched: CGEventFlags = [.maskShift, .maskCommand]

    /// what `eventSourceUserData` carries on S0's own posted events
    static let mark: Int64 = 0x7463_6169_6D00

    private let lock = NSLock()
    private var state = State()
    private var port: CFMachPort?
    private var loop: CFRunLoop?
    let deliver: @Sendable (TapEvent) -> Void

    init(deliver: @escaping @Sendable (TapEvent) -> Void) {
        self.deliver = deliver
    }

    func set(_ change: (inout State) -> Void) {
        lock.withLock { change(&state) }
    }

    var current: State { lock.withLock { state } }

    var started: Bool { lock.withLock { port != nil } }

    /// Starts the tap; false when the system refuses one (no Accessibility).
    func start() -> Bool {
        if started { return true }
        let types: [CGEventType] = [.mouseMoved, .leftMouseDown, .leftMouseUp, .leftMouseDragged, .rightMouseDown, .rightMouseUp, .rightMouseDragged,
                                    .otherMouseDown, .otherMouseUp, .otherMouseDragged, .scrollWheel, .keyDown, .keyUp, .flagsChanged]
        let mask = types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }
        let retained = Unmanaged.passRetained(self)
        guard let port = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: mask,
                                           callback: aimTapCallback, userInfo: retained.toOpaque()) else {
            retained.release()
            return false
        }
        let source = Unchecked(CFMachPortCreateRunLoopSource(nil, port, 0))
        let ready = DispatchSemaphore(value: 0)
        let holder = LoopBox()
        let boxed = Unchecked(port)
        let thread = Thread {
            holder.loop = CFRunLoopGetCurrent()
            CFRunLoopAddSource(holder.loop, source.value, .commonModes)
            CGEvent.tapEnable(tap: boxed.value, enable: true)
            ready.signal()
            CFRunLoopRun()
            retained.release()
        }
        thread.name = "tc-computer.aim-tap"
        thread.qualityOfService = .userInteractive
        thread.start()
        ready.wait()
        lock.withLock {
            self.port = port
            self.loop = holder.loop
        }
        return true
    }

    /// On only while aiming (and for S0's trigger): between aims no event waits on this process.
    func enable(_ on: Bool) {
        if let port = lock.withLock({ self.port }) { CGEvent.tapEnable(tap: port, enable: on) }
    }

    /// Off, unless a key or modifier whose press it took is still held: then off once its release is taken. The
    /// check and the mark are one step under the lock, so a release on the tap's thread cannot fall between them.
    func offUnlessHeld() {
        let held: Bool = lock.withLock {
            let h = !takenKeys.isEmpty || !takenMods.isEmpty
            offWhenReleased = h
            return h
        }
        enable(held)
    }

    func stop() {
        let (port, loop) = lock.withLock { (self.port, self.loop) }
        if let port {
            CGEvent.tapEnable(tap: port, enable: false)
            CFMachPortInvalidate(port)
        }
        if let loop { CFRunLoopStop(loop) }
    }

    /// The system turned the tap off (a slow callback, or secure input): on again only while it is wanted.
    fileprivate func reenable() {
        if current.aiming || wanted || lock.withLock({ !takenKeys.isEmpty || !takenMods.isEmpty }) { enable(true) }
    }

    /// S0's trigger wants the tap on outside an aim.
    var wanted: Bool {
        get { lock.withLock { triggerOn } }
        set { lock.withLock { triggerOn = newValue } }
    }

    private var triggerOn = false
    /// keys whose down the tap took: their up is taken too
    private var takenKeys: Set<Int64> = []
    /// Shift and ⌘ whose press the tap took
    private var takenMods: CGEventFlags = []
    private var offWhenReleased = false

    /// The tap's own decision and hand-off; runs on the tap thread, so it does nothing slow.
    fileprivate func handle(_ type: CGEventType, _ event: CGEvent) -> Bool {
        let loc = event.location
        let p = AimPoint(x: loc.x, y: loc.y)
        let marked = event.getIntegerValueField(.eventSourceUserData) == Self.mark
        let time = EventClock.seconds(event.timestamp)
        var s = current
        // a program's event: taken while aiming and heard by no one (§32.4); S0's marked trigger is the harness's own
        let posted = !marked
            && !Posted.heard(sourcePid: event.getIntegerValueField(.eventSourceUnixProcessID), userData: event.getIntegerValueField(.eventSourceUserData), acceptPosted: s.acceptPosted)
        if s.aiming, !TapGuard.live(aiming: true, beat: s.beat, started: s.started, now: EventClock.now) {
            // the fail-safe: pass this and everything after, turn off, and tell the main actor once
            lock.withLock {
                state.aiming = false
                takenKeys = []
                takenMods = []
            }
            if let port = lock.withLock({ self.port }) { CGEvent.tapEnable(tap: port, enable: false) }
            deliver(TapEvent(kind: .tripped, point: p, time: time))
            return false
        }
        let ruleEvent: TapRule.Event
        let kind: TapEvent.Kind
        switch type {
        case .mouseMoved:
            ruleEvent = .moved
            kind = .moved
        case .leftMouseDown:
            ruleEvent = .mouse
            kind = .down
        case .leftMouseDragged:
            ruleEvent = .mouse
            kind = .dragged
        case .leftMouseUp:
            ruleEvent = .mouse
            kind = .up
        case .keyDown, .keyUp:
            let code = event.getIntegerValueField(.keyboardEventKeycode)
            ruleEvent = type == .keyDown ? .key(code: code) : .keyUp(code: code, downTaken: lock.withLock { takenKeys.contains(code) })
            // the main actor hears which key only for the keys it acts on: any other is "a key", no code
            let acted = [TapRule.escape, TapRule.returnKey, TapRule.enter].contains(code)
            kind = marked && code == TapRule.f19 ? .trigger : .key(code: acted ? code : -1, down: type == .keyDown)
        case .flagsChanged:
            let now = event.flags.intersection(Self.watched)
            let (added, removed, taken): (CGEventFlags, CGEventFlags, CGEventFlags) = lock.withLock {
                defer { state.mods = now }
                return (now.subtracting(state.mods), state.mods.subtracting(now), takenMods)
            }
            if !added.isEmpty {
                ruleEvent = .flagsPress
            } else if !removed.isEmpty {
                ruleEvent = .flagsRelease(pressTaken: taken.isSuperset(of: removed))
            } else {
                // Control, Option, Caps Lock and the rest are not the aim's: they reach the app
                ruleEvent = .moved
            }
            s.mods = now
            kind = .flags(Self.flags(event.flags), shift: event.flags.contains(.maskShift))
            let decision = TapRule.decide(ruleEvent, at: p, aiming: s.aiming, sheet: s.sheet, marked: marked, posted: posted)
            let off: Bool = lock.withLock {
                if decision == .take { takenMods.formUnion(added) }
                takenMods.subtract(removed)
                let done = offWhenReleased && takenKeys.isEmpty && takenMods.isEmpty && !state.aiming && !triggerOn
                if done { offWhenReleased = false }
                return done
            }
            if off { DispatchQueue.main.async { self.enable(false) } }
            if s.aiming, !posted { deliver(TapEvent(kind: kind, point: p, time: time)) }
            return decision == .take
        default:
            ruleEvent = .mouse
            kind = .otherMouse
        }
        let decision = TapRule.decide(ruleEvent, at: p, aiming: s.aiming, sheet: s.sheet, marked: marked, posted: posted)
        if type == .keyDown || type == .keyUp {
            let code = event.getIntegerValueField(.keyboardEventKeycode)
            let off: Bool = lock.withLock {
                if type == .keyDown, decision == .take { takenKeys.insert(code) } else if type == .keyUp { takenKeys.remove(code) }
                let done = offWhenReleased && takenKeys.isEmpty && takenMods.isEmpty && !state.aiming && !triggerOn
                if done { offWhenReleased = false }
                return done
            }
            if off { DispatchQueue.main.async { self.enable(false) } }
        }
        if case .trigger = kind {
            if type == .keyDown { deliver(TapEvent(kind: kind, point: p, time: time)) }
        } else if s.aiming, !posted {
            deliver(TapEvent(kind: kind, point: p, time: time))
        }
        return decision == .take
    }

    /// The helper's rule: ⌘ alone, nothing, or another mix, over the device-independent flags.
    static func flags(_ f: CGEventFlags) -> DoubleCommand.Flags {
        let independent = f.intersection([.maskAlphaShift, .maskShift, .maskControl, .maskAlternate, .maskCommand, .maskHelp, .maskSecondaryFn, .maskNumericPad])
        if independent == .maskCommand { return .command }
        return independent.isEmpty ? .released : .other
    }
}

/// An event's time stamp as seconds since boot, the clock `ProcessInfo.systemUptime` reads. The stamp is in the
/// host's absolute time units, which are nanoseconds on Intel and 1/24 µs ticks on Apple silicon.
public enum EventClock {
    static let factor: Double = {
        var info = mach_timebase_info_data_t()
        mach_timebase_info(&info)
        return Double(info.numer) / Double(info.denom)
    }()

    public static func seconds(_ stamp: CGEventTimestamp) -> Double {
        let asTicks = Double(stamp) * factor / 1e9
        let asNanos = Double(stamp) / 1e9
        let now = ProcessInfo.processInfo.systemUptime
        return abs(asTicks - now) < abs(asNanos - now) ? asTicks : asNanos
    }

    public static var now: Double { ProcessInfo.processInfo.systemUptime }
}

private final class LoopBox: @unchecked Sendable {
    var loop: CFRunLoop?
}

private func aimTapCallback(proxy: CGEventTapProxy, type: CGEventType, event: CGEvent, userInfo: UnsafeMutableRawPointer?) -> Unmanaged<CGEvent>? {
    guard let userInfo else { return Unmanaged.passUnretained(event) }
    let tap = Unmanaged<AimTap>.fromOpaque(userInfo).takeUnretainedValue()
    switch type {
    case .tapDisabledByTimeout, .tapDisabledByUserInput:
        tap.reenable()
        return Unmanaged.passUnretained(event)
    default:
        return tap.handle(type, event) ? nil : Unmanaged.passUnretained(event)
    }
}
#endif
