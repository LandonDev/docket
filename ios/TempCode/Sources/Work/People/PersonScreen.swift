import LifeKit
import LifeKitUI
import SwiftUI
import TempCodeClient
import TempCodeContract

/// A person's page, in the detail (docs/IOS-DESIGN.md "Work on the phone", ### People): who they are, then what is
/// open with them in the job, each section only when it has something: Mail, Coming Up, Asked for by Them, Waiting on
/// Them, Shared with Them, Past Meetings, Answered. LifeOS's `people:page` on the job's own session, asked about the
/// host's guest links named for them; the forms they answered from the host (`work.msforms.byPerson`). The bar holds
/// Write (Mail's own composer, its send held as every send) and New Thread (a Work thread with their chip).
struct PersonScreen: View {
    @Environment(AppModel.self) private var model
    let environmentId: String
    let workspaceId: String
    let personId: String

    var body: some View {
        if let client = model.registry.client(environmentId),
           let host = MessagesReads.host(environmentId: environmentId, workspaceId: workspaceId, registry: model.registry),
           let sector = host.sector?.rawValue {
            PersonPageView(client: client, host: host, workspaceId: workspaceId, sector: sector, personId: personId)
                .id("\(environmentId)|\(workspaceId)|\(personId)")
        } else {
            EmptyState("Person Not Here", icon: WorkPlace.people.icon, detail: "Their job’s computer is not paired with \(ThisDevice.thisDevice).")
                .tcGround()
                .navigationBarTitleDisplayMode(.inline)
        }
    }
}

private struct PersonPageView: View {
    @Environment(\.openURL) private var openURL
    @Environment(ShellNavigator.self) private var navigator
    let host: WorkLifeHost
    let client: EnvironmentClient
    let workspaceId: String
    let sector: String
    let personId: String
    /// The host's guest links, read once and again on their push; nil until the first answer (the page never waits
    /// for them).
    @State private var links: [GuestLinkRow]?
    @State private var answered: [MsFormAnswered] = []
    /// The page as it last answered, and the name it gave: shown while the page is asked again with that name's
    /// guest links, so the page lands once and never blanks.
    @State private var shown: PersonPage?
    @State private var knownName: String?

    /// What the page can say before it has a page.
    enum Waiting: Equatable { case loading, unavailable(String), failed, missing }

    init(client: EnvironmentClient, host: WorkLifeHost, workspaceId: String, sector: String, personId: String) {
        self.client = client
        self.host = host
        self.workspaceId = workspaceId
        self.sector = sector
        self.personId = personId
    }

