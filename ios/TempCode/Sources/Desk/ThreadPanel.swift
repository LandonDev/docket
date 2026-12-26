import SwiftUI
import TempCodeClient

// The desk's right panel (docs/IOS-DESIGN.md "iPad", "The panel"): the thread screen's own trailing column,
// outside the thread's geometry and dock, so the thread reads a narrower width and re-poses itself, the composer
// and the working strip stay under the chat, and the bar spans both (the spike's §4: the column as the thread's
// HStack sibling held the draft, the focus, the reader's place and every row through open, shut and a turn).
// `PanelBeside` places it and moves it; `ThreadPanel` draws it; `PanelButton` is the bar's way to it. The rules
// are the client package's `PanelSections`, `PanelBar`, `PanelCue`, `PanelSlide`.

/// The panel's ground: the sidebar's (`Surface.sidebar`, the desktop's `--sidebar`), the column's one ground from
/// its head to its foot. A chosen thing on it (the head's section, a chosen agent, the pressed Panel button) takes
/// the fill the palette makes for a chosen row on that ground (`Surface.groupSelected`, `--sidebar-group-selected`).
enum PanelGround {
    static let color = Surface.sidebar
}

/// The head's glyph for each section, from the kit's `Icon` set: the desktop names its glyph (`PanelSection.glyph`),
/// and the panel draws the one the matching bar button or row draws. One table.
enum PanelGlyph {
    static func icon(_ section: PanelSection) -> Icon {
        switch section.glyph {
        case "Users": .person2 // the bar's Agents button
        case "Outbox": .arrowUturnBackwardCircle // More's Results
        case "GitCompare": .pencilLine // an edit row
        case "StickyNote": .noteText // the bar's Notes button
        default: .circle
        }
    }

    /// The Panel button: the trailing column, the mirror of the sidebar button's `.sidebarLeading`.
    static let panel: Icon = .tcSidebarTrailing
}

/// The right panel's column for a root thread: the head and the chosen section. 320 pt wide, to the window's foot.
/// The thread screen and an agent's detail (its root's panel) place it, through `PanelBeside`. `chosenAgent` is the
/// agent whose detail fills the thread's column, if one does; `notes` is the root's notes editor, held by the screen
/// for its whole life, so a draft outlives the column (a resize out of the desk and back).
struct ThreadPanel: View {
    let client: EnvironmentClient
    let rootSessionId: String
    var chosenAgent: String? = nil
    var notes: NotesEditor? = nil

    init(client: EnvironmentClient, rootSessionId: String, chosenAgent: String? = nil, notes: NotesEditor? = nil) {
        self.client = client
        self.rootSessionId = rootSessionId
        self.chosenAgent = chosenAgent
        self.notes = notes
    }

