import SwiftUI
import TempCodeClient
import TempCodeContract

/// One row of the board's Updates, the master's account (docs/IOS-DESIGN.md
/// "Master: the batch is the hero", "Updates"; the desktop's
/// master/AccountRows.tsx). An update is `time | sentence` on the time
/// column: medium in `foreground` while he has not seen it, regular and muted
/// once he has; no dot, no bar, no count. Under the unseen ones stands the
/// rule ("You last looked at 10:41 PM", a hairline, Mark seen, and before it
/// Summarize while more than two are unseen), then what he has seen behind
/// one fold. A summary he asked for is led by the word "Summary". A thread's line (shown on his press) is one
/// quieter line: the thread's name, then its words; what happened to a
/// thread is a sentence with its glyph. His own message reads "You …" and
/// lands on it in the chat.
struct BoardAccountRow: View {
    let item: BoardAccount.Item
    let feed: BoardFeed
    let now: Int
    /// The update the head held a moment ago, joining Updates as a newer one arrives while he looks.
    var rising = false
    /// Where a thread line's thread opens, at the row of its post or its decision where the host names one; nil
    /// when the board no longer lists it.
    let link: (String, Int?) -> Route?
    let block: ActionBlock?
    /// His message's row in the master's chat.
    let onJump: (Int?) -> Void
    /// A tap on one of the master's updates: the chat goes to where it was posted (its time, its row).
    let onUpdate: (Int, Int) -> Void
    let onMarkSeen: (Int) -> Void
    /// His order to the master to sum its past updates up in one; nil on a host that has no such order.
    var onSummarize: (() -> Void)?
    /// Why Summarize is off (`EnvironmentClient.summarizeBlock`): the host takes the order from his own key
    /// alone, so a key that may not approve has no such press.
    var summarizeBlock: ActionBlock?
    let onOlder: (_ retry: Bool) -> Void
    let onRetry: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .caption) private var timeColumn = MasterLayout.timeColumn

    var body: some View {
        switch item {
        case .head:
            EmptyView()
        case .update(_, let at, let text, let unseen, let seq, let summary):
            // A summary says so before its sentence, as a thread's line names its thread: in the tone the
            // sentence is not.
            let lead: Text = Text(BoardAccount.summaryWord)
                .font(TextStep.title.font.weight(unseen ? .regular : .medium))
                .foregroundStyle(unseen ? Ink.muted : Ink.foreground)
            let row = timed(at) {
                (summary ? Text("\(lead) \(text)") : Text(text))
                    .textStep(.title, weight: unseen ? .medium : .regular, tint: unseen ? Ink.foreground : Ink.muted)
                    // The master's own words are what he came for: three lines hold a status of the cap's hundred characters.
                    .lineLimit(typeSize.isAccessibilitySize ? nil : MasterLayout.updateLines)
                    .multilineTextAlignment(.leading)
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel("\(unseen ? "\(BoardAccount.unseenLabel). " : "")\(summary ? "\(BoardAccount.summaryWord). " : "")\(time(at)). \(text)")
            // A tap goes to that moment in the master's chat (Landon: "Clicking on a message in the timeline should
            // jump the transcript to then"); from a host that names no row the update is plain.
            Group {
                if let seq {
                    Button { onUpdate(at, seq) } label: { row }
                        .buttonStyle(.pressableStatic)
                        .accessibilityHint(BoardAccount.updateHint)
                } else {
                    row
                }
            }
            // The head's own entrance, for the update it held; no wash: he saw it arrive there.
            .modifier(ArrivalRise(active: rising))
            .modifier(SeenWatch(at: unseen ? at : nil, feed: feed))
            .accessibilityIdentifier(unseen ? "board-update-unseen" : "board-update")
        case .said(_, let at, let who, let text, let mark, let sessionId, let seq):
            let line = timed(at, quiet: true) {
                HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                    saidMark(mark)
                    Group {
                        if who.isEmpty {
                            Text(text).font(TextStep.meta.font).foregroundStyle(Ink.muted)
                        } else {
                            Text("\(Text(who).font(TextStep.meta.font.weight(.medium)).foregroundStyle(Ink.foreground)) \(Text(text).font(TextStep.meta.font).foregroundStyle(Ink.muted))")
                        }
                    }
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                    .multilineTextAlignment(.leading)
                }
            }
            .accessibilityElement(children: .combine)
            if let route = sessionId.flatMap({ link($0, seq) }) {
                line.background(NavigationLink(value: route) { EmptyView() }.opacity(0))
            } else {
                line
            }
        case .you(_, let at, let text, let seq):
            Button { onJump(seq) } label: {
                timed(at, quiet: true) {
                    Text("\(Text(BoardAccount.youWord).font(TextStep.meta.font.weight(.medium)).foregroundStyle(Ink.foreground)) \(Text(text).font(TextStep.meta.font).foregroundStyle(Ink.muted))")
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                        .multilineTextAlignment(.leading)
                }
            }
            .buttonStyle(.pressableStatic)
            .accessibilityLabel(BoardAccount.jumpLabel(time: time(at), text: text))
        case .day(_, let label):
            Text(label)
                .textStep(.heading)
                .lineLimit(1)
                .padding(.horizontal, Layout.textEdge)
                .padding(.top, Layout.rowVertical)
                .frame(maxWidth: .infinity, minHeight: ButtonMetrics.small, alignment: .bottomLeading)
                .accessibilityAddTraits(.isHeader)
        case .more(let count, let open):
            fold(BoardAccount.moreWords(count), open: open) { feed.more.toggle() }
                .accessibilityIdentifier("board-updates-more")
        case .rule(let lookedAt, let never, let newest, let day, let summarize, let summarizing):
            rule(BoardAccount.ruleWords(lookedAt: lookedAt, never: never, day: day) { MasterBoard.clockTime($0) }, newest: newest, summarize: summarize, summarizing: summarizing)
                // A row the list has mounted can still be under its foot or its pinned heading: the rule shows only
                // where it can be read, and until then the head keeps the way to it.
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { feed.ruleFrame($0) }
                .onDisappear { feed.ruleFrame(nil) }
        case .earlier(let open, let seen):
            fold(BoardAccount.earlierWords(seen: seen), open: open) { feed.earlier.toggle() }
                .accessibilityIdentifier("board-updates-earlier")
        case .older(let busy, let unseen):
            older(busy: busy, unseen: unseen)
        case .loading:
            Bones(label: BoardAccount.loadingLabel) {
                ForEach(0..<3, id: \.self) { _ in
                    timed(0) {
                        Text(accountSample)
                            .textStep(.title)
                            .lineLimit(1)
                    }
                }
            }
        case .failed:
            HStack(spacing: Layout.rowGap) {
                Text(BoardAccount.failedWords)
                    .textStep(.meta, tint: Tint.destructiveText)
                Spacer(minLength: Layout.rowGap)
                PillButton(BoardAccount.retryWords, icon: .arrowClockwise, action: onRetry)
            }
            .padding(.horizontal, Layout.textEdge)
            .frame(minHeight: Layout.rowHeight)
        }
    }

    /// A line led by its time on the time column; at an accessibility size the time stands over the words, which
    /// then keep the whole width. `quiet`: a thread's line, tighter than an update.
    private func timed(_ at: Int, quiet: Bool = false, @ViewBuilder words: () -> some View) -> some View {
        let large = typeSize.isAccessibilitySize
        let layout = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: MasterLayout.lineGap)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Layout.rowGap))
        return layout {
            // Its age under an hour, its clock time after; the column is as wide as the widest of them, so a
            // time that changes its words moves nothing beside it.
            Text(at > 0 ? time(at) : "12:08 PM")
                .textStep(.stamp)
                .monospacedDigit()
                .lineLimit(1)
                .frame(width: large ? nil : timeColumn, alignment: .leading)
            words()
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, Layout.textEdge)
        // A thread's line is tighter than an update, with enough air that two two-line ones do not read as one paragraph.
        .padding(.vertical, quiet ? Layout.rowVertical / 2 : Layout.rowVertical)
        .frame(minHeight: quiet ? ButtonMetrics.small : nil)
        .contentShape(Rectangle())
    }

    /// A line's time as the list says it (`BoardAccount.timeWords`), read again at each of the board's ticks.
    private func time(_ at: Int) -> String {
        BoardAccount.timeWords(at: at, now: now) { MasterBoard.clockTime($0) }
    }

    @ViewBuilder
    private func saidMark(_ mark: BoardAccount.SaidMark?) -> some View {
        switch mark {
        case .done?: MetaGlyph(.checkmark, label: "Done")
        case .limit?: MetaGlyph(.clock, label: "Usage limit")
        case .failed?: MetaGlyph(.exclamationmarkCircle, tint: Tint.destructive, label: "Failed")
        case nil: EmptyView()
        }
    }

    /// A fold's line: its chevron at the end of the time column, its words where the lines it opens start.
    private func fold(_ words: String, open: Bool, action: @escaping () -> Void) -> some View {
        Button {
            withAnimation(open ? Motion.collapse : Motion.expand, action)
        } label: {
            HStack(spacing: Layout.rowGap) {
                Glyph(.chevronRight, size: .small)
                    .foregroundStyle(Ink.muted)
                    .rotationEffect(.degrees(open ? 90 : 0))
                    .frame(width: typeSize.isAccessibilitySize ? nil : timeColumn, alignment: .trailing)
                Text(words)
                    .textStep(.meta)
                    .monospacedDigit()
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, Layout.textEdge)
            .frame(minHeight: Layout.rowHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressableStatic)
        .accessibilityValue(open ? "Open" : "Closed")
    }

    /// Where what he has seen begins: when he last looked, a hairline, Mark seen, and before it Summarize while
    /// more than two updates are unseen (docs/IOS-DESIGN.md "Summarize"). In a width too narrow for the words
    /// beside two presses the words take a line of their own over them, and beside one they give way to it; at
    /// an accessibility size the words always stand above.
    private func rule(_ words: String, newest: Int, summarize: Bool, summarizing: Bool) -> some View {
        // A key that may only read takes the split as any other and has neither press; a host out of reach keeps
        // them, off, until it is back.
        let readOnly = block.map { !$0.isTransient } ?? false
        let press = Button(BoardAccount.markSeenWords) { onMarkSeen(newest) }
            .tcButton(.ghost, size: .small)
            // Its two words stay on one line at every text size: the hairline is what gives way.
            .fixedSize()
            .disabled(feed.marking || block != nil)
            .padding(.trailing, -ButtonMetrics.smallPadding)
            .accessibilityHint(block.map { $0.text(now: Double(now)) } ?? "Marks every update seen")
            .accessibilityIdentifier("board-mark-seen")
        // His order to the master: busy from his touch until the host has taken it, then for as long as the
        // master writes (the host's word, so another device and a relaunch show it too). It cannot be pressed
        // twice, and a refusal leaves it to press again.
        let busy = summarizing || feed.reader.ordering
        let sum = onSummarize.flatMap { summarize && (summarizeBlock?.isTransient ?? true) ? $0 : nil }
        let summarizePress = sum.map { sum in
            Button(action: sum) {
                // The word keeps its place while the spinner shows, so nothing beside it moves.
                Text(BoardAccount.summarizeWords)
                    .opacity(busy ? 0 : 1)
                    .overlay { if busy { ProgressView().controlSize(.mini) } }
            }
            .tcButton(.ghost, size: .small)
            .fixedSize()
            .disabled(busy || summarizeBlock != nil)
            .accessibilityLabel(busy ? BoardAccount.summarizingLabel : BoardAccount.summarizeWords)
            .accessibilityHint(summarizeBlock.map { $0.text(now: Double(now)) } ?? BoardAccount.summarizeHint)
            .accessibilityIdentifier("board-summarize")
        }
        let side = HStack(spacing: 0) {
            summarizePress
            if !readOnly { press }
        }
        let presses = Group {
            if typeSize.isAccessibilitySize, sum != nil {
                // Large text: two presses that do not fit side by side stand one over the other, whole.
                ViewThatFits(in: .horizontal) {
                    side
                    VStack(alignment: .trailing, spacing: 0) {
                        summarizePress.padding(.trailing, -ButtonMetrics.smallPadding)
                        press
                    }
                }
            } else {
                side
            }
        }
        let said = Text(words)
            .textStep(.heading)
            .lineLimit(1)
            .fixedSize()
        let stacked = VStack(alignment: .leading, spacing: MasterLayout.lineGap) {
            Text(words)
                .textStep(.heading)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: Layout.rowGap) {
                Hairline()
                presses
            }
        }
        return Group {
            if typeSize.isAccessibilitySize, !words.isEmpty {
                // Large text stacks, it drops no words: when he last looked is this row's whole point.
                stacked
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: Layout.rowGap) {
                        if !words.isEmpty { said }
                        Hairline()
                        presses
                    }
                    // Two presses leave a phone no room for the words beside them: the words keep their line.
                    if sum != nil, !words.isEmpty { stacked }
                    HStack(spacing: Layout.rowGap) {
                        Hairline()
                        presses
                    }
                }
            }
        }
        .padding(.horizontal, Layout.textEdge)
        .frame(minHeight: Layout.rowHeight)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("board-seen-rule")
    }

    /// The press that reads on: older pages of the history, or what is new to him still on the host.
    private func older(busy: Bool, unseen: Bool) -> some View {
        Button { onOlder(feed.reader.olderFailed) } label: {
            HStack(spacing: Layout.rowGap) {
                ZStack {
                    if busy {
                        ProgressView().controlSize(.mini)
                    }
                }
                .frame(width: typeSize.isAccessibilitySize ? nil : timeColumn, alignment: .trailing)
                Text(feed.reader.olderFailed ? "Couldn't load older updates. Try again" : BoardAccount.olderWords(unseen: unseen))
                    .textStep(.meta, tint: feed.reader.olderFailed ? Tint.destructiveText : nil)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, Layout.textEdge)
            .frame(minHeight: Layout.rowHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressableStatic)
        .disabled(busy)
        .accessibilityIdentifier(unseen ? "board-updates-older-unseen" : "board-updates-older")
    }
}

