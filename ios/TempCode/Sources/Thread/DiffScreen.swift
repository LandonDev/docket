import SwiftUI
import TempCodeClient
import TempCodeContract

/// An edit's diff, from a transcript edit row or a board Changes row. The
/// bytes come from the thread's own host: `client` is that host's client, so
/// a thread on the box reads from the box.
struct DiffRoute: Hashable {
    let sessionId: String
    let card: ChangeCard
}

/// A diff already in hand as the edit event's lines, with the host's own
/// counts: what a caller holding a `ToolPreview` opens.
struct LinesDiffRoute: Hashable {
    /// The path; shown in two steps.
    let title: String
    let lines: [ToolPreview.Line]
    let adds: Int
    let dels: Int
}

/// A unified patch (`diff --git`, `@@`), one file or many: the Inbox's pull
/// request. `file` keeps one file of a many-file patch.
struct PatchDiffRoute: Hashable, Codable {
    /// The file path, or the PR title for the whole patch.
    let title: String
    /// `GitHubPrDiff.patch`.
    let patch: String
    /// A `GitHubPrFile.path`; nil shows every file.
    var file: String? = nil
    /// The host's counts when known (`GitHubPrFile` / `GitHubPrDiff`); parsed otherwise.
    var adds: Int? = nil
    var dels: Int? = nil
}

/// The whole change to one file (or a patch across several), unified: mono
/// one step down, line numbers dim, adds and deletes tinted as on the
/// desktop, one sticky header per hunk, each hunk scrolling sideways on its
/// own under a pinned gutter. Lines the host kept are fetched when the
/// screen opens behind bones of the height they will take. On an iPad a diff
/// open beside a chat has its own model and chrome (`DiffContent`, `DiffLoad`,
/// `DiffModelScreen` below); this screen is master's on every device.
struct DiffScreen: View {
    private enum Source: Hashable {
        case card(sessionId: String, card: ChangeCard)
        case lines(LinesDiffRoute)
        case patch(PatchDiffRoute)
    }

    private enum Phase: Equatable {
        case loading
        /// `partial`: an edit's lines are gone from the host; the rest shows.
        case ready(DiffDocument, partial: Bool)
        case empty
        case failed
    }

    /// What one `load()` answers to: the route, and the Retry count.
    private struct LoadKey: Equatable {
        let source: Source
        let attempt: Int
    }

    private let client: EnvironmentClient?
    private let source: Source
    @State private var phase: Phase
    @State private var attempt = 0
    @State private var current = 0
    @State private var position = ScrollPosition(edge: .top)
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The computer's own name in the screen's words; "host" is not a word on screen.
    private var hostName: String { client?.environment.name ?? "the computer" }

    init(client: EnvironmentClient, route: DiffRoute) {
        self.client = client
        let source = Source.card(sessionId: route.sessionId, card: route.card)
        self.source = source
        _phase = State(initialValue: Self.parsed(source) ?? .loading)
    }

    init(route: LinesDiffRoute) {
        client = nil
        source = .lines(route)
        _phase = State(initialValue: Self.parsed(.lines(route)) ?? .loading)
    }

    init(route: PatchDiffRoute) {
        client = nil
        source = .patch(route)
        _phase = State(initialValue: Self.parsed(.patch(route)) ?? .loading)
    }

