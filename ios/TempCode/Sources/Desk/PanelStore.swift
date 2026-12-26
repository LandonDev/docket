import Observation
import SwiftUI
import TempCodeClient
import TempCodeContract

// The desk panel's memory for the window (docs/IOS-DESIGN.md "iPad", "The panel"): the section he chose per
// thread (`PanelMemory`, saved), each thread's visit and its pick (`PanelVisits`, never saved), and which screen
// offers a panel (`PanelOffers`). One for the app's one window, `PanelStore.shared`, so RootView installs nothing.
// The store itself is not observed: each thread on screen has a `PanelSlot`, and a view reads its own slot alone.
// Nothing here is reached outside the desk.

@MainActor
final class PanelStore {
    static let shared = PanelStore()

    typealias Thread = PanelMemory.Thread

    private var slots: [Thread: PanelSlot] = [:]
    private var memory: PanelMemory
    private var visits = PanelVisits<Thread>()
    private var offers = PanelOffers()
    private var owners = 0
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        memory = PanelMemory(data: defaults.data(forKey: PanelMemory.key))
    }

    /// A fresh id for a screen that offers a panel.
    func owner() -> Int {
        owners &+= 1
        return owners
    }

    /// The thread's slot, made at the first ask with the section he last chose there.
    func slot(_ thread: Thread) -> PanelSlot {
        if let slot = slots[thread] { return slot }
        let slot = PanelSlot(chosen: memory.chosen(for: thread))
        slots[thread] = slot
        return slot
    }

    /// His press on a section's button, or a cue that opened one: his choice for the thread, kept. A visit's pick
    /// ends: from here the buttons show what he presses.
    func choose(_ section: PanelSection, for thread: Thread) {
        memory.choose(section, for: thread)
        defaults.set(memory.data(), forKey: PanelMemory.key)
        visits.chose(thread)
        let slot = slot(thread)
        if slot.chosen != section { slot.chosen = section }
        if slot.pick != nil { slot.pick = nil }
    }

    // MARK: - the visit

    func enter(_ thread: Thread) {
        visits.enter(thread)
    }

    /// A screen of the thread left; the last one ends the visit, and the slot lets go of what it kept.
    func leave(_ thread: Thread) {
        guard visits.leave(thread), let slot = slots.removeValue(forKey: thread) else { return }
        slot.shownThisVisit = false
        slot.pick = nil
    }

    /// The panel stood on screen for the thread: it stays for the visit.
    func markShown(_ thread: Thread) {
        visits.markShown(thread)
        let slot = slot(thread)
        if !slot.shownThisVisit, visits.shownThisVisit(thread) { slot.shownThisVisit = true }
    }

    /// His press opened the panel on a screen that offered none: Notes, for the visit.
    func openedOnNotes(_ thread: Thread) {
        visits.openedOnNotes(thread)
        let slot = slot(thread)
        if !slot.shownThisVisit { slot.shownThisVisit = true }
        if slot.pick != visits.pick(thread) { slot.pick = visits.pick(thread) }
    }

    /// A screen came in on a section of its own (an agent's detail on Agents), once, as it enters; not his choice.
    func seed(_ section: PanelSection, for thread: Thread) {
        visits.seed(section, for: thread)
        let slot = slot(thread)
        if slot.pick != visits.pick(thread) { slot.pick = visits.pick(thread) }
    }

    // MARK: - the offer

    /// A screen's answer for the window; returns what `DeskState.panelOffered` is now.
    func offer(_ owner: Int, _ offered: Bool) -> Bool {
        offers.offer(owner, offered)
        return offers.offered
    }

    func withdraw(_ owner: Int) -> Bool {
        offers.withdraw(owner)
        return offers.offered
    }
}

/// What one thread's panel shows while the thread is on screen.
@MainActor @Observable
final class PanelSlot {
    /// The thread's facts, from the screen's watch (`PanelWatch`), changed only when one of them moves.
    var facts = PanelFacts()
    /// The section he last chose for the thread.
    var chosen: PanelSection?
    var shownThisVisit = false
    /// The visit's pick (`PanelVisits`): Notes on a plain chat he opened it on, Agents as an agent's detail comes in.
    var pick: PanelSection?
    /// The files the thread changed, read when a read is due (`PanelChangesRead`) and when Changes is shown.
    var changes: [ThreadChanges.File] = []

    init(chosen: PanelSection?) {
        self.chosen = chosen
    }

    var sections: [PanelSection] { PanelSections.sections(for: facts, shownThisVisit: shownThisVisit) }

    /// The section on screen.
    var section: PanelSection? {
        PanelVisits<PanelStore.Thread>.section(pick: pick, chosen: chosen, facts: facts, shownThisVisit: shownThisVisit)
    }

    var drawn: Bool { PanelSections.drawn(facts: facts, shownThisVisit: shownThisVisit) }
}

extension PanelStore.Thread {
    @MainActor init(_ client: EnvironmentClient, _ sessionId: String) {
        self.init(host: client.environment.id, session: sessionId)
    }
}

