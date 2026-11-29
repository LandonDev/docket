import SwiftUI
import TempCodeClient
import TempCodeContract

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
    /// Set on a column that stands beside the chat under the dock's clear side (a hero in two panes, the diff's pane):
    /// the dock's soft edge is the chat's alone, so a UIKit scroll view inside (PDFKit's, a web view's), which SwiftUI's
    /// `scrollEdgeEffectHidden` does not reach, hides its own bottom edge effect (`hidesFootEdge`). Read only on an iPad.
    @Entry var besideColumn = false
    /// The file whose diff is pushed over the thread (the panel's own spelling, `BesideRules.chosenFile`): its Changes row
    /// is chosen while the diff shows, as an agent's row is beside its detail. nil everywhere else.
    @Entry var panelChosenFile: String? = nil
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
    /// Where this screen's open pane is registered (`BesideLedger`), so a reattach withdraws it before it moves.
    @ObservationIgnored private var registered: (navigator: ObjectIdentifier, environmentId: String, sessionId: String)?
    @ObservationIgnored private weak var registeredNavigator: ShellNavigator?

    nonisolated static func == (a: BesideState, b: BesideState) -> Bool { a === b }

    /// The screen came on screen or left it: an open pane makes its route wide only while it shows.
    func attach(client: EnvironmentClient, sessionId: String, clientOf: @escaping (String) -> EnvironmentClient?,
                desk: DeskState?, navigator: ShellNavigator?, onScreen: Bool) {
        // The registration was made under the old attachment: withdrawn before anything changes, and the navigator it
        // leaves hears it (`BesideRules.navigatorsToTell`), even when it is no longer the one this screen sits in.
        let leaving = withdraw()
        self.client = client
        environmentId = client.environment.id
        self.sessionId = sessionId
        self.clientOf = clientOf
        self.desk = desk
        self.navigator = navigator
        self.onScreen = onScreen
        tellShell(leaving: leaving)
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

    /// A pick in the pushed diff's own panel: that file's diff in the same push, at every width (a widened window never
    /// turns it into a pane, which would pop the page under him); the same file keeps its model. From the host the diff
    /// names, never another.
    func replacePushed(_ push: EditPush) {
        guard slot.pushed != nil, let host = clientOf(push.environmentId) ?? (client?.environment.id == push.environmentId ? client : nil) else { return }
        Motion.withoutAnimation {
            slot.replacePush(push) { DiffLoad(client: host, route: push.route, outlivesViews: true) }
        }
    }

    /// A board's line: the chat goes to the card's row, a new ask each tap.
    func bringChat(to seq: Int) {
        landing = BesideRules.ChatLanding.next(after: landing, seq: seq)
    }

    /// The route is wide while a pane stands on screen (`ShellNavigator.beside`); the split hears it at once. The navigator a
    /// registration leaves and the one it joins each hear it once.
    private func tellShell(leaving: ShellNavigator? = nil) {
        let left = withdraw() ?? leaving
        if let navigator, slot.pane != nil, onScreen {
            let key = (navigator: ObjectIdentifier(navigator), environmentId: environmentId, sessionId: sessionId)
            BesideLedger.shared.set(true, owner: key.navigator, environmentId: key.environmentId, sessionId: key.sessionId, holder: ObjectIdentifier(self))
            registered = key
            registeredNavigator = navigator
        }
        let joining = slot.pane != nil || left != nil ? navigator : nil
        let tell = BesideRules.navigatorsToTell(leaving: left.map(ObjectIdentifier.init), joining: joining.map(ObjectIdentifier.init))
        for target in [left, joining].compactMap({ $0 }) where tell.contains(ObjectIdentifier(target)) {
            target.itemsMoved()
            if left === joining { break }
        }
    }

    /// Takes back this screen's registration, under the keys it was made with; answers the navigator it was made in, so
    /// the caller tells it.
    @discardableResult
    private func withdraw() -> ShellNavigator? {
        guard let old = registered else { return nil }
        BesideLedger.shared.set(false, owner: old.navigator, environmentId: old.environmentId, sessionId: old.sessionId, holder: ObjectIdentifier(self))
        registered = nil
        let previous = registeredNavigator
        registeredNavigator = nil
        return previous
    }
}

