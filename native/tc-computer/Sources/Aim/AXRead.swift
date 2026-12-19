#if canImport(AppKit)
import AimKit
import ApplicationServices
import AXReader
import AXText
import ComputerProtocol
import Foundation

/// An AX element that crosses from the hit queue to the main actor; AX elements are safe to use from any thread.
struct AXRef: @unchecked Sendable {
    let element: AXUIElement
}

/// The few AX reads capture makes (§32.3). Never AXValue: a typed value is never read.
enum AXRead {
    static func string(_ e: AXUIElement, _ attr: String) -> String? {
        var v: CFTypeRef?
        guard AXUIElementCopyAttributeValue(e, attr as CFString, &v) == .success else { return nil }
        if let s = v as? String { return s }
        if let u = v as? URL { return u.absoluteString }
        return nil
    }

    static func element(_ e: AXUIElement, _ attr: String) -> AXUIElement? {
        var v: CFTypeRef?
        guard AXUIElementCopyAttributeValue(e, attr as CFString, &v) == .success, let v, CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
        return (v as! AXUIElement)
    }

    static func elements(_ e: AXUIElement, _ attr: String) -> [AXUIElement] {
        var v: CFTypeRef?
        guard AXUIElementCopyAttributeValue(e, attr as CFString, &v) == .success, let list = v as? [AXUIElement] else { return [] }
        return list
    }

    static func strings(_ e: AXUIElement, _ attr: String) -> [String] {
        var v: CFTypeRef?
        guard AXUIElementCopyAttributeValue(e, attr as CFString, &v) == .success, let list = v as? [String] else { return [] }
        return list
    }

    static func frame(_ e: AXUIElement) -> Rect? {
        var p: CFTypeRef?, s: CFTypeRef?
        guard AXUIElementCopyAttributeValue(e, "AXPosition" as CFString, &p) == .success,
              AXUIElementCopyAttributeValue(e, "AXSize" as CFString, &s) == .success, let p, let s,
              CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
        var point = CGPoint.zero, size = CGSize.zero
        guard AXValueGetValue(p as! AXValue, .cgPoint, &point), AXValueGetValue(s as! AXValue, .cgSize, &size) else { return nil }
        return Rect(x: point.x, y: point.y, w: size.width, h: size.height)
    }

    /// The first non-empty of title, description, placeholder: the names a person reads, never a value.
    static func name(_ e: AXUIElement) -> String? {
        for attr in ["AXTitle", "AXDescription", "AXPlaceholderValue"] {
            if let s = string(e, attr)?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty { return s }
        }
        return nil
    }

    /// What capture knows of an element: role, name, the names of up to three things it sits in, and in a web
    /// page the page's URL and the element's DOM id and classes. A secure field gives its role and nothing else.
    static func facts(_ e: AXUIElement) -> ThingFacts {
        let role = string(e, "AXRole"), subrole = string(e, "AXSubrole")
        guard mayName(role: role, subrole: subrole) else { return ThingFacts(role: role, subrole: subrole) }
        var path: [String] = []
        var url: String?
        var cur = element(e, "AXParent")
        var depth = 0
        while let c = cur, depth < 40 {
            depth += 1
            let r = string(c, "AXRole")
            if r == "AXWebArea", url == nil { url = string(c, "AXURL") }
            if r == "AXWindow" || r == "AXApplication" { break }
            if path.count < 3, let n = name(c), r != "AXWebArea" { path.append(n) }
            cur = element(c, "AXParent")
        }
        let domId = string(e, "AXDOMIdentifier").flatMap { $0.isEmpty ? nil : $0 }
        return ThingFacts(role: role, subrole: subrole, name: name(e), path: path, url: url, domId: domId, classes: strings(e, "AXDOMClassList"))
    }

    /// The app's AX window for a window-list id: the private number, else the one window whose frame matches.
    static func window(pid: pid_t, id: Int, frame: Rect, cap: Double) -> AXUIElement? {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, Float(cap))
        let windows = elements(app, "AXWindows")
        if let byId = windows.first(where: { AXWindowNumber.of($0) == id }) { return byId }
        let byFrame = windows.filter { w in
            guard let f = Self.frame(w) else { return false }
            return abs(f.x - frame.x) < 1 && abs(f.y - frame.y) < 1 && abs(f.w - frame.w) < 1 && abs(f.h - frame.h) < 1
        }
        return byFrame.count == 1 ? byFrame[0] : nil
    }

    /// A Chromium or Electron app builds its tree only when asked; native apps refuse the set. True when it took.
    @discardableResult
    static func askForTree(pid: pid_t) -> Bool {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 0.15)
        return AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success
    }
}
#endif
