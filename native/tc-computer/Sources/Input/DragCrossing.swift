import ComputerCore
import ComputerProtocol

// A drag from one window into another (docs/computer-protocol.md §5.7): a file from Finder onto a page in a
// browser. The system carries what is dragged from window to window by the real pointer alone, so it runs at
// `session`. Each window comes forward when its end of the drag needs it to show, and the button never goes up
// over a window that is not the one named: a drag that cannot end there is called off.

/// The window one end of a drag lies in.
struct DragEnd<Window> {
    let pid: Int32
    let window: Window
    let windowID: UInt32
    /// the app's name, for the refusal
    let app: String
    /// the screen point, read once the window is in front
    let point: () throws -> ScreenPoint
}

extension InputCore {
    /// The whole drag in one step: both ends looked at first, then the press, the pick up, the other window brought
    /// forward under what is dragged, the travel, the rest and the drop.
    func cross(_ ctx: inout StepContext, from a: DragEnd<Host.Window>, to b: DragEnd<Host.Window>, modifiers: Modifiers, pace: DragPace) throws {
        // the drop point shows before anything is pressed
        let aim = try shown(b, end: "drop point", ctx)
        try press(&ctx, a, toward: aim, modifiers: modifiers)
        do {
            let at = try carry(&ctx, to: b, pace: pace)
            try ctx.poster.run([.up(.left, at, clickState: 1, flags: modifiers)] + EventPlans.modifierUps(modifiers))
            held.released(pid: a.pid, kind: .button)
            ctx.at = at
        } catch {
            letGo(&ctx, a.pid)
            throw error
        }
    }

    /// `mouse_move` in one app with the button down since a `left_mouse_down` in another: what was pressed goes into
    /// this window, and the button is this app's from here. A press that went to its app in the background moved no
    /// pointer, so nothing can be carried from it: it is let go there and made again with the pointer.
    func carryHeld(_ ctx: inout StepContext, from a: DragEnd<Host.Window>, to b: DragEnd<Host.Window>, pace: DragPace) throws {
        guard let h = held.hold(pid: a.pid) else {
            throw ComputerFailure(.actionUnsupported, "The left button is not down; send left_mouse_down first.")
        }
        ctx.at = h.at
        // a press made again starts the 30 s of a held button again; one the pointer already made keeps its own
        let since = h.tier == .session ? h.since : clock.seconds()
        if h.tier == .session {
            _ = held.take(pid: a.pid)
            ctx.poster.callsOffDrag = true
            ctx.poster.adopt(.left, at: h.at)
        } else {
            let aim = try shown(b, end: "drop point", ctx)
            held.releaseAll(pid: a.pid)
            try press(&ctx, a, toward: aim, modifiers: [])
        }
        do {
            if h.tier == .session, !h.moved {
                let aim = try b.point()
                try ctx.poster.run(EventPlans.takeUp(from: h.at, to: aim) + [.pause(ms: InputTiming.dragTakenMs)])
                ctx.at = EventPlans.dragTake(from: h.at, to: aim).last ?? h.at
            }
            let at = try carry(&ctx, to: b, pace: pace)
            held.released(pid: a.pid, kind: .button)
            held.pressing(held.record(pid: b.pid, tier: .session, kind: .button, at: at))
            ctx.poster.handOver()
            held.keep(pid: b.pid, Hold(tier: .session, route: ctx.route, at: at, since: since, moved: true, crossed: true))
            ctx.at = at
        } catch {
            letGo(&ctx, a.pid)
            throw error
        }
    }

    /// `left_mouse_up` in an app the button is not held in: up where the button is, whichever window that is over.
    func dropHeld(_ ctx: inout StepContext, heldBy pid: Int32) throws {
        guard let h = held.hold(pid: pid) else {
            throw ComputerFailure(.actionUnsupported, "The left button is not down.")
        }
        try ctx.poster.pause(0)
        _ = held.take(pid: pid)
        sink.post(.up(.left, h.at, clickState: 1, flags: []), route: h.route)
        held.released(pid: pid, kind: .button)
        ctx.at = h.at
    }

    /// The window forward and its point read; what still covers the point is refused by name.
    private func shown(_ e: DragEnd<Host.Window>, end: String, _ ctx: StepContext) throws -> ScreenPoint {
        try driver.activate(pid: e.pid, window: e.window, check: ctx.poster.check)
        let p = try e.point()
        // the window server puts the raised window on top a moment after AX says it is
        let deadline = clock.seconds() + Double(InputTiming.activationMs) / 1000
        while let over = driver.host.covering(p, window: e.window, windowID: e.windowID, pid: e.pid) {
            if clock.seconds() >= deadline { throw covered(end, by: over, app: e.app) }
            try ctx.poster.pause(InputTiming.activationPollMs)
        }
        return p
    }

    private func covered(_ end: String, by over: String, app: String) -> ComputerFailure {
        ComputerFailure(.actionUnsupported, "\(over) covers the \(end) in \(app), so nothing was dropped; aim at a part of the window that shows, or move what covers it, and drag again.")
    }

    /// The press at `a`'s point and the first short moves, which make it a drag.
    private func press(_ ctx: inout StepContext, _ a: DragEnd<Host.Window>, toward aim: ScreenPoint, modifiers: Modifiers) throws {
        let start = try shown(a, end: "start of the drag", ctx)
        let codes = modifiers.each.compactMap { m in Modifiers.canonical.first { $0.0 == m }.flatMap { KeyCodes.modifierCodes[$0.1] } }
        held.pressing(held.record(pid: a.pid, tier: ctx.tier, kind: .button, at: start, keyCodes: codes.isEmpty ? nil : codes))
        ctx.poster.callsOffDrag = true
        do {
            try ctx.poster.run(lead(ctx, start) + EventPlans.modifierDowns(modifiers) + [.down(.left, start, clickState: 1, flags: modifiers)]
                + EventPlans.takeUp(from: start, to: aim) + [.pause(ms: InputTiming.dragTakenMs)])
        } catch {
            held.released(pid: a.pid, kind: .button)
            throw error
        }
        ctx.at = EventPlans.dragTake(from: start, to: aim).last ?? start
    }

    /// The button, down, into `b`'s window and over its point, which must show at the end as at the start.
    private func carry(_ ctx: inout StepContext, to b: DragEnd<Host.Window>, pace: DragPace) throws -> ScreenPoint {
        let to = try shown(b, end: "drop point", ctx)
        try ctx.poster.run(EventPlans.travel(from: ctx.at ?? to, to: to, pace: pace))
        if let over = driver.host.covering(to, window: b.window, windowID: b.windowID, pid: b.pid) { throw covered("drop point", by: over, app: b.app) }
        return to
    }

    /// A drag that stopped: called off and the button up, once.
    private func letGo(_ ctx: inout StepContext, _ pid: Int32) {
        ctx.poster.releasePressed()
        held.released(pid: pid, kind: .button)
    }
}
