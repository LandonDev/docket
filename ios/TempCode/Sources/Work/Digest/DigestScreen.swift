import SwiftUI
import TempCodeClient
import TempCodeContract

/// Every host with Work on, as the digest's rules read them.
@MainActor
enum DigestHosts {
    /// A host whose key was refused is not among them: no load, no seen call and no "did not answer" line for it.
    static func of(_ clients: [EnvironmentClient]) -> [EnvironmentClient] {
        clients.filter { $0.work.isOn && !$0.work.keyRevoked }
    }

    static func inputs(_ clients: [EnvironmentClient]) -> [DigestModel.HostInput] {
        of(clients).map { client in
            // What the phone kept of a host stands in, read-only, until it answers; never under a key it refused.
            DigestModel.HostInput(
                environmentId: client.environment.id, name: client.environment.name, ledger: client.work.digest.ledger, error: client.work.digest.error,
                kept: client.work.keyRevoked ? nil : client.work.digest.kept
            )
        }
    }
}

/// The digest (docs/agents/work-digest.md "The phone"): what Work told him on
/// every Work host, one list by day, newest first. A row is the job's dot, the
/// title, the detail under it and the time; the whole row opens its target
/// where the phone has a route for it. Opening the screen marks the days in it
/// seen on every host that holds them.
struct DigestScreen: View {
    /// Its id among the lists on screen: a notice of Work's shows no banner while it is.
    static let listId = "digest"

    /// The tells that say something failed: a routine, a held send, a timed mail that did not go, the Windows VM.
    static let failureKinds: Set<String> = ["routines.failed", "outbox.failed", "mail.missed", "winvm.failed"]

    static func failed(_ row: TellRow) -> Bool { failureKinds.contains(row.kind) }

    /// The title on screen. A held send that did not go is told as "Not sent: <the act>"; the failure mark says
    /// "Not sent", so the row names the act alone. VoiceOver keeps the whole title (`DigestModel.spoken`).
    static func title(_ row: TellRow) -> String {
        let prefix = "Not sent: "
        guard row.kind == "outbox.failed", row.title.hasPrefix(prefix) else { return row.title }
        return String(row.title.dropFirst(prefix.count))
    }
    static let glyph = Icon.newspaper.rawValue

    @Environment(AppModel.self) private var model
    @State private var kept = KeptValue<Shown, [DigestModel.Section]>()

    /// What the sections are made from: the tells, the days and the minute.
    struct Shown: Equatable {
        var entries: [DigestModel.Entry]
        var days: [DigestModel.Day]
        var now: Date
    }

    var body: some View {
        let hosts = DigestHosts.of(model.registry.ordered)
        let screen = DigestModel.screen(DigestHosts.inputs(model.registry.ordered))
        let now = DigestModel.minute(.now)
        let sections = kept.value(for: Shown(entries: screen.entries, days: screen.days, now: now)) {
            DigestModel.sections(screen.entries, days: screen.days, now: now)
        }
        let names = model.registry.jobNames
        let mixed = Set(screen.entries.compactMap(\.row.sector)).count > 1
        // A host whose key was refused is read for nothing, but named: one muted line each, as Today names it.
        let refused = model.registry.ordered.filter { $0.work.isOn && $0.work.keyRevoked }.map(\.environment.name)
        List {
            if sections.isEmpty && screen.reading {
                DigestSkeleton()
            }
            ForEach(sections) { section in
                // The day's heading is the section's first row, as Archived's is: the list's first thing is the first
                // heading itself, at the height every list opens on.
                Section {
                    SectionHeader(section.title)
                        .listRowInsets(EdgeInsets())
                        .tcRow()
                    ForEach(section.entries) { entry in
                        DigestRow(entry: entry, day: section.day, now: now, job: entry.row.sector.map { names[$0] ?? TodayWords.sectorName($0) }, mixed: mixed)
                    }
                }
            }
            if !screen.silent.isEmpty || !refused.isEmpty {
                Section {
                    // Each host that did not answer, with Try Again, which reads that host again (the failed-read row).
                    ForEach(screen.silent) { host in
                        FailedRead(words: DigestModel.silentLine(host.name), retry: { await load(hosts.filter { $0.environment.id == host.id }) }, identifier: "digest-host-silent")
                            .listRowSeparator(.hidden)
                    }
                    ForEach(refused, id: \.self) { name in
                        Text(WorkHost.refusedLine(name))
                            .textStep(.meta)
                            .tcRow()
                            .accessibilityIdentifier("digest-host-refused")
                    }
                }
            }
        }
        .tcList()
        .overlay {
            if sections.isEmpty && !screen.reading && screen.silent.isEmpty && refused.isEmpty {
                // One line: the title says since when, and nothing is said twice under it.
                EmptyState(DigestModel.emptyLine(now: now), icon: .newspaper)
            }
        }
        .refreshable { await load(hosts) }
        // The first open reads every host, and a host whose Work turns on while the list is open is read then; from
        // then on the pushes keep each ledger.
        .task(id: hosts.map(\.environment.id)) { await load(hosts.filter { $0.work.digest.ledger == nil }) }
        // What he has on screen is seen: at the open, and for a day made while he looks. A day drawn from what the
        // phone kept is marked only once its host answers on this link.
        .task(id: screen.days.filter { $0.seenAt == nil }.map(\.day) + live(hosts).sorted()) { await markSeen(screen.days, live: live(hosts)) }
        .navigationTitle("Digest")
        .tcTitle("Digest")
        .listOnScreen(Self.listId)
        .clashSheet()
        .accessibilityIdentifier("digest")
    }

