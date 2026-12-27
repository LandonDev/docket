import LifeKit
import SwiftUI
import TempCodeClient
import struct TempCodeClient.ChatDetail
import struct TempCodeClient.ChatFile
import struct TempCodeClient.ChatMessage
import struct TempCodeClient.ChatReplyState
import struct TempCodeClient.ChatWho
import TempCodeContract
import UIKit

/// One conversation, in the detail (docs/IOS-DESIGN.md "Work on the phone", ### Messages): its messages oldest to
/// newest, opening at the foot, read on the job's own LifeOS session and marked read as it opens; his reply in the
/// house's composer at the foot. Send goes through the host by his press alone (`MessagesPresses`: no link refused at
/// once, the owner's check, five seconds with Undo, one attempt key); where nothing here can send the button is
/// Copy, with LifeOS's reason above. A thread's draft shows above the box: a held one opens its Outbox item, a
/// copy-only one is copied. A message's file opens in the reader.
struct ChatScreen: View {
    @Environment(AppModel.self) private var model
    let environmentId: String
    let workspaceId: String
    let chatId: String

    var body: some View {
        if let client = model.registry.client(environmentId),
           let host = MessagesReads.host(environmentId: environmentId, workspaceId: workspaceId, registry: model.registry) {
            ChatConversation(client: client, host: host, workspaceId: workspaceId, chatId: chatId)
                .id("\(environmentId)|\(workspaceId)|\(chatId)")
        } else {
            EmptyState("Conversation Not Here", icon: WorkPlace.messages.icon, detail: "Its computer is not paired with \(ThisDevice.thisDevice).")
                .tcGround()
                .navigationBarTitleDisplayMode(.inline)
        }
    }
}

