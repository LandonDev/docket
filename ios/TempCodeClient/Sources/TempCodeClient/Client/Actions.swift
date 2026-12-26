import Foundation
import TempCodeContract

/// Why a thread cannot take an action right now: the host is not reachable,
/// or the key may not. One value, one line the field or the card carries.
public enum ActionBlock: Sendable, Hashable {
    case connecting
    /// `retryAt` is clock milliseconds of the next attempt, when one is scheduled.
    case reconnecting(retryAt: Double?)
    case offline(reason: String?)
    case halted(HaltReason)
    case unauthorized
    case suspended
    /// The key reads but does not operate.
    case readOnly
    /// The key operates but does not approve.
    case noApprove
    /// The key reads the settings but does not change them (admin).
    case noAdmin
    /// A relayed host is asleep: the relay refuses everything until it wakes.
    /// `subject` is `RelayWords.subject`: the host's name.
    case hostAsleep(subject: String)
    /// A relayed host's link is down: the lane is closed.
    case hostOffline(subject: String)

    /// The line shown in the composer field or under a card. `now` is clock
    /// milliseconds, for the retry countdown.
    public func text(now: Double) -> String {
        switch self {
        case .hostAsleep(let subject):
            return "\(HostState(name: subject, link: .asleep).words().sentence): reading only until it wakes"
        case .hostOffline(let subject):
            return HostState(name: subject, link: .offline(since: nil, why: nil)).words().sentence
        case .connecting:
            return "Connecting…"
        case .reconnecting(let retryAt):
            guard let retryAt else { return "Reconnecting…" }
            let seconds = max(0, Int(((retryAt - now) / 1000).rounded()))
            return seconds > 0 ? "Reconnecting in \(seconds) s" : "Reconnecting…"
        case .offline(let reason):
            return reason ?? "Offline"
        case .halted(let halt):
            switch halt {
            case .identityChanged: return "This host is not the one that was paired"
            case .contractMismatch(let app, let host): return host > app ? "Update the app to act on this host" : "Update the host to act on it"
            }
        case .unauthorized:
            return "The key was refused"
        case .suspended:
            return "Paused in the background"
        case .readOnly:
            return "This key can read but not act"
        case .noApprove:
            return "This key can't approve"
        case .noAdmin:
            return "This key can read these settings but not change them"
        }
    }

    /// Who can, by the act, where this key may not: the desktop's words
    /// (src/renderer/src/lib/linkMayCore.ts `sendElsewhere`, `answerElsewhere`).
    public static func sendElsewhere(_ host: String) -> String { "Send from a computer that manages \(nameInLine(host))" }
    public static func answerElsewhere(_ host: String) -> String { "Answer from a computer that manages \(nameInLine(host))" }

    /// The composer's words: a read key says where to send from; any other block its own line.
    public func sendText(now: Double, host: String) -> String {
        self == .readOnly ? Self.sendElsewhere(host) : text(now: now)
    }

    /// A question or approval card's one line where its presses would be: a key that may not answer says
    /// where to answer from; any other block its own line.
    public func answerText(now: Double, host: String) -> String {
        self == .readOnly || self == .noApprove ? Self.answerElsewhere(host) : text(now: now)
    }

    /// The key's own reach stops it, not the link: said once, by the composer; a failure card's missing presses say nothing.
    public var isKeyLimit: Bool {
        switch self {
        case .readOnly, .noApprove, .noAdmin: true
        default: false
        }
    }

    /// The host is the problem, not the key: a retry can lift it.
    public var isTransient: Bool {
        switch self {
        case .readOnly, .noApprove, .noAdmin, .halted, .unauthorized: false
        default: true
        }
    }
}

/// What an action threw: the block it hit before the wire, or what the host said.
public enum ActionError: Error, Hashable, Sendable {
    case blocked(ActionBlock)
    /// The host answered no; `forbidden` is the key's capabilities saying so.
    case refused(message: String, forbidden: Bool)

    public var message: String {
        switch self {
        case .blocked(let block): block.text(now: Date().timeIntervalSince1970 * 1000)
        case .refused(let message, _): message
        }
    }

    /// What a screen says when an error has no words of its own for him: a
    /// cancelled call, an answer this build could not read, an error with no
    /// sentence. Never a Swift dump.
    public static let plainFallback = "That didn't go through"

    /// Any thrown error as the line a screen shows (every screen's catch, and
    /// the Work screens wrap what WorkHost throws).
    public static func wrap(_ error: any Error) -> ActionError {
        if let action = error as? ActionError { return action }
        if let transport = error as? TransportError {
            // A relayed host's state said no: the host's own words, one line.
            if case .server(_, let message) = transport, let refusal = RelayRefusal(message: message) {
                return .refused(message: refusal.line, forbidden: false)
            }
            switch transport {
            case .notConnected: return .blocked(.reconnecting(retryAt: nil))
            case .closed: return .blocked(.reconnecting(retryAt: nil))
            case .server(_, let message): return .refused(message: Self.plain(message), forbidden: transport.isForbidden)
            case .decoding, .cancelled: return .refused(message: plainFallback, forbidden: false)
            }
        }
        return .refused(message: words(of: error) ?? plainFallback, forbidden: false)
    }

