import SwiftUI
import TempCodeClient
import TempCodeContract

/// Comment on the words he picked in a document (docs/IOS-DESIGN.md "A file on the phone"): the quote,
/// a field, Cancel and Post. A post the host refuses keeps his words and says why under the field.
struct CommentSheet: View {
    @Environment(\.dismiss) private var dismiss
    let comments: WorkComments
    let quote: String
    @State private var text = ""
    @State private var posting = false
    @State private var error: String?
    @FocusState private var focused: Bool

    private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            List {
                Text("“\(quote)”")
                    .textStep(.meta)
                    .lineLimit(4)
                    .accessibilityLabel("On: \(quote)")
                    .padding(.top, Layout.headingBelow)
                    .tcRow()
                // The prompt in faint on the popover; the field's edge follows the sheet's own focus.
                TextField("Comment", text: $text, prompt: Text("Comment").foregroundStyle(Ink.faint), axis: .vertical)
                    .lineLimit(2...8)
                    .focused($focused)
                    // Locked while the post is on its way: the words sent are the words he sees.
                    .disabled(posting)
                    .onChange(of: text) { error = nil }
                    .padding(.vertical, Layout.rowVertical)
                    .tcField(focused: focused)
                    .accessibilityIdentifier("comment-text")
                    .padding(.vertical, Layout.rowVertical)
                    .tcRow()
                if let error {
                    Text(error).textStep(.meta, tint: Tint.destructiveText).tcRow()
                }
            }
            .tcList()
            .navigationTitle("Comment")
            .tcTitle("Comment")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if posting {
                        ProgressView()
                    } else {
                        Button("Post") { Task { await post() } }
                            .disabled(words.isEmpty)
                            .accessibilityIdentifier("comment-post")
                    }
                }
            }
            .onAppear { focused = true }
        }
        .tcSheet(.field)
    }

    private func post() async {
        posting = true
        defer { posting = false }
        do {
            try await comments.post(body: words, quote: quote)
            dismiss()
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }
}

/// A document's comments: open threads first, then resolved; a reply field in the bottom bar; swipe to
/// resolve. A tap on a thread turns an empty field to that thread; with none picked it starts a new one.
/// Words in the field keep their thread (`DraftTarget`) until he closes the "Replying to" line.
/// A comment being written and the thread it answers, held at the reader's lifetime (`ReaderFrame`) and handed to
/// the presentation that shows: the desk's column, or the sheet a shrunk window opens from More, so a resize never
/// loses them.
@MainActor @Observable
final class CommentDraft {
    var text = ""
    var replyingTo: CommentThread?

    func clear() {
        text = ""
        replyingTo = nil
    }
}

struct CommentsSheet: View {
    @Environment(\.dismiss) private var dismiss
    let comments: WorkComments
    let canWrite: Bool
    /// The page beside a document on the open Duo or below it on a table (`ReaderBeside`): no bar, no Done, and its
    /// name as the list's header.
    var page = false
    /// An iPad reader's held draft (`ReaderFrame`); nil: this presentation's own words and target, as they always were.
    var draft: CommentDraft? = nil
    @State private var replyingToHere: CommentThread?
    @State private var textHere = ""
    @State private var sending = false
    @State private var error: String?
    @State private var sentCount = 0
    /// Try Again's read is on its way.
    @State private var retrying = false
    @FocusState private var focused: Bool
    @Environment(\.columnGround) private var ground
    /// In an iPad's companion column (`ReaderCompanion`): the field sits on the column's ground.
    @Environment(\.inCompanion) private var inCompanion

    private var text: String {
        get { draft?.text ?? textHere }
        nonmutating set { if let draft { draft.text = newValue } else { textHere = newValue } }
    }
    private var replyingTo: CommentThread? {
        get { draft.map(\.replyingTo) ?? replyingToHere }
        nonmutating set { if let draft { draft.replyingTo = newValue } else { replyingToHere = newValue } }
    }
    /// The field's words: the held draft's on an iPad, else this sheet's own state, as always.
    private var textBinding: Binding<String> { draft.map { Bindable($0).text } ?? $textHere }

