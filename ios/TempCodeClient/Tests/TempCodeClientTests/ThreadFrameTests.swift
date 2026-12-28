import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// A thread whose fold holds `rows`, for the phase and dot rules.
private func thread(_ events: [AgentEvent]) -> ThreadState {
    var state = ThreadState()
    state.fold = ThreadFold.fold(rows(events))
    return state
}

private let pendingApproval: [AgentEvent] = [
    user("go"),
    .approvalRequest(ApprovalRequestEvent(requestId: "p1", toolName: "Bash", title: "rm -rf build"))
]

@Suite struct ThreadKindTests {
    @Test("nil is a chat; a child is a subagent whatever its type; a master root is a master") func nilIsAChatAChildIsASubagentWhateverItsTypeAMasterRootIsAMaster() {
        #expect(ThreadKind(nil) == .chat)
        #expect(ThreadKind(meta("c", parentId: "p", threadType: .implementation)) == .subagent)
        #expect(ThreadKind(meta("m", threadType: .implementation, isMaster: true)) == .master)
        #expect(ThreadKind(meta("c", parentId: "p", isMaster: true)) == .subagent)
    }

    @Test("each type is its kind", arguments: [
        (ThreadType.chat, ThreadKind.chat), (.planning, .planning), (.projectPlan, .projectPlan),
        (.implementation, .implementation), (.orchestration, .orchestration), (.research, .research),
        (.prototype, .prototype), (.unknown("debate"), .other("debate"))
    ])
    func eachTypeIsItsKind(type: ThreadType, kind: ThreadKind) {
        #expect(ThreadKind(meta("t", threadType: type)) == kind)
    }

    @Test("a root with no type is a chat") func aRootWithNoTypeIsAChat() {
        #expect(ThreadKind(meta("t")) == .chat)
    }
}

@Suite struct ThreadSegmentTests {
    @Test("every kind lists its segments with the hero first") func everyKindListsItsSegmentsWithTheHeroFirst() {
        #expect(ThreadSegment.segments(for: .implementation) == [.board, .chat])
        #expect(ThreadSegment.segments(for: .planning) == [.plan, .chat])
        #expect(ThreadSegment.segments(for: .projectPlan) == [.plan, .chat])
        #expect(ThreadSegment.segments(for: .orchestration) == [.fleet, .log])
        #expect(ThreadSegment.segments(for: .research) == [.sources, .chat])
        #expect(ThreadSegment.segments(for: .master) == [.board, .chat])
        #expect(ThreadSegment.segments(for: .prototype) == [.looks, .chat])
        #expect(ThreadSegment.segments(for: .chat) == [.chat])
        #expect(ThreadSegment.segments(for: .subagent) == [.chat])
        #expect(ThreadSegment.segments(for: .other("debate")) == [.chat])
    }

    @Test("titles and ids") func titlesAndIds() {
        #expect(ThreadSegment.allCases.map(\.title) == ["Board", "Chat", "Plan", "Fleet", "Log", "Sources", "Looks", "Item"])
        #expect(ThreadSegment.sources.id == "sources")
        #expect(ThreadSegment.item.id == "item")
    }
}

@Suite struct ThreadPhaseTests {
    private func phase(_ type: ThreadType?, status: SessionStatus = .idle, events: [AgentEvent] = [], document: String? = nil) -> ThreadPhase {
        ThreadPhase(session: meta("t", status: status, threadType: type), thread: thread(events), document: document)
    }

    @Test("implementation is the board once it has one") func implementationIsTheBoardOnceItHasOne() {
        let segments: [ThreadSegment] = [.board, .chat]
        #expect(phase(.implementation).defaultSegment(in: segments) == .chat)
        let withTodos = phase(.implementation, events: [user("go"), todoWrite("t1", [("Write it", "in_progress")])])
        #expect(withTodos.hasBoard)
        #expect(withTodos.defaultSegment(in: segments) == .board)
    }

    @Test("planning is the plan once the file has content; a project plan the same") func planningIsThePlanOnceTheFileHasContentAProjectPlanTheSame() {
        let segments: [ThreadSegment] = [.plan, .chat]
        #expect(phase(.planning).defaultSegment(in: segments) == .chat)
        #expect(phase(.planning, document: "  \n").defaultSegment(in: segments) == .chat)
        #expect(phase(.planning, document: "# Plan").defaultSegment(in: segments) == .plan)
        #expect(phase(.projectPlan, document: "# Project").defaultSegment(in: segments) == .plan)
    }

    @Test("a prototype is its looks once it has one, its chat before") func prototypeIsItsLooksOnceItHasOne() {
        let segments: [ThreadSegment] = [.looks, .chat]
        #expect(phase(.prototype).defaultSegment(in: segments) == .chat)
        let shown = ThreadPhase(session: meta("t", threadType: .prototype), thread: thread([]), document: nil, hasLooks: true)
        #expect(shown.defaultSegment(in: segments) == .looks)
        #expect(SegmentRules.segment(chosen: .chat, in: segments, phase: shown) == .chat)
        #expect(ThreadSegment.looks.title == "Looks")
    }