    /// An error's own sentence, when it has one: a `LocalizedError`'s
    /// description (the system's errors say "The request timed out."), or a
    /// type that describes itself on purpose (the Work hosts' refusals). An
    /// `NSError`'s description is a dump, and a bare enum has no words.
    static func words(of error: any Error) -> String? {
        if let localized = error as? LocalizedError, let text = localized.errorDescription, !text.isEmpty { return text }
        if type(of: error as Any) is NSError.Type { return nil }
        if let described = error as? CustomStringConvertible {
            let text = described.description
            return text.isEmpty ? nil : text
        }
        return nil
    }

    /// `forbidden: session.send needs operate` reads better as what to do.
    private static func plain(_ message: String) -> String {
        guard message.hasPrefix("forbidden") else { return message }
        if message.contains("admin") { return ActionBlock.noAdmin.text(now: 0) }
        return message.contains("approve") ? ActionBlock.noApprove.text(now: 0) : ActionBlock.readOnly.text(now: 0)
    }
}

/// A user turn this device sent and the host has not echoed back. The echo
/// is the `user-text` row with the same text; it clears the pending turn.
public struct PendingTurn: Sendable, Hashable, Identifiable {
    public let id: UUID
    public var text: String
    /// Clock milliseconds when it left.
    public var sentAt: Int
    /// The row key it is drawn under (`ThreadState.nextPendingKey` when it
    /// was sent); the host's echo keeps it.
    public var key: Int?
    /// The newest seq held as it left: its echo is a later row, never an
    /// earlier message of the same words.
    var after = 0

    public init(id: UUID = UUID(), text: String, sentAt: Int, key: Int? = nil) {
        self.id = id
        self.text = text
        self.sentAt = sentAt
        self.key = key
    }

    /// How a pending turn sits in the transcript: a user turn with a seq
    /// below every persisted row, under its own key.
    public var entry: ThreadEntry {
        let seq = key ?? -100_000
        return ThreadEntry(item: .user(UserTurn(seq: seq, ts: sentAt, text: text, attachments: [], model: nil, reasoning: nil, completedTs: nil, costUsd: nil, wroteBy: .person)), key: seq)
    }

    /// The old shape, for callers that number pending turns by index.
    public func entry(index: Int) -> ThreadEntry {
        var turn = self
        if turn.key == nil { turn.key = -100_000 - index }
        return turn.entry
    }
}

/// The catalog a host serves: providers with the models the installed CLIs can run.
public typealias Catalog = [String: ProviderInfo]

/// What the composer's chips ask of the next turn: the desktop's
/// `RunSettings`, where an absent field keeps the thread's own. Built with
/// `override(for:provider:model:reasoning:)`, which sends nothing when the
/// choice is the thread's current model, so a turn that changed nothing
/// carries no settings at all.
public struct TurnModel: Sendable, Hashable {
    public var provider: ProviderId?
    public var model: String?
    public var reasoning: Reasoning?

    public init(provider: ProviderId? = nil, model: String? = nil, reasoning: Reasoning? = nil) {
        self.provider = provider
        self.model = model
        self.reasoning = reasoning
    }

    /// Nothing differs from the thread: the send carries no settings.
    public var isEmpty: Bool { provider == nil && model == nil && reasoning == nil }

    /// The settings for a turn on `session` with the chips at `provider`,
    /// `model` and `reasoning`: nil when every chip matches the thread. A
    /// model change always names its provider (the host switches harness by
    /// the provider a model came with); a reasoning change alone names only
    /// the level, and a reasoning the model does not offer is left to the
    /// host's default.
    public static func override(for session: SessionMeta, provider: ProviderId, model: String, reasoning: Reasoning?) -> TurnModel? {
        let modelChanged = provider != session.provider || model != session.model
        let reasoningChanged = reasoning != nil && reasoning != session.reasoning
        guard modelChanged || reasoningChanged else { return nil }
        return TurnModel(
            provider: modelChanged ? provider : nil,
            model: modelChanged ? model : nil,
            reasoning: reasoningChanged || modelChanged ? reasoning : nil
        )
    }
}

