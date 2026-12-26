import Foundation
import TempCodeClient
import TempCodeContract
import UIKit
import UserNotifications
import os

/// A button pressed under a notice, read off its payload: only Sendable values leave the delegate's callback.
nonisolated struct NoticeAct: Sendable {
    enum What: Sendable {
        /// Approve or Deny (Run now or Skip) a prompt, or a server act's wait, by its id; the choices its category
        /// names give a refusal its words.
        case decide(requestId: String, allow: Bool, choices: ApprovalRequestEvent.Choices?)
        /// His words for the question the notice asked.
        case answer(String)
        /// Send a held act: in the app, behind the owner's check, with the seconds to undo.
        case send(key: String)
    }

    let what: What
    let notice: Notice
    /// The notice's own words, for the line that says why a press did not go through.
    let title: String
    let subtitle: String
    let body: String

    init?(_ response: UNNotificationResponse) {
        let content = response.notification.request.content
        guard let notice = Notice(userInfo: content.userInfo) else { return nil }
        let target = notice.target
        if let allow = PushCategories.allow(action: response.actionIdentifier) {
            let tc = content.userInfo["tc"] as? [AnyHashable: Any]
            guard let request = target.serverAsk ?? tc?["requestId"] as? String, !request.isEmpty else { return nil }
            what = .decide(requestId: request, allow: allow, choices: PushCategories.named(content.categoryIdentifier)?.choices)
        } else if response.actionIdentifier == PushCategories.answerAction, let said = response as? UNTextInputNotificationResponse {
            what = .answer(said.userText)
        } else if response.actionIdentifier == PushCategories.sendAction, let key = target.heldKey {
            what = .send(key: key)
        } else {
            return nil
        }
        self.notice = notice
        title = content.title
        subtitle = content.subtitle
        body = content.body
    }
}

extension PushHandler {
    /// Whether a notice that arrives with the app in front shows, and how.
    func pushShows(_ notice: Notice) -> UNNotificationPresentationOptions {
        let target = notice.target
        let loud: UNNotificationPresentationOptions = [.banner, .sound, .list]
        if let client = registry.client(target.environmentId), NoticeKeep.over(notice, NoticeSweep.facts(client)) { return [] }
        // The list that shows the thing is on screen: it is there already.
        if target.heldKey != nil || target.request != nil, router.lists.contains("outbox") { return [] }
        if notice.event == "needs_you", router.lists.contains("needs-you") { return [] }
        if target.work { return router.digestShows ? [.list] : loud }
        if pushIsOnScreen(target) { return [] }
        if notice.event != "needs_you", pushHasLiveActivity(target) { return [.list] }
        if PushTarget.mastersToTell(event: notice.event, batchThread: pushIsBatchThread(target)) { return [.list] }
        return loud
    }

    /// A button pressed under a notice. Approve, Deny and Answer run with the app in the background: the thread's
    /// computer alone (and the one it is relayed through) is brought up for it and let go after. What does not go
    /// through is said back as one notice on the same thread, and a tap on it opens the card.
    func pushAct(_ act: NoticeAct) async {
        // A press that launched the app may come before any screen did: the clients start here then.
        await registry.sync()
        switch act.what {
        case .decide(let request, let allow, let choices): await decide(act, request, allow: allow, choices: choices)
        case .answer(let words): await answer(act, words)
        case .send(let key): await sendHeld(act, key)
        }
        NoticeSweep.shared.soon(registry, router: router)
    }

    private func decide(_ act: NoticeAct, _ request: String, allow: Bool, choices: ApprovalRequestEvent.Choices?) async {
        let target = act.notice.target
        let server = target.serverAsk != nil
        // A server act is answered to the computer that keeps the servers, whichever one the thread runs on.
        let client = server ? serversHome(registry) : registry.client(target.environmentId)
        let refused = await awake(client) { client in
            do {
                if !server {
                    try await client.approve(target.sessionId, requestId: request, allow: allow, choices: choices)
                } else if !allow {
                    // a server act is allowed on its card alone (`PushCategories.serverAsk`)
                    try await client.servers.decide(request, .deny)
                }
                return nil
            } catch {
                return server ? ServersError.line(error) : ActionError.wrap(error).message
            }
        }
        guard let refused else { return }
        NoticeAct.explain(act, choices == nil
            ? "\(allow ? "Not approved" : "Not denied"): \(refused)"
            : CardDecision.refusalLine(allow: allow, reason: refused, choices: choices))
    }

