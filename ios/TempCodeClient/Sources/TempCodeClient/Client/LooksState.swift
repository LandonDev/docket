import Foundation
import TempCodeContract

/// A prototype thread's looks as this client holds them
/// (docs/agents/prototype-threads.md): read with `looks.get` when a view of
/// the thread shows and again when the socket reopens, replaced by every
/// `looks` push. Memory only: the looks are one round trip.
public struct LooksState: Sendable, Hashable {
    public var doc: ThreadLooks?
    public var isLoading = false
    /// What the last read hit; cleared once a doc is held.
    public var error: ActionError?

    public init(doc: ThreadLooks? = nil, isLoading: Bool = false, error: ActionError? = nil) {
        self.doc = doc
        self.isLoading = isLoading
        self.error = error
    }
}

extension EnvironmentClient {
    /// The looks, read again from the host (a view that shows asks fresh, as
    /// the desktop's does at each mount). A read already out is not doubled.
    @discardableResult
    public func loadLooks(_ sessionId: String) async -> ThreadLooks? {
        if looks[sessionId]?.isLoading == true { return looks[sessionId]?.doc }
        looks[sessionId, default: LooksState()].isLoading = true
        let fetch = Task { [weak self] () -> ThreadLooks? in
            guard let self else { return nil }
            defer { if self.looks[sessionId]?.isLoading == true { self.looks[sessionId]?.isLoading = false } }
            do {
                let doc = try await self.request(Methods.LooksGet.self, .init(sessionId: sessionId))
                guard let held = self.looks[sessionId] else { return doc }
                if held != LooksState(doc: doc, isLoading: held.isLoading) { self.looks[sessionId] = LooksState(doc: doc) }
                return doc
            } catch {
                if self.looks[sessionId] != nil { self.looks[sessionId]?.error = ActionError.wrap(error) }
                return self.looks[sessionId]?.doc
            }
        }
        return await fetch.value
    }

    /// The Prototypes page's read (`looks.list`): every prototype of the project on this host that has pinned a
    /// look. Each doc is held as a thread's own read would hold it, so the `looks` push keeps the page current.
    public func loadProjectLooks(_ projectId: String) async throws -> [ThreadLooks] {
        do {
            let docs = try await request(Methods.LooksList.self, .init(projectId: projectId))
            for doc in docs where looks[doc.sessionId] != LooksState(doc: doc) { looks[doc.sessionId] = LooksState(doc: doc) }
            return docs
        } catch {
            throw ActionError.wrap(error)
        }
    }

    /// He picks a look: the host starts the implementation thread, or answers the one already building it. `rev` is
    /// the picture he saw: the host refuses a look pinned again since.
    public func buildLook(_ sessionId: String, lookId: String, rev: String?) async throws -> LookBuilt {
        try await operate { try await self.request(Methods.LooksBuild.self, .init(sessionId: sessionId, lookId: lookId, rev: rev)) }
    }

    /// A note of his on a look; the answer is held at once.
    public func noteLook(_ sessionId: String, lookId: String, text: String) async throws {
        hold(try await operate { try await self.request(Methods.LooksNote.self, .init(sessionId: sessionId, lookId: lookId, text: text)) })
    }

    /// Takes back a note that has not been sent.
    public func removeLookNote(_ sessionId: String, noteId: String) async throws {
        hold(try await operate { try await self.request(Methods.LooksNoteRemove.self, .init(sessionId: sessionId, noteId: noteId)) })
    }

    /// Every unsent note of the thread reaches it as one message of his.
    public func sendLookNotes(_ sessionId: String) async throws {
        hold(try await operate { try await self.request(Methods.LooksNotesSend.self, .init(sessionId: sessionId)) })
    }

    /// The `looks` push: the host's doc wins over whatever is held.
    func applyLooks(_ push: LooksPush) {
        guard looks[push.sessionId]?.doc != push.looks else { return }
        looks[push.sessionId] = LooksState(doc: push.looks)
    }

    /// A new socket: every thread whose looks are held reads them again, since pushes went unheard while away.
    func reloadLooks() async {
        await withTaskGroup(of: Void.self) { group in
            for id in looks.keys { group.addTask { await self.loadLooks(id) } }
        }
    }

    private func hold(_ doc: ThreadLooks) {
        if looks[doc.sessionId]?.doc != doc { looks[doc.sessionId] = LooksState(doc: doc) }
    }

    /// An operate call: refused before the wire for a key that cannot operate, the host's words otherwise.
    private func operate<T>(_ call: () async throws -> T) async throws -> T {
        if let block = operateBlock { throw ActionError.blocked(block) }
        do {
            return try await call()
        } catch {
            throw ActionError.wrap(error)
        }
    }
}
