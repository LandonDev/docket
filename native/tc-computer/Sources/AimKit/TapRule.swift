import ComputerProtocol
import Foundation

/// What the aim's event tap does with each event (§32.4). Decided on the tap's own thread from a snapshot of the
/// engine's state, so it is pure and quick: nothing he clicks while aiming reaches the app below.
public enum TapRule {
    public enum Event: Equatable, Sendable {
        case moved
        /// any button's down, up or drag, or a scroll
        case mouse
        case key(code: Int64)
        /// a key's up; `downTaken` when the tap took its down
        case keyUp(code: Int64, downTaken: Bool)
        /// Shift or ⌘ goes down
        case flagsPress
        /// Shift or ⌘ comes up; `pressTaken` when the tap took its press
        case flagsRelease(pressTaken: Bool)
    }

    public enum Decision: Equatable, Sendable { case pass, take }

    public static let escape: Int64 = 53
    public static let returnKey: Int64 = 36
    public static let enter: Int64 = 76
    /// S0's trigger: a marked F19 the harness posts, taken so no app sees it
    public static let f19: Int64 = 80

    /// `sheet`: the note sheet's frame while it is open; its clicks and every key reach it. `posted`: a program posted
    /// the event (`Posted`): while aiming it is taken and heard by no one, neither the app below nor the sheet.
    public static func decide(_ event: Event, at p: AimPoint, aiming: Bool, sheet: Rect?, marked: Bool, posted: Bool = false) -> Decision {
        if marked, case .key(TapRule.f19) = event { return .take }
        if marked, case .keyUp(TapRule.f19, _) = event { return .take }
        // the up of a key or modifier whose press was taken goes too, even once the aim it ended is over; the up of
        // one whose press reached the app reaches it too, so no app is left thinking a key is held
        switch event {
        case .keyUp(_, let taken): return taken ? .take : .pass
        case .flagsRelease(let taken): return taken ? .take : .pass
        default: break
        }
        guard aiming else { return .pass }
        if posted { return .take }
        switch event {
        case .moved:
            return .pass
        case .mouse:
            if let sheet, WindowPick.contains(sheet, p) { return .pass }
            return .take
        case .key(let code):
            guard sheet == nil else { return .pass }
            return [escape, returnKey, enter].contains(code) ? .take : .pass
        case .flagsPress:
            return sheet == nil ? .take : .pass
        case .keyUp, .flagsRelease:
            return .pass
        }
    }
}

/// The tap's fail-safe (§32.4): an aim counts on the tap's thread only while the main actor has beaten lately and
/// the aim is young. Past either, the tap passes everything and turns itself off, so a hung engine never holds the
/// mouse or the keys.
public enum TapGuard {
    /// the main actor beats every half second while aiming
    public static let beatLimit = 2.0
    public static let aimLimit = 600.0

    public static func live(aiming: Bool, beat: Double, started: Double, now: Double) -> Bool {
        aiming && now - beat < beatLimit && now - started < aimLimit
    }
}

/// What ends an aim at once (§32.4): the Mac going to sleep, its screens sleeping, the session handed to another
/// user, the screen locked, the displays changed.
public enum AimStop {
    public static let workspace: Set<String> = [
        "NSWorkspaceWillSleepNotification",
        "NSWorkspaceScreensDidSleepNotification",
        "NSWorkspaceSessionDidResignActiveNotification",
    ]
    public static let distributed: Set<String> = ["com.apple.screenIsLocked"]
    public static let application: Set<String> = ["NSApplicationDidChangeScreenParametersNotification"]

    /// The word `cancelled` carries for a stop.
    public static func why(_ name: String) -> String {
        switch name {
        case "NSWorkspaceWillSleepNotification", "NSWorkspaceScreensDidSleepNotification": "sleep"
        case "NSWorkspaceSessionDidResignActiveNotification": "session"
        case "com.apple.screenIsLocked": "lock"
        default: "displays"
        }
    }

    /// Whether a display-change notice changed anything: a display came or went, moved, resized or changed scale.
    /// A display waking from sleep sends the notice with nothing changed, and that ends no aim.
    public static func displaysChanged(before: [AimDisplay], after: [AimDisplay]) -> Bool {
        func key(_ d: AimDisplay) -> String { "\(d.id) \(d.frame.x) \(d.frame.y) \(d.frame.w) \(d.frame.h) \(d.scale)" }
        return Set(before.map(key)) != Set(after.map(key))
    }

    public static func cancels(_ name: String) -> Bool {
        workspace.contains(name) || distributed.contains(name) || application.contains(name)
    }
}
