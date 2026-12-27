import SwiftUI
import TempCodeClient
import TempCodeContract

/// The Today tab's page, and the left column on the open Duo: the day across every job (`TodayScreen`) under the places
/// for every job at once, as a job's page has its own over its threads (`PlaceTiles`). Under the tiles, only while they
/// say something: Computers while something is driven or a host keeps the Windows VM, Connections while one does not work
/// or a check failed, and a show that runs. The places and their order are the client package's `WorkList.sections`; one
/// is here only once this build draws it (`WorkPlace.shipped`). The jobs are Home's.
struct WorkListView: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator

    var body: some View {
        let clients = model.registry.ordered
        // Computers while something is driven, a host keeps the Windows VM or a computer of his can show its screen;
        // Connections while one does not work or a check failed (M5b).
        let computers = !ComputerEntries.tiles(clients).isEmpty || clients.contains { $0.work.isOn && WinvmWords.shows($0.work.winvm) } || !ScreenEntries.machines(clients).isEmpty
        let list = WorkList.sections(workOn: clients.contains { $0.work.isOn }, driving: computers, broken: ConnectionsFeed.shared.needsHim)
        let states: Set<WorkPlace> = [.computers, .connections]
        TodayScreen(head: AnyView(Section {
            PlaceTiles(first: tiles(list.places.filter { $0 != .today }, clients), more: tiles(list.foot.filter { !states.contains($0) }, clients), open: go)
            ForEach(list.foot.filter(states.contains), id: \.self) { WorkPlaceRow(place: $0) }
            // While a show runs on one of his computers: its clicker, one row a computer.
            ForEach(clients.filter { $0.work.isOn && $0.work.may(.slidesShowPress) }, id: \.environment.id) { client in
                if let live = ShowRows.running(Array(client.work.shows.values)) { ShowingRow(client: client, live: live) }
            }
        }))
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Work Settings", icon: .gearshape) { navigator.open(.workSettings) }
            }
            .highVisibility()
        }
        // Connections and the VM's state, read when the list shows (the feed waits a few minutes between reads).
        .task(id: clients.filter { $0.work.isOn && $0.work.linked }.map(\.environment.id)) {
            await ConnectionsFeed.shared.read(clients)
            for client in clients where client.work.isOn && client.work.linked && client.work.winvm == nil && client.work.may(.winvmState) {
                _ = try? await client.work.winvmState()
            }
        }
    }

    private func go(_ place: JobPlace) {
        if let route = place.route { navigator.open(route) }
    }

    private func tiles(_ places: [WorkPlace], _ clients: [EnvironmentClient]) -> [JobPlace] {
        places.map { place in
            JobPlace(id: "work-\(place.rawValue)", title: place.title, icon: place.icon, route: .place(place), count: place == .outbox ? OutboxEntries.count(clients) : 0)
        }
    }
}

/// A place's row, for one that shows only while it says something (Computers, Connections): its glyph in the mark column
/// and its name at rest weight. A navigation row: bare, no rule.
struct WorkPlaceRow: View {
    @Environment(ShellNavigator.self) private var navigator
    let place: WorkPlace
    @ScaledMetric(relativeTo: .subheadline) private var icon: CGFloat = Layout.glyphWidth

