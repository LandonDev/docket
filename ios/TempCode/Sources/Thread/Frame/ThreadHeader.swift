import SwiftUI
import TempCodeClient
import TempCodeContract

/// The navigation bar's leading item, after Back (`ThreadTitleRoom` gives it
/// its width), the way every screen's title stands: the thread's title, and under it one quiet line read off
/// `ThreadHeaderLine`: the status mark, the type tinted (a subagent's role)
/// and the account; never the model or a clock, which the composer's row
/// and the slot above it say. The host
/// leads that line only when more than one is paired, and only when it
/// fits; the line drops the host, then compacts, before the title does.
/// Long-press (or Rename… in the menu) swaps the title for a field in
/// place; Done or losing focus commits. In compact height (folded
/// landscape) the bar is 32 pt and has no room for the line: the mark leads
/// the title on one line and the words go (`ThreadHeaderLine.compactHeight`);
/// the switch between the two forms animates nothing.
///
/// The account's sheet hangs off this view, outside the fitted line: each
/// form the line can take (`ViewThatFits`) is a view of its own, and a sheet
/// hung off the chip inside one closed whenever the line fitted again (the
/// status mark arriving, his pick changing the chip's own label, a turn).
struct ThreadHeader: View {
    let client: EnvironmentClient
    let session: SessionMeta?
    /// The title to keep showing once the session is gone.
    let fallbackTitle: String?
    /// The host's name when more than one host is paired, else nil.
    let hostName: String?
    /// The project's name in its shell: the title, with no line under it
    /// (`ThreadHeaderLine.subtitle`). Rename still opens the field in place.
    var shellTitle: String?
    @Binding var renaming: Bool
    @Binding var draft: String
    /// The screen runs `client.rename` with the trimmed draft.
    let onCommit: () -> Void
    /// Long-press and the accessibility action; the screen checks `operateBlock` first.
    let onBeginRename: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    /// The account sheet is up (AccountMenu.swift): the chip in the line asks, this view presents.
    @State private var accountOpen = false

    private var compactHeight: Bool { verticalSizeClass == .compact }

