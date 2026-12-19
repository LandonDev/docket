import ComputerProtocol
import Foundation

/// The frozen shots fail closed on refused apps (§32.6). Before a shot every refused app with a window on screen
/// must be among the excluded; after it the window list is read again, and a refused window that appeared meanwhile
/// from a pid the shot did not exclude means a second shot, then its frame painted black.
public enum ShotGuard {
    /// The refused pids on screen the shot would not exclude: none, or the shot may not be taken.
    public static func missing(onScreen refused: Set<Int32>, excluded: Set<Int32>) -> Set<Int32> {
        refused.subtracting(excluded)
    }

    /// Refused windows in the list read after the shot whose pid the shot did not exclude.
    public static func late(_ windows: [AimWindow], excluded: Set<Int32>) -> [AimWindow] {
        windows.filter { Refused.refuses(bundle: $0.bundle, name: $0.app) && !excluded.contains($0.pid) }
    }

    /// What to paint black on each display's shot: each late window's frame in that display's own points.
    public static func blackout(_ late: [AimWindow], displays: [AimDisplay]) -> [UInt32: [Rect]] {
        var out: [UInt32: [Rect]] = [:]
        for d in displays {
            for w in late {
                guard let r = PictureRule.intersect(w.frame, d.frame) else { continue }
                out[d.id, default: []].append(Rect(x: r.x - d.frame.x, y: r.y - d.frame.y, w: r.w, h: r.h))
            }
        }
        return out
    }
}
