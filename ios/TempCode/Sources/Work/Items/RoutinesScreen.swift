import SwiftUI
import TempCodeClient
import TempCodeContract

/// A Work workspace's routines and watches (milestone 47, the phone-canvas
/// page; M5b's Run Now and last runs): two bands, each row its name with the
/// trigger in plain words under it and when it next runs as the stamp; a watch
/// carries the watching ring, a paused one the pause glyph. A tap unfolds its
/// last runs, a run that started a thread opening it. Run Now is the leading
/// swipe; Pause or Resume the trailing one; both are in the context menu.
struct RoutinesScreen: View {
    @Environment(ShellNavigator.self) private var navigator
    let client: EnvironmentClient
    let workspace: WorkspaceMeta
    @State private var rows: [RoutinePhoneRow]?
    @State private var error: String?
    /// The routines unfolded, and the runs each last read (nil: reading).
    @State private var open: Set<String> = []
    @State private var runs: [String: [RoutineRunPhone]] = [:]
    @State private var runFailed: [String: String] = [:]
    @State private var done = 0
    /// A refresh that failed over routines that showed: one line with Try Again above them.
    @State private var refreshError: String?
    /// The routines a Run Now is out for: a spinner stands in their stamp, and no second press runs them twice.
    @State private var running: Set<String> = []

    private var work: WorkHost { client.work }

    var body: some View {
        Group {
            if let rows {
                let bands = RoutineBands.bands(rows)
                if bands.routines.isEmpty, bands.watches.isEmpty {
                    if let refreshError {
                        // A read that failed over nothing shown is never "No Routines": the failure, with Try Again.
                        EmptyState("Can’t Read Routines", icon: .exclamationmarkTriangle, detail: refreshError) {
                            Button("Try Again") { Task { await load() } }.tcButton(.secondary, size: .small)
                        }
                    } else {
                        EmptyState("No Routines", icon: .clockArrowCirclepath)
                    }
                } else {
                    List {
                        if let refreshError {
                            // The failed-read row of every Work place, over what the last read showed.
                            Section { FailedRead(words: refreshError, retry: { await load() }, tint: Tint.destructiveText).listRowSeparator(.hidden) }
                        }
                        let both = RoutineBands.headed(bands)
                        band("Routines", bands.routines, headed: both)
                        band("Watches", bands.watches, headed: both)
                    }
                    .tcList()
                }
            } else if let error {
                EmptyState("Can’t Read Routines", icon: .exclamationmarkTriangle, detail: error) {
                    Button("Try Again") { self.error = nil; Task { await load() } }.tcButton(.secondary, size: .small)
                }
            } else {
                PageBones(label: "Loading routines")
            }
        }
        .tcGround()
        .navigationTitle("Routines")
        .tcTitle("Routines")
        .readsHost(client, rev: work.canvas.routinesRev[workspace.id] ?? 0, holds: rows != nil) { await load() }
        .refreshable { await load() }
        .sensoryFeedback(.impact(weight: .light), trigger: done)
        .pageMeasure(.page)
        .accessibilityIdentifier("routines")
    }

    @ViewBuilder private func band(_ title: String, _ rows: [RoutinePhoneRow], headed: Bool) -> some View {
        if !rows.isEmpty {
            Section {
                ForEach(rows, id: \.id) { row in
                    DisclosureGroup(isExpanded: expanded(row)) {
                        runList(row)
                    } label: {
                        // The presses ride the routine's own row: on the group they would reach each run's row too.
                        RoutineRowView(row: row, running: running.contains(row.id))
                        .swipeActions(edge: .leading) {
                            if runsNow(row) {
                                Button("Run Now", icon: .playFill) { Task { await runNow(row) } }.tcSwipe()
                            }
                        }
                        .swipeActions(edge: .trailing) {
                            pauseButton(row).tcSwipe()
                        }
                        .contextMenu {
                            if runsNow(row) {
                                Button("Run Now", icon: .playFill) { Task { await runNow(row) } }
                            }
                            pauseButton(row)
                        }
                    }
                    .tcRow()
                }
            } header: {
                if headed { SectionHeader(title) }
            }
        }
    }

    /// The last runs under an unfolded routine (`RoutineRuns.fold`): a spinner while they are first read, a read that
    /// failed above the runs the last one gave, "None yet", or a row a run; a run that started a thread opens it.
    @ViewBuilder private func runList(_ row: RoutinePhoneRow) -> some View {
        let fold = RoutineRuns.fold(failed: runFailed[row.id], kept: runs[row.id])
        if fold.reading {
            ProgressView().frame(maxWidth: .infinity, alignment: .leading).tcRow()
        }
        if let failed = fold.failed {
            // The failed-read row of every Work place: the words, and Try Again, which reads this routine's runs again.
            FailedRead(words: failed, retry: { await readRuns(row.id) }, identifier: "routine-runs-failed", insets: nil)
        }
        if fold.noneYet {
            Text("None yet").textStep(.meta).frame(minHeight: Layout.rowHeight).tcRow()
        }
        ForEach(fold.runs, id: \.id) { run in
            if let sessionId = run.sessionId {
                Button {
                    navigator.open(.thread(environmentId: client.environment.id, sessionId: sessionId, seq: nil))
                } label: {
                    RunRowView(run: run)
                }
                .buttonStyle(.pressable)
                .accessibilityAddTraits(.isLink)
                .tcRow()
            } else {
                RunRowView(run: run).tcRow()
            }
        }
    }

