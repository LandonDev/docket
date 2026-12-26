import Foundation
import Observation
import TempCodeContract

/// One thing a thread made for him, with the computer that holds it (docs/agents/resources.md).
public struct MadeItem: Sendable, Hashable, Identifiable {
    public let environmentId: String
    public let row: MadeRow

    public init(environmentId: String, row: MadeRow) {
        self.environmentId = environmentId
        self.row = row
    }

    public var id: String { "\(environmentId)|\(row.id)" }
}

/// One computer asked for a scope as that computer names it.
public struct MadeAsk: Sendable, Hashable {
    public typealias Scope = Methods.ResourcesMadeList.Params.Scope

    public let environmentId: String
    public let scope: Scope
    /// The threads whose things count, where the scope is wider than them; nil for the whole scope.
    var threads: Set<String>?
    /// Nothing older than this can be theirs (ms).
    var since: Double = 0
}

extension MadeAsk {
    /// A thread's things. A master's are its batch's, on every computer that holds one of its threads; any other
    /// thread's are its own and its subagents', picked out of its project's list, the narrowest its computer keeps.
    @MainActor
    public static func thread(_ id: String, on home: EnvironmentClient, among clients: [EnvironmentClient]) -> [MadeAsk] {
        guard let meta = home.currentSession(id) else { return [] }
        let helpers = clients.filter { client in client.environment.id != home.environment.id && client.store.sorted.contains { $0.masterId == id } }
        if meta.isMaster == true || !helpers.isEmpty {
            return ([home] + helpers).map { MadeAsk(environmentId: $0.environment.id, scope: .object(.init(master: id))) }
        }
        let scope: Scope? = meta.projectId.map { .object1(.init(project: $0)) } ?? meta.workspaceId.map { .object2(.init(workspace: $0)) }
        guard let scope else { return [] }
        return [MadeAsk(environmentId: home.environment.id, scope: scope, threads: Set([id] + home.store.descendants(of: id).map(\.id)), since: Double(meta.createdAt))]
    }

    /// A job's things, on every computer with a copy of it (`ProjectPairs.key`).
    @MainActor
    public static func job(_ key: String, among clients: [EnvironmentClient]) -> [MadeAsk] {
        clients.flatMap { client in
            client.workspaces
                .filter { ProjectPairs.key(client.environment.id, $0) == key }
                .map { MadeAsk(environmentId: client.environment.id, scope: .object2(.init(workspace: $0.id))) }
        }
    }
}

/// What a scope's threads made, from every computer asked, newest first. Each computer pages on its own; what one of
/// them could not answer is said beside what the others did.
@MainActor @Observable
public final class MadeList {
    /// A computer that gave no list, and why.
    public struct Silent: Sendable, Hashable, Identifiable {
        public let environmentId: String
        public let problem: HostFileProblem
        public var id: String { environmentId }
    }

    struct Page: Sendable {
        var rows: [MadeRow]
        var next: String?
        /// The last row read, counted or not: nothing past it is known.
        var edge: Double?
    }

    /// nil until a computer has answered or every one has failed.
    public private(set) var items: [MadeItem]?
    public private(set) var silent: [Silent] = []
    public private(set) var isLoadingMore = false
    @ObservationIgnored private var asks: [MadeAsk] = []
    @ObservationIgnored private var pages: [MadeAsk: Page] = [:]
    @ObservationIgnored private var round = 0

    public init() {}

    public var hasMore: Bool { items != nil && pages.values.contains { $0.next != nil } }

    /// Reads each computer's first page. A page already held stays on screen while a computer that has it is away.
    public func load(_ asks: [MadeAsk], from clients: [EnvironmentClient]) async {
        round += 1
        let mine = round
        if asks != self.asks {
            self.asks = asks
            pages = pages.filter { asks.contains($0.key) }
        }
        let answers = await read(asks.map { ($0, nil) }, from: clients)
        guard mine == round, !Task.isCancelled else { return }
        var problems: [Silent] = []
        for ask in asks {
            switch answers[ask] {
            case .success(let page)?: pages[ask] = page
            case .failure(let problem)?:
                if !problems.contains(where: { $0.environmentId == ask.environmentId }) { problems.append(Silent(environmentId: ask.environmentId, problem: problem)) }
            case nil: break
            }
        }
        silent = problems
        publish()
    }

