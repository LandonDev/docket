import Foundation
import TempCodeContract

/// What a thread's own agents wait on him for, said over its composer in the desktop's words
/// (src/renderer/src/lib/threads/askNeed.ts, src/shared/work/outboxCount.ts): an agent's question first, else the
/// sends its tree holds. The thread's own question is not here: its card in the transcript is that.
public enum ThreadNeed: Sendable, Hashable {
    /// An agent waits: its thread opens.
    case asks(words: String, sessionId: String)
    /// Sends of the thread or its agents wait for his press; a failed one says so.
    case sends(words: String, failed: Bool)

    /// "An agent has a question", "An agent needs approval", "3 agents are waiting".
    public static func asks(_ waiting: [SessionMeta]) -> ThreadNeed? {
        guard let first = waiting.first else { return nil }
        if waiting.count > 1 { return .asks(words: "\(waiting.count) agents are waiting", sessionId: first.id) }
        // The host says "awaiting approval" or "awaiting answer", in `statusDetail` or, from an older one, in `activity`.
        let said = "\(first.statusDetail ?? "") \(first.activity ?? "")".lowercased()
        let words = said.contains("approv") ? "An agent needs approval"
            : said.contains("answer") || said.contains("question") ? "An agent has a question" : "An agent is waiting"
        return .asks(words: words, sessionId: first.id)
    }

    /// The agents under a thread that wait on him, at any depth, in the tree's order.
    public static func waiting(under root: String, children: (String) -> [SessionMeta]) -> [SessionMeta] {
        var found: [SessionMeta] = []
        var seen: Set<String> = [root]
        func walk(_ id: String) {
            for child in children(id) where seen.insert(child.id).inserted {
                if child.status == .waiting, !child.archived { found.append(child) }
                walk(child.id)
            }
        }
        walk(root)
        return found
    }

    /// Whether a send is this thread's to answer: the thread wrote it, or an agent under it at any depth.
    public static func written(_ writer: String?, under root: String, parent: (String) -> String?) -> Bool {
        var at = writer
        var seen: Set<String> = []
        while let id = at, seen.insert(id).inserted {
            if id == root { return true }
            at = parent(id)
        }
        return false
    }

    /// A tree's waiting sends as one line: "Couldn't send" when one failed, else "2 mails to send".
    public static func sends(_ items: [OutboxItem]) -> ThreadNeed? {
        guard let first = items.first else { return nil }
        if items.contains(where: { $0.state == .failed }) { return .sends(words: "Couldn't send", failed: true) }
        let nouns = Set(items.map { noun($0.kind) })
        let noun = nouns.count == 1 ? noun(first.kind) : Noun(one: "item", many: "items", verb: "approve")
        return .sends(words: "\(items.count) \(items.count == 1 ? noun.one : noun.many) to \(noun.verb)", failed: false)
    }

    private struct Noun: Hashable {
        var one: String
        var many: String
        var verb: String
    }

    /// A held act's noun and what his press does to it.
    private static func noun(_ kind: OutboxItem.Kind) -> Noun {
        func make(_ one: String, _ verb: String) -> Noun { Noun(one: one, many: one + "s", verb: verb) }
        return switch kind.rawValue {
        case "mail.send", "office.mail.send": make("mail", "send")
        case "chat.reply", "teams.post": make("message", "send")
        case "calendar.op", "office.calendar.op": make("calendar change", "approve")
        case "office.edit", "google.edit", "file.act": make("file change", "approve")
        case "share.guestLink", "share.google": make("share", "approve")
        case "form.publish", "msform.publish": make("form", "publish")
        case "msform.make", "msform.move": make("form", "approve")
        case "meet.publish": make("page", "publish")
        case "frameio.post": make("comment", "post")
        case "portal.submit": make("form", "submit")
        case "computer.act": make("step", "approve")
        default: make("action", "approve")
        }
    }
}
