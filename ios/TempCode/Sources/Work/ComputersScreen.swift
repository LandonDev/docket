import SwiftUI
import TempCodeClient
import TempCodeContract

/// Every computer being driven now, on every connected host (`useComputers` in src/renderer/src/lib/computers.ts):
/// each host's rows, joined to its threads' titles.
@MainActor
enum ComputerEntries {
    static func tiles(_ clients: [EnvironmentClient]) -> [ComputerTile] {
        let byId = Dictionary(clients.map { ($0.environment.id, $0) }, uniquingKeysWith: { first, _ in first })
        return ComputerTiles.tiles(
            byHost: byId.mapValues(\.computerRows),
            titleOf: { host, thread in byId[host]?.session(thread)?.title },
            nameOf: { host in byId[host]?.environment.name ?? host },
            paneOf: { host, thread in byId[host].map { pane(of: thread, on: $0) } ?? thread }
        )
    }

    /// The thread whose Work pane holds `thread`'s browser: its root, by the parent chain the phone holds (`threadRoot`).
    static func pane(of thread: String, on client: EnvironmentClient) -> String {
        var at = thread
        for _ in 0..<64 {
            guard let parent = client.session(at)?.parentId else { break }
            at = parent
        }
        return at
    }
}

/// His computers whose whole screen the phone may show, a tile each (`ScreenMachines.of`), in the hosts' order, each with
/// the client of the lane the box relays it on.
@MainActor
enum ScreenEntries {
    static func machines(_ clients: [EnvironmentClient]) -> [(machine: ScreenMachine, client: EnvironmentClient)] {
        let candidates = clients.map { ScreenMachines.Candidate(id: $0.environment.id, name: $0.environment.name, presence: $0.presence, mayWatch: $0.work.may(.videoOpen)) }
        return ScreenMachines.of(candidates).compactMap { machine in clients.first { $0.environment.id == machine.id }.map { (machine, $0) } }
    }
}

/// The Work list's Computers row shows while anything is being driven on a connected host, a host keeps the Windows VM
/// or a computer of his can show its screen (`WorkList.sections`).
enum ComputersGlyph {
    /// a held computer act's glyph (`WorkGlyph` for `.computerAct`): the same machine
    static let row = "macwindow"
}

/// The Computers list (docs/IOS-DESIGN.md "Work on the phone"): the Windows VM a host keeps, with Wake and Sleep,
/// then a tile per live session, the one that acted last first: the picture at the list's width, live where the host gives a stream and one muted line where it does not;
/// the thread's title, which opens the thread; what it is doing and where it runs. A tap on the picture opens it full
/// screen, where Take Over, Hand Back and Stop are. Then a tile a computer of his whose whole screen it may show.
/// The computers named away, in their one state's words (`ComputersState.awayWords`): "Mac mini is asleep and the box
/// is offline".
@MainActor
func awayWords(_ names: [String], of clients: [EnvironmentClient]) -> String {
    ComputersState.awayWords(names.map { name in
        clients.first { $0.environment.name == name }?.hostState ?? HostState(name: name, link: .offline(since: nil, why: nil))
    })
}

struct ComputersScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator

    var body: some View {
        let clients = model.registry.ordered
        let tiles = ComputerEntries.tiles(clients)
        let machines = clients.filter { $0.work.isOn && WinvmWords.shows($0.work.winvm) }
        let screens = ScreenEntries.machines(clients)
        let hosts = clients.map { ComputersState.Host(name: $0.environment.name, linked: $0.work.linked, read: $0.computersRead, failure: $0.computersFailure) }
        let failed = clients.filter { $0.work.linked && $0.computersFailure != nil }
        List {
            // A connected host whose read failed: its words and Try Again, over whatever it said last.
            ForEach(failed, id: \.environment.id) { client in
                Section {
                    FailedRead(words: ComputersState.failedLine(WorkSearch.nameInLine(client.environment.name), failure: client.computersFailure ?? ""),
                               retry: { await client.readComputers() }, identifier: "computers-failed", tint: Tint.destructiveText)
                }
            }
            // The Windows VM a host keeps (M5b): how it stands, and Wake or Sleep for a key that may.
            ForEach(machines, id: \.environment.id) { client in
                if let state = client.work.winvm {
                    Section { WinvmRow(client: client, state: state) }
                }
            }
            ForEach(tiles) { tile in
                if let client = clients.first(where: { $0.environment.id == tile.host }) {
                    Section { ComputerTileView(client: client, tile: tile) }
                }
            }
            // After what runs now, a computer's whole screen (docs/agents/live-video.md "The phone"): it plays only once he taps Watch.
            ForEach(screens, id: \.machine.id) { screen in
                Section { ScreenTileView(client: screen.client, machine: screen.machine) }
            }
            // Live tiles from one computer while another is away: the list says whose it is not, once, quietly.
            let away = ComputersState.away(hosts)
            if !(tiles.isEmpty && machines.isEmpty && screens.isEmpty && failed.isEmpty), !away.isEmpty {
                Section {} footer: {
                    // On the column's ground, never the system's footer band (`tcFooter`).
                    Group {
                        Text("\(awayWords(away, of: clients)).")
                            .textStep(.meta)
                    }
                    .tcFooter()
                }
            }
        }
        .tcList()
        .overlay {
            if tiles.isEmpty, machines.isEmpty, screens.isEmpty {
                // A failed read is its row above, a first read waits, hosts all away are named, and an idle list names
                // the ones away (`ComputersState`).
                switch ComputersState.of(hosts) {
                case .failed:
                    EmptyView()
                case .reading:
                    ProgressView()
                case .away(let names):
                    EmptyState(awayWords(names, of: clients), icon: Icon(named: ComputersGlyph.row))
                case .idle(let away):
                    EmptyState("No Computer in Use", icon: Icon(named: ComputersGlyph.row),
                               detail: away.isEmpty ? nil : "\(awayWords(away, of: clients)).")
                }
            }
        }
        .navigationTitle("Computers")
        .tcTitle("Computers")
        .accessibilityIdentifier("computers")
        #if DEBUG
        .onChange(of: tiles.count, initial: true) { _, count in LayoutProbe.note("computerTiles", "\(count)") }
        #endif
    }
}

