import TempCodeContract

/// `session.successorPlan`'s answer: the title and folder the host suggests and what the old master has to carry.
public typealias SuccessorPlan = Methods.SessionSuccessorPlan.Output
/// What a successor master takes from the old one (`session.create { successor }`).
public typealias SuccessorPick = Methods.SessionCreate.Params.Successor

/// "New master from this…", the desktop's (lib/threadMenu.ts `master-next`,
/// master/NewMasterDialog.tsx, lib/successorDraft.ts `successorPickOf`,
/// lib/tcserver/commands.ts): the next master for the same work. The host
/// suggests the title and folder and says what the old one has to carry;
/// he changes what he likes, and the create carries his pick and his first
/// message (src/main/server/masterSuccessor.ts does the rest). The desktop
/// opens a master draft for the kickoff line; the phone's sheet takes the
/// line itself, so Continue makes the thread in one create.
public enum MasterSuccessor {
    /// The thread menu's row.
    public static let menuLabel = "New master from this…"

    /// The desktop's rule: a master root in a project, not one a job's thread
    /// started, for a key that may start threads (`mayCreate`: operate). The
    /// phone also leaves it off an archived master.
    public static func offered(_ meta: SessionMeta, mayCreate: Bool) -> Bool {
        mayCreate && meta.projectId != nil && meta.parentId == nil && meta.isMaster == true && !meta.archived && meta.linkFrom?.by != .thread
    }

    /// The longest folder name a successor's new worktree project takes (the desktop's `SUCCESSOR_FOLDER_MAX`).
    public static let folderMax = 80

    /// What the bones are drawn from while the host reads the old master (the dialog's SAMPLE).
    public static let sample = SuccessorPlan(title: "Update 40 Master", folder: "Update 40", carry: .init(rules: true, steps: true, notes: true), open: false)

    /// The words for what happens to the old master when the new one starts (masterSuccessor.ts stillRuns).
    public static func oldMasterWords(title: String, open: Bool) -> String {
        open ? "\(title) keeps running." : "\(title) is archived when this one starts."
    }

    /// The old master's name in those words: its title, else the dialog's stand-in.
    public static func oldTitle(_ meta: SessionMeta) -> String {
        meta.title.isEmpty ? "The old master" : meta.title
    }

    /// The sheet's answers. A nil title or folder is the host's suggestion
    /// untouched; every carry starts ticked, as the dialog's do.
    public struct Form: Sendable, Hashable {
        public var title: String?
        public var folder: String?
        public var rules = true
        public var steps = true
        public var notes = true

        public init(title: String? = nil, folder: String? = nil, rules: Bool = true, steps: Bool = true, notes: Bool = true) {
            self.title = title
            self.folder = folder
            self.rules = rules
            self.steps = steps
            self.notes = notes
        }
    }

    /// The title the create carries: his, else the host's, as the desktop's
    /// draft sends a typed name (`draftTitleOf`): one line, its runs of space
    /// one space, trimmed, at most `ProjectDraft.titleMax` characters.
    public static func title(plan: SuccessorPlan?, form: Form) -> String {
        let words = (form.title ?? plan?.title ?? "").split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return String(words.prefix(ProjectDraft.titleMax))
    }

    /// Continue: the host has answered, the title is not blank and there is a first message.
    public static func canContinue(plan: SuccessorPlan?, form: Form, message: String) -> Bool {
        plan != nil && !title(plan: plan, form: form).isEmpty && !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// The dialog's answers as the pick the host reads (`successorPickOf`): an
    /// unticked carry says so, an empty folder stays in the old one.
    public static func pick(fromId: String, folder: String?, rules: Bool, steps: Bool, notes: Bool) -> SuccessorPick {
        let folder = folder?.trimmingCharacters(in: .whitespacesAndNewlines)
        return SuccessorPick(
            fromId: fromId,
            rules: rules ? nil : false,
            steps: steps ? nil : false,
            notes: notes ? nil : false,
            folder: folder.flatMap { $0.isEmpty ? nil : $0 }
        )
    }

    /// The pick Continue sends: the folder only where the host offered one,
    /// and what the sheet did not offer goes as not carried, so nothing the old
    /// master gains after the read rides in unseen.
    public static func pick(fromId: String, plan: SuccessorPlan, form: Form) -> SuccessorPick {
        pick(
            fromId: fromId,
            folder: plan.folder == nil ? nil : (form.folder ?? plan.folder),
            rules: plan.carry.rules && form.rules,
            steps: plan.carry.steps && form.steps,
            notes: plan.carry.notes && form.notes
        )
    }

    /// The create a master draft's first send makes on the desktop: a chat,
    /// pinned, in the old master's project, titled, with the pick and his
    /// first message. No model or access: the host's thread defaults decide,
    /// as they do for a draft with no pick of his. Sent to the old master's host.
    public static func params(master: SessionMeta, title: String, pick: SuccessorPick, firstMessage: String) -> Methods.SessionCreate.Params {
        .init(
            agentType: ThreadDraft.agentType(for: .chat),
            title: title,
            projectId: master.projectId.map { .set($0) },
            threadType: .set(.chat),
            context1m: false,
            master: true,
            firstMessage: firstMessage.trimmingCharacters(in: .whitespacesAndNewlines),
            successor: pick
        )
    }
}
