import SwiftUI
import TempCodeClient
import TempCodeContract

/// A computer reached through another, under its carrier's row in Settings →
/// Computers: the lane's dot in the mark column, the name, "through
/// <carrier>, <presence>" in the meta step; its id is on its detail alone.
/// Nothing here waits on the person: no swipe, no menu (there is nothing to
/// pair again or forget; the carrier's Forget takes it along).
struct RelayedHostRow: View {
    let client: EnvironmentClient
    let carrierName: String

    var body: some View {
        let status = client.status
        // Read here, in the body, so a presence change re-renders the line at once.
        let presence = client.presence
        let lockedSince = client.stateSince
        HStack(spacing: Layout.rowGap) {
            ConnectionDot(status: status, relay: client.relayState)
                .frame(width: Layout.markWidth)
                // The second line says the state; the dot's label would say it again.
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(client.environment.name)
                    .textStep(.title)
                    .lineLimit(1)
                PresenceLine { now in
                    guard let presence else { return "through \(carrierName)" }
                    return RelayWords.subline(presence, carrierName: carrierName, lockedSince: lockedSince, now: now)
                }
            }
            .layoutPriority(1)
            Spacer(minLength: Layout.rowGap)
        }
        .padding(.vertical, 6)
        .frame(minHeight: Layout.rowHeight)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("relayed-row")
    }
}

/// A relayed host in full: the lane's state with the presence under it, the
/// host's facts, and what it borrows from its carrier. No Retry (the box
/// retries the link, the lane retries itself), no Key section (the carrier's
/// key is named in a footer), no Pair Again and no Forget.
struct RelayedHostDetailView: View {
    let client: EnvironmentClient
    let carrier: PairedEnvironment

    var body: some View {
        let environment = client.environment
        let status = client.status
        let presence = client.presence
        let lockedSince = client.stateSince
        // A held lane's status text already says "unreachable since …"; the line under it says nothing twice.
        let held = client.relayState == .unreachable
        List {
            // 1. Status: the lane, and the computer's presence under it.
            Section {
                HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                    ConnectionDot(status: status, relay: client.relayState)
                        .frame(width: Layout.markWidth)
                        .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        ConnectionStatusText(name: environment.name, status: status)
                            .textStep(.title)
                            .lineLimit(2)
                        PresenceLine { now in
                            guard !held, let presence else { return nil }
                            return RelayWords.rowLine(presence, lockedSince: lockedSince, now: now)
                        }
                    }
                    Spacer(minLength: Layout.rowGap)
                    if status.transport == .connecting {
                        ProgressView()
                            .controlSize(.small)
                            .transition(.opacity)
                    }
                }
                .padding(.vertical, Layout.pageRowVertical)
                .frame(minHeight: Layout.rowHeight)
                .animation(Motion.crossFade, value: status.transport)
                .accessibilityIdentifier("host-status")
                .tcRow()
                SectionNote("Reached through \(carrier.name) while \(environment.name) is awake and linked to it.")
            }

            // 2. Computer: its facts. The name is the computer's own hostname, so it is not edited here.
            Section {
                PageRow("Name", value: environment.name)
                    .tcRow(.ruled)
                PageRow("Through", value: carrier.name)
                    .tcRow(.ruled)
                PageRow("ID") {
                    Text(environment.id)
                        .font(.footnote.monospaced())
                        .foregroundStyle(Ink.muted)
                        .textSelection(.enabled)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
                .tcRow(.ruled)
                if let version {
                    PageRow("Version", value: version)
                        .monospacedDigit()
                        .tcRow(.ruled)
                }
                if let hello = status.lastHello {
                    PageRow("Contract", value: "\(hello.contract)")
                        .monospacedDigit()
                        .tcRow(.ruled)
                }
                SectionNote("Uses \(carrier.name)\u{2019}s key, \u{201C}\(carrier.keyName)\u{201D}. Forgetting \(carrier.name) forgets this computer with it.")
            } header: {
                SectionHeader("Computer")
            }
        }
        .tcList()
    }

    /// The presence row's build first (the carrier's view of the host), else the lane's own hello.
    private var version: String? {
        if let build = client.presence?.build { return HostBuildLine.text(version: build.version, sha: build.sha) }
        return client.status.lastHello?.build.map(HostBuildLine.text)
    }
}