/// The Windows VM: its name, how it stands in a few words (the step it is on while it moves, the last thing that went
/// wrong in the destructive ink), and the one press it offers: Wake while it sleeps, Sleep while it is awake. The
/// `work.winvm` push keeps the row in step while Wake waits for Windows.
private struct WinvmRow: View {
    let client: EnvironmentClient
    let state: WinvmStatePhone
    @State private var pressing = false
    @State private var error: String?

    var body: some View {
        HStack(spacing: Layout.rowGap) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Windows VM").textStep(.title, weight: .medium)
                Text(WinvmWords.line(state)).textStep(.meta).lineLimit(2)
                if let error = error ?? state.error {
                    Text(error).textStep(.meta, tint: Tint.destructiveText).lineLimit(3)
                }
            }
            Spacer(minLength: 8)
            if pressing || WinvmWords.moving(state) {
                ProgressView()
            } else if let press = WinvmWords.press(state), client.work.may(press == .wake ? .winvmWake : .winvmSleep) {
                Button(press == .wake ? "Wake" : "Sleep") { Task { await run(press) } }
                    .tcButton(.secondary, size: .small)
                    .accessibilityIdentifier("winvm-\(press == .wake ? "wake" : "sleep")")
            }
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .tcRow()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("winvm-row")
    }

    private func run(_ press: WinvmWords.Press) async {
        pressing = true
        error = nil
        defer { pressing = false }
        do {
            _ = try await (press == .wake ? client.work.wakeWinvm() : client.work.sleepWinvm())
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }
}

/// A computer's whole screen: the picture, or the Locked plate at its lock screen, then its name and "Whole screen".
private struct ScreenTileView: View {
    let client: EnvironmentClient
    let machine: ScreenMachine

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if machine.locked {
                LockedPlate()
            } else {
                LivePicture(client: client, threadId: machine.key, place: machine.name, screen: machine)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(machine.name).textStep(.title, weight: .medium).lineLimit(1)
                Text(ScreenMachines.line).textStep(.meta).lineLimit(1)
            }
        }
        .padding(.vertical, 12)
        .tcRow()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("screen-tile")
    }
}

/// A screen at its lock screen: no stream, and nothing there unlocks from the picture.
private struct LockedPlate: View {
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        ZStack {
            RoundedRectangle.fieldCorner.fill(Surface.sidebar)
            Label(ScreenMachines.locked, icon: .lock)
                .labelStyle(.tcGlyph(.small))
                .textStep(.meta, weight: .medium)
        }
        .aspectRatio(1.6, contentMode: .fit)
        .clipShape(RoundedRectangle.fieldCorner)
        .overlay { RoundedRectangle.fieldCorner.stroke(Edge.border, lineWidth: Hairline.thickness(scale: displayScale)) }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("screen-locked")
    }
}

private struct ComputerTileView: View {
    @Environment(ShellNavigator.self) private var navigator
    let client: EnvironmentClient
    let tile: ComputerTile

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            LivePicture(client: client, threadId: tile.threadId, place: tile.place)
            Button {
                navigator.open(.thread(environmentId: tile.host, sessionId: tile.threadId, seq: nil))
            } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(tile.title)
                        .textStep(.title, weight: .medium)
                        .lineLimit(1)
                    // What it is doing, then where it runs, told apart by weight, never joined with a dot.
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        if let doing { Text(doing).textStep(.meta).lineLimit(1) }
                        Text(tile.place).textStep(.meta, weight: .medium).lineLimit(1).layoutPriority(1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .accessibilityIdentifier("computer-tile-title")
        }
        .padding(.vertical, 12)
        .tcRow()
        .accessibilityIdentifier("computer-tile")
    }

    /// What it is doing, or that he drives it (`tileLine` on the desktop); where it runs is said beside it.
    private var doing: String? { tile.driving ? "You are driving" : tile.doing }
}