private struct ChatConversation: View {
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.openURL) private var openURL
    @Environment(\.shellFrame) private var shellFrame
    let client: EnvironmentClient
    let host: WorkLifeHost
    let workspaceId: String
    let chatId: String
    @State private var draft = ComposerDraft()
    @State private var focused = false
    /// The thread's copy-only drafts for this conversation (`work.messages.drafts`).
    @State private var copies: [ChatDraft] = []
    /// Marked read once this visit; a later message from someone else while it is open marks it again.
    @State private var readUpTo: Double = 0
    /// Why a press here did not start (no link, the check cancelled), or an Undo, Retry or file that failed.
    @State private var line: String?
    @State private var opening: String?
    @State private var asked: Set<String> = []
    /// Messages whose files LifeOS was asked for and the ask failed: their rows stop spinning and ask again on a tap.
    @State private var askFailed: Set<String> = []
    /// His Send waits on the owner's check: the button is off, so a second tap never reads as a cancel.
    @State private var gating = false
    /// Which lost Try Agains wait for a fresh read of the rows (`RetryReadBack`).
    private let desks = MessagesDesks.shared

    private var key: String { MessagesDesks.key(environmentId: client.environment.id, workspaceId: workspaceId, chatId: chatId) }

    var body: some View {
        let store = host.store
        let detailQuery = store.map { MessagesReads.detail($0, chatId: chatId) }
        let pageQuery = store.map { MessagesReads.messages($0, chatId: chatId) }
        let detail = Self.detail(detailQuery, chatId: chatId)
        let messages = Self.messages(pageQuery, chatId: chatId)
        content(messages: messages, page: pageQuery)
            .safeAreaInset(edge: .bottom, spacing: 0) { foot(detail: detail) }
            .navigationTitle(detail?.chat.name ?? WorkPlace.messages.title)
            // The bar's title at its leading edge, as every screen's: the chat's name over its service and job, so
            // not `tcTitle`, which would draw the name a second time beside it.
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if let detail {
                    ToolbarItem(placement: .topBarLeading) {
                        title(detail.chat)
                            .frame(maxWidth: Layout.barTitleMax, alignment: .leading)
                            .fixedSize(horizontal: true, vertical: false)
                    }
                    .sharedBackgroundVisibility(.hidden)
                    ToolbarItem(placement: .primaryAction) { menu(detail, store: store) }
                } else {
                    ToolbarItem(placement: .topBarLeading) {
                        Text(WorkPlace.messages.title).textStep(.screen).lineLimit(1).fixedSize()
                    }
                    .sharedBackgroundVisibility(.hidden)
                }
            }
            .holdingChats(store, keys: [detailQuery?.key, pageQuery?.query.key].compactMap { $0 })
            .lifeSheets(host)
            .task(id: ObjectIdentifier(host)) { await host.prepare() } // a fresh session from a parent redraw is asked for too
            .readsHost(client, rev: client.work.messagesRev[workspaceId] ?? 0, holds: false) { await readCopies() }
            .onChange(of: detail?.chat, initial: true) { _, chat in markRead(chat, store: store) }
            // A Retry whose answer was lost is read back by LifeOS's own row once the host is linked again.
            // Each lost Try Again of this conversation, once the host is linked: the rows are read again and that read,
            // landed, settles it, whether or not it changed anything (`RetryReadBack`).
            .task(id: RetryAsk(ids: checkingRetries(), linked: client.work.linked)) {
                await settleRetries(page: pageQuery)
            }
            .onChange(of: desks.desk(key).field, initial: true) { _, field in
                if draft.text != field { draft.seed(field) }
            }
            .onAppear {
                // Each key is kept on the desk outside observation (`MessagesDesks.type`): the field alone runs.
                draft.onEdit = { [draft, key, desks] in desks.type(key, draft.text) }
            }
            .pageMeasure(.chat, in: .scrollView)
            .accessibilityIdentifier("chat")
    }

    // MARK: - the messages

    @ViewBuilder
    private func content(messages: [ChatMessage], page: PagedQuery<ChatMessage>?) -> some View {
        let oldestFirst = Array(messages.reversed())
        if messages.isEmpty, Self.failed(page) {
            EmptyState("Can’t Read This Conversation", icon: WorkPlace.messages.icon) {
                Button("Try Again") { page?.retryNow() }
                    .tcButton(.secondary, size: .small)
            }
            .tcGround()
        } else if messages.isEmpty, Self.loading(host: host, page: page) {
            // The first read: messages laid out from samples, drawn as bones at the foot where the messages land.
            ChatBones()
                .tcGround()
        } else if messages.isEmpty, case .unavailable(let why) = host.phase {
            // LifeOS out of reach is not an empty conversation: say why, as a person's page does.
            EmptyState("Can’t Reach LifeOS", icon: WorkPlace.messages.icon, detail: LifeosDownPress(host: host).line(why)) {
                // Try Again only for silence; a sign-in opens Connections on the job's computer, as Mail's does (the shared rule).
                LifeosDownPress(host: host).actions(retry: { await host.prepare() })
            }
            .keysAway(focused, drags: true)
            .tcGround()
        } else if messages.isEmpty {
            EmptyState("No Messages Yet", icon: WorkPlace.messages.icon)
                .keysAway(focused, drags: true)
                .tcGround()
        } else {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: Layout.rowGap) {
                    // The older page: its spinner while it reads; once it fails, its failure with Try Again, which
                    // asks that page again (a failed page has no rows, so the query still counts it as reading).
                    switch MessagesRules.olderPage(waiting: page?.isLoadingMore == true, failed: page?.more.last?.hasFailed == true) {
                    case .reading: ProgressView().frame(maxWidth: .infinity)
                    case .failed:
                        FailedRead(words: MessagesRules.olderFailed, retry: { page?.more.last?.retryNow() }, identifier: "chat-older-failed", insets: nil, tint: Tint.destructiveText)
                    case nil: EmptyView()
                    }
                    let canUndo = client.work.may(.messagesUndo), canRetry = client.work.may(.messagesRetry), canOpen = client.work.may(.canvasOpen)
                    ForEach(Array(oldestFirst.enumerated()), id: \.element.id) { index, message in
                        // Data alone, compared: a row whose message and state did not move is skipped.
                        ChatMessageView(
                            message: message,
                            head: Self.startsRun(oldestFirst, at: index),
                            reply: ReplyLine.of(message.reply, press: retryState(message.reply)),
                            canUndo: canUndo,
                            canRetry: canRetry,
                            opening: opening.flatMap { id in message.files.contains { $0.id == id } ? id : nil },
                            canOpen: canOpen,
                            fetchFailed: askFailed.contains(message.id),
                            act: act
                        )
                        .equatable()
                        .onAppear {
                            if index == 0 { page?.loadMore() }
                            askFiles(message)
                        }
                    }
                }
                .padding(.horizontal, Layout.textEdge)
                .padding(.vertical, Layout.rowGap)
            }
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            // With the keyboard up a short conversation still takes a drag down, so the keyboard follows it away,
            // and a tap on the words or the space between them (not Undo, Retry or a file) puts it away too.
            .scrollBounceBehavior(focused ? .always : .automatic, axes: .vertical)
            .keysAway(focused)
            .tcGround()
        }
    }

    /// A row's press, by what it names: one handler for every row, so no row holds closures of its own.
    private func act(_ action: ChatMessageAction) {
        switch action {
        case .undo(let id): Task { await undo(outboxId: id) }
        case .retry(let id): Task { await retry(outboxId: id) }
        case .open(let file, let messageId): Task { await open(file, messageId: messageId) }
        case .fetchAgain(let message): askFiles(message, again: true)
        }
    }

    /// A run starts at the first message, at a new writer, or after five minutes' gap (the desktop's `RUN_GAP_MS`).
    private static func startsRun(_ oldestFirst: [ChatMessage], at index: Int) -> Bool {
        guard index > 0 else { return true }
        let before = oldestFirst[index - 1], here = oldestFirst[index]
        return before.who != here.who || here.sentAt - before.sentAt > 5 * 60_000
    }

    private func title(_ chat: ChatRow) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            // The title recipe, with the conversation's fact under it in the stamp step's muted ink.
            Text(chat.name)
                .textStep(.screen)
                .lineLimit(1)
            // At accessibility sizes the fact breaks at its comma onto a second line rather than being cut.
            let large = typeSize.isAccessibilitySize
            let fact = MessagesRules.chatFact(chat)
            Text(large ? fact.replacingOccurrences(of: ", ", with: ",\n") : fact)
                .textStep(.stamp)
                .lineLimit(large ? 2 : 1)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }

    private func menu(_ detail: ChatDetail, store: LifeStore?) -> some View {
        Menu {
            if host.startsThreads {
                Button("New Thread", icon: .plusBubble) { host.startThread(about: MessagesReads.chip(detail.chat), sector: host.sector) }
                    .accessibilityIdentifier("chat-thread")
            }
            if let store {
                Button("Mark Unread", icon: .envelopeBadge) {
                    Task { await MessagesReads.mark(store, chatId: chatId, unread: true, host: client.environment.name) }
                }
            }
            if let link = (detail.link ?? detail.chat.link).flatMap(URL.init(string:)) {
                Button("Open in \(MessagesRules.app(detail.chat.source))", icon: .arrowUpForwardApp) { openURL(link) }
            }
        } label: {
            Label("More", icon: .ellipsisCircle)
        }
    }

    // MARK: - the foot

    @ViewBuilder
    private func foot(detail: ChatDetail?) -> some View {
        let desk = desks.desk(key)
        let way = detail.map { ReplyWay.of($0.chat.source, route: $0.route) }
        let threadDraft = ChatThreadDraft.of(chatId: chatId, held: client.work.items, copies: copies)
        VStack(alignment: .leading, spacing: ComposerMetrics.rowGap) {
            if let counting = MessagesPresses.shared.counting(key) {
                UndoCapsule(line: counting.line, identifier: "messages-undo") { MessagesPresses.shared.undo() }
                    .transition(reduceMotion ? .opacity : .opacity.combined(with: .offset(y: Motion.travel * 3)))
            }
            if let threadDraft { ThreadDraftLine(draft: threadDraft, copyOnly: way != .send, copy: { copy(threadDraft) }, openHeld: openHeld) }
            if case .copy(let why?)? = way { QuietLine(icon: .infoCircle, text: why) }
            if let words = line ?? desk.line ?? recordLine(desk) {
                // A press still being checked (the record's line after a relaunch) is not a failure: the quiet ink.
                let checking = line == nil && desk.line == nil && desk.out == nil
                    && client.work.presses.state(host: client.environment.id, ref: ChatPress.ref(workspaceId: workspaceId, chatId: chatId)) == .checking
                HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                    QuietLine(icon: desk.aside.isEmpty && !checking ? .exclamationmarkCircle : .questionmarkCircle, text: words, tint: desk.aside.isEmpty && desk.out == nil && !checking ? Tint.destructiveText : Ink.muted)
                    Spacer(minLength: 0)
                    if !desk.aside.isEmpty {
                        PillButton("Use Words") { desks.update(key) { $0.useWords() } }
                    }
                }
                .transition(.opacity)
            }
            TCGlassContainer {
                ComposerBox(placeholder: placeholder(detail, way: way), draft: draft, focused: $focused, blocked: blocked(way), canAttach: false, onAttach: {}) {
                    button(way: way, desk: desk, detail: detail)
                }
            }
        }
        .padding(.horizontal, ComposerBar.edge)
        // In the desk the box's edges are the conversation's measure, centred; elsewhere the whole width as before.
        .frame(maxWidth: PageMeasureInsets.barCap(.chat, frame: shellFrame))
        .frame(maxWidth: PageMeasureInsets.barCap(.chat, frame: shellFrame) == nil ? nil : .infinity)
        .padding(.vertical, Layout.rowVertical)
        .background(alignment: .top) { BottomEdgeFade() }
        .animation(Motion.base, value: MessagesPresses.shared.counting(key)?.id)
        // On screen while shown: a reply put back here is said here alone (`MessagesPresses.tellOff`).
        .task(id: key) { await MessagesPresses.shared.shown(key) }
        .animation(Motion.crossFade, value: line ?? desk.line ?? recordLine(desk))
        .sensoryFeedback(.impact(weight: .light), trigger: desk.out?.attempt) { _, new in new != nil }
    }

    private func placeholder(_ detail: ChatDetail?, way: ReplyWay?) -> String {
        guard let chat = detail?.chat else { return "Reply" }
        return way == .send ? "Reply to \(chat.name)" : "Write a reply to copy"
    }

    /// The key cannot send here: the reason stands where the placeholder was, and nothing sends.
    private func blocked(_ way: ReplyWay?) -> String? {
        guard way == .send, !client.work.may(.messagesSend) else { return nil }
        return "\(ThisDevice.Opening.thisDevice)’s key can’t send here"
    }

    @ViewBuilder
    private func button(way: ReplyWay?, desk: ReplyDesk, detail: ChatDetail?) -> some View {
        switch way {
        case .copy?:
            ChatCopyButton(enabled: draft.hasContent) {
                UIPasteboard.general.string = draft.trimmed
                line = nil
                draft.clear()
                desks.update(key) { $0.type("") }
            }
        case .send?, nil:
            ChatSendButton(draft: draft, ready: way == .send && desk.out == nil && !gating, reduced: reduceMotion, busy: desk.out?.phase == .sending) { send(detail) }
        }
    }

    // MARK: - presses

    private func send(_ detail: ChatDetail?) {
        guard let chat = detail?.chat, !gating else { return }
        desks.update(key) { $0.type(draft.text) }
        gating = true
        Task {
            line = await MessagesPresses.shared.send(key: key, client: client, workspaceId: workspaceId, chatId: chatId, chatName: chat.name)
            gating = false
        }
    }

    /// LifeOS's Undo inside its own undo time: the words come back into the field.
    private func undo(outboxId: String) async {
        do {
            let words = try await client.work.undoReply(workspaceId: workspaceId, chatId: chatId, outboxId: outboxId)
            desks.update(key) { $0.takeBack(words) }
            line = nil
        } catch {
            line = Self.words(error, prefix: "Not taken back")
        }
    }

    /// Retry of a failed reply: outward, so the owner's check first, then the ledger by LifeOS's outbox row. While
    /// it is out or its answer was lost, the row says so and offers no second Retry.
    private func retry(outboxId: String) async {
        let key = PressGates.key(client.environment, revoked: client.work.keyRevoked)
        if let refused = await PressGates.shared.pass(client, .messagesRetry, ref: ChatPress.ref(workspaceId: workspaceId, chatId: chatId), rev: outboxId, reason: "Send it again") {
            line = refused
            return
        }
        let ref = ChatPress.retryRef(workspaceId: workspaceId, chatId: chatId, outboxId: outboxId)
        do {
            try await client.work.retryReply(workspaceId: workspaceId, chatId: chatId, outboxId: outboxId, key: key)
            line = nil
        } catch {
            // Lost on its way, or one already out: the row says Checking… until LifeOS's row is read.
            if error is PressLedger.Unknown || client.work.presses.busy(host: client.environment.id, ref: ref) { return line = nil }
            line = Self.words(error, prefix: "Not sent")
        }
    }

    /// A Send of his here the press record still holds while no desk does (a relaunch since): "Checking…".
    private func recordLine(_ desk: ReplyDesk) -> String? {
        guard desk.out == nil else { return nil }
        return client.work.presses.state(host: client.environment.id, ref: ChatPress.ref(workspaceId: workspaceId, chatId: chatId))?.line
    }

    /// His Retry of a failed reply, while it is out or unread.
    private func retryState(_ reply: ChatReplyState?) -> PressState? {
        guard let reply else { return nil }
        return client.work.presses.state(host: client.environment.id, ref: ChatPress.retryRef(workspaceId: workspaceId, chatId: chatId, outboxId: reply.outboxId))
    }

    /// This conversation's Try Agains whose answer was lost (Checking, none waiting on a socket), by outbox id: from
    /// the press record, so one whose row left the page is read back too.
    private func checkingRetries() -> [String] {
        let prefix = ChatPress.retryRef(workspaceId: workspaceId, chatId: chatId, outboxId: "")
        return client.work.presses.pending.presses
            .filter { $0.host == client.environment.id && $0.kind == .chatRetry && $0.ref.hasPrefix(prefix) }
            .filter { client.work.presses.state(host: $0.host, ref: $0.ref) == .checking }
            .map { String($0.ref.dropFirst(prefix.count)) }
            .sorted()
    }

    /// Rows held from before the press never settle it: the rows are read again (`retryNow`), the read is awaited
    /// (LifeKit drops an equal value, so nothing else would say it landed), and the rows as they then stand settle each.
    private func settleRetries(page: PagedQuery<ChatMessage>?) async {
        let asked = Set(checkingRetries())
        guard client.work.linked, !asked.isEmpty, let page else { return }
        page.retryNow()
        await page.query.pendingSeed?.value
        guard !Task.isCancelled, !page.hasFailed, client.work.linked else { return }
        let rows = Self.messages(page, chatId: chatId).compactMap(\.reply)
        for (outboxId, truth) in RetryReadBack.truths(asked: asked, rows: rows) {
            client.work.settleRetry(workspaceId: workspaceId, chatId: chatId, outboxId: outboxId, truth: truth)
        }
    }

    private func copy(_ threadDraft: ChatThreadDraft) {
        UIPasteboard.general.string = threadDraft.text
        // A copy-only draft has done its work once copied: it leaves the conversation.
        guard case .copy(let draft) = threadDraft, client.work.may(.messagesDropDraft) else { return }
        Task {
            try? await client.work.dropChatDraft(workspaceId: workspaceId, id: draft.id)
            copies.removeAll { $0.id == draft.id }
        }
    }

    private func openHeld(_ item: OutboxItem) {
        navigator.open(.outboxItem(environmentId: client.environment.id, ref: OutboxModel.key(item.ref)))
    }

    private func readCopies() async {
        guard client.work.may(.messagesDrafts) else { return }
        if let drafts = try? await client.work.chatDrafts(workspaceId: workspaceId, chatId: chatId) { copies = drafts }
    }

    /// Opening marks it read in LifeOS when it is unread or someone wrote since he last saw it; once a message.
    private func markRead(_ chat: ChatRow?, store: LifeStore?) {
        guard let chat, let store, MessagesRules.wantsRead(chat), (chat.lastInAt ?? chat.lastAt) > readUpTo else { return }
        #if DEBUG
        if MessagesFixtures.on { return }
        #endif
        readUpTo = chat.lastInAt ?? chat.lastAt
        Task { try? await MessagesReads.markRead(store, chatId: chat.id) }
    }

    /// LifeOS fetches a message's files only once asked: each message with files still listed asks once.
    private func askFiles(_ message: ChatMessage, again: Bool = false) {
        guard let store = host.store, message.files.contains(where: { $0.status == .listed || again && $0.status == .wanted }) else { return }
        guard again || !asked.contains(message.id) else { return }
        asked.insert(message.id)
        askFailed.remove(message.id)
        Task {
            // A failed ask leaves the files listed: their rows say so and offer the ask again, never a spinner for ever.
            do { try await MessagesReads.requestFiles(store, messageId: message.id) } catch { askFailed.insert(message.id) }
        }
    }

    /// A stored file a reader kind shows: seated in the job's Messages pane on its host, then opened on its own page.
    private func open(_ file: ChatFile, messageId: String) async {
        guard let kind = ChatFiles.canvasKind(name: file.name, contentType: file.contentType), file.status == .stored, opening == nil else { return }
        opening = file.id
        defer { opening = nil }
        do {
            let item = try await client.work.openChatFile(workspaceId: workspaceId, chatId: chatId, messageId: messageId, file: file, kind: kind)
            navigator.open(.file(environmentId: client.environment.id, item: item, sessionId: nil))
        } catch {
            line = Self.words(error, prefix: "Couldn’t open \(file.name)")
        }
    }

    private static func words(_ error: any Error, prefix: String) -> String {
        "\(prefix): \(ActionError.wrap(error).message)"
    }

    // MARK: - reads

    private static func detail(_ query: LiveQuery<ChatDetail?>?, chatId: String) -> ChatDetail? {
        #if DEBUG
        if MessagesFixtures.on { return MessagesFixtures.detail(chatId) }
        #endif
        return query?.value ?? nil
    }

    private static func messages(_ page: PagedQuery<ChatMessage>?, chatId: String) -> [ChatMessage] {
        #if DEBUG
        if MessagesFixtures.on { return MessagesFixtures.messages(chatId) }
        #endif
        return page?.rows ?? []
    }

    private static func loading(host: WorkLifeHost, page: PagedQuery<ChatMessage>?) -> Bool {
        if case .unavailable = host.phase { return false }
        return page == nil || page?.isLoading == true
    }

    private static func failed(_ page: PagedQuery<ChatMessage>?) -> Bool {
        #if DEBUG
        if MessagesFixtures.on { return false }
        #endif
        return page?.hasFailed == true
    }
}