/// Everything a `session.create` takes from the phone, with the desktop's
/// two recipes: a build seeded from a plan (PlanView's Start) and a fresh
/// thread from the chooser. Pure, so the payloads are tested without a host.
public struct ThreadDraft: Sendable, Hashable {
    public var threadType: ThreadType
    public var provider: ProviderId
    public var model: String
    public var reasoning: Reasoning?
    public var projectId: String?
    public var workspaceId: String?
    public var cwd: String?
    public var permission: PermissionPolicy?
    public var planPath: String?
    public var goal: String?
    public var title: String?
    /// The kickoff message sent right after the create, when there is one.
    public var brief: String?
    /// A master's batch the thread joins (the board's add sheet).
    public var masterId: String?
    /// The sibling the thread waits for; the host queues it until that one is done.
    public var after: String?
    /// The thread that started it, for its settle reports.
    public var startedBy: String?
    /// The 1M context window, where the model offers it.
    public var context1m: Bool?
    /// The first message, stored as the thread's first row by the create
    /// itself (`session.create { firstMessage }`): a draft reaches the host
    /// only with its first send.
    public var firstMessage: String?
    /// Born a master (a chat draft's Master pick; operate, like any create).
    public var master: Bool?
    /// In no workspace, said outright (`session.create { workspaceId: null }`): the host files it in Chats, never by
    /// its folder, and runs it at the home folder. `workChats` makes it a Work Chat.
    public var outside: Outside?

    public enum Outside: Sendable, Hashable { case chats, workChats }

    /// The job a thread in its repo was started from: a Work thread, stamped by the job's home (approve).
    public var fromJob: WorkspaceRef?
    /// He picked no model: the host's settings for new threads name the provider, the model and the effort.
    public var hostPicks = false

    public init(threadType: ThreadType, provider: ProviderId, model: String, reasoning: Reasoning? = nil, projectId: String? = nil, workspaceId: String? = nil, cwd: String? = nil, permission: PermissionPolicy? = nil, planPath: String? = nil, goal: String? = nil, title: String? = nil, brief: String? = nil, masterId: String? = nil, after: String? = nil, startedBy: String? = nil, context1m: Bool? = nil, firstMessage: String? = nil, master: Bool? = nil, outside: Outside? = nil) {
        self.threadType = threadType
        self.provider = provider
        self.model = model
        self.reasoning = reasoning
        self.projectId = projectId
        self.workspaceId = workspaceId
        self.cwd = cwd
        self.permission = permission
        self.planPath = planPath
        self.goal = goal
        self.title = title
        self.brief = brief
        self.masterId = masterId
        self.after = after
        self.startedBy = startedBy
        self.context1m = context1m
        self.firstMessage = firstMessage
        self.master = master
        self.outside = outside
    }

    /// The desktop's `agentTypeFor`: an orchestration thread is run by an orchestrator.
    public static func agentType(for type: ThreadType) -> AgentType {
        type == .orchestration ? .orchestrator : .implementer
    }

    /// The capability the create needs: a full-access thread skips every
    /// prompt, so it takes `approve`; anything else, a master too, `operate`.
    public var needs: Capability {
        permission == .auto || fromJob != nil ? .approve : .operate
    }

    public var params: Methods.SessionCreate.Params {
        .init(
            provider: hostPicks ? nil : provider,
            model: hostPicks ? nil : model,
            reasoning: hostPicks ? nil : reasoning,
            agentType: Self.agentType(for: threadType),
            cwd: cwd,
            title: title,
            projectId: projectId.map { .set($0) },
            workspaceId: outside != nil ? .clear : workspaceId.map { .set($0) },
            threadType: .set(threadType),
            planPath: planPath,
            permission: permission,
            context1m: context1m,
            goal: goal,
            startedBy: startedBy,
            masterId: masterId,
            after: after,
            master: master == true ? true : nil,
            firstMessage: firstMessage,
            scope: outside == .workChats || fromJob != nil ? .work : nil,
            fromJob: fromJob.map { .init(host: $0.host, workspaceId: $0.workspaceId) }
        )
    }

    /// The desktop's plan handoff (PlanView's Start): an implementation or
    /// orchestration thread in the plan's project, seeded from the plan file,
    /// with the finish line the desktop defaults to and its kickoff brief.
    /// `tasks` is the count of the plan's checklist.
    public static func build(from plan: SessionMeta, type: ThreadType, provider: ProviderId, model: String, reasoning: Reasoning?, tasks: Int, permission: PermissionPolicy? = nil) -> ThreadDraft {
        let base = plan.title.replacingOccurrences(of: "^Plan:?\\s*", with: "", options: [.regularExpression, .caseInsensitive])
        let goal = tasks > 0
            ? "Every task in the plan is done"
            : "The plan is built"
        let brief = type == .orchestration
            ? "Orchestrate implementation of the plan across subagents."
            : base.isEmpty ? "Implement the plan." : "Implement the plan \"\(base)\"."
        return ThreadDraft(
            threadType: type,
            provider: provider,
            model: model,
            reasoning: reasoning,
            projectId: plan.projectId,
            workspaceId: plan.workspaceId,
            cwd: plan.cwd,
            permission: permission ?? plan.permission,
            planPath: plan.planPath,
            goal: goal,
            title: base.isEmpty ? nil : base,
            brief: brief
        )
    }

