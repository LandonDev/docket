import SwiftUI
import TempCodeClient
import TempCodeContract

/// One server: how it stands, what waits for him there, its terminals and files, and what it signs in with. What sets
/// it up (its login, keys, links and who may use it) is shown here and changed on the computer.
struct ServerPage: View {
    let serverId: String

    var body: some View {
        ServersKept { home, state in
            if let server = state.servers.first(where: { $0.id == serverId }) {
                ServerBody(home: home, state: state, server: server)
            } else {
                EmptyState("This server was removed", icon: .serverRack)
                    .navigationTitle("Server")
                    .tcTitle("Server")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("server-page")
    }
}

private struct ServerBody: View {
    let home: EnvironmentClient
    let state: ServersState
    let server: ServerRow
    @Environment(ShellNavigator.self) private var navigator
    @State private var asking = false
    @State private var failure: String?

    var body: some View {
        let live = state.live.first { $0.serverId == server.id }
        let terminals = ServerTerminalList.open(on: server.id, in: state)
        let waits = state.waits.filter { $0.serverIds.contains(server.id) }
        let linked = live?.state == .ready || live?.state == .connecting
        List {
            ServersNotice(home: home)
            Section {
                ServerStanding(server: server, live: live)
                ServerTrouble(home: home, state: state, server: server, live: live)
                if let failure {
                    FailedRead(words: failure, retry: nil, identifier: "server-failure", tint: Tint.destructiveText)
                }
            }
            ForEach(waits, id: \.id) { wait in
                ServerWaitCard(wait: wait, words: ServerWaitWords(wait, servers: state.servers), home: home)
                    .padding(.vertical, Layout.rowVertical)
                    .tcRow()
            }
            Section {
                NewTerminalRow(home: home, server: server, said: live?.state == .failed ? live?.error?.words : nil)
                Button { navigator.detailStack.append(Route.serverFolder(serverId: server.id, path: nil)) } label: {
                    ServerPageLine(icon: .folder, title: "Files")
                }
                .buttonStyle(.pressable)
                .tcRow()
                .accessibilityIdentifier("server-files")
            }
            if !terminals.isEmpty {
                Section {
                    ForEach(terminals, id: \.id) { TerminalRow(home: home, terminal: $0) }
                } header: {
                    SectionHeader("Still running")
                }
            }
            CopiesSection(home: home, state: state, serverId: server.id)
            setup
        }
        .tcList()
        .pageMeasure(.page)
        .navigationTitle(server.name)
        .tcTitle(server.name)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu("Server actions", icon: .ellipsis) {
                    ServerActions(home: home, state: state, server: server)
                    if linked {
                        Button("Disconnect", icon: .xmarkCircle) {
                            if terminals.isEmpty { disconnect() } else { asking = true }
                        }
                    }
                }
                .accessibilityIdentifier("server-menu")
            }
        }
        .alert(ServerSaid.disconnect(server, open: terminals.count).title, isPresented: $asking) {
            Button("Cancel", role: .cancel) {}
            Button("Disconnect", role: .destructive, action: disconnect)
        } message: {
            Text(ServerSaid.disconnect(server, open: terminals.count).body)
        }
    }

    private func disconnect() {
        failure = nil
        Task {
            do { _ = try await home.servers.call(Methods.ServersDisconnect.self, .init(id: server.id)) } catch { failure = ServersError.line(error) }
        }
    }

    /// How it is set up: read here, changed on the computer.
    @ViewBuilder private var setup: some View {
        let signsIn = ServerSaid.signsIn(server, keys: state.keys)
        let links = ServerSaid.links(server, in: state)
        Section {
            PageRow("Signs in with", detail: signsIn.detail, value: signsIn.value).tcRow(.ruled)
            PageRow("Agents", value: ServerSaid.access(ServerSaid.access(server, groups: state.groups))).tcRow(.ruled)
            if let env = server.reachFrom, env != home.environment.id {
                PageRow("Reached from", value: navigatorName(env)).tcRow(.ruled)
            }
            if !links.out.isEmpty {
                PageRow("Can sign in to", value: links.out.joined(separator: ", ")).tcRow(.ruled)
            }
            if !links.into.isEmpty {
                PageRow("Lets in", value: links.into.joined(separator: ", ")).tcRow(.ruled)
            }
            SectionNote("Keys, links and access change in Docket on your computer.")
        } header: {
            SectionHeader("Setup")
        }
    }

    @Environment(AppModel.self) private var model
    private func navigatorName(_ env: String) -> String { model.registry.client(env)?.environment.name ?? "Another computer" }
}

/// Its address and how it stands.
private struct ServerStanding: View {
    let server: ServerRow
    let live: ServerLive?

    var body: some View {
        HStack(spacing: Layout.rowGap) {
            Text(ServerList.address(server))
                .textStep(.title)
                .textSelection(.enabled)
                .lineLimit(2)
                .truncationMode(.middle)
                .frame(maxWidth: .infinity, alignment: .leading)
            switch live?.state {
            case .ready?: Text("Connected").textStep(.meta)
            case .connecting?:
                HStack(spacing: Layout.tagGap) {
                    ProgressView().controlSize(.mini)
                    Text("Connecting").textStep(.meta)
                }
            case .failed?, .idle?, .unknown?, nil: EmptyView()
            }
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .tcRow()
        .accessibilityElement(children: .combine)
    }
}

/// Why it does not answer or let him in, and what he can do about it here: the new key to compare, the password it
/// asks for, or another try.
private struct ServerTrouble: View {
    let home: EnvironmentClient
    let state: ServersState
    let server: ServerRow
    let live: ServerLive?