    var body: some View {
        let store = host.store
        let directory = store.map { PeopleReads.directory($0, sector: sector) }
        // The directory names the person when it holds them; else the page's own answer does. The page is asked as
        // soon as the guest links are known, never waiting on the directory (which reads only the first thousand).
        let contact = Self.contact(directory, personId: personId)
        let name = contact?.name ?? knownName
        let emails = shown?.person.emails ?? contact?.emails ?? []
        let mine = name.map { PeopleRules.links(links ?? [], name: $0, emails: emails, now: Date().timeIntervalSince1970 * 1000) } ?? []
        // Asked as soon as LifeOS is up, with the guest links known so far (none until the host lists them): the links
        // join the next ask, and the page shown stays meanwhile.
        let query = store.map { PeopleReads.page($0, personId: personId, sector: sector, shared: mine) }
        let answer = Self.answer(query, personId: personId)
        let read = answer ?? nil
        let missing = answer.map { $0 == nil } == true
        // LifeOS saying it holds no such person (merged, deleted) closes the kept page: "Can’t Find This Person".
        let page = PeopleRules.shownPage(answer: answer, kept: shown)
        let stale = PeopleRules.refreshLine(kept: page != nil, failing: Self.failing(query))
        let title = missing ? WorkPlace.people.title : page?.person.name ?? name ?? WorkPlace.people.title
        content(page: page, waiting: Self.waiting(phase: host.phase, query: query), stale: stale, links: mine, retry: {
            if host.store == nil { Task { await host.prepare() } } else { query?.retryNow() }
        })
            // Inside the screen's sheets, which never read at its measure.
            .pageMeasure(.page)
            // Write's Send counts its five seconds here too: this page draws no Mail capsule, so TempCode's own shows
            // the wait with Undo (a stopped or refused send is the sticky toast, `MailPresses.tell`).
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if let counting = MailPresses.shared.counting(on: host.scene) {
                    UndoCapsule(line: counting.line, identifier: "mail-undo") { MailPresses.shared.takeBack(counting) }
                        .transition(.opacity)
                }
            }
            .animation(Motion.base, value: MailPresses.shared.counting(on: host.scene)?.id)
            // This page offers its scene's Undo while shown; away from it, the tab's foot does (`ElsewhereUndo`).
            .task(id: host.scene.map { ObjectIdentifier($0) }) { if let scene = host.scene { await MailPresses.shared.pageShown(scene) } }
            .onChange(of: read) { _, now in
                guard let now else { return }
                shown = now
                knownName = now.person.name
            }
            // Gone from LifeOS: the next ask (new guest links) never brings the old page back while it is asked.
            .onChange(of: missing) { _, missing in
                if missing { shown = nil }
            }
            .navigationTitle(title)
            .tcTitle(title)
            .toolbar {
                if let page {
                    ToolbarItemGroup(placement: .primaryAction) { verbs(page.person) }
                }
            }
            .holdingChats(store, keys: [directory?.key, query?.key].compactMap { $0 })
            .lifeSheets(host)
            .task(id: ObjectIdentifier(host)) { await host.prepare() } // a fresh session from a parent redraw is asked for too
            .onAppear { ShownLifeHost.shared.host = host }
            .readsHost(client, rev: client.work.guestsRev, holds: false) { await readLinks() }
            .task(id: page?.person.emails) { await readAnswered(page?.person.emails ?? []) }
            .accessibilityIdentifier("person")
    }

    @ViewBuilder private func content(page: PersonPage?, waiting: Waiting, stale: String?, links: [GuestLinkRow], retry: @escaping () -> Void) -> some View {
        if let page {
            List {
                // A read that failed over the page on screen: the last read stays under it, said once, with Try Again.
                if let stale {
                    Section { FailedRead(words: stale, retry: { retry() }, identifier: "person-failed", tint: Tint.destructiveText) }
                }
                Section {
                    // An address writes to them and a number calls them; a number's row also texts it. The long press
                    // holds the same acts and Copy.
                    ForEach(page.person.emails, id: \.self) { address in
                        ReachRow(way: address, press: writes ? { write(to: address) } : nil) {
                            if writes { Button("Write", icon: .squareAndPencil) { write(to: address) } }
                        }
                        .accessibilityHint(writes ? "Writes to them" : "")
                    }
                    ForEach(page.person.phones, id: \.self) { number in
                        let call = PeopleRules.dial(number, scheme: "tel"), text = PeopleRules.dial(number, scheme: "sms")
                        ReachRow(way: number, press: call.map { url in { openURL(url) } }, text: text.map { url in { openURL(url) } }) {
                            if let call { Button("Call", icon: .phone) { openURL(call) } }
                            if let text { Button("Send Message", icon: .message) { openURL(text) } }
                        }
                        .accessibilityHint(call == nil ? "" : "Calls them")
                    }
                    let notes = page.person.notes.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !notes.isEmpty { Text(notes).textStep(.title).pageRow() }
                }
                let sections = PeopleRules.sections(page, links: links, answered: answered)
                ForEach(sections, id: \.self) { section in
                    Section {
                        rows(section, page: page, links: links)
                    } header: {
                        // A heading is sentence case, the look's (the words are the client package's).
                        SectionHeader(PersonHeading.sentence(section.title))
                    }
                }
                if sections.isEmpty {
                    Section { Text("Nothing is open with \(page.person.name) here.").textStep(.meta).pageRow() }
                }
            }
            .tcList()
        } else {
            switch waiting {
            case .loading:
                PageBones(label: "Loading this person")
            case .missing:
                EmptyState("Can’t Find This Person", icon: WorkPlace.people.icon)
                    .tcGround()
            case .unavailable(let why):
                // Try Again only for silence; a sign-in opens Connections on the job's computer, as Mail's does (the shared rule).
                EmptyState("Can’t Reach LifeOS", icon: WorkPlace.people.icon, detail: LifeosDownPress(host: host).line(why)) {
                    LifeosDownPress(host: host).actions(retry: { retry() })
                }
                .tcGround()
            case .failed:
                EmptyState("Can’t Read This Person", icon: WorkPlace.people.icon) {
                    Button("Try Again", action: retry)
                        .tcButton(.secondary, size: .small)
                }
                .tcGround()
            }
        }
    }

    @ViewBuilder private func rows(_ section: PeopleRules.Section, page: PersonPage, links: [GuestLinkRow]) -> some View {
        switch section {
        case .mail:
            ForEach(page.mail) { mail in
                LineRow(title: mail.subject.isEmpty ? "(no subject)" : mail.subject, line: mail.snippet, trail: TimeFormat.stamp(Int(mail.lastMessageAt)), strong: mail.unread) {
                    host.open(.thread(id: mail.id))
                    navigator.open(.workView(environmentId: client.environment.id, workspaceId: workspaceId, view: "mail"))
                }
                .pageRow()
            }
        case .coming, .recent:
            ForEach(section == .coming ? page.coming : page.recent) { event in
                LineRow(title: event.title, line: event.location, trail: TimeFormat.stamp(Int(event.startsAt))) {
                    navigator.open(.prep(environmentId: client.environment.id, workspaceId: workspaceId, eventId: event.id))
                }
                .pageRow()
            }
        case .asked, .waiting:
            ForEach(page.tasks.filter { $0.relation == section.rawValue }) { task in
                LineRow(title: task.title, line: nil, trail: task.dueAt.map { TodayWords.taskDue($0, timed: task.dueTimed) }) {
                    host.present(.task(id: task.id), facing: .trailing)
                }
                .pageRow()
            }
        case .shared:
            ForEach(page.shared, id: \.id) { item in
                let link = links.first { $0.source.id == item.id }
                LineRow(title: item.title, line: link.map { PeopleRules.linkWords($0, calendar: .current) }, trail: nil, open: nil)
                    .pageRow()
            }
        case .answered:
            ForEach(answered, id: \.formId) { form in
                LineRow(title: form.title, line: nil, trail: form.at.map { TimeFormat.stamp(Int($0)) }) {
                    navigator.open(.workView(environmentId: client.environment.id, workspaceId: workspaceId, view: "forms"))
                }
                .pageRow()
            }
        }
    }

    private var writes: Bool { client.work.may(.lifeosJwt) }

    private func write(to address: String) {
        host.present(.compose(.new(to: [address])), facing: .trailing)
    }

    @ViewBuilder private func verbs(_ person: PersonPage.Person) -> some View {
        if let address = person.emails.first, writes {
            Button("Write", icon: .squareAndPencil) { write(to: address) }
                .accessibilityIdentifier("person-write")
        }
        if client.work.may(.sessionCreate) {
            Button("New Thread", icon: .plusBubble) {
                host.startThread(about: ChipWords.lifeos(.person, table: .people, id: person.id, label: person.name), sector: host.sector)
            }
            .accessibilityIdentifier("person-thread")
        }
    }

    private func readLinks() async {
        #if DEBUG
        if PeopleFixtures.on { links = []; return }
        #endif
        // A host that cannot list its links asks LifeOS about none: the page still lands.
        links = (try? await client.work.guestLinks()) ?? links ?? []
    }

    private func readAnswered(_ emails: [String]) async {
        #if DEBUG
        if PeopleFixtures.on { answered = emails.isEmpty ? [] : PeopleFixtures.answered; return }
        #endif
        guard !emails.isEmpty, client.work.may(.msformsByPerson) else { return }
        if let rows = try? await client.work.formsAnswered(workspaceId: workspaceId, emails: emails) { answered = PeopleRules.answered(rows) }
    }

    static func contact(_ directory: LiveQuery<[DirectoryPerson]>?, personId: String) -> DirectoryPerson? {
        #if DEBUG
        if PeopleFixtures.on { return PeopleFixtures.people.first { $0.id == personId } }
        #endif
        return directory?.value?.first { $0.id == personId }
    }

    /// Before a page: LifeOS out of reach (the host's own words, as the list says them), a read that failed, LifeOS
    /// answering that it holds no such person (merged, deleted), else still loading.
    static func waiting(phase: WorkLifeHost.Phase, query: LiveQuery<PersonPage?>?) -> Waiting {
        #if DEBUG
        if PeopleFixtures.on { return .loading }
        #endif
        if case .unavailable(let why) = phase { return .unavailable(why) }
        guard let query else { return .loading }
        if query.hasFailed { return .failed }
        if case .some(.none) = query.value { return .missing }
        return .loading
    }

    /// The page's query is failing, whether or not it holds an answer: a kept answer, or the page shown from the ask
    /// before (new guest links), says nothing of it. The next answer clears it.
    static func failing(_ query: LiveQuery<PersonPage?>?) -> Bool {
        #if DEBUG
        if PeopleFixtures.on { return false }
        #endif
        return query?.failure != nil
    }

    /// LifeOS's answer: nil while it is asked, `.some(nil)` for a person it does not hold (`PeopleRules.shownPage`).
    static func answer(_ query: LiveQuery<PersonPage?>?, personId: String) -> PersonPage?? {
        #if DEBUG
        if PeopleFixtures.on { return PeopleFixtures.page(personId).map(Optional.some) }
        #endif
        return query?.value
    }
}