    private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        if page {
            list
                .safeAreaInset(edge: .top, spacing: 0) {
                    VStack(spacing: 0) {
                        Text("Comments")
                            .textStep(.title, weight: .semibold)
                            .accessibilityAddTraits(.isHeader)
                            .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
                            .padding(.horizontal, Layout.textEdge)
                        Hairline()
                    }
                    .background(ground.color)
                }
                .accessibilityIdentifier("comments-page")
        } else {
            NavigationStack {
                list
                    .navigationTitle("Comments")
                    .tcTitle("Comments")
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                    }
            }
            .tcSheet(.document)
            .accessibilityIdentifier("comments-sheet")
        }
    }

    private var list: some View {
            List {
                // A reread that failed over threads it kept: the host's words and Try Again above them, so they never
                // pass for current. With nothing kept, the unavailable view below says it.
                if let failure = comments.failure, !comments.open.isEmpty || !comments.resolved.isEmpty {
                    FailedRead(words: failure, retry: { await comments.load() }, identifier: "comments-failed", insets: nil)
                }
                if comments.open.isEmpty, comments.resolved.isEmpty, comments.failure == nil {
                    // A small list's empty state is one quiet line, not a whole-screen view.
                    Text("No comments")
                        .textStep(.meta)
                        .tcRow()
                        .accessibilityIdentifier("comments-empty")
                }
                ForEach(comments.open) { thread in row(thread) }
                if !comments.resolved.isEmpty {
                    Section {
                        ForEach(comments.resolved) { thread in row(thread) }
                    } header: {
                        SectionHeader("Resolved")
                    }
                }
            }
            .tcList()
            // The first thread 16 pt under the top: the margin and its own 12 pt.
            .contentMargins(.top, Layout.textEdge - Layout.fieldPadding, for: .scrollContent)
            .overlay {
                // A failed read with nothing to show: the host's words and Try Again, as the app's other reads.
                if comments.open.isEmpty, comments.resolved.isEmpty, let failure = comments.failure {
                    if retrying {
                        ProgressView()
                    } else {
                        EmptyState("Can’t Read Comments", icon: .exclamationmarkTriangle, detail: failure) {
                            Button("Try Again") { Task { await retry() } }.tcButton(.secondary, size: .small)
                        }
                    }
                }
            }
            .commentsFoot(inColumn: DeskDevice.pad && inCompanion) { if canWrite { bar } } column: { if canWrite { columnBar } }
            .sensoryFeedback(.impact(weight: .light), trigger: sentCount)
        #if DEBUG
        // The reader's set (`TC_TEST_ACTION=comment-post:<words>`): the words typed and sent, three seconds after the list shows.
        .task {
            guard !page, let action = TestHooks.action, action.hasPrefix("comment-post:") else { return }
            try? await Task.sleep(for: .seconds(3))
            text = String(action.dropFirst("comment-post:".count))
            await send()
        }
        #endif
    }

    private func row(_ thread: CommentThread) -> some View {
        Button {
            guard canWrite, !thread.resolved else { return }
            replyingTo = DraftTarget.moved(replyingTo, to: thread, draft: text)
            focused = true
        } label: {
            CommentThreadRow(thread: thread)
        }
        .buttonStyle(.pressable)
        .swipeActions(edge: .trailing) {
            if canWrite {
                Button(thread.resolved ? "Reopen" : "Resolve", icon: thread.resolved ? .arrowUturnBackward : .checkmark) {
                    Task { await resolve(thread) }
                }
                .tcSwipe()
            }
        }
        // Threads read apart: a hairline under each from the text edge, none under the last.
        .tcRow(.ruled)
        .accessibilityIdentifier("comment-thread")
    }

    /// The field in an iPad's companion column: the kit's field and send on the column's one ground, no fade.
    private var columnBar: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let replyingTo {
                HStack(spacing: Layout.tagGap) {
                    Text("Replying to \(replyingTo.comments.first?.author ?? "this thread")")
                        .textStep(.meta)
                        .lineLimit(1)
                    Spacer(minLength: Layout.tagGap)
                    // His own press: the words, if any, become a new comment.
                    Button("Stop Replying", icon: .xmark) { self.replyingTo = nil }
                        .disabled(sending)
                        .labelStyle(.iconOnly)
                        .foregroundStyle(Ink.muted)
                        .frame(minWidth: Layout.hitTarget, minHeight: Layout.hitTarget)
                        .contentShape(Rectangle())
                }
                .padding(.leading, Layout.textEdge)
            }
            CompanionComposer(
                placeholder: replyingTo == nil ? "Add a comment" : "Reply", text: textBinding, focused: $focused,
                busy: sending, sendLabel: replyingTo == nil ? "Post" : "Reply"
            ) { Task { await send() } }
            .onChange(of: text) { error = nil }
            if let error {
                Text(error)
                    .textStep(.meta, tint: Tint.destructiveText)
                    .padding(.horizontal, Layout.textEdge)
                    .padding(.bottom, Layout.rowVertical)
                    .transition(.opacity)
            }
        }
        .animation(Motion.crossFade, value: error)
    }

    private var bar: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let replyingTo {
                HStack(spacing: 6) {
                    Text("Replying to \(replyingTo.comments.first?.author ?? "this thread")")
                        .textStep(.meta)
                        .lineLimit(1)
                    Spacer(minLength: 8)
                    // His own press: the words, if any, become a new comment.
                    Button("Stop Replying", icon: .xmark) { self.replyingTo = nil }
                        .disabled(sending)
                        .labelStyle(.iconOnly)
                        .imageScale(.small)
                        .foregroundStyle(Ink.muted)
                        .frame(minWidth: Layout.rowHeight, minHeight: Layout.rowHeight)
                        .contentShape(Rectangle())
                }
                .padding(.leading, 12)
            }
            HStack(alignment: .bottom, spacing: 8) {
                TextField(replyingTo == nil ? "Add a comment" : "Reply", text: textBinding, prompt: Text(replyingTo == nil ? "Add a comment" : "Reply").foregroundStyle(Ink.faint), axis: .vertical)
                    .font(.body)
                    .lineLimit(1...4)
                    .focused($focused)
                    // Locked while a post is on its way: the words sent are the words he sees.
                    .disabled(sending)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .frame(minHeight: 36)
                    .background(Surface.card, in: RoundedRectangle.fieldCorner)
                    .hairlineBorder(RoundedRectangle.fieldCorner)
                    // The field's last line sits level with the send mark beside it.
                    .padding(.bottom, 4)
                    .onChange(of: text) { error = nil }
                    .accessibilityIdentifier("comments-field")
                Button { Task { await send() } } label: {
                    // The composer's send: a solid `primary` circle with the `primaryInk` glyph, `muted` while off.
                    let off = words.isEmpty || sending
                    ZStack {
                        Circle()
                            .fill(off ? Surface.muted : Tint.primary)
                        Glyph(.arrowUp)
                            .foregroundStyle(off ? Ink.muted : Tint.primaryInk)
                    }
                    .frame(width: 28, height: 28)
                    // The mark stays 28 pt; the hit area reaches 44 pt around it.
                    .frame(width: Layout.rowHeight, height: Layout.rowHeight)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.pressable)
                .disabled(words.isEmpty || sending)
                .animation(Motion.crossFade, value: words.isEmpty)
                .accessibilityLabel(replyingTo == nil ? "Post" : "Reply")
                .accessibilityIdentifier("comments-send")
            }
            if let error {
                Text(error)
                    .textStep(.meta, tint: Tint.destructiveText)
                    .padding(.horizontal, 12)
                    .transition(.opacity)
            }
        }
        // The field starts at the sheet's text edge, where the quote, the comments and the hairline start; the send
        // mark's edge, not its hit area, lines up with the field's inset.
        .padding(.leading, Layout.textEdge)
        .padding(.trailing, 4)
        .padding(.top, 6)
        .padding(.bottom, 4)
        .animation(Motion.crossFade, value: error)
    }

    /// His words stay in the field until the host has them; only the words that went out are cleared.
    private func send() async {
        let sent = text
        let target = replyingTo
        sending = true
        defer { sending = false }
        do {
            if let target { try await comments.reply(to: target.id, body: words) } else { try await comments.post(body: words, quote: nil) }
            if text == sent {
                text = ""
                replyingTo = nil
            }
            sentCount += 1
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }

    private func retry() async {
        retrying = true
        defer { retrying = false }
        await comments.load()
    }

    private func resolve(_ thread: CommentThread) async {
        do {
            try await comments.resolve(thread.id, !thread.resolved)
            if replyingTo?.id == thread.id { replyingTo = DraftTarget.moved(replyingTo, to: nil, draft: text) }
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }
}

/// One thread: the words it was left on, then each comment (who and when on one line, the words under it),
/// the replies set in by the text edge and nothing else.
private struct CommentThreadRow: View {
    let thread: CommentThread

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let quote = thread.quote, !quote.isEmpty {
                Text("“\(quote)”")
                    .textStep(.meta)
                    .lineLimit(3)
            }
            ForEach(Array(thread.comments.enumerated()), id: \.element.id) { index, comment in
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(comment.author).textStep(.title, weight: .semibold).lineLimit(1)
                        AgoText(Int(comment.at), step: .meta)
                    }
                    Text(comment.body).textStep(.title)
                }
                .padding(.leading, index == 0 ? 0 : Layout.indent)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // 12 pt either side of the rule between threads.
        .padding(.vertical, Layout.fieldPadding)
        .contentShape(Rectangle())
    }
}

extension View {
    /// The comments' foot: the kit's bottom bar, as always; in an iPad's companion column the field on the column's
    /// own ground with no fade (the column is the panel in everything but its content).
    @ViewBuilder
    fileprivate func commentsFoot<Bar: View, Column: View>(inColumn: Bool, @ViewBuilder bar: () -> Bar, @ViewBuilder column: () -> Column) -> some View {
        if inColumn {
            safeAreaInset(edge: .bottom, spacing: 0) { column() }
        } else {
            tcBottomBar { bar() }
        }
    }
}
