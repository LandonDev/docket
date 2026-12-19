#if canImport(AppKit)
import AimKit
import AppKit
import ComputerProtocol
import CoreGraphics

/// The window list, front to back, as `AimWindow`s (§32.3): on screen, desktop left out.
@MainActor
enum LiveWindows {
    private static var bundles: [pid_t: String] = [:]

    static func read() -> [AimWindow] {
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return [] }
        return list.compactMap { w in
            guard let id = w[kCGWindowNumber as String] as? Int, let pid = w[kCGWindowOwnerPID as String] as? Int32,
                  let b = w[kCGWindowBounds as String] as? [String: Any], let r = CGRect(dictionaryRepresentation: b as CFDictionary) else { return nil }
            return AimWindow(id: id, pid: pid, layer: w[kCGWindowLayer as String] as? Int ?? 0, alpha: w[kCGWindowAlpha as String] as? Double ?? 1,
                             frame: Rect(x: r.minX, y: r.minY, w: r.width, h: r.height), app: w[kCGWindowOwnerName as String] as? String ?? "",
                             title: w[kCGWindowName as String] as? String, bundle: bundle(pid))
        }
    }

    /// One window's frame now, for the drift check.
    static func frame(of id: Int) -> Rect? {
        guard let list = CGWindowListCopyWindowInfo([.optionIncludingWindow], CGWindowID(id)) as? [[String: Any]], let w = list.first,
              let b = w[kCGWindowBounds as String] as? [String: Any], let r = CGRect(dictionaryRepresentation: b as CFDictionary) else { return nil }
        return Rect(x: r.minX, y: r.minY, w: r.width, h: r.height)
    }

    static func bundle(_ pid: pid_t) -> String? {
        if let known = bundles[pid] { return known }
        let id = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier
        if let id { bundles[pid] = id }
        return id
    }

    /// The displays in global points, top-left origin, as CG gives them.
    static func displays() -> [AimDisplay] {
        NSScreen.screens.compactMap { s in
            guard let n = s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { return nil }
            let id = CGDirectDisplayID(n.uint32Value)
            let b = CGDisplayBounds(id)
            return AimDisplay(id: id, frame: Rect(x: b.minX, y: b.minY, w: b.width, h: b.height), scale: Double(s.backingScaleFactor))
        }
    }
}
#endif