/// A press in a message's row, named by what it acts on.
private enum ChatMessageAction {
    case undo(outboxId: String)
    case retry(outboxId: String)
    case open(ChatFile, messageId: String)
    /// Ask LifeOS for the message's files again, after an ask failed.
    case fetchAgain(ChatMessage)
}

/// One message: at a run's start the writer ("You" for his own) and the time; what a Slack reply answers; the words
/// less the file names a reader folded into them; its files; and, for his own reply, LifeOS's state of it. Equal by
/// its data alone (`act` is the conversation's one handler), so a key or a push elsewhere skips it.
private struct ChatMessageView: View, Equatable {
    @Environment(\.dynamicTypeSize) private var typeSize
    let message: ChatMessage
    let head: Bool
    let reply: ReplyLine?
    let canUndo: Bool
    let canRetry: Bool
    /// The file of this message being opened, if one is.
    let opening: String?
    let canOpen: Bool
    /// LifeOS was asked for this message's files and the ask failed.
    var fetchFailed = false
    var act: (ChatMessageAction) -> Void = { _ in }

    static func == (a: Self, b: Self) -> Bool {
        a.message == b.message && a.head == b.head && a.reply == b.reply && a.canUndo == b.canUndo && a.canRetry == b.canRetry
            && a.opening == b.opening && a.canOpen == b.canOpen && a.fetchFailed == b.fetchFailed
    }

