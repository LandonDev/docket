import SwiftUI
import TempCodeClient
import TempCodeContract

/// A shell of his own on a server, opened at the size this phone will give it.
@MainActor
enum NewTerminal {
    /// The terminal the page opens next has the keyboard at once: he pressed New Terminal to type.
    static var typesIn: String?

    static func open(on serverId: String, home: EnvironmentClient, session: String? = nil, folder: String? = nil) async throws -> ServerTerminal {
        let screen = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.effectiveGeometry.coordinateSpace.bounds.size }.first
        // the bar, the key row and the keyboard take about half of a phone's height
        let room = screen.flatMap { TerminalGlass.holds(CGSize(width: $0.width, height: $0.height / 2), at: TerminalFont.now) } ?? .init(cols: 80, rows: 24)
        let made = try await home.servers.call(Methods.ServersTerminalOpen.self, .init(serverId: serverId, sessionId: session, cols: room.cols, rows: room.rows, folder: folder))
        typesIn = made.id
        return made
    }
}

/// The type size he reads terminals at, on this phone.
enum TerminalFont {
    static let key = "terminal.fontSize"
    @MainActor static var now: Double { (UserDefaults.standard.object(forKey: key) as? Double) ?? TerminalRoom.usual }
}

/// A terminal on a server, live (docs/agents/servers.md "4. Terminal stream"): the screen, the keys a phone's keyboard
/// lacks, and who drives. A phone that watches sees the driver's whole screen and shapes nothing.
struct TerminalPage: View {
    let terminalId: String

    var body: some View {
        ServersKept { home, state in
            TerminalBody(home: home, state: state, terminalId: terminalId)
                .id(terminalId)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("terminal-page")
    }
}

private struct TerminalBody: View {
    let home: EnvironmentClient
    let state: ServersState
    let terminalId: String
    @Environment(ShellNavigator.self) private var navigator
    @Environment(AppModel.self) private var model
    @State private var stream: TerminalStream?
    @State private var ending = false
    @State private var failure: String?
    @State private var opening = false
    @AppStorage(TerminalFont.key) private var points = TerminalRoom.usual

    private var terminal: ServerTerminal? { state.terminals.first { $0.id == terminalId } }
    private var server: ServerRow? { terminal.flatMap { t in state.servers.first { $0.id == t.serverId } } }

    var body: some View {
        // his own is his to type in at once, and one he just opened may not be in the state yet; an agent's is watched
        // until he takes over
        let drives = if case .owner? = terminal?.openedBy { true } else { NewTerminal.typesIn == terminalId }
        let others = server.map { ServerTerminalList.open(on: $0.id, in: state) } ?? []
        let title = server?.name ?? "Terminal"
        VStack(spacing: 0) {
            if let stream {
                TerminalScreen(stream: stream, points: $points) {
                    if server != nil {
                        Button("New Terminal", action: another).tcButton(.secondary, size: .small).disabled(opening)
                    }
                }
            } else {
                Color.clear
            }
        }
        .onAppear { if stream == nil { stream = home.servers.terminals.take(terminalId, drives: drives) } }
        .onDisappear {
            guard stream != nil else { return }
            stream = nil
            home.servers.terminals.release(terminalId)
        }
        .navigationTitle(title)
        .tcTitle(title, opensMenu: others.count > 1) {
            ForEach(others, id: \.id) { other in
                Button { show(other.id) } label: {
                    if other.id == terminalId { Label(label(other), icon: .checkmark) } else { Text(label(other)) }
                }
            }
        }
        .tabBarChrome(hidden: true)
        .toolbar {
            if let stream {
                ToolbarItem(placement: .primaryAction) { TerminalVerb(stream: stream, agent: terminal?.sessionId != nil, failure: $failure) }
                ToolbarItem(placement: .primaryAction) { menu(stream) }
            }
        }
        .alert("End this terminal?", isPresented: $ending) {
            Button("Cancel", role: .cancel) {}
            Button("End", role: .destructive, action: end)
        } message: {
            Text("What runs in it will end.")
        }
        .alert(failure ?? "", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK", role: .cancel) {}
        }
    }

    private func label(_ terminal: ServerTerminal) -> String {
        terminal.sessionId.map { threadTitle($0, home: home, model.registry) } ?? terminal.title
    }

