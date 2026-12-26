import LifeKit
import SwiftUI
import TempCodeClient
import enum TempCodeClient.ChatSource
import TempCodeContract

/// Messages for every job: a place of the Work tab (docs/IOS-DESIGN.md "Work on the phone", ### Messages). One row a
/// conversation, unread first, then the newest: the route's glyph, who, the last words, the time and the job.
/// LifeOS's chat on LifeKit's live `chats:list`, one query a sector, on the whole LifeOS session (`LifeReach`), else
/// the picked job's own session; held only while the list is on screen. A row opens its conversation in the detail
/// (`Route.chat`); on the open Duo the first unread fills an empty detail.
struct MessagesScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    /// The filter's pick: a job's entry key, nil for All Jobs. Starts at the route's job.
    @State private var pick: String?
    @State private var refused: Set<String> = []
    let job: String?

    init(job: String?) {
        self.job = job
        _pick = State(initialValue: job)
    }

    var body: some View {
        let clients = model.registry.ordered.filter(\.work.isOn)
        let jobs = clients.flatMap { LifeReach.jobs(environmentId: $0.environment.id, workspaces: $0.workspaces) }
        let hosts = clients.map { LifeReach.Host(environmentId: $0.environment.id, name: $0.environment.name, open: $0.work.linked, key: $0.work.key) }
        let reach = LifeReach.reach(jobs: jobs, hosts: hosts, refused: refused)
        let offered = LifeReach.offered(reach, jobs: jobs)
        let all = LifeReach.offersAll(reach)
        let shown = LifeReach.pick(pick, jobs: jobs, offered: offered, all: all)
        let filter = offered.count > 1 ? offered.map { PlaceJob(id: $0.id, name: $0.name, sector: $0.sector) } : []
        Group {
            switch reach {
            case .unavailable(let why):
                EmptyState(WorkPlace.messages.title, icon: WorkPlace.messages.icon, detail: why)
                    .tcGround()
                    .navigationTitle(WorkPlace.messages.title)
                    .tcTitle(WorkPlace.messages.title)
            case .whole(let environmentId):
                if let client = model.registry.client(environmentId) {
                    MessagesList(
                        host: WorkLifeHost.every(client),
                        sectors: LifeReach.sectors(pick: shown, offered: offered),
                        jobs: offered,
                        seats: .init(jobs: jobs, hosts: hosts),
                        showsJob: shown == nil,
                        job: job,
                        filter: filter,
                        pick: Binding(get: { shown }, set: { pick = $0 }),
                        all: all
                    )
                    .onChange(of: WorkLifeHost.every(client).refusedWhole, initial: true) { _, refusedNow in
                        if refusedNow { refused.insert(environmentId) }
                    }
                }
            case .perJob:
                if let picked = offered.first(where: { $0.id == shown }),
                   let client = model.registry.client(picked.environmentId),
                   let workspace = client.workspaces.first(where: { $0.id == picked.workspaceId }) {
                    MessagesList(
                        host: WorkLifeHost.of(client, workspace: workspace),
                        sectors: [picked.sector],
                        jobs: [picked],
                        seats: .init(jobs: [picked], hosts: hosts),
                        showsJob: false,
                        job: job,
                        filter: filter,
                        pick: Binding(get: { shown }, set: { pick = $0 }),
                        all: all
                    )
                    .id(picked.id)
                }
            }
        }
        .task { MessagesPresses.shared.attach { [registry = model.registry] in registry.client($0) } }
        .accessibilityIdentifier("place-messages")
    }
}

/// The list on one LifeOS session: each sector's live page, joined and ordered.
private struct MessagesList: View {
    @Environment(ShellNavigator.self) private var navigator
    @Environment(AppModel.self) private var model
    let host: WorkLifeHost
    let sectors: [String]
    let jobs: [LifeReach.Job]
    /// Every computer's jobs, for where a thread about a conversation starts.
    let seats: WorkLifeHost.Seating
    /// All Jobs: each row names its job.
    let showsJob: Bool
    let job: String?
    let filter: [PlaceJob]
    let pick: Binding<String?>
    let all: Bool
    /// The pages' rows joined and ordered, kept until a page's rows change: a selection or a tick sorts nothing.
    @State private var ordered = KeptValue<[[ChatRow]], [ChatRow]>()

