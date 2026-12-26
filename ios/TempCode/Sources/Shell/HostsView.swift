import SwiftUI
import TempCodeClient
import TempCodeContract

/// Every computer this phone is signed in to, and each one reached through
/// the box: name, its sentence and the dot, each row pushing its page.
/// Adding one is a sheet; signing in again and forgetting are on the page,
/// and also a swipe and a long press here. The bar's menu holds Update all…
/// and Sync all where the box's key may (plan two's J2).
struct HostsView: View {
    /// The detail stack: rows push `HostDetailRoute` onto it, and so does the
    /// proof's hook, so the detail is one screen however it is reached.
    @Environment(ShellNavigator.self) private var navigator
    @Environment(AppModel.self) private var model
    @State private var adding = false
    @State private var pairingAgain: PairedEnvironment?
    @State private var forgetting: PairedEnvironment?
    @State private var updatingAll = false
    @State private var syncError: String?
    /// DEBUG: the proof's hooks fire once, not again when Computers reappears after Back.
    @State private var hooksFired = false

    var body: some View {
        // The computers; each one relayed through another sits under it (the hook below), never listed twice.
        let clients = model.registry.ordered.filter { !$0.environment.isRelayed }
        let source = fleetSource(model.registry)
        List {
            Section {
                ForEach(clients, id: \.environment.id) { client in
                    NavigationLink(value: HostDetailRoute(environmentId: client.environment.id)) {
                        HostRow(client: client) { pairingAgain = client.environment }
                    }
                    .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                        // No destructive role here: a destructive swipe action slides the row
                        // out at once, and this one only asks. Forget keeps the destructive fill; the rest is neutral.
                        Button("Forget", icon: .trash) { forgetting = client.environment }
                            .tint(Tint.destructive)
                        Button("Sign In Again", icon: .key) { pairingAgain = client.environment }
                            .tcSwipe()
                    }
                    .contextMenu {
                        Button("Sign In Again", icon: .key) { pairingAgain = client.environment }
                        Button("Forget", icon: .trash, role: .destructive) { forgetting = client.environment }
                    }
                    .accessibilityIdentifier("environment-row")
                    .tcRow()
                    // Thread 29: the computers reached through this one (the Mac through the box).
                    ForEach(model.registry.relayed(via: client.environment.id), id: \.environment.id) { relayed in
                        NavigationLink(value: HostDetailRoute(environmentId: relayed.environment.id)) {
                            RelayedHostRow(client: relayed)
                        }
                        .tcRow()
                    }
                }
                RowErrorLine(message: $syncError)
            }
        }
        .tcList()
        .background { FleetPoller(source: source) }
        .overlay {
            if clients.isEmpty {
                EmptyState("No Computers", icon: .desktopcomputer, detail: "Sign \(ThisDevice.thisPhone) in to a computer to see its threads here.") {
                    Button("Add a Computer") { adding = true }
                        .tcButton(.primary)
                }
            }
        }
        .pageMeasure(.page)
        .navigationTitle("Computers")
        .tcTitle("Computers")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Add a Computer", icon: .plus) { adding = true }
            }
            // The list's menu: secondary actions, which the bar gathers behind its own More.
            if let source, HostExtrasAccess.update.allowed(source.environment), source.extras.fleet.hosts != nil {
                ToolbarItem(placement: .secondaryAction) {
                    Button("Update All…", icon: .arrowDown) { updatingAll = true }
                        .accessibilityIdentifier("update-all")
                }
                ToolbarItem(placement: .secondaryAction) {
                    Button(source.extras.fleet.syncingAll ? "Syncing…" : "Sync All", icon: .arrowTriangle2Circlepath) { syncAll(source) }
                        .disabled(source.extras.fleet.syncingAll || source.status.transport != .open)
                        .accessibilityIdentifier("sync-all")
                }
            }
        }
        .sheet(isPresented: $updatingAll) {
            if let source { UpdateAllSheet(source: source) }
        }
        .sheet(isPresented: $adding) { AddEnvironmentSheet() }
        .sheet(item: $pairingAgain) { AddEnvironmentSheet(replacing: $0) }
        .forgetHostDialog(host: $forgetting) { id in
            await forgetHost(id, registry: model.registry)
        }
        .onAppear {
            #if DEBUG
            guard !hooksFired else { return }
            hooksFired = true
            if TestHooks.sheet == "pair" || TestHooks.sheet == "pair-error" { adding = true }
            if TestHooks.open == "host", let first = clients.first {
                // The same push a row's tap makes.
                navigator.detailStack.append(HostDetailRoute(environmentId: first.environment.id))
            }
            #endif
        }
    }

    /// Sync all: the box asks every computer to run its legs; the records arrive with the next read.
    private func syncAll(_ source: EnvironmentClient) {
        Task {
            do {
                try await source.extras.syncNow()
            } catch {
                withAnimation(Motion.rowAppear) { syncError = ActionError.wrap(error).message }
            }
        }
    }
}