    @Test("orchestration is the fleet once agents exist") func orchestrationIsTheFleetOnceAgentsExist() {
        let segments: [ThreadSegment] = [.fleet, .log]
        #expect(phase(.orchestration).defaultSegment(in: segments) == .log)
        let spawned = phase(.orchestration, events: [user("go"), .agentSpawned(AgentSpawnedEvent(childSessionId: "c1"))])
        #expect(spawned.hasAgents)
        #expect(spawned.defaultSegment(in: segments) == .fleet)
    }

    @Test("research is the sources once anything landed: a source, an angle or report text") func researchIsTheSourcesOnceAnythingLanded() {
        let segments: [ThreadSegment] = [.sources, .chat]
        let bare = phase(.research)
        #expect(!bare.hasSources)
        #expect(bare.defaultSegment(in: segments) == .chat)
        #expect(phase(.research, document: "# Report\n\nIn progress.").defaultSegment(in: segments) == .sources)
        #expect(phase(.research, events: [user("go"), .agentSpawned(AgentSpawnedEvent(childSessionId: "a1"))]).hasSources)
        #expect(phase(.research, events: [user("go"), .researchSource(ResearchSourceEvent(callId: "r1", query: "bun sqlite", agentId: "a1", agentLabel: "Explorer 1"))]).defaultSegment(in: segments) == .sources)
        let complete = phase(.research, document: "---\nstatus: complete\n---\n# Report")
        #expect(complete.reportComplete)
        #expect(complete.defaultSegment(in: segments) == .sources)
    }

    @Test("a chat and a master take the first segment; running reads running and starting") func aChatAndAMasterTakeTheFirstSegmentRunningReadsRunningAndStarting() {
        #expect(phase(.chat).defaultSegment(in: [.chat]) == .chat)
        #expect(ThreadPhase(session: meta("m", threadType: .chat, isMaster: true), thread: ThreadState(), document: nil).defaultSegment(in: [.chat]) == .chat)
        // A master opens on its board, whatever its type, from the first open.
        #expect(ThreadPhase(session: meta("m", threadType: .chat, isMaster: true), thread: ThreadState(), document: nil).defaultSegment(in: [.board, .chat]) == .board)
        #expect(phase(.chat, status: .running).running)
        #expect(phase(.chat, status: .starting).running)
        #expect(!phase(.chat, status: .watching).running)
    }

    @Test("a waiting planning thread with a question forces the chat") func aWaitingPlanningThreadWithAQuestionForcesTheChat() {
        let waiting = phase(.planning, status: .waiting, events: pendingApproval)
        #expect(waiting.undecidedSeq == 2)
        #expect(waiting.questionForcesChat)
        #expect(!phase(.planning, status: .waiting).questionForcesChat)
        #expect(!phase(.implementation, status: .waiting, events: pendingApproval).questionForcesChat)
    }
}

@Suite struct FrameFactsTests {
    @Test func `the tracker names the newest undecided row at every step, as a whole walk does`() {
        let events: [AgentEvent] = [
            user("go"),
            call("a1", "Read"), result("a1"),
            .approvalRequest(ApprovalRequestEvent(requestId: "p1", toolName: "Bash", title: "rm -rf build")),
            answer("meanwhile", msgId: "m1"),
            .approvalRequest(ApprovalRequestEvent(requestId: "p2", toolName: "Bash", title: "make")),
            .approvalResolved(ApprovalResolvedEvent(requestId: "p2", allow: true, auto: nil)),
            .error(ErrorEvent(message: "The turn failed")),
            .errorsCleared(ErrorsClearedEvent()),
            .approvalResolved(ApprovalResolvedEvent(requestId: "p1", allow: false, auto: nil)),
            user("again"), answer("done", msgId: "m2"),
        ]
        var fold = ThreadFold()
        var tracker = UndecidedTracker()
        var seen: [Int?] = []
        for row in rows(events) {
            fold.apply(row)
            let whole = fold.items.last { $0.item.needsUser }?.seq
            #expect(tracker.seq(in: fold) == whole, "after seq \(row.seq)")
            seen.append(whole)
        }
        // The second request is the newest while it waits; decided, the first is again; then none.
        #expect(seen[3] == 4 && seen[5] == 6 && seen[6] == 4 && seen[9] == nil && seen[11] == nil)
        // A fold made whole is another fold: it is read whole, once.
        let again = ThreadFold.fold(rows(Array(events.prefix(6))))
        #expect(tracker.seq(in: again) == 6)
        #expect(tracker.seq(in: again) == 6)
        // And one tracker asked only now and then still answers as the whole walk does.
        var lazy = UndecidedTracker()
        var grown = ThreadFold()
        for (offset, row) in rows(events).enumerated() {
            grown.apply(row)
            if offset % 3 == 2 { #expect(lazy.seq(in: grown) == grown.items.last { $0.item.needsUser }?.seq, "after seq \(row.seq)") }
        }
    }

    @Test func `the facts are the board's and move only with them`() {
        var state = ThreadState()
        state.fold = ThreadFold.fold(rows([user("go"), todoWrite("t1", [("Write it", "in_progress"), ("Test it", "pending")])]))
        let facts = FrameFacts(state)
        #expect(facts.hasBoard && !facts.hasAgents && !facts.hasSources && facts.undecidedSeq == nil)
        #expect(facts.todoLabels == ["Write it", "Test it"])
        #expect(FrameFacts(ThreadState()) == FrameFacts())
        // A phase from the facts is the phase from the thread.
        let session = meta("t", status: .running, threadType: .implementation)
        #expect(ThreadPhase(session: session, facts: facts, document: nil) == ThreadPhase(session: session, thread: state, document: nil))
        var waiting = ThreadState()
        waiting.fold = ThreadFold.fold(rows(pendingApproval))
        let planning = meta("t", status: .waiting, threadType: .planning)
        #expect(ThreadPhase(session: planning, facts: FrameFacts(waiting), document: "# Plan") == ThreadPhase(session: planning, thread: waiting, document: "# Plan"))
        // Prose landing changes none of them.
        var more = state
        more.fold.apply(EventRow(sessionId: "s", seq: 3, ts: 3_000, event: answer("Working on it")))
        #expect(FrameFacts(more) == facts)
    }
}

@Suite struct SegmentRulesTests {
    private func phase(_ type: ThreadType, status: SessionStatus = .idle, events: [AgentEvent] = [], document: String? = nil) -> ThreadPhase {
        ThreadPhase(session: meta("t", status: status, threadType: type), thread: thread(events), document: document)
    }

