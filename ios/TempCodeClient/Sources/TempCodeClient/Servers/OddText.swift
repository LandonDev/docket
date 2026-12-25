import Foundation

/// What an agent asks to run, cut so nothing in it can hide from him who reads it: the port of
/// src/shared/servers/oddText.ts, held to it by a test of the same samples. A control character, a mark that turns the
/// reading order, a space of no width or of an odd kind, and a letter of another alphabet inside a word of ours come
/// out as pieces of their own, drawn by name.
public enum OddText {
    public struct Piece: Hashable, Sendable {
        public let text: String
        /// The name it is drawn as; nil for words that show as they are.
        public let odd: String?

        public init(text: String, odd: String? = nil) {
            self.text = text
            self.odd = odd
        }
    }

    /// `typed`: keys for a terminal, where a Return is a press of Enter and stands for itself.
    public static func pieces(_ text: String, typed: Bool = false) -> [Piece] {
        let all = Array(text.unicodeScalars)
        let strangers = strangers(all)
        var out: [Piece] = []
        var run = String.UnicodeScalarView()
        func flush() {
            if !run.isEmpty { out.append(Piece(text: String(run))) }
            run = .init()
        }
        var at = 0
        while at < all.count {
            let scalar = all[at]
            if typed, scalar == "\r" || scalar == "\n" {
                flush()
                out.append(Piece(text: String(scalar), odd: "Enter"))
                if scalar == "\r", at + 1 < all.count, all[at + 1] == "\n" { at += 1 }
            } else if strangers.contains(at) {
                flush()
                out.append(Piece(text: String(scalar), odd: "\(scalar) \(code(scalar))"))
            } else if !plain(scalar, typed: typed), hidden(scalar) {
                flush()
                out.append(Piece(text: String(scalar), odd: name(scalar)))
            } else {
                run.append(scalar)
            }
            at += 1
        }
        flush()
        return out
    }

    /// Whether something in it would not be seen, Enter and a tab apart.
    public static func hides(_ pieces: [Piece]) -> Bool {
        pieces.contains { $0.odd != nil && $0.odd != "Enter" && $0.odd != "Tab" }
    }

    private static let named: [UInt32: String] = [
        0x07: "Bell", 0x08: "Backspace", 0x09: "Tab", 0x0d: "Return", 0x1b: "Escape", 0x7f: "Delete", 0xa0: "No-break space",
        0xad: "Soft hyphen", 0x200b: "Zero-width space", 0x200c: "Zero-width non-joiner", 0x200d: "Zero-width joiner",
        0x202e: "Right-to-left override", 0x2060: "Word joiner", 0xfeff: "Zero-width no-break space"
    ]

    private static func code(_ scalar: Unicode.Scalar) -> String {
        let hex = String(scalar.value, radix: 16, uppercase: true)
        return "U+" + String(repeating: "0", count: max(0, 4 - hex.count)) + hex
    }

    private static func name(_ scalar: Unicode.Scalar) -> String {
        if let known = named[scalar.value] { return known }
        guard scalar.value < 0x20, let letter = Unicode.Scalar(scalar.value + 64) else { return code(scalar) }
        return "Ctrl+\(letter)"
    }

    private static func plain(_ scalar: Unicode.Scalar, typed: Bool) -> Bool {
        scalar == "\n" || scalar == " " || (scalar == "\t" && !typed)
    }

    private static func hidden(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .control, .format, .privateUse, .surrogate, .unassigned, .spaceSeparator, .lineSeparator, .paragraphSeparator: true
        default:
            switch scalar.value {
            case 0x034f, 0x115f, 0x1160, 0x2800, 0x3164, 0xffa0, 0xfe00...0xfe0f, 0xe0100...0xe01ef: true
            default: false
            }
        }
    }

    /// The letters of a word that are not Latin, in a word that also has Latin ones: `sуstemctl` with a Cyrillic `у`.
    private static func strangers(_ all: [Unicode.Scalar]) -> Set<Int> {
        var out: Set<Int> = []
        var foreign: [Int] = []
        var latin = false
        func end() {
            if latin { out.formUnion(foreign) }
            foreign = []
            latin = false
        }
        for (at, scalar) in all.enumerated() {
            switch scalar.properties.generalCategory {
            case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter:
                if isLatin(scalar) { latin = true } else { foreign.append(at) }
            case .nonspacingMark, .spacingMark, .enclosingMark, .decimalNumber, .letterNumber, .otherNumber: break
            default: end()
            }
        }
        end()
        return out
    }

    private static func isLatin(_ scalar: Unicode.Scalar) -> Bool {
        scalar.isASCII || String(scalar).wholeMatch(of: /\p{Script=Latin}/) != nil
    }
}
