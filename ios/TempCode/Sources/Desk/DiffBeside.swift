import SwiftUI
import TempCodeClient

// A thread beside its changes (docs/IOS-DESIGN.md "iPad"): in the desk a diff opened from an edit row, the board's
// Changes or the panel's Changes stands in a leading pane beside the chat instead of pushing over it. The rules
// are the client package's `BesideRules`; this file holds the pane, the thread's passing state and the leaf that
// turns a pane the window no longer holds into the push. ThreadScreen places the pane.

extension EnvironmentValues {
    /// The thread screen's one action for an edit row, in the desk alone: nil elsewhere, where every row keeps its
    /// `NavigationLink` to the push. One object a screen, so a row reading it never runs for a body of the screen.
    @Entry var diffOpener: BesideState? = nil
    /// Set on a board standing beside its chat in two panes in the desk (`BesideRules.cardIsLine`): a waiting card is
    /// one line there that brings the chat to it. nil everywhere else, where the board draws the card.
    @Entry var boardCardLine: BesideState? = nil
    #if DEBUG
    /// The proof's alone: where the page that holds this view starts in the detail, past a pane or a hero and its gap
    /// when one stands beside the chat (`BesideRules.pageOrigin`), else 0. The proof's `measure.left` and
    /// `measure.right` are in the detail's space, so the measure's note-writer adds it to the edges it measures.
    @Entry var pageMeasureOrigin: CGFloat = 0
    #endif
}

/// A thread screen's passing state beside the chat: the open diff (in the pane, or pushed when there is no room) with
/// its ONE model (`BesideSlot`), and the row a board's line asked the chat to go to. Kept apart from the saved segment
/// and never saved across launches: one per screen, gone with it.
@MainActor @Observable
final class BesideState: Equatable {
    typealias Slot = BesideSlot<EditPush, DiffLoad>

    /// The open diff and where it stands.
    private(set) var slot = Slot()
    /// The row a board's line asked the chat to bring into view, one ask per tap (`BesideRules.ChatLanding`).
    private(set) var landing: BesideRules.ChatLanding?

    /// The diff in the pane beside the chat; nil: none.
    var pane: EditPush? { slot.pane }
    /// The pane's model: the one the push it may become draws too.
    var paneModel: DiffLoad? { slot.pane == nil ? nil : slot.open?.model }

    /// The screen's host, for a row that names only its thread, and the clients a diff of another host loads from.
    @ObservationIgnored private var environmentId = ""
    @ObservationIgnored private var sessionId = ""
    @ObservationIgnored private var client: EnvironmentClient?
    @ObservationIgnored private var clientOf: (String) -> EnvironmentClient? = { _ in nil }
    @ObservationIgnored private weak var desk: DeskState?
    @ObservationIgnored private weak var navigator: ShellNavigator?
    @ObservationIgnored private var onScreen = false

    nonisolated static func == (a: BesideState, b: BesideState) -> Bool { a === b }

    /// The screen came on screen or left it: an open pane makes its route wide only while it shows.
    func attach(client: EnvironmentClient, sessionId: String, clientOf: @escaping (String) -> EnvironmentClient?,
                desk: DeskState?, navigator: ShellNavigator?, onScreen: Bool) {
        self.client = client
        environmentId = client.environment.id
        self.sessionId = sessionId
        self.clientOf = clientOf
        self.desk = desk
        self.navigator = navigator
        self.onScreen = onScreen
        if slot.pane != nil { tellShell() }
    }

    /// The one action for an edit row: the row's own diff on the screen's host.
    func open(_ route: DiffRoute) {
        open(EditPush(environmentId: environmentId, route: route))
    }

