import SwiftUI
import TempCodeClient
import TempCodeContract

/// The project shell's thread strip, the desktop's title-bar strip
/// (ThreadHeaderStrip.tsx) at the shell's top in every pose: a 40 pt live row
/// of the project's live roots in their saved order (`ThreadStripStore`), the
/// outside chip last, then New Thread outside the row's scroll. At regular
/// width the settled roots are a 32 pt shelf row under it, drawn only while it
/// holds a chip; at compact width they are the Recent menu at the live row's
/// end, freshest first, with the archived lists at its foot, and the thread
/// on screen keeps a chip at the live row's end when it is settled
/// (`StripModel.compact`). The rules are the
/// client package's `ThreadStrip` and `StripChip.look`; this file draws them.
///
/// Docked chrome inside the content: the background with a hairline under it,
/// no shadow and no glass. A chip's tap selects its thread in the shell at
/// once; nothing in a row moves (a chip is a switch used tens of times a day).
/// The shelf folds in and out on the layout spring.
struct ThreadStripView: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    @Environment(NewThreadPresenter.self) private var presenter
    @Environment(\.shellPose) private var pose
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// At accessibility sizes the row shows one whole chip at a time (`WholeChips`).
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The shell's kept scope: the strip reads its chips as drawn and the
    /// scope's summary, never the hosts' sessions (`KeptScope`).
    let kept: KeptScope
    let key: String
    /// The thread on screen, "<environment>:<session>".
    let thread: String?
    @State private var width: CGFloat = 0
    /// Where each chip sits in its row's visible width, and each row's width, kept without drawing anything again:
    /// read only to decide whether the picked chip needs a scroll at all.
    @State private var seen = ChipsSeen()
    @ScaledMetric(relativeTo: .footnote) private var rowHeight = StripMetrics.row
    @ScaledMetric(relativeTo: .caption) private var shelfHeight = StripMetrics.shelfRow

    var body: some View {
        let _ = PerfCounters.bump(.threadStripBody)
        let registry = self.model.registry
        if let summary = kept.summary(key: key, thread: thread, registry: registry), let model = kept.strip(key: key, thread: thread, registry: registry) {
            if DeskDevice.pad {
                // The iPad's desk holds the shelf row where the project had one (`DeskShelfHold`); its state is that
                // child's, so a phone's and the Duo's strip is the tree it was.
                DeskShelfHold(project: key, split: pose.isSplit, shelf: !model.shelf.isEmpty, answered: StripShelfStore.answered(registry)) { desk, held in
                    strip(summary: summary, model: model, desk: desk, held: held)
                }
            } else {
                strip(summary: summary, model: model, desk: false, held: false)
            }
        }
    }

    /// The live row, New Thread and the Recent menu, then the shelf row while `ThreadStripRules.shelfRow` says.
    private func strip(summary: KeptScope.Summary, model: StripModel, desk: Bool, held: Bool) -> some View {
        let strip = pose.isSplit ? model : model.compact
        let shelfShown = ThreadStripRules.shelfRow(split: pose.isSplit, desk: desk, shelf: !strip.shelf.isEmpty, held: held)
        return VStack(spacing: 0) {
            HStack(spacing: 0) {
                if !strip.leadsWithNewThread {
                    // The scroller ends 8 pt before the fixed buttons, and its 16 pt fade (`EdgeFade`) runs out
                    // there: a neighbouring chip fades into the ground instead of being cut against a button.
                    chipRow(strip.live, onShelf: false, scopeKey: summary.key)
                        .padding(.trailing, Layout.textEdge / 2)
                }
                newThread(words: strip.leadsWithNewThread, lead: summary.lead)
                // Split, the shelf is its own row, so the menu holds the archive alone; it stays, or the
                // project's archived threads would have no way in on the open Duo.
                if ThreadStripRules.showsRecent(split: pose.isSplit, shelf: !strip.shelf.isEmpty, archived: !summary.archived.isEmpty) {
                    RecentMenu(archived: summary.archived, shelf: pose.isSplit ? [] : strip.shelf) { open($0, scopeKey: summary.key) }
                }
            }
            .frame(height: rowHeight)
            if shelfShown {
                chipRow(strip.shelf, onShelf: true, scopeKey: summary.key)
                    .frame(height: shelfHeight)
                    .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
            }
        }
        .clipped()
        .animation(reduceMotion ? Motion.fast : Motion.layout, value: shelfShown)
        .background(Surface.background)
        .overlay(alignment: .bottom) { Hairline() }
        // The drawn order is the order kept; the outside chip never is.
        .onChange(of: model.saveIds, initial: true) { ThreadStripStore.shared.save(summary.key, model: model) }
        // The iPad's Next, Previous and Thread 1 to 8 move through these chips as a tap does (Desk/DeskCommands.swift).
        .deskStripKeys(stripKeys(model, scopeKey: summary.key, lead: summary.lead))
    }

    private func chipRow(_ chips: [StripChip], onShelf: Bool, scopeKey: String) -> some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal) {
                HStack(spacing: StripMetrics.chipGap) {
                    ForEach(chips) { chip in
                        if chip.sending {
                            // A send in flight: the chip says so and waits for its thread.
                            StripChipView(chip: chip, onShelf: onShelf) {}
                                .id(chip.id)
                                .allowsHitTesting(false)
                                .modifier(OneChipWide(on: typeSize.isAccessibilitySize))
                        } else {
                            StripChipView(chip: chip, onShelf: onShelf) { open(chip, scopeKey: scopeKey) }
                                .id(chip.id)
                                .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(Self.rowSpace)) } action: { seen.frames[chip.id] = $0 }
                                // The thread's menu on a long press: the rows' own.
                                .modifier(ChipActions(chip: chip))
                                .modifier(OneChipWide(on: typeSize.isAccessibilitySize))
                        }
                    }
                }
                .scrollTargetLayout()
            }
            .modifier(WholeChips(on: typeSize.isAccessibilitySize))
            // The first chip's fill half the text edge in, so its glyph sits clear of the bar's back button; as the
            // scroll's own margin, a chip brought into view stops at it too, never under the edge.
            .contentMargins(.horizontal, Layout.textEdge / 2, for: .scrollContent)
            .scrollIndicators(.hidden)
            .mask { EdgeFade() }
            .coordinateSpace(.named(Self.rowSpace))
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { size in
                width = size
                seen.widths[onShelf] = size
            }
            // The selected chip (else a send in flight) into view on a change of selection, of the
            // chips (a restore paints them whole), or of the row's width (a fold); never animated.
            .onChange(of: scrollKey(chips), initial: true) {
                guard let target = StripModel.scrollTarget(chips) else { return }
                // A chip wholly in view stays where it is: his tap on a chip he can see never moves it from under
                // his finger. Only one partly or wholly out of view is brought in.
                if let frame = seen.frames[target], let row = seen.widths[onShelf], frame.minX >= 0, frame.maxX <= row { return }
                // A later chip comes to the leading margin whole: the chips before it go off the edge rather than
                // stay half shown there (m4's "r the spring LAN"). The first chip keeps the row at its start.
                let anchor: UnitPoint? = chips.first?.id == target ? nil : .leading
                Motion.withoutAnimation { proxy.scrollTo(target, anchor: anchor) }
            }
        }
    }

    /// The coordinate space of a chip row's visible width: a chip's frame in it says whether it is in view.
    private static let rowSpace = "thread-strip-row"

    /// New Thread after the live row, outside its scroll: the glyph, or the
    /// words while the row holds no chip.
    @ViewBuilder
    private func newThread(words: Bool, lead: StripScope.Lead?) -> some View {
        if let lead, let client = model.registry.client(lead.environmentId),
           let workspace = client.workspaces.first(where: { $0.id == lead.workspaceId }) {
            let project = lead.projectId.flatMap { id in client.projects.first { $0.id == id } }
            Button { presenter.compose(client, workspace, project) } label: {
                if words {
                    Label("New Thread", icon: .squareAndPencil)
                        .labelStyle(.titleAndIcon)
                        .transcriptType(TranscriptType.line, weight: .medium)
                        .padding(.horizontal, StripMetrics.chipPadding)
                } else {
                    Glyph(.squareAndPencil, size: .small)
                        .frame(width: TranscriptMetrics.hitArea)
                        .accessibilityLabel("New Thread")
                }
            }
            .frame(minHeight: TranscriptMetrics.hitArea)
            .contentShape(Rectangle())
            .buttonStyle(.pressableControl)
            .foregroundStyle(.secondary)
            // In words it leads the row where the first chip would sit.
            .padding(.leading, words ? Layout.textEdge / 2 : 0)
            .frame(maxWidth: words ? .infinity : nil, alignment: .leading)
        }
    }

    /// The strip as the keys walk it: its chips in the drawn order, live then shelf, a send in flight left out; its own
    /// New Thread for ⌘N.
    private func stripKeys(_ model: StripModel, scopeKey: String, lead: StripScope.Lead?) -> StripKeys {
        let chips = (model.live + model.shelf).filter { !$0.sending }
        let compose: (() -> Void)? = lead.flatMap { lead in
            guard let client = self.model.registry.client(lead.environmentId),
                  let workspace = client.workspaces.first(where: { $0.id == lead.workspaceId }) else { return nil }
            let project = lead.projectId.flatMap { id in client.projects.first { $0.id == id } }
            return { presenter.compose(client, workspace, project) }
        }
        return StripKeys(ids: chips.map(\.id), selected: chips.first(where: \.selected)?.id, open: { navigator.open(.project(key: scopeKey, thread: $0)) }, newThread: compose)
    }

    private func open(_ chip: StripChip, scopeKey: String) {
        navigator.open(.project(key: scopeKey, thread: chip.id))
    }

    private func scrollKey(_ chips: [StripChip]) -> String {
        "\(StripModel.scrollTarget(chips) ?? "")|\(chips.map(\.id).joined(separator: ","))|\(Int(width))"
    }
}

