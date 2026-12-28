import SwiftUI
import TempCodeClient
import TempCodeContract

/// A computer reached through another, under its carrier's row in Settings →
/// Computers, in Home's anatomy (`ComputerRow`): the glyph, the name, its
/// sentence (`ComputerSentence`, as every computer row says it) in the meta
/// step, the lane's dot at the end; its carrier and id are on its page alone.
/// Nothing here waits on the person: no swipe, no menu (there is nothing to
/// pair again or forget; the carrier's Forget takes it along).
struct RelayedHostRow: View {
    let client: EnvironmentClient
    @Environment(AppModel.self) private var model

    var body: some View {
        // Its own computer's entry alone, as `HostRow`: another computer's push leaves this body alone.
        RelayedHostRowContent(client: client, entry: fleetSource(model.registry)?.extras.fleet.hosts?[client.environment.id])
            .equatable()
    }
}

/// `RelayedHostRow`'s drawn body, diff-skipped while its computer's entry is the same.
private struct RelayedHostRowContent: View, Equatable {
    let client: EnvironmentClient
    let entry: HostEntry?

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.client === rhs.client && lhs.entry == rhs.entry
    }

    var body: some View {
        let facts = ComputerSentence.facts(state: client.hostState, entry: entry, time: { RelayWords.since(Int($0), now: .now) })
        ComputerRow(client: client) {
            ZStack(alignment: .leading) {
                if !facts.isEmpty {
                    ComputerSentenceLine(facts: facts)
                        .id(facts)
                        .swapTransition()
                }
            }
        } trailing: {
            if let end = ComputerSentence.end(entry) {
                Text(end).textStep(.meta).lineLimit(1).fixedSize()
            }
        }
        .animation(Motion.crossFade, value: facts)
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
        // A held lane's status text already says it is offline; the line under it says nothing twice.
        let held = client.relayState == .unreachable
        List {
            // 1. Status: the lane, and the computer's presence under it.
            Section {
                HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                    HostDot(state: client.hostState)
                        .centredOnFirstLine(side: Layout.dotSize, base: Layout.dotSize)
                        .frame(width: Layout.markWidth)
                        .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        ConnectionStatusText(state: client.hostState)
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

            // 2. Load, Running, Updates and Sync, as the box knows them (FleetSections.swift, plan two's J2).
            ComputerNowSections(client: client)
            ComputerFleetSections(client: client)

            // 3. Computer: its facts. The name is the computer's own hostname, so it is not edited here.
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
        .task { await client.extras.run(.apps) }
        .task { await client.extras.run(.running) }
    }

    /// The presence row's build first (the carrier's view of the host), else the lane's own hello.
    private var version: String? {
        if let build = client.presence?.build { return HostBuildLine.text(version: build.version, sha: build.sha) }
        return client.status.lastHello?.build.map(HostBuildLine.text)
    }
}
