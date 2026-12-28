import Foundation
import TempCodeContract

/// The notification categories the host names in `aps.category`
/// (src/main/server/remote/apnsPayload.ts), as data: the app's PushDelegate
/// builds its `UNNotificationCategory` set from this table, and a test holds
/// it. An approval decides with Approve and Deny; a computer step held for
/// the session tier with Run now and Skip, its words `CardDecision`'s. Both
/// decide under the same two action identifiers. A question takes an answer
/// and a held act a Send: the phone names those two itself (NoticeCategory).
public struct PushCategory: Sendable, Hashable {
    public enum Option: Sendable, Hashable {
        /// The action asks for the phone's unlock first.
        case authenticationRequired
        /// The action is drawn as the destructive one.
        case destructive
        /// The action opens the app, after the phone's unlock.
        case opensApp
        /// The action takes his words under the notice, after the phone's unlock.
        case text
    }

    public struct Action: Sendable, Hashable {
        public let id: String
        public let title: String
        public let option: Option
    }

    public let id: String
    public let actions: [Action]
    /// What the notification says when previews are hidden.
    public let hiddenPreview: String
    /// The choices its decisions are made under: the words of a refusal.
    public let choices: ApprovalRequestEvent.Choices?
}

public enum PushCategories {
    public static let approveAction = "tc.approve"
    public static let denyAction = "tc.deny"
    public static let answerAction = "tc.answer"
    public static let sendAction = "tc.send"

    public static let approval = decides("tc.approval", allow: "Approve", choices: nil, hiddenPreview: "Needs approval")
    public static let runSkip = decides("tc.run-skip", allow: CardDecision.allow(.runSkip).title, choices: .runSkip, hiddenPreview: "Waiting for the Mac")
    /// An agent's act on a server that waits: Deny alone, answered to the computer that keeps the servers. A phone that
    /// hides its previews would offer an Allow for words he has not seen, so what allows it is the card.
    public static let serverAsk = PushCategory(id: "tc.server-ask", actions: [deny(nil)], hiddenPreview: "Needs approval", choices: nil)
    public static let thread = PushCategory(id: "tc.thread", actions: [], hiddenPreview: "Thread update", choices: nil)

    /// A thread's question, answered in his words from the notice. The phone names it (NoticeCategory.swift).
    public static let question = PushCategory(id: "tc.question", actions: [.init(id: answerAction, title: "Answer", option: .text)], hiddenPreview: "Asks you something", choices: nil)
    /// An act held for his press: Send opens it in the app, where the owner's check and the five seconds to undo are.
    public static let held = PushCategory(id: "tc.held", actions: [.init(id: sendAction, title: "Send", option: .opensApp)], hiddenPreview: "Held for you", choices: nil)

    public static let all: [PushCategory] = [approval, runSkip, serverAsk, thread, question, held]

    /// The category a notification named, by id; nil for one this build never registered.
    public static func named(_ id: String) -> PushCategory? {
        all.first { $0.id == id }
    }

    /// Whether an action identifier decides, and which way.
    public static func allow(action: String) -> Bool? {
        switch action {
        case approveAction: true
        case denyAction: false
        default: nil
        }
    }

    private static func decides(_ id: String, allow: String, choices: ApprovalRequestEvent.Choices?, hiddenPreview: String) -> PushCategory {
        PushCategory(id: id, actions: [
            .init(id: approveAction, title: allow, option: .authenticationRequired),
            deny(choices)
        ], hiddenPreview: hiddenPreview, choices: choices)
    }

    private static func deny(_ choices: ApprovalRequestEvent.Choices?) -> PushCategory.Action {
        .init(id: denyAction, title: CardDecision.deny(choices).title, option: .destructive)
    }
}
