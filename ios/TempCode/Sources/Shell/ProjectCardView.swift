import SwiftUI
import TempCodeClient
import TempCodeContract

/// A project on its workspace's screen, the desktop's project card
/// (`ProjectCardView` in chrome/WorkspaceSessions.tsx): one group (the card
/// with its hairline on a page, the group step with no edge on the sidebar),
/// the name and its last-active time with the project's menu, the branch
/// line, then the read-only lines of `ProjectCards.card` and the quiet count
/// line. A line opens its thread; anywhere else opens the project. A long
/// press holds the same menu as the ellipsis. The fill steps at once on a
/// press and never animates; nothing in it enters.
/// The card is drawn as list rows, one a piece (`CardPiece`: the head, each
/// line, the foot), that meet with no seam: each piece rounds and edges only
/// the sides the card has there. So a card of forty lines is forty small
/// cells the list recycles, a tick sizes one line and never the whole card,
/// and a piece whose own data did not move is not drawn again.
struct ProjectCardView: View {
    let card: ProjectCard
    var selected = false
    /// This card's needs-you cues by `ShellCues.key`, read for its needs-you and failed lines.
    var cues: [String: HomeModel.Cue] = [:]
    let slots: HomeSlots
    /// A Work project's card has no branch line: it has no branch (milestone 8 of the projects plan).
    var showsBranch = true
    let newThread: (EnvironmentClient, WorkspaceMeta, ProjectMeta?) -> Void
    @ScaledMetric(relativeTo: .caption) private var cardGap = CardMetrics.gap

    var body: some View {
        let pieces = CardPiece.pieces(card, showsBranch: showsBranch, cue: cue)
        // The host most of the card's lines run on: a line names its host only when it is another, so a card whose
        // lines all share one host names none.
        let host = ProjectCardHosts.common(card.lines.flatMap(\.cardThreads).map(\.environmentId), lead: card.project.environmentId)
        let placed = pieces.enumerated().map { CardPlaced(cardId: card.id, piece: $1, first: $0 == 0, last: $0 == pieces.count - 1) }
        ForEach(placed) { place in
            // List row traits stay outside `.equatable()`: SwiftUI's List drops `listRowInsets` and `tcRow()` behind EquatableView.
            CardPieceRow(
                piece: place.piece, cardId: card.id, project: card.project, first: place.first, last: place.last,
                selected: selected, cardHost: host, slots: slots, newThread: newThread
            )
            .equatable()
            // The card's gap above its head and below its last piece; none between its pieces.
            .listRowInsets(EdgeInsets(top: place.first ? cardGap / 2 : 0, leading: Layout.textEdge, bottom: place.last ? cardGap / 2 : 0, trailing: Layout.textEdge))
            .tcRow()
        }
    }

    /// The cues of this card's own lines, out of a screen's: what `ProjectCardView` takes.
    static func cues(_ card: ProjectCard, from all: [String: HomeModel.Cue]) -> [String: HomeModel.Cue] {
        guard !all.isEmpty else { return [:] }
        var out: [String: HomeModel.Cue] = [:]
        for line in card.lines {
            switch line {
            case .needsYou(let t), .failed(let t):
                let key = ShellCues.key(t.environmentId, t.meta.id)
                if let cue = all[key] { out[key] = cue }
            default: break
            }
        }
        return out
    }

    private func cue(_ line: ProjectCardLine) -> HomeModel.Cue? {
        switch line {
        case .needsYou(let t), .failed(let t): cues[ShellCues.key(t.environmentId, t.meta.id)]
        default: nil
        }
    }
}

/// One row of a project card: its head (the name line and the branch line), one of its lines, or its foot (the
/// "N more" line and the counts).
enum CardPiece: Hashable {
    case head(CardHead)
    case line(ProjectCardLine, cue: HomeModel.Cue?, first: Bool)
    case foot(hidden: Int, counts: [ProjectCardCount], afterLines: Bool)

