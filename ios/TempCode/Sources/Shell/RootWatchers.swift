import SwiftUI
import TempCodeClient

// RootView's watchers, each a leaf that reads only what it watches (audit C1). A push, a pop or a list appearing
// re-runs the leaf that cares, never the root's body and every tab's screen behind it.

/// Where the person is, kept for the next launch (`NavigationMemory`). The watch compares cheap values
/// (`ShellNavigator.memoryKey`); the encode and the write wait out the transition (`NavigationMemory.saveDelay`), and
/// go at once when the app leaves the front, since the background has no reliable last moment.
struct NavigationMemoryWriter: ViewModifier {
    let tab: AppTab
    /// False until an older save has been moved into the one list's shape (`RootView.join`): it keeps its old mark.
    let joined: Bool
    let navigators: [ShellNavigator]
    @Environment(\.scenePhase) private var scenePhase
    @State private var waiting: Task<Void, Never>?

    func body(content: Content) -> some View {
        content
            .onChange(of: key) {
                waiting?.cancel()
                waiting = Task {
                    try? await Task.sleep(for: NavigationMemory.saveDelay)
                    guard !Task.isCancelled else { return }
                    save()
                }
                #if DEBUG
                probe()
                #endif
            }
            .onChange(of: scenePhase) {
                guard scenePhase != .active, waiting != nil else { return }
                save()
            }
    }

    private var key: Key {
        Key(tab: tab, joined: joined, columns: navigators.map(\.memoryKey))
    }

    private struct Key: Equatable {
        let tab: AppTab
        let joined: Bool
        let columns: [ShellNavigator.MemoryKey]
    }

    private func save() {
        waiting?.cancel()
        waiting = nil
        NavigationMemory.save(NavigationSnapshot.of(tab: tab, joined: joined, navigators: navigators))
    }

    #if DEBUG
    /// The proofs' route notes, at once: they read the screen as it lands, not the save.
    private func probe() {
        let shown = navigators.first { $0.tab == tab }
        LayoutProbe.route(tab: tab.rawValue, depth: shown?.depth ?? 0)
        // The Work fold check: the focused navigator's typed route, the sidebar's top and the detail's root.
        if let shown { LayoutProbe.note("work.route", "\(shown.sidebarPath.last.map { String(describing: $0) } ?? "list") > \(shown.detailRoot.map { String(describing: $0) } ?? "none")") }
    }
    #endif
}

extension NavigationSnapshot {
    /// The tabs as they are now, for the memory.
    @MainActor static func of(tab: AppTab, joined: Bool, navigators: [ShellNavigator]) -> NavigationSnapshot {
        let homeShown = navigators.first { $0.tab == .home }?.sidebarShown ?? true
        var snapshot = NavigationSnapshot(tab: tab, sidebarShown: homeShown, hasWorkTab: joined ? true : nil, oneList: joined ? true : nil)
        for navigator in navigators { snapshot[navigator.tab] = navigator.memory }
        return snapshot
    }
}

/// What is on screen, for the clients: a tab's list when it shows one; the thread the thread screen
/// reported. Off screen, nothing.
struct VisibilityReporter: ViewModifier {
    let tab: AppTab
    @Environment(AppModel.self) private var model
    @Environment(NavigationRouter.self) private var router
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content.onChange(of: facts) { model.setVisible(thread: facts.thread, listVisible: facts.listVisible) }
    }

    private var facts: Facts {
        let active = scenePhase == .active && router.lifeSheets.uncovered
        return Facts(thread: active ? router.visible : nil, listVisible: active && tab != .search && !router.lists.isEmpty)
    }

    private struct Facts: Equatable {
        let thread: ThreadKey?
        let listVisible: Bool
    }
}

/// A thread opened bare before its host listed it moves into its shell when the list lands.
struct ListedWatcher: ViewModifier {
    let navigators: [ShellNavigator]

    func body(content: Content) -> some View {
        content.onChange(of: navigators.map(\.awaitsListing)) { for navigator in navigators { navigator.placeListed() } }
    }
}

/// The job open now, on Home or in Today, for Save to TempCode's first check (`ShareTargets.preselected`).
struct ShareOpenWatcher: ViewModifier {
    let tab: AppTab
    let navigators: [ShellNavigator]
    @Environment(AppModel.self) private var model

    func body(content: Content) -> some View {
        content.onChange(of: shown) {
            let registry = model.registry
            ShareBridge.noteOpen(shown.lazy.compactMap { ShareBridge.open($0, registry: registry) }.first)
        }
    }

    /// The detail's route, then the list's, of the tab on screen.
    private var shown: [Route] {
        guard let on = navigators.first(where: { $0.tab == tab }) else { return [] }
        return [on.detailRoot, on.sidebarPath.last].compactMap { $0 }
    }
}

/// Every route's screen, in whichever column `ShellPaths.column(of:)` placed it: a value the split compares, where a
/// closure never compares equal (audit C1).
struct RouteDestination: View {
    let route: Route
    let slots: HomeSlots
    @Environment(AppModel.self) private var model

