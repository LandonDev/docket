import SwiftUI
import TempCodeClient
import TempCodeContract

// What Work's own lists share. WorkStyles.swift is compiled into the share sheet too, which has neither `LineRow` nor the
// client registry.

/// A page or a list on its way for the first time: its rows laid out from a sample at the top, where they land, drawn
/// as bones on the page's ground. Never a spinner in the middle.
struct PageBones: View {
    let label: String
    var rows = 5

    var body: some View {
        Bones(label: label) {
            VStack(spacing: 0) {
                ForEach(0..<rows, id: \.self) { _ in LineRow.sample.padding(.vertical, Layout.rowVertical) }
            }
            .padding(.horizontal, Layout.textEdge)
        }
        .allowsHitTesting(false)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .tcGround()
    }
}

/// The job a row is of, at its trailing edge while rows of several jobs stand together: its dot, then its name in the
/// stamp step. The row's label says it first to VoiceOver.
struct JobMark: View {
    /// The name's widest at the default text size: a long one gives up its tail, never the row's words.
    @ScaledMetric(relativeTo: .caption2) private var widest: CGFloat = 116
    let name: String
    let sector: String?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
            SectorDot(sector: sector, size: Layout.dotSize)
            Text(name).textStep(.stamp).lineLimit(1)
        }
        .frame(maxWidth: widest, alignment: .trailing)
        .fixedSize(horizontal: true, vertical: false)
        .accessibilityHidden(true)
    }
}

extension ClientRegistry {
    /// Each sector's job by its own name, whichever computer holds it.
    var jobNames: [String: String] {
        let jobs = ordered.filter(\.work.isOn).flatMap { LifeReach.jobs(environmentId: $0.environment.id, workspaces: $0.workspaces) }
        return Dictionary(jobs.map { ($0.sector, $0.name) }, uniquingKeysWith: { first, _ in first })
    }
}