/// One way to reach them: an address or a number on its own line, in the link's ink when it can be pressed. Never
/// hyphenated inside an address (a wrapped one is: "dana@cos-micgames"): at accessibility sizes it shrinks to fit whole,
/// to half its size; past that, or at any size, a long one keeps its two ends and gives up its middle.
private struct ReachRow<Acts: View>: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let way: String
    let press: (() -> Void)?
    var text: (() -> Void)?
    @ViewBuilder let acts: () -> Acts

    var body: some View {
        HStack(spacing: Layout.rowGap) {
            if let press {
                Button(action: press) { words }.buttonStyle(.pressable)
            } else {
                words
            }
            if let text {
                Button(action: text) {
                    Glyph(.message)
                        .foregroundStyle(Ink.muted)
                        .frame(minWidth: Layout.rowHeight, minHeight: Layout.rowHeight)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.pressableControl)
                .accessibilityLabel("Send Message")
            }
        }
        .contextMenu {
            acts()
            Button("Copy", icon: .docOnDoc) { UIPasteboard.general.string = way }
        }
        .tcRow()
    }

    private var words: some View {
        Text(way)
            .textStep(.title, tint: press == nil ? nil : Tint.link)
            .lineLimit(1)
            .truncationMode(.middle)
            .minimumScaleFactor(typeSize.isAccessibilitySize ? 0.5 : 1)
            .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
            .contentShape(Rectangle())
    }
}

