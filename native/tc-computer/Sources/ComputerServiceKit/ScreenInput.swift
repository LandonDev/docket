import ComputerProtocol
import Foundation

/// One input record the host writes on the bytes pipe under a screen stream's number (docs/computer-protocol.md
/// §30 "A whole screen"): NSL1 type 3, a 16-byte big-endian payload. `src/shared/video/nsl1.ts`
/// `encodeInputRecord` writes the same bytes, and this refuses what its `parseInput` refuses.
public struct ScreenInputRecord: Equatable, Sendable {
    public enum Kind: Equatable, Sendable {
        /// a key by its HID usage code
        case keyDown(Int)
        case keyUp(Int)
        case pointerMove
        case buttonDown(ScreenButton)
        case buttonUp(ScreenButton)
        /// a multiple of 120 a notch; positive turns the wheel away from the person (up, or left)
        case wheel(horizontal: Bool, delta: Int)
        case releaseAll
        case text(Unicode.Scalar)
    }

    public var kind: Kind
    /// across the picture, 0…65535
    public var x: UInt16
    public var y: UInt16
    /// bit 0 ControlLeft, 1 ShiftLeft, 2 AltLeft, 3 MetaLeft, 4 ControlRight, 5 ShiftRight, 6 AltRight, 7 MetaRight
    public var modifiers: UInt16

    public init(kind: Kind, x: UInt16 = 0, y: UInt16 = 0, modifiers: UInt16 = 0) {
        self.kind = kind
        self.x = x
        self.y = y
        self.modifiers = modifiers
    }

    public static let size = 16

    public static func decode(_ payload: Data) throws -> ScreenInputRecord {
        let bytes = [UInt8](payload)
        guard bytes.count == size else { throw VideoWireError("Invalid input message") }
        func u16(_ at: Int) -> UInt16 { UInt16(bytes[at]) << 8 | UInt16(bytes[at + 1]) }
        let value = Int(Int32(bitPattern: UInt32(bytes[4]) << 24 | UInt32(bytes[5]) << 16 | UInt32(bytes[6]) << 8 | UInt32(bytes[7])))
        let code = Int(u16(2)), buttons = u16(12), modifiers = u16(14)
        guard bytes[1] == 0, (1...8).contains(bytes[0]) else { throw VideoWireError("Unknown input type") }
        guard buttons <= 31, modifiers <= 255 else { throw VideoWireError("Invalid input masks") }
        let type = bytes[0]
        guard type == 6 || type == 8 || value == 0 else { throw VideoWireError("Invalid input value") }
        let kind: Kind
        switch type {
        case 1, 2:
            guard code <= 231 else { throw VideoWireError("Invalid key") }
            kind = type == 1 ? .keyDown(code) : .keyUp(code)
        case 3:
            guard code == 0 else { throw VideoWireError("Invalid pointer move") }
            kind = .pointerMove
        case 4, 5:
            guard let button = ScreenButton(rawValue: code) else { throw VideoWireError("Invalid button") }
            kind = type == 4 ? .buttonDown(button) : .buttonUp(button)
        case 6:
            guard code <= 1, value % 120 == 0, (-1_200...1_200).contains(value) else { throw VideoWireError("Invalid wheel") }
            kind = .wheel(horizontal: code == 1, delta: value)
        case 7:
            guard code == 0, buttons == 0, modifiers == 0 else { throw VideoWireError("Invalid release") }
            kind = .releaseAll
        default:
            guard code == 0, buttons == 0, modifiers == 0, let scalar = Unicode.Scalar(UInt32(clamping: max(value, 0))), value > 0 else {
                throw VideoWireError("Invalid Unicode scalar")
            }
            kind = .text(scalar)
        }
        return ScreenInputRecord(kind: kind, x: u16(8), y: u16(10), modifiers: modifiers)
    }