    /// Stable within its card, so a line keeps its cell however the lines above it move.
    var id: String {
        switch self {
        case .head: "head"
        case .line(let line, _, _): "line|\(line.id)"
        case .foot: "foot"
        }
    }

    static func pieces(_ card: ProjectCard, showsBranch: Bool, cue: (ProjectCardLine) -> HomeModel.Cue?) -> [CardPiece] {
        var out: [CardPiece] = [.head(CardHead(card, showsBranch: showsBranch))]
        for (index, line) in card.lines.enumerated() {
            out.append(.line(line, cue: cue(line), first: index == 0))
        }
        if card.hidden > 0 || !card.counts.isEmpty {
            out.append(.foot(hidden: card.hidden, counts: card.counts, afterLines: !card.lines.isEmpty))
        }
        return out
    }
}

/// A piece in its card: its row's id (`<card>|<piece>`) and whether it opens or closes the card.
struct CardPlaced: Identifiable {
    let cardId: String
    let piece: CardPiece
    let first: Bool
    let last: Bool

    var id: String { "\(cardId)|\(piece.id)" }
}

/// What a card's head draws.
struct CardHead: Hashable {
    let name: String
    let latest: Int
    let branch: String?
    let mode: String
    let accessibilityLabel: String

    init(_ card: ProjectCard, showsBranch: Bool) {
        name = card.name
        latest = card.latest
        branch = showsBranch ? card.branch : nil
        mode = card.mode
        accessibilityLabel = card.accessibilityLabel
    }
}

/// One piece of a card as its own list row: the card's ground and hairline on the sides the card has here, the
/// press and the selected step in the piece's shape, the project's menu on a long press. Equal while its own
/// data is (the menu's closures are the screen's and do not change), so a push to another line draws nothing here.
private struct CardPieceRow: View, Equatable {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.columnGround) private var ground
    let piece: CardPiece
    let cardId: String
    let project: HomeProject
    let first: Bool
    let last: Bool
    let selected: Bool
    let cardHost: String
    let slots: HomeSlots
    let newThread: (EnvironmentClient, WorkspaceMeta, ProjectMeta?) -> Void
    @ScaledMetric(relativeTo: .caption) private var branchGap = CardMetrics.branchGap
    @ScaledMetric(relativeTo: .caption) private var linesGap = CardMetrics.linesGap

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.piece == rhs.piece && lhs.cardId == rhs.cardId && lhs.project == rhs.project && lhs.first == rhs.first
            && lhs.last == rhs.last && lhs.selected == rhs.selected && lhs.cardHost == rhs.cardHost
    }

    var body: some View {
        let shape = CardPieceShape.of(first: first, last: last)
        content
            .padding(EdgeInsets(top: first ? CardMetrics.padding.top : 0, leading: CardMetrics.padding.leading,
                                bottom: last ? CardMetrics.padding.bottom : 0, trailing: CardMetrics.padding.trailing))
            .frame(maxWidth: .infinity, alignment: .leading)
            // The row's one fill: pressed, selected, the keys' mark or the pointer's (Desk/RowHover.swift), the iPad's
            // alone. The head carries the card's key; every piece shows its mark.
            .modifier(CardPieceKeys(id: "card:\(cardId)", head: isHead, selected: selected, shape: shape))
            .background {
                Button { navigator.openProject(cardId) } label: { Color.clear }
                    .buttonStyle(CardFillStyle(selected: selected, ground: ground, shape: shape))
                    .accessibilityLabel(headLabel ?? "")
                    .accessibilityHint("Opens the project")
                    .accessibilityHidden(headLabel == nil)
            }
            .modifier(CardPieceGround(first: first, last: last, shape: shape))
            .contentShape(.contextMenuPreview, shape)
            .contextMenu { ProjectMenuContent(project: project, slots: slots, newThread: newThread) }
            .onAppear(perform: isHead ? { loadPlan() } : nil)
            .accessibilityElement(children: .contain)
    }

    private var isHead: Bool {
        if case .head = piece { return true }
        return false
    }

    private var headLabel: String? {
        if case .head(let head) = piece { return head.accessibilityLabel }
        return nil
    }

    @ViewBuilder
    private var content: some View {
        switch piece {
        case .head(let head):
            VStack(alignment: .leading, spacing: 0) {
                CardHeadLine(head: head, project: project, slots: slots, newThread: newThread)
                if let branch = head.branch {
                    CardBranchLine(branch: branch, mode: head.mode)
                        .padding(.top, branchGap)
                        .allowsHitTesting(false)
                }
            }
        case .line(let line, let cue, let firstLine):
            CardLineView(line: line, cue: cue)
                .padding(.top, firstLine ? linesGap : 0)
                .environment(\.cardHost, cardHost)
        case .foot(let hidden, let counts, let afterLines):
            VStack(alignment: .leading, spacing: 0) {
                if hidden > 0 {
                    // Past one page the project's strip holds the rest.
                    CardQuietLine(text: "\(hidden) more")
                }
                if !counts.isEmpty {
                    CardCountLine(counts: counts)
                        .padding(.top, afterLines ? linesGap / 2 : linesGap)
                }
            }
            .allowsHitTesting(false)
        }
    }

    /// The menu's Project Plan row reads the plan's state: asked once per project, never again as the card scrolls in.
    private func loadPlan() {
        guard slots.projectPlan != nil, let client = model.registry.client(project.environmentId),
              ThreadCaches.projectPlans.state(project.environmentId, project.project.id) == nil else { return }
        let id = project.project.id
        Task { await ThreadCaches.projectPlans.load(client, projectId: id) }
    }
}

