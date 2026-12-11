import SwiftUI
import TempCodeClient
import TempCodeContract

/// The Work list: the Work tab's root, and the left column on the open Duo.
/// The places for every job at once, then a row a job, Work Chats, and the
/// foot (Review, the Digest, Computers while something is driven or a host keeps
/// the Windows VM, Connections while one does not work or a check failed). A place pushes its
/// list in this column; what he picks there opens in the detail. The rows and
/// their order are the client package's `WorkList.sections`; a place has a row
/// only once this build draws it (`WorkPlace.shipped`).
struct WorkListView: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    /// New Work workspace, from the Jobs header's +.
    @State private var addingWork = false
    /// The Work band as `followBand` last read it; nil before its first read, when the body reads it itself.
    @State private var band: [HomeSections.Entry]?

    var body: some View {
        let clients = model.registry.ordered
        let work = band ?? Self.workBand(clients)
        // Computers while something is driven, a host keeps the Windows VM or a computer of his can show its screen;
        // Connections while one does not work or a check failed (M5b).
        let computers = !ComputerEntries.tiles(clients).isEmpty || clients.contains { $0.work.isOn && WinvmWords.shows($0.work.winvm) } || !ScreenEntries.machines(clients).isEmpty
        let list = WorkList.sections(work: work, driving: computers, broken: ConnectionsFeed.shared.needsHim)
        List {
            Section {
                ForEach(list.places, id: \.self) { place in
                    WorkPlaceRow(place: place, count: place == .outbox ? OutboxEntries.count(clients) : 0, line: place == .today ? TodayFeed.store.line : nil)
                }
            }
            Section {
                ForEach(list.jobs) { WorkspaceEntryRow(entry: $0) }
            } header: {
                SectionHeader("Jobs") {
                    // Each entry only where some host's key may do it (KeyMay): never a press the host refuses.
                    if clients.contains(where: { $0.work.isOn && $0.work.may(.workspaceCreate) }) {
                        Button("New Job", icon: .plus) { addingWork = true }
                            .labelStyle(.iconOnly)
                            // An explicit ink, as the heading's title: the hierarchical secondary nests a step dimmer
                            // inside a section header and drew this, the phone's one way to make a job, near 1.9:1.
                            .foregroundStyle(Ink.muted)
                            .frame(minWidth: Layout.rowHeight, minHeight: Layout.rowHeight)
                            .contentShape(Rectangle())
                            .buttonStyle(.pressable)
                            .accessibilityIdentifier("new-work-workspace")
                    }
                }
            }
            Section {
                if let chats = list.chats { WorkspaceEntryRow(entry: chats) }
                ForEach(list.foot, id: \.self) { WorkPlaceRow(place: $0) }
                // While a show runs on one of his computers: its clicker, one row a computer.
                ForEach(clients.filter { $0.work.isOn && $0.work.may(.slidesShowPress) }, id: \.environment.id) { client in
                    if let live = ShowRows.running(Array(client.work.shows.values)) { ShowingRow(client: client, live: live) }
                }
            }
        }
        .tcList()
        // ↑, ↓ and Return with a keyboard (Desk/ListKeys.swift): the places, the jobs, Chats and the foot, in order.
        .listKeys(list.places.map(Self.placeKey) + list.jobs.map(\.id) + (list.chats.map { [$0.id] } ?? []) + list.foot.map(Self.placeKey), takesFocus: true, open: openKey)
        .navigationTitle("Work")
        .tcTitle("Work")
        .toolbar {
            // Capture (Work/Capture): one sheet for a note typed or said, a receipt, a photo or a file.
            if CaptureButton.offered(clients) {
                ToolbarItem(placement: .primaryAction) { CaptureButton() }
            }
            ToolbarItem(placement: .primaryAction) {
                Button("Work Settings", icon: .gearshape) { navigator.open(.workSettings) }
            }
            .highVisibility()
        }
        .listOnScreen("work")
        // Today's line on its row comes from Today's own store, fed from here before Today first opens.
        .task { TodayFeed.start(model.registry) }
        .task { await followBand() }
        // Connections and the VM's state, read when the list shows (the feed waits a few minutes between reads).
        .task(id: clients.filter { $0.work.isOn && $0.work.linked }.map(\.environment.id)) {
            await ConnectionsFeed.shared.read(clients)
            for client in clients where client.work.isOn && client.work.linked && client.work.winvm == nil && client.work.may(.winvmState) {
                _ = try? await client.work.winvmState()
            }
        }
        .sheet(isPresented: $addingWork) { NewWorkWorkspaceSheet() }
        #if DEBUG
        .task(id: model.ready) { if model.ready, TestHooks.sheet == "new-work" { try? await Task.sleep(for: .seconds(2)); addingWork = true } }
        #endif
    }
}

