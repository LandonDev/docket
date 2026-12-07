import SwiftUI
import TempCodeClient
import TempCodeContract

/// The board's second page (docs/IOS-DESIGN.md "Master: the batch is the
/// hero"): what happened, newest first, under day headings. Each line leads
/// with its time in the clock he reads; a status is the master's sentence in
/// `foreground`, a fact its word and muted detail (Landed, Gate passed,
/// Failed in red, Limit in amber, You for his own message) with a reason that
/// is a sentence of its own under them, and "You left" marks where he turned
/// Away on, with what happened since above it. A fact
/// of a thread the board still lists opens that thread. The status the head
/// shows is not said again. Older pages come as the list's end comes on
/// screen.
struct BoardTimelineView: View {
    let client: EnvironmentClient
    let masterId: String
    let reader: BoardTimelineReader
    let status: MasterStatus?
    /// The board's rows: a fact opens its thread only while the board lists it.
    let rows: [MasterBoard.Row]
    /// Changes when the batch moved: the head page is read again.
    let moved: String
    let onScreen: Bool

    /// What the timeline can have a new line for (the desktop's key): a status written, the batch moved (a
    /// thread failed or hit a limit), a landing, a step's turn.
    static func movedKey(state: BatchState, status: MasterStatus?) -> String {
        let steps = state.steps.map { "\($0.id):\($0.status.rawValue)" }.joined(separator: ",")
        return "\(status?.at ?? 0)|\(status?.movedAt ?? 0)|\(state.landed.count)|\(steps)"
    }

    var body: some View {
        // The mark and the day headings move with the clock; a minute is fine for both.
        Tick(every: MasterLayout.tick, ticking: onScreen) { tick in
            let now = Int(tick.timeIntervalSince1970 * 1000)
            let lines = BoardTimeline.lines(reader.pages.entries, shownAt: status?.at, now: now)
            content(BoardTimeline.days(lines, now: now))
        }
        // The head page at once, whenever the batch moves, and at the board's own renewal: an Away flip moves nothing else.
        .task(id: Ask(open: client.status.transport == .open, onScreen: onScreen, moved: moved)) {
            guard onScreen else { return }
            while !Task.isCancelled {
                await reader.refresh(client, masterId: masterId, shownAt: status?.at, now: Int(Date.now.timeIntervalSince1970 * 1000))
                try? await Task.sleep(for: .seconds(EnvironmentClient.boardRenewSeconds))
            }
        }
    }

    @ViewBuilder
    private func content(_ days: [BoardTimeline.Day]) -> some View {
        if !reader.pages.read {
            if reader.failed {
                EmptyState("Couldn't load the timeline", icon: .clock) {
                    PillButton("Retry", icon: .arrowClockwise) {
                        Task { await reader.refresh(client, masterId: masterId, shownAt: status?.at, now: Int(Date.now.timeIntervalSince1970 * 1000)) }
                    }
                }
            } else {
                Bones(label: "Loading the timeline") {
                    ForEach(0..<6, id: \.self) { _ in
                        TimelineRow(line: .status(key: "sample", at: 0, text: "Three lanes are in review and two have landed."), time: "12:08 PM", link: nil)
                    }
                }
                .frame(maxHeight: .infinity, alignment: .top)
            }
        } else if days.isEmpty, !reader.pages.hasOlder {
            EmptyState("Nothing has happened yet", icon: .clock)
        } else {
            List {
                ForEach(days) { day in
                    Section {
                        ForEach(day.lines) { line in
                            TimelineRow(line: line, time: MasterBoard.clockTime(line.at), link: link(line))
                                .listRowInsets(EdgeInsets())
                                .listRowSeparator(.hidden)
                                .listRowBackground(Color.clear)
                        }
                    } header: {
                        SectionHeader(day.label)
                            .listRowInsets(EdgeInsets())
                    }
                }
                if reader.pages.hasOlder {
                    // While older pages remain, whatever shows: a page may hold only what the timeline leaves out.
                    foot
                        .frame(maxWidth: .infinity, minHeight: Layout.rowHeight)
                        .listRowInsets(EdgeInsets())
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                        // While the foot is on screen it asks when no read is out, and again when the cursor moved (a
                        // page that added no line leaves the foot where it is). A failed page waits for Retry. The read
                        // is a task of its own: the foot's key changes as the read begins, and must not cancel it.
                        .onChange(of: Foot(before: reader.pages.before, busy: reader.busy), initial: true) {
                            guard !reader.busy else { return }
                            Task { await reader.older(client, masterId: masterId) }
                        }
                }
            }
            // A log reads tighter than a list of rows to press: a line is its text and the row's own padding.
            // (Inside `tcList`, whose own minimum is a row's 44 pt.)
            .environment(\.defaultMinListRowHeight, ButtonMetrics.small)
            .tcList()
            .listSectionSpacing(0)
            .contentMargins(.top, 0, for: .scrollContent)
            .accessibilityIdentifier("board-timeline")
        }
    }

