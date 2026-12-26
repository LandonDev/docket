import Foundation
import TempCodeClient
import TempCodeContract
import UserNotifications

/// Takes a notice off the lock screen once what it tells of is met: answered on another device, read there, sent,
/// cleared, or open on this screen (`NoticeKeep`). Asked at each change of what needs him, and when the app is back
/// in front and its computers have caught up.
@MainActor
final class NoticeSweep {
    static let shared = NoticeSweep()

    private var due: Task<Void, Never>?
    /// Notices may stand: false once a look found none, until one can have come.
    private var some = true

    private init() {}

    /// A notice came, or the app was away and one may have.
    func came() { some = true }

    /// Looks after a beat: a burst of pushes is one look.
    func soon(_ registry: ClientRegistry, router: NavigationRouter) {
        guard some, due == nil else { return }
        due = Task {
            try? await Task.sleep(for: .seconds(1))
            due = nil
            await sweep(registry, router: router)
        }
    }

    private func sweep(_ registry: ClientRegistry, router: NavigationRouter) async {
        some = false
        let delivered = await Self.delivered()
        if !delivered.isEmpty { some = true }
        var facts: [String: NoticeKeep.Facts] = [:]
        let met = delivered.filter { _, notice in
            let host = notice.target.environmentId
            guard let client = registry.client(host) else { return false }
            if router.isVisible(notice.target), notice.target.heldKey == nil, notice.target.need == nil, client.status.fresh { return true }
            let now = facts[host] ?? Self.facts(client)
            facts[host] = now
            return NoticeKeep.over(notice, now)
        }
        guard !met.isEmpty else { return }
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: met.map(\.0))
    }

    nonisolated private static func delivered() async -> [(String, Notice)] {
        await UNUserNotificationCenter.current().deliveredNotifications().compactMap { shown in
            Notice(userInfo: shown.request.content.userInfo).map { (shown.request.identifier, $0) }
        }
    }

    /// What this computer says now, as the rule reads it.
    static func facts(_ client: EnvironmentClient) -> NoticeKeep.Facts {
        let work = client.work
        return NoticeKeep.Facts(
            fresh: client.status.transport == .open && client.status.fresh,
            threads: client.currentSessions,
            held: work.isOn && work.listed ? Set(work.items.filter(OutboxModel.needsHim).map { OutboxModel.key($0.ref) }) : nil,
            requests: work.isOn && work.requestsRead ? Set(work.requests.map(\.id)) : nil,
            needs: client.mastersReadAt > 0 ? Dictionary(client.masters.briefs.map { ($0.id, Set($0.needs.map(\.id))) }, uniquingKeysWith: { a, _ in a }) : nil,
            needsReadAt: client.mastersReadAt
        )
    }
}