    var body: some View {
        let _ = PerfCounters.bump(.panelBody)
        let thread = PanelStore.Thread(client, rootSessionId)
        let slot = PanelStore.shared.slot(thread)
        // What the head's buttons say is what shows: an agent's detail seeds Agents as it enters (`PanelWatch`), and
        // a press on another section shows that one.
        let shown = slot.section
        VStack(spacing: 0) {
            PanelHead(client: client, rootSessionId: rootSessionId, notes: notes, sections: slot.sections, shown: shown) { section in
                PanelStore.shared.choose(section, for: thread)
            }
            section(shown, slot: slot)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        .frame(width: Desk.panel)
        .frame(maxHeight: .infinity, alignment: .top)
        // Its own ground to the window's foot; its scrolls keep their own safe areas. The keyboard is not ignored:
        // the column stops at it, and Notes with it.
        .background(PanelGround.color.ignoresSafeArea(.container, edges: .bottom))
        .overlay(alignment: .leading) {
            Hairline(axis: .vertical)
                .ignoresSafeArea(.container, edges: .bottom)
        }
        // An agent's route resolves at the detail stack's root (Shell/ShellSplit.swift), which no resize removes.
        .environment(\.markdownScope, MarkdownScope(environmentId: client.environment.id, sessionId: rootSessionId))
        .opensLinks(client: client, sessionId: rootSessionId)
        // Everything inside stands on the sidebar's ground: the kit's rows, headers and empty states draw for it.
        .environment(\.columnGround, .sidebar)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Panel")
        #if DEBUG
        .onChange(of: shown?.rawValue ?? "none", initial: true) { _, now in PadOwnedNotes.noteUnder("panel.section", now) }
        .onChange(of: slot.sections.map(\.rawValue).joined(separator: ","), initial: true) { _, now in PadOwnedNotes.noteUnder("panel.sections", now) }
        .layoutProbeFrame("panel.frame")
        #endif
    }

    /// The chosen section, built when it is first shown; each reads its own slice.
    @ViewBuilder
    private func section(_ section: PanelSection?, slot: PanelSlot) -> some View {
        switch section {
        case .agents?:
            PanelAgents(client: client, rootSessionId: rootSessionId, chosenAgent: chosenAgent)
        case .results?:
            PanelResults(client: client, sessionId: rootSessionId)
        case .changes?:
            PanelChanges(client: client, rootSessionId: rootSessionId, slot: slot)
        case .notes?:
            if let notes {
                PanelNotes(client: client, rootSessionId: rootSessionId, editor: notes)
            }
        case nil:
            Color.clear
        }
    }
}

/// The 44 pt head: one glyph button a listed section, the chosen one on the kit's selected fill, then the chosen
/// section's name as text; Notes' own controls at the trailing end while Notes is shown. No second header follows.
struct PanelHead: View {
    let client: EnvironmentClient
    let rootSessionId: String
    let notes: NotesEditor?
    let sections: [PanelSection]
    let shown: PanelSection?
    let pick: (PanelSection) -> Void

    var body: some View {
        HStack(spacing: 0) {
            ForEach(sections, id: \.self) { section in
                DeskToggleGlyph(PanelGlyph.icon(section), on: section == shown, label: section.title) { pick(section) }
                    .accessibilityIdentifier("panel-\(section.rawValue)")
            }
            if let shown {
                Text(shown.title)
                    .textStep(.title, weight: .semibold)
                    .lineLimit(1)
                    .padding(.leading, Layout.tagGap)
                    // The chosen button already says it to VoiceOver.
                    .accessibilityHidden(true)
            }
            Spacer(minLength: 0)
            if shown == .notes, let notes {
                PanelNotesActions(client: client, rootSessionId: rootSessionId, editor: notes)
            }
        }
        // The first glyph's ink on the rows' 16 pt edge.
        .padding(.leading, Layout.textEdge - (Layout.hitTarget - GlyphMetrics.row) / 2)
        // 44 pt, and taller when the section's name grows at a large text size.
        .frame(minHeight: Layout.rowHeight)
        .animation(nil, value: shown)
    }
}

/// The bar's Panel button, at its trailing edge apart from the group: pressed while the panel shows, the
/// needs-you dot while it is shut and an agent of the root waits on any host. In the desk alone
/// (`PanelBar.showsPanel`). It finds the root itself, so the screen's body looks nothing up.
struct PanelButton: View {
    let client: EnvironmentClient
    let sessionId: String
    @Environment(DeskState.self) private var desk: DeskState?
    @Environment(AppModel.self) private var app