    /// The one action: beside the chat when the desk has room (`BesideRules.open`), else pushed. The diff already
    /// open keeps its model, its place and its hunk; another gets one model of its own, from the host its thread is on.
    func open(_ push: EditPush) {
        let answer = desk.map { BesideRules.open(frame: $0.frame, window: $0.width, panelShown: $0.panelShown) } ?? .push
        // The host the diff names, never another: the registry's, or this screen's own when it is that host. A host no
        // longer paired opens nothing (the screen is attached before any row can be tapped, `onAppear`).
        guard let host = clientOf(push.environmentId) ?? (client?.environment.id == push.environmentId ? client : nil) else { return }
        let wasPane = slot.pane != nil
        // No motion: the chat takes its new width at once, as a turn does; the sidebar's step is the system's.
        Motion.withoutAnimation {
            slot.tap(push, answer: answer) { DiffLoad(client: host, route: push.route, outlivesViews: true) }
        }
        // A fresh open asks the list to step away, for this open alone (`BesideRules.stepAside`): a press of his that
        // brought the list back over this route, or a guest list, would leave the pane pending for ever.
        if !wasPane, slot.pane != nil, onScreen { navigator?.stepAsideForPane() }
        if wasPane != (slot.pane != nil) { tellShell() }
    }

    /// Close the pane: the hero comes back, or the lone chat reads centred again. Escape calls it (`closeBeside()`).
    func close() {
        guard slot.pane != nil else { return }
        Motion.withoutAnimation { slot.close() }
        tellShell()
    }

    /// The window no longer holds the pane: the same diff and its model, pushed.
    func toPush() {
        guard slot.pane != nil else { return }
        slot.toPush()
        tellShell()
    }

    /// The push was popped: the open diff ends.
    func popped() {
        slot.popped()
    }

    /// A board's line: the chat goes to the card's row, a new ask each tap.
    func bringChat(to seq: Int) {
        landing = BesideRules.ChatLanding.next(after: landing, seq: seq)
    }

    /// The route is wide while a pane stands on screen (`ShellNavigator.beside`); the split hears it at once.
    private func tellShell() {
        guard let navigator else { return }
        BesideLedger.shared.set(slot.pane != nil && onScreen, navigator: navigator, environmentId: environmentId, sessionId: sessionId)
        navigator.itemsMoved()
    }
}

/// Which thread screens hold a pane open, per navigator: what `ShellNavigator.beside` reads, without observing.
@MainActor
final class BesideLedger {
    static let shared = BesideLedger()
    private var ledger = BesideRules.Ledger()

    func set(_ open: Bool, navigator: ShellNavigator, environmentId: String, sessionId: String) {
        ledger.set(open, owner: ObjectIdentifier(navigator).hashValue, environmentId: environmentId, sessionId: sessionId)
    }

    func isOpen(navigator: ShellNavigator, environmentId: String, sessionId: String) -> Bool {
        ledger.isOpen(owner: ObjectIdentifier(navigator).hashValue, environmentId: environmentId, sessionId: sessionId)
    }
}

/// The pane beside the chat: a one-line head (the path and a close), the diff over the open diff's one model (held by
/// `BesideState`, so the push it may become draws the same), and the diff's hunk bar at the pane's foot. Keyed by the
/// model where it is placed, so another file starts from its own load.
struct DiffBeside: View {
    let model: DiffLoad
    let path: String
    /// The window's bottom safe area: the pane runs to the window's foot under the dock's clear side.
    let footInset: CGFloat
    let close: () -> Void

    init(model: DiffLoad, path: String, footInset: CGFloat, close: @escaping () -> Void) {
        self.model = model
        self.path = path
        self.footInset = footInset
        self.close = close
    }

    var body: some View {
        VStack(spacing: 0) {
            BesideHead(path: path, close: close)
            Hairline()
            DiffContent(model: model, inPane: true)
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if model.hunkCount > 1 {
                        VStack(spacing: 0) {
                            Hairline()
                            BesideHunkBar(model: model)
                        }
                        // The column's own ground: the lines pass under it.
                        .tcGround()
                    }
                }
        }
        .safeAreaPadding(.bottom, footInset)
        .tcGround()
        #if DEBUG
        .accessibilityIdentifier("diff-beside")
        #endif
    }
}

/// The pane's head: the path in its two steps, the name always shown, and the close at the trailing edge, on the
/// panel's 44 pt head line.
private struct BesideHead: View {
    let path: String
    let close: () -> Void
    /// The close's drawing as `Glyph` draws it: the row size, scaled with the text beside it.
    @ScaledMetric(relativeTo: .subheadline) private var glyph = GlyphMetrics.row

