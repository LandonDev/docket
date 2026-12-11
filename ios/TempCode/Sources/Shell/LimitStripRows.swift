import SwiftUI
import TempCodeClient
import TempCodeContract

/// The limits strip on the phone (docs/agents/provider-traffic.md "The limits
/// strip"; the desktop's chrome/LimitStrip.tsx): a usage limit that stopped
/// threads as one row with its fix. Home lists every paired computer's
/// (`HomeLimitStrip`), a master's board its batch's (`BoardLimitRow`); both
/// draw `LimitRowLabel` and press through `LimitPresses`, so the fact reads
/// and acts the same in both places. The words are the client package's
/// `LimitStrip`, the desktop's own.

/// One of a row's presses, as the label draws it.
struct LimitRowPress: Identifiable {
    let id: LimitStrip.Press
    let label: String
    /// This phone cannot send it (a read key, no link): drawn off.
    let off: Bool
}

/// What is out and until when, over how many threads it stopped, and the
/// presses. One press stands at the row's end while the words fit beside it
/// (a narrow column, the iPad's sidebar, puts it under them); two stand under
/// the words, on their edge, the second quiet. Amber is a row that waits for
/// him; one the host clears by itself wears the queue's muted mark and offers
/// no press.
struct LimitRowLabel: View {
    let title: String
    let detail: String
    let quiet: Bool
    let presses: [LimitRowPress]
    /// A press of this row is out: both wait for its answer.
    let busy: Bool
    let onPress: (LimitStrip.Press) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var lead = Layout.glyphWidth

    var body: some View {
        Group {
            if typeSize.isAccessibilitySize || presses.count > 1 {
                row(under: true)
            } else {
                // The words whole beside the press, else the press under them: never a cut word.
                ViewThatFits(in: .horizontal) {
                    row(under: false)
                    row(under: true)
                }
            }
        }
        // No floor of its own: with the row's padding it stands as tall as a thread's row.
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
    }

    private func row(under: Bool) -> some View {
        let large = typeSize.isAccessibilitySize
        let layout = under ? AnyLayout(VStackLayout(alignment: .leading, spacing: Layout.rowVertical)) : AnyLayout(HStackLayout(alignment: .center, spacing: Layout.rowGap))
        return layout {
            HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                AgentStatusMark(status: quiet ? .queued : .waiting, weight: .medium)
                    .frame(width: lead)
                VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                    Text(title)
                        .textStep(.title, weight: .medium)
                        .lineLimit(large ? nil : 1)
                    Text(detail)
                        .textStep(.meta)
                        .monospacedDigit()
                        .lineLimit(large ? nil : 1)
                }
                Spacer(minLength: 0)
            }
            if !presses.isEmpty {
                TCButtonRow {
                    ForEach(presses) { press in
                        if press.id == presses.first?.id {
                            PillButton(press.label) { onPress(press.id) }
                                .disabled(busy || press.off)
                        } else {
                            Button(press.label) { onPress(press.id) }
                                .tcButton(.ghost, size: .small)
                                .disabled(busy || press.off)
                        }
                    }
                }
                // Under the words they stand on the words' edge, past the mark's column.
                .padding(.leading, under ? lead + Layout.rowGap : 0)
            }
        }
    }
}

/// The strip's two presses over the threads they move: one `session.batch` a
/// host (`continueLimit`, or `continueAsFallback` for Resume as Opus), and one
/// line at the foot for how it went, as every fleet switch gives. A thread
/// whose host stamped no limit (`stamped: false`, an older host) is resumed
/// by itself. Every thread is tried; what failed is named under the count.
@MainActor
enum LimitPresses {
    static func run(_ press: LimitStrip.Press, _ targets: [LimitStrip.Target], stamped: Bool = true, home: EnvironmentClient?, registry: ClientRegistry) async {
        var succeeded = 0
        var failed: [BatchFailure] = []
        func fail(_ target: LimitStrip.Target, _ error: String) {
            failed.append(BatchFailure(sessionId: target.sessionId, title: target.title.isEmpty ? "Untitled" : target.title, error: error))
        }
        for (environmentId, group) in LimitStrip.byHost(targets) {
            let host: EnvironmentClient? = if let environmentId { registry.client(environmentId) } else { home }
            guard let host else {
                for target in group { fail(target, "its computer is not paired with \(ThisDevice.thisPhone)") }
                continue
            }
            guard stamped else {
                for target in group {
                    do {
                        try await host.resume(target.sessionId)
                        succeeded += 1
                    } catch {
                        fail(target, ActionError.wrap(error).message)
                    }
                }
                continue
            }
            do {
                let result = try await host.sessionBatch(LimitStrip.action(press), ids: group.map(\.sessionId))
                succeeded += result.succeeded.count
                for refused in result.failed {
                    if let target = group.first(where: { $0.sessionId == refused.sessionId }) { fail(target, refused.error) }
                }
            } catch {
                let message = ActionError.wrap(error).message
                for target in group { fail(target, message) }
            }
        }
        var toast = ThreadBatch.toast(.resume, succeeded: succeeded, failed: failed)
        toast.headline = LimitStrip.outcome(press, succeeded: succeeded)
        FleetToastCenter.shared.post(toast)
    }
}