    /// A thread added to a master's batch from the board (the desktop's
    /// AddThreadDialog): in the master's project, workspace, directory and
    /// access, carrying the master's id as its batch and its starter, waiting
    /// for `after` when one is picked; the brief is its first message and the
    /// host titles it.
    public static func batch(brief: String, type: ThreadType, master: SessionMeta, provider: ProviderId, model: String, reasoning: Reasoning?, context1m: Bool?, after: String?) -> ThreadDraft {
        let text = brief.trimmingCharacters(in: .whitespacesAndNewlines)
        return ThreadDraft(
            threadType: type,
            provider: provider,
            model: model,
            reasoning: reasoning,
            projectId: master.projectId,
            workspaceId: master.workspaceId,
            cwd: master.cwd,
            permission: master.permission,
            brief: text.isEmpty ? nil : text,
            masterId: master.id,
            after: after,
            startedBy: master.id,
            context1m: context1m == true ? true : nil
        )
    }

    /// A fresh thread from the chooser: in a project, or a chat hung off the
    /// workspace when there is none. The first message is the user's, unless
    /// the sheet was opened prefilled (the Inbox's "Start a thread from an
    /// issue"): then `title` names the thread and `brief` is sent as its
    /// first message right after the create.
    public static func thread(type: ThreadType, workspaceId: String?, projectId: String?, provider: ProviderId, model: String, reasoning: Reasoning?, permission: PermissionPolicy?, title: String? = nil, brief: String? = nil) -> ThreadDraft {
        let title = title?.trimmingCharacters(in: .whitespacesAndNewlines)
        let brief = brief?.trimmingCharacters(in: .whitespacesAndNewlines)
        return ThreadDraft(
            threadType: type,
            provider: provider,
            model: model,
            reasoning: reasoning,
            projectId: projectId,
            workspaceId: projectId == nil ? workspaceId : nil,
            permission: permission,
            title: title.flatMap { $0.isEmpty ? nil : $0 },
            brief: brief.flatMap { $0.isEmpty ? nil : $0 }
        )
    }
}

/// The gate every action runs before the wire.
public enum Actions {
    /// The block for an action needing `capability`, or nil when it may go.
    /// The key's standing comes first: it never changes by itself.
    public static func block(status: EnvironmentStatus, environment: PairedEnvironment, needs capability: Capability) -> ActionBlock? {
        if !environment.allows(capability) {
            if capability == .admin { return .noAdmin }
            return capability == .approve && environment.allows(.operate) ? .noApprove : .readOnly
        }
        switch status.transport {
        case .open: return nil
        case .connecting: return .connecting
        case .reconnecting: return .reconnecting(retryAt: status.nextRetryAt)
        case .offline: return status.halt.map { .halted($0) } ?? .offline(reason: status.lastError)
        case .unauthorized: return .unauthorized
        case .suspended: return .suspended
        }
    }
}

// MARK: - the actions

extension EnvironmentClient {
    /// Why the composer and the row actions are off right now, or nil.
    public var operateBlock: ActionBlock? { block(needs: .operate) }
    /// Why the approval card is read-only right now, or nil.
    public var approveBlock: ActionBlock? { block(needs: .approve) }

    /// What a relayed host's presence forbids: asleep refuses everything, a
    /// down link closes the lane. Locked admits every call the phone makes,
    /// so it blocks nothing; nil on a paired host.
    public var relayBlock: ActionBlock? {
        guard let presence, let state = relayState else { return nil }
        switch state {
        case .asleep: return .hostAsleep(subject: RelayWords.subject(presence))
        case .unreachable: return .hostOffline(subject: RelayWords.subject(presence))
        case .available, .locked: return nil
        }
    }

    /// The key and the socket first (a held lane is `offline` with the
    /// presence line as `lastError`), then the relayed host's state.
    func block(needs capability: Capability) -> ActionBlock? {
        Actions.block(status: status, environment: environment, needs: capability) ?? relayBlock
    }

    /// A user message into a thread. The turn shows at once as pending and
    /// the strip says Sending… until the host echoes it or starts the turn;
    /// a refusal (not connected, a read-only key, the host saying no) drops
    /// the pending turn and throws the reason. `attachments` are files
    /// already on the host (`upload`), named by the turn; an empty list
    /// sends none.
    public func send(_ sessionId: String, text: String, model: TurnModel? = nil, attachments: [Attachment]? = nil, newPass: Bool? = nil) async throws {
        if let block = operateBlock { throw ActionError.blocked(block) }
        let sentAt = Int(Date().timeIntervalSince1970 * 1000)
        let turn = write(sessionId) { $0.addPending(text: text, sentAt: sentAt) } ?? PendingTurn(text: text, sentAt: sentAt)
        // Busy from the click; a send into a thread with no turn open starts the slot's clock there.
        // The status is the host's as it is now, never a list's copy of it.
        let status = currentSession(sessionId)?.status
        let opens = write(sessionId) { $0.beginSend(status: status, at: sentAt) } ?? false
        let named = attachments.flatMap { $0.isEmpty ? nil : $0 }
        do {
            try await request(Methods.SessionSend.self, .init(sessionId: sessionId, text: text, provider: model?.provider, model: model?.model, reasoning: model?.reasoning, attachments: named, newPass: newPass))
        } catch {
            // The link went with the message out: the host may have it. The thread's next page says so, and until
            // then it stands as sending; given back at once, his second press sent it twice.
            if (error as? TransportError)?.mayHaveReached == true, !Task.isCancelled, await landed(turn, in: sessionId) { return }
            write(sessionId) { state in
                state.pending.removeAll { $0.id == turn.id }
                if state.pending.isEmpty {
                    state.sending = false
                    if opens { state.sentAt = nil }
                }
            }
            throw ActionError.wrap(error)
        }
    }