extension WorkListView {
    /// Home's Work band alone: each host with Work on, cut to its Work workspaces and Work threads before Home is
    /// built, so its Code half is built from nothing. The same rows as `HomeSections.home(…).work` of every host.
    static func workBand(_ clients: [EnvironmentClient]) -> [HomeSections.Entry] {
        let hosts = HomeRows.inputs(clients.filter { $0.work.isOn }).map { host in
            var host = host
            host.workspaces.removeAll { $0.kind != .work }
            host.sessions.removeAll { $0.scope != .work }
            return host
        }
        return HomeSections.home(hosts: hosts).work
    }

    /// The band, read under Observation off the body and kept only when it changed: a Code thread's push reads it
    /// again here, and the list draws again only when a Work row moved.
    private func followBand() async {
        while !Task.isCancelled {
            await withCheckedContinuation { (moved: CheckedContinuation<Void, Never>) in
                let next = withObservationTracking { Self.workBand(model.registry.ordered) } onChange: { moved.resume() }
                if band != next { band = next }
            }
            // Pushes that land together are read once.
            await Task.yield()
        }
    }

    /// Return on a marked row: what its tap opens.
    private func openKey(_ key: String) {
        if let place = Self.place(of: key) { navigator.open(.place(place)) } else { navigator.open(.workspace(key: key)) }
    }

    /// A place's key among the list's rows; a job's and Chats' are their entries' ids.
    static func placeKey(_ place: WorkPlace) -> String { "place:\(place.rawValue)" }
    static func place(of key: String) -> WorkPlace? {
        key.hasPrefix("place:") ? WorkPlace(rawValue: String(key.dropFirst("place:".count))) : nil
    }
}

/// A place's row on the Work list: its glyph in the mark column the job rows use, its
/// name at rest weight, and what waits there as a muted stamp. Held is not Needs you, so a
/// count is never amber. A navigation row: bare, no rule. Today's row says the day on a second line
/// (`TodayModel.workListLine`: "Budget sync at 2:00 PM", else what is due), never the
/// Outbox's count beside it.
struct WorkPlaceRow: View {
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.dynamicTypeSize) private var typeSize
    let place: WorkPlace
    var count = 0
    /// The line under the name; only Today's row has one.
    var line: String?
    @ScaledMetric(relativeTo: .subheadline) private var icon: CGFloat = Layout.glyphWidth

    /// The detail shows this place (an iPad's alone; read only there).
    private var marked: Bool { DeskDevice.pad && TempCodeClient.ListMark.holder(of: navigator.detailRoot) == .place(place) }

    var body: some View {
        Button { navigator.open(.place(place)) } label: {
            HStack(spacing: Layout.rowGap) {
                Glyph(place.icon)
                    .foregroundStyle(.secondary)
                    .frame(width: icon, height: icon)
                VStack(alignment: .leading, spacing: 1) {
                    Text(place.title)
                        .textStep(.title)
                    if let line {
                        Text(line)
                            .textStep(.meta)
                            // Wraps at accessibility sizes: "Budget sync at 2:00 PM" read whole, not cut short.
                            .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                    }
                }
                Spacer(minLength: 8)
                if count > 0 {
                    // The stamp step, muted: a count is a fact, never faint.
                    Text(count, format: .number)
                        .textStep(.stamp)
                        .contentTransition(.numericText())
                }
            }
            .padding(.vertical, Layout.rowVertical)
            .frame(minHeight: Layout.rowHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
        // The row's one fill: pressed, selected, the keys' mark or the pointer's (Desk/RowHover.swift), the iPad's alone.
        // On an iPad the place the detail shows (Mail, Tasks, Agenda) stands on the selected step (`ListMark`); a
        // phone's row is master's.
        .deskRow(WorkListView.placeKey(place), selected: marked)
        .tcRow(DeskDevice.pad ? .selected(marked) : .plain)
        .animation(Motion.numeric, value: count)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(count > 0 ? "\(place.title), \(count) \(place == .outbox ? "held" : "waiting")" : [place.title, line].compactMap { $0 }.joined(separator: ", "))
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