    var body: some View {
        let words = MessagesRules.shownWords(message)
        VStack(alignment: .leading, spacing: 2) {
            if head {
                HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                    Text(message.who.me ? "You" : message.who.name)
                        .textStep(.title, weight: .medium)
                    Text(TimeFormat.stamp(Int(message.sentAt)))
                        .textStep(.stamp)
                }
            }
            if let answers = message.replyTo {
                Text("\(answers.who): \(MessagesRules.firstWords(answers.text))")
                    .textStep(.meta)
                    .lineLimit(1)
            }
            if !words.isEmpty {
                Text(verbatim: words)
                    .transcriptType(TranscriptType.prose)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            ForEach(message.files) { file in
                let stuck = fetchFailed && (file.status == .listed || file.status == .wanted)
                ChatFileRow(file: file, opening: opening == file.id, opens: stuck || canOpen && file.status == .stored && ChatFiles.canvasKind(name: file.name, contentType: file.contentType) != nil, fetchFailed: stuck) {
                    act(stuck ? .fetchAgain(message) : .open(file, messageId: message.id))
                }
            }
            if let state = reply, let outboxId = message.reply?.outboxId {
                // At accessibility sizes the line reads whole and its press sits under it (the capsule's rule), never
                // two narrow columns beside a large button.
                let large = typeSize.isAccessibilitySize
                let layout = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: Layout.tagGap)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Layout.tagGap))
                layout {
                    if state.retry {
                        // A failed send: the failure mark, then its reason in the destructive ink; the mark says
                        // "Not sent", so the words are not repeated beside it (VoiceOver still hears them first).
                        HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                            Glyph(.exclamationmarkCircle, size: .small)
                                .foregroundStyle(Tint.destructive)
                            Text(state.reason ?? state.words)
                                .textStep(.meta, tint: Tint.destructiveText)
                                .lineLimit(large ? nil : 2)
                                .fixedSize(horizontal: false, vertical: large)
                                .accessibilityLabel([state.words, state.reason].compactMap { $0 }.joined(separator: " "))
                        }
                        if !large { Spacer(minLength: 0) }
                    } else if large {
                        // One text, so the reason runs on from the state's word rather than standing in its own column.
                        (Text(state.words).fontWeight(.medium).foregroundStyle(Ink.muted)
                            + Text(state.reason.map { " \($0)" } ?? "").foregroundStyle(Ink.muted))
                            .textStep(.meta)
                            .fixedSize(horizontal: false, vertical: true)
                    } else {
                        Text(state.words)
                            .textStep(.meta, weight: .medium)
                        if let reason = state.reason {
                            Text(reason).textStep(.meta).lineLimit(2)
                        }
                        Spacer(minLength: 0)
                    }
                    if state.undo, canUndo { PillButton("Undo") { act(.undo(outboxId: outboxId)) } }
                    if state.retry, canRetry { PillButton("Try Again") { act(.retry(outboxId: outboxId)) } }
                }
            }
        }
        .accessibilityElement(children: .contain)
    }
}