/// The head's first line: the name, the last-active time, the project's menu.
private struct CardHeadLine: View {
    let head: CardHead
    let project: HomeProject
    let slots: HomeSlots
    let newThread: (EnvironmentClient, WorkspaceMeta, ProjectMeta?) -> Void

    var body: some View {
        HStack(spacing: CardMetrics.glyphGap) {
            Text(head.name)
                .transcriptType(TranscriptType.line, weight: .medium)
                .foregroundStyle(.primary)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityAddTraits(.isHeader)
                .allowsHitTesting(false)
            if head.latest > 0 {
                CardAgo(ms: head.latest)
                    .allowsHitTesting(false)
            }
            Menu {
                ProjectMenuContent(project: project, slots: slots, newThread: newThread)
            } label: {
                Glyph(.ellipsis, size: .small)
                    .foregroundStyle(.secondary)
                    .contentShape(Rectangle().inset(by: -CardMetrics.menuSlop))
            }
            .buttonStyle(.pressableControl)
            .accessibilityLabel("\(head.name) menu")
        }
        .frame(minHeight: CardMetrics.nameLine)
    }
}

/// The branch and the mode, muted, under the name.
private struct CardBranchLine: View {
    let branch: String
    let mode: String

    var body: some View {
        HStack(spacing: CardMetrics.glyphGap) {
            HStack(spacing: CardMetrics.gap) {
                Glyph(.arrowTriangleBranch, size: .card)
                    .accessibilityHidden(true)
                Text(branch)
                    .transcriptType(TranscriptType.detail)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
            Text(mode)
                .transcriptType(TranscriptType.detail)
                .fixedSize()
        }
        .foregroundStyle(.secondary)
        .accessibilityElement(children: .combine)
    }
}

/// A card piece's outline: the field corner on the card's top for its first piece and on its bottom for its last,
/// square where it meets the next piece.
enum CardPieceShape {
    static func of(first: Bool, last: Bool) -> UnevenRoundedRectangle {
        let top: CGFloat = first ? Radius.field : 0
        let bottom: CGFloat = last ? Radius.field : 0
        return UnevenRoundedRectangle(topLeadingRadius: top, bottomLeadingRadius: bottom, bottomTrailingRadius: bottom,
                                      topTrailingRadius: top, style: .continuous)
    }
}

/// `tcGroup` for one piece of a card: the card on a page (its hairline on the card's outside edges alone, so the
/// pieces read as one card), the group step with no edge on the sidebar.
private struct CardPieceGround: ViewModifier {
    let first: Bool
    let last: Bool
    let shape: UnevenRoundedRectangle
    @Environment(\.columnGround) private var ground
    @Environment(\.displayScale) private var scale

