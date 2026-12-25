import SwiftUI
import TempCodeClient
import TempCodeContract

// His servers on the phone (docs/agents/servers.md "14. The phone"): the desktop's Servers page in the phone's own
// design. Home keeps them; everything here is asked of home's own socket (`serversHome`).

/// Home's Servers row, under Masters. An act that waits marks its thread's row, as every ask does.
struct ServersEntryRow: View {
    @Environment(ShellNavigator.self) private var navigator
    @ScaledMetric(relativeTo: .subheadline) private var icon: CGFloat = Layout.glyphWidth

    var body: some View {
        Button { navigator.open(.servers) } label: {
            HStack(alignment: .top, spacing: Layout.rowGap) {
                Glyph(.serverRack)
                    .foregroundStyle(.secondary)
                    .frame(width: icon, height: icon)
                Text("Servers")
                    .textStep(.title)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.vertical, Layout.rowVertical)
            .frame(minHeight: Layout.rowHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
        .tcRow()
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("home-servers")
    }
}

/// His servers as home keeps them, or the one line why there are none to show. A state that was here stays while home
/// is away, so a screen he comes back to is there at once.
struct ServersKept<Content: View, Waiting: View>: View {
    /// Sign-ins that wait stand over it. Not over a list beside a screen that has them (the iPad's).
    var asks = true
    @ViewBuilder let content: (EnvironmentClient, ServersState) -> Content
    @ViewBuilder let waiting: () -> Waiting
    @Environment(AppModel.self) private var model

    var body: some View {
        let home = serversHome(model.registry)
        Group {
            if let home, let state = home.servers.state {
                if state.service.state == .absent {
                    EmptyState("Servers is not set up", icon: .serverRack, detail: state.service.why ?? "Set it up in Docket on your computer.")
                } else {
                    content(home, state)
                }
            } else if let home, let refused = home.servers.refused {
                EmptyState("Couldn’t load your servers", icon: .serverRack, detail: refused) {
                    Button("Try Again") { Task { await home.servers.again() } }.tcButton(.secondary, size: .small)
                }
            } else if home == nil || home?.status.lastError != nil {
                EmptyState("Couldn’t load your servers", icon: .serverRack, detail: ServersError.outOfReach)
            } else {
                waiting()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .safeAreaInset(edge: .top, spacing: 0) {
            if asks, let home, let state = home.servers.state, state.live.contains(where: { $0.asks != nil }) {
                VStack(spacing: Layout.rowGap) { ServerSignInCards(home: home, asks: signInsWaiting(state, home: home, model.registry)) }
                    .padding(.horizontal, Layout.textEdge)
                    .padding(.vertical, Layout.rowVertical)
            }
        }
        .tcGround()
        .task(id: home?.environment.id) { await home?.servers.watch() }
    }
}

extension ServersKept where Waiting == ProgressView<EmptyView, EmptyView> {
    init(@ViewBuilder content: @escaping (EnvironmentClient, ServersState) -> Content) {
        self.init(content: content) { ProgressView() }
    }
}

/// Every server, by group in his order. A press opens the server's page. Adding one stays on the computer.
struct ServersScreen: View {
    @State private var query = ""

    var body: some View {
        ServersKept(asks: !DeskDevice.pad) { home, state in
            ServersList(home: home, state: state, query: query)
        } waiting: {
            Bones(inset: Layout.textEdge) {
                ForEach(0..<8, id: \.self) { _ in ServerLine.sample }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find a server")
        .navigationTitle("Servers")
        .tcTitle("Servers")
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("servers")
    }
}

private struct ServersList: View {
    let home: EnvironmentClient
    let state: ServersState
    let query: String
    @Environment(ShellNavigator.self) private var navigator

    var body: some View {
        let groups = ServerList.groups(state.groups, servers: state.servers, find: query)
        let live = Dictionary(state.live.map { ($0.serverId, $0) }, uniquingKeysWith: { _, last in last })
        let asks = Set(state.waits.flatMap(\.serverIds))
        // a list with no group in it needs no heading over all of it
        let headed = groups.contains { $0.group != nil }
        List {
            ServersNotice(home: home)
            ForEach(groups) { group in
                Section {
                    ForEach(group.servers, id: \.id) { server in
                        row(server, ServerList.rowState(live[server.id], asks: asks.contains(server.id) || live[server.id]?.asks != nil))
                    }
                } header: {
                    if headed { SectionHeader(group.name) }
                }
            }
        }
        .tcList()
        .overlay {
            if state.servers.isEmpty {
                EmptyState("No servers yet", icon: .serverRack, detail: "Add one in Docket on your computer.")
            } else if groups.isEmpty {
                EmptyState("No server matches")
            }
        }
    }

    private func row(_ server: ServerRow, _ says: ServerList.RowState) -> some View {
        let marked = DeskDevice.pad && navigator.detailRoot == .server(id: server.id)
        return Button { navigator.open(.server(id: server.id)) } label: {
            ServerLine(name: server.name, address: server.host, says: says)
        }
        .buttonStyle(.pressable)
        .contextMenu { ServerActions(home: home, state: state, server: server) }
        .deskRow("server-\(server.id)", selected: marked)
        .tcRow(DeskDevice.pad ? .selected(marked) : .plain)
        .accessibilityIdentifier("server-row-\(server.name)")
    }
}

/// One server in the list: its state's mark, its name, and its address or the one word that matters more.
struct ServerLine: View {
    let name: String
    let address: String
    let says: ServerList.RowState
    @ScaledMetric(relativeTo: .subheadline) private var column: CGFloat = Layout.markWidth
    @Environment(\.dynamicTypeSize) private var typeSize

    static var sample: ServerLine { ServerLine(name: "atlas-web-1", address: "203.0.113.10", says: .init()) }

    var body: some View {
        let large = typeSize.isAccessibilitySize
        let line = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Layout.rowGap))
        HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
            ServerMark(mark: says.mark)
                .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + column / 3 }
            line {
                Text(name)
                    .textStep(.title, tint: says.word == "Offline" ? Ink.muted : nil)
                    .lineLimit(large ? 3 : 1)
                    .layoutPriority(1)
                if !large { Spacer(minLength: 0) }
                Text(says.word ?? address)
                    .textStep(.meta)
                    .monospacedDigit()
                    .lineLimit(large ? 3 : 1)
                    .truncationMode(.middle)
            }
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// A server's state in the mark column: a still dot while it is connected, nothing at rest.
struct ServerMark: View {
    let mark: ServerList.Mark?
    @ScaledMetric(relativeTo: .subheadline) private var column = Layout.markWidth
    @ScaledMetric(relativeTo: .subheadline) private var dot = RailMark.unreadDot

    var body: some View {
        ZStack {
            switch mark {
            case .open: Circle().fill(Ink.muted).frame(width: dot, height: dot).accessibilityLabel("Connected")
            case .connecting: ProgressView().controlSize(.mini).accessibilityLabel("Connecting")
            case .needsYou: Glyph(.tcStatusNeedsYou, size: .small, label: "Needs you").foregroundStyle(Tint.warning)
            case nil: Color.clear
            }
        }
        .frame(width: column, height: column)
        .animation(Motion.crossFade, value: mark)
        .accessibilityHidden(mark == nil)
    }
}

/// The one thing in the way of everything, over the rows; nothing while all is well.
struct ServersNotice: View {
    let home: EnvironmentClient

    var body: some View {
        if let notice = ServerSaid.notice(home.servers.state?.service, linked: home.servers.linked) {
            HStack(spacing: Layout.rowGap) {
                if notice.waits { ProgressView().controlSize(.small) }
                Text(notice.words)
                    .textStep(.meta, tint: Ink.foreground)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.vertical, Layout.rowVertical)
            .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
            .tcRow()
            .accessibilityIdentifier("servers-notice")
        }
    }
}

/// What can be done to a server from its row's menu and its page's, in the desktop menu's order.
struct ServerActions: View {
    let home: EnvironmentClient
    let state: ServersState
    let server: ServerRow
    @Environment(ShellNavigator.self) private var navigator

    var body: some View {
        Button("Files", icon: .folder) { navigator.open(.serverFolder(serverId: server.id, path: nil)) }
        Divider()
        Button("Copy Address", icon: .docOnDoc) { UIPasteboard.general.string = ServerList.address(server) }
    }
}
