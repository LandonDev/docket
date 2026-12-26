import Foundation
import TempCodeContract

/// What a picker of a new thread's type offers, the desktop's
/// surfaces/threads/threadTypes.ts: the types a thread may start as, the
/// three a code draft shows first (Chat, Master, Prototype) and the rest
/// after them. Orchestration is retired: an old row still opens and draws,
/// but no picker offers it.
public enum ThreadChoices {
    /// The desktop's `STARTABLE_THREAD_TYPES`.
    public static let startable: [ThreadType] = [.chat, .planning, .projectPlan, .implementation, .research, .prototype]

    /// The desktop's `WORK_THREAD_TYPES`: what Work's pickers offer.
    public static let work: [ThreadType] = [.chat, .research]

    /// One thing a draft can be: the type it starts and whether the thread
    /// is born a master. Master is a chat born pinned, said as a type; in the
    /// data it stays the pin (`session.create { master }`).
    public struct Pick: Identifiable, Hashable, Sendable {
        public let type: ThreadType
        public let master: Bool

        /// A pin on a type that is no chat counts for nothing.
        public init(type: ThreadType, master: Bool = false) {
            self.type = type
            self.master = master && type == .chat
        }

        public var id: String { master ? "master" : type.rawValue }
    }

    public static let chat = Pick(type: .chat)
    public static let master = Pick(type: .chat, master: true)
    public static let prototype = Pick(type: .prototype)

    /// What a code draft offers first (`DRAFT_CHOICES`): he types chats and
    /// little else, a third of them run a batch, and most of the rest show
    /// him looks.
    public static let first: [Pick] = [chat, master, prototype]

    /// What a chat outside every workspace offers first: no Master, whose batch needs a place to land (the desktop's
    /// Composer.tsx offers it with a project or in Work).
    public static let outside: [Pick] = [chat, prototype]

    /// The startable types no first choice starts (`OTHER_THREAD_TYPES`).
    public static let others: [Pick] = startable.filter { type in !first.contains { $0.type == type } }.map { Pick(type: $0) }

    /// What a master's add sheet offers, in the desktop's order
    /// (AddThreadDialog.tsx `TYPES`); a Work master's batch holds chats and
    /// research only. A master is not added from here: a master starts its
    /// own sub-master.
    public static func addTypes(work: Bool) -> [ThreadType] {
        work ? Self.work : [.chat, .implementation, .planning, .research, .prototype, .projectPlan]
    }

    /// The type an add sheet opens on.
    public static func firstAddType(work: Bool) -> ThreadType {
        work ? .chat : .implementation
    }
}
