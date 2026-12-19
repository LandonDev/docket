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
    }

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

    /// Off, unless a key whose down it took is still held: then off once that key's up is taken.
    func enableWhileKeysHeld() {
        let held = lock.withLock { !takenKeys.isEmpty }
        enable(held)
        if held { offWhenReleased = true }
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
        if current.aiming || wanted || lock.withLock({ !takenKeys.isEmpty }) { enable(true) }
    }

    /// S0's trigger wants the tap on outside an aim.
    var wanted: Bool {
        get { lock.withLock { triggerOn } }
        set { lock.withLock { triggerOn = newValue } }
    }

    private var triggerOn = false
    /// keys whose down the tap took: their up is taken too
    private var takenKeys: Set<Int64> = []
    private var offWhenReleased = false

    /// The tap's own decision and hand-off; runs on the tap thread, so it does nothing slow.
    fileprivate func handle(_ type: CGEventType, _ event: CGEvent) -> Bool {
        let loc = event.location
        let p = AimPoint(x: loc.x, y: loc.y)
        let marked = event.getIntegerValueField(.eventSourceUserData) == Self.mark
        let time = EventClock.seconds(event.timestamp)
        let s = current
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
            ruleEvent = .flags
            kind = .flags(Self.flags(event.flags), shift: event.flags.contains(.maskShift))
        default:
            ruleEvent = .mouse
            kind = .otherMouse
        }
        let decision = TapRule.decide(ruleEvent, at: p, aiming: s.aiming, sheet: s.sheet, marked: marked)
        if type == .keyDown || type == .keyUp {
            let code = event.getIntegerValueField(.keyboardEventKeycode)
            let off: Bool = lock.withLock {
                if type == .keyDown, decision == .take { takenKeys.insert(code) } else if type == .keyUp { takenKeys.remove(code) }
                let done = offWhenReleased && takenKeys.isEmpty && !state.aiming && !triggerOn
                if done { offWhenReleased = false }
                return done
            }
            if off { DispatchQueue.main.async { self.enable(false) } }
        }
        if case .trigger = kind {
            if type == .keyDown { deliver(TapEvent(kind: kind, point: p, time: time)) }
        } else if s.aiming {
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