    /// Text into the live turn, the desktop's composer steer: `queue.add
    /// { steer: true }`, which the host answers `steered` when it handed the
    /// text to the harness (its user row carries a `steerId`, and the
    /// `steer` rows say Sent, then Received under the bubble). A steer with
    /// photos, or one the harness could not take now, comes back `queued`
    /// and goes into the turn at once through `queue.steer`. The turn shows
    /// at once as pending, as a send does; the turn's clock stays.
    public func steer(_ sessionId: String, text: String, model: TurnModel? = nil, attachments: [Attachment]? = nil) async throws {
        if let block = operateBlock { throw ActionError.blocked(block) }
        let sentAt = Int(Date().timeIntervalSince1970 * 1000)
        let turn = write(sessionId) { $0.addPending(text: text, sentAt: sentAt) } ?? PendingTurn(text: text, sentAt: sentAt)
        let named = attachments.flatMap { $0.isEmpty ? nil : $0 }
        do {
            let answer = try await request(Methods.QueueAdd.self, .init(sessionId: sessionId, text: text, provider: model?.provider, model: model?.model, reasoning: model?.reasoning, attachments: named, steer: true))
            if case .queued(let queued) = answer {
                try await request(Methods.QueueSteer.self, .init(sessionId: sessionId, messageId: queued.item.id))
            }
        } catch {
            if (error as? TransportError)?.mayHaveReached == true, !Task.isCancelled, await landed(turn, in: sessionId) { return }
            write(sessionId) { state in state.pending.removeAll { $0.id == turn.id } }
            throw ActionError.wrap(error)
        }
    }

    /// A message for the next turn, the desktop's ⌘-click (`queue.add`): it
    /// waits in the thread's queue on the host and goes as the turn settles
    /// (a master's goes into its live turn, the host's rule). The answer
    /// says whether it queued or was steered; nothing shows as pending,
    /// since the transcript gets its row when it goes.
    @discardableResult
    public func queue(_ sessionId: String, text: String, model: TurnModel? = nil, attachments: [Attachment]? = nil) async throws -> Methods.QueueAdd.Output {
        let named = attachments.flatMap { $0.isEmpty ? nil : $0 }
        return try await acting(.operate) {
            try await self.request(Methods.QueueAdd.self, .init(sessionId: sessionId, text: text, provider: model?.provider, model: model?.model, reasoning: model?.reasoning, attachments: named))
        }
    }

    /// A board's order to its master (Run again, End review and land, Ask for a status), as his message (`queue.add`
    /// marked `order`, which the host never takes as the answer to a question card: it refuses while one is open). It
    /// goes only to a host whose hello says it takes orders (`OrderGate`): to any other nothing is sent, and the answer
    /// is its refusal, which opens the master. Its one receipt is `orders`, by master and ask, whichever screen pressed:
    /// nil when the receipt holds the press and nothing is sent; else what the host said, or `.unconfirmed` when the
    /// order may have reached it and no answer came. `asked`: the ask still stands as the press is drawn (the step
    /// still failed, the thread still in review, the status still stale). Each order carries an id of its own
    /// (`orderId`), which the host writes on the order's entry in the master's account: a later read confirms the
    /// order by it (`confirmOrders`), never by its words.
    @discardableResult
    public func order(_ key: OrderReceipts.Key, text: String, asked: Bool = true) async -> OrderReceipts.Answer? {
        let now = { Int(Date().timeIntervalSince1970 * 1000) }
        // A host never heard from cannot be sent to at all: the link's own block says so below.
        if let hello = status.lastHello, let words = OrderGate.refusal(features: hello.features) { return .refused(words) }
        let orderId = UUID().uuidString
        guard orders.press(key, asked: asked, id: orderId, now: now()) else { return nil }
        let answer: OrderReceipts.Answer
        if let block = block(needs: .operate) {
            answer = .refused(block.text(now: Double(now())))
        } else {
            do {
                _ = try await request(Methods.QueueAdd.self, .init(sessionId: key.masterId, text: text, order: true, orderId: orderId))
                answer = .taken
            } catch let error as TransportError where error.mayHaveReached {
                answer = .unconfirmed
            } catch {
                answer = .refused(ActionError.wrap(error).message)
            }
        }
        orders.answered(key, answer, now: now())
        return answer
    }

