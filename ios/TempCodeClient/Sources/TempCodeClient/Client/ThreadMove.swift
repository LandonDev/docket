import Foundation
import TempCodeContract

/// The thread menu and confirm follow the desktop's threadMove.ts.
public enum ThreadMove {
    public struct Target: Identifiable, Hashable, Sendable {
        public let id: String
        public let name: String
    }

    public static func targets(from: String, box: PairedEnvironment, fleet: HostExtras.FleetState) -> [Target] {
        guard !box.isRelayed, box.allows(.admin) else { return [] }
        var seen = Set([from, box.id])
        var targets = from == box.id ? [] : [Target(id: box.id, name: box.name)]
        let hosts = fleet.hosts ?? [:]
        let ordered = fleet.order.compactMap { hosts[$0] } + hosts.values.sorted { $0.name < $1.name }
        for host in ordered where seen.insert(host.environmentId).inserted {
            guard host.kind == .own || host.kind == .giver, host.link == .up,
                  host.features?.contains("threads.move") == true else { continue }
            targets.append(Target(id: host.environmentId, name: host.name))
        }
        return targets
    }

    public static func blocker(_ thread: SessionMeta, sending: Bool = false, looksPinned: Bool = false) -> String? {
        if thread.parentId != nil { return "a subagent moves with its thread" }
        if thread.status == .paused || thread.treeHasPaused == true { return "the thread is paused; stop it first" }
        if sending || thread.treeHasLiveWork == true || ![.idle, .error, .done].contains(thread.status) {
            return "the thread is working; stop it or wait for it to finish"
        }
        if looksPinned { return "its looks stay on the computer that pinned them" }
        return nil
    }

    public static let checking = "Checking the branch…"
    public static let unreadable = "Could not read the branch; the move carries it if there is one."

    public static func previewParts(_ preview: Methods.SessionMovePreview.Output) -> [String] {
        let branch = preview.branch.flatMap { $0.isEmpty ? nil : $0 }
        let travels = branch != nil || preview.detached
        let what = branch.map { "Branch \($0) travels too" }
            ?? (preview.detached ? "The checked-out commit travels too" : "No branch to carry")
        guard preview.dirty > 0 else { return [what] }
        let one = preview.dirty == 1
        let files = "\(preview.dirty) uncommitted file\(one ? "" : "s")"
        let verb = travels ? (one ? "travels too" : "travel too") : "stay behind"
        return [what, "\(files) \(verb)"]
    }
}

extension EnvironmentClient {
    /// Both calls go directly to the box, even when neither end is the box.
    public func previewMove(_ sessionId: String, from: String) async -> [String] {
        guard !environment.isRelayed, block(needs: .admin) == nil else { return [ThreadMove.unreadable] }
        do {
            return ThreadMove.previewParts(try await request(Methods.SessionMovePreview.self, .init(sessionId: sessionId, from: from)))
        } catch {
            return [ThreadMove.unreadable]
        }
    }

    public func moveThread(_ sessionId: String, from: String, to: String) async throws {
        if let block = block(needs: .admin) { throw ActionError.blocked(block) }
        guard !environment.isRelayed else { throw TransportError.notConnected }
        let socket = socket
        do {
            try await withThrowingTaskGroup(of: Void.self) { group in
                group.addTask {
                    _ = try await socket.request(Methods.SessionMove.self, .init(sessionId: sessionId, to: to, from: from))
                }
                group.addTask {
                    // Match sessionMover.ts: 30 steps of two minutes each.
                    try await Task.sleep(for: .seconds(30 * 120))
                    throw URLError(.timedOut)
                }
                defer { group.cancelAll() }
                try await group.next()
            }
        } catch let error as TransportError {
            // ActionError.wrap otherwise replaces a "forbidden" refusal with a generic key message.
            guard case .server(_, let message) = error else { throw error }
            throw ActionError.refused(message: message, forbidden: error.isForbidden)
        }
    }
}