    var body: some View {
        Button { navigator.open(.place(place)) } label: {
            HStack(spacing: Layout.rowGap) {
                Glyph(place.icon)
                    .foregroundStyle(.secondary)
                    .frame(width: icon, height: icon)
                Text(place.title)
                    .textStep(.title)
                Spacer(minLength: 0)
            }
            .padding(.vertical, Layout.rowVertical)
            .frame(minHeight: Layout.rowHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
        .deskRow("work-\(place.rawValue)")
        .tcRow()
        .accessibilityIdentifier("work-\(place.rawValue)")
    }
}

extension WorkPlace {
    /// The place's name: its row, its list's title.
    var title: String {
        switch self {
        case .today: "Today"
        case .outbox: "Outbox"
        case .mail: "Mail"
        case .messages: "Messages"
        case .tasks: "Tasks"
        case .agenda: "Agenda"
        case .files: "Files"
        case .people: "People"
        case .review: "Review"
        case .digest: "Digest"
        case .computers: "Computers"
        case .connections: "Connections"
        }
    }

    /// One glyph a place, the same wherever the place is named.
    var icon: Icon { Icon(named: glyph) }

    /// The place's glyph by name (`Icon`'s raw value), for the places that keep names.
    var glyph: String {
        switch self {
        case .today: "sun.max"
        case .outbox: WorkGlyph.outbox
        case .mail: "envelope"
        case .messages: "bubble.left.and.bubble.right"
        case .tasks: "checkmark.circle"
        case .agenda: "calendar"
        case .files: "folder"
        case .people: "person.2"
        case .review: "chart.bar.doc.horizontal"
        case .digest: DigestScreen.glyph
        case .computers: ComputersGlyph.row
        case .connections: "link"
        }
    }
}

/// A place's list in the sidebar column (`Route.place`). `job` narrows a place
/// to one Work workspace where the place can be narrowed.
struct WorkPlaceList: View {
    let place: WorkPlace
    let job: String?

    var body: some View {
        switch place {
        case .outbox: OutboxScreen()
        case .digest: DigestScreen()
        case .computers: ComputersScreen()
        case .today: TodayScreen()
        // LifeOS's own screens for every job, in the detail (`ShellPaths.lifePlaces`); Mail with its Waiting On.
        case .mail: LifePlaceScreen(view: .mail, job: job)
        case .tasks: LifePlaceScreen(view: .tasks, job: job)
        case .agenda: LifePlaceScreen(view: .agenda, job: job)
        // Every job's conversations in the sidebar; one opens in the detail (`Route.chat`).
        case .messages: MessagesScreen(job: job)
        // Every job's people in the sidebar; a person's page opens in the detail (`Route.person`).
        case .people: PeopleScreen(job: job)
        // Every job's places in the sidebar; a folder pushes there (`Route.folder`), a file opens in the detail.
        case .files: FilesPlaceScreen(job: job)
        // The week across every job in the sidebar; a row's thing opens in the detail (Work/Review).
        case .review: ReviewScreen()
        // Each host's sign-ins and helpers, while one does not work (Work/Places, M5b).
        case .connections: ConnectionsScreen()
        }
    }
}

extension View {
    /// He opened a Work screen (a job's view, a place, the Digest): one count to the host `ScreenUse` names, sent each
    /// time the screen comes on and never waited on. Nothing is drawn, and a key that may not sends nothing.
    func countsScreenUse(_ route: Route) -> some View {
        modifier(ScreenUseCount(route: route))
    }
}

private struct ScreenUseCount: ViewModifier {
    @Environment(AppModel.self) private var model
    let route: Route
    /// This open's one chance: spent by its send, fresh again once the screen has left.
    @State private var latch = ScreenUse.OpenLatch()

    func body(content: Content) -> some View {
        let hosts = model.registry.ordered.map { client in
            ScreenUse.Host(id: client.environment.id, platform: client.status.lastHello?.build?.platform, workOn: client.work.isOn,
                           may: client.work.may(.useOpened), workspaces: client.workspaces.filter { $0.kind == .work })
        }
        let send = ScreenUse.of(route, hosts: hosts)
        // Ready once the host it goes to can take it: its socket up and the key acting there.
        let ready = send.flatMap { model.registry.client($0.environmentId) }.map { $0.operateBlock == nil } ?? false
        content
            // A restored route that comes on before its socket or workspace list waits for them, then counts once.
            .onChange(of: Wait(send: send, ready: ready), initial: true) { _, now in
                guard let go = latch.take(now.send, ready: now.ready), let client = model.registry.client(go.environmentId) else { return }
                // Its own task: the count goes even when he leaves the screen before the host answers.
                Task { await client.work.useOpened(go.params) }
            }
            .onDisappear { latch = ScreenUse.OpenLatch() }
    }

    private struct Wait: Equatable {
        let send: ScreenUse.Send?
        let ready: Bool
    }
}
