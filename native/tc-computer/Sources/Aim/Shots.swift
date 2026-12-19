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

/// The display shots that hold the screen still, and a whole window's shot (§32.2, §32.5). The shareable-content
/// list costs tens of ms, so it is kept, refreshed in the background, and read again first when a refused app is
/// running that the kept list does not name: a refused app's windows are never in a picture.
final class Shots: @unchecked Sendable {
    private let cache = OSAllocatedUnfairLock<SCShareableContent?>(uncheckedState: nil)

    func refresh() async {
        if let fresh = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true) {
            cache.withLockUnchecked { $0 = fresh }
        }
    }

    /// The kept list when it names every refused app with a window on screen now, else a fresh one.
    func content(onScreen refused: Set<pid_t>) async -> SCShareableContent? {
        if let kept = cache.withLockUnchecked({ $0 }) {
            let known = Set(kept.applications.map(\.processID))
            if refused.isSubset(of: known) { return kept }
        }
        await refresh()
        return cache.withLockUnchecked { $0 }
    }

    /// Every display at its own pixel size, in parallel, with the excluded apps (ours and the refused) left out.
    /// `onScreen`: the refused apps the window list shows now, which the kept list must name.
    func displays(_ displays: [AimDisplay], excluding pids: Set<pid_t>, refused: Set<pid_t>, onScreen: Set<pid_t>) async -> [UInt32: ImageRef] {
        guard let content = await content(onScreen: onScreen) else { return [:] }
        let apps = Self.excluded(content, pids: pids, refused: refused)
        return await withTaskGroup(of: (UInt32, ImageRef?).self) { group in
            for d in displays {
                guard let scDisplay = content.displays.first(where: { $0.displayID == d.id }) else { continue }
                let filter = Unchecked(SCContentFilter(display: scDisplay, excludingApplications: apps, exceptingWindows: []))
                group.addTask {
                    let config = SCStreamConfiguration()
                    config.width = Int(d.frame.w * d.scale)
                    config.height = Int(d.frame.h * d.scale)
                    config.showsCursor = false
                    config.captureResolution = .best
                    let image = try? await SCScreenshotManager.captureImage(contentFilter: filter.value, configuration: config)
                    return (d.id, image.map(ImageRef.init))
                }
            }
            var out: [UInt32: ImageRef] = [:]
            for await (id, image) in group { if let image { out[id] = image } }
            return out
        }
    }

    /// The apps a display shot leaves out: ours and every refused one the list names.
    static func excluded(_ content: SCShareableContent, pids: Set<pid_t>, refused: Set<pid_t>) -> [SCRunningApplication] {
        content.applications.filter { pids.contains($0.processID) || refused.contains($0.processID) }
    }

    /// One window alone, as today's appshot shoots it: its long edge cut to 1600 px.
    func window(id: Int) async -> ImageRef? {
        guard let content = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true),
              let win = content.windows.first(where: { Int($0.windowID) == id }) else { return nil }
        let filter = SCContentFilter(desktopIndependentWindow: win)
        let scale = Double(filter.pointPixelScale)
        let size = PictureRule.size(points: Rect(x: 0, y: 0, w: filter.contentRect.width, h: filter.contentRect.height), scale: scale)
        let config = SCStreamConfiguration()
        config.width = size.width
        config.height = size.height
        config.showsCursor = false
        config.captureResolution = .best
        return (try? await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)).map(ImageRef.init)
    }
}

/// A ScreenCaptureKit object handed to a child task: built before, only read inside.
struct Unchecked<T>: @unchecked Sendable {
    let value: T
    init(_ value: T) { self.value = value }
}

/// The pids of refused apps running now (§32.6), by bundle id and by name.
@MainActor
func refusedPids() -> Set<pid_t> {
    Set(NSWorkspace.shared.runningApplications.filter { Refused.refuses(bundle: $0.bundleIdentifier, name: $0.localizedName) }.map(\.processIdentifier))
}
#endif