    /// The payload, as the host writes it (the tests and fakes).
    public func encoded(buttons: UInt16 = 0) -> Data {
        var code = 0, value = 0
        let type: UInt8
        switch kind {
        case .keyDown(let key): (type, code) = (1, key)
        case .keyUp(let key): (type, code) = (2, key)
        case .pointerMove: type = 3
        case .buttonDown(let button): (type, code) = (4, button.rawValue)
        case .buttonUp(let button): (type, code) = (5, button.rawValue)
        case .wheel(let horizontal, let delta): (type, code, value) = (6, horizontal ? 1 : 0, delta)
        case .releaseAll: type = 7
        case .text(let scalar): (type, value) = (8, Int(scalar.value))
        }
        var out = Data([type, 0])
        out.append(be: UInt16(code))
        out.append(be: Int32(value))
        out.append(be: x)
        out.append(be: y)
        out.append(be: buttons)
        out.append(be: modifiers)
        return out
    }
}

extension VideoRecord {
    /// The record for one input message on `stream`: what the host writes (the tests and fakes).
    public static func input(stream: UInt32, _ record: ScreenInputRecord, generation: UInt32 = 1) -> Data {
        var out = Data()
        out.append(be: stream)
        out.appendHeader(type: NSL1.inputType, flags: 0, generation: generation, sequence: 0, length: ScreenInputRecord.size)
        out.append(record.encoded())
        return out
    }
}

/// A pointer button as the record names it: CGMouseButton's number is one less.
public enum ScreenButton: Int, Sendable, Hashable, Comparable {
    case left = 1, middle = 2, right = 3

    public static func < (a: ScreenButton, b: ScreenButton) -> Bool { a.rawValue < b.rawValue }
}

/// The main display's frame in global points, top-left origin (CGDisplayBounds).
public struct ScreenBounds: Equatable, Sendable {
    public var x: Double
    public var y: Double
    public var width: Double
    public var height: Double

    public init(x: Double, y: Double, width: Double, height: Double) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }

    /// A share of the picture (0…65535 a side) as a point on the display, kept on it.
    public func point(x: UInt16, y: UInt16) -> ScreenPoint {
        let px = self.x + Double(x) / 65_535 * width, py = self.y + Double(y) / 65_535 * height
        return ScreenPoint(x: min(max(px, self.x), self.x + max(width - 1, 0)), y: min(max(py, self.y), self.y + max(height - 1, 0)))
    }
}

public struct ScreenPoint: Equatable, Sendable {
    public var x: Double
    public var y: Double

    public init(x: Double, y: Double) {
        self.x = x
        self.y = y
    }
}

/// The HID usage codes of `src/renderer/src/lib/video/videoInput.ts` `HID_KEYS` as macOS virtual key codes
/// (Carbon's kVK_*), and the modifier mask as CGEventFlags. Keys a Mac has no code for (PrintScreen, ScrollLock,
/// Pause, F21–F24) are not here and are dropped.
public enum ScreenKeys {
    public static let virtualKeys: [Int: UInt16] = [
        // A…Z
        4: 0x00, 5: 0x0B, 6: 0x08, 7: 0x02, 8: 0x0E, 9: 0x03, 10: 0x05, 11: 0x04, 12: 0x22, 13: 0x26, 14: 0x28, 15: 0x25, 16: 0x2E,
        17: 0x2D, 18: 0x1F, 19: 0x23, 20: 0x0C, 21: 0x0F, 22: 0x01, 23: 0x11, 24: 0x20, 25: 0x09, 26: 0x0D, 27: 0x07, 28: 0x10, 29: 0x06,
        // 1…9, 0
        30: 0x12, 31: 0x13, 32: 0x14, 33: 0x15, 34: 0x17, 35: 0x16, 36: 0x1A, 37: 0x1C, 38: 0x19, 39: 0x1D,
        // Enter Escape Backspace Tab Space - = [ ] \
        40: 0x24, 41: 0x35, 42: 0x33, 43: 0x30, 44: 0x31, 45: 0x1B, 46: 0x18, 47: 0x21, 48: 0x1E, 49: 0x2A,
        // ; ' ` , . / CapsLock
        51: 0x29, 52: 0x27, 53: 0x32, 54: 0x2B, 55: 0x2F, 56: 0x2C, 57: 0x39,
        // F1…F12
        58: 0x7A, 59: 0x78, 60: 0x63, 61: 0x76, 62: 0x60, 63: 0x61, 64: 0x62, 65: 0x64, 66: 0x65, 67: 0x6D, 68: 0x67, 69: 0x6F,
        // Insert (the Mac's Help) Home PageUp Delete End PageDown → ← ↓ ↑ NumLock (the keypad's Clear)
        73: 0x72, 74: 0x73, 75: 0x74, 76: 0x75, 77: 0x77, 78: 0x79, 79: 0x7C, 80: 0x7B, 81: 0x7D, 82: 0x7E, 83: 0x47,
        // the keypad: / * - + Enter 1…9 0 .
        84: 0x4B, 85: 0x43, 86: 0x4E, 87: 0x45, 88: 0x4C, 89: 0x53, 90: 0x54, 91: 0x55, 92: 0x56, 93: 0x57, 94: 0x58, 95: 0x59,
        96: 0x5B, 97: 0x5C, 98: 0x52, 99: 0x41,
        // IntlBackslash (ISO §) ContextMenu
        100: 0x0A, 101: 0x6E,
        // F13…F20
        104: 0x69, 105: 0x6B, 106: 0x71, 107: 0x6A, 108: 0x40, 109: 0x4F, 110: 0x50, 111: 0x5A,
        // ControlLeft ShiftLeft AltLeft MetaLeft ControlRight ShiftRight AltRight MetaRight
        224: 0x3B, 225: 0x38, 226: 0x3A, 227: 0x37, 228: 0x3E, 229: 0x3C, 230: 0x3D, 231: 0x36
    ]

