import ComputerServiceKit
import Foundation
import Testing

/// A screen stream's input records (§30 "A whole screen"): decoding, the key table, the point, the flags and what is held.
struct ScreenInputTests {
    private let bounds = ScreenBounds(x: -1_600, y: 0, width: 1_600, height: 1_000)

    /// A payload as `encodeInputRecord` writes it, field by field.
    private func payload(_ type: UInt8, _ code: UInt16 = 0, value: Int32 = 0, x: UInt16 = 0, y: UInt16 = 0, buttons: UInt16 = 0, modifiers: UInt16 = 0, second: UInt8 = 0) -> Data {
        var out = Data([type, second])
        for v in [code] { out.append(contentsOf: [UInt8(v >> 8), UInt8(v & 0xFF)]) }
        out.append(contentsOf: withUnsafeBytes(of: value.bigEndian) { Array($0) })
        for v in [x, y, buttons, modifiers] { out.append(contentsOf: [UInt8(v >> 8), UInt8(v & 0xFF)]) }
        return out
    }

    @Test func decodesEveryKindAsTheHostWritesIt() throws {
        #expect(try ScreenInputRecord.decode(payload(1, 4, modifiers: 0b10)) == ScreenInputRecord(kind: .keyDown(4), modifiers: 2))
        #expect(try ScreenInputRecord.decode(payload(2, 231)).kind == .keyUp(231))
        #expect(try ScreenInputRecord.decode(payload(3, x: 65_535, y: 32_768)) == ScreenInputRecord(kind: .pointerMove, x: 65_535, y: 32_768))
        #expect(try ScreenInputRecord.decode(payload(4, 3, x: 1, y: 2, buttons: 2)).kind == .buttonDown(.right))
        #expect(try ScreenInputRecord.decode(payload(5, 2)).kind == .buttonUp(.middle))
        #expect(try ScreenInputRecord.decode(payload(6, 0, value: -360)).kind == .wheel(horizontal: false, delta: -360))
        #expect(try ScreenInputRecord.decode(payload(6, 1, value: 1_200)).kind == .wheel(horizontal: true, delta: 1_200))
        #expect(try ScreenInputRecord.decode(payload(7)).kind == .releaseAll)
        #expect(try ScreenInputRecord.decode(payload(8, value: 0x1F600)).kind == .text("😀"))
        // the tests' own encoder writes the same bytes
        let move = ScreenInputRecord(kind: .wheel(horizontal: true, delta: -120), x: 9, y: 10, modifiers: 0x80)
        #expect(try ScreenInputRecord.decode(move.encoded()) == move)
        #expect(move.encoded(buttons: 1) == payload(6, 1, value: -120, x: 9, y: 10, buttons: 1, modifiers: 0x80))
    }