/// Home's limits strip, at its top: every paired computer's threads read as
/// one set, so a limit is one row however many computers it stopped threads
/// on. Nothing is drawn while nothing is stopped.
struct HomeLimitStrip: View {
    @Environment(AppModel.self) private var model
    @State private var pressing: Set<String> = []

    /// A press's threads as this phone can send them: only the ones whose
    /// computer takes the press now, so the label and the send name one set;
    /// with none, every thread, drawn off.
    private func reach(_ moved: [LimitStrip.Target]) -> (targets: [LimitStrip.Target], off: Bool) {
        let able = moved.filter { model.registry.client($0.environmentId ?? "")?.operateBlock == nil }
        return able.isEmpty ? (moved, true) : (able, false)
    }

    /// The stopped threads as the strip draws them: Home's feed reads them off the body with its rail
    /// (`LimitStops.read`) and hands them in only when they changed, so a working thread's push scans no list here.
    let stops: LimitStops

    var body: some View {
        let targets = stops.targets
        return ForEach(stops.lines) { line in
            let presses = LimitStrip.Press.allCases.compactMap { press -> LimitRowPress? in
                let moved = reach(line.ids(for: press).compactMap { targets[$0] })
                guard !moved.targets.isEmpty else { return nil }
                return LimitRowPress(id: press, label: LimitStrip.pressLabel(press, count: moved.targets.count, total: line.ids.count), off: moved.off)
            }
            LimitRowLabel(title: line.title, detail: line.detail, quiet: !line.needsHim || presses.isEmpty, presses: presses, busy: pressing.contains(line.key)) { press in
                guard pressing.insert(line.key).inserted else { return }
                let moved = reach(line.ids(for: press).compactMap { targets[$0] }).targets
                Task {
                    await LimitPresses.run(press, moved, home: nil, registry: model.registry)
                    pressing.remove(line.key)
                }
            }
            .padding(.vertical, Layout.rowVertical)
            .tcRow()
            .accessibilityIdentifier("home-limit-\(line.key)")
        }
    }
}

/// Every host's stopped threads, read as one set: the strip's lines and each press's targets by key.
struct LimitStops: Equatable {
    var lines: [LimitStrip.Line] = []
    var targets: [String: LimitStrip.Target] = [:]

    @MainActor static func read(_ clients: [EnvironmentClient]) -> LimitStops {
        let now = Int(Date.now.timeIntervalSince1970 * 1000)
        // A thread's id is its host's own: the key carries the host, so two computers never share one.
        var out = LimitStops()
        var stopped: [LimitResume.Stopped] = []
        for client in clients {
            // Usually nothing is stopped: one scan finds that, and the host's index is built only for a host that has one.
            let limited = client.listedSessions.filter { $0.failure?.limit != nil }
            guard !limited.isEmpty else { continue }
            // Each thread's tree pause from its root's own meta on that host (one paused root takes its threads off the presses).
            let byId = Dictionary(client.listedSessions.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
            for meta in limited {
                let key = "\(client.environment.id)\u{1f}\(meta.id)"
                var stop = LimitResume.Stopped(meta)
                stop.id = key
                stop.treeHasPaused = LimitResume.rootPaused(meta, in: byId)
                stopped.append(stop)
                out.targets[key] = LimitStrip.Target(environmentId: client.environment.id, sessionId: meta.id, title: meta.title)
            }
        }
        out.lines = LimitStrip.lines(stopped, clock: { LimitStrip.resetClock($0, now: now) }, now: now)
        return out
    }
}