    var body: some View {
        let store = host.store
        let pages = store.map { store in sectors.map { MessagesReads.list(store, sector: $0) } } ?? []
        let rows = Self.rows(pages, kept: ordered)
        // The conversation open in the detail, read once for every row.
        let shown = navigator.detailRoot
        let shownChat = shown.flatMap(rowId)
        let ids = rows.map(\.id)
        let failed = LifeosDownPress(host: host).row(Self.failure(host: host, pages: pages)) { await retry(pages) }
        WorkPlaceScreen(
            place: .messages,
            job: job,
            ids: ids,
            loading: Self.loading(host: host, pages: pages, rows: rows),
            empty: PlaceEmpty(title: "No Messages"),
            failure: failed.words,
            // Try Again only where asking again can help; a sign-in opens Connections on the job's computer, as Mail's does.
            retry: failed.retry,
            press: failed.press,
            waits: failed.waits,
            jobs: filter,
            filter: filter.isEmpty ? nil : pick,
            refresh: { await MessagesReads.again(pages) },
            pick: PlacePick(first: rows.filter(\.unread).map(\.id), rowOf: rowId) { id in
                if let route = route(rows.first { $0.id == id }) { navigator.open(route) }
            }
        ) {
            ForEach(rows) { row in
                ChatRowView(row: row, job: showsJob ? row.sector : nil, jobName: showsJob ? jobName(row.sector) : nil, selected: shownChat == row.id && shown == route(row)) {
                    if let route = route(row) { navigator.open(route) }
                }
                .onAppear { if row.id == rows.last?.id { pages.forEach { $0.loadMore() } } }
                .swipeActions(edge: .leading) { markButton(row, store: store).tcSwipe() }
                .swipeActions(edge: .trailing, allowsFullSwipe: false) { threadButton(row).tcSwipe() }
                // The long press holds what the swipes do, so the two never disagree.
                .contextMenu {
                    markButton(row, store: store)
                    threadButton(row)
                }
            }
            // The foot as it pages on: a next page that failed says so, and Try Again asks each failed page again; a
            // spinner while one reads (`MessagesRules.nextPages`).
            switch MessagesRules.nextPages(pages.map { (waiting: $0.isLoadingMore, failed: $0.more.last?.hasFailed == true) }) {
            case .reading:
                ProgressView().frame(maxWidth: .infinity).tcRow()
            case .failed:
                FailedRead(words: MessagesRules.moreFailed, retry: { retryMore(pages) }, identifier: "messages-more-failed", tint: Tint.destructiveText)
                    .listRowSeparator(.hidden)
            case nil:
                EmptyView()
            }
        }
        .holdingChats(store, keys: pages.map(\.query.key))
        .lifeSheets(host)
        .onChange(of: seats, initial: true) { host.seat(seats, in: model.registry) }
        .task(id: ObjectIdentifier(host)) { await host.prepare() } // a fresh session from a parent redraw is asked for too
    }

    @ViewBuilder private func markButton(_ row: ChatRow, store: LifeStore?) -> some View {
        if let store {
            Button(row.unread ? "Mark Read" : "Mark Unread", icon: row.unread ? .envelopeOpen : .envelopeBadge) {
                let unread = row.unread
                Task { await MessagesReads.mark(store, chatId: row.id, unread: !unread, host: host.client.environment.name) }
            }
        }
    }

    @ViewBuilder private func threadButton(_ row: ChatRow) -> some View {
        if host.startsThreads {
            Button("New Thread", icon: .plusBubble) { host.startThread(about: MessagesReads.chip(row), sector: Sector(rawValue: row.sector)) }
        }
    }

    /// Where a conversation opens: on the host of the job that holds its sector, the signer's own first.
    private func route(_ row: ChatRow?) -> Route? {
        guard let row, let job = jobs.first(where: { $0.sector == row.sector }) else { return nil }
        return .chat(environmentId: job.environmentId, workspaceId: job.workspaceId, chatId: row.id)
    }

    /// A sector's job by its own name on this phone (the filter's), else the sector's.
    private func jobName(_ sector: String) -> String {
        filter.first { $0.sector == sector }?.name ?? TodayWords.sectorName(sector)
    }

    private func rowId(_ route: Route) -> String? {
        if case .chat(_, _, let chatId) = route { return chatId }
        return nil
    }

    private func retry(_ pages: [PagedQuery<ChatRow>]) async {
        if host.store == nil { return await host.prepare() }
        pages.forEach { $0.retryNow() }
    }

    /// Each sector's next page that failed, asked again.
    private func retryMore(_ pages: [PagedQuery<ChatRow>]) {
        for page in pages {
            if let next = page.more.last, next.hasFailed { next.retryNow() }
        }
    }

    static func rows(_ pages: [PagedQuery<ChatRow>], kept: KeptValue<[[ChatRow]], [ChatRow]>? = nil) -> [ChatRow] {
        #if DEBUG
        if MessagesFixtures.on { return MessagesRules.ordered(MessagesFixtures.rows) }
        #endif
        let each = pages.map(\.rows)
        guard let kept else { return MessagesRules.ordered(each.flatMap { $0 }) }
        return kept.value(for: each) { MessagesRules.ordered(each.flatMap { $0 }) }
    }

