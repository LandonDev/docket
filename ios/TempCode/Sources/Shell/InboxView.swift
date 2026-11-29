import SwiftUI
import TempCodeClient
import TempCodeContract

/// The GitHub inbox of every host, over `github.inbox`. The tab paints from
/// the last snapshot on disk and asks each host for its stored snapshot when
/// it opens, with no animation; a pull runs `github.inboxRefresh` (the inbox
/// is a poll, so this is the one place a pull is right) and only then does
/// the list reorder with the default animation. Rows never name the host
/// (the item's screen does, with several); a row is unread by weight alone, and the swipes mark
/// it read or open it on GitHub. The list's spinner, failed lines and empty
/// view follow what each host's read came to (`InboxModel.overlay`), never
/// whether it was merely asked. The rules are `InboxModel`; this is the list.
struct InboxView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    /// The tab's path; in the split the first element is the selection (InboxScreen).
    @Binding var path: [InboxRoute]
    /// The sidebar of the unfolded split: a tap selects instead of pushing, and the row reads selected.
    let split: Bool
    private let store = InboxStore.shared
    /// Hosts whose refresh answered forbidden: that key reads but cannot refresh.
    @State private var refreshRefused: Set<String> = []
    /// Hosts whose last pull failed: a notice line each until the next pull answers.
    @State private var refreshFailed: Set<String> = []
    @State private var opened = false

    var body: some View {
        let clients = model.registry.ordered
        let entries = store.entries(clients: clients)
        let notices = InboxNotices.lines(hosts: store.hosts(clients), refreshDenied: refreshDenied(clients), refreshFailed: refreshFailed)
        let reads = store.hostReads(clients)
        let failed = InboxModel.failedReads(reads)
        // On an iPad the keys move a mark and Return opens it (Desk/ListKeys.swift), so the system's selection, which
        // opens at each move, is left out there; the open item's row keeps the kit's selected step (`tcRow`). The
        // phone's list is master's, with its selection.
        Group {
            if DeskDevice.pad {
                List { rows(clients: clients, entries: entries, notices: notices, reads: reads, failed: failed) }
            } else {
                List(selection: selection) { rows(clients: clients, entries: entries, notices: notices, reads: reads, failed: failed) }
            }
        }
        .tcList()
        // ↑, ↓ and Return with a keyboard (Desk/ListKeys.swift): a mark of its own, Return opens it, the iPad's alone.
        .listKeys(entries.map { InboxModel.key(environmentId: $0.environmentId, item: $0.item) }, takesFocus: true) { key in
            if let entry = entries.first(where: { InboxModel.key(environmentId: $0.environmentId, item: $0.item) == key }) { open(entry) }
        }
        .refreshable { await refresh(clients) }
        .overlay {
            switch InboxModel.overlay(reads, hasRows: !entries.isEmpty, hasNotices: !notices.isEmpty) {
            case .spinner: ProgressView()
            case .empty: EmptyState(InboxModel.emptyTitle, icon: .tray)
            case .offline: Text(InboxModel.offlineLine).textStep(.meta)
            case .none: EmptyView()
            }
        }
        .navigationTitle("Inbox")
        .tcTitle("Inbox")
        .task(id: openKey(clients)) { await load(clients) }
    }

    /// The list's rows, the same under both lists: master's, word for word, with the iPad's row hook.
    @ViewBuilder
    private func rows(clients: [EnvironmentClient], entries: [InboxEntry], notices: [String], reads: [InboxModel.HostRead], failed: [InboxModel.HostRead]) -> some View {
        // One red line names every computer whose read failed, with the one Retry, which reads them all again;
        // the row stays, its spinner turning, until those reads end.
        if !failed.isEmpty {
            InboxFailedLine(words: InboxNotices.failedLine(failed, several: clients.count > 1)) {
                for host in failed {
                    if let client = clients.first(where: { $0.environment.id == host.environmentId }) { await read(client, animated: false, again: true) }
                }
            }
            .tcRow()
        }
        // The hosts' notices as one group under the failure line: 13 pt lines 4 pt apart, not a row each.
        if !notices.isEmpty {
            VStack(alignment: .leading, spacing: InboxMetrics.noticeGap) {
                ForEach(notices, id: \.self) { notice in
                    Text(notice)
                        .textStep(.meta)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(.vertical, Layout.rowVertical)
            .tcRow()
        }
        ForEach(entries) { entry in
            let unread = store.isUnread(entry)
            let key = InboxModel.key(environmentId: entry.environmentId, item: entry.item)
            Button { open(entry) } label: {
                InboxRow(entry: entry, unread: unread, status: InboxModel.status(of: entry.item, viewer: store.snapshot(for: entry.environmentId)?.viewer))
            }
            .tag(key)
            .buttonStyle(.pressable)
            // The row's one fill: pressed, selected, the keys' mark or the pointer's (Desk/RowHover.swift), the iPad's alone.
            .deskRow(key, selected: split && selected == key)
            // In the split the row its column shows sits on the selected step.
            .tcRow(.selected(split && selected == key))
            .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                Button {
                    toggleRead(entry, unread: unread)
                } label: {
                    Label(unread ? "Read" : "Unread", icon: unread ? .envelopeOpen : .envelopeBadge)
                }
                .tcSwipe()
            }
            .swipeActions(edge: .leading, allowsFullSwipe: false) {
                Button {
                    openOnGitHub(entry)
                } label: {
                    Label("GitHub", icon: .safari)
                }
                .tcSwipe()
            }
            .contextMenu {
                Button {
                    openOnGitHub(entry)
                } label: {
                    Label("Open on GitHub", icon: .safari)
                }
                Button {
                    UIPasteboard.general.url = URL(string: entry.item.url)
                } label: {
                    Label("Copy Link", icon: .link)
                }
                Divider()
                Button {
                    toggleRead(entry, unread: unread)
                } label: {
                    Label(unread ? "Mark as Read" : "Mark as Unread", icon: unread ? .envelopeOpen : .envelopeBadge)
                }
            }
        }
    }

    /// The item the split's detail column shows, by its key.
    private var selected: String? { InboxColumns.split(path).selected?.key }

    /// The sidebar's selection, read off the path; a pick clears the detail column.
    private var selection: Binding<String?> {
        Binding(
            get: { split ? InboxColumns.split(path).selected?.key : nil },
            set: { key in
                guard split, let key, key != InboxColumns.split(path).selected?.key,
                      let entry = store.entries(clients: model.registry.ordered).first(where: { InboxModel.key(environmentId: $0.environmentId, item: $0.item) == key }) else { return }
                open(entry)
            }
        )
    }

    private func open(_ entry: InboxEntry) {
        store.markRead(entry)
        let route = InboxRoute.item(environmentId: entry.environmentId, item: entry.item)
        if split {
            path = InboxColumns.path(selected: route, detail: [])
        } else {
            path.append(route)
        }
    }

    private func openOnGitHub(_ entry: InboxEntry) {
        if let url = URL(string: entry.item.url) { openURL(url) }
    }

    /// The weight swaps at once: a mark is a keyboard-speed action, never animated.
    private func toggleRead(_ entry: InboxEntry, unread: Bool) {
        Motion.withoutAnimation {
            if unread { store.markRead(entry) } else { store.markUnread(entry) }
        }
    }

    private func openKey(_ clients: [EnvironmentClient]) -> String {
        clients.map { "\($0.environment.id):\($0.status.transport == .open)" }.joined(separator: ",")
    }

    /// The hosts whose key cannot refresh: a connected read-only key, or a
    /// refresh that already came back forbidden.
    private func refreshDenied(_ clients: [EnvironmentClient]) -> Set<String> {
        refreshRefused.union(clients.filter { $0.status.transport == .open && $0.operateBlock == .readOnly }.map(\.environment.id))
    }

    /// The host's stored snapshot (SQLite, never the network), landing without
    /// animation: on the first open, and again when the tab comes back after a
    /// minute, since the desktop may have refreshed it meanwhile.
    private func load(_ clients: [EnvironmentClient]) async {
        for client in clients where client.status.transport == .open && store.shouldAsk(client.environment.id) {
            await read(client, animated: false)
        }
        openForProof(clients)
    }

    /// One host's stored snapshot. Its outcome is kept: a failure shows the
    /// failed line, and a read cut off is forgotten so the next open asks again.
    /// `again`: a failed host's Retry, which leaves it failed while the read is out, so its row stays and spins.
    private func read(_ client: EnvironmentClient, animated: Bool, again: Bool = false) async {
        let id = client.environment.id
        if !again { store.markAsked(id) }
        do {
            let snapshot = try await client.request(Methods.GithubInbox.self, .init())
            if animated {
                withAnimation(.default) { store.put(snapshot, for: id) }
            } else {
                Motion.withoutAnimation { store.put(snapshot, for: id) }
            }
        } catch {
            if Task.isCancelled || error is CancellationError { store.forgetAsk(id) } else { store.markFailed(id) }
        }
    }

    /// The pull: GitHub is asked again and the rows move under the default
    /// animation. A read-only key is known before the call and reads the
    /// stored snapshot instead; a refusal the host answers is read the same way.
    private func refresh(_ clients: [EnvironmentClient]) async {
        var refused: Set<String> = []
        var failed: Set<String> = []
        defer {
            refreshRefused = refused
            refreshFailed = failed
        }
        for client in clients where client.status.transport == .open {
            if client.operateBlock == .readOnly {
                await read(client, animated: true)
                continue
            }
            do {
                let snapshot = try await client.request(Methods.GithubInboxRefresh.self, .init(reason: .manual))
                withAnimation(.default) { store.put(snapshot, for: client.environment.id) }
            } catch let error as TransportError where error.isForbidden {
                refused.insert(client.environment.id)
                await read(client, animated: true)
            } catch {
                failed.insert(client.environment.id)
            }
        }
    }

    /// DEBUG only: `TC_TEST_OPEN=item` (or `item-diff`) pushes the newest pull request for the proof's detail shots.
    private func openForProof(_ clients: [EnvironmentClient]) {
        guard TestHooks.open == "item" || TestHooks.open == "item-diff", !opened else { return }
        let entries = store.entries(clients: clients)
        guard let entry = entries.first(where: { $0.item.kind == .pr }) ?? entries.first else { return }
        opened = true
        open(entry)
    }
}