    private func menu(_ stream: TerminalStream) -> some View {
        Menu("Terminal actions", icon: .ellipsis) {
            Button("Paste", icon: .docOnDoc) { TerminalGlasses.shared.of(terminalId).paste() }
                .disabled(!stream.mine)
            Button("Copy the Screen", icon: .docOnDoc) { UIPasteboard.general.string = TerminalGlasses.shared.of(terminalId).screen }
            Divider()
            Button("Larger Text", icon: .textformatSizeLarger) { points = min(TerminalRoom.largest, points + 1) }
                .disabled(points >= TerminalRoom.largest)
            Button("Smaller Text", icon: .textformatSizeSmaller) { points = max(TerminalRoom.smallest, points - 1) }
                .disabled(points <= TerminalRoom.smallest)
            let lent = ServerSaid.lent(terminal, in: state)
            if !lent.isEmpty {
                // each copies its command, as on the desktop
                Section("Can sign in to") {
                    ForEach(lent, id: \.id) { other in
                        Button(other.name, icon: .docOnDoc) { UIPasteboard.general.string = ServerSaid.ssh(other) }
                    }
                }
            }
            if server != nil {
                Divider()
                Button("New Terminal", icon: .terminal, action: another).disabled(opening)
                if let server {
                    Button("Files", icon: .folder) { navigator.detailStack.append(Route.serverFolder(serverId: server.id, path: nil)) }
                }
            }
            if terminal?.state == .open {
                Divider()
                Button("End Terminal…", icon: .xmarkCircle, role: .destructive) { ending = true }
            }
        }
        .accessibilityIdentifier("terminal-menu")
    }

    /// Another terminal in this one's place, so Back still leads to the server.
    private func show(_ id: String) {
        guard id != terminalId else { return }
        if navigator.detailStack.isEmpty {
            navigator.detailRoot = .serverTerminal(id: id)
        } else {
            navigator.detailStack.removeLast()
            navigator.detailStack.append(Route.serverTerminal(id: id))
        }
    }

    private func another() {
        guard let server else { return }
        opening = true
        Task {
            defer { opening = false }
            do { show(try await NewTerminal.open(on: server.id, home: home).id) } catch { failure = ServersError.line(error) }
        }
    }

    private func end() {
        Task {
            do { _ = try await home.servers.call(Methods.ServersTerminalClose.self, .init(terminalId: terminalId)) } catch { failure = ServersError.line(error) }
        }
    }
}

/// Take Over while someone else has the keyboard, Hand Back on a thread's terminal while he has it; nothing where
/// neither can be pressed.
struct TerminalVerb: View {
    let stream: TerminalStream
    /// A thread opened it.
    let agent: Bool
    @Binding var failure: String?
    @State private var busy = false

    var body: some View {
        // not before the shell says who drives: on one he just opened it would flash
        if stream.status == .live, stream.toldDriver, !stream.mine || agent {
            Button(stream.mine ? "Hand Back" : "Take Over", action: press)
                .disabled(busy)
                .accessibilityIdentifier("terminal-verb")
        }
    }