/// The root a screen's panel belongs to and the host that holds it: a subagent on the Mac may answer to a root on
/// the box. The registry's clients are asked in order, this screen's own first. Read in a leaf (`PanelHomeReader`)
/// and in actions, never in the body of a transcript's parent.
@MainActor
enum PanelHome {
    static func root(of sessionId: String, client: EnvironmentClient, registry: ClientRegistry) -> PanelStore.Thread {
        let clients = [client] + registry.ordered.filter { $0 !== client }
        func holder(_ id: String) -> EnvironmentClient? { clients.first { $0.session(id) != nil } }
        let root = PanelRoot.root(of: sessionId) { id in holder(id)?.session(id)?.parentId }
        return PanelStore.Thread(holder(root) ?? client, root)
    }

    /// The client of a resolved root, else the screen's own.
    static func client(_ thread: PanelStore.Thread, fallback: EnvironmentClient, registry: ClientRegistry) -> EnvironmentClient {
        registry.client(thread.host) ?? fallback
    }
}

/// The root's agents on every paired host, from each host's own narrow projections (`children(of:)`,
/// `agentsCue(of:)`): a reader runs when one of those answers moves, never for a row or another thread's meta.
@MainActor
enum PanelFleetRead {
    static func agents(of rootId: String, client: EnvironmentClient, registry: ClientRegistry) -> Int {
        PanelFleet.agents(hosts(client, registry).map { $0.children(of: rootId).map(\.id) })
    }

    static func waiting(of rootId: String, client: EnvironmentClient, registry: ClientRegistry) -> Int {
        PanelFleet.waiting(hosts(client, registry).map { $0.agentsCue(of: rootId)?.waiting ?? 0 })
    }

    private static func hosts(_ client: EnvironmentClient, _ registry: ClientRegistry) -> [EnvironmentClient] {
        [client] + registry.ordered.filter { $0 !== client }
    }
}

/// A screen's resolved root: its key (host and session) and the client of that host.
struct PanelHomeFound: Equatable {
    let thread: PanelStore.Thread
    let client: EnvironmentClient

    static func == (a: PanelHomeFound, b: PanelHomeFound) -> Bool { a.thread == b.thread && a.client === b.client }

    /// What the panel, its watch and their tasks are keyed by: the host and root, and the client object, so a host
    /// paired again under the same id gets a new watch and a new panel, never the old client's tasks.
    struct Key: Hashable {
        let thread: PanelStore.Thread
        let client: ObjectIdentifier
    }

    var key: Key { Key(thread: thread, client: ObjectIdentifier(client)) }
}

/// Resolves the root of a screen's thread in a leaf of its own and hands it up when it changes (a host listing the
/// parent later, a host paired again): the screen's body reads only the answer it keeps, never the registry.
struct PanelHomeReader: View {
    let client: EnvironmentClient
    let sessionId: String
    let found: (PanelHomeFound) -> Void
    @Environment(AppModel.self) private var app

    var body: some View {
        let thread = PanelHome.root(of: sessionId, client: client, registry: app.registry)
        let home = PanelHomeFound(thread: thread, client: PanelHome.client(thread, fallback: client, registry: app.registry))
        Color.clear.onChange(of: home, initial: true) { _, now in found(now) }
    }
}

/// The thread screen's watch over its root's panel facts, in the desk alone: a leaf view, so the counts it
/// reads (the agents on every host, the notes, a Work thread's results, the files when a read is due) run it and
/// nothing above it. It writes the root's slot and the window's `panelOffered`, marks the visit, seeds the screen's
/// own section as it enters, and follows his press that opened the panel on a plain chat. Mounted by `PanelBeside`,
/// keyed by host and root (`.id(thread)`), so a root that resolves anew is a new watch that leaves what it entered.
struct PanelWatch: View {
    let client: EnvironmentClient
    let thread: PanelStore.Thread
    /// The section the screen comes in on (an agent's detail: Agents), seeded once as it enters.
    var seed: PanelSection? = nil
    @Environment(DeskState.self) private var desk: DeskState?
    @Environment(AppModel.self) private var app
    @State private var owner = PanelStore.shared.owner()
    @State private var changed = 0
    @State private var results = 0
    /// Its screen is the one on top: a screen a push covers stays mounted, and speaks for no panel until it is back.
    @State private var onTop = false
    /// The key it entered the visit under, which its leave names.
    @State private var entered: PanelStore.Thread?
    /// The screen's own section was seeded: once, as it first comes in; a return from a push over it seeds nothing.
    @State private var seeded = false

    private var rootId: String { thread.session }