    func body(content: Content) -> some View {
        switch ground {
        case .sidebar:
            content.background(Surface.group, in: shape)
        case .page, .popover:
            content
                .background(Surface.card, in: shape)
                .overlay {
                    // The edge where the card goes on is drawn past the piece and cut off at it: no rule between pieces.
                    shape.strokeBorder(Edge.border, lineWidth: 1 / scale)
                        .padding(.top, first ? 0 : -CardMetrics.seamOverhang)
                        .padding(.bottom, last ? 0 : -CardMetrics.seamOverhang)
                        .clipped()
                        .allowsHitTesting(false)
                }
        }
    }
}

/// The card's key on the iPad: the head carries it (`deskCardRow`: the key, its mark and the pointer's), and every
/// other piece draws the same mark, so the whole card reads as marked.
private struct CardPieceKeys: ViewModifier {
    let id: String
    let head: Bool
    let selected: Bool
    let shape: UnevenRoundedRectangle
    @Environment(\.listMark) private var list

    func body(content: Content) -> some View {
        if !DeskDevice.pad {
            content
        } else if head {
            content.deskCardRow(id, selected: selected, in: shape)
        } else {
            content.background {
                if list?.row(AnyHashable(id)).on == true { shape.fill(Surface.groupSelected) }
            }
        }
    }
}

extension CardMetrics {
    /// How far past a card piece its open edges are drawn before the cut: more than a hairline, so none shows.
    static let seamOverhang: CGFloat = 2
}

/// What the card's own press draws over its piece: nothing at rest, one
/// gray step while pressed, the selected step while its project holds the
/// thread beside it (the split). On the sidebar's ground the steps are the
/// group's own; on a page the step is `muted`. Steps at once, never animated.
private struct CardFillStyle: ButtonStyle {
    let selected: Bool
    let ground: ColumnGround
    let shape: UnevenRoundedRectangle

    func makeBody(configuration: Configuration) -> some View {
        shape
            .fill(fill(pressed: configuration.isPressed))
            .contentShape(shape)
            .hoverEffectDisabled()
    }

    private func fill(pressed: Bool) -> Color {
        let sidebar = ground == .sidebar
        if pressed { return sidebar ? Surface.groupPressed : Surface.muted }
        if selected { return sidebar ? Surface.groupSelected : Surface.muted }
        return .clear
    }
}


/// One line of the card: a needs-you or failed root with its detail under
/// it, a master's block, or a working, paused or unread root. A line opens
/// its thread (on the card for a needs-you line); its words dim on a press.
private struct CardLineView: View {
    @Environment(ShellNavigator.self) private var navigator
    let line: ProjectCardLine
    let cue: HomeModel.Cue?