/// The bones' sample: an update of the usual length.
private let accountSample = "The new board is built; I am fixing its rows."

/// The Updates heading's one press: Show thread lines, and Hide thread lines while they show (a phone has no
/// pressed look to trust, so the word turns; no fill either way: a filled pill beside a heading would read as a
/// badge). Its touch reaches past its words without making the heading taller than the others.
struct ThreadLinesToggle: View {
    let on: Bool
    /// Large text: the words take a second line sooner than lose their end beside the menu.
    var wraps = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(on ? BoardAccount.hideLinesWords : BoardAccount.linesWords)
                .textStep(.heading, tint: on ? Ink.foreground : Ink.muted)
                .lineLimit(wraps ? nil : 1)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .padding(MasterLayout.pressReach)
                .contentShape(Rectangle())
                .padding(-MasterLayout.pressReach)
        }
        .buttonStyle(.pressableStatic)
        .accessibilityIdentifier("board-thread-lines")
    }
}

/// The Updates heading's one quiet menu, after Show thread lines (docs/IOS-DESIGN.md "Updates"; Landon: "Add an
/// option to hide messages from the update timeline"): one row, "Show my messages", ticked while his own "You …"
/// lines are listed, which is the default. Nothing says what is hidden.
struct UpdatesMenu: View {
    let messages: Bool
    /// The menu opened over the board's rows, or closed: nothing under it is before him while it is up.
    let onOpen: (Bool) -> Void
    let onToggle: () -> Void