    var body: some View {
        let shown = desk?.panelShown ?? false
        let home = PanelHome.root(of: sessionId, client: client, registry: app.registry)
        let waiting = PanelFleetRead.waiting(of: home.session, client: PanelHome.client(home, fallback: client, registry: app.registry), registry: app.registry)
        let dot = PanelSections.needsYouDot(panelShown: shown, agentsWaiting: waiting)
        // Pressed and named from what is on screen: with a docked guest in its place the panel is not shown, the button
        // says Show Panel, and its press brings the panel back (`DeskSides.pressPanel`).
        DeskToggleGlyph(PanelGlyph.panel, on: shown, label: PanelButtonWords.label(shown: shown, agentWaits: dot), size: .large, dot: dot) {
            desk?.pressPanel()
        }
        .accessibilityIdentifier("thread-panel")
        // ⇧⌘R does what this button does while it shows: on a plain chat it opens Notes for the visit
        // (`DeskState.pressPanel`), with no motion (Desk/DeskCommands.swift).
        .deskPanelKey { desk?.pressPanel(byKey: true) }
    }
}

/// The thread's column beside its panel, and the panel's move. The thread is the first child of one row at every
/// width, so a crossing in or out of the desk, and every open and shut, keeps its identity: the draft, the focus, the
/// reader's row and the pager's page. Closed (the phone, the Duo, the split, a desk with the panel shut) the row
/// forwards the thread's own size and place exactly (`PanelRow`), its slot zero wide and nothing mounted in it.
/// By a press the thread takes its new width at once (one reflow) and the panel moves by offset and opacity
/// (`PanelSlide`); by a key nothing moves; under Reduce Motion it fades. Its width never animates.
///
/// It finds the screen's root in a leaf (`PanelHomeReader`) and keys the panel and its watch by host, root and client
/// object. The root's notes editor is held for the screen's life: by the thread screen's own keeper, which its Notes
/// sheet shares (`notes`), else by one of its own.
struct PanelBeside<Thread: View>: View {
    let client: EnvironmentClient
    /// The screen's own thread: a root, or a subagent whose panel is its root's.
    let sessionId: String
    /// The screen's notes keeper, shared with its Notes sheet; nil: the panel keeps its own.
    var notes: PanelNotesKeeper? = nil
    /// Beside: a diff pushed over its thread draws a panel of its own (its Changes, its file chosen) and makes its own
    /// offer, never the root's sections, seed or pick (Desk/DiffBeside.swift `PushedChanges`); nil for every other screen.
    var pushed: PushedChanges? = nil
    @ViewBuilder let thread: Thread
    @Environment(DeskState.self) private var desk: DeskState?
    @Environment(\.shellFrame) private var frame
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var slide = PanelSlide(open: false, settled: false)
    @State private var mounted = false
    @State private var painted = false
    /// The root, its key and its host's client, once the leaf has found them (desk only).
    @State private var found: PanelHomeFound?
    @State private var ownNotes = PanelNotesKeeper()