/// Compact width's shelf: the clock at the live row's end, a menu of the
/// settled roots freshest first, "Archived Threads" at its foot pushing the
/// archived list over the shell (one row per host copy that has any).
private struct RecentMenu: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    let archived: [HomeSections.ArchivedThreads]
    let shelf: [StripChip]
    let open: (StripChip) -> Void

    var body: some View {
        Menu {
            Section {
                ForEach(shelf) { chip in
                    Button { open(chip) } label: {
                        Label(chip.meta.title.isEmpty ? "Untitled" : chip.meta.title, icon: (chip.meta.threadType ?? .chat).icon)
                    }
                }
            }
            ForEach(archived) { copy in
                Button {
                    navigator.detailStack.append(Route.archivedThreads(environmentId: copy.environmentId, projectId: copy.projectId))
                } label: {
                    Label(label(copy, many: archived.count > 1), icon: .archivebox)
                }
            }
        } label: {
            Glyph(.clock, size: .small)
                .frame(width: TranscriptMetrics.hitArea, height: TranscriptMetrics.hitArea)
                .contentShape(Rectangle())
        }
        .foregroundStyle(.secondary)
        .accessibilityLabel("Recent Threads")
        .padding(.trailing, Layout.textEdge - (TranscriptMetrics.hitArea - StripMetrics.glyph) / 2)
    }

    private func label(_ copy: HomeSections.ArchivedThreads, many: Bool) -> String {
        guard many, let name = model.registry.client(copy.environmentId)?.environment.name else { return "Archived Threads" }
        return "Archived Threads on \(name)"
    }
}

