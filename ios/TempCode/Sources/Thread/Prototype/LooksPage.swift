import SwiftUI
import TempCodeClient
import TempCodeContract

/// A prototype thread's Looks segment (docs/IOS-DESIGN.md "Prototype: the
/// looks are the hero"; the desktop's PrototypeView and RoundsGrid): one
/// line of state at the top, then the rounds newest first, the newest open
/// and each earlier one folded under its own row. One column of tiles on a
/// phone; a grid whose columns come from the width elsewhere. The looks are
/// read when the page shows (`looks.get`) and kept by the `looks` push.
struct LooksPage: View {
    let client: EnvironmentClient
    let sessionId: String
    let session: SessionMeta?
    /// The earlier rounds he opened, for the page's life.
    @State private var opened: Set<Int> = []
    @State private var stage: LookStageRoute?
    @State private var width: CGFloat = 0
    @Environment(ShellNavigator.self) private var navigator: ShellNavigator?

    var body: some View {
        let state = client.looks[sessionId]
        Group {
            if let doc = state?.doc, !doc.looks.isEmpty {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        content(doc)
                    }
                    .padding(.horizontal, Layout.textEdge)
                    .padding(.bottom, Layout.headingAbove)
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            } else if state?.doc != nil {
                EmptyState("No looks yet")
            } else if let error = state?.error {
                EmptyState("Couldn't load the looks", detail: error.message) {
                    Button("Retry") { Task { await client.loadLooks(sessionId) } }
                        .tcButton(.secondary, size: .small)
                }
            } else {
                ScrollView {
                    Bones {
                        VStack(alignment: .leading, spacing: LooksLayout.tileGap) {
                            Text("Showing you 4 looks").textStep(.title)
                            BoneBlock(height: LooksLayout.stageColumn * 0.6)
                        }
                    }
                    .padding(.horizontal, Layout.textEdge)
                    .padding(.top, MasterLayout.headTop)
                }
            }
        }
        .tcGround()
        .task(id: client.status.transport == .open) {
            guard client.status.transport == .open else { return }
            await client.loadLooks(sessionId)
        }
        .onChange(of: state?.doc?.looks.count ?? 0, initial: true) { testOpen(client.looks[sessionId]?.doc) }
        .navigationDestination(item: $stage) { route in
            LookStage(client: client, route: route).sidebarButtonPage().deskBack { stage = nil }
        }
    }

    /// A look on the stage: pushed on the shell's detail stack (`Route.look`), else here where no shell holds the page.
    private func showStage(_ route: LookStageRoute) {
        if let navigator {
            navigator.detailStack.append(Route.look(environmentId: route.environmentId, sessionId: route.sessionId, lookId: route.lookId))
        } else {
            stage = route
        }
    }

    @ViewBuilder
    private func content(_ doc: ThreadLooks) -> some View {
        let rounds = LookRules.roundsOf(doc.looks)
        let thread = session.map(LooksThread.init) ?? LooksThread(status: .idle)
        if let line = LookRules.stateLine(thread, doc) {
            Text(line)
                .textStep(.title)
                .padding(.top, MasterLayout.headTop)
                .padding(.bottom, LooksLayout.tileGap)
                .accessibilityIdentifier("looks-state")
        }
        ForEach(rounds) { round in
            let newest = round.round == rounds.first?.round
            if newest {
                if rounds.count > 1 {
                    Text(LookRules.roundTitle(round.round))
                        .textStep(.heading)
                        .padding(.bottom, Layout.headingBelow)
                }
                grid(doc, round.looks)
            } else {
                RoundFold(round: round.round, facts: LookRules.roundFacts(doc, round: round.round), open: opened.contains(round.round)) {
                    withAnimation(Motion.rowAppear) {
                        if opened.contains(round.round) { opened.remove(round.round) } else { opened.insert(round.round) }
                    }
                }
                .padding(.top, round.round == rounds.dropFirst().first?.round ? Layout.headingAbove - Layout.sectionGap : 0)
                if opened.contains(round.round) {
                    grid(doc, round.looks)
                        .padding(.bottom, LooksLayout.tileGap)
                }
            }
        }
        if let block = client.operateBlock {
            Text(block.text(now: Date().timeIntervalSince1970 * 1000))
                .textStep(.meta)
                .padding(.top, Layout.headingAbove)
        }
    }

    /// The proof's `TC_TEST_OPEN` (TestHooks.swift): `look`, `compare` and `notes` open the newest round's first look on
    /// the stage, `prototypes` pushes the project's Prototypes page. Nil in a Release build.
    private func testOpen(_ doc: ThreadLooks?) {
        guard let open = TestHooks.open, let doc, let first = LookRules.roundsOf(doc.looks).first?.looks.first else { return }
        switch open {
        case "look", "compare", "notes":
            guard TestHooks.once("looks-stage") else { return }
            let route = LookStageRoute(environmentId: client.environment.id, sessionId: sessionId, lookId: first.id)
            // After the launch's own route has settled: a push while the split still writes its columns is undone.
            Task {
                try? await Task.sleep(for: .seconds(ShellPose.foldSettle * 4))
                showStage(route)
            }
        case "prototypes":
            guard let projectId = session?.projectId, let navigator, TestHooks.once("looks-prototypes") else { return }
            Task {
                try? await Task.sleep(for: .seconds(ShellPose.foldSettle * 4))
                navigator.detailStack.append(Route.prototypes(environmentId: client.environment.id, projectId: projectId))
            }
        default:
            break
        }
    }

    private func grid(_ doc: ThreadLooks, _ looks: [Look]) -> some View {
        let columns = LookRules.gridColumns(width: width - 2 * Layout.textEdge, spacing: LooksLayout.tileGap)
        return LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: LooksLayout.tileGap, alignment: .top), count: columns), alignment: .leading, spacing: LooksLayout.tileGap * 2) {
            ForEach(looks, id: \.id) { look in
                LookTile(client: client, doc: doc, look: look, inGrid: columns > 1) {
                    showStage(LookStageRoute(environmentId: client.environment.id, sessionId: sessionId, lookId: look.id))
                }
            }
        }
    }
}

/// An earlier round folded under its row: the chevron that turns as it opens, "Round 1" and its count (with
/// what he picked from it), drawn as the master board's folds are.
struct RoundFold: View {
    let round: Int
    let facts: String
    let open: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                Glyph(.chevronRight, size: .small)
                    .foregroundStyle(Ink.muted)
                    .rotationEffect(.degrees(open ? 90 : 0))
                Text(LookRules.roundTitle(round))
                    .textStep(.title)
                Text(facts)
                    .textStep(.meta)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .frame(minHeight: Layout.rowHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressableStatic)
        .accessibilityValue(open ? "Open" : "Closed")
        .accessibilityIdentifier("round-fold-\(round)")
    }
}