    /// A master's asks as they stand now (its failed steps, its threads in review, whether its status is stale; nil:
    /// not known by the caller): the receipts of asks that are gone let go (`OrderReceipts.settle`). Written only when
    /// one does, so a read that changes nothing redraws nothing.
    public func settleOrders(masterId: String, steps: Set<String>?, reviews: Set<String>?, stale: Bool? = nil) {
        var next = orders
        next.settle(masterId: masterId, steps: steps, reviews: reviews, stale: stale)
        if next != orders { orders = next }
    }

    /// A read of the master's account, the order ids its entries carry: an order not confirmed whose id it shows is
    /// taken, for the board and the Masters page alike (`OrderReceipts.confirm`).
    public func confirmOrders(masterId: String, ids: Set<String>) {
        var next = orders
        next.confirm(masterId: masterId, ids: ids, now: Int(Date().timeIntervalSince1970 * 1000))
        if next != orders { orders = next }
    }

    /// One message of another thread into `params.sessionId` as his own (`session.forward`, operate), asked of this,
    /// the receiving thread's host: it lands as anything he types does, a steer, a paused thread's queue, or a turn.
    /// Throws `Unconfirmed` when the message may have reached the host and no answer came (`mayHaveReached`): the
    /// host's send takes no key that makes a repeat safe, so a second press could put it in twice.
    public func forward(_ params: Methods.SessionForward.Params) async throws -> Methods.SessionForward.Output.Kind {
        if let block = block(needs: .operate) { throw ActionError.blocked(block) }
        do {
            return try await request(Methods.SessionForward.self, params).kind
        } catch let error as TransportError where error.mayHaveReached {
            throw Unconfirmed()
        } catch {
            throw ActionError.wrap(error)
        }
    }

    /// The global thread defaults (`defaults.get`, read): Report to Docket's master rides them.
    public func globalDefaults() async throws -> ThreadDefaults {
        try await acting(.read) { try await self.request(Methods.DefaultsGet.self, .init(workspaceId: .clear)).defaults }
    }

    /// The global thread defaults written whole (`defaults.set`, admin); a follower forwards it to the set's home.
    public func setGlobalDefaults(_ defaults: ThreadDefaults) async throws {
        try await act(.admin) { try await self.request(Methods.DefaultsSet.self, .init(workspaceId: .clear, defaults: defaults)) }
    }

    /// The rules every thread's agents run under (`rules.get`, read).
    public func agentRules() async throws -> OrchestrationRules {
        try await acting(.read) { try await self.request(Methods.RulesGet.self, .init(workspaceId: .clear)).rules }
    }

    /// Whether agents may run one model (`rules.set`, admin), written over the rules as they stand now.
    public func allowModel(_ provider: ProviderId, _ model: String, _ on: Bool) async throws -> OrchestrationRules {
        let next = AgentModels.setting(try await agentRules(), provider: provider, model: model, on: on)
        try await act(.admin) { try await self.request(Methods.RulesSet.self, .init(workspaceId: .clear, rules: next)) }
        return next
    }

    /// The thread's permission mode (`session.permission`, approve): the row
    /// under the composer; the `sessions` push carries the new mode back.
    public func setPermission(_ sessionId: String, _ permission: PermissionPolicy) async throws {
        try await act(.approve) { try await self.request(Methods.SessionPermission.self, .init(sessionId: sessionId, permission: permission)) }
    }

    /// A thread's speed toggles (the model menu's Speed section); the harness picks them up at its next turn.
    public func tune(_ sessionId: String, fast: Bool?, ultrafast: Bool?) async throws {
        try await act(.operate) { try await self.request(Methods.SessionTune.self, .init(sessionId: sessionId, fast: fast, ultrafast: ultrafast)) }
    }

    /// Pause the running turn (the composer's button while its box is empty
    /// mid-turn); Continue in the slot resumes it.
    public func pause(_ sessionId: String) async throws {
        try await act(.operate) { try await self.request(Methods.SessionPause.self, .init(sessionId: sessionId)) }
    }

    /// Stop the running turn; the host's `error { stopped: true }` row is what the transcript shows afterwards.
    public func stop(_ sessionId: String) async throws {
        try await act(.operate) { try await self.request(Methods.SessionInterrupt.self, .init(sessionId: sessionId)) }
    }

    /// Continue a paused thread, or bring back one whose harness is gone.
    public func resume(_ sessionId: String) async throws {
        try await act(.operate) { try await self.request(Methods.SessionResume.self, .init(sessionId: sessionId)) }
    }

    /// Start a queued batch thread now, ahead of the sibling it waits for.
    /// The host answers whether it started one; the `sessions` push says the rest.
    public func start(_ sessionId: String) async throws {
        try await act(.operate) { _ = try await self.request(Methods.SessionStart.self, .init(sessionId: sessionId)) }
    }