/// The thread's context menu on its chip, when the client still lists it.
private struct ChipActions: ViewModifier {
    @Environment(AppModel.self) private var model
    let chip: StripChip

    func body(content: Content) -> some View {
        if let client = model.registry.client(chip.environmentId), let meta = client.session(chip.meta.id) {
            content.threadRowActions(client: client, meta: meta)
        } else {
            content
        }
    }
}

/// One chip (ThreadHeaderStrip.tsx `StripChip`). Live: 28 pt, 12 pt in, the
/// 14 pt glyph slot (the type glyph at rest, the status mark in its place),
/// the title 13/20, medium and primary while unread with the medium width
/// always held, "Master" muted when pinned, the host glyph with two or more
/// hosts, 224 pt at most. Shelf: 24 pt, 8 pt in, a 12 pt type glyph, the
/// title 12/16 to 160 pt, never a mark. Selected: the fill and the title in
/// primary. No motion: a selection lands at once.
private struct StripChipView: View {
    let chip: StripChip
    let onShelf: Bool
    let tap: () -> Void
    @ScaledMetric(relativeTo: .footnote) private var height = StripMetrics.chip
    @ScaledMetric(relativeTo: .caption) private var shelfHeight = StripMetrics.shelfChip
    /// The title's room in a 224 pt chip: less the padding, the slot and its gap.
    @ScaledMetric(relativeTo: .footnote) private var liveTitleMax = StripMetrics.chipMax - 2 * StripMetrics.chipPadding - StripMetrics.glyph - StripMetrics.glyphGap
    @ScaledMetric(relativeTo: .caption) private var shelfTitleMax = StripMetrics.shelfTitleMax
    @ScaledMetric(relativeTo: .footnote) private var glyphSlot = StripMetrics.glyph
    @ScaledMetric(relativeTo: .caption) private var shelfGlyphSlot = StripMetrics.shelfGlyph