    var body: some View {
        // From the bar's leading edge, as every screen's title is: a subagent's title and its subtitle too.
        VStack(alignment: .leading, spacing: 1) {
            if renaming {
                InlineTitleField(draft: $draft, original: session?.title ?? "", onCommit: onCommit, onCancel: { renaming = false })
            } else if let shellTitle {
                // The bar names the project; the strip's chip says the thread and its state.
                Text(shellTitle)
                    .textStep(.screen)
                    .lineLimit(1)
                    // A little smaller before a name is cut: at a large text size the bar has the same room.
                    .minimumScaleFactor(0.85)
                    .truncationMode(.tail)
                // Which account it spends from, and the way to another, as every other thread's line has it.
                if !compactHeight, let session, client.accountScope(session) != nil {
                    AccountChipButton(client: client, session: session, open: { accountOpen = true })
                        .font(.caption)
                }
            } else if compactHeight {
                // One line: the mark says the state, the words wait for the tall pose.
                HStack(spacing: 6) {
                    if let session, case let line = ThreadHeaderLine(session: session, hostName: hostName), line.mark != .empty {
                        HeaderMark(status: session.status, spinning: line.mark == .spinner)
                    }
                    titleText
                }
                .contentShape(Rectangle())
                .onLongPressGesture(minimumDuration: 0.4) { if session != nil { onBeginRename() } }
            } else {
                titleText
                    .contentShape(Rectangle())
                    // On the title only: inside the field the long-press is the cursor's.
                    .onLongPressGesture(minimumDuration: 0.4) { if session != nil { onBeginRename() } }
                if let session, let line = ThreadHeaderLine.subtitle(session: session, hostName: hostName, inShell: false) {
                    Subtitle(client: client, line: line, session: session, onAccount: { accountOpen = true })
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .sensoryFeedback(.impact(weight: .light), trigger: renaming) { was, now in !was && now }
        // One element to read; while renaming the field stays its own, so VoiceOver can edit it.
        .accessibilityElement(children: renaming ? .contain : .combine)
        .accessibilityAddTraits(.isHeader)
        .accessibilityAction(named: "Rename") { if shellTitle == nil { onBeginRename() } }
        .sheet(isPresented: $accountOpen) {
            if let session { AccountMenu(client: client, session: session) }
        }
    }

    /// The title, cross-fading when it changes.
    private var titleText: some View {
        ZStack {
            Text(title)
                .textStep(.screen)
                .lineLimit(1)
                .truncationMode(.tail)
                .id(title)
                .transition(Motion.swap(reduced: reduceMotion))
        }
        .animation(Motion.crossFade, value: title)
    }

    private var title: String {
        guard let session else { return fallbackTitle ?? "Thread" }
        if session.title.isEmpty { return session.parentId == nil ? "Untitled" : "Subagent" }
        return session.title
    }

    /// The one line under the title.
    private struct Subtitle: View {
        let client: EnvironmentClient
        let line: ThreadHeaderLine
        let session: SessionMeta
        /// A tap on the account chip: the header opens its sheet.
        let onAccount: () -> Void

        var body: some View {
            HStack(spacing: 6) {
                if line.mark != .empty {
                    HeaderMark(status: session.status, spinning: line.mark == .spinner)
                        .transition(.opacity)
                }
                ViewThatFits(in: .horizontal) {
                    HeaderParts(client: client, session: session, parts: line.parts, onAccount: onAccount)
                    HeaderParts(client: client, session: session, parts: line.withoutHost, onAccount: onAccount)
                    HeaderParts(client: client, session: session, parts: line.compact, onAccount: onAccount)
                }
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .animation(Motion.crossFade, value: line.mark)
        }
    }
}

/// The header as the bar holds it: it reads the thread's meta itself. A meta push moves the title, the status
/// mark or the account's name, and nothing else of the screen; read here, it runs this view and not the
/// screen's body. It keeps the last title the session had, for the header once the thread is gone.
struct ThreadHeaderHost: View {
    let client: EnvironmentClient
    let sessionId: String
    /// The host's name when more than one host is paired, else nil.
    let hostName: String?
    /// The project's name in its shell (`ThreadHeader.shellTitle`).
    var shellTitle: String?
    @Binding var renaming: Bool
    @Binding var draft: String
    let onCommit: () -> Void
    let onBeginRename: () -> Void
    @State private var lastTitle: String?

    var body: some View {
        let session = client.session(sessionId)
        ThreadHeader(client: client, session: session, fallbackTitle: lastTitle, hostName: hostName, shellTitle: shellTitle, renaming: $renaming, draft: $draft, onCommit: onCommit, onBeginRename: onBeginRename)
            .onChange(of: session?.title, initial: true) {
                if let title = session?.title, !title.isEmpty { lastTitle = title }
            }
    }
}

/// The status mark in the subtitle: the kit's `StatusDot`, drawing what
/// `ThreadHeaderLine` decided (the spinner for starting, and for an idle
/// root whose subagents still work; its own mark otherwise). The dot's
/// column scales with the kit's own metric.
struct HeaderMark: View {
    let status: SessionStatus
    let spinning: Bool

    var body: some View {
        StatusDot(status: status, running: spinning)
    }
}

/// The subtitle's parts side by side, 8 pt apart, told apart by their own
/// weight (the type and a status word in medium, the rest regular, all in the
/// muted ink: a type's tint colours its glyph, never words), never by a dot between them.
private struct HeaderParts: View {
    let client: EnvironmentClient
    let session: SessionMeta
    let parts: [ThreadHeaderLine.Part]
    let onAccount: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            ForEach(Array(parts.enumerated()), id: \.offset) { _, part in
                HeaderPartView(client: client, session: session, part: part, onAccount: onAccount)
            }
        }
    }
}

/// One part of the subtitle. Slot (a): thread 22 replaces the `.host` body
/// with its chip and dot. `.account` is thread 24's chip, drawn here with its
/// tap handed up (`AccountChipButton`, AccountMenu.swift): the header owns the sheet.
struct HeaderPartView: View {
    let client: EnvironmentClient
    let session: SessionMeta
    let part: ThreadHeaderLine.Part
    /// A tap on the account chip.
    let onAccount: () -> Void

    var body: some View {
        switch part {
        case .host(let name):
            Text(name)
        case .master:
            Text("Master")
        case .type(let type):
            Text(type.label).fontWeight(.medium)
        case .agent(let agent):
            Text(agent.label)
        case .account:
            AccountChipButton(client: client, session: session, open: onAccount)
        case .words(let words, let detail):
            HStack(spacing: 6) {
                Text(words).fontWeight(detail == nil ? .regular : .medium)
                if let detail {
                    Text(detail)
                }
            }
        }
    }
}

/// The title as a field, in place: focus lands on appear, Done or losing
/// focus commits a trimmed, non-empty, changed draft and anything else reverts.
struct InlineTitleField: View {
    @Binding var draft: String
    let original: String
    let onCommit: () -> Void
    let onCancel: () -> Void
    @FocusState private var focused: Bool
    /// Done and the focus leaving both end the edit; the first one wins.
    @State private var ended = false

    var body: some View {
        TextField("Title", text: $draft)
            .textStep(.screen)
            .multilineTextAlignment(.leading)
            .submitLabel(.done)
            .textInputAutocapitalization(.sentences)
            .focused($focused)
            .onSubmit(commit)
            .onChange(of: focused) { _, now in if !now { commit() } }
            .onAppear { focused = true }
            .frame(maxWidth: .infinity)
            .accessibilityIdentifier("thread-title-field")
    }

    private func commit() {
        guard !ended else { return }
        ended = true
        let title = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        if !title.isEmpty, title != original {
            onCommit()
        } else {
            onCancel()
        }
    }
}

/// The room the thread's title has as the bar's leading item. The bar asks a
/// leading item for its ideal width and gives it that, so a long title would
/// run under the trailing buttons; here the ideal is the title's own width up
/// to the room the bar leaves (the screen less Back and the trailing group at
/// its widest), and the title truncates inside it. While renaming the field
/// takes the whole room (the trailing group leaves).
struct ThreadTitleRoom: ViewModifier {
    let barWidth: CGFloat
    let renaming: Bool
    /// More of the bar held by others: in the iPad's desk the sidebar button before the title and the Panel button
    /// after the trailing group (`deskReserve`); 0 on a phone and the Duo.
    var reserve: CGFloat = 0

    /// Back's glass with its margin and gap, measured in the bar.
    static let leadingReserve: CGFloat = 72
    /// The trailing group at its widest (flag, notes, agents and More in one glass capsule) with its margin.
    static let trailingReserve: CGFloat = 160
    /// A phone's and the Duo's: one button holds what Notes and the agents button held apart.
    static let phoneTrailingReserve = trailingReserve - Layout.hitTarget
    /// The project's plan flag, an item of its own before the group, with the gap the bar wants after a title: with less
    /// the system puts items away behind a "…" of its own.
    static let planReserve: CGFloat = 84
    /// A title never narrower than two touch widths, so its first word reads.
    static let minimum = Layout.hitTarget * 2
    /// The desk's sidebar button and Panel button, each a touch target in its own glass with the gap between glasses.
    static let deskReserve = 2 * (Layout.hitTarget + GlassMetrics.mergeSpacing)

    func body(content: Content) -> some View {
        let room = max(Self.minimum, barWidth - Self.leadingReserve - reserve - (renaming ? 0 : DeskDevice.pad ? Self.trailingReserve : Self.phoneTrailingReserve))
        CappedWidth(room: room, fill: renaming) { content }
    }
}

/// Its one child at its ideal width up to `room` (or at `room` when `fill`), so a
/// bar that asks for the ideal width gets one that fits.
private struct CappedWidth: SwiftUI.Layout {
    let room: CGFloat
    let fill: Bool

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let child = subviews.first else { return .zero }
        let width = fill ? room : min(child.sizeThatFits(.unspecified).width, room)
        return child.sizeThatFits(ProposedViewSize(width: width, height: proposal.height))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
    }
}