    /// The list's foot: the spinner while older pages come, or the one line a failed page leaves with Retry.
    @ViewBuilder
    private var foot: some View {
        if reader.olderFailed {
            HStack(spacing: Layout.rowGap) {
                Text("Couldn't load earlier")
                    .textStep(.meta, tint: Tint.destructiveText)
                PillButton("Retry", icon: .arrowClockwise) {
                    Task { await reader.older(client, masterId: masterId, retry: true) }
                }
            }
        } else {
            ProgressView()
                .controlSize(.small)
                .accessibilityLabel("Loading earlier")
        }
    }

    /// Where a fact's thread opens: by its id on the master's host, or on its own host for a far row.
    private func link(_ line: BoardTimeline.Line) -> Route? {
        guard case .fact(_, _, _, _, _, _, let sessionId?) = line,
              let row = rows.first(where: { $0.sessionId == sessionId || $0.batchKey == sessionId }) else { return nil }
        return .thread(environmentId: row.environmentId ?? client.environment.id, sessionId: row.sessionId, seq: nil)
    }

    private struct Ask: Hashable {
        let open: Bool
        let onScreen: Bool
        let moved: String
    }

    private struct Foot: Hashable {
        let before: Int?
        let busy: Bool
    }
}

/// One line of the timeline: its time, then what it says.
private struct TimelineRow: View {
    let line: BoardTimeline.Line
    let time: String
    let link: Route?
    @ScaledMetric(relativeTo: .caption) private var timeColumn = MasterLayout.timeColumn
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // The time leads its line; at an accessibility size it stands over the words, which then keep the whole width.
        let large = typeSize.isAccessibilitySize
        let layout = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: MasterLayout.lineGap)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Layout.rowGap))
        let label = layout {
            Text(time)
                .textStep(.stamp)
                .lineLimit(1)
                .frame(width: large ? nil : timeColumn, alignment: .leading)
            words
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, Layout.rowVertical)
        // Stacked, a time must read as its own words' and not the line's above: more air over it.
        .padding(.top, large ? Layout.rowVertical : 0)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        if let link {
            label.background(NavigationLink(value: link) { EmptyView() }.opacity(0))
        } else {
            label
        }
    }

    @ViewBuilder
    private var words: some View {
        switch line {
        case .status(_, _, let text):
            // The master's sentence: never a third line.
            Text(text)
                .textStep(.title)
                .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
        case .fact(_, _, let tone, let word, let detail, let note, _):
            let lead = Text(word).font(TextStep.meta.font.weight(.medium)).foregroundStyle(ink(tone))
            // The word and what it is about on one line; the reason, a sentence of its own, under them.
            VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
                Group {
                    if detail.isEmpty {
                        lead
                    } else {
                        Text("\(lead) \(Text(detail).font(TextStep.meta.font).foregroundStyle(Ink.muted))")
                    }
                }
                .lineLimit(typeSize.isAccessibilitySize ? nil : note == nil ? 2 : 1)
                if let note {
                    Text(note)
                        .textStep(.meta)
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                }
            }
        case .you(_, _, let text):
            Text("\(Text("You").font(TextStep.meta.font.weight(.medium)).foregroundStyle(Ink.foreground)) \(Text(text).font(TextStep.meta.font).foregroundStyle(Ink.muted))")
                .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
        case .left:
            // A rule to the row's end: what is above it happened since.
            HStack(spacing: Layout.rowGap) {
                Text("You left")
                    .textStep(.heading)
                    .lineLimit(1)
                    .fixedSize()
                Hairline()
            }
        }
    }

    private func ink(_ tone: BoardTimeline.Tone) -> Color {
        switch tone {
        case .done: Ink.foreground
        case .failed: Tint.destructiveText
        case .waiting: Tint.warningText
        }
    }
}