    var body: some View {
        let metrics = DiffMetrics(size: typeSize)
        ZStack(alignment: .top) {
            switch phase {
            case .loading:
                DiffBones(rows: estimate.rows, headers: estimate.headers, metrics: metrics)
                    .transition(.opacity)
            case .ready(let document, let partial):
                VStack(spacing: 0) {
                    if partial {
                        DiffNotice(text: "Part of this diff is gone from \(hostName).", error: true) { reload() }
                            .background(Surface.card)
                            .overlay(alignment: .bottom) { Hairline() }
                    }
                    DiffBody(document: document, metrics: metrics, current: $current, position: $position)
                }
                .transition(.opacity)
            case .empty:
                DiffNotice(text: emptyText, error: false)
                    .transition(.opacity)
            case .failed:
                // A host that is away has not lost the diff: its link's own line, the desktop's words.
                if let client, client.status.transport != .open, client.status.transport != .suspended {
                    let away = ConnectionSentence.text(name: hostName, status: client.status, now: .now)
                    DiffNotice(text: away, error: false) { reload() }
                        .transition(.opacity)
                } else {
                    DiffNotice(text: "The diff is gone from \(hostName).", error: true) { reload() }
                        .transition(.opacity)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .tcGround()
        // The bar draws the principal item; the title is for the back
        // button's history and the screen's accessibility name.
        .navigationTitle(Board.fileName(titlePath))
        .navigationBarTitleDisplayMode(.inline)
        .tcNavigationBar()
        .toolbarBackground(.visible, for: .bottomBar)
        .tabBarChrome(hidden: true)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                // At the bar's leading edge beside Back, as every screen's title is (the principal slot centres
                // it); its ideal width up to the bar's measure, so a long path still truncates from its head.
                DiffTitle(path: titlePath)
                    .frame(maxWidth: Layout.barTitleMax, alignment: .leading)
                    .fixedSize(horizontal: true, vertical: false)
            }
            .sharedBackgroundVisibility(.hidden)
            ToolbarItem(placement: .topBarTrailing) {
                DiffStat(adds: stat.adds, dels: stat.dels)
            }
            // A count, not a control: no glass capsule behind it.
            .sharedBackgroundVisibility(.hidden)
            if hunkCount > 1 {
                ToolbarItemGroup(placement: .bottomBar) {
                    Button {
                        go(to: current - 1)
                    } label: {
                        Glyph(.chevronUp, size: .large)
                    }
                    .disabled(current <= 0)
                    .accessibilityLabel("Previous hunk")
                    Spacer()
                    Text("\(current + 1) of \(hunkCount)")
                        .font(.footnote)
                        .foregroundStyle(Ink.muted)
                        .numeric(current)
                        .accessibilityLabel("Hunk \(current + 1) of \(hunkCount)")
                    Spacer()
                    Button {
                        go(to: current + 1)
                    } label: {
                        Glyph(.chevronDown, size: .large)
                    }
                    .disabled(current >= hunkCount - 1)
                    .accessibilityLabel("Next hunk")
                }
            }
        }
        .task(id: LoadKey(source: source, attempt: attempt)) { await load() }
    }

    // MARK: - what the chrome shows

    private var titlePath: String {
        switch source {
        case .card(_, let card): card.path
        case .lines(let route): route.title
        case .patch(let route): route.title
        }
    }

    /// The host's own count when the route carries one (an edit's preview
    /// may hold fewer lines than the change); the parsed count otherwise.
    private var stat: (adds: Int, dels: Int) {
        switch source {
        case .card(_, let card): return (card.adds, card.dels)
        case .lines(let route): return (route.adds, route.dels)
        case .patch(let route):
            if let adds = route.adds, let dels = route.dels { return (adds, dels) }
            if case .ready(let document, _) = phase { return (document.adds, document.dels) }
            return (0, 0)
        }
    }

    private var emptyText: String {
        if case .patch = source { "No changes to show." } else { "This edit left no lines to show." }
    }

    private var document: DiffDocument? {
        if case .ready(let document, _) = phase { document } else { nil }
    }

    private var hunkCount: Int { document?.hunks.count ?? 0 }

    /// What the diff will take while its lines load: the rows each edit
    /// carries or the count the host left with an omitted body, and one
    /// header per edit that has lines (each starts a hunk).
    private var estimate: (rows: Int, headers: Int) {
        guard case .card(_, let card) = source else { return (8, 1) }
        var rows = 0
        var headers = 0
        for edit in card.edits {
            switch edit.preview?.lines {
            case .array(let lines)?: rows += lines.count
            case .omittedBody(let omitted)?: rows += omitted.lines
            default: continue
            }
            headers += 1
        }
        return (max(rows, 4), max(headers, 1))
    }

    /// Previous or next hunk: the header's exact `y` from the fixed heights,
    /// so the jump lands where the position indicator says it will.
    private func go(to index: Int) {
        guard let document, !document.hunks.isEmpty else { return }
        let target = min(max(index, 0), document.hunks.count - 1)
        let starts = DiffMetrics(size: typeSize).layout.hunkStarts(document)
        current = target
        if reduceMotion {
            position.scrollTo(y: starts[target])
        } else {
            withAnimation(DiffMotion.jump) { position.scrollTo(y: starts[target]) }
        }
    }

    // MARK: - loading

    /// The last route parsed and its phase. A pushed screen is built again
    /// on every render of the screen beneath it, and `init` runs each time;
    /// one entry keeps a 3,600-line patch from parsing on every token the
    /// transcript streams. Main-actor state, as the view is.
    private static var lastParsed: (source: Source, phase: Phase)?

    /// A route whose lines are already in hand (a patch, lines, or a card
    /// every edit of which carries its lines) parses before the first
    /// frame: no bones, no fetch. nil when something must be fetched.
    private static func parsed(_ source: Source) -> Phase? {
        if let lastParsed, lastParsed.source == source { return lastParsed.phase }
        let document: DiffDocument
        switch source {
        case .card(_, let card):
            guard card.lines != nil else { return nil }
            document = DiffDocument.from(edits: card.edits.compactMap { edit -> [ToolPreview.Line]? in
                guard case .array(let lines)? = edit.preview?.lines else { return nil }
                return lines
            })
        case .lines(let route): document = DiffDocument.from(edits: [route.lines])
        case .patch(let route): document = DiffDocument.from(patch: route.patch, file: route.file)
        }
        let phase: Phase = document.isEmpty ? .empty : .ready(document, partial: false)
        lastParsed = (source, phase)
        return phase
    }

    /// Retry: back to the bones and the top, and a new load through the
    /// same task, so leaving the screen cancels it and two taps run once.
    private func reload() {
        phase = .loading
        current = 0
        position = ScrollPosition(edge: .top)
        attempt += 1
    }

    private func load() async {
        if let parsed = Self.parsed(source) {
            settle(parsed)
            return
        }
        guard case .card(let sessionId, let card) = source, let client else {
            settle(.failed)
            return
        }
        var edits: [[ToolPreview.Line]] = []
        var lost = false
        for edit in card.edits {
            if case .array(let held)? = edit.preview?.lines {
                edits.append(held)
                continue
            }
            guard case .omittedBody? = edit.preview?.lines else { continue }
            let row = await client.body(sessionId: sessionId, seq: edit.seq)
            if Task.isCancelled { return }
            if let row,
               case .toolCall(let call) = row.event,
               case .array(let fetched)? = call.preview?.lines {
                edits.append(fetched)
            } else {
                lost = true
            }
        }
        let document = DiffDocument.from(edits: edits)
        if Task.isCancelled { return }
        settle(document.isEmpty ? (lost ? .failed : .empty) : .ready(document, partial: lost))
    }

    private func settle(_ next: Phase) {
        guard next != phase else { return }
        if reduceMotion {
            phase = next
        } else {
            withAnimation(Motion.crossFade) { phase = next }
        }
    }
}

// MARK: - the iPad: one model for an open diff

/// iPad: the push an open diff becomes (no room beside the chat, or a pane the window shrank under), master's chrome
/// over `DiffContent` and the diff's one model, so the hunk, the place and a load under way carry over. Keyed by the
/// model where it is presented (`besideHost`).
struct DiffModelScreen: View {
    @State private var model: DiffLoad