    var body: some View {
        switch route {
        case .thread(let environmentId, let sessionId, let seq):
            if let client = model.registry.client(environmentId) {
                ThreadScreen(client: client, sessionId: sessionId, targetSeq: seq)
            } else {
                // A tap for a host forgotten since: say so, never a blank column.
                EmptyState("Thread Not Here", icon: .bubbleLeft)
            }
        case .workspace(let key):
            WorkspaceScreen(key: key, slots: slots)
        case .project(let key, let thread, let seq):
            ProjectShell(key: key, thread: thread, seq: seq, slots: slots)
        case .archived(let key):
            ArchivedThreadsView(key: key)
        // An older save's, a project's or a workspace's: the same page (`WorkspaceIdentity.resolve`).
        case .archivedThreads(let environmentId, let id), .archivedProjects(let environmentId, let id):
            ArchivedThreadsView(key: "\(environmentId):\(id)")
        case .prototypes(let environmentId, let projectId):
            if let client = model.registry.client(environmentId) {
                PrototypesPage(client: client, projectId: projectId)
            }
        case .look(let environmentId, let sessionId, let lookId):
            if let client = model.registry.client(environmentId) {
                LookStage(client: client, route: LookStageRoute(environmentId: environmentId, sessionId: sessionId, lookId: lookId))
            }
        case .settings:
            SettingsView()
        case .masters:
            MastersScreen()
        case .masterPage(let environmentId, let masterId, let page):
            if let client = model.registry.client(environmentId) {
                MasterPageScreen(client: client, masterId: masterId, page: page)
            }
        case .hosts:
            HostsView()
        case .servers:
            ServersScreen()
        case .server(let id):
            ServerPage(serverId: id)
        case .serverTerminal(let id):
            TerminalPage(terminalId: id)
        case .serverFolder(let serverId, let path):
            ServerFolderScreen(serverId: serverId, path: path)
        case .serverFile(let serverId, let path):
            ServerFileScreen(serverId: serverId, path: path)
        case .place, .outbox, .digest, .computers:
            if case .place(let place, let job) = route.current {
                WorkPlaceList(place: place, job: job)
                    .countsScreenUse(route)
            }
        case .outboxItem(let environmentId, let ref):
            OutboxItemScreen(environmentId: environmentId, refKey: ref)
        case .workSettings:
            WorkSettingsScreen()
        case .houseRules(let environmentId, let workspaceId):
            HouseRulesScreen(environmentId: environmentId, workspaceId: workspaceId)
        case .workView(let environmentId, let workspaceId, let view):
            WorkViewScreen(environmentId: environmentId, workspaceId: workspaceId, view: view)
                .countsScreenUse(route)
        case .file(let environmentId, let item, let sessionId):
            if let client = model.registry.client(environmentId) {
                FileReaderPage(client: client, item: item, thread: sessionId)
            }
        case .chat(let environmentId, let workspaceId, let chatId):
            ChatScreen(environmentId: environmentId, workspaceId: workspaceId, chatId: chatId)
        case .person(let environmentId, let workspaceId, let personId):
            PersonScreen(environmentId: environmentId, workspaceId: workspaceId, personId: personId)
        case .lifeTask(let environmentId, let workspaceId, let sector, let taskId):
            WorkViewScreen(environmentId: environmentId, workspaceId: workspaceId, view: "tasks",
                           task: (sector, taskId))
        case .lifeProject(let environmentId, let workspaceId, let projectId):
            WorkViewScreen(environmentId: environmentId, workspaceId: workspaceId, view: LifeViewScreen.Kind.projects.rawValue, project: projectId)
        case .prep(let environmentId, let workspaceId, let eventId):
            PrepScreen(environmentId: environmentId, workspaceId: workspaceId, eventId: eventId)
        case .clash(let environmentId, let clashId):
            ClashScreen(environmentId: environmentId, clashId: clashId)
        case .msformAnswers(let environmentId, let workspaceId, let formId):
            MsFormAnswersScreen(environmentId: environmentId, workspaceId: workspaceId, formId: formId)
        case .folder(let environmentId, let workspaceId, let placeId, let at, let title, let through):
            if let client = model.registry.client(environmentId) {
                FolderScreen(client: client, workspaceId: workspaceId, placeId: placeId, at: at, title: title, through: through)
            }
        case .filesFile(let environmentId, let workspaceId, let placeId, let entry):
            if let client = model.registry.client(environmentId) {
                FilesOpen.page(client: client, route: FileOpenRoute(environmentId: environmentId, workspaceId: workspaceId, placeId: placeId, entry: entry))
                    .id(entry.key)
            }
        case .github:
            InboxView()
        case .githubItem(let environmentId, let item):
            if let client = model.registry.client(environmentId) {
                InboxItemView(client: client, item: item)
            }
        }
    }
}