/// A message's file: its glyph, name and state; a press opens it in the reader when a kind there shows it.
private struct ChatFileRow: View {
    /// The file glyph's column grows with the glyph, as the type does.
    @ScaledMetric(relativeTo: .body) private var glyph = Layout.glyphWidth
    /// The file glyph's own side: the kit's row glyph, scaled as `Glyph()` is.
    @ScaledMetric(relativeTo: .subheadline) private var glyphSide = GlyphMetrics.row
    let file: ChatFile
    let opening: Bool
    let opens: Bool
    /// The ask for it failed: no spinner, the words say so, and a tap asks again.
    var fetchFailed = false
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: Layout.rowGap) {
                Group {
                    if opening || !fetchFailed && (file.status == .listed || file.status == .wanted) {
                        ProgressView().controlSize(.small)
                    } else {
                        // The kind's glyph in muted, or for a file that did not come the desktop's failure mark in
                        // destructive, its reason under the name. Decorative: the note says it in words. A plain sized
                        // image in a row that fixes its column.
                        let failed = file.status == .failed || fetchFailed
                        Image(icon: failed ? .exclamationmarkCircle : .doc)
                            .resizable()
                            .scaledToFit()
                            .frame(width: glyphSide, height: glyphSide)
                            .foregroundStyle(failed ? Tint.destructive : Ink.muted)
                            .accessibilityHidden(true)
                    }
                }
                .frame(width: glyph)
                VStack(alignment: .leading, spacing: 2) {
                    // A file that opens reads as a link, in the link's ink.
                    Text(file.name)
                        .textStep(.title, tint: opens ? Tint.link : nil)
                        .lineLimit(1)
                    if let note = note {
                        Text(note).textStep(.meta, tint: file.status == .failed || fetchFailed ? Tint.destructiveText : nil).lineLimit(2)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.vertical, Layout.rowVertical)
            .frame(minHeight: Layout.rowHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressable)
        .disabled(!opens || opening)
        .accessibilityLabel([file.name, note].compactMap { $0 }.joined(separator: ", "))
    }

    private var note: String? {
        if fetchFailed { return "Couldn’t get this file. Tap to ask again." }
        return switch file.status {
        case .failed: file.error?.isEmpty == false ? file.error : "Couldn’t get this file"
        case .listed, .wanted: "Coming from LifeOS"
        case .stored: file.size.map { FilesRules.size(Int64($0)) }
        }
    }
}