    /// The next page of each computer that has one.
    public func loadMore(from clients: [EnvironmentClient]) async {
        guard hasMore, !isLoadingMore else { return }
        isLoadingMore = true
        defer { isLoadingMore = false }
        let mine = round
        let answers = await read(asks.compactMap { ask in pages[ask]?.next.map { (ask, $0) } }, from: clients)
        guard mine == round, !Task.isCancelled else { return }
        for (ask, answer) in answers {
            // A computer that fell silent keeps its rows and its place: the next press asks it again.
            guard case .success(let page) = answer, let held = pages[ask] else { continue }
            pages[ask] = Page(rows: held.rows + page.rows, next: page.next, edge: page.edge ?? held.edge)
        }
        publish()
    }

    private func publish() {
        let next = Self.merge(asks.compactMap { ask in pages[ask].map { (ask.environmentId, $0) } })
        if items != next { items = next }
    }

    /// Every list as one, newest first and pins before all. A list with a page left is known only down to its last row,
    /// so nothing older than the newest such edge shows yet: it would leave a hole.
    static func merge(_ lists: [(environmentId: String, page: Page)]) -> [MadeItem] {
        let edge = lists.compactMap { $0.page.next == nil ? nil : $0.page.edge }.max() ?? -.infinity
        var seen: Set<String> = []
        return lists.flatMap { list in list.page.rows.map { MadeItem(environmentId: list.environmentId, row: $0) } }
            .filter { stamp($0.row) >= edge && seen.insert($0.id).inserted }
            .sorted { (stamp($0.row), $1.id) > (stamp($1.row), $0.id) }
    }

    /// A pin stands before every date.
    static func stamp(_ row: MadeRow) -> Double { row.changedAt + (row.pinned == true ? 1e15 : 0) }

    private func read(_ asks: [(MadeAsk, String?)], from clients: [EnvironmentClient]) async -> [MadeAsk: Result<Page, HostFileProblem>] {
        await withTaskGroup(of: (MadeAsk, Result<Page, HostFileProblem>)?.self) { group in
            for (ask, cursor) in asks {
                guard let client = clients.first(where: { $0.environment.id == ask.environmentId }) else { continue }
                group.addTask {
                    do throws(HostFileProblem) { return (ask, .success(try await client.made(ask, after: cursor))) } catch { return (ask, .failure(error)) }
                }
            }
            var out: [MadeAsk: Result<Page, HostFileProblem>] = [:]
            for await answer in group { if let (ask, page) = answer { out[ask] = page } }
            return out
        }
    }
}

/// What a made thing opens as.
public enum MadeOpened: Sendable, Hashable {
    /// A page as its thread showed it.
    case page(HtmlRender)
    /// A page's filed copy.
    case html(String)
    case text(String)
    case file(path: String)
    case thread(String)
    case pictures([MadePicture])
    /// A document, sheet or deck of a job, by the source its own Files names it with.
    case work(workspaceId: String, source: JSONValue)
}

/// One picture of a set, read by its token on the set's own computer.
public struct MadePicture: Sendable, Hashable, Identifiable {
    public let id: String
    public let words: String?
    public let token: String
    /// Width over height, where the set says it.
    public let aspect: Double?
}

extension EnvironmentClient {
    /// The host feature a computer names when it lists what its threads made.
    nonisolated static let madeFeature = "resources.made"
    nonisolated private static let madePage = 50
    /// A thread's things are picked out of its project's: past this many pages the rest waits for More.
    nonisolated private static let madePagesAtOnce = 5

    /// One computer's next page of a scope.
    func made(_ ask: MadeAsk, after cursor: String?) async throws(HostFileProblem) -> MadeList.Page {
        guard status.transport == .open else { throw problem(TransportError.notConnected) }
        if let hello = status.lastHello, hello.features?.contains(Self.madeFeature) != true { throw .needsNewest(environment.name) }
        var page = MadeList.Page(rows: [], next: cursor, edge: nil)
        do {
            for _ in 0 ..< Self.madePagesAtOnce {
                let answer = try await request(Methods.ResourcesMadeList.self, .init(scope: ask.scope, cursor: page.next, limit: Self.madePage))
                page.rows += answer.rows.filter { ask.threads?.contains($0.by.sessionId) ?? true }
                page.edge = answer.rows.last.map(MadeList.stamp) ?? page.edge
                // Older than the thread itself: the rest is other threads'.
                let isPast = answer.rows.last.map { $0.pinned != true && $0.changedAt < ask.since } ?? true
                page.next = ask.threads != nil && isPast ? nil : answer.next
                if ask.threads == nil || page.next == nil || page.rows.count >= Self.madePage { break }
            }
            return page
        } catch {
            throw problem(error)
        }
    }

