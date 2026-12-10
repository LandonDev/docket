import Foundation
import Observation
import TempCodeContract

/// One session's meta, observed on its own: a reader of this slot runs
/// again when this session's meta changes, and for no other's. A slot is
/// made at the first read of an id, listed yet or not, so a screen opened
/// before its thread's meta arrives hears the arrival.
@MainActor @Observable
final class SessionSlot {
    var meta: SessionMeta?

    init(_ meta: SessionMeta?) {
        self.meta = meta
    }
}

/// A value worked out from the sessions for one thread's screen (its
/// children, its agents cue, a paused master's batch count), observed on
/// its own and assigned only when it changed: a meta that leaves the answer
/// as it was wakes none of its readers.
@MainActor @Observable
final class SessionProjection<Value: Equatable> {
    private(set) var value: Value
    @ObservationIgnored private let compute: @MainActor (SessionStore) -> Value

    init(_ store: SessionStore, _ compute: @escaping @MainActor (SessionStore) -> Value) {
        self.compute = compute
        value = compute(store)
    }

    func refresh(_ store: SessionStore) {
        let next = compute(store)
        if next != value { value = next }
    }

    /// Its owner let it go: a reader still on screen (a thread under a pushed
    /// one) runs again once and asks for a fresh projection, never left
    /// tracking one that no longer follows the store.
    func retire() {
        withMutation(keyPath: \.value) {}
    }
}

/// The host's sessions as the client holds them, current the moment a meta
/// lands and outside observation: by id, and newest first (ids breaking
/// ties, the order the cache reads back). Everything in the client that
/// must act on the meta as it is now reads here. What the screens observe
/// hangs off it: a slot per id read, and the projections a thread's screen
/// asks for. The list screens read `EnvironmentClient.listedSessions`,
/// which may trail this by a quarter of a second.
@MainActor
final class SessionStore {
    private(set) var byId: [String: SessionMeta] = [:]
    private(set) var sorted: [SessionMeta] = []
    /// Each parent's children by id, archived or not, kept by `put`, `remove` and `replace`.
    private(set) var childrenByParent: [String: Set<String>] = [:]
    private var slots: [String: SessionSlot] = [:]
    /// A projection, held weakly: one its owner let go is pruned at the next refresh.
    private struct Refresher {
        weak var projection: AnyObject?
        /// Whether a meta (as it was, or as it is) can move this projection's answer.
        let touches: @MainActor (SessionMeta, SessionStore) -> Bool
        let run: @MainActor (SessionStore) -> Void
    }
    private var refreshers: [Refresher] = []
    /// The metas `put` since the last refresh, as they were and as they are: a refresh runs only
    /// the projections one of them touches. Nil after a whole change (`replace`, `remove`): every one runs.
    private var touched: [SessionMeta]? = []

    /// The slot for `id`, made at the first ask.
    func slot(_ id: String) -> SessionSlot {
        if let held = slots[id] { return held }
        let made = SessionSlot(byId[id])
        slots[id] = made
        return made
    }

    /// A projection that follows the store from here on. `touches` says
    /// which metas can move its answer; by default, any.
    func project<Value: Equatable>(
        touches: @escaping @MainActor (SessionMeta, SessionStore) -> Bool = { _, _ in true },
        _ compute: @escaping @MainActor (SessionStore) -> Value
    ) -> SessionProjection<Value> {
        let projection = SessionProjection(self, compute)
        refreshers.append(Refresher(projection: projection, touches: touches) { [weak projection] store in projection?.refresh(store) })
        return projection
    }

    /// How many projections still follow the store (dead ones go at a refresh).
    var projectionCount: Int { refreshers.count }

    /// The metas whose parent is `id`, archived or not, in no order.
    func children(of id: String) -> [SessionMeta] {
        (childrenByParent[id] ?? []).compactMap { byId[$0] }
    }

