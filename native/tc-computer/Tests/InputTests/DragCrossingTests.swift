import ComputerCore
import ComputerProtocol
import Foundation
import Testing
@testable import Input

/// A drag from one window into another (docs/computer-protocol.md §5.4): Finder is pid 7, window 70; the browser pid 9, window 90.
@Suite struct DragCrossingTests {
    static let start = pt(300, 500), drop = pt(1400, 460)
    let rig = Rig()

    init() {
        rig.host.apps[9] = AppBrief(pid: 9, bundleId: "org.example.browser", name: "Browser")
        rig.host.running.insert(9)
    }

    var finder: DragEnd<Int> { DragEnd(pid: 7, window: 70, windowID: 70, app: "Finder") { Self.start } }
    var browser: DragEnd<Int> { DragEnd(pid: 9, window: 90, windowID: 90, app: "Browser") { Self.drop } }
    let pace = DragPace(ms: 600, dwellMs: 300)

    func cross() throws {
        _ = try rig.core.step(tier: .session, pid: 7, windowID: 70, window: 70, keys: false, activate: false, cancelled: { false }) { ctx in
            try rig.core.cross(&ctx, from: finder, to: browser, modifiers: [], pace: pace)
        }
    }

    /// `mouse_move` or `left_mouse_up` in the browser, the button held in `heldIn`.
    func inBrowser(heldBy heldIn: Int32 = 7, _ body: (inout StepContext) throws -> Void) throws {
        _ = try rig.core.step(tier: .session, pid: 9, windowID: 90, window: 90, keys: false, activate: false, heldBy: heldIn, cancelled: { false }, body: body)
    }

    var ups: [SyntheticEvent] { rig.sink.events.filter { if case .up = $0 { true } else { false } } }
    static let escape = SyntheticEvent.key(53, down: true, flags: [])

    @Test func pressesPicksUpThenBringsTheTargetForwardAndDropsThere() throws {
        try cross()
        #expect(rig.host.log == ["bringForward 9", "raise 90", "bringForward 7", "raise 70", "bringForward 9", "raise 90"])
        let down = try #require(rig.sink.events.firstIndex(of: .down(.left, Self.start, clickState: 1, flags: [])))
        #expect(rig.sink.events[down - 1] == .move(Self.start, dragging: nil))
        guard case .move(let first, .left?) = rig.sink.events[down + 1] else { Issue.record("no move after the press"); return }
        #expect(first.distance(to: Self.start) <= 3)
        #expect(rig.sink.events.last == .up(.left, Self.drop, clickState: 1, flags: []))
        #expect(rig.sink.posted.allSatisfy { $0.1 == .hid })
        #expect(!rig.sink.events.contains(Self.escape))
        #expect(rig.heldEvents.last == .released(pid: 7, kind: .button))
        #expect(!rig.lock.isTaken)
    }

    @Test func aCoveredDropPointIsRefusedByNameBeforeAnythingIsPressed() throws {
        rig.host.covers = { p, w in w == 90 ? "Notification Center" : nil }
        let error = #expect(throws: ComputerFailure.self) { try cross() }
        #expect(error?.error.message.hasPrefix("Notification Center covers the drop point in Browser") == true)
        #expect(rig.sink.events.isEmpty)
        #expect(rig.heldEvents.isEmpty)
    }

    @Test func aWindowThatComesOverTheDropPointCallsTheDragOff() throws {
        var looks = 0
        rig.host.covers = { p, w in
            guard w == 90 else { return nil }
            looks += 1
            return looks > 2 ? "Another app" : nil
        }
        #expect(throws: ComputerFailure.self) { try cross() }
        let escape = try #require(rig.sink.events.firstIndex(of: Self.escape))
        let up = try #require(rig.sink.events.firstIndex { if case .up = $0 { true } else { false } })
        #expect(escape < up)
        #expect(ups.count == 1)
        #expect(rig.core.held.allHolds().isEmpty)
        #expect(!rig.lock.isTaken)
    }