    var body: some View {
        if let changed = state.hostKeys.first(where: { $0.serverId == server.id && $0.changed != nil }), let now = changed.changed {
            ChangedKey(home: home, server: server, was: changed.trusted, now: now)
        } else if live?.state == .failed, let error = live?.error {
            if case .password = server.auth, error.code == "no-login" || error.code == "wrong-login" {
                SecretEntry(home: home, target: .server(.init(id: server.id)), label: "Password for \(ServerList.address(server))", words: error.words, press: "Sign In")
                    .padding(.vertical, Layout.rowVertical)
                    .tcRow()
            } else if case .key(let key) = server.auth, error.code == "key-locked" {
                SecretEntry(home: home, target: .key(.init(id: key.keyId)), label: "Passphrase for \(state.keys.first { $0.id == key.keyId }?.name ?? "its key")", words: error.words, press: "Sign In")
                    .padding(.vertical, Layout.rowVertical)
                    .tcRow()
            } else {
                FailedRead(words: error.words, retry: { _ = try? await home.servers.call(Methods.ServersTest.self, .init(id: server.id)) }, identifier: "server-trouble", tint: Tint.destructiveText)
            }
        }
    }
}

/// It answered with another identity: old and new, what it may mean, and his choice. Nothing has signed in.
private struct ChangedKey: View {
    let home: EnvironmentClient
    let server: ServerRow
    let was: ServerHostKey.Trusted
    let now: ServerHostKey.Changed
    @State private var busy = false
    @State private var failure: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Layout.rowGap) {
            Text("It answered with a different key").textStep(.title, weight: .medium)
            Text("It may have been reinstalled, or another machine may be answering in its place. Docket has not signed in.")
                .textStep(.meta)
            print(TimeFormat.stamp(was.at), was.fingerprint)
            print("Now", now.fingerprint)
            WideButton("Trust the New Key", busy: busy, corner: Radius.row, action: trust)
                .disabled(busy)
            if let failure {
                QuietLine(icon: .exclamationmarkCircle, text: failure, tint: Tint.destructiveText)
            }
        }
        .padding(.vertical, Layout.rowVertical)
        .tcRow()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("server-changed-key")
    }

    private func print(_ when: String, _ fingerprint: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(when).textStep(.stamp)
            Text(fingerprint)
                .transcriptType(TranscriptType.rowCode)
                .foregroundStyle(Ink.foreground)
                .textSelection(.enabled)
        }
        .accessibilityElement(children: .combine)
    }

    private func trust() {
        busy = true
        failure = nil
        Task {
            defer { busy = false }
            do { _ = try await home.servers.call(Methods.ServersHostKeyAccept.self, .init(serverId: server.id, fingerprint: now.fingerprint)) } catch { failure = ServersError.line(error) }
        }
    }
}

/// A row of a server's page that leads somewhere.
struct ServerPageLine: View {
    let icon: Icon
    let title: String
    var detail: String?
    var value: String?
    var busy = false
    @ScaledMetric(relativeTo: .subheadline) private var side: CGFloat = Layout.glyphWidth

    var body: some View {
        HStack(spacing: Layout.rowGap) {
            Glyph(icon)
                .foregroundStyle(Ink.muted)
                .frame(width: side)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).textStep(.title).lineLimit(1)
                if let detail { Text(detail).textStep(.meta).lineLimit(1) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if busy {
                ProgressView().controlSize(.small)
            } else if let value {
                Text(value).textStep(.meta).lineLimit(1)
            }
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// Opens a shell of his own there, and goes to it.
private struct NewTerminalRow: View {
    let home: EnvironmentClient
    let server: ServerRow
    /// Why the server does not let him in, as the page says it already.
    let said: String?
    @Environment(ShellNavigator.self) private var navigator
    @State private var busy = false
    @State private var failure: String?

    var body: some View {
        Button(action: open) {
            ServerPageLine(icon: .terminal, title: "New Terminal", busy: busy)
        }
        .buttonStyle(.pressable)
        .disabled(busy)
        .tcRow()
        .accessibilityIdentifier("server-new-terminal")
        if let failure, failure != said {
            FailedRead(words: failure, retry: nil, identifier: "server-open-failed", tint: Tint.destructiveText)
        }
    }

    private func open() {
        busy = true
        failure = nil
        Task {
            defer { busy = false }
            do {
                let made = try await NewTerminal.open(on: server.id, home: home)
                navigator.detailStack.append(Route.serverTerminal(id: made.id))
            } catch {
                failure = ServersError.line(error)
            }
        }
    }
}

/// An open terminal: its name, and the thread it belongs to.
struct TerminalRow: View {
    let home: EnvironmentClient
    let terminal: ServerTerminal
    @Environment(ShellNavigator.self) private var navigator
    @Environment(AppModel.self) private var model

    var body: some View {
        Button { navigator.detailStack.append(Route.serverTerminal(id: terminal.id)) } label: {
            ServerPageLine(icon: .terminal, title: terminal.title, detail: terminal.sessionId.map { threadTitle($0, home: home, model.registry) })
        }
        .buttonStyle(.pressable)
        .tcRow()
        .accessibilityIdentifier("terminal-row-\(terminal.id)")
    }
}

/// A thread by the name he reads, for an id as home's rows keep it.
@MainActor
func threadTitle(_ key: String, home: EnvironmentClient, _ registry: ClientRegistry) -> String {
    let place = ServerTerminalList.place(key, home: home.environment.id)
    return registry.client(place.environmentId)?.session(place.sessionId)?.title ?? "A thread no longer here"
}