/// One row, the way Mail lays a message out: the author's picture, the
/// title (medium while unread, the desktop's weight rule) with the time
/// trailing in the stamp step, then a muted line with the kind, the author,
/// the repository and number, and what the item waits on in the one color
/// that means it. Bare, no rule between rows.
struct InboxRow: View {
    let entry: InboxEntry
    let unread: Bool
    let status: InboxStatus?
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var avatarSize: CGFloat = 36
    private let gap: CGFloat = 12

    var body: some View {
        let item = entry.item
        let weight: Font.Weight = unread ? .medium : .regular
        let failing = InboxRow.failing(status, item: item)
        HStack(alignment: .top, spacing: gap) {
            InboxAvatar(url: item.author?.avatarUrl ?? "", login: item.author?.login ?? "", size: avatarSize)
                .padding(.top, 1)
            VStack(alignment: .leading, spacing: 3) {
                if typeSize.isAccessibilitySize {
                    // At accessibility sizes the title wraps across the row, and the time takes its own line
                    // under the source line, so neither cuts the other.
                    Text(item.title)
                        .textStep(.title, weight: weight)
                        .lineLimit(nil)
                        .fixedSize(horizontal: false, vertical: true)
                    if let failing { failure(failing) }
                    InboxRowMeta(entry: entry, weight: weight, status: failing == nil ? status : nil)
                    AgoText(entry.updatedMs)
                } else {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(item.title)
                            .textStep(.title, weight: weight)
                            .lineLimit(2)
                        Spacer(minLength: 0)
                        AgoText(entry.updatedMs)
                    }
                    if let failing { failure(failing) }
                    InboxRowMeta(entry: entry, weight: weight, status: failing == nil ? status : nil)
                }
            }
        }
        .padding(.vertical, 10)
        .frame(minHeight: Layout.rowHeight)
        // VoiceOver hears the whole row (title, author, repository, checks, time); unread is its value.
        .accessibilityElement(children: .combine)
        .accessibilityValue(unread ? "New" : "")
    }

    /// A failing check (a destructive state on an open item): the outcome the row says on its own line.
    static func failing(_ status: InboxStatus?, item: GithubInboxItem) -> InboxStatus? {
        guard let status, status.tone == .destructive, item.state == .open else { return nil }
        return status
    }

    /// The failure rule: the failure mark leading, the outcome in the destructive ink, directly under the title
    /// and never at the end of the source line. A row without a failure keeps its anatomy.
    private func failure(_ status: InboxStatus) -> some View {
        FailureWords(status.text, lineLimit: typeSize.isAccessibilitySize ? nil : 1)
            .font(TextStep.meta.font)
    }

    /// The name after the owner: one owner is the common case, and the phone has no room for it.
    static func repoName(_ repo: String) -> String {
        repo.split(separator: "/").last.map(String.init) ?? repo
    }
}