    var body: some View {
        switch line {
        case .needsYou(let t):
            open(t, seq: cue?.seq) {
                CardThreadLine(thread: t, mark: .waiting)
                // The ring says he is needed; the cue under it is muted, so the state is said once.
                if let subline = reason(t, kind: .waiting) { CardSubline(text: subline, host: t.environmentId) }
            }
        case .failed(let t):
            open(t, seq: cue?.seq) {
                CardThreadLine(thread: t, mark: .failed)
                // A failure leads with the failure mark and gives its reason in the destructive ink, as every failure does.
                if let subline = reason(t, kind: .error) { CardSubline(text: subline, tint: Tint.destructiveText, host: t.environmentId) }
            }
        case .working(let t):
            open(t) {
                CardThreadLine(thread: t, mark: t.state) { CardElapsed(since: t.busySince) }
                if let tasks = t.tasks { CardTaskLine(tasks: tasks) }
            }
        case .paused(let t):
            open(t) {
                CardThreadLine(thread: t, mark: .paused) {
                    HStack(spacing: CardMetrics.glyphGap) {
                        Text("Paused")
                        Text(TimeFormat.duration(ms: t.pausedElapsed)).monospacedDigit()
                    }
                    .transcriptType(TranscriptType.detail)
                    .foregroundStyle(.secondary)
                    .fixedSize()
                }
                if let tasks = t.tasks { CardTaskLine(tasks: tasks) }
            }
        case .unread(let t):
            open(t) { CardThreadLine(thread: t, mark: nil, unread: true) }
        case .master(let block):
            CardMasterBlock(block: block, open: { thread in open(thread) })
        }
    }

    /// The line under a needs-you or failed line: the reason (the approval's or question's words, the error,
    /// the notes' State line), never the state again. A cue with no reason ("Waiting for you", "Failed")
    /// only repeats what the ring says, so it gives way to the thread's own detail, else to nothing.
    private func reason(_ thread: CardThread, kind: NeedsYouItem.Kind) -> String? {
        let stateOnly = HomeModel.line(for: kind, rows: [])
        let cueReason = cue.flatMap { $0.text == stateOnly ? nil : $0 }
        return ProjectCards.subline(cue: cueReason, thread: thread)
    }

    private func open(_ thread: CardThread, seq: Int? = nil) {
        navigator.open(.thread(environmentId: thread.environmentId, sessionId: thread.meta.id, seq: seq))
    }