    var body: some View {
        Glyph(.ellipsis, size: .small)
            .foregroundStyle(Ink.muted)
            .accessibilityHidden(true)
            .padding(MasterLayout.pressReach)
            // The press reaches past the glyph without making the heading taller.
            .overlay {
                MenuPress(
                    name: BoardAccount.updatesMenuLabel,
                    id: "board-updates-menu",
                    groups: [[.init(title: BoardAccount.myMessagesWords, on: messages, id: "board-show-my-messages", action: onToggle)]],
                    onOpen: onOpen
                )
                // Said here too: a container's identifier would else stand in for the UIKit button's own.
                .accessibilityIdentifier("board-updates-menu")
            }
            .padding(-MasterLayout.pressReach)
    }
}

/// Working's "Done by" over its clock column, as a press (docs/IOS-DESIGN.md "Working by finish"; Landon: "an
/// option to sort the working threads by estimate done time each way"): it cycles soonest first, latest first and
/// the board's own order. While a sort is on an arrow stands before the word (up for soonest, down for latest) and
/// the word reads in `foreground`; its name says the order on.
struct DoneByPress: View {
    let sort: MasterBoard.WorkingSort
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Layout.tagGap) {
                if sort != .board {
                    Glyph(sort == .soonest ? .arrowUp : .arrowDown, size: .small)
                        .foregroundStyle(Ink.foreground)
                        .accessibilityHidden(true)
                }
                Text(MasterBoard.doneBy)
                    .textStep(.stamp, tint: sort == .board ? nil : Ink.foreground)
                    .lineLimit(1)
            }
            .padding(MasterLayout.pressReach)
            .contentShape(Rectangle())
            .padding(-MasterLayout.pressReach)
        }
        .buttonStyle(.pressableStatic)
        .accessibilityLabel("\(MasterBoard.doneBy), \(sort.name)")
        .accessibilityHint("Changes the order of Working")
        .accessibilityIdentifier("board-working-sort")
    }
}

// MARK: - what has been on screen

/// Tells the feed where an unseen update's row is on screen, as it moves; the feed judges whether it can be read
/// (`SeenRules.readable`: four fifths of it inside the list's window, clear of the heading that stays at the
/// list's top). `at` nil (an update he has seen) watches nothing.
struct SeenWatch: ViewModifier {
    let at: Int?
    let feed: BoardFeed

    func body(content: Content) -> some View {
        if let at {
            content
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { feed.rowFrame(at, $0) }
                .onDisappear { feed.rowFrame(at, nil) }
        } else {
            content
        }
    }

    /// The list's frame below the top bar. The thread screen measures the dock itself: the pager can already
    /// include its inset in the bottom safe area, so subtracting that here clips readable rows.
    nonisolated static func window(_ proxy: GeometryProxy) -> CGRect {
        let frame = proxy.frame(in: .global)
        let insets = proxy.safeAreaInsets
        return CGRect(x: frame.minX + insets.leading, y: frame.minY + insets.top, width: frame.width - insets.leading - insets.trailing, height: frame.height - insets.top)
    }
}