    /// The metas below `rootId`, at any depth, archived or not, in no order.
    func descendants(of rootId: String) -> [SessionMeta] {
        var out: [SessionMeta] = []
        var seen: Set<String> = [rootId]
        var stack = [rootId]
        while let id = stack.popLast() {
            for child in childrenByParent[id] ?? [] where seen.insert(child).inserted {
                if let meta = byId[child] { out.append(meta) }
                stack.append(child)
            }
        }
        return out
    }

    /// Whether `meta` is `rootId` or sits below it (its parent chain as held now).
    func isUnder(_ meta: SessionMeta, _ rootId: String) -> Bool {
        if meta.id == rootId { return true }
        var seen: Set<String> = [meta.id]
        var parent = meta.parentId
        while let id = parent, seen.insert(id).inserted {
            if id == rootId { return true }
            parent = byId[id]?.parentId
        }
        return false
    }

    /// Everything, replaced (the cache's paint, a forgotten host).
    func replace(_ metas: [SessionMeta]) {
        sorted = metas
        byId = Dictionary(metas.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        childrenByParent = [:]
        for meta in byId.values { if let parent = meta.parentId { childrenByParent[parent, default: []].insert(meta.id) } }
        for (id, slot) in slots where slot.meta != byId[id] { slot.meta = byId[id] }
        touched = nil
        refresh()
    }

    /// One meta in: it takes its place by the order, and its slot hears it.
    /// Answers the meta it replaced. The caller calls `refresh` once its
    /// batch is in.
    @discardableResult
    func put(_ meta: SessionMeta) -> SessionMeta? {
        let held = byId[meta.id]
        if let held, let at = position(of: held) { sorted.remove(at: at) }
        sorted.insert(meta, at: place(for: meta))
        byId[meta.id] = meta
        if held?.parentId != meta.parentId {
            if let old = held?.parentId { unlink(meta.id, from: old) }
            if let parent = meta.parentId { childrenByParent[parent, default: []].insert(meta.id) }
        }
        if let slot = slots[meta.id], slot.meta != meta { slot.meta = meta }
        if let held { touched?.append(held) }
        touched?.append(meta)
        return held
    }

    func remove(_ ids: Set<String>) {
        sorted.removeAll { ids.contains($0.id) }
        for id in ids {
            if let parent = byId[id]?.parentId { unlink(id, from: parent) }
            byId[id] = nil
            if let slot = slots[id], slot.meta != nil { slot.meta = nil }
        }
        touched = nil
        refresh()
    }

    /// The projections catch up with the store: the ones a meta put since the
    /// last refresh touches, or all after a whole change. Dead ones are pruned.
    func refresh() {
        let metas = touched
        touched = []
        refreshers.removeAll { $0.projection == nil }
        for refresher in refreshers {
            if let metas, !metas.contains(where: { refresher.touches($0, self) }) { continue }
            refresher.run(self)
        }
    }

    private func unlink(_ id: String, from parent: String) {
        childrenByParent[parent]?.remove(id)
        if childrenByParent[parent]?.isEmpty == true { childrenByParent[parent] = nil }
    }
    /// The list's order: newest first, ids breaking ties.
    private static func precedes(_ a: SessionMeta, _ b: SessionMeta) -> Bool {
        (a.updatedAt, a.id) > (b.updatedAt, b.id)
    }

    /// Where `meta` goes in the order.
    private func place(for meta: SessionMeta) -> Int {
        var low = 0
        var high = sorted.count
        while low < high {
            let middle = (low + high) / 2
            if Self.precedes(sorted[middle], meta) { low = middle + 1 } else { high = middle }
        }
        return low
    }

    /// Where the held meta sits: its place by the order, else wherever a walk finds its id.
    private func position(of held: SessionMeta) -> Int? {
        let at = place(for: held)
        if at < sorted.count, sorted[at].id == held.id { return at }
        return sorted.firstIndex { $0.id == held.id }
    }
}