    init(model: DiffLoad) {
        _model = State(initialValue: model)
    }

    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The window's frame: this screen stands on an iPad alone, so the read never reaches a phone.
    @Environment(\.shellFrame) private var frame

    var body: some View {
        let current = model.current
        let hunkCount = model.hunkCount
        let desk = frame.isDesk
        DiffContent(model: model, inPane: false)
            // The bar draws the principal item; the title is for the back
            // button's history and the screen's accessibility name.
            .navigationTitle(Board.fileName(model.titlePath))
            .navigationBarTitleDisplayMode(.inline)
            .tcNavigationBar()
            .toolbarBackground(.visible, for: .bottomBar)
            .tabBarChrome(hidden: true)
            .toolbar {
                if desk {
                    // The desk: the title leads after the sidebar button and Back, as every desk bar's does, and the
                    // Panel button stays the bar's trailing end. The file's counts are not repeated here: its chosen
                    // Changes row beside the diff says them, and a hunk's row says its own.
                    ToolbarItem(placement: .topBarLeading) {
                        // Its ideal width up to the bar's measure, as the agent's title: the leading item alone is
                        // offered next to nothing, and the path read "....ts".
                        DiffTitle(path: model.titlePath)
                            .frame(maxWidth: Layout.barTitleMax, alignment: .leading)
                            .fixedSize(horizontal: true, vertical: false)
                    }
                    .sharedBackgroundVisibility(.hidden)
                } else {
                    ToolbarItem(placement: .principal) {
                        // The middle of the bar, filled and laid from its leading edge: the title sits
                        // beside Back as every screen's does, and a long path still truncates.
                        DiffTitle(path: model.titlePath)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    ToolbarItem(placement: .topBarTrailing) {
                        DiffStat(adds: model.stat.adds, dels: model.stat.dels)
                    }
                    // A count, not a control: no glass capsule behind it.
                    .sharedBackgroundVisibility(.hidden)
                }
                if hunkCount > 1 {
                    ToolbarItemGroup(placement: .bottomBar) {
                        Button {
                            go(to: current - 1)
                        } label: {
                            Glyph(.chevronUp, size: .large)
                        }
                        .disabled(current <= 0)
                        .accessibilityLabel("Previous hunk")
                        Spacer()
                        Text("\(current + 1) of \(hunkCount)")
                            .font(.footnote)
                            .foregroundStyle(Ink.muted)
                            .numeric(current)
                            .accessibilityLabel("Hunk \(current + 1) of \(hunkCount)")
                        Spacer()
                        Button {
                            go(to: current + 1)
                        } label: {
                            Glyph(.chevronDown, size: .large)
                        }
                        .disabled(current >= hunkCount - 1)
                        .accessibilityLabel("Next hunk")
                    }
                }
            }
    }

    private func go(to index: Int) {
        model.go(to: index, metrics: DiffMetrics(size: typeSize), reduceMotion: reduceMotion)
    }
}

/// The diff's body with its loads: the bones, the document (and the line
/// that part of it is gone), the empty and failed lines with Retry, over one
/// `DiffLoad`. No chrome: the model's push (`DiffModelScreen`) and the pane
/// beside a chat each draw their own around it. The iPad's alone: a phone's
/// diff is `DiffScreen`, master's.
struct DiffContent: View {
    @Bindable var model: DiffLoad
    /// In the pane beside a chat: a partial diff's notice sits on the pane's own ground, not the screen's card stripe.
    let inPane: Bool
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let metrics = DiffMetrics(size: typeSize)
        ZStack(alignment: .top) {
            switch model.phase {
            case .loading:
                let estimate = model.estimate
                DiffBones(rows: estimate.rows, headers: estimate.headers, metrics: metrics)
                    .transition(.opacity)
            case .ready(let document, let partial):
                VStack(spacing: 0) {
                    if partial {
                        DiffNotice(text: "Part of this diff is gone from \(model.hostName).", error: true) { model.reload() }
                            .background { if inPane { Color.clear.tcGround() } else { Surface.card } }
                            .overlay(alignment: .bottom) { Hairline() }
                    }
                    DiffBody(document: document, metrics: metrics, current: $model.current, position: $model.position, keep: model)
                        // The same diff drawn again (the pane turned into the push): back where the column was.
                        .onAppear {
                            guard let y = BesideRules.restoreY(model.scrolledY) else { return }
                            model.position.scrollTo(y: y)
                        }
                }
                .transition(.opacity)
            case .empty:
                DiffNotice(text: model.emptyText, error: false)
                    .transition(.opacity)
            case .failed:
                // A host that is away has not lost the diff: its link's own line, the desktop's words.
                if let client = model.client, client.status.transport != .open, client.status.transport != .suspended {
                    let away = ConnectionSentence.text(name: model.hostName, status: client.status, now: .now)
                    DiffNotice(text: away, error: false) { model.reload() }
                        .transition(.opacity)
                } else {
                    DiffNotice(text: "The diff is gone from \(model.hostName).", error: true) { model.reload() }
                        .transition(.opacity)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .tcGround()
        .task(id: model.loadKey) { await model.load(reduceMotion: reduceMotion) }
    }
}

/// One diff's state: its route, the load and its Retry count, the omitted
/// bodies fetched from the thread's host, the hunk in view, the scroll's
/// place and each hunk's sideways offset. One per pushed screen; one per diff
/// open in a thread screen on the iPad (`BesideSlot`), shared by the pane and
/// the push it turns into, so a second file's diff never shows the first
/// one's result and a shrink loses nothing.
@MainActor @Observable
final class DiffLoad {
    enum Source: Hashable {
        case card(sessionId: String, card: ChangeCard)
        case lines(LinesDiffRoute)
        case patch(PatchDiffRoute)
    }

    enum Phase: Equatable {
        case loading
        /// `partial`: an edit's lines are gone from the host; the rest shows.
        case ready(DiffDocument, partial: Bool)
        case empty
        case failed
    }

    /// What one `load()` answers to: the route, and the Retry count.
    struct LoadKey: Equatable {
        let source: Source
        let attempt: Int
    }

    let client: EnvironmentClient?
    let source: Source
    /// Open in a thread screen's handoff state: its load runs to the end whichever view started it, so the push a
    /// pane becomes picks up a fetch of omitted bodies under way. A pushed screen's own model (false) stops its load
    /// when the screen goes, as it always did.
    let outlivesViews: Bool
    private(set) var phase: Phase
    private(set) var attempt = 0
    var current = 0
    var position = ScrollPosition(edge: .top)
    /// Each hunk's sideways offset under its pinned gutter.
    var offsets: [Int: CGFloat] = [:]
    /// Where the column was scrolled to, read back by the next view that draws this model. Never drawn from, so a
    /// scroll writes nothing any body reads.
    @ObservationIgnored var scrolledY: CGFloat = 0
    @ObservationIgnored private var running: (attempt: Int, task: Task<Void, Never>)?

    init(client: EnvironmentClient, route: DiffRoute, outlivesViews: Bool = false) {
        self.client = client
        let source = Source.card(sessionId: route.sessionId, card: route.card)
        self.source = source
        self.outlivesViews = outlivesViews
        phase = Self.parsed(source) ?? .loading
    }

    init(route: LinesDiffRoute) {
        client = nil
        source = .lines(route)
        outlivesViews = false
        phase = Self.parsed(.lines(route)) ?? .loading
    }

    init(route: PatchDiffRoute) {
        client = nil
        source = .patch(route)
        outlivesViews = false
        phase = Self.parsed(.patch(route)) ?? .loading
    }

    var loadKey: LoadKey { LoadKey(source: source, attempt: attempt) }

    // MARK: - what the chrome shows

    /// The computer's own name in the screen's words; "host" is not a word on screen.
    var hostName: String { client?.environment.name ?? "the computer" }

    var titlePath: String {
        switch source {
        case .card(_, let card): card.path
        case .lines(let route): route.title
        case .patch(let route): route.title
        }
    }

    /// The host's own count when the route carries one (an edit's preview
    /// may hold fewer lines than the change); the parsed count otherwise.
    var stat: (adds: Int, dels: Int) {
        switch source {
        case .card(_, let card): return (card.adds, card.dels)
        case .lines(let route): return (route.adds, route.dels)
        case .patch(let route):
            if let adds = route.adds, let dels = route.dels { return (adds, dels) }
            if case .ready(let document, _) = phase { return (document.adds, document.dels) }
            return (0, 0)
        }
    }

    var emptyText: String {
        if case .patch = source { "No changes to show." } else { "This edit left no lines to show." }
    }

    var document: DiffDocument? {
        if case .ready(let document, _) = phase { document } else { nil }
    }

    var hunkCount: Int { document?.hunks.count ?? 0 }

    /// What the diff will take while its lines load: the rows each edit
    /// carries or the count the host left with an omitted body, and one
    /// header per edit that has lines (each starts a hunk).
    var estimate: (rows: Int, headers: Int) {
        guard case .card(_, let card) = source else { return (8, 1) }
        var rows = 0
        var headers = 0
        for edit in card.edits {
            switch edit.preview?.lines {
            case .array(let lines)?: rows += lines.count
            case .omittedBody(let omitted)?: rows += omitted.lines
            default: continue
            }
            headers += 1
        }
        return (max(rows, 4), max(headers, 1))
    }

    /// Previous or next hunk: the header's exact `y` from the fixed heights,
    /// so the jump lands where the position indicator says it will.
    func go(to index: Int, metrics: DiffMetrics, reduceMotion: Bool) {
        guard let document, !document.hunks.isEmpty else { return }
        let target = min(max(index, 0), document.hunks.count - 1)
        let starts = metrics.layout.hunkStarts(document)
        current = target
        if reduceMotion {
            position.scrollTo(y: starts[target])
        } else {
            withAnimation(DiffMotion.jump) { position.scrollTo(y: starts[target]) }
        }
    }

    // MARK: - loading

    /// The last route parsed and its phase. A pushed screen is built again
    /// on every render of the screen beneath it, and `init` runs each time;
    /// one entry keeps a 3,600-line patch from parsing on every token the
    /// transcript streams. Main-actor state, as the view is.
    private static var lastParsed: (source: Source, phase: Phase)?

    /// A route whose lines are already in hand (a patch, lines, or a card
    /// every edit of which carries its lines) parses before the first
    /// frame: no bones, no fetch. nil when something must be fetched.
    private static func parsed(_ source: Source) -> Phase? {
        if let lastParsed, lastParsed.source == source { return lastParsed.phase }
        let document: DiffDocument
        switch source {
        case .card(_, let card):
            guard card.lines != nil else { return nil }
            document = DiffDocument.from(edits: card.edits.compactMap { edit -> [ToolPreview.Line]? in
                guard case .array(let lines)? = edit.preview?.lines else { return nil }
                return lines
            })
        case .lines(let route): document = DiffDocument.from(edits: [route.lines])
        case .patch(let route): document = DiffDocument.from(patch: route.patch, file: route.file)
        }
        let phase: Phase = document.isEmpty ? .empty : .ready(document, partial: false)
        lastParsed = (source, phase)
        return phase
    }

    /// Retry: back to the bones and the top, and a new load through the
    /// same task, so leaving the screen cancels it and two taps run once.
    func reload() {
        phase = .loading
        current = 0
        position = ScrollPosition(edge: .top)
        offsets = [:]
        scrolledY = 0
        attempt += 1
    }

    /// The view's load. A model that outlives its views runs one load per attempt in a task of its own and the view
    /// waits on it, so the view leaving cancels the wait, not the fetch.
    func load(reduceMotion: Bool) async {
        guard outlivesViews else {
            await loadNow(reduceMotion: reduceMotion)
            return
        }
        if let running, running.attempt == attempt {
            await running.task.value
            return
        }
        let task = Task { [weak self] in
            guard let self else { return }
            await self.loadNow(reduceMotion: reduceMotion)
        }
        running = (attempt, task)
        await task.value
    }

    private func loadNow(reduceMotion: Bool) async {
        if let parsed = Self.parsed(source) {
            settle(parsed, reduceMotion: reduceMotion)
            return
        }
        guard case .card(let sessionId, let card) = source, let client else {
            settle(.failed, reduceMotion: reduceMotion)
            return
        }
        var edits: [[ToolPreview.Line]] = []
        var lost = false
        for edit in card.edits {
            if case .array(let held)? = edit.preview?.lines {
                edits.append(held)
                continue
            }
            guard case .omittedBody? = edit.preview?.lines else { continue }
            let row = await client.body(sessionId: sessionId, seq: edit.seq)
            if Task.isCancelled { return }
            if let row,
               case .toolCall(let call) = row.event,
               case .array(let fetched)? = call.preview?.lines {
                edits.append(fetched)
            } else {
                lost = true
            }
        }
        let document = DiffDocument.from(edits: edits)
        if Task.isCancelled { return }
        settle(document.isEmpty ? (lost ? .failed : .empty) : .ready(document, partial: lost), reduceMotion: reduceMotion)
    }

    private func settle(_ next: Phase, reduceMotion: Bool) {
        guard next != phase else { return }
        if reduceMotion {
            phase = next
        } else {
            withAnimation(Motion.crossFade) { phase = next }
        }
    }
}

// MARK: - chrome

/// The file path in two steps on one line, in the title recipe: the
/// directory muted, the name in `foreground`; the head truncates so the name always shows. A
/// long press copies the whole path.
struct DiffTitle: View {
    let path: String

    var body: some View {
        let name = Board.fileName(path)
        let directory = String(path.dropLast(name.count))
        Text("\(Text(directory).foregroundStyle(Ink.muted))\(name)")
            .textStep(.screen)
            .lineLimit(1)
            .truncationMode(.head)
            .accessibilityLabel(path)
            .contextMenu {
                Button("Copy path", icon: .docOnDoc) {
                    UIPasteboard.general.string = path
                }
            }
    }
}

/// The file's counts in the bar as a stamp in the status inks: `+n` and
/// `−m`, tabular, a fact beside the title rather than a button.
private struct DiffStat: View {
    let adds: Int
    let dels: Int

    var body: some View {
        HStack(spacing: 5) {
            if adds > 0 {
                Text("+\(adds)")
                    .foregroundStyle(Tint.successText)
            }
            if dels > 0 {
                Text("−\(dels)")
                    .foregroundStyle(Tint.destructiveText)
            }
        }
        .textStep(.stamp)
        .numeric([adds, dels])
        .lineLimit(1)
        .fixedSize()
    }
}

/// One quiet line at the top of the screen: the edit left nothing, or the
/// host no longer has it (with Retry).
private struct DiffNotice: View {
    let text: String
    let error: Bool
    var retry: (() -> Void)? = nil

    var body: some View {
        HStack(spacing: 8) {
            Glyph(error ? .exclamationmarkCircle : .docText, size: .small)
                .frame(width: 16)
            Text(text)
                .font(.footnote)
            Spacer(minLength: 8)
            if let retry {
                PillButton("Retry", action: retry)
            }
        }
        .foregroundStyle(error ? Tint.destructiveText : Ink.muted)
        .padding(.horizontal, 16)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// The bones of the rows about to land: a header's slot, then one block
/// of the estimated height (the rows, and a header for every hunk after
/// the first), capped at a screen and a half.
private struct DiffBones: View {
    let rows: Int
    let headers: Int
    let metrics: DiffMetrics

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Color.clear.frame(height: metrics.headerHeight)
            Bones.block(height: min(CGFloat(rows) * metrics.rowHeight + CGFloat(headers - 1) * metrics.headerHeight, 1_200))
                .padding(.horizontal, 16)
                .padding(.top, 8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - the body

/// The hunks as pinned sections of one lazy column. Each hunk owns a
/// horizontal offset: a sideways drag on any of its rows moves the whole
/// hunk's text under the pinned gutter, with the finger's momentum and a
/// rubber band at both ends; a hunk that fits never moves.
private struct DiffBody: View {
    let document: DiffDocument
    let metrics: DiffMetrics
    @Binding var current: Int
    @Binding var position: ScrollPosition
    @State private var offsets: [Int: CGFloat] = [:]
    /// iPad: the open diff's model (`DiffLoad`), which keeps the hunks' offsets and the column's place so the push a
    /// pane becomes opens where the pane was. nil on a plain push and on every phone: the offsets are this view's own.
    var keep: DiffLoad? = nil
    @State private var drag: DragState?
    /// True while a finger is on a row's sideways gesture; SwiftUI resets
    /// it when the gesture ends or is cancelled, which `onEnded` never sees.
    @GestureState private var touching = false
    /// True while previous or next hunk animates the scroll: the geometry
    /// passes every hunk between, and the counter already says the target.
    @State private var jumping = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// One sideways gesture from its first change to its release. The scroll
    /// view takes a vertical start and cancels the gesture without an end,
    /// so a change whose start location differs is a new gesture.
    private struct DragState {
        let hunk: Int
        let startLocation: CGPoint
        let from: CGFloat
        let reach: CGFloat
        let horizontal: Bool
    }

    var body: some View {
        let gutter = metrics.gutterWidth(digits: document.digits)
        let numberWidth = metrics.numberWidth(digits: document.digits)
        let layout = metrics.layout
        let starts = layout.hunkStarts(document)
        GeometryReader { geometry in
            let textWidth = max(80, geometry.size.width - gutter)
            ScrollView(.vertical) {
                LazyVStack(alignment: .leading, spacing: 0, pinnedViews: .sectionHeaders) {
                    ForEach(document.hunks) { hunk in
                        Section {
                            let overflow = reach(of: hunk, textWidth: textWidth)
                            let stored = hunkOffset(hunk.id)
                            let offset = drag?.hunk == hunk.id ? stored : min(max(stored, 0), max(overflow, 0))
                            ForEach(hunk.lines) { line in
                                DiffLineRow(line: line, metrics: metrics, numberWidth: numberWidth, textWidth: textWidth, offset: offset)
                                    .equatable()
                                    .contextMenu {
                                        Button("Copy line", icon: .docOnDoc) {
                                            UIPasteboard.general.string = line.text
                                        }
                                        Button("Copy hunk", icon: .docOnDocFill) {
                                            UIPasteboard.general.string = hunk.unified
                                        }
                                    }
                                    .gesture(sideways(hunk: hunk, reach: overflow, width: textWidth), including: overflow > 0 ? .all : .subviews)
                            }
                        } header: {
                            DiffHunkHeader(hunk: hunk, showFile: document.multiFile, height: metrics.headerHeight)
                        }
                    }
                    // Room for the last header to reach the top when the
                    // column is taller than the screen, so next hunk always lands.
                    Color.clear.frame(height: footer(layout: layout, starts: starts, viewport: geometry.size.height))
                }
            }
            .scrollPosition($position, anchor: .top)
            .scrollBounceBehavior(.basedOnSize)
            .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.y + $0.contentInsets.top } action: { _, y in
                keep?.scrolledY = y
                guard !jumping else { return }
                let index = layout.hunkIndex(at: y, starts: starts)
                if index != current { current = index }
            }
            .onScrollPhaseChange { _, phase, context in
                jumping = phase == .animating
                guard phase == .idle else { return }
                let geometry = context.geometry
                let index = layout.hunkIndex(at: geometry.contentOffset.y + geometry.contentInsets.top, starts: starts)
                if index != current { current = index }
            }
            .onChange(of: touching) { _, now in
                guard !now else { return }
                // After `onEnded` has had its turn: a gesture the system
                // cancelled never gets one, and its hunk would stay stretched.
                Task { @MainActor in settleCancelled() }
            }
        }
    }

    /// A hunk's sideways offset: the open diff's model's on an iPad, else this view's own.
    private func hunkOffset(_ id: Int) -> CGFloat {
        if let keep { return keep.offsets[id] ?? 0 }
        return offsets[id] ?? 0
    }

    private func setOffset(_ id: Int, _ x: CGFloat) {
        if let keep { keep.offsets[id] = x } else { offsets[id] = x }
    }

    /// A drag that ended without `onEnded`: back inside the hunk's reach,
    /// from wherever the finger left it, with the shortest settle.
    private func settleCancelled() {
        guard let state = drag else { return }
        drag = nil
        guard state.horizontal else { return }
        let target = min(max(0, hunkOffset(state.hunk)), max(state.reach, 0))
        if reduceMotion {
            setOffset(state.hunk, target)
        } else {
            withAnimation(DiffMotion.settle(travel: 0)) { setOffset(state.hunk, target) }
        }
    }

    private func footer(layout: DiffLayout, starts: [CGFloat], viewport: CGFloat) -> CGFloat {
        guard let last = document.hunks.last, let start = starts.last else { return 24 }
        let lastHeight = layout.height(last)
        guard start + lastHeight > viewport else { return 24 }
        return max(24, viewport - lastHeight)
    }

    /// How far the hunk's widest line runs past the text column, with 12 pt
    /// of air after it.
    private func reach(of hunk: DiffHunk, textWidth: CGFloat) -> CGFloat {
        CGFloat(hunk.widestChars) * metrics.charWidth + 12 - textWidth
    }

    /// The first change decides: the larger component is the gesture's axis
    /// for its life, and a vertical start is left to the scroll view. While
    /// the finger moves the offset follows it through an interactive spring,
    /// so a hunk caught mid-settle blends to the finger instead of jumping.
    /// The release projects the throw, clamps it to the hunk's reach and
    /// settles with no bounce in a time that follows the travel.
    private func sideways(hunk: DiffHunk, reach: CGFloat, width: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 12, coordinateSpace: .local)
            .updating($touching) { _, touching, _ in touching = true }
            .onChanged { value in
                if drag == nil || drag?.startLocation != value.startLocation {
                    let t = value.translation
                    drag = DragState(hunk: hunk.id, startLocation: value.startLocation, from: hunkOffset(hunk.id), reach: reach, horizontal: abs(t.width) > abs(t.height))
                }
                guard let drag, drag.horizontal, drag.hunk == hunk.id else { return }
                let x = Self.rubber(drag.from - value.translation.width, reach: reach, width: width)
                if reduceMotion {
                    setOffset(hunk.id, x)
                } else {
                    withAnimation(DiffMotion.track) { setOffset(hunk.id, x) }
                }
            }
            .onEnded { value in
                guard let state = drag else { return }
                drag = nil
                guard state.horizontal, state.hunk == hunk.id else { return }
                let projected = state.from - value.predictedEndTranslation.width
                let target = min(max(0, projected), reach)
                if reduceMotion {
                    setOffset(hunk.id, target)
                } else {
                    let travel = abs(target - hunkOffset(hunk.id))
                    withAnimation(DiffMotion.settle(travel: travel)) { setOffset(hunk.id, target) }
                }
            }
    }

    /// Past either end the text follows the finger less and less: Apple's
    /// rubber band, `d·c·w / (d·c + w)` with c = 0.55 over the column width.
    private static func rubber(_ x: CGFloat, reach: CGFloat, width: CGFloat) -> CGFloat {
        func band(_ d: CGFloat) -> CGFloat { d * 0.55 * width / (d * 0.55 + width) }
        if x < 0 { return -band(-x) }
        if x > reach { return reach + band(x - reach) }
        return x
    }
}

/// A hunk's sticky row, the desktop's table header: medium muted words on
/// the page's own ground (opaque, so lines pass under it when it pins) over
/// a hairline; the file when the document spans several, the line range,
/// `+n −m` for the hunk.
private struct DiffHunkHeader: View {
    let hunk: DiffHunk
    let showFile: Bool
    let height: CGFloat

    var body: some View {
        HStack(spacing: 8) {
            if showFile, let file = hunk.file {
                Text(Board.fileName(file))
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Ink.muted)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
            Text(hunk.range)
                .font(.footnote.weight(showFile ? .regular : .medium))
                .foregroundStyle(Ink.muted)
                .monospacedDigit()
                .lineLimit(1)
            Spacer(minLength: 8)
            ChangeStat(adds: hunk.adds, dels: hunk.dels)
        }
        .padding(.horizontal, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(height: height)
        .background(Surface.background)
        .overlay(alignment: .bottom) { Hairline() }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(hunk.accessibilityLabel)
        .accessibilityAddTraits(.isHeader)
    }
}

/// One line: the number faint and right-aligned, the sign medium in the
/// line's ink, then the text in the pinned-gutter column, clipped and shifted by
/// the hunk's offset. The tint sits behind the whole row, as on the desktop
/// (FilePreview.tsx, `add-bg` and `del-bg`): no bar on the leading edge, the
/// sign at medium, the text in `foreground`. A line past `LineWindow.whole` draws only the columns in view
/// (`DiffLineSlice`); a shorter one is laid out whole, as it always was.
private struct DiffLineRow: View, Equatable {
    let line: DiffLine
    let metrics: DiffMetrics
    let numberWidth: CGFloat
    let textWidth: CGFloat
    let offset: CGFloat

    var body: some View {
        let wash = DiffPalette.wash(line.kind)
        HStack(spacing: 0) {
            Text(line.number.map { String($0) } ?? "")
                .foregroundStyle(.tertiary)
                .frame(width: numberWidth, alignment: .trailing)
                .padding(.leading, 8)
            Text(DiffPalette.sign(line.kind))
                .fontWeight(.medium)
                .foregroundStyle(DiffPalette.ink(line.kind) ?? .clear)
                .frame(width: metrics.charWidth + 12)
            Group {
                if line.text.utf8.count > LineWindow.whole {
                    DiffLineSlice(text: line.text, offset: offset, width: textWidth, charWidth: metrics.charWidth)
                } else {
                    // At most `LineWindow.whole` columns: a text this size is laid out whole.
                    Text(line.text)
                        .fixedSize(horizontal: true, vertical: false)
                        .offset(x: -offset)
                }
            }
            .foregroundStyle(.primary)
            .frame(width: textWidth, alignment: .leading)
            .clipped()
        }
        .font(.system(.footnote, design: .monospaced))
        .lineLimit(1)
        .frame(height: metrics.rowHeight)
        // A shape, not a bare Color: a Color background inside a scroll
        // container takes the container's corner rounding on iOS 26.
        .background {
            if let wash {
                Rectangle().fill(wash)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText)
    }

    private var accessibilityText: String {
        let what = switch line.kind {
        case .add: "Added"
        case .del: "Removed"
        case .context: "Line"
        }
        let number = line.number.map { " \($0)" } ?? ""
        return "\(what)\(number): \(line.text.isEmpty ? "blank" : line.text)"
    }

    static func == (a: DiffLineRow, b: DiffLineRow) -> Bool {
        a.line == b.line && a.metrics == b.metrics && a.numberWidth == b.numberWidth && a.textWidth == b.textWidth && a.offset == b.offset
    }
}

/// A long line's text in its column: only the columns in view and a margin either side (`LineWindow`), shifted
/// to stand where the whole line would. A diff line has no length cap, and a minified bundle's line laid out
/// whole is one text hundreds of thousands of points wide, drawn into a layer far past what the screen can
/// hold; a sideways drag then moved all of it each frame. The hunk's offset is this view's animatable value,
/// so a settle after a throw cuts the line again on every frame and it glides with the short lines beside it.
/// Nonisolated, as a shape is: the animatable value is plain data, and `body` alone is the main actor's.
private nonisolated struct DiffLineSlice: View, Animatable {
    let text: String
    var offset: CGFloat
    let width: CGFloat
    let charWidth: CGFloat

    var animatableData: CGFloat {
        get { offset }
        set { offset = newValue }
    }

    @MainActor var body: some View {
        let slice = LineWindow.slice(text, offset: offset, width: width, charWidth: charWidth)
        Text(slice.text)
            // The slice is the columns in view and two margins: its width is bounded whatever the line's length.
            .fixedSize(horizontal: true, vertical: false)
            .offset(x: -slice.shift)
    }
}