    /// Decide an approval. The card shows the decision at once and reverts if the host refuses.
    /// The decision shows on the tap and goes once: a second tap while one is
    /// out, or after this device decided, sends nothing. A refusal puts the
    /// card back undecided with its line (`CardDecision.refusalLine`), worded
    /// by the request's `choices`: "Not run" for a held computer step's Run now.
    public func approve(_ sessionId: String, requestId: String, allow: Bool, choices: ApprovalRequestEvent.Choices? = nil) async throws {
        if let block = approveBlock { throw ActionError.blocked(block) }
        guard peek(sessionId)?.deciding.contains(requestId) != true, peek(sessionId)?.decisions[requestId] == nil else { return }
        write(sessionId) { state in
            state.deciding.insert(requestId)
            state.decisions[requestId] = allow
            state.refusals[requestId] = nil
        }
        defer { write(sessionId) { state in _ = state.deciding.remove(requestId) } }
        do {
            try await request(Methods.SessionApprove.self, .init(sessionId: sessionId, requestId: requestId, allow: allow))
        } catch {
            let wrapped = ActionError.wrap(error)
            write(sessionId) { state in
                state.decisions[requestId] = nil
                state.refusals[requestId] = CardDecision.refusalLine(allow: allow, reason: wrapped.message, choices: choices)
            }
            throw wrapped
        }
    }

    /// Answer a question: `answers[i]` is the chosen labels (or the typed text) for question `i`.
    public func answer(_ sessionId: String, requestId: String, answers: [[String]]) async throws {
        if let block = operateBlock { throw ActionError.blocked(block) }
        write(sessionId) { $0.answers[requestId] = answers }
        do {
            try await request(Methods.SessionAnswer.self, .init(sessionId: sessionId, requestId: requestId, answers: answers))
        } catch {
            write(sessionId) { $0.answers[requestId] = nil }
            throw ActionError.wrap(error)
        }
    }