    private func open(_ thread: CardThread, seq: Int? = nil, @ViewBuilder label: () -> some View) -> some View {
        Button { open(thread, seq: seq) } label: {
            VStack(alignment: .leading, spacing: 0) { label() }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.pressableStatic)
    }
}

/// A master and its batch: its line with the done tally (its mark the
/// block's lead, the one moving mark), its own working subagents, each batch
/// thread with something to say one step in (working as a still dot), and
/// the queued ones as one count. Each thread's line opens it.
private struct CardMasterBlock: View {
    let block: MasterCardBlock
    let open: (CardThread) -> Void
    @ScaledMetric(relativeTo: .caption) private var gap = CardMetrics.glyphGap

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { open(block.master) } label: {
                VStack(alignment: .leading, spacing: 0) {
                    CardThreadLine(
                        thread: block.master,
                        mark: block.unread && !block.lead.marksAtRest ? nil : block.lead,
                        unread: block.unread
                    ) {
                        CardTally(done: block.done, total: block.total)
                    }
                    if let agents = block.agents { CardAgentsLine(summary: agents) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.pressableStatic)
            ForEach(block.lines) { batch in
                Button { open(batch.thread) } label: {
                    VStack(alignment: .leading, spacing: 0) {
                        CardThreadLine(thread: batch.thread, mark: batch.thread.state, still: true) {
                            if batch.thread.state == .working {
                                if let tasks = batch.thread.tasks {
                                    CardTally(done: tasks.done, total: tasks.total)
                                } else {
                                    CardElapsed(since: batch.thread.busySince)
                                }
                            }
                        }
                        if let agents = batch.agents { CardAgentsLine(summary: agents) }
                    }
                    .padding(.leading, CardMetrics.step)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.pressableStatic)
            }
            if block.queued > 0 {
                HStack(spacing: gap) {
                    CardMark(state: .queued)
                    Text("\(block.queued) queued")
                        .transcriptType(TranscriptType.detail)
                        .foregroundStyle(.secondary)
                }
                .padding(.leading, CardMetrics.step)
                .frame(minHeight: CardMetrics.line)
                .allowsHitTesting(false)
            }
        }
    }
}

/// A line's first row: the mark, the type's tinted glyph, the title (medium
/// and primary while unread, else secondary), the host glyph only for a
/// thread on another host than the card's own, then what the state puts at the end.
private struct CardThreadLine<Trailing: View>: View {
    let thread: CardThread
    let mark: CardState?
    var still = false
    var unread = false
    @ViewBuilder var trailing: () -> Trailing
    @ScaledMetric(relativeTo: .caption) private var height = CardMetrics.line
    /// Scaled with the mark and glyph columns, so the title sits on `CardMetrics.textEdge` at every size.
    @ScaledMetric(relativeTo: .caption) private var gap = CardMetrics.glyphGap
    @Environment(\.cardHost) private var cardHost
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // At accessibility sizes the title wraps whole and the trailing fact moves under it, so no word is cut to a
        // fragment; the mark and the type glyph stay on its first line. The host mark ends that second line when
        // there is one, and drops otherwise: never a mark on a line of its own, never a word taken from the reason.
        let large = typeSize.isAccessibilitySize
        HStack(alignment: large ? .top : .center, spacing: gap) {
            CardMark(state: mark, still: still)
                .frame(height: large ? height : nil)
            CardTypeGlyph(type: thread.meta.threadType)
                .frame(height: large ? height : nil)
            if large {
                VStack(alignment: .leading, spacing: 0) {
                    title
                    if Trailing.self != EmptyView.self {
                        HStack(spacing: gap) {
                            trailing()
                            host
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                title
                    .frame(maxWidth: .infinity, alignment: .leading)
                host
                trailing()
            }
        }
        .frame(minHeight: height)
        .accessibilityElement(children: .combine)
    }

    private var title: some View {
        Text(thread.title)
            .transcriptType(TranscriptType.detail, weight: unread ? .medium : .regular)
            .foregroundStyle(unread ? .primary : .secondary)
            // At accessibility sizes the title wraps whole, at word boundaries, with no ellipsis.
            .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
            .fixedSize(horizontal: false, vertical: typeSize.isAccessibilitySize)
    }

    @ViewBuilder
    private var host: some View {
        if thread.environmentId != cardHost {
            HostGlyph(environmentId: thread.environmentId)
        }
    }
}

extension CardThreadLine where Trailing == EmptyView {
    init(thread: CardThread, mark: CardState?, still: Bool = false, unread: Bool = false) {
        self.init(thread: thread, mark: mark, still: still, unread: unread) { EmptyView() }
    }
}

/// The card's status mark in a 12 pt column: the desktop's status table
/// (`StatusMark`) at the card's size. Needs you and failed are the loud
/// two; paused, queued, stopped, watching and plan ready are quiet glyphs in
/// muted ink; done and idle draw nothing. `still` draws working as a dot,
/// for a line under its master's, so a block has one moving mark.
struct CardMark: View {
    let state: CardState?
    var still = false
    @ScaledMetric private var column: CGFloat
    @ScaledMetric private var dot: CGFloat
    private let type: TypeSpec

    /// `column` and `dot` at the default text size, scaled with `type`: the
    /// card's 12 pt column, or a strip chip's 14 pt slot.
    init(state: CardState?, still: Bool = false, column: CGFloat = CardMetrics.mark, dot: CGFloat = CardMetrics.dot, type: TypeSpec = TranscriptType.detail) {
        self.state = state
        self.still = still
        self.type = type
        _column = ScaledMetric(wrappedValue: column, relativeTo: type.style.textStyle)
        _dot = ScaledMetric(wrappedValue: dot, relativeTo: type.style.textStyle)
    }

    var body: some View {
        ZStack {
            switch state {
            case .working?:
                if still {
                    Circle().fill(.secondary).frame(width: dot, height: dot)
                } else {
                    ProgressView().controlSize(.mini)
                }
            case .watching?: glyph(.circle, Ink.muted)
            case .waiting?: glyph(.tcStatusNeedsYou, Tint.warning)
            case .failed?: glyph(.exclamationmarkCircle, Tint.destructive)
            case .queued?: glyph(.circleDashed, Ink.muted)
            case .planReady?: glyph(.tcStatusPlanReady, Ink.muted)
            case .paused?: glyph(.pause, Ink.muted)
            case .stopped?: glyph(.square, Ink.muted)
            case .idle?, .done?, nil:
                EmptyView()
            }
        }
        .frame(width: column, height: column)
        .accessibilityHidden(label.isEmpty)
        .accessibilityLabel(label)
    }

    private func glyph(_ icon: Icon, _ tint: Color) -> some View {
        Glyph(icon, size: .card)
            .foregroundStyle(tint)
    }

    private var label: String {
        switch state {
        case .working?: "Working"
        case .watching?: "Watching"
        case .waiting?: "Needs you"
        case .failed?: "Failed"
        case .queued?: "Queued"
        case .planReady?: "Plan ready"
        case .paused?: "Paused"
        case .stopped?: "Stopped"
        case .idle?, .done?, nil: ""
        }
    }
}

/// A thread's type at the card's size, tinted, in the mark's width.
private struct CardTypeGlyph: View {
    let type: ThreadType?
    @ScaledMetric(relativeTo: .caption) private var column = CardMetrics.mark

    var body: some View {
        let type = type ?? .chat
        Glyph(type.icon, size: .card)
            .foregroundStyle(type.tint)
            .frame(width: column, height: column)
            .accessibilityLabel(type.label)
    }
}

/// A line under a line, at the title's column: 12 on 16.
private struct CardSubline: View {
    let text: String
    var tint: Color?
    /// The line's thread's host. Unused at accessibility sizes: the host's mark drops there rather than take a
    /// word from the reason (CardThreadLine shows it beside a trailing fact, if any).
    var host: String?
    @ScaledMetric(relativeTo: .caption) private var edge = CardMetrics.textEdge
    @ScaledMetric(relativeTo: .caption) private var height = CardMetrics.subline
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // The reason wraps whole at accessibility sizes, at word boundaries, rather than lose its words to an ellipsis.
        Text(text)
            .transcriptType(TranscriptType.detail)
            .foregroundStyle(tint.map { AnyShapeStyle($0) } ?? AnyShapeStyle(.secondary))
            .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
            .fixedSize(horizontal: false, vertical: typeSize.isAccessibilitySize)
            .padding(.leading, edge)
        .frame(minHeight: height, alignment: .leading)
    }
}

/// An implementation's tally and current task, under its title.
private struct CardTaskLine: View {
    let tasks: SessionMeta.Tasks
    @ScaledMetric(relativeTo: .caption) private var edge = CardMetrics.textEdge
    @ScaledMetric(relativeTo: .caption) private var height = CardMetrics.subline