/// A computer's detail, pushed from its row.
struct HostDetailRoute: Hashable {
    let environmentId: String
}

/// A computer on the Computers list, in Home's anatomy (`ComputerRow`): its
/// sentence under the name (`ComputerSentence`: its state when it is not
/// plain online, In use, who manages it, what it runs), "Update ready" or how
/// far it runs behind trailing when it does. Its address and id are on its
/// page (the council's round 1: no raw id or address on the list).
struct HostRow: View {
    let client: EnvironmentClient
    /// The press on a computer that signed this phone out.
    let signIn: () -> Void
    @Environment(AppModel.self) private var model

    var body: some View {
        // The fleet moves as one value: each row takes its own computer's entry, and its body runs again only when
        // that entry moved, not when another computer's did.
        HostRowContent(client: client, entry: fleetSource(model.registry)?.extras.fleet.hosts?[client.environment.id], signIn: signIn)
            .equatable()
    }
}

/// `HostRow`'s drawn body, diff-skipped while its computer's entry is the same.
private struct HostRowContent: View, Equatable {
    let client: EnvironmentClient
    let entry: HostEntry?
    let signIn: () -> Void

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.client === rhs.client && lhs.entry == rhs.entry
    }

    var body: some View {
        let status = client.status
        // Online and idle is the quiet dot alone (docs/DESIGN.md "A computer's state").
        let facts = ComputerSentence.facts(state: client.hostState, entry: entry, time: { RelayWords.since(Int($0), now: .now) })
        ComputerRow(client: client) {
            // The meta step; destructive only when the state waits on the person, else the step's own muted.
            ZStack(alignment: .leading) {
                if !facts.isEmpty {
                    ComputerSentenceLine(facts: facts, tint: HostFix.waitsOnUser(status) ? Tint.destructive : nil)
                        .id(facts)
                        .swapTransition()
                }
            }
        } trailing: {
            if HostFix.fix(for: status) == .pairAgain {
                PillButton(HostFix.pairAgain.title, action: signIn)
            } else if let end = ComputerSentence.end(entry) {
                Text(end).textStep(.meta).lineLimit(1).fixedSize()
            } else {
                DriftMark(client: client)
            }
        }
        .animation(Motion.crossFade, value: facts)
        // The button stays a stop of its own.
        .accessibilityElement(children: HostFix.fix(for: status) == .pairAgain ? .contain : .combine)
    }
}

/// One anatomy for a computer row, Home's (`HostFootRow`): the host's glyph
/// leading in the 20 pt column, the name, the muted second line, what
/// trails, then the state dot. A quiet computer's name is muted. On the
/// Computers list the row sits in a `NavigationLink`, whose chevron ends it.
struct ComputerRow<Subline: View, Trailing: View>: View {
    @Environment(AppModel.self) private var model
    @ScaledMetric(relativeTo: .subheadline) private var glyph: CGFloat = Layout.glyphWidth
    @Environment(\.dynamicTypeSize) private var typeSize
    let client: EnvironmentClient
    let subline: Subline
    let trailing: Trailing

    init(client: EnvironmentClient, @ViewBuilder subline: () -> Subline, @ViewBuilder trailing: () -> Trailing) {
        self.client = client
        self.subline = subline()
        self.trailing = trailing()
    }

    var body: some View {
        HStack(spacing: Layout.rowGap) {
            Glyph(Icon(named: HostKind(platform: model.registry.platform(client.environment.id)).symbol))
                .foregroundStyle(.secondary)
                .frame(width: glyph)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(client.environment.name)
                    .textStep(.title, tint: client.hostState.isQuiet ? Ink.muted : nil)
                    // At accessibility sizes the name wraps rather than cut a word.
                    .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                subline
            }
            .layoutPriority(1)
            Spacer(minLength: Layout.rowGap)
            trailing
            HostDot(state: client.hostState)
                .centredOnFirstLine(side: Layout.dotSize, base: Layout.dotSize)
                .frame(width: Layout.markWidth)
                // The second line says the state; the dot's label would say it again.
                .accessibilityHidden(true)
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .contentShape(Rectangle())
    }
}