    public static func virtualKey(hid: Int) -> UInt16? { virtualKeys[hid] }

    /// The modifier keys, HID 224…231, are bits 0…7 of the mask.
    public static func modifierBit(hid: Int) -> UInt16? { (224...231).contains(hid) ? UInt16(1) << UInt16(hid - 224) : nil }

    /// CGEventFlags for a modifier mask: each side's device bit and the side-blind mask (Meta is ⌘, Alt is ⌥).
    public static func flags(modifiers: UInt16) -> UInt64 {
        // (device bit, CGEventFlags mask) for bits 0…7: NX_DEVICE*KEYMASK and maskControl, maskShift, maskAlternate, maskCommand
        let bits: [(UInt64, UInt64)] = [
            (0x01, 0x40000), (0x02, 0x20000), (0x20, 0x80000), (0x08, 0x100000),
            (0x2000, 0x40000), (0x04, 0x20000), (0x40, 0x80000), (0x10, 0x100000)
        ]
        var flags: UInt64 = 0
        for (index, (device, mask)) in bits.enumerated() where modifiers & (1 << index) != 0 { flags |= device | mask }
        return flags
    }
}

/// One event to post, with no CGEvent in it: the live poster makes each and posts it at the HID tap.
public enum ScreenEvent: Equatable, Sendable {
    public enum Mouse: Equatable, Sendable { case moved, dragged, down, up }

    /// `modifier`: a modifier key, posted as flags changed; `autorepeat`: a key already down
    case key(code: UInt16, down: Bool, modifier: Bool, autorepeat: Bool, flags: UInt64)
    case mouse(Mouse, button: ScreenButton, at: ScreenPoint, clicks: Int, flags: UInt64)
    /// whole notches, positive up or left
    case scroll(vertical: Int, horizontal: Int, flags: UInt64)
    case text(Unicode.Scalar)
}

/// One screen stream's input with `input: true`: what is held, where the pointer is, the click count. Each record
/// becomes the events to post; `releaseAll` and the stream's end let go of all this stream holds. Pure.
public struct ScreenInputState: Sendable {
    /// a second press within this long and `clickSlop` points counts as a double click (NSEvent.doubleClickInterval)
    public let doubleClickSeconds: Double
    public static let clickSlop = 4.0

    public private(set) var keys: Set<Int> = []
    public private(set) var buttons: Set<ScreenButton> = []
    private var pointer: ScreenPoint?
    private var lastDown: (button: ScreenButton, at: ScreenPoint, micros: UInt64, clicks: Int)?
    private var clicks: [ScreenButton: Int] = [:]

    public init(doubleClickSeconds: Double) {
        self.doubleClickSeconds = doubleClickSeconds
    }