    @Test func refusesWhatTheHostsParserRefuses() {
        let bad: [Data] = [
            Data(count: 15), Data(count: 17), // the wrong size
            payload(0), payload(9), payload(1, 4, second: 1), // no such type, byte 1 set
            payload(1, 232), payload(4, 0), payload(5, 4), // a key past the table, buttons 0 and 4
            payload(3, 1), payload(1, 4, value: 1), // a field the type does not use
            payload(6, 2, value: 120), payload(6, 0, value: 100), payload(6, 0, value: 1_320), // the wheel's axis, notch, reach
            payload(7, buttons: 1), payload(7, modifiers: 1), // a release with masks
            payload(8, value: 0), payload(8, value: 0xD800), payload(8, value: 0x110000), payload(8, value: -1), payload(8, value: 65, modifiers: 1),
            payload(3, buttons: 32), payload(3, modifiers: 256)
        ]
        for record in bad { #expect(throws: (any Error).self) { try ScreenInputRecord.decode(record) } }
    }

    @Test func theKeyTableMapsToMacKeysOnceEach() {
        #expect(ScreenKeys.virtualKey(hid: 4) == 0x00) // A
        #expect(ScreenKeys.virtualKey(hid: 29) == 0x06) // Z
        #expect(ScreenKeys.virtualKey(hid: 39) == 0x1D) // 0
        #expect(ScreenKeys.virtualKey(hid: 40) == 0x24) // Return
        #expect(ScreenKeys.virtualKey(hid: 42) == 0x33) // Backspace is the Mac's Delete
        #expect(ScreenKeys.virtualKey(hid: 76) == 0x75) // Delete is forward delete
        #expect(ScreenKeys.virtualKey(hid: 58) == 0x7A && ScreenKeys.virtualKey(hid: 69) == 0x6F) // F1, F12
        #expect(ScreenKeys.virtualKey(hid: 82) == 0x7E) // ↑
        #expect(ScreenKeys.virtualKey(hid: 227) == 0x37 && ScreenKeys.virtualKey(hid: 231) == 0x36) // ⌘ left, right
        #expect(ScreenKeys.virtualKey(hid: 226) == 0x3A) // ⌥ left
        // no Mac key: dropped
        for hid in [0, 50, 70, 71, 72, 112, 115, 232] { #expect(ScreenKeys.virtualKey(hid: hid) == nil) }
        let codes = Array(ScreenKeys.virtualKeys.values)
        #expect(Set(codes).count == codes.count)
        #expect(ScreenKeys.virtualKeys.keys.allSatisfy { (4...231).contains($0) })
        // every letter, digit and modifier the host sends has a key
        for hid in Array(4...49) + Array(51...69) + Array(224...231) { #expect(ScreenKeys.virtualKey(hid: hid) != nil) }
    }

    @Test func aShareOfThePictureIsAPointOnTheDisplay() {
        #expect(bounds.point(x: 0, y: 0) == ScreenPoint(x: -1_600, y: 0))
        let middle = bounds.point(x: 32_768, y: 32_768)
        #expect(abs(middle.x - -800) < 0.1 && abs(middle.y - 500) < 0.1)
        // the far edge stays on the display, never on the next one over
        #expect(bounds.point(x: 65_535, y: 65_535) == ScreenPoint(x: -1, y: 999))
    }

    @Test func modifiersAreTheMacsFlags() {
        let shift: UInt64 = 0x20000, control: UInt64 = 0x40000, option: UInt64 = 0x80000, command: UInt64 = 0x100000
        #expect(ScreenKeys.flags(modifiers: 0) == 0)
        #expect(ScreenKeys.flags(modifiers: 1 << 0) == control | 0x01)
        #expect(ScreenKeys.flags(modifiers: 1 << 1) == shift | 0x02)
        #expect(ScreenKeys.flags(modifiers: 1 << 2) == option | 0x20)
        #expect(ScreenKeys.flags(modifiers: 1 << 3) == command | 0x08)
        #expect(ScreenKeys.flags(modifiers: 1 << 4) == control | 0x2000)
        #expect(ScreenKeys.flags(modifiers: 1 << 7) == command | 0x10)
        #expect(ScreenKeys.flags(modifiers: 0b1000_1000) == command | 0x08 | 0x10)
    }

    @Test func aModifiersOwnEventCarriesItsBitAfterTheChange() {
        var state = ScreenInputState(doubleClickSeconds: 0.5)
        let down = state.apply(ScreenInputRecord(kind: .keyDown(227)), bounds: bounds, micros: 0)
        #expect(down == [.key(code: 0x37, down: true, modifier: true, autorepeat: false, flags: ScreenKeys.flags(modifiers: 1 << 3))])
        let c = state.apply(ScreenInputRecord(kind: .keyDown(6), modifiers: 1 << 3), bounds: bounds, micros: 1)
        #expect(c == [.key(code: 0x08, down: true, modifier: false, autorepeat: false, flags: ScreenKeys.flags(modifiers: 1 << 3))])
        // held: the next down is the key repeating
        let again = state.apply(ScreenInputRecord(kind: .keyDown(6), modifiers: 1 << 3), bounds: bounds, micros: 2)
        #expect(again == [.key(code: 0x08, down: true, modifier: false, autorepeat: true, flags: ScreenKeys.flags(modifiers: 1 << 3))])
        let up = state.apply(ScreenInputRecord(kind: .keyUp(227), modifiers: 1 << 3), bounds: bounds, micros: 3)
        #expect(up == [.key(code: 0x37, down: false, modifier: true, autorepeat: false, flags: 0)])
        #expect(state.apply(ScreenInputRecord(kind: .keyDown(50)), bounds: bounds, micros: 4).isEmpty)
    }

    @Test func aMoveWithAButtonHeldIsADragAndASecondPressCountsTwo() {
        var state = ScreenInputState(doubleClickSeconds: 0.5)
        let at = bounds.point(x: 100, y: 100)
        #expect(state.apply(ScreenInputRecord(kind: .pointerMove, x: 100, y: 100), bounds: bounds, micros: 0) == [.mouse(.moved, button: .left, at: at, clicks: 0, flags: 0)])
        #expect(state.apply(ScreenInputRecord(kind: .buttonDown(.left), x: 100, y: 100), bounds: bounds, micros: 0) == [.mouse(.down, button: .left, at: at, clicks: 1, flags: 0)])
        #expect(state.apply(ScreenInputRecord(kind: .buttonUp(.left), x: 100, y: 100), bounds: bounds, micros: 100_000) == [.mouse(.up, button: .left, at: at, clicks: 1, flags: 0)])
        // within the interval and a few points: a double click, down and up
        #expect(state.apply(ScreenInputRecord(kind: .buttonDown(.left), x: 120, y: 100), bounds: bounds, micros: 300_000).first.map(clicks) == 2)
        #expect(state.apply(ScreenInputRecord(kind: .buttonUp(.left), x: 120, y: 100), bounds: bounds, micros: 350_000).first.map(clicks) == 2)
        let to = bounds.point(x: 30_000, y: 30_000)
        _ = state.apply(ScreenInputRecord(kind: .buttonDown(.right), x: 30_000, y: 30_000), bounds: bounds, micros: 400_000)
        #expect(state.apply(ScreenInputRecord(kind: .pointerMove, x: 30_000, y: 30_000), bounds: bounds, micros: 410_000) == [.mouse(.dragged, button: .right, at: to, clicks: 0, flags: 0)])
        _ = state.apply(ScreenInputRecord(kind: .buttonUp(.right), x: 30_000, y: 30_000), bounds: bounds, micros: 420_000)
        // too late, or too far: one again
        #expect(state.apply(ScreenInputRecord(kind: .buttonDown(.right), x: 30_000, y: 30_000), bounds: bounds, micros: 2_000_000).first.map(clicks) == 1)
        _ = state.apply(ScreenInputRecord(kind: .buttonUp(.right), x: 30_000, y: 30_000), bounds: bounds, micros: 2_000_001)
        #expect(state.apply(ScreenInputRecord(kind: .buttonDown(.right), x: 40_000, y: 30_000), bounds: bounds, micros: 2_000_002).first.map(clicks) == 1)
    }

    @Test func theWheelMovesThePointerThereFirst() {
        var state = ScreenInputState(doubleClickSeconds: 0.5)
        let at = bounds.point(x: 500, y: 600)
        #expect(state.apply(ScreenInputRecord(kind: .wheel(horizontal: false, delta: 360), x: 500, y: 600, modifiers: 2), bounds: bounds, micros: 0) == [
            .mouse(.moved, button: .left, at: at, clicks: 0, flags: ScreenKeys.flags(modifiers: 2)),
            .scroll(vertical: 3, horizontal: 0, flags: ScreenKeys.flags(modifiers: 2))
        ])
        #expect(state.apply(ScreenInputRecord(kind: .wheel(horizontal: true, delta: -120), x: 500, y: 600), bounds: bounds, micros: 1) == [.scroll(vertical: 0, horizontal: -1, flags: 0)])
        #expect(state.apply(ScreenInputRecord(kind: .text("é")), bounds: bounds, micros: 2) == [.text("é")])
    }

    @Test func releaseAllLetsGoOfEverythingHeldOnce() {
        var state = ScreenInputState(doubleClickSeconds: 0.5)
        for record in [
            ScreenInputRecord(kind: .keyDown(225)), ScreenInputRecord(kind: .keyDown(224), modifiers: 2), ScreenInputRecord(kind: .keyDown(4), modifiers: 3),
            ScreenInputRecord(kind: .buttonDown(.left), x: 10, y: 10, modifiers: 3), ScreenInputRecord(kind: .buttonDown(.middle), x: 10, y: 10, modifiers: 3)
        ] { _ = state.apply(record, bounds: bounds, micros: 0) }
        #expect(state.keys == [225, 224, 4] && state.buttons == [.left, .middle])
        let at = bounds.point(x: 10, y: 10), both = ScreenKeys.flags(modifiers: 3)
        let released = state.apply(ScreenInputRecord(kind: .releaseAll), bounds: bounds, micros: 1)
        #expect(released == [
            .mouse(.up, button: .left, at: at, clicks: 1, flags: both),
            .mouse(.up, button: .middle, at: at, clicks: 1, flags: both),
            .key(code: 0x00, down: false, modifier: false, autorepeat: false, flags: both),
            .key(code: 0x3B, down: false, modifier: true, autorepeat: false, flags: ScreenKeys.flags(modifiers: 2)),
            .key(code: 0x38, down: false, modifier: true, autorepeat: false, flags: 0)
        ])
        #expect(state.keys.isEmpty && state.buttons.isEmpty)
        #expect(state.releaseAll().isEmpty)
        // a key let go by the host leaves nothing to release
        _ = state.apply(ScreenInputRecord(kind: .keyDown(5)), bounds: bounds, micros: 2)
        _ = state.apply(ScreenInputRecord(kind: .keyUp(5)), bounds: bounds, micros: 3)
        #expect(state.releaseAll().isEmpty)
    }

    private func clicks(_ event: ScreenEvent) -> Int? {
        if case .mouse(_, _, _, let clicks, _) = event { return clicks }
        return nil
    }
}