    var body: some View {
        HStack(spacing: 0) {
            DiffTitle(path: path)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: close) {
                Glyph(.xmark)
                    .foregroundStyle(Ink.muted)
                    .frame(width: Layout.hitTarget, height: Layout.hitTarget)
                    .contentShape(.hoverEffect, RoundedRectangle.rowCorner.inset(by: Layout.tagGap))
                    .contentShape(Rectangle())
            }
            .buttonStyle(.pressableStatic)
            .hoverEffect(.highlight)
            .accessibilityLabel("Close")
            .help("Close")
        }
        .padding(.leading, Layout.textEdge)
        // The glyph's ink on the 16 pt edge, as the panel's head keeps its first.
        .padding(.trailing, PaneMetrics.glyphEdge(glyph: glyph))
        // At least the row's height; a larger text size grows it rather than clipping the path.
        .frame(minHeight: Layout.rowHeight)
    }
}

/// The diff's hunk bar in the pane: previous, where he is, next. The push's bottom bar, as a line of the pane.
private struct BesideHunkBar: View {
    let model: DiffLoad
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The steps' drawing as `Glyph` draws it.
    @ScaledMetric(relativeTo: .subheadline) private var glyph = GlyphMetrics.row

    var body: some View {
        let current = model.current
        let count = model.hunkCount
        HStack(spacing: 0) {
            step(.chevronUp, label: "Previous hunk", to: current - 1, disabled: current <= 0)
            Spacer(minLength: 0)
            Text("\(current + 1) of \(count)")
                .textStep(.stamp)
                .numeric(current)
                .accessibilityLabel("Hunk \(current + 1) of \(count)")
            Spacer(minLength: 0)
            step(.chevronDown, label: "Next hunk", to: current + 1, disabled: current >= count - 1)
        }
        .padding(.horizontal, PaneMetrics.glyphEdge(glyph: glyph))
        .frame(minHeight: Layout.rowHeight)
    }

    private func step(_ icon: Icon, label: String, to index: Int, disabled: Bool) -> some View {
        Button {
            model.go(to: index, metrics: DiffMetrics(size: typeSize), reduceMotion: reduceMotion)
        } label: {
            Glyph(icon)
                .frame(width: Layout.hitTarget, height: Layout.hitTarget)
                .contentShape(.hoverEffect, RoundedRectangle.rowCorner.inset(by: Layout.tagGap))
                .contentShape(Rectangle())
        }
        .buttonStyle(.pressableStatic)
        .hoverEffect(.highlight)
        .disabled(disabled)
        .accessibilityLabel(label)
        .help(label)
    }
}

/// The pane's lengths, from the kit's.
private enum PaneMetrics {
    /// The inset that puts a glyph button's ink on the text edge: the edge less the 44 pt target's margin round the
    /// glyph it draws (`glyph`, its scaled side), never below 0.
    static func glyphEdge(glyph: CGFloat) -> CGFloat {
        max(0, Layout.textEdge - (Layout.hitTarget - glyph) / 2)
    }
}

/// The leaf that keeps an open pane honest as the window moves under it (`BesideRules.place`): it reads the desk's
/// width and panel, so the thread screen's body never does. The window decides: with room the pane stands, drawn
/// once the body has the room and pending until then however long the sidebar takes to step away; only a window
/// that loses the room turns it into the push of the same diff. No clock.
struct BesideWatch: View {
    let state: BesideState
    let bodyWidth: CGFloat
    let hairline: CGFloat
    @Environment(DeskState.self) private var desk: DeskState?
    @Environment(\.shellFrame) private var frame

    var body: some View {
        let place = BesideRules.place(frame: frame, window: desk?.width ?? 0, panelShown: desk?.panelShown ?? false,
                                      body: bodyWidth, hairline: hairline)
        Color.clear
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .onChange(of: place, initial: true) { _, now in
                if now == .push { state.toPush() }
            }
    }
}

// MARK: - on an iPad alone

/// An edit row's tap (the transcript's, a group's, the board's Changes): off the iPad exactly master's
/// `NavigationLink(value:)`, with no environment read; on an iPad a view that reads the desk's one action.
@MainActor @ViewBuilder
func editLink<Label: View>(_ route: DiffRoute, @ViewBuilder label: () -> Label) -> some View {
    if DeskDevice.pad {
        DeskEditLink(route: route, label: label())
    } else {
        NavigationLink(value: route, label: label)
    }
}

