import Foundation

/// The keys a phone's own keyboard lacks, as the bytes a shell expects.
public enum TerminalKey: String, CaseIterable, Hashable, Sendable {
    case escape, tab, left, down, up, right

    /// `application`: a full-screen program asked for its own arrow keys. `control`: Ctrl is held for this key.
    public func bytes(application: Bool, control: Bool = false) -> Data {
        let arrow: String
        switch self {
        case .escape: return Data([0x1b])
        case .tab: return Data([0x09])
        case .left: arrow = "D"
        case .down: arrow = "B"
        case .up: arrow = "A"
        case .right: arrow = "C"
        }
        return Data((control ? "\u{1b}[1;5\(arrow)" : application ? "\u{1b}O\(arrow)" : "\u{1b}[\(arrow)").utf8)
    }
}

/// What he pastes, as the desktop's terminal sends it: no control character in it, since one could end the paste early
/// and run the rest, and each line's end the Return a shell reads.
public enum TerminalPaste {
    public static func bytes(_ text: String, bracketed: Bool) -> Data {
        let kept = text.unicodeScalars.filter { scalar in
            switch scalar.value {
            case 0x09, 0x0a, 0x0d: true
            case 0..<0x20, 0x7f...0x9f: false
            default: true
            }
        }
        let clean = String(String.UnicodeScalarView(kept)).replacing(/\r\n|\n/, with: "\r")
        return Data((bracketed ? "\u{1b}[200~\(clean)\u{1b}[201~" : clean).utf8)
    }
}

/// How a terminal stands in the room a phone gives it.
public enum TerminalRoom {
    public static let smallest: Double = 8
    public static let largest: Double = 22
    public static let usual: Double = 12
    /// The least a watched terminal is drawn, for one much wider than the phone; past it he pans.
    public static let watchedLeast: Double = 5

    /// The columns and rows a room holds, for the phone that drives.
    public static func size(width: Double, height: Double, cellWidth: Double, cellHeight: Double) -> TerminalStream.Size? {
        guard cellWidth > 0, cellHeight > 0, width >= cellWidth * 2, height >= cellHeight else { return nil }
        return .init(cols: Int(width / cellWidth), rows: Int(height / cellHeight))
    }

    /// The type size at which another's terminal fits this width, never larger than his own: half points, so it is drawn sharp.
    public static func watched(cols: Int, width: Double, cellWidth: Double, at font: Double) -> Double {
        guard cols > 0, cellWidth > 0, font > 0 else { return font }
        let fits = width / (Double(cols) * cellWidth / font)
        return max(watchedLeast, min(font, (fits * 2).rounded(.down) / 2))
    }
}

/// The sixteen colours of a terminal, the desktop's own (src/renderer/src/lib/terminalPalette.ts, held equal by
/// scripts/ios-terminal-palette.test.ts): black, red, green, yellow, blue, magenta, cyan, white, then each bright.
public enum TerminalPalette {
    public static let dark: [UInt32] = [
        0x1d2428, 0xf87171, 0x4ade80, 0xfbbf24, 0x60a5fa, 0xc084fc, 0x22d3ee, 0xe8eef2,
        0x64748b, 0xfca5a5, 0x86efac, 0xfde68a, 0x93c5fd, 0xd8b4fe, 0x67e8f9, 0xf8fafc,
    ]
    public static let light: [UInt32] = [
        0x383a42, 0xc3362d, 0x257927, 0x975d00, 0x2d62da, 0xa626a4, 0x0070a7, 0x666a74,
        0x6d7682, 0xc25148, 0x378438, 0x9f6a00, 0x456fd9, 0xb44ab2, 0x007eaa, 0x70757e,
    ]
}

/// A web address as it really reads, or nil: what is shown and opened is the same, spelled out.
public enum WebAddress {
    public static func read(_ text: String) -> URL? {
        guard let url = URL(string: text), let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https", url.host()?.isEmpty == false else { return nil }
        return url
    }
}