/// A thread's draft for this conversation, over the box: its first words and the one press it takes. A held reply
/// opens its Outbox item, where it is sent; where nothing here can send, Copy.
private struct ThreadDraftLine: View {
    let draft: ChatThreadDraft
    /// Nothing here can send: the draft is copied, held or not.
    let copyOnly: Bool
    let copy: () -> Void
    let openHeld: (OutboxItem) -> Void

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
            QuietLine(icon: .docText, text: "\(who): “\(MessagesRules.firstWords(draft.text))”")
            Spacer(minLength: 0)
            switch draft {
            case .held(let item):
                if copyOnly { PillButton("Copy", action: copy) } else { PillButton("Open") { openHeld(item) } }
            case .copy:
                PillButton("Copy", action: copy)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var who: String {
        switch draft {
        case .held: "A thread’s draft waits in the Outbox"
        case .copy(let draft): draft.thread.map { "Draft from \($0)" } ?? "A thread’s draft"
        }
    }
}

/// Send, the composer's button: on while the field holds words within LifeOS's limit (`ReplyDesk.fits`). It alone
/// reads the field's words, so a key runs this button and not the conversation around it.
private struct ChatSendButton: View {
    let draft: ComposerDraft
    /// Nothing else holds Send back: the way is Send, no press of his is out, the owner's check is not up.
    let ready: Bool
    let reduced: Bool
    let busy: Bool
    let send: () -> Void