    @Test("the forced chat wins over a remembered plan; a choice the kind lacks falls to the default") func theForcedChatWinsOverARememberedPlanAChoiceTheKindLacksFallsToTheDefault() {
        let forced = phase(.planning, status: .waiting, events: pendingApproval, document: "# Plan")
        #expect(SegmentRules.segment(chosen: .plan, in: [.plan, .chat], phase: forced) == .chat)
        let plan = phase(.planning, document: "# Plan")
        #expect(SegmentRules.segment(chosen: .chat, in: [.plan, .chat], phase: plan) == .chat)
        #expect(SegmentRules.segment(chosen: .board, in: [.plan, .chat], phase: plan) == .plan)
        #expect(SegmentRules.segment(chosen: nil, in: [.plan, .chat], phase: plan) == .plan)
    }

    @Test("the dot marks an unseen undecided card on the inactive transcript") func theDotMarksAnUnseenUndecidedCardOnTheInactiveTranscript() {
        let segments: [ThreadSegment] = [.plan, .chat]
        let waiting = phase(.research, status: .waiting, events: pendingApproval)
        #expect(SegmentRules.dot(in: segments, phase: waiting, shown: .plan, seen: [:]) == .chat)
        #expect(SegmentRules.dot(in: segments, phase: waiting, shown: .plan, seen: [.chat: 1]) == .chat)
        #expect(SegmentRules.dot(in: segments, phase: waiting, shown: .plan, seen: [.chat: 2]) == nil)
        #expect(SegmentRules.dot(in: segments, phase: waiting, shown: .chat, seen: [:]) == nil)
        #expect(SegmentRules.dot(in: [.board, .chat], phase: waiting, shown: .board, seen: [:]) == nil)
        #expect(SegmentRules.dot(in: [.fleet, .log], phase: waiting, shown: .fleet, seen: [:]) == .log)
        #expect(SegmentRules.dot(in: segments, phase: phase(.research), shown: .plan, seen: [:]) == nil)
        // Two-pane: both segments are on screen, so no dot, whatever is unseen.
        #expect(SegmentRules.dot(in: segments, phase: waiting, shown: .plan, seen: [:], mode: .twoPane) == nil)
        #expect(SegmentRules.dot(in: [.fleet, .log], phase: waiting, shown: .fleet, seen: [:], mode: .twoPane) == nil)
        #expect(SegmentRules.dot(in: segments, phase: waiting, shown: .plan, seen: [:], mode: .pager) == .chat)
    }