/// The dim line under the title: the kind glyph (its stroke the title's
/// weight), the author, the repository and number, the status word in its
/// color. No host: with it the line cut both the repository and the host,
/// and the item's screen names it. One line that truncates the repository
/// first; at accessibility sizes two lines, who over what, so the status
/// never pushes the row past the screen.
private struct InboxRowMeta: View {
    let entry: InboxEntry
    let weight: Font.Weight
    let status: InboxStatus?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Group {
            if typeSize.isAccessibilitySize {
                // Each fact on its own line, whole: the author, then the repository and number, then the state.
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 4) {
                        kind
                        author
                    }
                    source
                    what
                }
            } else {
                HStack(spacing: 8) {
                    HStack(spacing: 4) {
                        kind
                        author
                        source
                    }
                    what
                }
            }
        }
        .font(TextStep.meta.font)
    }

    private var kind: some View {
        let isPr = entry.item.kind == .pr
        return MetaGlyph(isPr ? .arrowTrianglePull : .circleCircle, weight: weight, label: isPr ? "Pull request" : "Issue")
    }

    // Facts, so `Ink.muted` (4.5:1) named outright, never a step relative to the row's own style.
    @ViewBuilder private var author: some View {
        if let author = entry.item.author?.login, !author.isEmpty {
            Text(author)
                .foregroundStyle(Ink.muted)
                .lineLimit(1)
                .layoutPriority(1)
        }
    }

    private var source: some View {
        Text("\(InboxRow.repoName(entry.item.repo)) #\(entry.item.number)")
            .foregroundStyle(Ink.muted)
            .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
            .truncationMode(.middle)
    }

    /// The state's word in its tone. A failing check is not here: the row says it under the title (`InboxRow`).
    @ViewBuilder private var what: some View {
        if let status {
            Text(status.text)
                .foregroundStyle(status.tone.color)
                .lineLimit(1)
                .layoutPriority(1)
        }
    }
}