    var body: some View {
        let _ = PerfCounters.bump(.panelBody)
        let session = client.session(rootId)
        let kind = ThreadKind(session)
        let work = session?.scope == .work
        let segments = ThreadSegment.segments(for: kind, hasItems: !client.work.canvas.items(rootId).isEmpty, frame: .desk)
        // Every host's own children of the root, as the list gathers them: a Mac agent of a box thread counts.
        let agents = PanelFleetRead.agents(of: rootId, client: client, registry: app.registry)
        // A master's notes that only repeat the status its board's head shows are no reason to open the column.
        let notes = client.notes[rootId]?.doc.map { Notes.writtenForPanel($0.text, master: kind == .master) } ?? false
        let facts = PanelFacts(
            root: session?.parentId == nil,
            agents: SegmentRules.showsAgents(children: agents, segments: segments) ? agents : 0,
            results: results,
            work: work,
            changedFiles: changed,
            boardListsChanges: kind == .implementation,
            notesWritten: notes)
        let held = client.thread(rootId)
        let running = ThreadPhase(session: session, facts: held?.frame ?? FrameFacts(), document: nil).running
        // Quiet while a turn streams: it moves when the first fold lands, a catch-up goes live, a turn ends.
        let readKey = PanelChangesRead.key(running: running, loading: held?.flags.isLoading ?? true, live: held?.flags.isLive ?? false, hasRows: held?.flags.hasRows ?? false)
        Color.clear
            .onAppear {
                onTop = true
                entered = thread
                PanelStore.shared.enter(thread)
                if let seed, !seeded {
                    seeded = true
                    PanelStore.shared.seed(seed, for: thread)
                }
                readChanges()
                settle(facts)
                if desk?.panelShown == true { PanelStore.shared.markShown(thread) }
            }
            .onDisappear {
                onTop = false
                let left = entered ?? thread, owner = owner, desk = desk
                entered = nil
                // Read after the screen that comes in has said its own: a push lays an agent's detail over its thread.
                Task { @MainActor in
                    await Task.yield()
                    PanelStore.shared.leave(left)
                    let offered = PanelStore.shared.withdraw(owner)
                    if let desk, desk.panelOffered != offered { desk.panelOffered = offered }
                }
            }
            .onChange(of: facts) { _, now in if onTop { settle(now) } }
            // The column was on screen for this thread: it stays for the visit.
            .onChange(of: desk?.panelShown ?? false) { _, shown in
                guard shown, onTop else { return }
                PanelStore.shared.markShown(thread)
                offer(PanelStore.shared.slot(thread).drawn)
            }
            // His Panel press opened it on a screen that offered none: Notes for the visit.
            .onChange(of: desk?.openedForVisit ?? 0) {
                guard onTop else { return }
                PanelStore.shared.openedOnNotes(thread)
                offer(PanelStore.shared.slot(thread).drawn)
            }
            // The files: read when a read is due, never per streamed row (`PanelChangesRead`).
            .onChange(of: readKey) { _, now in if now != nil, onTop { readChanges() } }
            .task(id: rootId) { _ = await client.loadNotes(rootId) }
            #if DEBUG
            .task { await launchPanel() }
            #endif
            // The count the panel offers Results by comes from the desk's one Results model (`ResultsModel.shared`), the
            // read the section itself shows: one read a stamp (the revision and the link's generation), never a second
            // request. A read made before the host's link came up stands for nothing after it: the new generation
            // reads again even if that first read is still out and fails (`ReadRevision`, Work piece).
            .task(id: client.work.isOn ? ReadRevision.Stamp(rev: client.work.resultsRev, link: client.work.linkUps) : nil) {
                guard client.work.isOn else { return }
                let model = ResultsModel.shared(client, sessionId: rootId)
                await model.read(model.stamp)
                results = model.count ?? 0
            }
    }
    /// The facts moved: the slot takes them and the window hears whether a panel is offered.
    private func settle(_ facts: PanelFacts) {
        let slot = PanelStore.shared.slot(thread)
        if slot.facts != facts { slot.facts = facts }
        offer(slot.drawn)
    }

    #if DEBUG
    /// `TC_TEST_PANEL`: once per launch, the panel on the named section, or shut. The facts get up to 3 s to land, so
    /// a section that exists is listed before the press; a press on a screen that offered none opens it on Notes.
    private func launchPanel() async {
        // The iPad proof alone: in the desk, before anything is written or the hook is spent.
        guard let word = TestHooks.panel, let desk, desk.frame.isDesk, TestHooks.once("panel") else { return }
        if word == "shut" {
            for _ in 0..<30 where !desk.panelShown { try? await Task.sleep(for: .milliseconds(100)) }
            if desk.panelShown { desk.pressPanel(byKey: true) }
            return
        }
        guard let section = PanelSection(rawValue: word) else { return }
        PanelStore.shared.choose(section, for: thread)
        for _ in 0..<30 where !PanelStore.shared.slot(thread).sections.contains(section) { try? await Task.sleep(for: .milliseconds(100)) }
        if !desk.panelShown { desk.pressPanel(byKey: true) }
    }
    #endif

    private func offer(_ drawn: Bool) {
        let offered = PanelStore.shared.offer(owner, drawn)
        if let desk, desk.panelOffered != offered { desk.panelOffered = offered }
    }

    /// The files the root changed, from the rows its client holds (`ThreadChanges`), kept in the slot for Changes.
    private func readChanges() {
        let files = ThreadChanges.files(in: client.thread(rootId)?.value.fold ?? ThreadState().fold, root: client.session(rootId)?.cwd)
        let slot = PanelStore.shared.slot(thread)
        if slot.changes != files { slot.changes = files }
        if changed != files.count { changed = files.count }
    }
}