    var body: some View {
        let look = chip.look(onShelf: onShelf)
        let type = onShelf ? TranscriptType.detail : TranscriptType.line
        let title = chip.meta.title.isEmpty ? "Untitled" : chip.meta.title
        Button(action: tap) {
            HStack(spacing: onShelf ? StripMetrics.shelfGlyphGap : StripMetrics.glyphGap) {
                glyph(look.glyph)
                // The medium copy, hidden, holds the width; the drawn title sits over it.
                Text(title)
                    .transcriptType(type, weight: look.widthWeight.font)
                    .lineLimit(1)
                    .hidden()
                    .overlay(alignment: .leading) {
                        Text(title)
                            .transcriptType(type, weight: look.titleWeight.font)
                            .foregroundStyle(chip.selected || look.medium ? .primary : .secondary)
                            .lineLimit(1)
                            .truncationMode(.tail)
                    }
                    .frame(maxWidth: onShelf ? shelfTitleMax : liveTitleMax, alignment: .leading)
                if look.master {
                    Text("Master")
                        .transcriptType(type)
                        .foregroundStyle(.secondary)
                        .fixedSize()
                }
                HostGlyph(environmentId: chip.environmentId)
            }
            .padding(.horizontal, onShelf ? StripMetrics.shelfPadding : StripMetrics.chipPadding)
            .frame(height: onShelf ? shelfHeight : height)
            .background(chip.selected ? Surface.muted : .clear, in: .rowCorner)
            .contentShape(.rowCorner)
        }
        .buttonStyle(.pressableControl)
        .accessibilityLabel(accessibilityLabel(title))
        .accessibilityAddTraits(chip.selected ? .isSelected : [])
    }

    @ViewBuilder
    private func glyph(_ glyph: StripGlyph) -> some View {
        let slot = onShelf ? shelfGlyphSlot : glyphSlot
        switch glyph {
        case .type(let type):
            Glyph(type.icon, size: .card)
                .foregroundStyle(type.tint)
                .frame(width: slot, height: slot)
                .accessibilityHidden(true)
        case .status(let state):
            CardMark(state: state, column: StripMetrics.glyph, dot: StripMetrics.dot, type: TranscriptType.line)
        }
    }

    private func accessibilityLabel(_ title: String) -> String {
        var parts = [title]
        if chip.meta.isMaster == true { parts.append("Master") }
        if case .status(let state) = chip.look(onShelf: onShelf).glyph, let word = StripChipView.word(state) { parts.append(word) }
        if chip.unseen { parts.append("Unread") }
        return parts.joined(separator: ", ")
    }

    private static func word(_ state: CardState) -> String? {
        switch state {
        case .working: "Working"
        case .watching: "Watching"
        case .waiting: "Needs you"
        case .failed: "Failed"
        case .queued: "Queued"
        case .planReady: "Plan ready"
        case .paused: "Paused"
        case .stopped: "Stopped"
        case .idle, .done: nil
        }
    }
}

/// The desktop's faded overflow: 16 pt of fade at both edges of the scroller.
/// A mask, so no chip draws a layer of its own; what it fades out shows the strip's ground.
private struct EdgeFade: View {
    var body: some View {
        HStack(spacing: 0) {
            LinearGradient(colors: [.clear, .black], startPoint: .leading, endPoint: .trailing).frame(width: Layout.textEdge)
            Color.black
            LinearGradient(colors: [.black, .clear], startPoint: .leading, endPoint: .trailing).frame(width: Layout.textEdge)
        }
    }
}