    /// Every host at once: one task each, started before the first is awaited (a task group's main-actor
    /// child stops Swift 6.4's region checker).
    private func load(_ hosts: [EnvironmentClient]) async {
        let reads = hosts.map { client in Task { @MainActor in await client.work.digest.load() } }
        for read in reads { await read.value }
    }

    /// The hosts that answered on this link.
    private func live(_ hosts: [EnvironmentClient]) -> Set<String> {
        Set(hosts.filter { $0.work.digest.ledger != nil }.map(\.environment.id))
    }

    private func markSeen(_ days: [DigestModel.Day], live: Set<String>) async {
        for call in DigestModel.seenCalls(days, live: live) {
            await model.registry.client(call.environmentId)?.work.digest.seen(call.day)
        }
    }
}

/// One tell: the title in medium at the text edge, the detail muted under it, the time muted at the end with the job
/// under it (none for a row about no one job). A navigation row: bare, no rule. A row the phone has a route
/// for is a button; one it has none for is not.
private struct DigestRow: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.shellPose) private var pose
    let entry: DigestModel.Entry
    /// The day key of the heading the row sits under: a time told that day needs no day of its own.
    let day: String
    let now: Date
    /// The job by name, nil for a row about no one job; drawn while the page holds several jobs' rows.
    let job: String?
    let mixed: Bool

    private var row: TellRow { entry.row }
    private var spoken: String { DigestModel.spoken(row, job: job, when: DigestModel.when(row, now: now, day: day)) }

    var body: some View {
        if let route = DigestModel.route(row.open, environmentId: entry.environmentId, key: row.key) {
            Button {
                // A clash is a sheet on a phone and the detail on the open Duo.
                if case .clash(let environmentId, let clashId) = route {
                    ClashOpen.open(environmentId: environmentId, clashId: clashId, pose: pose, navigator: navigator)
                } else {
                    // The review's tell names its week by its first moment: Review opens on it.
                    if let week = DigestModel.reviewWeek(row.open) { ReviewFeed.store.show(named: week) }
                    navigator.open(route)
                }
            } label: { content }
                .buttonStyle(.pressable)
                .tcRow()
                .accessibilityElement(children: .combine)
                .accessibilityLabel(spoken)
                .accessibilityIdentifier("digest-row")
        } else {
            content
                .tcRow()
                .accessibilityElement(children: .combine)
                .accessibilityLabel(spoken)
                .accessibilityIdentifier("digest-row")
        }
    }

    // The time sits on the title's first line with the job under it; at accessibility sizes both go under the words.
    private var content: some View {
        let failed = DigestScreen.failed(row)
        let large = typeSize.isAccessibilitySize
        return HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
            // A failure leads with the desktop's failure mark; its cause reads red under the title.
            if failed {
                Glyph(.exclamationmarkCircle)
                    .foregroundStyle(Tint.destructive)
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 2) {
                // The list is the record, and for a row with no screen to open the only place its words show: never cut.
                Text(DigestScreen.title(row))
                    .textStep(.title, weight: .medium)
                if let detail = row.detail, !detail.isEmpty {
                    Text(detail)
                        .textStep(.meta, tint: failed ? Tint.destructiveText : nil)
                }
                if large { facts(alignment: .leading) }
            }
            if !large {
                Spacer(minLength: 0)
                facts(alignment: .trailing).fixedSize()
            }
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight + 8)
        .contentShape(Rectangle())
    }

    private func facts(alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: 2) {
            // The stamp step, muted: a time is a fact, never faint.
            Text(DigestModel.when(row, now: now, day: day))
                .textStep(.stamp)
            if mixed, let job { JobMark(name: job, sector: row.sector) }
        }
    }
}

/// The first read's wait: a day's heading and four tells laid out from a sample row, drawn as bones.
private struct DigestSkeleton: View {
    var body: some View {
        Section {
            Bones { SectionHeader(DigestSampleRow.day) }
                .accessibilityHidden(true)
                .listRowInsets(EdgeInsets())
                .tcRow()
            Bones {
                VStack(spacing: 0) {
                    ForEach(0..<4, id: \.self) { i in DigestSampleRow(title: DigestSampleRow.titles[i % 2]) }
                }
            }
            .allowsHitTesting(false)
            // Hidden, as the placeholder was, until the kit's `Bones(label: nil)`.
            .accessibilityHidden(true)
            .tcRow()
        }
    }
}

/// A tell fed fixed words: the sample the digest's bones are drawn from.
private struct DigestSampleRow: View {
    static let day = "Today"
    static let titles = ["Budget review starts soon", "A routine finished its run"]
    static let detail = "Placeholder detail"
    static let stamp = "8:00 AM"
    let title: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).textStep(.title, weight: .medium)
                Text(Self.detail).textStep(.meta)
            }
            Spacer(minLength: 8)
            Text(Self.stamp).textStep(.stamp)
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight + 8)
    }
}