/// One computer in full: its state and the action that fixes it, what it is
/// doing (thread 21's sections), what this phone's key may do there, its
/// facts, then Sign In Again and Forget.
struct HostDetailView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let environmentId: String
    @State private var pairingAgain: PairedEnvironment?
    @State private var forgetting: PairedEnvironment?
    @State private var name = ""

    var body: some View {
        let client = model.registry.client(environmentId)
        Group {
            if let client, client.environment.isRelayed, let carrier = model.registry.carrier(of: client.environment.id) {
                // Thread 29: a relayed computer's detail borrows its carrier's key and has no fix of its own.
                RelayedHostDetailView(client: client, carrier: carrier.environment)
                    .pageMeasure(.page)
            } else if let client {
                detail(client)
            } else {
                // Forgotten while on screen: the list behind is already without it.
                Color.clear.onAppear { dismiss() }
            }
        }
        // The list's loop ends as this page covers it; this one keeps the fleet, and the box's `hosts` pushes, on.
        .background { FleetPoller(source: fleetSource(model.registry)) }
        // The leading title is a toolbar item of its own, so it holds where iOS 27 once dropped a swapping
        // destination's title; a principal item here drew the name a second time.
        .navigationTitle(client?.environment.name ?? "")
        .tcTitle(client?.environment.name ?? "")
    }

    @ViewBuilder
    private func detail(_ client: EnvironmentClient) -> some View {
        let environment = client.environment
        let status = client.status
        let push = model.registry.push
        List {
            // 1. Status: the state with why under it, the spinner while it connects, and its own row for the one
            // action that fixes it. The two are read apart: a link connecting again after a failed try still offers
            // Retry Now.
            Section {
                HStack(spacing: Layout.pageRowGap) {
                    HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                        HostDot(state: client.hostState)
                            .centredOnFirstLine(side: Layout.dotSize, base: Layout.dotSize)
                            .frame(width: Layout.markWidth)
                            .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) {
                            ConnectionStatusText(state: client.hostState)
                                .textStep(.title)
                                .lineLimit(2)
                            if let explanation = HostFix.explanation(for: status) {
                                Text(explanation)
                                    .textStep(.meta)
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if status.transport == .connecting {
                        ProgressView()
                            .controlSize(.small)
                            .transition(.opacity)
                    }
                }
                .padding(.vertical, Layout.pageRowVertical)
                .frame(minHeight: Layout.rowHeight)
                .animation(Motion.crossFade, value: status.transport)
                .accessibilityIdentifier("host-status")
                .tcRow()
                if let fix = HostFix.fix(for: status) {
                    Button(fix.title) {
                        switch fix {
                        case .retry:
                            Task { await client.retry() }
                        case .pairAgain:
                            pairingAgain = environment
                        }
                    }
                    .tcButton(.secondary, fill: true)
                    .padding(.bottom, Layout.pageRowVertical)
                    .tcRow()
                }
            }

            // 2. Activity: what the computer is doing (Shell/Hosts/, thread 21).
            HostActivitySections(client: client)

            // 3. Updates, Sync and Load, as the box knows them (Shell/Hosts/FleetSections.swift, plan two's J2).
            ComputerFleetSections(client: client)

            // 4. This phone may: the four levels of the desktop's "It may", said of whom (the council's round 3), the key's own checked, then the setup rights a key
            // holds beside its level.
            Section {
                let level = KeyRights.of(environment.caps)
                ForEach(KeyRights.allCases, id: \.self) { rights in
                    rightsRow(title: rights.title(computer: environment.name), detail: rights.detail(computer: environment.name), held: rights == level)
                }
                ForEach(Capability.extras(holding: environment.caps), id: \.rawValue) { capability in
                    rightsRow(title: capability.title, detail: capability.detail, held: true)
                }
                SectionNote("What \u{201C}\(environment.keyName)\u{201D} may do on \(environment.name). To change it, sign in again with a new link.")
            } header: {
                SectionHeader("\(ThisDevice.Opening.thisPhone) may")
            }

            // 5. Computer: its facts.
            Section {
                PageRow("Name", detail: "The name is \(ThisDevice.thisPhone)'s own for it.") {
                    TextField("Name", text: $name)
                        .textStep(.title)
                        .multilineTextAlignment(.trailing)
                        .submitLabel(.done)
                        .onSubmit { rename(environment) }
                }
                .tcRow(.ruled)
                PageRow("Address", value: environment.host)
                    .tcRow(.ruled)
                PageRow("ID") {
                    Text(environment.id)
                        .font(.footnote.monospaced())
                        .foregroundStyle(Ink.muted)
                        .textSelection(.enabled)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
                .tcRow(.ruled)
                // Older computers send no build; the row shows only when the hello carried one.
                if let build = status.lastHello?.build {
                    PageRow("Version", value: HostBuildLine.text(build))
                        .monospacedDigit()
                        .tcRow(.ruled)
                }
                if let hello = status.lastHello {
                    PageRow("Contract", value: "\(hello.contract)")
                        .monospacedDigit()
                        .tcRow(.ruled)
                }
                PageRow("Notifications", value: HostPushWord.text(enabled: push.enabled, failure: push.failures[environment.id], status: push.statuses[environment.id]))
                    .tcRow(.ruled)
                PageRow("Signed In", value: Date(timeIntervalSince1970: environment.addedAt / 1000).formatted(.dateTime.day().month().year()))
                    .tcRow(.ruled)
            } header: {
                SectionHeader("Computer")
            }

            // 6. Sign In Again and Forget: the page's two acts, solid, at its foot.
            Section {
                VStack(spacing: Layout.rowGap) {
                    Button("Sign In Again") { pairingAgain = environment }
                        .tcButton(.secondary, fill: true)
                        .accessibilityIdentifier("pair-again")
                    Button("Forget This Computer", role: .destructive) { forgetting = environment }
                        .tcButton(.destructive, fill: true)
                        .accessibilityIdentifier("forget-host")
                }
                .padding(.vertical, Layout.headingAbove)
                .tcRow()
            }
        }
        .tcList()
        // Inside the page's sheets, which never read at its measure.
        .pageMeasure(.page)
        .background { ActivityPollers(client: client) } // the Activity sections' loops, outlive any row (Shell/Hosts)
        .scrollDismissesKeyboard(.interactively)
        .sheet(item: $pairingAgain) { AddEnvironmentSheet(replacing: $0) }
        .forgetHostDialog(host: $forgetting) { id in
            await forgetHost(id, registry: model.registry)
        }
        .onAppear { name = environment.name }
        .onDisappear { rename(environment) }
    }

    /// One level of "This phone may", or a setup right: its title, muted when the key does not hold it, its one line
    /// under it, and the tick when it does.
    private func rightsRow(title: String, detail: String, held: Bool) -> some View {
        HStack(spacing: Layout.pageRowGap) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .textStep(.title, tint: held ? nil : Ink.muted)
                Text(detail)
                    .textStep(.meta)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Glyph(.checkmark)
                .foregroundStyle(Ink.foreground)
                .opacity(held ? 1 : 0)
                .accessibilityHidden(true)
        }
        .padding(.vertical, Layout.pageRowVertical)
        .frame(minHeight: Layout.rowHeight)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(held ? .isSelected : [])
        .tcRow(.ruled)
    }

    /// This phone's name for the computer; an emptied field gives it its own name back.
    private func rename(_ environment: PairedEnvironment) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed != environment.name else { return }
        model.registry.rename(environment.id, to: trimmed)
    }
}