    private func expanded(_ row: RoutinePhoneRow) -> Binding<Bool> {
        Binding(get: { open.contains(row.id) }, set: { on in
            if on {
                open.insert(row.id)
                Task { await readRuns(row.id) }
            } else {
                open.remove(row.id)
            }
        })
    }

    @ViewBuilder private func pauseButton(_ row: RoutinePhoneRow) -> some View {
        if !row.ended, work.may(.routinesPause) {
            Button(row.enabled ? "Pause" : "Resume", icon: row.enabled ? .pause : .play) { Task { await pause(row) } }
        }
    }

    private func runsNow(_ row: RoutinePhoneRow) -> Bool {
        RoutineRuns.runsNow(row) && work.may(.routinesRunNow) && !running.contains(row.id)
    }

    private func load() async {
        do {
            rows = try await work.canvas.routines(workspace.id)
            error = nil
            refreshError = nil
            for id in open { await readRuns(id) }
        } catch {
            if rows == nil { self.error = ActionError.wrap(error).message } else { refreshError = ActionError.wrap(error).message }
        }
    }

    private func readRuns(_ id: String) async {
        guard work.may(.routinesRuns) else { return runs[id] = [] }
        do {
            runs[id] = try await work.runs(id)
            runFailed[id] = nil
        } catch {
            runFailed[id] = ActionError.wrap(error).message
        }
    }

    private func runNow(_ row: RoutinePhoneRow) async {
        guard running.insert(row.id).inserted else { return }
        defer { running.remove(row.id) }
        do {
            let run = try await work.runNow(row.id)
            done += 1
            FleetToastCenter.shared.post(note: run == nil ? "\(row.name) had nothing to run" : "Running \(row.name)")
            open.insert(row.id)
            await readRuns(row.id)
        } catch {
            FleetToastCenter.shared.post(message: "Not run: \(ActionError.wrap(error).message)")
        }
    }

    private func pause(_ row: RoutinePhoneRow) async {
        do {
            let changed = try await work.canvas.pause(row, row.enabled)
            rows = rows?.map { $0.id == changed.id ? changed : $0 }
        } catch {
            // The list is up: a failed swipe is a toast, never the page's read error (which the list hides).
            FleetToastCenter.shared.post(message: "\(row.enabled ? "Not paused" : "Not resumed"): \(ActionError.wrap(error).message)")
        }
    }
}

private struct RoutineRowView: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let row: RoutinePhoneRow
    var running = false

    var body: some View {
        // At accessibility sizes the stamp goes under the words, never broken beside the name.
        let large = typeSize.isAccessibilitySize
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    // The status table's still marks: paused a pause, watching a ring, both muted.
                    if !row.enabled, !row.ended {
                        Glyph(.pause, size: .small).foregroundStyle(Ink.muted)
                    } else if row.kind == .watch, !row.ended {
                        Glyph(.circle, size: .small, label: "Watching").foregroundStyle(Ink.muted)
                    }
                    // An ended routine reads in muted words, never at half strength.
                    Text(row.name).textStep(.title, tint: row.ended ? Ink.muted : nil)
                }
                Text(row.words).textStep(.meta).lineLimit(large ? 4 : 2)
                if large { stamp }
            }
            Spacer(minLength: 8)
            if !large { stamp }
        }
        .frame(minHeight: Layout.rowHeight)
        .accessibilityElement(children: .combine)
    }

    /// When it next runs, or the spinner of a Run Now that is out.
    @ViewBuilder private var stamp: some View {
        if running {
            ProgressView().controlSize(.small).accessibilityLabel("Running")
        } else {
            Text(RoutineBands.stamp(row)).textStep(.stamp).monospacedDigit()
        }
    }
}

/// One run: its mark (a spinner while it works, the destructive ring when it failed), its outcome, when it fired.
private struct RunRowView: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let run: RoutineRunPhone
    @ScaledMetric(relativeTo: .footnote) private var mark: CGFloat = 16

    var body: some View {
        let state = RoutineRuns.mark(run)
        let large = typeSize.isAccessibilitySize
        let when = Text(RoutineRuns.when(run)).textStep(.stamp).monospacedDigit()
        HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
            Group {
                switch state {
                case .working: ProgressView().controlSize(.mini)
                case .failed: Glyph(.exclamationmarkCircle, size: .small).foregroundStyle(Tint.destructive)
                case .waiting: Glyph(.questionmarkCircle, size: .small).foregroundStyle(Ink.muted)
                case .done: Glyph(.checkmark, size: .small).foregroundStyle(Ink.muted)
                }
            }
            .frame(width: mark)
            VStack(alignment: .leading, spacing: 2) {
                Text(RoutineRuns.words(run))
                    .textStep(.meta, tint: state == .failed ? Tint.destructiveText : nil)
                    .lineLimit(large ? 4 : 2)
                if large { when }
            }
            Spacer(minLength: 8)
            if !large { when }
        }
        .frame(minHeight: Layout.rowHeight)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