/// The iPad's edit row tap: in the desk the thread screen's one action (`\.diffOpener`), else the link.
private struct DeskEditLink<Label: View>: View {
    let route: DiffRoute
    let label: Label
    @Environment(\.diffOpener) private var opener

    var body: some View {
        if let opener {
            Button { opener.open(route) } label: { label }
        } else {
            NavigationLink(value: route) { label }
        }
    }
}

extension View {
    /// The thread screen's Beside parts, on an iPad alone (`DeskDevice.pad`, fixed at launch): the desk's one action
    /// for edit rows, the push an open diff becomes (with its one model), a diff pushed by an agent's Changes with the
    /// host it resolved, and the board line's landing. Off the iPad the screen is exactly what it was.
    /// `beside` is nil off the iPad: no pane state exists there (`ThreadScreen`).
    @ViewBuilder
    func besideHost(_ beside: BesideState?, frame: ShellFrame, registry: ClientRegistry,
                    landed: @escaping (BesideRules.ChatLanding) -> Void) -> some View {
        if DeskDevice.pad, let beside {
            modifier(BesideHost(beside: beside, frame: frame, registry: registry, landed: landed))
        } else {
            self
        }
    }

    /// The thread's keys (Close the pane, Desk/DeskCommands.swift) over its pane state, which exists on an iPad alone.
    @ViewBuilder
    func besideKeys(_ beside: BesideState?) -> some View {
        if let beside { deskThreadKeys(beside) } else { self }
    }

    /// An open pane's watch (`BesideWatch`), behind the body, on an iPad alone.
    @ViewBuilder
    func besideWatch(_ beside: BesideState?, bodyWidth: CGFloat, hairline: CGFloat) -> some View {
        if DeskDevice.pad, let beside {
            background {
                if beside.pane != nil {
                    BesideWatch(state: beside, bodyWidth: bodyWidth, hairline: hairline)
                }
            }
        } else {
            self
        }
    }
}

private struct BesideHost: ViewModifier {
    let beside: BesideState
    let frame: ShellFrame
    let registry: ClientRegistry
    let landed: (BesideRules.ChatLanding) -> Void

    func body(content: Content) -> some View {
        content
            // In the desk an edit row opens through the one action (`BesideState.open`); elsewhere it keeps its link.
            .environment(\.diffOpener, frame.isDesk ? beside : nil)
            // The open diff pushed: no room, or the pane a shrink turned into it, drawing the pane's own model.
            .navigationDestination(item: Binding(get: { beside.slot.pushed }, set: { if $0 == nil { beside.popped() } })) { open in
                // ⌘[ pops this push before the sidebar or any stack (Desk/DeskCommands.swift `deskBack`).
                DiffModelScreen(model: open.model)
                    .id(ObjectIdentifier(open.model))
                    .sidebarButtonPage()
                    .deskBack { beside.popped() }
            }
            // An agent's Changes over this thread (AgentDetailScreen): the diff from the host it names, never another;
            // a host no longer paired says so.
            .navigationDestination(for: EditPush.self) { push in
                Group {
                    if let named = registry.client(push.environmentId) {
                        DiffScreen(client: named, route: push.route)
                    } else {
                        DiffHostGone(path: push.route.card.path)
                    }
                }
                .sidebarButtonPage()
            }
            // A board's line beside the chat: each ask lands the chat once, the newest winning.
            .onChange(of: beside.landing) { _, landing in
                if let landing { landed(landing) }
            }
    }
}

/// A diff whose host is no longer paired: one quiet line where the diff would be, the file named in the bar. Its lines
/// live on that host alone, so no other is asked.
private struct DiffHostGone: View {
    let path: String

    var body: some View {
        EmptyState("Not available", icon: .exclamationmarkTriangle, detail: "The computer this change is on is no longer paired.")
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .tcGround()
            .tcTitle(Board.fileName(path))
            .navigationBarTitleDisplayMode(.inline)
            .tcNavigationBar()
            .tabBarChrome(hidden: true)
    }
}
