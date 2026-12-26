import Foundation
import Observation
import TempCodeContract

/// His settings for new threads (Settings → New threads) as each computer
/// answers them for a workspace, kept across launches: a draft shows the
/// model, the effort and the access its thread will have before any answer.
@MainActor @Observable
public final class DraftDefaults {
    public static let shared = DraftDefaults()
    static let key = "draft.thread-defaults.v1"

    public private(set) var known: [String: ThreadDefaults]
    @ObservationIgnored private let defaults: UserDefaults

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        known = defaults.data(forKey: Self.key).flatMap { try? JSONDecoder().decode([String: ThreadDefaults].self, from: $0) } ?? [:]
    }

    public func of(_ environmentId: String, workspaceId: String?) -> ThreadDefaults? { known["\(environmentId):\(workspaceId ?? "")"] }

    /// Read again; a computer that does not answer keeps what it said last.
    public func ask(_ client: EnvironmentClient, workspaceId: String?) async {
        guard let answer = try? await client.threadDefaults(workspaceId: workspaceId) else { return }
        let key = "\(client.environment.id):\(workspaceId ?? "")"
        guard known[key] != answer else { return }
        known[key] = answer
        defaults.set(try? JSONEncoder().encode(known), forKey: Self.key)
    }

    /// The access a draft shows: his pick, else his setting, held to `edits` for a key that may not approve
    /// (`newThreadPermission` with `accessCeiling` on the host).
    public nonisolated static func permission(picked: PermissionPolicy?, defaults: ThreadDefaults?, approves: Bool) -> PermissionPolicy {
        let asked = picked ?? defaults?.permission ?? .edits
        return asked == .auto && !approves ? .edits : asked
    }
}

/// Each job's live LifeOS projects as its home answered them
/// (`work.projects.overview`), for the menu of places. One call per computer
/// answers every job it keeps.
@MainActor @Observable
public final class LifeProjects {
    public static let shared = LifeProjects()

    /// By `<environment>:<workspace>`.
    public private(set) var rows: [String: [LifeProject]] = [:]
    @ObservationIgnored private var asking: Set<String> = []

    public init() {}

    public func of(_ home: HomeWorkspace.Member?) -> [LifeProject] { home.flatMap { rows["\($0.environmentId):\($0.workspace.id)"] } ?? [] }

    public func ask(_ client: EnvironmentClient) async {
        let id = client.environment.id
        guard client.work.isOn, client.work.may(.projectsOverview), client.status.transport == .open, asking.insert(id).inserted else { return }
        defer { asking.remove(id) }
        guard let jobs = try? await client.request(Methods.WorkProjectsOverview.self, .init()).jobs else { return }
        // A job LifeOS did not answer for keeps what it had.
        for job in jobs where job.down == nil && rows["\(id):\(job.workspaceId)"] != job.projects { rows["\(id):\(job.workspaceId)"] = job.projects }
    }
}

extension EnvironmentClient {
    /// The settings a new thread in `workspaceId` starts with here (`defaults.get`): its own, else his for every thread.
    public func threadDefaults(workspaceId: String?) async throws -> ThreadDefaults {
        try await request(Methods.DefaultsGet.self, .init(workspaceId: workspaceId.map { .set($0) } ?? .clear)).defaults
    }

    /// The row a draft files in, made when it has none yet. A failure says what to press.
    func prepare(_ destination: DraftDestination) async throws -> DraftDestination {
        guard let step = destination.step else { return destination }
        var ready = destination
        ready.step = nil
        do {
            switch step {
            case .openProject(let lifeosId, let name):
                let row = try await request(Methods.WorkProjectOpen.self, .init(workspaceId: destination.workspaceId ?? "", lifeosProjectId: lifeosId, name: name))
                (ready.workspaceId, ready.projectId) = (row.workspaceId, row.id)
            case .makeRow(let name):
                ready.projectId = try await request(Methods.ProjectCreate.self, .init(workspaceId: destination.workspaceId ?? "", name: name, mode: .local)).id
            case .fetch(let params):
                let answer = try await ensureLinked(params)
                guard let row = answer.project else { throw ActionError.refused(message: answer.note ?? "", forbidden: false) }
                (ready.workspaceId, ready.projectId) = (row.workspaceId, row.id)
            }
        } catch {
            guard case .fetch = step, case .refused(let note, let forbidden) = ActionError.wrap(error) else { throw ActionError.wrap(error) }
            throw ActionError.refused(message: RepoFetch.failure(note, on: environment.name), forbidden: forbidden)
        }
        return ready
    }

    /// A draft's first send to where it files: the row first, then the thread (`sendDraft`).
    public func sendDraft(_ draft: ThreadDraft, to destination: DraftDestination, text: String, photos: [DraftPhoto]) async throws -> SessionMeta {
        // Refused here before anything is made.
        if let block = block(needs: draft.needs) { throw ActionError.blocked(block) }
        let ready = try await prepare(destination)
        var draft = draft
        if draft.outside == nil { (draft.workspaceId, draft.projectId) = (ready.workspaceId, ready.projectId) }
        return try await sendDraft(draft, text: text, photos: photos)
    }
}

extension RepoFetch {
    /// Why a computer has no copy of the repo, and what to press (`fetchFailure`, project/checkout.ts).
    static func failure(_ note: String, on host: String) -> String {
        let low = note.lowercased()
        if ["no github sign-in", "gh auth login", "not logged in", "not signed in"].contains(where: low.contains) {
            return "\(host) isn’t signed in to GitHub, so it can’t get this repo. Pick another computer."
        }
        if low.contains("no github repo") || low.contains("no checkout") { return "\(host) doesn’t have this repo and can’t fetch it. Pick another computer." }
        return note.isEmpty || note == ActionError.plainFallback ? "\(host) couldn’t get this repo. Pick another computer." : note
    }
}