    @Test("weight follows the pill and clamps at the ends") func weightFollowsThePillAndClampsAtTheEnds() {
        #expect(SegmentRules.weight(of: 0, progress: 0, count: 2) == 1)
        #expect(SegmentRules.weight(of: 1, progress: 0, count: 2) == 0)
        #expect(SegmentRules.weight(of: 0, progress: 0.5, count: 2) == 0.5)
        #expect(SegmentRules.weight(of: 1, progress: 0.5, count: 2) == 0.5)
        #expect(SegmentRules.weight(of: 1, progress: 1, count: 2) == 1)
        #expect(SegmentRules.weight(of: 0, progress: -0.2, count: 2) == 1)
        #expect(SegmentRules.weight(of: 1, progress: 1.4, count: 2) == 1)
        #expect(SegmentRules.weight(of: 0, progress: 1.4, count: 2) == 0)
        #expect(SegmentRules.weight(of: 1, progress: 1.25, count: 3) == 0.75)
        #expect(SegmentRules.weight(of: 2, progress: 1.25, count: 3) == 0.25)
        #expect(SegmentRules.weight(of: 0, progress: 1.25, count: 3) == 0)
    }

    @Test("the pill rect is a count-th of the inset width at the clamped offset") func thePillRectIsACountThOfTheInsetWidthAtTheClampedOffset() {
        let size = CGSize(width: 204, height: 32)
        let at0 = SegmentRules.pillRect(progress: 0, count: 2, size: size, inset: 2)
        #expect(at0 == CGRect(x: 2, y: 2, width: 100, height: 28))
        #expect(SegmentRules.pillRect(progress: 0.5, count: 2, size: size, inset: 2).minX == 52)
        #expect(SegmentRules.pillRect(progress: 1, count: 2, size: size, inset: 2).minX == 102)
        #expect(SegmentRules.pillRect(progress: -0.2, count: 2, size: size, inset: 2).minX == 2)
        #expect(SegmentRules.pillRect(progress: 1.4, count: 2, size: size, inset: 2).minX == 102)
        let three = SegmentRules.pillRect(progress: 1.25, count: 3, size: CGSize(width: 304, height: 32), inset: 2)
        #expect(three.width == 100)
        #expect(three.minX == 127)
    }

    @Test("the agents button shows with children and no fleet segment") func theAgentsButtonShowsWithChildrenAndNoFleetSegment() {
        #expect(!SegmentRules.showsAgents(children: 0, segments: [.chat]))
        #expect(!SegmentRules.showsAgents(children: 3, segments: [.fleet, .log]))
        #expect(SegmentRules.showsAgents(children: 1, segments: [.chat]))
        #expect(SegmentRules.showsAgents(children: 2, segments: [.board, .chat]))
    }
}

@Suite struct ThreadHeaderLineTests {
    private typealias Line = ThreadHeaderLine
    /// The type, then the account part a routed (Claude) thread always carries.
    private let identity: [Line.Part] = [.type(.implementation)]
    private let type: [Line.Part] = [.type(.implementation), .account(nil)]

    private func line(_ status: SessionStatus, host: String? = nil, parentId: String? = nil, isMaster: Bool? = nil, activity: String? = nil, busySince: Int? = 500, frozen: Int? = nil, live: Bool? = nil) -> Line {
        Line(session: meta("t", parentId: parentId, status: status, updatedAt: 900, frozenActiveElapsed: frozen, activity: activity, agentType: .reviewer, threadType: .implementation, isMaster: isMaster, busySince: busySince, treeHasLiveWork: live), hostName: host)
    }

    @Test("the mark and the parts by status", arguments: [SessionStatus.starting, .idle, .running, .waiting, .watching, .paused, .stopped, .queued, .error, .done, .unknown("odd")])
    func theMarkAndThePartsByStatus(status: SessionStatus) {
        let line = self.line(status, frozen: 4_000)
        switch status {
        case .running, .starting:
            #expect(line.mark == .spinner)
            #expect(line.parts == type)
        case .watching:
            #expect(line.mark == .dot(.info))
            #expect(line.parts == type)
        case .waiting:
            #expect(line.mark == .dot(.warning))
            #expect(line.parts == type)
        case .error:
            #expect(line.mark == .dot(.destructive))
            #expect(line.parts == type)
        case .paused:
            #expect(line.mark == .paused)
            #expect(line.parts == type, "the frozen time is the slot's")
        case .queued:
            #expect(line.mark == .dot(.tertiary))
            #expect(line.parts == [.words("Queued")])
        case .stopped:
            #expect(line.mark == .stopped)
            #expect(line.parts == [.words("Stopped", detail: "The harness is gone")])
        case .idle, .done, .unknown:
            #expect(line.mark == .empty)
            #expect(line.parts == type)
        }
    }

    @Test("one clock and one model: the line moves with neither the time nor the model", arguments: [SessionStatus.starting, .running, .watching, .waiting, .paused, .idle])
    func oneClockOneModel(status: SessionStatus) {
        for parentId in [nil, "p"] as [String?] {
            let early = line(status, parentId: parentId, busySince: 500, frozen: 4_000)
            let late = line(status, parentId: parentId, busySince: 90_000, frozen: 61_000)
            #expect(early == late, "the slot is the one clock")
            let other = meta("t", parentId: parentId, status: status, updatedAt: 900, agentType: .reviewer, model: "claude-opus-5-5", threadType: .implementation)
            let same = meta("t", parentId: parentId, status: status, updatedAt: 900, agentType: .reviewer, threadType: .implementation)
            #expect(Line(session: other, hostName: nil) == Line(session: same, hostName: nil), "the composer's row names the model")
        }
    }