/// A row of a page's section: a title (medium while unread), one muted line, a muted trailing stamp; a button when it
/// opens something. Its caller gives it a row's breath and the kit's row (`pageRow()` here; Prep the same by hand).
struct LineRow: View {
    /// Fixed words its bones are drawn from.
    static var sample: LineRow { LineRow(title: "A row’s title in the section", line: "Its line under the title", trail: "9:41 AM", open: nil) }

    @Environment(\.dynamicTypeSize) private var typeSize
    let title: String
    let line: String?
    let trail: String?
    var strong = false
    let open: (() -> Void)?

    var body: some View {
        if let open {
            Button(action: open) { label }
                .buttonStyle(.pressable)
        } else {
            label
        }
    }

    private var label: some View {
        // At accessibility sizes the title and its line span the row and the stamp takes its own line under them
        // (Today's rule), so a time never squeezes the words into a half-width column.
        let large = typeSize.isAccessibilitySize
        return HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
            VStack(alignment: .leading, spacing: 2) {
                // At accessibility sizes the words wrap further, so a long subject is read whole.
                Text(title).textStep(.title, weight: strong ? .medium : .regular).lineLimit(large ? 4 : 2)
                if let line, !line.isEmpty { Text(line).textStep(.meta).lineLimit(large ? 4 : 2) }
                if large, let trail { Text(trail).textStep(.stamp).lineLimit(1) }
            }
            Spacer(minLength: Layout.rowGap)
            if !large, let trail { Text(trail).textStep(.stamp).lineLimit(1) }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

private extension View {
    /// A person's page's row: a row's breath above and below, the kit's bare row with no rule.
    func pageRow() -> some View {
        padding(.vertical, Layout.rowVertical).tcRow()
    }
}

/// A section's heading in sentence case: its first letter as written, every later word's first letter lowered
/// ("Asked for by Them" reads "Asked for by them"). The words stay the client package's.
enum PersonHeading {
    static func sentence(_ title: String) -> String {
        let words = title.split(separator: " ", omittingEmptySubsequences: false)
        guard let first = words.first else { return title }
        let rest = words.dropFirst().map { $0.prefix(1).lowercased() + $0.dropFirst() }
        return ([String(first)] + rest).joined(separator: " ")
    }
}