    private func press() {
        let take = !stream.mine
        busy = true
        Task {
            defer { busy = false }
            do {
                try await stream.drive(take)
                TerminalGlasses.shared.of(stream.terminalId).focus(take)
            } catch {
                failure = take ? "Couldn’t take over. \(ServersError.line(error))" : "Couldn’t hand it back. \(ServersError.line(error))"
            }
        }
    }
}

/// The live screen with what stands under it: why it stopped, or the keys while he drives. The page and a thread's own
/// card both hold it.
struct TerminalScreen<After: View>: View {
    let stream: TerminalStream
    @Binding var points: Double
    /// Beside the line of one that ended.
    @ViewBuilder let after: () -> After
    @State private var link: URL?
    @State private var typing = false
    /// A wait or a drop shorter than a moment is not spoken of.
    @State private var slow = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(spacing: 0) {
            ZStack {
                if stream.size == nil, let why {
                    EmptyState(why) { foot }
                } else {
                    TerminalSeat(stream: stream, points: points, mine: stream.mine, onZoom: { points = $0 }, onLink: { link = $0 }, onFocus: { typing = $0 })
                        .accessibilityLabel("Terminal")
                    if stream.status == .opening, slow {
                        ProgressView().accessibilityLabel("Opening the terminal")
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            if stream.size != nil, let why {
                HStack(spacing: Layout.rowGap) {
                    Text(why)
                        .textStep(.meta, tint: Ink.foreground)
                        .lineLimit(3)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    foot
                }
                .padding(.horizontal, Layout.textEdge)
                .padding(.vertical, Layout.rowVertical)
                .frame(minHeight: Layout.rowHeight)
                .background(Surface.sidebar)
                .accessibilityIdentifier("terminal-line")
            } else if stream.mine, !HardwareKeyboard.shared.connected || HardwareKeyboard.shared.softwareUp {
                TerminalKeyRow(terminalId: stream.terminalId, typing: typing)
            }
        }
        .holdsDeskKeys(.field, while: typing)
        .task(id: stream.status) {
            slow = false
            guard stream.status == .opening || stream.status == .again else { return }
            try? await Task.sleep(for: stream.status == .again ? .seconds(1) : .milliseconds(400))
            if !Task.isCancelled { slow = true }
        }
        // A server chose this address: he sees all of it before it opens.
        .confirmationDialog(link?.absoluteString ?? "", isPresented: Binding(get: { link != nil }, set: { if !$0 { link = nil } }), titleVisibility: .visible, presenting: link) { url in
            Button("Open Link") { openURL(url) }
            Button("Copy Link") { UIPasteboard.general.string = url.absoluteString }
        }
    }

    private var why: String? {
        switch stream.status {
        case .ended(let end): end.line
        case .refused(let words): words
        case .again where slow: "Reconnecting"
        case .again, .live, .opening: nil
        }
    }

    @ViewBuilder private var foot: some View {
        switch stream.status {
        case .ended: after()
        case .refused, .again: Button("Retry") { stream.retry() }.tcButton(.secondary, size: .small)
        case .live, .opening: EmptyView()
        }
    }
}

/// The keys a phone's keyboard lacks, over it: Esc, Tab, Ctrl for the next key, and the arrows, which repeat while held.
private struct TerminalKeyRow: View {
    let terminalId: String
    let typing: Bool
    @State private var control = false
    @Environment(\.displayScale) private var scale

    private var glass: TerminalGlass { TerminalGlasses.shared.of(terminalId) }

    var body: some View {
        HStack(spacing: 0) {
            key("Esc") { press(.escape) }
            key("Tab") { press(.tab) }
            key("Ctrl", held: control) {
                control.toggle()
                glass.control = control
                if control, !typing { glass.focus(true) }
            }
            .accessibilityAddTraits(control ? .isSelected : [])
            arrow(.tcArrowLeft, "Left", .left)
            arrow(.arrowDown, "Down", .down)
            arrow(.arrowUp, "Up", .up)
            arrow(.tcArrowRight, "Right", .right)
            Button { glass.focus(!typing) } label: {
                cap { Glyph(typing ? .chevronDown : .keyboard) }
            }
            .buttonStyle(.pressable)
            .accessibilityLabel(typing ? "Hide the Keyboard" : "Show the Keyboard")
            .accessibilityIdentifier("key-keyboard")
        }
        .padding(.horizontal, Layout.washInset)
        // as the keyboard's own keys: past this size its words would touch
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .background(Surface.sidebar)
        .overlay(alignment: .top) { Edge.border.frame(height: Hairline.thickness(scale: scale)) }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Terminal keys")
        // Ctrl lasts for one key, wherever that key was pressed.
        .onReceive(NotificationCenter.default.publisher(for: .terminalControlDone)) { _ in control = glass.control }
    }

    private func press(_ key: TerminalKey) {
        glass.press(key)
        control = false
    }

    private func arrow(_ icon: Icon, _ name: String, _ key: TerminalKey) -> some View {
        Button { press(key) } label: { cap { Glyph(icon) } }
            .buttonStyle(.pressable)
            .buttonRepeatBehavior(.enabled)
            .accessibilityLabel(name)
            .accessibilityIdentifier("key-\(key.rawValue)")
    }

    private func key(_ name: String, held: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            cap(held: held) { Text(name).font(TextStep.meta.font.weight(.medium)) }
        }
        .buttonStyle(.pressable)
        .accessibilityIdentifier("key-\(name.lowercased())")
    }

    private func cap(held: Bool = false, @ViewBuilder _ face: () -> some View) -> some View {
        face()
            .foregroundStyle(held ? Tint.primaryInk : Ink.foreground)
            .frame(maxWidth: .infinity, minHeight: Layout.hitTarget)
            .background {
                if held { RoundedRectangle.rowCorner.fill(Tint.primary).padding(Layout.emptyGap) }
            }
            .contentShape(Rectangle())
    }
}

/// The terminal's own view, which outlives this screen (`TerminalGlasses`), in the room SwiftUI gives it.
private struct TerminalSeat: UIViewRepresentable {
    let stream: TerminalStream
    let points: Double
    let mine: Bool
    let onZoom: (Double) -> Void
    let onLink: (URL) -> Void
    let onFocus: (Bool) -> Void

    func makeUIView(context: Context) -> UIView { UIView() }

    func updateUIView(_ seat: UIView, context: Context) {
        let glass = TerminalGlasses.shared.of(stream.terminalId)
        glass.chosen = points
        glass.onZoom = onZoom
        glass.onLink = onLink
        glass.onFocus = onFocus
        glass.drives(mine)
        if glass.superview !== seat {
            glass.frame = seat.bounds
            glass.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            seat.addSubview(glass)
        }
        if glass.stream !== stream { glass.show(stream) }
    }

    static func dismantleUIView(_ seat: UIView, coordinator: ()) {
        // another screen may have taken it since
        for case let glass as TerminalGlass in seat.subviews {
            glass.focus(false)
            glass.hide()
            glass.removeFromSuperview()
        }
    }
}