/// The detail's status row: the computer's one state as a sentence (`HostState.words`), its countdown ticking each
/// second with rolling digits while there is one.
struct ConnectionStatusText: View {
    let state: HostState

    var body: some View {
        if state.ticks {
            Tick(every: 1) { tick in
                let text = state.words(now: tick).sentence
                Text(text)
                    .monospacedDigit()
            }
        } else {
            Text(state.words(now: .now).sentence)
        }
    }
}

/// Forgetting is confirmed: a confirmation dialog naming the computer, with
/// the destructive action and what it means. Shared by the list and the
/// detail; `forget` is the package's `forgetHost`, which unregisters push on
/// the computer first.
private struct ForgetHostDialog: ViewModifier {
    @Environment(AppModel.self) private var model
    @Binding var host: PairedEnvironment?
    let forget: (String) async -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            host.map { "Forget \u{201C}\($0.name)\u{201D}?" } ?? "Forget this computer?",
            isPresented: Binding(get: { host != nil }, set: { if !$0 { host = nil } }),
            titleVisibility: .visible,
            presenting: host
        ) { environment in
            Button("Forget", role: .destructive) {
                Task { await forget(environment.id) }
            }
        } message: { environment in
            // Thread 29: the computers relayed through this one go with it, by name.
            Text(forgetCopy(carrier: environment.name, relayed: model.registry.relayed(via: environment.id).map(\.environment.name)))
        }
    }
}

extension View {
    func forgetHostDialog(host: Binding<PairedEnvironment?>, forget: @escaping (String) async -> Void) -> some View {
        modifier(ForgetHostDialog(host: host, forget: forget))
    }
}