    @Test("the host leads only when given, and withoutHost drops it") func theHostLeadsOnlyWhenGivenAndWithouthostDropsIt() {
        let with = line(.running, host: "box")
        #expect(with.parts == [.host("box")] + type)
        #expect(with.withoutHost == type)
        #expect(line(.running).parts.first == .type(.implementation))
        #expect(with.compact == identity)
    }

    @Test("inside the shell there is no subtitle; a bare thread and a subagent keep theirs") func insideTheShellThereIsNoSubtitle() {
        for status in [SessionStatus.running, .waiting, .idle, .paused, .queued] {
            let session = meta("t", status: status, updatedAt: 900)
            #expect(Line.subtitle(session: session, hostName: "box", inShell: true) == nil)
            #expect(Line.subtitle(session: session, hostName: "box", inShell: false) == Line(session: session, hostName: "box"))
        }
        let child = meta("c", parentId: "t", status: .running, updatedAt: 900)
        #expect(Line.subtitle(session: child, hostName: nil, inShell: false) != nil)
    }

    @Test("compact height has no words under the title, whatever the status") func compactHeightHasNoWordsUnderTheTitle() {
        for status in [SessionStatus.running, .idle, .queued, .stopped, .paused, .waiting] {
            #expect(line(status, host: "box", frozen: 4_000).compactHeight.isEmpty)
        }
        #expect(line(.running, host: "box").mark == .spinner, "the mark still says the state")
    }

    @Test("compact is the words alone for queued and stopped") func compactIsTheWordsAloneForQueuedAndStopped() {
        #expect(line(.queued, host: "box", activity: "Queued · waiting for Add the billing export").compact == [.words("Queued")])
        #expect(line(.stopped, host: "box").compact == [.words("Stopped")])
    }

    @Test("a running turn's phase is the working line's, never the header's") func aRunningTurnsPhaseIsTheWorkingLines() {
        let limited = line(.running, host: "box", activity: "Rate limited · retry 3 in 32 s")
        #expect(limited.parts == [.host("box")] + type)
        #expect(line(.running, activity: "Waiting for the provider, 25 s").parts == type)
        #expect(line(.starting, activity: "Starting the CLI").parts == type)
        #expect(line(.idle, activity: "Initializing").parts == type, "a settled thread has no phase")
    }

    @Test("queued takes the host's reason as its detail when the activity starts with Queued") func queuedTakesTheHostSActivityLineWhenItStartsWithQueued() {
        #expect(line(.queued, activity: "Queued · waiting for Add the billing export (paused)").parts == [.words("Queued", detail: "Waiting for Add the billing export (paused)")])
        #expect(line(.queued, activity: "Reading files").parts == [.words("Queued")])
        #expect(line(.queued, host: "box", activity: "Queued · waiting for X").parts == [.host("box"), .words("Queued", detail: "Waiting for X")])
    }

    @Test("a subagent names its role; a master says so before its type") func aSubagentNamesItsRoleAMasterSaysSoBeforeItsType() {
        #expect(line(.idle, parentId: "p").parts == [.agent(.reviewer), .account(nil)])
        #expect(line(.idle, parentId: "p", isMaster: true).parts.first == .agent(.reviewer))
        #expect(line(.idle, isMaster: true).parts == [.master] + type)
        #expect(line(.idle, host: "box", isMaster: true).parts == [.host("box"), .master] + type)
    }

    @Test("an idle root whose subagents still work shows the spinner") func anIdleRootWhoseSubagentsStillWorkShowsTheSpinner() {
        let tree = line(.idle, live: true)
        #expect(tree.mark == .spinner)
        #expect(tree.parts == type)
        #expect(line(.done, live: false).mark == .empty)
    }

    @Test("a root with no type reads as a chat") func aRootWithNoTypeReadsAsAChat() {
        let chat = Line(session: meta("t", status: .idle), hostName: nil)
        #expect(chat.parts == [.type(.chat), .account(nil)])
    }

    @Test("the account part follows the type for a routed provider and names the thread's account") func theAccountPartFollowsTheType() {
        let routed = Line(session: meta("t", status: .idle, account: "work@example.com"), hostName: nil)
        #expect(routed.parts == [.type(.chat), .account("work@example.com")])
        #expect(routed.compact == [.type(.chat)])
        let cursor = Line(session: meta("t", status: .idle, provider: .cursor), hostName: nil)
        #expect(cursor.parts == [.type(.chat)])
    }
}

@Suite struct ThreadMenuTests {
    @Test func `inside the shell a routed thread's account is Account… after Rename; bare, the chip keeps it`() {
        #expect(ThreadMenuItem.items(root: true, inShell: true, routed: true) == [.rename, .account, .move, .pin, .master, .fleet, .resources, .archive])
        #expect(ThreadMenuItem.items(root: true, inShell: false, routed: true) == [.rename, .move, .pin, .master, .fleet, .resources, .archive])
        #expect(ThreadMenuItem.items(root: true, inShell: true, routed: false) == [.rename, .move, .pin, .master, .fleet, .resources, .archive])
        #expect(ThreadMenuItem.items(root: false, inShell: false, routed: true) == [.rename, .move])
    }

