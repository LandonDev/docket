import Foundation
import TempCodeContract

/// Also send to (docs/agents/master-threads.md "Also send to."): one message of his in a master's composer, delivered
/// to other masters as his own message on each (src/renderer/src/lib/alsoSend.ts).
public enum AlsoSend {
    /// Why nothing went: files go to one thread (the desktop composer's `ALSO_NO_FILES`).
    public static let noFiles = "Not sent: files go to one thread. Remove them, or send to this thread only."
    /// Why a copy did not go to a thread picked as a master and archived or unpinned since.
    public static let noLongerAMaster = "Couldn't send. It is no longer a master."
    /// Why a copy did not go when its host could not say whether the thread is still a master.
    public static let unchecked = "Couldn't send. Its computer didn't say it is still a master."

    /// The masters a master's composer may also send to: every pinned master the phone knows, on any host and in any
    /// project, but this one, archived ones and subagents; by name, so no row moves while the menu is open
    /// (`otherMasters`).
    public static func otherMasters(_ hosts: [(environmentId: String, metas: [SessionMeta])], this: ThreadRef) -> [ForwardRow] {
        hosts.flatMap { host in
            host.metas.compactMap { meta -> ForwardRow? in
                let ref = ThreadRef(environmentId: host.environmentId, sessionId: meta.id)
                guard meta.isMaster == true, !meta.archived, meta.parentId == nil, ref != this else { return nil }
                return ForwardRow(ref: ref, meta: meta)
            }
        }
        .sorted { a, b in
            let byName = a.meta.title.localizedCompare(b.meta.title)
            if byName != .orderedSame { return byName == .orderedAscending }
            if a.meta.id != b.meta.id { return a.meta.id < b.meta.id }
            return a.ref.environmentId < b.ref.environmentId
        }
    }

    /// How one copy goes, as that thread's own composer would send it.
    public enum Way: Hashable, Sendable {
        /// Into the open turn: `queue.add { steer: true }`, then `queue.steer` where the host only queued it.
        case steer
        /// A paused thread's queue: it goes when he continues it.
        case queue
        /// A turn of its own (idle, watching, stopped, failed): `session.send`.
        case send
        /// Archived or unpinned since he picked it: no copy (a send would bring an archived thread back).
        case none
    }

    /// The way for a thread as it stands now, read just before its copy
    /// goes. `stillMaster` is its host's own word on this connection
    /// (`batch.masters` lists every unarchived master): false means the
    /// thread was archived or unpinned, whatever the phone's list still
    /// holds from before a reconnect, and no copy goes. A host that could
    /// not say sends nothing either (`unchecked`): the caller asks first
    /// and passes its answer.
    public static func way(_ meta: SessionMeta?, stillMaster: Bool) -> Way {
        guard let meta, meta.isMaster == true, !meta.archived, stillMaster else { return .none }
        switch meta.status {
        case .paused: return .queue
        case .running, .starting, .waiting: return .steer
        default: return .send
        }
    }

    /// "Also to Unification Master, LifeOS Master": the box's line, by the names the phone knows, else counted.
    public static func names(_ titles: [String], count: Int) -> String {
        let known = titles.filter { !$0.isEmpty }
        return known.isEmpty ? "\(count) \(count == 1 ? "master" : "masters")" : known.joined(separator: ", ")
    }

    /// "Also sent to Unification Master and LifeOS Master", "Also sent to 3 masters" (`alsoSentWords`).
    public static func sentWords(_ titles: [String]) -> String {
        switch titles.count {
        case 1: "Also sent to \(titles[0])"
        case 2: "Also sent to \(titles[0]) and \(titles[1])"
        default: "Also sent to \(titles.count) masters"
        }
    }

    /// What happened to each copy, in the order he picked them.
    public enum Outcome: Hashable, Sendable {
        case sent(title: String)
        case held(title: String)
        case failed(title: String?, words: String)
    }

    /// The one toast for every copy: where they went, a paused thread that holds its copy, and each that did not take
    /// it in the steer's own words, as sentences (the desktop shows one toast each). `failed`: it waits for a tap.
    public static func toast(_ outcomes: [Outcome]) -> (line: String, failed: Bool)? {
        var parts: [String] = []
        let sent = outcomes.compactMap { if case .sent(let title) = $0 { title } else { nil } }
        if !sent.isEmpty { parts.append(sentWords(sent)) }
        var failed = false
        for outcome in outcomes {
            switch outcome {
            case .sent: break
            case .held(let title): parts.append("\(title): Queued until it continues")
            case .failed(let title, let words):
                failed = true
                parts.append(title.map { "\($0): \(words)" } ?? words)
            }
        }
        guard !parts.isEmpty else { return nil }
        // One part reads as the desktop's toast; more are sentences one after another.
        let line = parts.count == 1 ? parts[0] : parts.map { $0.hasSuffix(".") ? $0 : "\($0)." }.joined(separator: " ")
        return (line, failed)
    }

    /// Why a copy did not go, in the steer's failure words (`steerFailureWords(error, live)`).
    public static func failureWords(_ raw: String, live: Bool) -> String {
        guard live else { return ForwardSend.failureWords(raw) }
        func matches(_ pattern: String) -> Bool { raw.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil }
        if matches("not connected|connection closed|socket closed|^closed\\.?$|did not answer|timed out|no answer") { return "Couldn't steer. Its computer isn't answering." }
        if matches("^forbidden\\b|not allowed|may not|permission") { return "Couldn't steer. This computer may not message it." }
        if matches("not running|no live harness|no (active |running )?turn|already (ended|finished|stopped)|has ended|unknown (session|thread)|no such (session|thread)|not found") { return "Couldn't steer. It has already finished." }
        return "Couldn't steer. Try again."
    }
}
