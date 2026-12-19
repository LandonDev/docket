import Foundation

/// The bare double ⌘ (moved from resources/native/appshot-helper.swift, its rule unchanged): ⌘ down, up, down,
/// up, each edge within `window` seconds of the last, with no other modifier and no key between.
public struct DoubleCommand: Sendable {
    public static let window = 0.4

    /// What a modifier change leaves held.
    public enum Flags: Sendable {
        /// ⌘ alone
        case command
        /// nothing
        case released
        /// any other mix
        case other
    }

    /// 0 idle · 1 first ⌘ down · 2 first tap done · 3 second ⌘ down
    private var stage = 0
    private var last: Double = 0

    public init() {}

    /// A modifier change at `time` (seconds); true on the release that ends a double ⌘.
    public mutating func flags(_ flags: Flags, at time: Double) -> Bool {
        defer { last = time }
        switch flags {
        case .command:
            stage = (stage == 2 && time - last <= Self.window) ? 3 : 1
            return false
        case .released:
            switch stage {
            case 1 where time - last <= Self.window:
                stage = 2
                return false
            case 3 where time - last <= Self.window:
                stage = 0
                return true
            default:
                stage = 0
                return false
            }
        case .other:
            stage = 0
            return false
        }
    }

    /// Any real key: a chord such as ⌘C, never a trigger.
    public mutating func key() {
        stage = 0
    }
}
