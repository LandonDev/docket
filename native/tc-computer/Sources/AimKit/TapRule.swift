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
        case flags
    }

    public enum Decision: Equatable, Sendable { case pass, take }

    public static let escape: Int64 = 53
    public static let returnKey: Int64 = 36
    public static let enter: Int64 = 76
    /// S0's trigger: a marked F19 the harness posts, taken so no app sees it
    public static let f19: Int64 = 80

    /// `sheet`: the note sheet's frame while it is open; its clicks and every key reach it.
    public static func decide(_ event: Event, at p: AimPoint, aiming: Bool, sheet: Rect?, marked: Bool) -> Decision {
        if marked, case .key(TapRule.f19) = event { return .take }
        if marked, case .keyUp(TapRule.f19, _) = event { return .take }
        // the up of a key whose down was taken goes too, even once the aim it ended is over
        if case .keyUp(_, true) = event { return .take }
        guard aiming else { return .pass }
        switch event {
        case .moved:
            return .pass
        case .mouse:
            if let sheet, WindowPick.contains(sheet, p) { return .pass }
            return .take
        case .key(let code), .keyUp(let code, _):
            guard sheet == nil else { return .pass }
            return [escape, returnKey, enter].contains(code) ? .take : .pass
        case .flags:
            return sheet == nil ? .take : .pass
        }
    }
}
