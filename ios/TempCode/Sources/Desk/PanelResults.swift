import Observation
import SwiftUI
import TempCodeClient
import TempCodeContract

/// What the Results sheet draws, with no navigation chrome and no dismiss: the panel's Results section.
/// Its own scroll; rows from the 16 pt edge; the same read and the same Undo as the sheet (one model).
struct PanelResults: View {
    let client: EnvironmentClient
    let sessionId: String

    init(client: EnvironmentClient, sessionId: String) {
        self.client = client
        self.sessionId = sessionId
    }

    var body: some View {
        ResultsList(model: ResultsModel.shared(client, sessionId: sessionId), style: .panel)
            .accessibilityIdentifier("panel-results")
    }
}

/// A Work thread's Results (the desktop's right panel section): what the thread and its subagents changed that
/// lasts, newest first, in two groups. "Can undo" rows carry their way back ("Undo", or the pillar's own words);
/// "Can't undo" ones say what was written and where. An undone row stays, marked. The kit's list on the column's
/// ground (`\.columnGround`: the sheet's own in a sheet, the sidebar's in the panel), so the sheet and the panel
/// draw the same rows over one model per thread.
struct ResultsList: View {
    enum Style {
        /// The sheet from the thread's menu.
        case sheet
        /// The desk's panel: its section counts for the panel's gate.
        case panel
    }

    let model: ResultsModel
    let style: Style

    var body: some View {
        // The panel's gate counts the body that owns the section's reads (`PerfCounters`).
        let _ = style == .panel ? PerfCounters.bump(.panelSectionBody) : ()
        Group {
            if let results = model.results {
                let canUndo = results.filter { $0.undo != nil && $0.undoneAt == nil }
                let rest = results.filter { !($0.undo != nil && $0.undoneAt == nil) }
                List {
                    // A shared list whose last read failed: its rows stay, said once, and none of them offers Undo.
                    if model.stale, let error = model.error {
                        FailedRead(words: error, retry: { await model.read(model.stamp) }, identifier: "results-failed", tint: Tint.destructiveText)
                    }
                    if !canUndo.isEmpty {
                        Section { ForEach(canUndo, id: \.id) { row($0) } } header: { SectionHeader("Can undo") }
                    }
                    if !rest.isEmpty {
                        Section { ForEach(rest, id: \.id) { row($0) } } header: { SectionHeader("Can’t undo") }
                    }
                }
                .tcList()
                .overlay {
                    if results.isEmpty {
                        EmptyState("Nothing Written Yet", icon: .arrowUturnBackward, detail: "What this thread changes on your files shows here.")
                    }
                }
            } else if let error = model.error {
                EmptyState("Can’t Read Results", icon: .exclamationmarkTriangle, detail: error)
            } else {
                ProgressView()
            }
        }
        // Every place that shows the list asks on open and on each push; one read serves every place asking at once.
        // A read made before the host's link was up failed: the link coming up asks again (ReadRevision reads after a
        // failure).
        .task(id: model.stamp) { await model.read(model.stamp) }
    }

    private func row(_ result: WorkResult) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Layout.pageRowGap) {
            VStack(alignment: .leading, spacing: ResultsMetrics.lineGap) {
                Text(result.summary)
                    .textStep(.title)
                    .strikethrough(result.undoneAt != nil, color: Ink.muted)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                    if let account = result.account { Text(account).textStep(.meta).lineLimit(1) }
                    Text(HeldTime.of(result.createdAt)).textStep(.stamp)
                }
            }
            Spacer(minLength: Layout.washInset)
            if result.undoneAt != nil {
                Text("Undone").textStep(.stamp)
            } else if let undo = result.undo, model.client.work.may(.outboxUndo) {
                Button(undo.label ?? "Undo") { Task { await model.run(result) } }
                    .tcButton(.secondary, size: .small)
                    .disabled(model.undoing.contains(result.id) || model.stale)
            }
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .tcRow(.ruled)
    }
}

/// Results' own length: between a row's summary and its account and time, the kit's gap between a card's name and
/// its second line.
private enum ResultsMetrics {
    static let lineGap = CardMetrics.branchGap
}