/// The Inbox's own lengths.
enum InboxMetrics {
    /// Between two of the hosts' notice lines.
    static let noticeGap: CGFloat = 4
}

/// What stands over the Inbox's rows, in as few lines as say it: one red
/// line for every failed read, and the hosts whose key cannot refresh named
/// together on one muted line (`InboxModel.notices` says it once per host),
/// then the model's other notices as they are.
enum InboxNotices {
    static func failedLine(_ failed: [InboxModel.HostRead], several: Bool) -> String {
        guard failed.count > 1 else { return failed.first.map { InboxModel.failedLine($0, several: several) } ?? "" }
        return "Couldn't read the inbox on \(names(failed.map(\.name)))."
    }

    static func lines(hosts: [InboxModel.Host], refreshDenied: Set<String>, refreshFailed: Set<String>) -> [String] {
        let rest = InboxModel.notices(hosts: hosts, refreshDenied: [], refreshFailed: refreshFailed)
        let denied = hosts.filter { refreshDenied.contains($0.environmentId) }
        guard !denied.isEmpty,
              // The model's own words for the denied key, as it says them when every host's is.
              let words = InboxModel.notices(hosts: denied.map { InboxModel.Host(environmentId: $0.environmentId, name: $0.name, snapshot: nil) },
                                             refreshDenied: Set(denied.map(\.environmentId))).first
        else { return rest }
        let line = denied.count == hosts.count ? words : "\(names(denied.map(\.name))): \(words)"
        return [line] + rest
    }

    /// "Mac, Studio Mac and Mac mini".
    static func names(_ names: [String]) -> String {
        guard let last = names.last, names.count > 1 else { return names.first ?? "" }
        return names.dropLast().joined(separator: ", ") + " and " + last
    }
}

/// The one failed-read line: the failure mark, the words in the destructive
/// ink naming every computer whose read failed, and the compact Retry, which
/// turns to a spinner while the reads are out. At accessibility sizes Retry
/// takes the line under the words.
private struct InboxFailedLine: View {
    let words: String
    let retry: () async -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var reading = false

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Layout.rowGap))
            : AnyLayout(HStackLayout(alignment: .center, spacing: Layout.rowGap))
        layout {
            HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                Glyph(.exclamationmarkCircle, size: .small)
                    .foregroundStyle(Tint.destructive)
                    .accessibilityHidden(true)
                Text(words)
                    .textStep(.meta, tint: Tint.destructiveText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if reading {
                ProgressView()
            } else {
                PillButton("Retry") {
                    Task {
                        reading = true
                        await retry()
                        reading = false
                    }
                }
            }
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("inbox-failed")
    }
}
