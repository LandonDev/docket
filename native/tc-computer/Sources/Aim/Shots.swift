#if canImport(AppKit)
import AimKit
import AppKit
import ComputerProtocol
import os
@preconcurrency import ScreenCaptureKit

/// A CGImage that crosses between tasks; CGImage is immutable.
struct ImageRef: @unchecked Sendable {
    let image: CGImage
}

/// A ScreenCaptureKit object handed between tasks: built before, only read after.
struct Unchecked<T>: @unchecked Sendable {
    let value: T
    init(_ value: T) { self.value = value }
}

/// The value of `operation`, or nil once `seconds` pass first. The operation keeps running; nobody waits on it.
func within<T: Sendable>(_ seconds: Double, _ operation: @escaping @Sendable () async -> T) async -> T? {
    await withCheckedContinuation { (c: CheckedContinuation<T?, Never>) in
        let once = OSAllocatedUnfairLock(initialState: false)
        let resume: @Sendable (T?) -> Void = { v in
            if once.withLock({ (done: inout Bool) -> Bool in defer { done = true }; return !done }) { c.resume(returning: v) }
        }
        Task { resume(await operation()) }
        Task {
            try? await Task.sleep(for: .milliseconds(Int(seconds * 1000)))
            resume(nil)
        }
    }
}

/// The display shots that hold the screen still, and a whole window's shot (§32.2, §32.5). The shareable-content
/// list costs tens of ms, so it is kept and refreshed in the background. Every call to ScreenCaptureKit has a time
/// limit, and a list that cannot be read afresh is never stood in for by the kept one when it is wanted fresh.
final class Shots: @unchecked Sendable {
    static let listLimit = 1.0
    static let shotLimit = 1.0

    private let cache = OSAllocatedUnfairLock<SCShareableContent?>(uncheckedState: nil)

    /// A fresh list into the cache; false when ScreenCaptureKit failed or did not answer in time.
    @discardableResult
    func refresh() async -> Bool {
        let fresh = await within(Self.listLimit) {
            Unchecked(try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true))
        }
        guard let list = fresh?.value else { return false }
        cache.withLockUnchecked { $0 = list }
        return true
    }

    /// The kept list when `fresh` is false and it names every refused pid on screen, else a fresh one; nil when no
    /// fresh one could be read (the caller refuses the freeze: it fails closed).
    func content(onScreen refused: Set<pid_t>, fresh: Bool) async -> Unchecked<SCShareableContent>? {
        if !fresh, let kept = cache.withLockUnchecked({ $0 }), refused.isSubset(of: Set(kept.applications.map(\.processID))) {
            return Unchecked(kept)
        }
        guard await refresh(), let list = cache.withLockUnchecked({ $0 }) else { return nil }
        return Unchecked(list)
    }

    /// The pids a display shot leaves out: ours and every refused one the list names.
    static func excludedPids(_ content: SCShareableContent, pids: Set<pid_t>, refused: Set<pid_t>) -> Set<pid_t> {
        Set(content.applications.filter { pids.contains($0.processID) || refused.contains($0.processID) || Refused.leftOut(bundle: $0.bundleIdentifier) }.map(\.processID))
    }

    /// Every display at its own pixel size, in parallel, with the apps of `excluding` left out; a display that did
    /// not answer in time is missing.
    func shoot(_ displays: [AimDisplay], content: Unchecked<SCShareableContent>, excluding pids: Set<pid_t>) async -> [UInt32: ImageRef] {
        let apps = content.value.applications.filter { pids.contains($0.processID) }
        return await withTaskGroup(of: (UInt32, ImageRef?).self) { group in
            for d in displays {
                guard let scDisplay = content.value.displays.first(where: { $0.displayID == d.id }) else { continue }
                let filter = Unchecked(SCContentFilter(display: scDisplay, excludingApplications: apps, exceptingWindows: []))
                group.addTask {
                    let image = await within(Self.shotLimit) { () -> ImageRef? in
                        let config = SCStreamConfiguration()
                        config.width = Int(d.frame.w * d.scale)
                        config.height = Int(d.frame.h * d.scale)
                        config.showsCursor = false
                        config.captureResolution = .best
                        return (try? await SCScreenshotManager.captureImage(contentFilter: filter.value, configuration: config)).map(ImageRef.init)
                    }
                    return (d.id, image ?? nil)
                }
            }
            var out: [UInt32: ImageRef] = [:]
            for await (id, image) in group { if let image { out[id] = image } }
            return out
        }
    }

    /// One window alone, as today's appshot shoots it: its long edge cut to 1600 px.
    func window(id: Int) async -> ImageRef? {
        let found = await within(Self.listLimit) { () -> Unchecked<SCWindow?> in
            let content = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            return Unchecked(content?.windows.first { Int($0.windowID) == id })
        }
        guard let win = found?.value else { return nil }
        let filter = Unchecked(SCContentFilter(desktopIndependentWindow: win))
        let image = await within(Self.shotLimit) { () -> ImageRef? in
            let scale = Double(filter.value.pointPixelScale)
            let size = PictureRule.size(points: Rect(x: 0, y: 0, w: filter.value.contentRect.width, h: filter.value.contentRect.height), scale: scale)
            let config = SCStreamConfiguration()
            config.width = size.width
            config.height = size.height
            config.showsCursor = false
            config.captureResolution = .best
            return (try? await SCScreenshotManager.captureImage(contentFilter: filter.value, configuration: config)).map(ImageRef.init)
        }
        return image ?? nil
    }
}

/// The pids of refused apps running now (§32.6), by bundle id and by name.
@MainActor
func refusedPids() -> Set<pid_t> {
    Set(NSWorkspace.shared.runningApplications.filter { Refused.refuses(bundle: $0.bundleIdentifier, name: $0.localizedName) }.map(\.processIdentifier))
}
#endif
