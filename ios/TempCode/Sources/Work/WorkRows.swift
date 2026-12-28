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

/// A place for every job that no computer here can read, and why. A computer whose link is still coming is given
/// `HostReads.patience` first, its rows' bones on screen: a launch never says one is offline before it has tried.
struct PlaceUnreachable: View {
    @Environment(AppModel.self) private var model
    let title: String
    let icon: Icon
    let why: String
    @State private var waited = false

    var body: some View {
        let coming = model.registry.ordered.contains { HostReads.turn($0.status.transport, holds: false) == .afterPatience }
        Group {
            if coming, !waited {
                PageBones(label: "Loading \(title)")
            } else {
                EmptyState(title, icon: icon, detail: why)
            }
        }
        .tcGround()
        .navigationTitle(title)
        .tcTitle(title)
        .task {
            try? await Task.sleep(for: HostReads.patience)
            if !Task.isCancelled { waited = true }
        }
    }
}

/// The job a row is of, at its trailing edge while rows of several jobs stand together: its dot, then its name in the
/// stamp step. The row's label says it first to VoiceOver.
struct JobMark: View {
    /// The name's widest at the default text size: a long one gives up its tail, never the row's words.
    @ScaledMetric(relativeTo: .caption2) private var widest: CGFloat = 116
    @Environment(\.dynamicTypeSize) private var typeSize
    let name: String
    let sector: String?

    var body: some View {
        // At accessibility sizes it stands under the row's words, where the row's own width bounds it.
        let large = typeSize.isAccessibilitySize
        HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
            SectorDot(sector: sector, size: Layout.dotSize)
            Text(name).textStep(.stamp).lineLimit(large ? 2 : 1)
        }
        .frame(maxWidth: large ? nil : widest, alignment: .trailing)
        .fixedSize(horizontal: !large, vertical: false)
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

/// A page's read from one computer: when it comes on screen, at each push that moves `rev`, and when the link comes up
/// (`HostReads`). A page drawn before the link is up keeps its bones instead of saying it can't be read.
private struct ReadsHost<Rev: Hashable>: ViewModifier {
    let client: EnvironmentClient?
    let rev: Rev
    let holds: Bool
    let read: () async -> Void

    private struct Key: Hashable {
        var rev: Rev
        var turn: HostReads.Turn
    }

    func body(content: Content) -> some View {
        let turn = HostReads.turn(client?.status.transport ?? .unauthorized, holds: holds)
        content.task(id: Key(rev: rev, turn: turn)) {
            switch turn {
            case .keep: return
            case .now: break
            case .afterPatience:
                try? await Task.sleep(for: HostReads.patience)
                if Task.isCancelled { return }
            }
            await read()
        }
    }
}

extension View {
    /// Reads this page from `client` when `HostReads` says so. `holds`: it has its rows from an earlier read.
    func readsHost(_ client: EnvironmentClient?, rev: some Hashable, holds: Bool, read: @escaping () async -> Void) -> some View {
        modifier(ReadsHost(client: client, rev: rev, holds: holds, read: read))
    }
}