    /// What a row opens as, asked of the computer that holds it.
    public func open(_ row: MadeRow) async throws(HostFileProblem) -> MadeOpened {
        switch row.open {
        case .looks(let look): return .thread(look.sessionId)
        case .markdown(let file): return .file(path: file.path)
        case .work(let item):
            guard let source = item.source else { throw .needsNewest(environment.name) }
            return try Self.work(item.workspaceId, source)
        case .page, .saved: break
        case .unknown: throw .needsNewest(environment.name)
        }
        if row.kind == .board { throw .said("Boards open on your computer") }
        let live: HtmlRender? = if case .page(let page) = row.open { HtmlRender(sessionId: page.sessionId, pageId: page.pageId, title: row.title, height: HtmlRender.maxHeight) } else { nil }
        // Opening a filed copy marks it read, which a key that may only read may not do; the page itself it may.
        guard environment.allows(.approve) else {
            guard let live else { throw .said("\(ThisDevice.Opening.thisDevice) may not open it") }
            return .page(live)
        }
        do {
            let view = try await request(Methods.ResourcesMadeChange.self, .init(act: "open", id: row.id))
            if let page = view.page { return .page(HtmlRender(sessionId: page.sessionId, pageId: page.pageId, title: page.title.isEmpty ? row.title : page.title, height: HtmlRender.maxHeight)) }
            if let html = view.html { return .html(html) }
            if let text = view.text { return .text(text) }
            if let workspaceId = view.workspaceId, let source = view.source { return try Self.work(workspaceId, source) }
            if let set = view.set { return .pictures(try await pictures(set)) }
            throw HostFileProblem.needsNewest(environment.name)
        } catch {
            // A page its computer knows only by its thread has no filed copy: the live one is the page.
            if let live, case .server? = error as? TransportError { return .page(live) }
            throw problem(error)
        }
    }

    private func pictures(_ set: String) async throws -> [MadePicture] {
        try await request(Methods.ResourcesPicturesGet.self, .init(id: set)).pictures.compactMap { picture in
            guard let token = URL(string: picture.src)?.pathComponents.dropFirst().first else { return nil }
            let words = [picture.label, picture.caption].compactMap(\.self).filter { !$0.isEmpty }.joined(separator: "\n")
            let aspect: Double? = if let w = picture.w, let h = picture.h, w > 0, h > 0 { w / h } else { nil }
            return MadePicture(id: picture.id, words: words.isEmpty ? nil : words, token: token, aspect: aspect)
        }
    }

    /// A file the app's own editors draw goes to the job's Files; any other is read as the file it is.
    nonisolated private static func work(_ workspaceId: String, _ source: JSONValue) throws(HostFileProblem) -> MadeOpened {
        guard case .string("file")? = source["at"], case .string(let path)? = source["path"] else { return .work(workspaceId: workspaceId, source: source) }
        let ours: Set<String> = ["tcdoc", "tcsheet", "docx", "xlsx", "pptx"]
        return ours.contains(FileKind.ext(of: path)) ? .work(workspaceId: workspaceId, source: source) : .file(path: path)
    }

    /// A picture of a set, whole.
    public func picture(_ picture: MadePicture) async throws(HostFileProblem) -> Data {
        var whole = Data()
        do {
            while true {
                guard let part = try await request(Methods.MediaRead.self, .init(token: picture.token, offset: whole.count, length: Self.filePart)),
                      let bytes = Data(base64Encoded: part.dataBase64)
                else { throw HostFileProblem.missing(environment.name) }
                whole.append(bytes)
                if bytes.isEmpty || Double(whole.count) >= part.size { return whole }
            }
        } catch {
            throw problem(error)
        }
    }
}

/// A row's words (the desktop's model.ts `KIND_WORD`, `kindFact`).
public enum MadeWords {
    public static func kind(_ kind: MadeRow.Kind) -> String {
        switch kind {
        case .page: "Page"
        case .looks: "Pictures"
        case .plan: "Plan"
        case .report: "Report"
        case .document: "Document"
        case .sheet: "Sheet"
        case .deck: "Deck"
        case .run: "Run record"
        case .board: "Board"
        case .file, .unknown: "File"
        }
    }

    /// The line under a title: what a master's page was about, else the kind and what it holds. A count of the kind
    /// itself stands alone ("4 pictures").
    public static func fact(_ row: MadeRow) -> String {
        if let about = row.about, !about.isEmpty { return about }
        let word = kind(row.kind)
        guard let count = row.count else { return word }
        let said = "\(Int(count.n)) \(count.noun)", noun = count.noun.lowercased(), kind = word.lowercased()
        return noun.hasPrefix(kind) || kind.hasPrefix(noun) ? said : "\(word), \(said)"
    }
}