private extension StripTitleWeight {
    var font: TypeSpec.Weight {
        switch self {
        case .regular: .regular
        case .medium: .medium
        }
    }
}

/// The chips' places in their rows and the rows' widths, written as they move and read only on a change of the pick;
/// a class, so a write redraws nothing.
@MainActor
private final class ChipsSeen {
    var frames: [String: CGRect] = [:]
    var widths: [Bool: CGFloat] = [:]
}

/// At accessibility sizes a chip takes the row's whole visible width, so no
/// neighbour shows a fragment of a word beside it; the row still scrolls to
/// every chip (`WholeChips`).
private struct OneChipWide: ViewModifier {
    let on: Bool

    func body(content: Content) -> some View {
        if on {
            content.containerRelativeFrame(.horizontal, alignment: .leading) { length, _ in length - Layout.textEdge }
        } else {
            content
        }
    }
}

/// At accessibility sizes the row comes to rest on a whole chip.
private struct WholeChips: ViewModifier {
    let on: Bool

    func body(content: Content) -> some View {
        if on {
            content.scrollTargetBehavior(.viewAligned)
        } else {
            content
        }
    }
}

/// The iPad desk's `StripShelfMemory` for the app's one window, in memory with UserDefaults behind it. Not observed:
/// the strip reads it once a visit. Nothing here is reached off the iPad.
@MainActor
final class StripShelfStore {
    static let shared = StripShelfStore()

    private var memory: StripShelfMemory
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        memory = StripShelfMemory(data: defaults.data(forKey: StripShelfMemory.key))
    }

    func had(_ project: String) -> Bool { memory.had(project) }

    /// Every paired host has had a complete thread list this process (`completeLists`), so every host a project spans
    /// has supplied its roots: the one pass whose empty shelf may clear a remembered yes (`StripShelfVisit`).
    static func answered(_ registry: ClientRegistry) -> Bool {
        let hosts = registry.ordered
        return !hosts.isEmpty && hosts.allSatisfy { $0.completeLists > 0 }
    }

    /// A yes is written each desk visit that showed the shelf, so the project stays among the newest; a no only when held.
    func drew(_ project: String, shelf: Bool) {
        guard shelf || memory.had(project) else { return }
        memory.drew(project, shelf: shelf)
        defaults.set(memory.data(), forKey: StripShelfMemory.key)
    }
}

/// The iPad's strip around its shelf memory: the desk (`\.shellFrame`, split) and whether the row is held, handed to
/// the strip each pass. A visit (`StripShelfVisit`) is the project's: held reads the visit only when it is this
/// project's, else the memory, so a strip reused for another project never draws the last one's row. One callback
/// takes each pass in order: a new project ends the old visit (its `ending`) and begins its own, then the pass is
/// seen. Leaving ends the visit.
private struct DeskShelfHold<Content: View>: View {
    let project: String
    let split: Bool
    /// The uncollapsed model's shelf has a chip.
    let shelf: Bool
    /// Every paired host has answered with a complete list (`StripShelfStore.answered`).
    let answered: Bool
    @ViewBuilder let content: (_ desk: Bool, _ held: Bool) -> Content
    @Environment(\.shellFrame) private var frame
    @State private var visit: StripShelfVisit?

    private struct Pass: Equatable {
        var project: String
        var desk: Bool
        var shelf: Bool
        var answered: Bool
    }

    var body: some View {
        let desk = split && frame.isDesk
        content(desk, StripShelfVisit.held(visit, project: project) { StripShelfStore.shared.had(project) })
            .onChange(of: Pass(project: project, desk: desk, shelf: shelf, answered: answered), initial: true) { _, pass in take(pass) }
            .onDisappear {
                end()
                visit = nil
            }
    }

    private func take(_ pass: Pass) {
        if visit?.project != pass.project {
            end()
            visit = StripShelfVisit(project: pass.project, remembered: StripShelfStore.shared.had(pass.project))
        }
        if visit?.saw(desk: pass.desk, shelf: pass.shelf, answered: pass.answered) == true {
            StripShelfStore.shared.drew(pass.project, shelf: true)
        }
    }

    private func end() {
        guard let visit, let answer = visit.ending else { return }
        StripShelfStore.shared.drew(visit.project, shelf: answer)
    }
}
