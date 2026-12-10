import AppKit
import ComputerServiceKit
import CoreGraphics
import Foundation

/// A screen stream's input posted as the person's own events (§30 "A whole screen"): a private event source,
/// the HID tap, one serial queue so they land in the order the host sent them. `ScreenInputState` decides
/// what to post; this only makes the CGEvents.
public final class LiveScreenInput: ScreenEventPosting, @unchecked Sendable {
    private let queue = DispatchQueue(label: "tc-computer.screen.input", qos: .userInteractive)
    private let source = CGEventSource(stateID: .privateState)

    public init() {}

    public func displayBounds() -> ScreenBounds? {
        let bounds = CGDisplayBounds(CGMainDisplayID())
        guard bounds.width > 0, bounds.height > 0 else { return nil }
        return ScreenBounds(x: bounds.minX, y: bounds.minY, width: bounds.width, height: bounds.height)
    }

    public var doubleClickSeconds: Double { NSEvent.doubleClickInterval }

    public func post(_ events: [ScreenEvent]) {
        guard !events.isEmpty else { return }
        queue.async { [self] in
            for event in events { for made in make(event) { made.post(tap: .cghidEventTap) } }
        }
    }

    private func make(_ event: ScreenEvent) -> [CGEvent] {
        switch event {
        case .key(let code, let down, let modifier, let autorepeat, let flags):
            guard let made = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down) else { return [] }
            if modifier { made.type = .flagsChanged }
            if autorepeat { made.setIntegerValueField(.keyboardEventAutorepeat, value: 1) }
            made.flags = CGEventFlags(rawValue: flags)
            return [made]
        case .mouse(let kind, let button, let at, let clicks, let flags):
            let point = CGPoint(x: at.x, y: at.y)
            guard let made = CGEvent(mouseEventSource: source, mouseType: Self.type(kind, button), mouseCursorPosition: point, mouseButton: CGMouseButton(rawValue: UInt32(button.rawValue - 1)) ?? .left) else { return [] }
            if kind == .down || kind == .up { made.setIntegerValueField(.mouseEventClickState, value: Int64(clicks)) }
            made.flags = CGEventFlags(rawValue: flags)
            return [made]
        case .scroll(let vertical, let horizontal, let flags):
            guard let made = CGEvent(scrollWheelEvent2Source: source, units: .line, wheelCount: 2, wheel1: Int32(vertical), wheel2: Int32(horizontal), wheel3: 0) else { return [] }
            made.flags = CGEventFlags(rawValue: flags)
            return [made]
        case .text(let scalar):
            // a key that types the scalar: the down and the up both carry it
            let units = Array(String(Character(scalar)).utf16)
            return [true, false].compactMap { down in
                let made = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)
                made?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
                return made
            }
        }
    }

    private static func type(_ kind: ScreenEvent.Mouse, _ button: ScreenButton) -> CGEventType {
        switch (kind, button) {
        case (.moved, _): .mouseMoved
        case (.dragged, .left): .leftMouseDragged
        case (.dragged, .right): .rightMouseDragged
        case (.dragged, .middle): .otherMouseDragged
        case (.down, .left): .leftMouseDown
        case (.down, .right): .rightMouseDown
        case (.down, .middle): .otherMouseDown
        case (.up, .left): .leftMouseUp
        case (.up, .right): .rightMouseUp
        case (.up, .middle): .otherMouseUp
        }
    }
}
