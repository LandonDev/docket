import ApplicationServices
import ComputerCore
import ComputerProtocol
import CoreGraphics
import Foundation

/// The `process` tier's rules that read AX: keys go only to a window that is key in its app,
/// a named destination must take keyboard focus first, a minimized window takes no pointer.
enum ProcessTier {
    /// Keys, `hold_key`, typing and paste post only when the app's AXFocusedWindow is the
    /// target window; anything else, no answer included, is `key_window_unavailable`.
    static func requireKeyWindow(pid: pid_t, window: AXUIElement) throws {
        let app = AX.app(pid)
        let focused = AX.element(app, "AXFocusedWindow")
        if AX.same(focused, window) { return }
        var key: ComputerError.KeyWindow?
        if let focused, let id = windowNumber(of: focused, pid: pid) {
            key = ComputerError.KeyWindow(id: Int(id), title: AX.string(focused, "AXTitle") ?? "")
        }
        let other = key.map { " \"\($0.title)\" is." } ?? ""
        throw ComputerFailure(ComputerError(
            kind: .keyWindowUnavailable,
            message: "The window isn't key in its app;\(other) Use set_value, or the session tier.",
            keyWindow: key
        ))
    }

    /// The window number of an AX window, matched by its frame among the pid's on-screen
    /// windows (public API: CGWindowList); nil when none matches.
    static func windowNumber(of w: AXUIElement, pid: pid_t) -> UInt32? {
        guard let frame = AX.frame(w),
              let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
        for info in list where (info[kCGWindowOwnerPID as String] as? Int) == Int(pid) {
            guard let b = info[kCGWindowBounds as String] as? [String: Double] else { continue }
            if abs((b["X"] ?? .nan) - frame.x) < 1, abs((b["Y"] ?? .nan) - frame.y) < 1,
               abs((b["Width"] ?? .nan) - frame.w) < 1, abs((b["Height"] ?? .nan) - frame.h) < 1 {
                return (info[kCGWindowNumber as String] as? NSNumber)?.uint32Value
            }
        }
        return nil
    }

    /// `type` and `paste` naming an element: AXFocused on it, then up to 200 ms for the app's
    /// AXFocusedUIElement to hold it (`FocusMatch`: the element, one inside it, or for a page's field that says it is
    /// focused a twin, anything in its page, or no focused element at all); a field that did not take it is pressed once and given as long again (`FocusPress`); else
    /// nothing is posted.
    static func confirmFocus(_ e: ResolvedElement, pid: pid_t, clock: InputClock) throws {
        let app = AX.app(pid)
        let named = AXFocusNode(e.element)
        let holds = { FocusMatch.holds(named: named, focused: focusAnswer(app)) }
        if holds() { return }
        let took = {
            let deadline = clock.seconds() + Double(InputTiming.focusConfirmMs) / 1000
            repeat {
                if holds() { return true }
                clock.sleep(ms: 10)
            } while clock.seconds() < deadline
            return false
        }
        AX.set(e.element, "AXFocused", kCFBooleanTrue)
        if took() { return }
        if FocusPress.applies(role: e.role, actions: e.actions, secure: e.secure, inPage: AX.ancestor(e.element, role: "AXWebArea") != nil),
           AX.perform(e.element, "AXPress") == .success, took() { return }
        throw ComputerFailure(ComputerError(kind: .actionUnsupported, message: "[\(e.index)]\(RenameEditor.noFocus)", element: e.index))
    }

    /// The app's AXFocusedUIElement as the focus check reads it.
    static func focusAnswer(_ app: AXUIElement) -> FocusAnswer<AXFocusNode> {
        let (v, err) = AX.copy(app, "AXFocusedUIElement")
        if err == .noValue { return .none }
        guard err == .success, let v, CFGetTypeID(v) == AXUIElementGetTypeID() else { return .unknown }
        return .element(AXFocusNode(v as! AXUIElement))
    }

    /// Whether keyboard focus is still where the checks left it (the paste's second check): the named field still
    /// holds it, or with none named the app's focused element is the same field as at the check.
    static func focusStill(_ e: AXUIElement?, named: ResolvedElement?, pid: pid_t) -> Bool {
        let app = AX.app(pid)
        if let named { return FocusMatch.holds(named: AXFocusNode(named.element), focused: focusAnswer(app)) }
        guard let e else { return true }
        guard let now = AX.element(app, "AXFocusedUIElement") else { return false }
        return FocusMatch.sameField(AXFocusNode(now), AXFocusNode(e))
    }

    static func requireNotMinimized(_ window: AXUIElement) throws {
        if AX.bool(window, "AXMinimized") == true {
            throw ComputerFailure(.windowMinimized, "The window is minimized; the pointer can't reach it at this tier.")
        }
    }
}

/// An AX element as the focus check reads it.
struct AXFocusNode: FocusNode {
    let element: AXUIElement
    init(_ element: AXUIElement) { self.element = element }
    func isSame(_ other: AXFocusNode) -> Bool { AX.same(element, other.element) }
    var parent: AXFocusNode? { AX.element(element, "AXParent").map(AXFocusNode.init) }
    var role: String? { AX.string(element, "AXRole") }
    var frame: ComputerProtocol.Rect? { AX.frame(element) }
    var reportsFocused: Bool { AX.bool(element, "AXFocused") == true }
}