    @Test func `where the thread's things have a sheet of their own the menu leaves Resources to it`() {
        #expect(ThreadMenuItem.items(root: true, inShell: true, routed: true, sheeted: true) == [.rename, .account, .move, .pin, .master, .fleet, .archive])
    }
}

/// A session with the fields the screen's facts read, and two a working turn churns.
private func session(_ id: String = "t", parentId: String? = nil, projectId: String? = nil, type: ThreadType? = nil, planPath: String? = nil, status: SessionStatus = .idle,
                     activity: String? = nil, title: String = "", isMaster: Bool? = nil, scope: SessionScope? = nil, updatedAt: Int = 1) -> SessionMeta {
    SessionMeta(id: id, parentId: parentId, projectId: projectId, workspaceId: nil, threadType: type, planPath: planPath, provider: .claude, model: "m", reasoning: .low, agentType: .implementer, title: title, cwd: "/r", status: status, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, activity: activity, isMaster: isMaster, scope: scope, createdAt: 1, updatedAt: updatedAt)
}

@Suite struct SessionFactsTests {
    @Test func `the facts are what frames the screen: the kind, the scope, the status, the plan's file, the root and the project`() {
        let facts = SessionFacts(session(projectId: "p1", type: .planning, planPath: "/r/plan.md", status: .running, scope: .work))
        #expect(facts.exists && facts.kind == .planning && facts.work && facts.status == .running)
        #expect(facts.planPath == "/r/plan.md" && facts.root && facts.projectId == "p1")
        #expect(SessionFacts(session(parentId: "p")).kind == .subagent)
        #expect(!SessionFacts(session(parentId: "p")).root)
        #expect(SessionFacts(session(type: .chat, isMaster: true)).kind == .master)
        #expect(!SessionFacts(session(scope: .code)).work)
    }

    @Test func `a thread the host has not named is a chat that does not exist yet, as an empty set of facts is`() {
        #expect(SessionFacts(nil) == SessionFacts())
        #expect(!SessionFacts(nil).exists && SessionFacts(nil).kind == .chat && SessionFacts(nil).root && SessionFacts(nil).status == nil)
        #expect(SessionFacts(session()) != SessionFacts(nil))
    }

    @Test func `what a working turn churns moves none of them`() {
        let quiet = SessionFacts(session(type: .implementation, status: .running))
        #expect(SessionFacts(session(type: .implementation, status: .running, activity: "Reading files", title: "Ship it", updatedAt: 9_000)) == quiet)
        // Each fact that does frame the screen moves them.
        #expect(SessionFacts(session(type: .implementation, status: .waiting)) != quiet)
        #expect(SessionFacts(session(type: .research, status: .running)) != quiet)
        #expect(SessionFacts(session(type: .implementation, planPath: "/r/report.md", status: .running)) != quiet)
        #expect(SessionFacts(session(type: .implementation, status: .running, scope: .work)) != quiet)
    }
}

@Suite struct DocumentFactsTests {
    @Test func `the file's facts are its words and a complete report`() {
        #expect(DocumentFacts(nil) == DocumentFacts())
        #expect(!DocumentFacts("  \n").hasContent && !DocumentFacts("  \n").reportComplete)
        #expect(DocumentFacts("# Plan").hasContent && !DocumentFacts("# Plan").reportComplete)
        #expect(DocumentFacts("---\nstatus: complete\n---\n# Report").reportComplete)
    }

    @Test func `a phase from the facts is the phase from the session and the file`() {
        var waiting = ThreadState()
        waiting.fold = ThreadFold.fold(rows(pendingApproval))
        let frame = FrameFacts(waiting)
        for document in [nil, "", "# Plan", "---\nstatus: complete\n---\n# Report"] as [String?] {
            for meta in [nil, session(type: .planning, status: .waiting), session(type: .research, status: .running), session(parentId: "p"), session(type: .chat, isMaster: true)] as [SessionMeta?] {
                let facts = SessionFacts(meta)
                let narrow = ThreadPhase(kind: facts.kind, status: facts.status, facts: frame, document: DocumentFacts(document), hasLooks: true)
                #expect(narrow == ThreadPhase(session: meta, facts: frame, document: document, hasLooks: true))
            }
        }
    }
}

@Suite struct SegmentDotTests {
    private func frame(_ segments: [ThreadSegment] = [.plan, .chat], card: Int? = 2, shown: ThreadSegment = .plan, mode: ThreadLayoutMode = .pager) -> SegmentDot.Frame {
        SegmentDot.Frame(segments: segments, undecidedSeq: card, shown: shown, mode: mode)
    }

