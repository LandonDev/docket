import SwiftUI
import TempCodeClient
import TempCodeContract

/// When a thread expects to be done, under its last turn's line (the
/// desktop's `ThreadFinish` in its strip; docs/agents/etas.md "What he
/// sees", "Subagents"): "Done about 3:40 PM, 62%", the time in medium weight,
/// then how far along it is where the host sends its progress (`EtaPercent`,
/// counted on at the line's tick), and under it on its edge how far it has
/// slipped. The host's instant (`eta.get`), asked while the thread works, each
/// minute and when its task tally moves, and said on this phone's clock
/// (`EtaWords`). A subagent says its own. Nothing for a master (its board's
/// head says the batch's finish), for a host that keeps no times, or for a
/// time whose moment has passed with no new one.
struct ThreadFinishLine: View {
    let meta: SessionMeta
    let client: EnvironmentClient
    @State private var eta: ThreadEta?
    /// Under iOS's picture of the app the line stays as it was, with the link down or not.
    @Environment(\.transcriptHeld) private var held
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Whether the thread is at work toward a result of its own.
    private var works: Bool {
        guard meta.isMaster != true else { return false }
        return meta.status == .running || meta.status == .starting || meta.status == .watching
    }

    var body: some View {
        Tick(every: MasterLayout.tick, ticking: works && eta != nil) { tick in
            let now = Int(tick.timeIntervalSince1970 * 1000)
            let words = works ? MasterBoard.finish(at: eta?.at, slip: eta?.slip, now: now) : nil
            // How far along, after the time: only beside a finish that stands.
            let percent = words == nil ? nil : EtaPercent.of(eta, now: now).map { ", \(EtaPercent.words($0))" }
            Group {
                if case .due(let time, let later)? = words {
                    VStack(alignment: .leading, spacing: 0) {
                        Text("Done about \(Text(time).fontWeight(.medium))\(percent ?? "")")
                        // The slip stands under the finish, never after it.
                        if !later.isEmpty { Text(later) }
                    }
                    .foregroundStyle(Ink.muted)
                    // Large text: the finish wraps, its time whole, never cut before its "PM".
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                    .monospacedDigit()
                    .padding(.leading, TranscriptMetrics.glyphSlot + TranscriptMetrics.glyphGap)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .transcriptType(TranscriptType.line)
                    .frame(minHeight: TranscriptMetrics.line)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("thread-finish")
                    .transition(.opacity)
                }
            }
            .animation(reduced ? nil : Motion.crossFade, value: words)
        }
        // Asked when the thread starts working, again each minute, and when its tally moves.
        .task(id: Ask(works: works, done: meta.tasks?.done, total: meta.tasks?.total, open: client.status.transport == .open, held: held)) {
            guard !held else { return }
            guard works, client.status.transport == .open else {
                // A thread at rest has no finish, and a host out of reach gives none: a time is shown again only
                // from a fresh answer. A link that is made again in a moment (the app coming back) takes nothing
                // away: the line left and came back, and every row above it jumped twice.
                if works { try? await Task.sleep(for: .seconds(5)) }
                guard !Task.isCancelled else { return }
                eta = nil
                return
            }
            while !Task.isCancelled {
                // A host that does not serve the read, or a refusal, says no time.
                eta = try? await client.threadEta(meta.id)
                try? await Task.sleep(for: .seconds(ThreadFinishLine.renewSeconds))
            }
        }
    }

    /// How often a working thread's finish is asked again.
    private static let renewSeconds = 60

    private struct Ask: Hashable {
        let works: Bool
        let done: Int?
        let total: Int?
        let open: Bool
        let held: Bool
    }
}