    public func rename(_ sessionId: String, title: String) async throws {
        let trimmed = String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(120))
        guard !trimmed.isEmpty else { return }
        try await act(.operate) { try await self.request(Methods.SessionRename.self, .init(sessionId: sessionId, title: trimmed)) }
    }

    @discardableResult
    public func setArchived(_ sessionId: String, _ archived: Bool) async throws -> String? {
        if let block = operateBlock { throw ActionError.blocked(block) }
        do {
            let reply = try await request(Methods.SessionArchive.self, .init(sessionId: sessionId, archived: archived, report: archived ? nil : true))
            return reply?.message
        } catch {
            throw ActionError.wrap(error)
        }
    }

    public func setPinned(_ sessionId: String, _ pinned: Bool) async throws {
        try await act(.operate) { try await self.request(Methods.SessionPin.self, .init(sessionId: sessionId, pinned: pinned)) }
    }

    /// Create a thread the way the desktop does: the create, the meta
    /// adopted so the screen can open before the `sessions` push, then the
    /// kickoff brief when the draft carries one.
    public func createThread(_ draft: ThreadDraft) async throws -> SessionMeta {
        if let block = block(needs: draft.needs) { throw ActionError.blocked(block) }
        let meta: SessionMeta
        do {
            meta = try await request(Methods.SessionCreate.self, draft.params)
        } catch {
            throw ActionError.wrap(error)
        }
        adopt(meta)
        if let brief = draft.brief {
            do {
                try await request(Methods.SessionSend.self, .init(sessionId: meta.id, text: brief))
            } catch {
                throw ActionError.wrap(error)
            }
        }
        return meta
    }

    // MARK: a master's batch

    /// Set the batch's rules whole (`batch.setRules`); the answer lands as the batch's state.
    @discardableResult
    public func setBatchRules(_ masterId: String, _ rules: BatchRules) async throws -> BatchState {
        let state = try await acting(.operate) { try await self.request(Methods.BatchSetRules.self, RulesEdit.params(masterId: masterId, rules: rules)) }
        publishBatch(state)
        return state
    }

    /// Stop the batch's running shell or publish step; the host answers whether one stopped.
    @discardableResult
    public func stopBatchStep(_ masterId: String, stepId: String) async throws -> Bool {
        try await acting(.operate) { try await self.request(Methods.BatchStopStep.self, .init(masterId: masterId, stepId: stepId)).stopped }
    }

    /// Put a Needs You away without doing what it asks, or bring it back (`session.clearNeed`, src/shared/needEnds.ts):
    /// the host marks each thread's need at the status he saw and each held send by its id, and every window follows.
    public func clearNeeds(_ items: [Methods.SessionClearNeed.Params.Item], undo: Bool = false) async throws {
        try await act(.approve) { try await self.request(Methods.SessionClearNeed.self, .init(items: items, undo: undo ? true : nil)) }
    }

    /// Clear a needs-you item himself (`batch.clearNeed`, the board's Dismiss); the answer lands as the batch's state.
    public func clearNeed(_ masterId: String, id: String) async throws {
        let state = try await acting(.operate) { try await self.request(Methods.BatchClearNeed.self, .init(masterId: masterId, id: id)) }
        publishBatch(state)
    }

    /// Bring existing root threads into the batch; refusals come back with their reasons.
    @discardableResult
    public func adoptIntoBatch(_ masterId: String, _ sessionIds: [String]) async throws -> BatchAdoptResult {
        let result = try await acting(.operate) { try await self.request(Methods.BatchAdopt.self, .init(masterId: masterId, sessionIds: sessionIds)) }
        publishBatch(result.state)
        return result
    }

    /// Archive the batch's done children, or every one (the live ones stopped first); the master stays. The host's
    /// own at-press eligibility decides what leaves (round 13 withdrew the confirmed-ids field: an older hop would
    /// silently drop it). A BATCH ARCHIVE NEVER DELETES ANYTHING (I R15): a thread's resources are removed only from
    /// its Resources, by name.
    @discardableResult
    public func archiveBatch(_ masterId: String, which: BoardActions.Which) async throws -> SessionBatchResult {
        // No cleanup rides this request (I R15): a batch archive never deletes anything, on any host.
        try await acting(.operate) { try await self.request(Methods.BatchArchive.self, .init(masterId: masterId, which: which.wire, removeResources: nil)) }
    }

    /// Archive done's eligibility as the host answers now (`batch.done`): a member he archived by hand on its host is
    /// read at the press, never trusted from the cache. Throws on a host that does not offer it; the caller keeps the
    /// list he saw.
    public func batchDone(_ masterId: String) async throws -> [String] {
        try await request(Methods.BatchDone.self, .init(masterId: masterId)).done
    }

    /// The fleet switches over a set of root threads (`session.batch`): every id answered.
    @discardableResult
    public func sessionBatch(_ action: Methods.SessionBatch.Params.Action, ids: [String]) async throws -> SessionBatchResult {
        try await acting(.operate) { try await self.request(Methods.SessionBatch.self, .init(action: action, ids: ids)) }
    }

    /// Remove from queue on one thread (`session.batch`'s `unqueue`, as the board's selection sends it): the host takes
    /// it out only while it still waits with no start claimed. One that started meanwhile is left running, and the
    /// host's words for that are thrown; so is a host too old to know the action, which stops nothing.
    public func unqueue(_ sessionId: String) async throws {
        let result: SessionBatchResult
        do {
            result = try await sessionBatch(.unqueue, ids: [sessionId])
        } catch ActionError.refused(let message, let forbidden) {
            throw ActionError.refused(message: ThreadBatch.unqueueWords(message), forbidden: forbidden)
        }
        if let failed = result.failed.first(where: { $0.sessionId == sessionId }) {
            throw ActionError.refused(message: ThreadBatch.unqueueWords(failed.error), forbidden: false)
        }
    }

    /// Pin a root thread as a master, or unpin it; any key that steers threads (operate). The meta push says the rest.
    public func setMaster(_ sessionId: String, _ master: Bool) async throws {
        try await act(.operate) { try await self.request(Methods.SessionSetMaster.self, .init(sessionId: sessionId, master: master)) }
    }

    /// New master from this…: what the host suggests for the master that follows this one (`session.successorPlan`).
    public func successorPlan(_ masterId: String) async throws -> SuccessorPlan {
        try await acting(.read) { try await self.request(Methods.SessionSuccessorPlan.self, .init(sessionId: masterId)) }
    }

    /// Start the successor (`session.create { master, successor, firstMessage }`, operate), its meta adopted so its
    /// screen can open before the `sessions` push.
    public func createSuccessor(_ params: Methods.SessionCreate.Params) async throws -> SessionMeta {
        let meta = try await acting(.operate) { try await self.request(Methods.SessionCreate.self, params) }
        adopt(meta)
        return meta
    }

    /// The host's catalog, fetched once per session and kept; `refresh` asks the host to re-probe.
    public func loadCatalog(refresh: Bool = false) async -> Catalog? {
        if let catalog, !refresh { return catalog }
        guard let fetched = try? await request(Methods.CatalogGet.self, .init(refresh: refresh ? true : nil)) else { return catalog }
        catalog = fetched
        return fetched
    }

    private func acting<T>(_ capability: Capability, _ body: () async throws -> T) async throws -> T {
        if let block = block(needs: capability) { throw ActionError.blocked(block) }
        do {
            return try await body()
        } catch {
            throw ActionError.wrap(error)
        }
    }

    private func act(_ capability: Capability, _ body: () async throws -> Void) async throws {
        if let block = block(needs: capability) { throw ActionError.blocked(block) }
        do {
            try await body()
        } catch {
            throw ActionError.wrap(error)
        }
    }
}