    /// The events for one record, on the display `bounds`, at `micros` on the monotonic clock.
    public mutating func apply(_ record: ScreenInputRecord, bounds: ScreenBounds, micros: UInt64) -> [ScreenEvent] {
        let flags = ScreenKeys.flags(modifiers: record.modifiers)
        let at = bounds.point(x: record.x, y: record.y)
        switch record.kind {
        case .keyDown(let hid), .keyUp(let hid):
            guard let code = ScreenKeys.virtualKey(hid: hid) else { return [] }
            let down: Bool
            if case .keyDown = record.kind { down = true } else { down = false }
            let autorepeat = down && keys.contains(hid)
            if down { keys.insert(hid) } else { keys.remove(hid) }
            var mask = record.modifiers
            // a modifier's own event carries its bit as it is after the change, whatever the mask said
            if let bit = ScreenKeys.modifierBit(hid: hid) { mask = down ? mask | bit : mask & ~bit }
            return [.key(code: code, down: down, modifier: ScreenKeys.modifierBit(hid: hid) != nil, autorepeat: autorepeat, flags: ScreenKeys.flags(modifiers: mask))]
        case .pointerMove:
            pointer = at
            // with a button held the move is a drag of the lowest one held
            guard let held = buttons.min() else { return [.mouse(.moved, button: .left, at: at, clicks: 0, flags: flags)] }
            return [.mouse(.dragged, button: held, at: at, clicks: 0, flags: flags)]
        case .buttonDown(let button):
            var count = 1
            if let last = lastDown, last.button == button, micros >= last.micros, Double(micros - last.micros) <= doubleClickSeconds * 1_000_000,
               abs(last.at.x - at.x) <= Self.clickSlop, abs(last.at.y - at.y) <= Self.clickSlop {
                count = last.clicks + 1
            }
            lastDown = (button, at, micros, count)
            clicks[button] = count
            buttons.insert(button)
            pointer = at
            return [.mouse(.down, button: button, at: at, clicks: count, flags: flags)]
        case .buttonUp(let button):
            buttons.remove(button)
            pointer = at
            return [.mouse(.up, button: button, at: at, clicks: clicks.removeValue(forKey: button) ?? 1, flags: flags)]
        case .wheel(let horizontal, let delta):
            // the wheel turns what is under the pointer: it goes there first
            var out: [ScreenEvent] = []
            if pointer != at {
                pointer = at
                out.append(buttons.min().map { .mouse(.dragged, button: $0, at: at, clicks: 0, flags: flags) } ?? .mouse(.moved, button: .left, at: at, clicks: 0, flags: flags))
            }
            let notches = delta / 120
            out.append(.scroll(vertical: horizontal ? 0 : notches, horizontal: horizontal ? notches : 0, flags: flags))
            return out
        case .releaseAll:
            return releaseAll()
        case .text(let scalar):
            return [.text(scalar)]
        }
    }

    /// Lets go of every button and key this stream holds: buttons, then keys, then the modifiers, the flags
    /// shrinking as each goes.
    public mutating func releaseAll() -> [ScreenEvent] {
        var out: [ScreenEvent] = []
        var mask = keys.reduce(UInt16(0)) { $0 | (ScreenKeys.modifierBit(hid: $1) ?? 0) }
        let at = pointer ?? ScreenPoint(x: 0, y: 0)
        for button in buttons.sorted() {
            out.append(.mouse(.up, button: button, at: at, clicks: clicks[button] ?? 1, flags: ScreenKeys.flags(modifiers: mask)))
        }
        let plain = keys.filter { ScreenKeys.modifierBit(hid: $0) == nil }.sorted()
        let modifiers = keys.filter { ScreenKeys.modifierBit(hid: $0) != nil }.sorted()
        for hid in plain + modifiers {
            guard let code = ScreenKeys.virtualKey(hid: hid) else { continue }
            let bit = ScreenKeys.modifierBit(hid: hid)
            if let bit { mask &= ~bit }
            out.append(.key(code: code, down: false, modifier: bit != nil, autorepeat: false, flags: ScreenKeys.flags(modifiers: mask)))
        }
        keys = []
        buttons = []
        clicks = [:]
        lastDown = nil
        return out
    }
}

/// Posts a screen stream's events as the person's own (`LiveScreenInput` in the binary); the tests record them.
public protocol ScreenEventPosting: Sendable {
    /// the main display's frame now; nil when there is none
    func displayBounds() -> ScreenBounds?
    var doubleClickSeconds: Double { get }
    /// In order, after every event posted before; returns at once.
    func post(_ events: [ScreenEvent])
}