    var body: some View {
        ComposerButton(
            intent: .send,
            enabled: ready && draft.hasContent && ReplyDesk.fits(draft.text),
            offersQueue: false,
            holding: .constant(false),
            reduced: reduced,
            busy: busy,
            onTap: send,
            onQueue: {}
        )
        .keyboardShortcut(.return, modifiers: .command)
    }
}

/// Copy where nothing here can send: the composer button's drawing (`ComposerButton`), a solid `primary` circle with
/// the copy glyph in `primaryInk`, the `muted` step with a muted glyph while off. Solid inside the box's glass, never
/// glass on glass.
private struct ChatCopyButton: View {
    let enabled: Bool
    let action: () -> Void
    @ScaledMetric(relativeTo: .subheadline) private var scaledSide = ComposerMetrics.control
    private var side: CGFloat { ComposerMetrics.side(scaledSide) }

    var body: some View {
        Button(action: action) {
            Glyph(.docOnDoc)
                .dynamicTypeSize(...ComposerMetrics.glyphCap)
                .foregroundStyle(enabled ? Tint.primaryInk : Ink.muted)
                .frame(width: side, height: side)
                .background(enabled ? Tint.primary : Surface.muted, in: Circle())
                .animation(Motion.crossFade, value: enabled)
                .padding(ComposerMetrics.hitOutset(side))
                .contentShape(Rectangle())
                .padding(-ComposerMetrics.hitOutset(side))
        }
        .buttonStyle(.pressableControl)
        .disabled(!enabled)
        .accessibilityLabel("Copy")
    }
}

/// A conversation's first read: three messages laid out from samples (the real message view fed fixed words) and
/// drawn as bones, sitting at the foot where the messages land.
private struct ChatBones: View {
    static let samples: [ChatMessage] = [
        ChatMessage(id: "sample-1", who: ChatWho(name: "A sender", me: false), text: "A message’s first words, about a line long", sentAt: 0),
        ChatMessage(id: "sample-2", who: ChatWho(name: "You", me: true), text: "A shorter answer", sentAt: 0),
        ChatMessage(id: "sample-3", who: ChatWho(name: "A sender", me: false), text: "A last message that runs on to a second line of its words", sentAt: 0),
    ]

    var body: some View {
        Bones {
            VStack(alignment: .leading, spacing: Layout.rowGap) {
                ForEach(Self.samples) { message in
                    ChatMessageView(message: message, head: true, reply: nil, canUndo: false, canRetry: false, opening: nil, canOpen: false)
                }
            }
            .padding(.horizontal, Layout.textEdge)
            .padding(.vertical, Layout.rowGap)
        }
        .allowsHitTesting(false)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
    }
}

/// What starts a lost Try Again's read-back: which are Checking, and the host's link.
private struct RetryAsk: Equatable {
    let ids: [String]
    let linked: Bool
}