    @Test func thePersonsTouchCallsTheDragOffAndDropsNothing() throws {
        // the touch comes while the target is brought forward, with the button down
        var fronts = 0
        rig.host.beforeWrite = { [rig] what in
            if what == "bringForward" { fronts += 1 }
            if fronts == 3 { rig.watch.trip() }
        }
        let error = #expect(throws: ComputerFailure.self) { try cross() }
        #expect(error?.error.kind == .interrupted)
        #expect(rig.sink.events.contains(Self.escape))
        #expect(ups.count == 1)
        #expect(!ups.contains(.up(.left, Self.drop, clickState: 1, flags: [])))
    }

    @Test func aDragInStepsGoesIntoAnotherAppAndIsLetGoThere() throws {
        // the press went to Finder in the background, as a left_mouse_down does
        _ = try rig.step(.process) { ctx in try rig.core.mouseDown(&ctx, at: Self.start) }
        try inBrowser { ctx in try rig.core.carryHeld(&ctx, from: finder, to: browser, pace: pace) }
        #expect(rig.core.held.hold(pid: 7) == nil)
        #expect(rig.core.held.hold(pid: 9)?.at == Self.drop)
        #expect(rig.core.held.heldTier(pid: 9) == .session)
        // that press was let go where it was made, then made again with the pointer
        #expect(rig.sink.posted[1].0 == .up(.left, Self.start, clickState: 1, flags: []))
        #expect(rig.sink.posted[1].1 == .pid(7, windowID: 70))
        #expect(rig.sink.posted.dropFirst(2).allSatisfy { $0.1 == .hid })
        #expect(ups.count == 1)
        #expect(rig.lock.isTaken)

        try inBrowser(heldBy: 9) { ctx in try rig.core.mouseUp(&ctx, at: nil) }
        #expect(rig.sink.events.last == .up(.left, Self.drop, clickState: 1, flags: []))
        #expect(!rig.sink.events.contains(Self.escape))
        #expect(!rig.lock.isTaken)
    }

    @Test func aPointerPressIsCarriedWithNoSecondPress() throws {
        _ = try rig.step(.session) { ctx in try rig.core.mouseDown(&ctx, at: Self.start) }
        try inBrowser { ctx in try rig.core.carryHeld(&ctx, from: finder, to: browser, pace: pace) }
        let downs = rig.sink.events.filter { if case .down = $0 { true } else { false } }
        #expect(downs.count == 1)
        #expect(ups.isEmpty)
        // let go from the app it was pressed in: where the button is, not at that app's cursor
        _ = try rig.core.step(tier: .session, pid: 7, windowID: 70, window: 70, keys: false, activate: false, heldBy: 9, cancelled: { false }) { ctx in
            try rig.core.dropHeld(&ctx, heldBy: 9)
        }
        #expect(ups == [.up(.left, Self.drop, clickState: 1, flags: [])])
        #expect(!rig.lock.isTaken)
    }

    @Test func aCarriedButtonNobodyLetsGoIsCalledOff() throws {
        _ = try rig.step(.session) { ctx in try rig.core.mouseDown(&ctx, at: Self.start) }
        try inBrowser { ctx in try rig.core.carryHeld(&ctx, from: finder, to: browser, pace: pace) }
        rig.clock.advance(31)
        #expect(rig.core.held.sweep() == [9])
        let events = rig.sink.events
        #expect(events.suffix(3).first == Self.escape)
        #expect(events.last == .up(.left, Self.drop, clickState: 1, flags: []))
    }

    @Test func aDragIntoAnotherWindowRunsAtSessionAlone() {
        let drag = ComputerAction(action: .leftClickDrag, coordinate: [5, 5], start_coordinate: [1, 1], to: .init(pid: 9))
        #expect(planRoutes(drag, element: nil, tiers: [.ax, .process, .front], held: nil) == .needs(.session, menu: nil))
        #expect(planRoutes(drag, element: nil, tiers: [.ax, .process, .front, .session], held: nil) == .runs([RouteStep(.session, .events)], needed: nil, menu: nil))
    }
}