    @Test func `no dot before the first frame; then the inactive transcript's unseen card carries it`() {
        var dot = SegmentDot()
        #expect(dot.segment == nil)
        dot.saw(.chat, lastSeq: 1)
        #expect(dot.segment == nil)
        dot.place(frame())
        #expect(dot.segment == .chat)
    }

    @Test func `seeing the card, showing its segment, two panes or a board each take the dot away`() {
        var dot = SegmentDot()
        dot.place(frame())
        dot.saw(.plan, lastSeq: 2)
        #expect(dot.segment == .chat, "seen on the plan is not seen on the chat")
        dot.saw(.chat, lastSeq: 2)
        #expect(dot.segment == nil)
        dot.place(frame(card: 5))
        #expect(dot.segment == .chat, "a newer card")
        dot.place(frame(card: 5, shown: .chat))
        #expect(dot.segment == nil)
        dot.place(frame(card: 5, mode: .twoPane))
        #expect(dot.segment == nil)
        dot.place(frame([.board, .chat], card: 5, shown: .board))
        #expect(dot.segment == nil)
        dot.place(frame([.fleet, .log], card: 5, shown: .fleet))
        #expect(dot.segment == .log)
        dot.place(frame(card: nil))
        #expect(dot.segment == nil)
    }

    @Test func `the kept dot is the rule's answer at every step`() {
        var dot = SegmentDot()
        var seen: [ThreadSegment: Int] = [:]
        let segments: [ThreadSegment] = [.sources, .chat]
        for (card, shown, saw) in [(nil, ThreadSegment.sources, 1), (3, .sources, 2), (3, .chat, 3), (3, .sources, 3), (7, .sources, 6), (7, .sources, 7)] as [(Int?, ThreadSegment, Int)] {
            dot.place(frame(segments, card: card, shown: shown))
            dot.saw(shown, lastSeq: saw)
            seen[shown] = saw
            #expect(dot.segment == SegmentRules.dot(in: segments, undecidedSeq: card, shown: shown, seen: seen))
        }
    }
}

@Suite struct PagerPagesTests {
    @Test func `the two facts answer as the pose's rules do at every offset, for every page shown`() {
        // -0.5 to 2.5 pages in steps of a two-hundredth: past both ends, through both hairs.
        for step in -100...500 {
            let progress = Double(step) / 200
            let inView = PagerPages.inView(progress: progress)
            let rest = PagerPages.atRest(progress: progress)
            for shown in [nil, 0, 1, 2] as [Int?] {
                for page in 0...2 {
                    #expect(PagerPages.onScreen(page, shown: shown, inView: inView) == ThreadPose.pageInView(page, shown: shown, progress: progress), "page \(page), shown \(String(describing: shown)), at \(progress)")
                    #expect(PagerPages.atRest(page, shown: shown, inView: inView, rest: rest) == ThreadPose.pageAtRest(page, shown: shown, progress: progress), "page \(page), shown \(String(describing: shown)), at \(progress)")
                }
            }
        }
    }

    @Test func `before the first layout only the page shown is on screen, and it is at rest`() {
        for shown in [nil, 0, 1] as [Int?] {
            for page in 0...1 {
                #expect(PagerPages.onScreen(page, shown: shown, inView: []) == ThreadPose.pageInView(page, shown: shown, progress: nil))
                #expect(PagerPages.atRest(page, shown: shown, inView: [], rest: nil) == ThreadPose.pageAtRest(page, shown: shown, progress: nil))
            }
        }
    }

    @Test func `a swipe flips each fact twice and no more`() {
        // Board to Chat in sixtieths of a page: what the screen writes is each change of the two facts.
        var inView: [Set<Int>] = []
        var rest: [Int?] = []
        for frame in 0...60 {
            let progress = Double(frame) / 60
            if inView.last != PagerPages.inView(progress: progress) { inView.append(PagerPages.inView(progress: progress)) }
            let now = PagerPages.atRest(progress: progress)
            if rest.isEmpty || rest.last! != now { rest.append(now) }
        }
        #expect(inView == [[0], [0, 1], [1]])
        #expect(rest == [0, nil, 1])
    }

    @Test func `an offset that is no number, or past every page, is no page`() {
        #expect(PagerPages.inView(progress: .nan).isEmpty && PagerPages.atRest(progress: .infinity) == nil)
        #expect(PagerPages.inView(progress: 1e12).isEmpty && PagerPages.atRest(progress: -1e12) == nil)
        #expect(PagerPages.inView(progress: -0.3) == [0] && PagerPages.atRest(progress: -0.3) == nil)
        #expect(PagerPages.atRest(progress: -0.004) == 0)
    }
}

@Suite struct LandingChoiceTests {
    @Test func `a screen opened on a row chooses the chat once; a later change of the list chooses nothing`() {
        var landing = LandingChoice(landing: true)
        #expect(landing.take(in: [.board, .chat], known: true) == .chat)
        // A Work item opens, the window crosses the desk's width: his own choice stands.
        #expect(landing.take(in: [.item, .chat], known: true) == nil)
        #expect(landing.take(in: [.board, .chat], known: true) == nil)
        #expect(!landing.pending)
    }