/// Which thread screens hold a pane open, per navigator: what `ShellNavigator.beside` reads, without observing.
@MainActor
final class BesideLedger {
    static let shared = BesideLedger()
    private var ledger = BesideRules.Ledger()

    /// `owner` the navigator, `holder` the screen's own `BesideState`: identities, so two screens of one thread say only
    /// for themselves.
    func set(_ open: Bool, owner: ObjectIdentifier, environmentId: String, sessionId: String, holder: ObjectIdentifier) {
        ledger.set(open, owner: owner, environmentId: environmentId, sessionId: sessionId, holder: holder)
    }

    func isOpen(navigator: ShellNavigator, environmentId: String, sessionId: String) -> Bool {
        ledger.isOpen(owner: ObjectIdentifier(navigator), environmentId: environmentId, sessionId: sessionId)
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

    /// The pager under the dock in two panes (or with a pane over its lone page): its own bottom edge effect would lie
    /// over every page, a hero's paper and page count included, so on an iPad it is hidden there; each chat page keeps
    /// its transcript's own (`scrollEdgeEffectHidden(false)` on the page). A phone's pager is master's.
    @ViewBuilder
    func besidePagerEdge(hidden: Bool) -> some View {
        if DeskDevice.pad { scrollEdgeEffectHidden(hidden, for: .bottom) } else { self }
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
    @Environment(ShellNavigator.self) private var navigator: ShellNavigator?

    func body(content: Content) -> some View {
        content
            // In the desk an edit row opens through the one action (`BesideState.open`); elsewhere it keeps its link.
            .environment(\.diffOpener, frame.isDesk ? beside : nil)
            // The open diff pushed: no room, or the pane a shrink turned into it, drawing the pane's own model.
            .navigationDestination(item: Binding(get: { beside.slot.pushed }, set: { if $0 == nil { beside.popped() } })) { open in
                // ⌘[ pops this push before the sidebar or any stack (Desk/DeskCommands.swift `deskBack`). In the desk its own
                // panel stands beside it (`DeskPushedDiff`), so the sides do not change under the push; a pick there
                // replaces the diff in this same push at every width (`BesideState.replacePushed`).
                DeskPushedDiff(client: open.model.client, sessionId: open.diff.route.sessionId, card: open.diff.route.card, pick: { seq in
                    guard let source = open.model.client, let next = EditPush.file(of: seq, client: source, sessionId: open.diff.route.sessionId) else { return }
                    beside.replacePushed(next)
                }) {
                    DiffModelScreen(model: open.model)
                        .id(ObjectIdentifier(open.model))
                }
                    .sidebarButtonPage()
                    .deskBack { beside.popped() }
            }
            // An agent's Changes over this thread (AgentDetailScreen): the diff from the host it names, never another;
            // a host no longer paired says so.
            .navigationDestination(for: EditPush.self) { push in
                Group {
                    if let named = registry.client(push.environmentId) {
                        // The root's panel beside it too; a pick of another file replaces this push with no slide.
                        DeskPushedDiff(client: named, sessionId: push.route.sessionId, card: push.route.card, pick: { seq in
                            guard let navigator, let next = EditPush.file(of: seq, client: named, sessionId: push.route.sessionId) else { return }
                            var still = Transaction()
                            still.disablesAnimations = true
                            withTransaction(still) {
                                navigator.detailStack.removeLast()
                                navigator.detailStack.append(next)
                            }
                        }) {
                            // The desk's bar (title leading, the Panel button last) over its own model; a phone never
                            // comes here, and the master screen stays as it is.
                            DiffModelScreen(model: DiffLoad(client: named, route: push.route))
                        }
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

/// A diff pushed over its thread in the desk, as an agent's detail is: a panel stands beside it, its own (`PushedChanges`):
/// one Changes section of the diff's source thread with this file kept in it and chosen, and its own offer, so the desk's
/// sides stay as the thread had them (`BesideRules.pushedDiffOffersPanel`; his panel toggle and a guest list still rule
/// what shows). The thread under it keeps its own panel's section and pick. A pick of another file replaces this diff
/// (`pick`). The Panel button stands in its bar. Off the desk `PanelBeside` draws and offers nothing.
private struct DeskPushedDiff<Page: View>: View {
    let client: EnvironmentClient?
    let sessionId: String
    let card: ChangeCard
    let pick: (Int) -> Void
    @ViewBuilder let page: Page
    @Environment(\.shellFrame) private var frame

    var body: some View {
        if let client {
            let root = client.session(sessionId)?.cwd
            let path = BesideRules.chosenFile(path: card.path, root: root) ?? card.path
            let active = ThreadChanges.File(path: path, additions: card.adds, deletions: card.dels, seq: card.edits.last?.seq ?? 0)
            PanelBeside(client: client, sessionId: sessionId,
                        pushed: PushedChanges(client: client, sessionId: sessionId, active: active, pick: BesideRules.pushedDiffOffersPanel(frame: frame) ? pick : nil)) {
                page
                    #if DEBUG
                    // The proof's evidence from the pushed page itself, once it has drawn.
                    .modifier(BesidePushedNote(desk: frame.isDesk, diff: "\(sessionId)|\(path)"))
                    #endif
            }
                .toolbar {
                    if PanelBar.showsPanel(frame: frame) {
                        ToolbarSpacer(.fixed, placement: .topBarTrailing)
                        ToolbarItem(placement: .topBarTrailing) {
                            PanelButton(client: client, sessionId: sessionId)
                        }
                    }
                }
        } else {
            page
        }
    }
}

/// A pushed diff's own panel: the diff's source thread and its host, the file the diff shows, and the pick that replaces
/// the push (nil off the desk).
struct PushedChanges {
    let client: EnvironmentClient
    let sessionId: String
    let active: ThreadChanges.File
    let pick: ((Int) -> Void)?
}

/// The pushed diff's own offer: the page on top offers a panel (`PanelOffers`, the newest screen speaks), and withdraws it
/// after the screen that comes back has said its own. The root's visit, seed and pick are never touched.
struct PushedPanelOffer: View {
    @Environment(DeskState.self) private var desk: DeskState?
    @State private var owner = PanelStore.shared.owner()

    var body: some View {
        Color.clear
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .onAppear {
                let offered = PanelStore.shared.offer(owner, BesideRules.pushedDiffOffersPanel(frame: .desk))
                if let desk, desk.panelOffered != offered { desk.panelOffered = offered }
            }
            .onDisappear {
                let owner = owner, desk = desk
                Task { @MainActor in
                    await Task.yield()
                    let offered = PanelStore.shared.withdraw(owner)
                    if let desk, desk.panelOffered != offered { desk.panelOffered = offered }
                }
            }
    }
}

/// The pushed diff's panel: the panel's head with Changes alone, and the source's files with the diff's own kept in and
/// chosen (`BesideRules.pushedFiles`); on the panel's ground, the panel's width, its hairline.
struct PushedChangesPanel: View {
    let pushed: PushedChanges
    @State private var slot = PanelSlot(chosen: .changes)

    var body: some View {
        let held = pushed.client.thread(pushed.sessionId)
        VStack(spacing: 0) {
            PanelHead(client: pushed.client, rootSessionId: pushed.sessionId, notes: nil, sections: [.changes], shown: .changes) { _ in }
            PanelChanges(client: pushed.client, rootSessionId: pushed.sessionId, slot: slot, reads: false)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        .frame(width: Desk.panel)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(PanelGround.color.ignoresSafeArea(.container, edges: .bottom))
        .overlay(alignment: .leading) {
            Hairline(axis: .vertical)
                .ignoresSafeArea(.container, edges: .bottom)
        }
        .environment(\.panelOpenEdit, pushed.pick)
        .environment(\.panelChosenFile, pushed.active.path)
        .environment(\.columnGround, .sidebar)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Panel")
        // The source's files as they stand when it shows and when its fold lands; never per streamed row.
        .onChange(of: "\(pushed.active.path)|\(held?.flags.isLoading ?? true)|\(held?.flags.hasRows ?? false)", initial: true) {
            let fold = pushed.client.thread(pushed.sessionId)?.value.fold ?? ThreadState().fold
            let files = BesideRules.pushedFiles(ThreadChanges.files(in: fold, root: pushed.client.session(pushed.sessionId)?.cwd), active: pushed.active)
            if slot.changes != files { slot.changes = files }
        }
        #if DEBUG
        .modifier(PushedPanelNote())
        #endif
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

/// The bottom edge effect of the UIKit scroll views a view holds (PDFKit's page scroller, a web view's), hidden in a
/// column beside the chat (`\.besideColumn`): the dock's soft edge is the chat's alone. A few levels down at most, where
/// those views keep their scroller.
@MainActor
func hidesFootEdge(_ view: UIView, _ hidden: Bool, depth: Int = 3) {
    if let scroll = view as? UIScrollView { scroll.bottomEdgeEffect.isHidden = hidden }
    guard depth > 0 else { return }
    for child in view.subviews { hidesFootEdge(child, hidden, depth: depth - 1) }
}

#if DEBUG
/// The proof's evidence while the open diff is the push (the window had no room), from the pushed page itself once it has
/// drawn: `beside` = `pushed`, and `pushed.diff` = `<thread>|<file>` (the diff's thread and its file as the panel spells
/// it). One owner of its own, so the thread screen under it, releasing its notes as it leaves, never clears them.
private struct BesidePushedNote: ViewModifier {
    let desk: Bool
    let diff: String
    private static let owner = UUID()

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: Bool.self) { $0.size.width > 0 && $0.size.height > 0 } action: { drawn in
                guard desk, drawn else { return }
                PadOwnedNotes.note("beside", "pushed", owner: Self.owner)
                PadOwnedNotes.note("pushed.diff", diff, owner: Self.owner)
            }
            .onDisappear {
                PadOwnedNotes.release("beside", owner: Self.owner)
                PadOwnedNotes.release("pushed.diff", owner: Self.owner)
            }
    }
}

/// `pushed.panel` = `changes` once the pushed diff's own panel has drawn, and the panel's own notes as the root's panel
/// writes them (`panel.section`, `panel.sections`: Changes, its one section); gone with it.
private struct PushedPanelNote: ViewModifier {
    private static let owner = UUID()

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: Bool.self) { $0.size.width > 0 } action: { drawn in
                guard drawn else { return }
                PadOwnedNotes.note("pushed.panel", "changes", owner: Self.owner)
                // Owned, so the thread's own panel under the push, emptied as its screen leaves, cannot say none.
                PadOwnedNotes.note("panel.section", PanelSection.changes.rawValue, owner: Self.owner)
                PadOwnedNotes.note("panel.sections", PanelSection.changes.rawValue, owner: Self.owner)
            }
            .onDisappear {
                for key in ["pushed.panel", "panel.section", "panel.sections"] { PadOwnedNotes.release(key, owner: Self.owner) }
            }
    }
}
#endif

#if DEBUG
/// The pad proof's `TC_TEST_BESIDE` launch, one owner for the whole run: the thread the launch route opened (`target`,
/// `<host>:<thread>`, recorded by the root as it opens it), the clock of time its screen stands on screen
/// (`BesideRules.HookClock`) and whether the hook is done. A screen of another thread never acts.
@MainActor @Observable
final class BesideLaunch {
    static let shared = BesideLaunch()

    /// The thread the launch route opened.
    var target: String?
    private(set) var done = false
    private(set) var clock = BesideRules.HookClock()

    /// The hook is still to decide: the `beside` note reads `pending` until it has.
    var waiting: Bool { TestHooks.beside != nil && !done }

    func shown(_ on: Bool) {
        clock.shown(on, at: ProcessInfo.processInfo.systemUptime)
    }

    func finish() {
        done = true
        shown(false)
    }
}

extension View {
    /// The pad proof's Beside launch hook, on an iPad alone and only when the proof asks for it: a phone and the Duo have
    /// none of its state, its callbacks or its deadline, even in DEBUG.
    @ViewBuilder
    func besideLaunchHook(client: EnvironmentClient, sessionId: String, performsLaunchAction: Bool, visible: Bool, frame: ShellFrame,
                          open: @escaping (_ path: String, _ tool: ToolItem) -> Bool, select: @escaping (String) -> Void) -> some View {
        if DeskDevice.pad, TestHooks.beside != nil {
            modifier(BesideLaunchHook(client: client, sessionId: sessionId, performsLaunchAction: performsLaunchAction, visible: visible,
                                      frame: frame, open: open, select: select))
        } else {
            self
        }
    }
}

/// The hook on its screen: eligible only while this screen is the launch's target (`BesideRules.isLaunchTarget`); it
/// holds, re-tried at each change of the transcript or of the asked item, until the edits or that item exist; the
/// owner's clock runs only while the target shows (paused at disappearance and at loss of eligibility), and one
/// scheduled check at the deadline gives it up, rechecking that the target still shows.
private struct BesideLaunchHook: ViewModifier {
    let client: EnvironmentClient
    let sessionId: String
    let performsLaunchAction: Bool
    let visible: Bool
    let frame: ShellFrame
    let open: (_ path: String, _ tool: ToolItem) -> Bool
    let select: (String) -> Void
    @Environment(DeskState.self) private var desk: DeskState?
    @Environment(ShellNavigator.self) private var navigator: ShellNavigator?
    @State private var wasEligible = false

    private var me: String { "\(client.environment.id):\(sessionId)" }

    private var eligible: Bool {
        let owner = BesideLaunch.shared
        guard !owner.done, frame.isDesk, let navigator else { return false }
        let route = navigator.detailRoot.flatMap { ShellPaths.thread(of: $0) }.map { "\($0.environmentId):\($0.sessionId)" }
        return BesideRules.isLaunchTarget(performsLaunchAction: performsLaunchAction, tabFocused: navigator.focused, onScreen: visible,
                                          pushedOver: !navigator.detailStack.isEmpty, routeThread: route, launchThread: owner.target, thread: me)
    }

    private var asked: CanvasItem? {
        BesideRules.pickItem(client.work.canvas.items(sessionId), want: TestHooks.item, kind: { $0.kind.rawValue }, title: { $0.title })
    }

    func body(content: Content) -> some View {
        let eligible = eligible
        // Tracked only while eligible: the transcript's state and the asked item, so the hook re-tries as they land. The
        // row count too: a relaunch opens the thread from its cache with the tail alone at the final seq, and the older
        // rows (the edits) fill in under it with neither the seq nor the loading flag moving.
        let state = eligible ? client.thread(sessionId)?.state : nil
        let key = eligible ? "\(desk?.frame.rawValue ?? "")|\(desk?.width ?? 0)|\(state?.fold.lastSeq ?? -1)|\(state?.fold.items.count ?? -1)|\(state?.isLoading ?? true)|\(asked?.id ?? "")" : ""
        content
            .onChange(of: eligible, initial: true) { _, now in
                wasEligible = now
                BesideLaunch.shared.shown(now)
            }
            // Paused at disappearance, whatever update the covered screen gets or not.
            .onDisappear { if wasEligible { BesideLaunch.shared.shown(false) } }
            .onAppear { if eligible { BesideLaunch.shared.shown(true) } }
            .onChange(of: key, initial: true) { act(eligible) }
            .task(id: eligible ? (BesideLaunch.shared.clock.shownSince ?? -2) : -1) {
                let owner = BesideLaunch.shared
                guard eligible, let wait = owner.clock.remaining(at: ProcessInfo.processInfo.systemUptime) else { return }
                try? await Task.sleep(for: .seconds(wait + 0.05))
                // At the deadline: still shown (no pause since) and spent; else the clock waits for the next showing.
                guard !Task.isCancelled, !owner.done, owner.clock.shownSince != nil,
                      owner.clock.expired(at: ProcessInfo.processInfo.systemUptime) else { return }
                owner.finish()
            }
    }

    private func act(_ eligible: Bool) {
        let owner = BesideLaunch.shared
        guard eligible, let word = TestHooks.beside, let desk, desk.frame == frame, desk.width > 0 else { return }
        guard !owner.clock.expired(at: ProcessInfo.processInfo.systemUptime) else {
            owner.finish()
            return
        }
        if word == "diff", let tool = client.thread(sessionId)?.value.fold.items.lazy.compactMap({ entry -> ToolItem? in
            guard case .tool(let tool) = entry.item, Board.editPath(tool) != nil else { return nil }
            return tool
        }).first, let path = Board.editPath(tool) {
            // Through the one action a tap takes; done once the diff is open, beside or pushed.
            if open(path, tool) { owner.finish() }
        } else if word == "file", let asked {
            // The item the row asks for, by the picker ItemPage uses; spent only once it is there.
            select(asked.id)
            owner.finish()
        }
    }
}
#endif