/// One thread's Results: the rows the host last answered, its failure while it has none, and the Undo presses on
/// their way. Off the desk the sheet owns a fresh one each time it opens (`fresh`), exactly as before. In the desk
/// the panel and a sheet over it share one per client object and thread (`shared`, `KeptModels`): one read and one
/// Undo; a client replaced by Pair Again, or a key whose access was lost, takes its model with it; and a refresh that
/// fails keeps the rows but offers no Undo on them until a read lands.
@MainActor @Observable
final class ResultsModel {
    let client: EnvironmentClient
    let sessionId: String
    /// Shared in the desk: a failed refresh marks the rows stale.
    let isShared: Bool
    private(set) var results: [WorkResult]?
    private(set) var error: String?
    /// The last refresh failed over rows shown (shared only): they stay, with no Undo.
    private(set) var stale = false
    private(set) var undoing: Set<String> = []
    @ObservationIgnored private var revision = ReadRevision()
    @ObservationIgnored private var reading: Task<Void, Never>?

    private init(client: EnvironmentClient, sessionId: String, shared: Bool) {
        self.client = client
        self.sessionId = sessionId
        self.isShared = shared
    }

    /// The last threads shown in the desk: a dozen is more than the panel and a sheet ever hold at once.
    private static var kept = KeptModels<ResultsModel>(cap: 12)

    /// A presentation's own model, as the sheet always had: rows from no earlier opening.
    static func fresh(_ client: EnvironmentClient, sessionId: String) -> ResultsModel {
        ResultsModel(client: client, sessionId: sessionId, shared: false)
    }

    /// The desk's one model for this client object's thread. Models of a client replaced under the same host id,
    /// and of a key whose access was lost, go first.
    static func shared(_ client: EnvironmentClient, sessionId: String) -> ResultsModel {
        let host = client.environment.id
        kept.removeAll { $0.client.work.keyRevoked || ($0.client.environment.id == host && $0.client !== client) }
        return kept.model(for: KeptModels<ResultsModel>.key(instance: client, thread: sessionId)) {
            ResultsModel(client: client, sessionId: sessionId, shared: true)
        }
    }

    /// The host's stamp now: its Results revision and its link's generation. A task keyed on it asks again when
    /// either moves, and the link coming up is a new read even at the same revision.
    var stamp: ReadRevision.Stamp { ReadRevision.Stamp(rev: client.work.resultsRev, link: client.work.linkUps) }

    /// Asks for the results at `stamp`: one read a stamp for every place asking (the panel's offer and its list).
    func read(_ stamp: ReadRevision.Stamp) async {
        if revision.ask(stamp) {
            reading = Task {
                while true {
                    let ok = await fetch()
                    if !revision.landed(ok: ok) { return }
                }
            }
        }
        await reading?.value
    }

    /// The count the panel offers Results by, from the same rows (nil until a read lands).
    var count: Int? { results?.count }

    private func fetch() async -> Bool {
        do {
            let read = try await client.work.results(sessionId: sessionId)
            results = read
            error = nil
            stale = false
            return true
        } catch {
            let words = ActionError.wrap(error).message
            if isShared, client.work.keyRevoked {
                // Access lost: nothing of what the old key read stays to press.
                results = nil
                self.error = words
            } else if results == nil {
                self.error = words
            } else if isShared {
                self.error = words
                stale = true
            }
            return false
        }
    }

    func run(_ result: WorkResult) async {
        guard !undoing.contains(result.id), !stale else { return }
        undoing.insert(result.id)
        defer { undoing.remove(result.id) }
        // Undo acts outward again: the link and the owner's check first, under the key frozen before it; what did not go
        // is said where a failure is.
        let key = PressGates.key(client.environment, revoked: client.work.keyRevoked)
        if let line = await PressGates.shared.pass(client, .outboxUndo, ref: result.id, rev: String(result.createdAt), reason: "Undo \(result.summary)") {
            return FleetToastCenter.shared.post(message: line)
        }
        do {
            let undone = try await client.work.undo(result, key: key)
            if let index = results?.firstIndex(where: { $0.id == undone.id }) { results?[index] = undone }
        } catch {
            FleetToastCenter.shared.post(message: "Not undone: \(ActionError.wrap(error).message)")
        }
    }
}