    @Test func `an orchestration's row is in its log`() {
        var landing = LandingChoice(landing: true)
        #expect(landing.take(in: [.fleet, .log], known: true) == .log)
        #expect(landing.take(in: [.log], known: true) == nil)
    }

    @Test func `before the host names the thread the list is a chat's, and the choice is asked again once it is known`() {
        var landing = LandingChoice(landing: true)
        #expect(landing.take(in: [.chat], known: false) == .chat)
        #expect(landing.pending)
        #expect(landing.take(in: [.fleet, .log], known: true) == .log)
        #expect(landing.take(in: [.fleet, .log], known: true) == nil)
    }

    @Test func `a screen opened at the bottom never chooses`() {
        var landing = LandingChoice(landing: false)
        #expect(landing.take(in: [.board, .chat], known: true) == nil)
        #expect(landing.take(in: [.chat], known: false) == nil)
    }
}

@Suite struct AccountPickTests {
    @Test("a held thread takes a pick only between turns, as the host does", arguments: [SessionStatus.starting, .idle, .running, .waiting, .watching, .paused, .stopped, .queued, .error, .done, .unknown("odd")])
    func aHeldThreadTakesAPickOnlyBetweenTurns(status: SessionStatus) {
        // sessions.ts `reroute`: LIVE_STATUSES less watching (starting, running, waiting) is refused.
        let refused: Set<SessionStatus> = [.starting, .running, .waiting]
        #expect(AccountPick.open(status: status) == !refused.contains(status))
    }
}

@Suite struct LineWindowTests {
    private let long = String(repeating: "abcdefghij", count: 10_000)

    @Test func `a line that fits the cap is drawn whole and shifted as it always was`() {
        let line = String(repeating: "x", count: LineWindow.whole)
        #expect(LineWindow.slice(line, offset: 37.5, width: 300, charWidth: 7.5) == LineWindow.Slice(text: line, shift: 37.5))
        #expect(LineWindow.slice("", offset: 0, width: 300, charWidth: 7.5) == LineWindow.Slice(text: "", shift: 0))
        #expect(LineWindow.slice(long, offset: 10, width: 300, charWidth: 0).text == long, "no column width, no cut")
    }

    @Test func `a minified line is cut to the columns in view and a margin, wherever the hunk is panned`() {
        let width: CGFloat = 300, cell: CGFloat = 7.5
        let most = Int((width / cell).rounded(.up)) + 2 * LineWindow.margin
        for offset in [0, 3, 7.5, 1_000, 74_999.5, 749_700, 750_000] as [CGFloat] {
            let slice = LineWindow.slice(long, offset: offset, width: width, charWidth: cell)
            #expect(slice.text.count <= most, "at \(offset)")
            // Where the slice starts in the line, by its shift: the columns it skipped.
            let skipped = Int(((offset - slice.shift) / cell).rounded())
            #expect(skipped >= 0 && CGFloat(skipped) * cell == offset - slice.shift)
            #expect(slice.text == String(long.dropFirst(skipped).prefix(slice.text.count)), "at \(offset)")
            // It covers the column in view: from the offset to the offset plus the width.
            #expect(slice.shift >= 0 && (slice.shift < CGFloat(LineWindow.margin + 1) * cell))
            let end = CGFloat(skipped + slice.text.count) * cell
            #expect(end >= min(offset + width, CGFloat(long.count) * cell), "at \(offset)")
        }
    }

    @Test func `a rubber band past either end draws what is there`() {
        let head = LineWindow.slice(long, offset: -40, width: 300, charWidth: 7.5)
        #expect(head.shift == -40 && head.text.hasPrefix("abcdefghij"))
        let tail = LineWindow.slice(long, offset: CGFloat(long.count) * 7.5 + 500, width: 300, charWidth: 7.5)
        #expect(tail.text.isEmpty)
    }

    @Test func `a column is counted as the hunk's reach counts it: a scalar past ASCII is two`() {
        let wide = String(repeating: "界", count: 2_000)
        let slice = LineWindow.slice(wide, offset: 750, width: 300, charWidth: 7.5)
        // 100 columns in less the margin is 84 columns, 42 wide scalars; 40 columns of width and two margins is 72 columns.
        #expect(slice.shift == CGFloat(LineWindow.margin) * 7.5)
        #expect(slice.text == String(repeating: "界", count: 36))
        #expect(slice.text.unicodeScalars.count * 2 == Int((300 / 7.5).rounded(.up)) + 2 * LineWindow.margin)
    }
}
