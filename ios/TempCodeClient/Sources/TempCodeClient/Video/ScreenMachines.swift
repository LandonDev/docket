import Foundation
import TempCodeContract

/// A computer of his whose whole screen the phone may show (docs/agents/live-video.md "A whole screen", "The phone"):
/// one key a machine, `screen:<envId>` (src/shared/video/screen.ts), never a thread.
public struct ScreenMachine: Equatable, Sendable, Identifiable {
    public enum Platform: String, Sendable { case mac, pc }

    public let id: String
    public let name: String
    public let platform: Platform
    /// at its lock screen: one "Locked" plate, no stream asked and no Take over
    public let locked: Bool

    public init(id: String, name: String, platform: Platform, locked: Bool) {
        self.id = id
        self.name = name
        self.platform = platform
        self.locked = locked
    }

    public var key: String { ScreenMachines.key(id) }
}

/// Which computers show a whole screen on the phone, and the words their tiles say.
public enum ScreenMachines {
    static let prefix = "screen:"
    /// The longest edge a screen is asked at from the phone: the desktop's default, never Sharper's 2,560.
    public static let edge = 1_920
    public static let line = "Whole screen"
    public static let locked = "Locked"
    /// The ask before a whole screen plays on mobile data.
    public static let mobileDataTitle = "Watch on Mobile Data?"
    public static let mobileDataDetail = "A whole screen uses a lot of data."
    public static let mobileDataPress = "Watch"

    public static func key(_ envId: String) -> String { prefix + envId }

    /// The computer a screen key names, or nil for any other key.
    public static func envOf(_ key: String) -> String? {
        key.hasPrefix(prefix) && key.count > prefix.count ? String(key.dropFirst(prefix.count)) : nil
    }

    /// The edge to ask a screen's stream at: what the picture wants, up to `edge`.
    public static func edge(_ wanted: Int) -> Int { min(wanted, edge) }

    /// One host the phone has: its id and name, the box's presence of it (nil for a host the phone pairs with itself),
    /// and whether this phone's key may watch there (`video.open`).
    public struct Candidate: Sendable {
        public let id: String
        public let name: String
        public let presence: HostPresence?
        public let mayWatch: Bool

        public init(id: String, name: String, presence: HostPresence?, mayWatch: Bool) {
            self.id = id
            self.name = name
            self.presence = presence
            self.mayWatch = mayWatch
        }
    }

    /// A tile a machine, in the hosts' order: a Mac or a PC the box relays to this phone (the box asks it by the
    /// publish leg; a computer never shows its own screen), his own (never one the box's binding calls given or
    /// managed), in reach (not offline or asleep), for a key that may watch. The box has no desktop and the phone is
    /// no host, so neither has one.
    public static func of(_ hosts: [Candidate]) -> [ScreenMachine] {
        hosts.compactMap { host in
            guard host.mayWatch, let presence = host.presence else { return nil }
            let platform: ScreenMachine.Platform
            switch presence.platform {
            case "darwin": platform = .mac
            case "win32": platform = .pc
            default: return nil
            }
            if let kind = presence.kind, kind == .given || kind == .managed { return nil }
            switch RelayState(presence) {
            case .unreachable, .asleep: return nil
            default: break
            }
            return ScreenMachine(id: host.id, name: host.name, platform: platform, locked: presence.screen.rawValue == "locked")
        }
    }

    /// Why a screen shows no picture, when the computer said no: an old Docket there, else its switch keeps this
    /// phone out ("May be watched from my other computers", without the phone). nil for Screen Recording's own line.
    public static func refusedLine(_ reason: VideoOpenAnswer.Reason?, name: String) -> String? {
        switch reason?.rawValue {
        case "permission": nil
        case "unsupported": "\(name) can’t show its screen. Update Docket there."
        default: "\(name) doesn’t let \(ThisDevice.thisPhone) watch its screen."
        }
    }

    /// What the system's sheet says Face ID is for: "Take over MacBook Pro".
    public static func faceIDReason(_ machine: ScreenMachine) -> String { "Take over \(machine.name)" }
}

/// A chord he picks from the Keys menu while he drives a whole screen: the keys his phone's keyboard has no way to
/// press, by their HID usage, each held until the last goes down, then let go in turn (`PhoneDriving.chord`).
public struct KeyChord: Equatable, Sendable, Identifiable {
    public let id: String
    public let label: String
    public let keys: [UInt16]

    public init(_ id: String, _ label: String, _ keys: [UInt16]) {
        self.id = id
        self.label = label
        self.keys = keys
    }
}

public enum ScreenKeys {
    static let control: UInt16 = 224
    static let shift: UInt16 = 225
    static let alt: UInt16 = 226
    /// ⌘ on a Mac, the Windows key on a PC
    static let gui: UInt16 = 227

    /// A Mac's: ⌘ crosses as ⌘ on its screen (`drivenScreen` `mac`). ⌘V pastes the Mac's own clipboard.
    public static let mac: [KeyChord] = [
        KeyChord("cmd-space", "⌘ Space", [gui, 44]),
        KeyChord("cmd-tab", "⌘ Tab", [gui, 43]),
        KeyChord("mission-control", "Mission Control", [control, 82]),
        KeyChord("cmd-c", "⌘ C", [gui, 6]),
        KeyChord("cmd-v", "⌘ V", [gui, 25]),
        KeyChord("cmd-z", "⌘ Z", [gui, 29]),
        KeyChord("cmd-w", "⌘ W", [gui, 26]),
        KeyChord("cmd-q", "⌘ Q", [gui, 20]),
        KeyChord("escape", "Escape", [41]),
    ]

    /// A PC's. Ctrl+Alt+Del is the secure desktop's, which no posted key reaches, so it is not offered.
    public static let pc: [KeyChord] = [
        KeyChord("windows", "Windows Key", [gui]),
        KeyChord("alt-tab", "Alt+Tab", [alt, 43]),
        KeyChord("task-manager", "Ctrl+Shift+Esc", [control, shift, 41]),
        KeyChord("ctrl-c", "Ctrl+C", [control, 6]),
        KeyChord("ctrl-v", "Ctrl+V", [control, 25]),
        KeyChord("ctrl-z", "Ctrl+Z", [control, 29]),
        KeyChord("alt-f4", "Alt+F4", [alt, 61]),
        KeyChord("escape", "Escape", [41]),
    ]

    public static func of(_ platform: ScreenMachine.Platform) -> [KeyChord] { platform == .mac ? mac : pc }
}