    var body: some View {
        HStack(spacing: CardMetrics.glyphGap) {
            CardTally(done: tasks.done, total: tasks.total)
            if let current = tasks.current, !current.isEmpty {
                Text(current)
                    .transcriptType(TranscriptType.detail)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
        .padding(.leading, edge)
        .frame(minHeight: height, alignment: .leading)
    }
}

/// Subagents in the fleet's words, set apart by space, needs you and failed in their tone.
private struct CardAgentsLine: View {
    let summary: AgentSummary
    @ScaledMetric(relativeTo: .caption) private var edge = CardMetrics.textEdge
    @ScaledMetric(relativeTo: .caption) private var height = CardMetrics.subline

    var body: some View {
        HStack(spacing: CardMetrics.glyphGap) {
            ForEach(summary.parts, id: \.text) { part in
                Text(part.text)
                    .transcriptType(TranscriptType.detail)
                    .foregroundStyle(tone(part.tone))
                    .lineLimit(1)
            }
        }
        .padding(.leading, edge)
        .frame(minHeight: height, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func tone(_ tone: AgentSummary.Tone) -> AnyShapeStyle {
        switch tone {
        case .plain: AnyShapeStyle(.secondary)
        case .waiting: AnyShapeStyle(Tint.warningText)
        case .failed: AnyShapeStyle(Tint.destructiveText)
        }
    }
}

/// "3/7", green once every one is done.
private struct CardTally: View {
    let done: Int
    let total: Int

    var body: some View {
        Text("\(done)/\(total)")
            .transcriptType(TranscriptType.detail)
            .monospacedDigit()
            .foregroundStyle(done == total ? AnyShapeStyle(Tint.success) : AnyShapeStyle(.secondary))
            .fixedSize()
            .accessibilityLabel("\(done) of \(total) done")
    }
}

/// A working line's elapsed, from three seconds in, ticking each second.
private struct CardElapsed: View {
    let since: Int

    var body: some View {
        Tick(every: 1) { tick in
            let now = Int(tick.timeIntervalSince1970 * 1_000)
            if ProjectCards.showsElapsed(since: since, now: now) {
                let text = TimeFormat.duration(ms: now - since)
                Text(text)
                    .transcriptType(TranscriptType.detail)
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
                    .fixedSize()
            }
        }
    }
}

/// The card's last-active time, 12 tabular, refreshed every 30 s.
private struct CardAgo: View {
    let ms: Int

    var body: some View {
        Tick(every: 30) { tick in
            let text = TimeFormat.ago(ms, now: tick)
            Text(text)
                .transcriptType(TranscriptType.detail)
                .monospacedDigit()
                .foregroundStyle(.secondary)
                .fixedSize()
        }
    }
}

/// "N more" past the card's one page.
private struct CardQuietLine: View {
    let text: String
    @ScaledMetric(relativeTo: .caption) private var height = CardMetrics.line

    var body: some View {
        Text(text)
            .transcriptType(TranscriptType.detail)
            .foregroundStyle(.secondary)
            .frame(minHeight: height, alignment: .leading)
    }
}

/// What has no line: "2 dormant", "5 archived", or "No threads", set apart by space.
private struct CardCountLine: View {
    let counts: [ProjectCardCount]
    @ScaledMetric(relativeTo: .caption) private var height = CardMetrics.subline

    var body: some View {
        HStack(spacing: CardMetrics.glyphGap) {
            ForEach(counts, id: \.text) { count in
                Text(count.text)
                    .transcriptType(TranscriptType.detail)
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
        .frame(minHeight: height, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

extension EnvironmentValues {
    /// The host a project card belongs to (its lead copy), read by its lines.
    @Entry var cardHost: String? = nil
}

extension CardMetrics {
    /// How far a line's title or reason wraps at accessibility sizes.
    static let wrapLines = 3
}

extension ProjectCardLine {
    /// Every thread the line draws: its own, or a master's and its batch's.
    var cardThreads: [CardThread] {
        switch self {
        case .needsYou(let thread), .failed(let thread), .working(let thread), .paused(let thread), .unread(let thread): [thread]
        case .master(let block): [block.master] + block.lines.map(\.thread)
        }
    }
}

/// Which host a project card leaves unnamed: the one most of its lines run on
/// (the card's lead copy on a tie). A line on any other host shows its host's
/// glyph; a card whose lines all share one host shows none.
enum ProjectCardHosts {
    static func common(_ hosts: [String], lead: String) -> String {
        var counts: [String: Int] = [:]
        for host in hosts { counts[host, default: 0] += 1 }
        guard let most = counts.values.max() else { return lead }
        if counts[lead] == most { return lead }
        return hosts.first { counts[$0] == most } ?? lead
    }
}