    var body: some View {
        let keeper = notes ?? ownNotes
        let wanted = frame.isDesk && (desk?.panelShown ?? false)
        let home = found?.thread
        let rootClient = found?.client ?? client
        let chosenAgent = home.flatMap { $0.session == sessionId ? nil : sessionId }
        PanelRow(slot: slide.slot) {
            thread
            Color.clear
                .overlay(alignment: .leading) {
                    if mounted, pushed != nil || found != nil {
                        Group {
                            if let pushed {
                                PushedChangesPanel(pushed: pushed)
                            } else if let found, let home {
                                ThreadPanel(client: rootClient, rootSessionId: home.session, chosenAgent: chosenAgent, notes: keeper.editor(for: home, client: rootClient))
                                    .id(found.key)
                            }
                        }
                            .offset(x: slide.offset)
                            .opacity(slide.opacity)
                            // Leaving, it is drawn over the thread and takes no touch.
                            .allowsHitTesting(slide.open)
                            .transition(.asymmetric(insertion: .modifier(
                                active: PanelArrival(shift: slide.reduceMotion ? 0 : Desk.panel, opacity: 0),
                                identity: PanelArrival(shift: 0, opacity: 1)), removal: .identity))
                    }
                }
        }
        // The page's ground across the whole row, under the bar too: over the panel's column the bar showed the push's
        // own black in dark on a pushed page (an agent's detail, a pushed diff), where the root's thread painted it.
        .background {
            if frame.isDesk { Surface.background.ignoresSafeArea() }
        }
        .background {
            // The root and the facts, in the desk alone: outside it nothing is read and nothing is offered.
            if frame.isDesk {
                if pushed != nil {
                    // A pushed diff's own offer: the root's visit, seed and pick are the thread's, left as they were.
                    PushedPanelOffer()
                } else {
                    PanelHomeReader(client: client, sessionId: sessionId) { now in if found != now { found = now } }
                    if let found, let home {
                        PanelWatch(client: rootClient, thread: home, seed: chosenAgent == nil ? nil : .agents)
                            .id(found.key)
                    }
                }
            }
        }
        .onChange(of: wanted, initial: true) { _, now in move(now) }
        // The first paint in the desk moves nothing; outside it nothing is written at all.
        .task(id: frame.isDesk) {
            guard frame.isDesk, !painted else { return }
            await Task.yield()
            painted = true
        }
        #if DEBUG
        .onChange(of: wanted, initial: true) { _, now in
            guard frame.isDesk else { return }
            LayoutProbe.note("panel.shown", now ? "1" : "0")
            LayoutProbe.note("panel.width", now ? String(Int(Desk.panel)) : "0")
            if !now { PadOwnedNotes.noteUnder("panel.section", "none") }
        }
        .onDisappear {
            // A screen with no panel came in its place: once it has said its own, the notes say the panel is gone.
            let desk = desk
            Task { @MainActor in
                await Task.yield()
                guard let desk, desk.frame.isDesk, !desk.panelShown else { return }
                LayoutProbe.note("panel.shown", "0")
                LayoutProbe.note("panel.width", "0")
                PadOwnedNotes.noteUnder("panel.section", "none")
                LayoutProbe.note("panel.offered", desk.panelOffered ? "1" : "0")
                LayoutProbe.note("panel.wanted", desk.panelWanted ? "1" : "0")
            }
        }
        .onChange(of: desk?.panelOffered ?? false, initial: true) { _, now in
            guard frame.isDesk else { return }
            LayoutProbe.note("panel.offered", now ? "1" : "0")
        }
        .onChange(of: desk?.panelWanted ?? false, initial: true) { _, now in
            guard frame.isDesk else { return }
            LayoutProbe.note("panel.wanted", now ? "1" : "0")
        }
        #endif
    }

    private func move(_ open: Bool) {
        // Shut and never opened: nothing to write (the phone, the Duo, a split's every pass).
        guard open || mounted || slide.open else { return }
        let how = painted ? PanelSlide.move(byKey: desk?.lastPressByKey ?? false, reduceMotion: reduceMotion) : .still
        guard how != .still else {
            Motion.withoutAnimation {
                slide = PanelSlide(open: open, settled: open)
                mounted = open
            }
            return
        }
        let curve = Motion.curve(open ? MotionValues.easeOut : MotionValues.easeExit, PanelSlide.seconds(arriving: open))
        // The thread's width, at once: the transcript lays out once, never through a tween.
        Motion.withoutAnimation {
            slide.open = open
            slide.reduceMotion = how == .fade
        }
        if open {
            if mounted {
                // Leaving still: it turns back from where it is.
                withAnimation(curve) { slide.settled = true }
            } else {
                Motion.withoutAnimation { slide.settled = true }
                withAnimation(curve) { mounted = true }
            }
        } else {
            withAnimation(curve) {
                slide.settled = false
            } completion: {
                if !slide.open { Motion.withoutAnimation { mounted = false } }
            }
        }
    }
}

/// The thread and the panel's slot side by side. With an empty slot it is the thread alone: the thread's own size
/// for the row's, and the row's proposal handed to the thread untouched, so the closed case lays out as the thread
/// did before it had a row. Open, the thread is proposed the width less the slot, and the slot its 320 pt.
private struct PanelRow: SwiftUI.Layout {
    let slot: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let thread = subviews.first else { return .zero }
        guard slot > 0 else { return thread.sizeThatFits(proposal) }
        let size = thread.sizeThatFits(ProposedViewSize(width: proposal.width.map { max(0, $0 - slot) }, height: proposal.height))
        return CGSize(width: size.width + slot, height: size.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard let thread = subviews.first else { return }
        if slot > 0 {
            thread.place(at: bounds.origin, anchor: .topLeading, proposal: ProposedViewSize(width: max(0, bounds.width - slot), height: bounds.height))
        } else {
            thread.place(at: bounds.origin, anchor: .topLeading, proposal: proposal)
        }
        // The slot stands at the trailing edge; zero wide while closed, where a leaving panel is drawn from.
        if subviews.count > 1 {
            subviews[1].place(at: CGPoint(x: bounds.maxX - slot, y: bounds.minY), anchor: .topLeading, proposal: ProposedViewSize(width: slot, height: bounds.height))
        }
    }
}

/// The root's notes editor for a screen's whole life on an iPad (`NotesHandoff`): made the first time the panel or
/// the thread's Notes sheet asks, kept through the column's coming and going (a resize, a shut), so a typed draft or a
/// failed save is still there when it comes back. A sheet open as the window crosses into the desk and the panel share
/// it. Its saves go through a target the keeper can point elsewhere: when the registry replaces a host's client under
/// the same id, the same editor (its draft, its open edit) saves through the new client from then on.
@MainActor
final class PanelNotesKeeper {
    /// Where an editor's saves go: the keeper moves it to a new client on a re-pair.
    private final class SaveTarget {
        var client: EnvironmentClient
        init(_ client: EnvironmentClient) { self.client = client }
    }