    /// His words to the question the notice asked: the thread that asked, or the agent under it that did. One that
    /// asks several things, or that has moved on, is opened instead.
    private func answer(_ act: NoticeAct, _ words: String) async {
        let target = act.notice.target
        let refused = await awake(registry.client(target.environmentId)) { client in
            let agents = client.currentSessions.filter { $0.parentId == target.sessionId && $0.status == .waiting }.map(\.id)
            for id in [target.sessionId] + agents {
                guard let asked = NoticeKeep.asks(NeedAsk.of(await client.peekTail(id, limit: 60)), body: act.body) else { continue }
                guard asked.questions.count == 1 else { return "It asks more than one thing. Open it to answer." }
                guard let answers = NoticeKeep.answer(words, to: asked) else { return "Write an answer first." }
                do {
                    try await client.answer(id, requestId: asked.requestId, answers: answers)
                    return nil
                } catch {
                    return ActionError.wrap(error).message
                }
            }
            return client.status.transport == .open ? "It no longer asks this." : PendingPresses.notConnected(client.environment.name)
        }
        if let refused { NoticeAct.explain(act, "Not answered: \(refused)") }
    }

    /// Runs `body` with this computer's link up: the other computers' stay down while the app is in the background.
    /// Its answer is why it failed, nil when it went.
    private func awake(_ client: EnvironmentClient?, _ body: (EnvironmentClient) async -> String?) async -> String? {
        guard let client else { return "This computer is no longer paired" }
        let woken = [client] + [client.environment.via.flatMap { registry.client($0) }].compactMap { $0 }
        for host in woken { await host.setForeground(true) }
        let deadline = Date.now.addingTimeInterval(8)
        while client.status.transport != .open, Date.now < deadline {
            try? await Task.sleep(for: .milliseconds(50))
        }
        let refused = await body(client)
        if UIApplication.shared.applicationState != .active {
            for host in woken { await host.setForeground(false) }
        }
        return refused
    }

    /// Send under a held act's notice: the Outbox opens and the act is pressed there, behind the owner's check and
    /// with its seconds to undo. One that changed since the notice, or that is read before it goes (a mail), opens.
    private func sendHeld(_ act: NoticeAct, _ key: String) async {
        let target = act.notice.target
        guard let client = registry.client(target.environmentId) else { return pushTapped(target) }
        router.pending = .place(.outbox)
        let deadline = Date.now.addingTimeInterval(10)
        func item() -> OutboxItem? { client.work.items.first { OutboxModel.key($0.ref) == key } }
        while Date.now < deadline, UIApplication.shared.applicationState != .active || !OutboxPresses.linked(client) || !client.work.listed {
            try? await Task.sleep(for: .milliseconds(50))
        }
        guard OutboxPresses.linked(client), client.work.listed else {
            return OutboxPresses.shared.say(PendingPresses.notConnected(client.environment.name))
        }
        guard let item = item() else { return OutboxPresses.shared.say("It no longer waits for you.") }
        guard item.state == .held, !OutboxModel.sendsFromDetailOnly(item.kind), item.updatedAt <= act.notice.ts else {
            return pushTapped(target)
        }
        await OutboxPresses.shared.send(OutboxModel.Entry(environmentId: target.environmentId, item: item))
    }
}

extension NoticeAct {
    private static let log = Logger(subsystem: "dev.landon.tempcode", category: "push")

    /// Why a press did not go through: one notice in the first's place, opening the thread.
    static func explain(_ act: NoticeAct, _ line: String) {
        let target = act.notice.target
        let content = UNMutableNotificationContent()
        content.title = act.title
        content.subtitle = act.subtitle
        content.body = line
        content.threadIdentifier = target.sessionId
        content.categoryIdentifier = PushCategories.thread.id
        content.interruptionLevel = .timeSensitive
        content.relevanceScore = 1
        var tc: [String: Any] = ["event": "needs_you", "environmentId": target.environmentId, "threadId": target.sessionId, "ts": Int(Date.now.timeIntervalSince1970 * 1000)]
        if let seq = target.seq { tc["seq"] = seq }
        content.userInfo = ["tc": tc]
        // The id the host gives its own notice of this thread (`apns-collapse-id`): its next word takes this one's place.
        let request = UNNotificationRequest(identifier: "\(target.sessionId):needs_you", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request) { error in
            if let error { log.error("could not say why a press failed: \(error.localizedDescription, privacy: .public)") }
        }
        log.notice("a press on a notice was refused")
    }
}