    static func loading(host: WorkLifeHost, pages: [PagedQuery<ChatRow>], rows: [ChatRow]) -> Bool {
        #if DEBUG
        if MessagesFixtures.on { return false }
        #endif
        if case .unavailable = host.phase { return false }
        return host.store == nil || pages.contains(where: \.isLoading)
    }

    static func failure(host: WorkLifeHost, pages: [PagedQuery<ChatRow>]) -> String? {
        #if DEBUG
        if MessagesFixtures.on { return nil }
        #endif
        if case .unavailable(let why) = host.phase { return why }
        return pages.contains(where: \.hasFailed) ? "LifeOS did not answer." : nil
    }
}

/// One conversation's row, bare on the ground, the desktop's (work/messages/ChatList.tsx `ChatRowView`): the 6 pt
/// `foreground` unread dot in the mark column, the route's glyph in muted, both on the name's first line; who (medium
/// while unread, regular at rest) with the time trailing on that line as a muted stamp and, on All Jobs, the job under
/// it; the last words under the name in muted.
struct ChatRowView: View {
    /// The route glyph's column grows with the glyph it holds, so at the largest sizes it never runs into the name.
    @ScaledMetric(relativeTo: .footnote) private var glyph = Layout.glyphWidth
    /// The route glyph's own side: the kit's small glyph, scaled with the footnote as `Glyph(size: .small)` is.
    @ScaledMetric(relativeTo: .footnote) private var glyphSide = GlyphMetrics.small
    /// The unread dot and its column, scaled with the title as the rail's are.
    @ScaledMetric(relativeTo: .subheadline) private var dot = RailMark.unreadDot
    @ScaledMetric(relativeTo: .subheadline) private var mark = Layout.markWidth
    @Environment(\.dynamicTypeSize) private var typeSize
    let row: ChatRow
    /// The job's sector, when the list holds every job's rows.
    let job: String?
    /// The job's name on All Jobs, under the time; VoiceOver hears it first.
    var jobName: String? = nil
    let selected: Bool
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            // At accessibility sizes the words wrap and the time goes under them (Today's rule).
            let large = typeSize.isAccessibilitySize
            HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                // The unread dot in the mark column, on the name's line; the label says "unread".
                Circle()
                    .fill(row.unread ? Ink.foreground : Color.clear)
                    .frame(width: dot, height: dot)
                    .frame(width: mark, height: mark)
                    .centredOnFirstLine(side: mark, base: Layout.markWidth)
                    .accessibilityHidden(true)
                // A plain sized image: the row fixes the column and the words say the route, so it is decorative.
                Image(icon: ChatGlyph.icon(row.source))
                    .resizable()
                    .scaledToFit()
                    .frame(width: glyphSide, height: glyphSide)
                    .foregroundStyle(Ink.muted)
                    .frame(width: glyph, height: glyphSide)
                    .centredOnFirstLine(side: glyphSide, base: GlyphMetrics.small)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.name)
                        .textStep(.title, weight: row.unread ? .medium : .regular)
                        .lineLimit(large ? 3 : 1)
                    Text(MessagesRules.rowLine(row))
                        .textStep(.meta)
                        .lineLimit(large ? 4 : 2)
                    if large { trail(.leading) }
                }
                if !large {
                    Spacer(minLength: 0)
                    trail(.trailing).fixedSize()
                }
            }
            .padding(.vertical, Layout.rowVertical)
            .frame(minHeight: Layout.rowHeight + Layout.rowVertical)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
        // The kit's row (`tcRow`, with the selected step in a split pose) through the place's own modifier.
        .placeSelected(selected)
        .rowInitProbe(work: row.id)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(label)
        .accessibilityIdentifier("chat-row")
    }

    /// The time, and on All Jobs the job under it: one order on every page, as Today has it.
    private func trail(_ alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: 2) {
            Text(TimeFormat.stamp(Int(row.lastAt)))
                .textStep(.stamp)
                .lineLimit(1)
            if let job, let jobName { JobMark(name: jobName, sector: job) }
        }
    }

    private var label: String { MessagesRules.rowLabel(row, job: jobName) }
}

/// A conversation's route glyph. No brand marks: a channel's number sign for Slack, the rest by what they are.
enum ChatGlyph {
    static func icon(_ source: ChatSource) -> Icon { Icon(named: of(source)) }

    static func of(_ source: ChatSource) -> String {
        switch source {
        case .slack: "number"
        case .discord: "gamecontroller"
        case .imessage: "message"
        case .teams: "person.3"
        case .other: "bubble.left"
        }
    }
}
