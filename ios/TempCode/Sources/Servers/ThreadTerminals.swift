import SwiftUI
import TempCodeClient
import TempCodeContract

/// The way from a thread to its shells on his servers, over its composer: the server, and whose shell it is. A press
/// shows it live, where he can take over (`TerminalPage`); several are picked from a menu. Nothing while none is open.
struct ThreadTerminals: View {
    let client: EnvironmentClient
    let work: ServerWork
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator

    var body: some View {
        let home = serversHome(model.registry)
        let open = home.flatMap { home in home.servers.state.map { ServerTerminalList.of(work, on: client.environment.id, home: home.environment.id, in: $0) } } ?? []
        Group {
            if let first = open.first {
                if open.count == 1 {
                    Button { show(first) } label: { card(first.server, first.his ? "You have the keyboard" : first.label) }
                } else {
                    Menu {
                        ForEach(open) { terminal in
                            Button { show(terminal) } label: {
                                Text(terminal.server)
                                Text(terminal.his ? "You have the keyboard" : terminal.label)
                            }
                        }
                    } label: {
                        card("\(open.count) terminals", open.contains(where: \.his) ? "You have a keyboard" : first.server)
                    }
                }
            }
        }
        .buttonStyle(.pressable)
        .accessibilityIdentifier("thread-terminals")
        .task(id: home?.environment.id) { await home?.servers.watch() }
    }

    private func show(_ terminal: ServerWork.Terminal) {
        navigator.detailStack.append(Route.serverTerminal(id: terminal.id))
    }

    private func card(_ title: String, _ detail: String) -> some View {
        ThreadCard {
            HStack(spacing: Layout.rowGap) {
                Glyph(.terminal).foregroundStyle(Ink.muted)
                Text(title).textStep(.title, weight: .medium).lineLimit(1).layoutPriority(1)
                Text(detail).textStep(.meta).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                Glyph(.chevronRight, size: .small).foregroundStyle(Ink.muted)
            }
        }
        .contentShape(Rectangle())
    }
}
