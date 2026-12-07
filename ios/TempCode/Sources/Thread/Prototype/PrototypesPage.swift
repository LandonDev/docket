import SwiftUI
import TempCodeClient
import TempCodeContract

/// A project's Prototypes page (docs/IOS-DESIGN.md "Prototype: the looks are
/// the hero"; the desktop's PrototypesView): every root prototype of the
/// project that has pinned a look, archived ones too, the one with the
/// newest look first, each its title line (which opens the thread) over its
/// newest round's tiles. One `looks.list` a paired host that holds a copy
/// of the project; the `looks` push keeps it current.
struct PrototypesPage: View {
    @Environment(AppModel.self) private var app
    let client: EnvironmentClient
    let projectId: String
    @State private var read: Set<String> = []
    @State private var failed: [String: String] = [:]
    @State private var stage: LookStageRoute?
    @Environment(ShellNavigator.self) private var navigator: ShellNavigator?
    @State private var width: CGFloat = 0

    /// Each paired host's copy of the project: this one, and the copies linked to it across hosts.
    private var copies: [(client: EnvironmentClient, projectId: String)] {
        let linkId = client.projects.first { $0.id == projectId }?.linkId
        return app.registry.ordered.compactMap { host in
            if host.environment.id == client.environment.id { return (host, projectId) }
            guard let linkId, let copy = host.projects.first(where: { $0.linkId == linkId }) else { return nil }
            return (host, copy.id)
        }
    }

    var body: some View {
        let copies = copies
        let rows = Self.rows(copies)
        let reading = copies.contains { !read.contains($0.client.environment.id) }
        Group {
            if !rows.isEmpty {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(rows, id: \.1.id) { host, row in
                            section(host, row)
                        }
                    }
                    .padding(.horizontal, Layout.textEdge)
                    .padding(.bottom, Layout.headingAbove)
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            } else if reading {
                ScrollView {
                    Bones {
                        VStack(alignment: .leading, spacing: LooksLayout.captionGap) {
                            Text("A prototype").textStep(.title, weight: .medium)
                            Text("Showing you 4 looks").textStep(.meta)
                            BoneBlock(height: LooksLayout.stageColumn * 0.6)
                                .padding(.top, LooksLayout.captionGap)
                        }
                    }
                    .padding(.horizontal, Layout.textEdge)
                    .padding(.top, MasterLayout.headTop)
                }
            } else if let failure = failed.values.first {
                EmptyState("Couldn't load the prototypes", detail: failure) {
                    Button("Retry") { Task { await load(copies) } }
                        .tcButton(.secondary, size: .small)
                }
            } else {
                EmptyState("No prototypes yet", icon: .rectangleSplit3x1)
            }
        }
        .tcGround()
        .navigationTitle("Prototypes")
        .tcTitle("Prototypes")
        .task(id: copies.map { "\($0.client.environment.id)|\($0.client.status.transport == .open)" }) { await load(copies) }
        .navigationDestination(item: $stage) { route in
            if let host = app.registry.client(route.environmentId) {
                LookStage(client: host, route: route).deskBack { stage = nil }
            }
        }
    }

    /// Every copy's rows, the one with the newest look first.
    private static func rows(_ copies: [(client: EnvironmentClient, projectId: String)]) -> [(EnvironmentClient, LookRules.PlaceRow)] {
        var out: [(EnvironmentClient, LookRules.PlaceRow)] = []
        for copy in copies {
            let host = copy.client
            let rows = LookRules.placeRows(host.listedSessions, docOf: { host.looks[$0.id]?.doc }, projectIds: [copy.projectId])
            out += rows.map { (host, $0) }
        }
        return out.sorted { a, b in a.1.at != b.1.at ? a.1.at > b.1.at : a.1.id < b.1.id }
    }

    /// A look on the stage: pushed on the shell's detail stack (`Route.look`), else here where no shell holds the page.
    private func showStage(_ route: LookStageRoute) {
        if let navigator {
            navigator.detailStack.append(Route.look(environmentId: route.environmentId, sessionId: route.sessionId, lookId: route.lookId))
        } else {
            stage = route
        }
    }

    private func section(_ host: EnvironmentClient, _ row: LookRules.PlaceRow) -> some View {
        let columns = LookRules.gridColumns(width: width - 2 * Layout.textEdge, spacing: LooksLayout.tileGap)
        return VStack(alignment: .leading, spacing: LooksLayout.tileGap) {
            NavigationLink(value: Route.thread(environmentId: host.environment.id, sessionId: row.meta.id, seq: nil)) {
                HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                    VStack(alignment: .leading, spacing: LooksLayout.lineGap) {
                        Text(row.meta.title.isEmpty ? "Untitled" : row.meta.title)
                            .textStep(.title, weight: .medium)
                            .lineLimit(2)
                        if let line = row.line {
                            Text(line)
                                .textStep(.meta)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Glyph(.chevronRight, size: .small)
                        .foregroundStyle(Ink.muted)
                }
                .frame(minHeight: Layout.rowHeight)
                .contentShape(Rectangle())
            }
            .buttonStyle(.pressableStatic)
            .accessibilityIdentifier("prototype-row-\(row.meta.id)")
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: LooksLayout.tileGap, alignment: .top), count: columns), alignment: .leading, spacing: LooksLayout.tileGap * 2) {
                ForEach(row.newest, id: \.id) { look in
                    LookTile(client: host, doc: row.doc, look: look, inGrid: columns > 1) {
                        showStage(LookStageRoute(environmentId: host.environment.id, sessionId: row.meta.id, lookId: look.id))
                    }
                }
            }
        }
        .padding(.top, Layout.headingAbove)
    }

    /// One `looks.list` a host that is open; a host away is no read to wait on, and is read again when its link opens.
    private func load(_ copies: [(client: EnvironmentClient, projectId: String)]) async {
        for copy in copies {
            let id = copy.client.environment.id
            guard copy.client.status.transport == .open else {
                read.insert(id)
                continue
            }
            do {
                _ = try await copy.client.loadProjectLooks(copy.projectId)
                failed[id] = nil
            } catch {
                failed[id] = ActionError.wrap(error).message
            }
            read.insert(id)
        }
    }
}
