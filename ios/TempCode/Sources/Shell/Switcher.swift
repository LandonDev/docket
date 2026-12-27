import SwiftUI
import TempCodeClient
import TempCodeContract

/// The switcher (docs/IOS-DESIGN.md "Moving about"): from any thread to the last ones, to what needs him, and to any job
/// or repo, two taps each. One button at the end of the composer's row, under the thumb, and its sheet. Only in a stack:
/// beside the list it would say the list twice.
struct SwitcherButton: View {
    @Environment(NavigationRouter.self) private var router
    @Environment(\.shellPose) private var pose

    var body: some View {
        if !pose.isSplit {
            Button { router.switching = true } label: {
                Glyph(.squareStack, size: .small)
                    .foregroundStyle(.secondary)
                    .rowHit()
                    // 44 pt across, out to the box's edge, while it lays out at its glyph's width.
                    .padding(.horizontal, ComposerMetrics.rowHitOutset)
                    .contentShape(Rectangle())
                    .padding(.horizontal, -ComposerMetrics.rowHitOutset)
            }
            .buttonStyle(.pressableStatic)
            .fixedSize()
            .layoutPriority(1)
            .accessibilityLabel("Go to another thread")
            .accessibilityIdentifier("switcher")
        }
    }
}

extension EnvironmentValues {
    /// What a tap on a row of the one list does where the list is not in a column of the shell: the switcher's sheet.
    @Entry var openRoute: ((Route) -> Void)? = nil
}

/// The switcher's sheet over every tab. A pick goes the way a link does (`ShellNavigator.arrive`): its tab, the thread
/// over its page.
struct SwitcherHost: ViewModifier {
    @Environment(NavigationRouter.self) private var router
    /// The tab's on screen: the thread its detail shows is not offered again.
    let navigator: ShellNavigator

    func body(content: Content) -> some View {
        @Bindable var router = router
        content.sheet(isPresented: $router.switching) {
            SwitcherSheet(shown: ShellPaths.shown(navigator.detailRoot).map { "\($0.environmentId):\($0.sessionId)" })
                .environment(navigator)
                .environment(\.openRoute) { route in
                    router.switching = false
                    router.pending = route
                }
        }
    }
}

private struct SwitcherSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// As they stood when the sheet rose, so no row moves under his finger.
    @State private var recent: [String]
    @State private var needs: [String]
    @State private var whole = false
    @State private var feed: Feed?
    @State private var cues: [String: HomeModel.Cue] = [:]

    init(shown: String?) {
        let recent = ThreadTrailStore.shared.trail.ids.filter { $0 != shown }
        _recent = State(initialValue: recent)
        // A thread is named once: under Recent where it is there.
        let last = Set(recent.prefix(Self.last))
        let waiting = NeedsYouFeed.shared.rows.compactMap { row in row.sessionId.map { "\(row.environmentId):\($0)" } }
        _needs = State(initialValue: waiting.reduce(into: []) { if $1 != shown, !last.contains($1), !$0.contains($1) { $0.append($1) } })
    }

    /// How many of the last threads it lists, and how many that need him before he asks for the rest.
    private nonisolated static let last = 3, first = 3

    var body: some View {
        let list = feed ?? read()
        let cut = whole || list.needs.count <= Self.first + 1 ? list.needs.count : Self.first
        NavigationStack {
            List {
                if !list.recent.isEmpty {
                    Section {
                        ForEach(list.recent) { ThreadPageRow(row: $0, cue: cues[$0.id]) }
                    } header: { SectionHeader("Recent") }
                }
                if !list.needs.isEmpty {
                    Section {
                        ForEach(list.needs.prefix(cut)) { ThreadPageRow(row: $0, cue: cues[$0.id]) }
                        if cut < list.needs.count {
                            Button { whole = true } label: { DimRow("\(list.needs.count - cut) more") }
                                .buttonStyle(.pressable)
                                .tcRow()
                        }
                    } header: { SectionHeader("Needs you") }
                }
                Section {
                    MastersEntryRow()
                    WorkspaceEntryRow(row: list.home.chats)
                    ForEach(list.home.rows) { WorkspaceEntryRow(row: $0, hint: list.home.hints[$0.id]) }
                } header: {
                    if !list.recent.isEmpty || !list.needs.isEmpty { SectionHeader("Workspaces") }
                }
            }
            .tcList()
            .needsYouCues(list.recent + list.needs.prefix(cut), into: $cues)
            .navigationTitle("Go To")
            .tcTitle("Go To")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
        }
        // The whole height: the workspaces stand under the threads, low and on screen without a scroll.
        .tcSheet(.editor)
        .task {
            await Shapes.follow(model.registry, from: feed) { [recent, needs] in Feed($0, $1, order: $2, recent: recent, needs: needs) } keep: { feed = $0 }
        }
    }

    private func read() -> Feed {
        let input = Shapes.input(model.registry)
        return Feed(input, Shapes.shape(input), order: WorkspaceOrderStore.shared.order, recent: recent, needs: needs)
    }

    private nonisolated struct Feed: Equatable, Sendable {
        let recent: [WorkspacePage.Row]
        let needs: [WorkspacePage.Row]
        let home: HomeFeed

        init(_ input: Shapes.Input, _ shape: WorkspaceShape, order: [String], recent: [String], needs: [String]) {
            self.recent = Array(shape.rows(of: recent).prefix(SwitcherSheet.last))
            self.needs = shape.rows(of: needs)
            home = HomeFeed(input, shape, order: order)
        }
    }
}