    private var held: (thread: PanelStore.Thread, target: SaveTarget, editor: NotesEditor)?
    /// The panel has drawn the held editor.
    private var panelHeld = false

    /// The panel's editor for the root. Reads nothing of the editor's own state, so the layout that asks it never
    /// observes an edit starting or ending.
    func editor(for thread: PanelStore.Thread, client: EnvironmentClient) -> NotesEditor {
        let same = held?.thread == thread
        let editor = resolve(thread, client, NotesHandoff.forPanel(held: same, sameClient: same && held?.target.client === client))
        panelHeld = true
        return editor
    }

    /// The Notes sheet's editor, asked once as it opens (an action, not a body).
    func sheetEditor(for thread: PanelStore.Thread, client: EnvironmentClient) -> NotesEditor {
        let same = held?.thread == thread
        let busy = same && (held.map { $0.editor.editing || $0.editor.dirty } ?? false)
        let use = NotesHandoff.forSheet(held: same, sameClient: same && held?.target.client === client, busy: busy, panelHeld: panelHeld)
        let editor = resolve(thread, client, use)
        if use == .fresh { panelHeld = false }
        return editor
    }

    /// The registry replaced the thread's host client under the same id: the held editor saves through the new one.
    func retarget(_ thread: PanelStore.Thread, to client: EnvironmentClient) {
        guard let held, held.thread == thread, held.target.client !== client else { return }
        held.target.client = client
    }

    private func resolve(_ thread: PanelStore.Thread, _ client: EnvironmentClient, _ use: NotesHandoff.Use) -> NotesEditor {
        if let held, held.thread == thread {
            switch use {
            case .keep:
                return held.editor
            case .retarget:
                held.target.client = client
                return held.editor
            case .fresh:
                break
            }
        }
        let target = SaveTarget(client)
        let made = NotesEditor { try await target.client.saveNotes(thread.session, text: $0) }
        held = (thread, target, made)
        panelHeld = false
        return made
    }
}

extension View {
    /// The panel beside a thread screen or an agent's detail, on an iPad alone (`DeskDevice.pad`, fixed at launch): there
    /// the wrapper stands at every width, so a crossing of the desk's width keeps the thread's identity; on a phone and the
    /// Duo the screen is exactly what it was, with nothing around it.
    @ViewBuilder
    func panelBeside(client: EnvironmentClient, sessionId: String, notes: PanelNotesKeeper? = nil) -> some View {
        if DeskDevice.pad {
            PanelBeside(client: client, sessionId: sessionId, notes: notes) { self }
        } else {
            self
        }
    }
}

/// The panel's way in: from its full width past the trailing edge (none under Reduce Motion), from clear.
private struct PanelArrival: ViewModifier {
    let shift: CGFloat
    let opacity: Double

    func body(content: Content) -> some View {
        content.offset(x: shift).opacity(opacity)
    }
}
