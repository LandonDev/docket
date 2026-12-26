import PhotosUI
import SwiftUI
import TempCodeClient
import TempCodeContract

/// The bottom of every thread screen: the slot above the composer and the
/// composer's box, floating over the transcript (the content scrolls under
/// them behind the scroll edge effect; ThreadScreen hangs them with
/// `.tcBottomBar`). Both share the transcript's column and edges. The slot
/// (`ComposerSlot`) keeps its 28 pt at regular width whatever it holds; at
/// compact width it rises in on the layout spring when it has something and
/// leaves on a fade, the box gliding down after it. The photos of the next
/// turn and a picked model sit above the box while there are any. The soft
/// edge under the bar (`BottomEdgeFade`) is the dock's own background, so in
/// two-pane it spans the chat column the dock sits under and nothing else;
/// it is the dock's one material, and the band that keeps the box's lower
/// half and the row on the column's ground is flat colour (`DockGround`).
/// The screen owns the composer's focus (`focused`, a plain flag the field's
/// text view follows and writes) for the segment bar rule, and `seed` is the
/// proof's `draft:` text, typed into the field once.
/// Of its session it holds the chrome alone (`ComposerChrome`), and it is
/// drawn again only when one of the things it compares changed: a meta that
/// moves none of them (the activity line, the time) leaves the dock as it is.
struct BottomDock: View, Equatable {
    let client: EnvironmentClient
    let sessionId: String
    let chrome: ComposerChrome
    let dock: DockState
    let focused: Binding<Bool>
    /// The screen's width class: regular keeps the slot's room reserved.
    var regularWidth = false
    var seed: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The focus flag is compared too: a dock that compared equal through a change of it never told its field, so
    /// a tap on the box left the flag true with no keyboard, and a hidden dock's false never put the keys away.
    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.client === rhs.client && lhs.sessionId == rhs.sessionId && lhs.chrome == rhs.chrome && lhs.dock == rhs.dock && lhs.regularWidth == rhs.regularWidth && lhs.seed == rhs.seed
            && lhs.focused.wrappedValue == rhs.focused.wrappedValue
    }

    private var slot: ComposerSlot { ComposerSlot(status: chrome.status, sending: dock.sending) }

    /// A relayed host that is locked or asleep says so in the slot while it is empty.
    private var relayLine: Bool {
        guard client.environment.isRelayed, let presence = client.presence else { return false }
        return RelayWords.stripLine(presence, lockedSince: client.stateSince, now: Date()) != nil
    }

    private var occupies: Bool { ComposerSlot.occupies(slot, regularWidth: regularWidth, relayLine: relayLine) }

    /// Rising in on the layout spring (a fade under reduced motion); leaving
    /// inert on a fade over `fast`, at once under reduced motion.
    private var slotTransition: AnyTransition {
        reduceMotion
            ? .asymmetric(insertion: .opacity.animation(Motion.fast), removal: .identity)
            : .asymmetric(
                insertion: .opacity.combined(with: .offset(y: Motion.travel)).animation(Motion.layout),
                removal: .opacity.animation(Motion.fast)
            )
    }

    /// The dock's top and bottom padding.
    static let edgePadding: CGFloat = 6
    /// The solid band under the dock: from the empty box's middle down past the row under it.
    static let groundBand = TranscriptMetrics.composerBox / 2 + ComposerMetrics.rowGap + ComposerMetrics.row + edgePadding

    var body: some View {
        let _ = PerfCounters.bump(.bottomDockBody)
        let backing = ComposerSlot.backing(occupies: occupies)
        VStack(spacing: ComposerMetrics.slotGap) {
            if occupies {
                WorkingStripView(client: client, sessionId: sessionId, chrome: chrome, dock: dock, slot: slot)
                    .transition(slotTransition)
                    #if DEBUG
                    .layoutProbeFrame("slot.frame")
                    #endif
            }
            ComposerBar(client: client, sessionId: sessionId, chrome: chrome, dock: dock, focused: focused, seed: seed)
                #if DEBUG
                .layoutProbeFrame("composer.frame")
                #endif
        }
        // The dock is its parts' height in every pose and at every size change, never
        // what the bar offers: the band behind it (`BottomEdgeFade`) and the scroll edge
        // effect over the transcript are this height and the fade above it.
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, ComposerBar.edge)
        .padding(.top, Self.edgePadding)
        .padding(.bottom, Self.edgePadding)
        // A slot that takes room has its own band, solid from its top (`ComposerSlot.backing`).
        .background(alignment: .top) {
            BottomEdgeFade(solid: backing == .solid)
                #if DEBUG
                .layoutProbeFrame("dock.fade.frame")
                #endif
        }
        // The soft edge alone ramps over the dock's whole height, and with the keyboard up
        // that height runs down behind the keys, so the row under the box stood on a
        // see-through band. The band from the box's middle down keeps the box's lower half
        // and the row under it on the column's ground; its ramp sits behind the box. It is
        // flat colour: a second material here was one more blur to redraw under every
        // scrolled frame and to resize on every line the field wraps.
        .background(alignment: .bottom) {
            if backing != .solid {
                DockGround()
                    .frame(height: Self.groundBand)
            }
        }
        #if DEBUG
        .layoutProbeFrame("dock.frame")
        #endif
        #if DEBUG
        .onChange(of: backing, initial: true) { LayoutProbe.note("dock.backing", backing.rawValue) }
        .onChange(of: occupies, initial: true) { if !occupies { LayoutProbe.note("slot.frame", "none") } }
        #endif
        .animation(reduceMotion ? (occupies ? Motion.fast : nil) : (occupies ? Motion.layout : Motion.fast), value: occupies)
    }
}

/// The column's ground under the lower half of the dock, as flat colour: clear at its top, the ground itself
/// `BottomEdgeFade.lead` further down, and from there to the screen's edge (behind the keys while the keyboard is up).
/// On an iPad it spans the column past a capped dock's sides, as the fade does (`bottomFadeReach`).
struct DockGround: View {
    @Environment(\.columnGround) private var ground
    @Environment(\.bottomFadeReach) private var reach

    var body: some View {
        VStack(spacing: 0) {
            LinearGradient(colors: [ground.color.opacity(0), ground.color], startPoint: .top, endPoint: .bottom)
                .frame(height: BottomEdgeFade.lead)
            ground.color
        }
        .padOnly { $0.padding(.horizontal, -reach) }
        .padding(.top, -BottomEdgeFade.lead)
        .ignoresSafeArea(edges: .bottom)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// The composer, the desktop's box drawn as one Liquid Glass shape at the
/// field radius (`ComposerMetrics`): `+` at the left (Photos), the field in
/// the prose type, and the one button at the right, on the bottom line as
/// the text grows; under it the row (`ComposerRowView`: the model and its
/// effort, the context meter, the permission mode). The field grows upward
/// 22 pt a line to six lines and scrolls past that; a keystroke snaps the
/// height and a paste of more than one line eases it over `base`
/// (`ComposerHeight`). The button is the desktop's `SendButton`
/// (`ComposerRules`): Send; the steer glyph mid-turn with text; Pause
/// mid-turn with the box empty; a paused thread's text queues. A long press
/// mid-turn with text offers "Queue for the next turn" (`queue.add`) and
/// shows the queue glyph until release; the glyphs trade on the icon swap.
/// Stop lives in the slot above. A model or effort picked in the row rides
/// the next send (`TurnModel`). Photos go up to the host as they are picked
/// (ComposerAttachments.swift). While the host is degraded or the key
/// cannot act, the field carries the reason in place of its placeholder,
/// `+` and the button leave and nothing sends. A light tap on send and on a
/// queue, a selection tick when the hold turns into a queue, never on typing.
/// The typed text lives in a `ComposerDraft` the bar owns, and the field is
/// a text view that keeps its own copy (`ComposerTextField`): a key runs no
/// body at all. Whether the box has words is read by the button's own view
/// and by one small watcher (`ComposerSendButton`, `ContentWatch`), never by
/// this body, so the first key and the last one deleted run those two and
/// leave the bar, the box and the row as they were.
struct ComposerBar: View {
    let client: EnvironmentClient
    let sessionId: String
    let chrome: ComposerChrome
    let dock: DockState
    /// The screen's flag for the field's focus: it reads it for the segment bar rule in compact height.
    let focused: Binding<Bool>
    /// DEBUG proof: text to type into the field and focus, once, without sending.
    var seed: String?
    /// What is typed and picked for this thread's next message, kept by the thread (`ThreadBoxes`): leaving the thread
    /// and coming back, a fold and a relaunch all keep it.
    @State private var kept: ThreadBox
    private var draft: ComposerDraft { kept.draft }
    @State private var busy = false
    /// The host's refusal, shown above the box until the next edit.
    @State private var failure: String?
    /// A message that went to the host's queue, said once above the box until the next edit or the turn's end.
    @State private var queuedNote = false
    /// The long press holds: the button shows the queue glyph until release.
    @State private var holding = false
    /// The block after its grace: a short drop never flashes the field.
    @State private var block: ActionBlock?
    @State private var sentCount = 0
    /// The thread's model until the person picks another; the pick rides
    /// on the next send and the choice follows the thread again.
    @State private var choice: CatalogChoice
    /// The photos and sounds of the next turn, each uploading as soon as it is picked.
    private var uploads: [ComposerUpload] {
        get { kept.uploads }
        nonmutating set { kept.uploads = newValue }
    }
    @State private var picking = false
    @State private var pickingSound = false
    @State private var picked: [PhotosPickerItem] = []
    /// Work's `@` answers for this thread (a Work thread whose key may ask): made once the chrome says Work.
    @State private var mentionAsk: MentionAsk?
    /// A master's Also send to: the other masters the next message also goes to, cleared by its send.
    @State private var alsoTo: [ThreadRef] = []
    @Environment(AppModel.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// A drop that comes back inside this never shows (the desktop's grace).
    static let blockGraceMs = 1_500
    /// From the screen edge to the box: the transcript's text edge, so both share one column.
    static let edge = ReadingMeasure.edge
    /// Photos per turn, a thread's sounds counted with them.
    static let maxPhotos = 4
    /// Between the lines, the strips and the box.
    static let stackGap: CGFloat = 6

    /// The first frame draws what is already known: the thread's own model with the catalog this host last gave
    /// (no spinner that then fades into the name), and a key that cannot act or a halted host as the flat box
    /// (never the glass one first). A dropped link still waits out its grace (`settleBlock`).
    init(client: EnvironmentClient, sessionId: String, chrome: ComposerChrome, dock: DockState, focused: Binding<Bool>, seed: String? = nil) {
        self.client = client
        self.sessionId = sessionId
        self.chrome = chrome
        self.dock = dock
        self.focused = focused
        self.seed = seed
        _kept = State(initialValue: ThreadBoxes.shared.box(environmentId: client.environment.id, sessionId: sessionId))
        _choice = State(initialValue: CatalogChoice(provider: chrome.provider ?? .claude, model: chrome.model ?? "", reasoning: chrome.reasoning, catalog: client.catalog, follows: chrome.provider != nil && chrome.model != nil))
        _block = State(initialValue: client.operateBlock.flatMap { $0.isTransient ? nil : $0 })
    }

    /// The thread may have a job's things: any thread on a computer with Work on. The host's own fence answers what an
    /// `@` finds, and offers a thread in no job nothing.
    private var hasJob: Bool { chrome.work || client.work.isOn }
    /// This thread's chips, waiting for the send.
    private var chipBox: ChipBox { ComposerChips.shared.box(environmentId: client.environment.id, sessionId: sessionId) }
    private var hasChips: Bool { hasJob && !chipBox.chips.isEmpty }
    /// `@` offers the job's things on a host whose answer this key may read (`work.canvas.mentions`).
    private var offersMentions: Bool { hasJob && block == nil && client.work.may(.canvasMentions) }
    /// A photo or a sound is content as text is: alone in the box mid-turn it steers.
    private var hasPhotos: Bool { !uploads.isEmpty }

    /// A turn is open (a watching master's is not): the button pauses or steers.
    private var turnOpen: Bool { ComposerRules.busy(status: chrome.status, sending: dock.sending) }

    /// Every photo is on the host; one still going up or failed holds the send (never Pause).
    private var photosSettled: Bool { uploads.allSatisfy { $0.committed != nil } }

    /// What the button reads besides the typed words (`ComposerSend`): built here without the draft, joined with it
    /// in the button's own view.
    private var sendFacts: ComposerSend {
        ComposerSend(status: chrome.status, sending: dock.sending, hasChips: hasChips, hasPhotos: hasPhotos, photosSettled: photosSettled, inFlight: busy, blocked: block != nil)
    }

    /// What the button does now: read at a tap or a key, never in the body.
    private var intent: ComposerIntent { sendFacts.intent(words: draft.hasContent, holding: holding) }

    /// `+`: the key operates and the host is reachable.
    private var canAttach: Bool { block == nil && client.environment.allows(.operate) }

    var body: some View {
        let _ = PerfCounters.bump(.composerBarBody)
        VStack(alignment: .leading, spacing: Self.stackGap) {
            if let failure {
                QuietLine(icon: .exclamationmarkCircle, text: failure, tint: Tint.destructiveText)
                    .transition(.opacity)
            } else if holding {
                QuietLine(icon: ComposerButton.icon(.queue), text: ComposerIntent.queue.label)
                    .transition(.opacity)
            } else if queuedNote {
                QuietLine(icon: ComposerButton.icon(.queue), text: "Queued for the next turn")
                    .transition(.opacity)
            }
            if !uploads.isEmpty {
                AttachmentStrip(uploads: uploads, onRemove: remove, onRetry: retry)
                    .transition(Motion.appear(reduced: reduceMotion))
            }
            if offersMentions, let mentionAsk {
                // Draws nothing until the box ends on `@words`; it reads them itself, so this body never does.
                MentionPanel(draft: draft, ask: mentionAsk, quiet: !chrome.work, pick: pick)
                    // Escape shuts it over its words, the iPad's alone (Desk/DeskCommands.swift `MentionShut`).
                    .deskMentionShut(draft)
            }
            if hasChips {
                ComposerChipRow(box: chipBox)
                    .transition(Motion.appear(reduced: reduceMotion))
            }
            VStack(spacing: ComposerMetrics.rowGap) {
                // One glass shape needs no container: that is for siblings that merge.
                box
                ComposerRowView(client: client, sessionId: sessionId, chrome: chrome, dock: dock, choice: choice)
            }
        }
        // A hold whose text went (or whose turn ended) is no hold, and an unsent draft holds the Work tab's first
        // place of the day (WorkTab.holdsDraft): both turn on whether the box has words, read in a view of its own.
        .background {
            ContentWatch(draft: draft, send: sendFacts, holding: $holding) { unsent in
                UnsentThreads.shared.set(environmentId: client.environment.id, sessionId: sessionId, unsent: unsent)
            }
        }
        .animation(reduceMotion ? nil : Motion.collapse, value: uploads.isEmpty)
        .animation(reduceMotion ? nil : Motion.collapse, value: hasChips)
        .animation(Motion.crossFade, value: failure)
        .animation(Motion.crossFade, value: holding)
        .animation(Motion.crossFade, value: queuedNote)
        .animation(Motion.crossFade, value: canAttach)
        .sensoryFeedback(.impact(weight: .light), trigger: sentCount)
        .sensoryFeedback(.selection, trigger: holding) { _, now in now }
        .photosPicker(isPresented: $picking, selection: $picked, maxSelectionCount: max(1, Self.maxPhotos - uploads.count), matching: .images)
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            add(items)
            picked = []
        }
        // A sound from Files goes as a file: the host stamps it audio, whatever the model takes.
        .fileImporter(isPresented: $pickingSound, allowedContentTypes: ComposerUpload.soundTypes, allowsMultipleSelection: true) { result in
            guard case .success(let urls) = result else { return }
            add(sounds: urls)
        }
        // The note says what happened to the last message; the turn ending says the rest.
        .onChange(of: turnOpen) { _, open in if !open { queuedNote = false } }
        .task(id: client.operateBlock) { await settleBlock() }
        .onDisappear { ThreadBoxes.shared.save() }
        // The `@` asker: it asks this thread's host and words what it could not search.
        .onChange(of: hasJob, initial: true) {
            guard hasJob, mentionAsk == nil else { return }
            let client = client, sessionId = sessionId
            mentionAsk = MentionAsk(fetch: { text in
                try await client.work.canvas.mentions(sessionId, text: text)
            }, failWords: { kinds in
                MentionWords.failed(kinds, lifeos: MentionWords.lifeosState(client.work.lifeos), host: client.environment.name)
            })
            #if DEBUG
            // The Work fold cycle's chip: one in the box, as a pick would put it.
            if let label = TestHooks.chip { chipBox.add(ChipWords.lifeos(.task, table: .tasks, id: "fold-chip", label: label)) }
            #endif
        }
        // The row under the box names the catalog's models, for every key; a host that comes up asks again.
        .task(id: CatalogChoice.trigger(client)) { await choice.load(client) }
        // A person's edit takes the refusal and the queued note away; nothing else the draft is told does.
        .onAppear {
            draft.onEdit = {
                if failure != nil { failure = nil }
                if queuedNote { queuedNote = false }
            }
        }
        #if DEBUG
        .task {
            guard TestHooks.open == "composer", block == nil else { return }
            try? await Task.sleep(for: .seconds(2))
            focused.wrappedValue = true
        }
        .task(id: chrome.isMaster) {
            // The send set's `also-line`: two other masters picked, as two ticks in the `+` menu would.
            guard TestHooks.open == "also-line", chrome.isMaster, alsoTo.isEmpty else { return }
            try? await Task.sleep(for: .seconds(2))
            alsoTo = AlsoSend.otherMasters(app.registry.listedHosts, this: ThreadRef(environmentId: client.environment.id, sessionId: sessionId))
                .filter { $0.ref.environmentId == client.environment.id && $0.meta.title.hasSuffix(" Master") }.reversed().map(\.ref)
        }
        .onChange(of: seed, initial: true) {
            // The proof's `draft:`: the text lands as if typed and the keyboard comes up; nothing sends.
            guard let seed, block == nil else { return }
            draft.seed(seed)
            focused.wrappedValue = true
        }
        #endif
        .task(id: chrome.provider.map { "\($0.rawValue)/\(chrome.model ?? "")/\(chrome.reasoning?.rawValue ?? "")" }) {
            // The thread's own model lands (or changes under us): the choice follows it unless the person has a pick in hand.
            guard let provider = chrome.provider, let model = chrome.model, let reasoning = chrome.reasoning, !choice.picked else { return }
            choice.follow(provider: provider, model: model, reasoning: reasoning)
        }
    }

    /// The box, with this thread's field and button. A Work thread's box takes a row dragged in as its chip
    /// (`ChipDrag`: a file, a person, a held item), exactly as an `@` pick does.
    private var box: some View {
        ComposerBox(placeholder: placeholder, draft: draft, focused: focused, blocked: block.map { $0.sendText(now: Date().timeIntervalSince1970 * 1000, host: client.environment.name) }, canAttach: canAttach, attachEnabled: uploads.count < Self.maxPhotos, also: also, onAttach: { picking = true }, onAttachSound: { pickingSound = true }, onPastePictures: add) {
            ComposerSendButton(draft: draft, send: sendFacts, holding: $holding, reduced: reduceMotion, onTap: act, onQueue: queue)
        }
        .dropDestination(for: ChipDrag.self) { drags, _ in
            guard hasJob, block == nil else { return false }
            return drags.reduce(false) { added, drag in chipBox.add(drag.chip) || added }
        }
        // A hardware Return (⌘Return under the spike's flag) is the button's tap, Send or Steer with its checks; never
        // Pause (the field's own presses, ComposerTextView.swift). Read at the key, never in this body. On the iPad
        // alone; Escape there shuts the mention list.
        .composerReturn(ComposerReturnAction(canSend: { sendFacts.returnSends(words: draft.hasContent, holding: holding) }, mentionListOpen: { offersMentions && MentionShut.open(draft) }, send: act, shutMention: { MentionShut.shut(draft) }))
    }

    /// A master's picks for the box; nil on any other thread.
    private var also: AlsoPicks? {
        guard chrome.isMaster else { return nil }
        return AlsoPicks(this: ThreadRef(environmentId: client.environment.id, sessionId: sessionId), picked: alsoTo,
                         toggle: { ref in
                             if let at = alsoTo.firstIndex(of: ref) { alsoTo.remove(at: at) } else { alsoTo.append(ref) }
                             if failure == AlsoSend.noFiles { failure = nil }
                         },
                         clear: {
                             alsoTo = []
                             if failure == AlsoSend.noFiles { failure = nil }
                         })
    }

    /// An `@` row picked: its chip goes in the box and the typed `@words` leave it; the caret stays in the field.
    private func pick(_ chip: ContextChip) {
        chipBox.add(chip)
        Motion.withoutAnimation { draft.takeMention() }
    }

    private var placeholder: String {
        if let block {
            return block.sendText(now: Date().timeIntervalSince1970 * 1000, host: client.environment.name)
        }
        return chrome.placeholder
    }

    /// The block as the field shows it: a read-only key or a halt at once,
    /// a dropped link only once it has stayed down past the grace.
    private func settleBlock() async {
        let now = client.operateBlock
        if now == nil || now?.isTransient == false {
            block = now
            return
        }
        if block != nil {
            block = now
            return
        }
        try? await Task.sleep(for: .milliseconds(Self.blockGraceMs))
        guard !Task.isCancelled else { return }
        block = client.operateBlock
    }

    // MARK: photos and sounds

    private func add(_ items: [PhotosPickerItem]) {
        for item in items.prefix(Self.maxPhotos - uploads.count) {
            kept.photoCount += 1
            start(ComposerUpload(item: item, number: kept.photoCount))
        }
    }

    private func add(_ pasted: [NSItemProvider]) {
        for provider in pasted.prefix(Self.maxPhotos - uploads.count) {
            guard let upload = ComposerUpload(pasted: provider, number: kept.photoCount + 1) else { continue }
            kept.photoCount += 1
            start(upload)
        }
    }

    private func add(sounds urls: [URL]) {
        for url in urls.prefix(Self.maxPhotos - uploads.count) {
            start(ComposerUpload(sound: url))
        }
    }

    private func start(_ upload: ComposerUpload) {
        uploads.append(upload)
        upload.start(client, sessionId: sessionId)
    }

    /// The chip goes and its upload stops; a photo already on the host is
    /// simply left out of the turn (the host keeps the file under the
    /// thread's attachment dir).
    private func remove(_ upload: ComposerUpload) {
        upload.cancel()
        uploads.removeAll { $0.id == upload.id }
    }

    private func retry(_ upload: ComposerUpload) {
        upload.start(client, sessionId: sessionId)
    }

    // MARK: send, steer, queue and pause

    /// The button's tap: what its glyph says.
    private func act() {
        switch intent {
        case .send: send()
        case .steer: steer()
        case .queue: queue()
        case .pause: pause()
        }
    }

    /// Into the live turn, as the desktop's composer steers (`queue.add
    /// { steer: true }`): the bubble's word says Sent, then Received.
    private func steer() {
        submit { body, settings, attachments in
            try await client.steer(sessionId, text: body, model: settings, attachments: attachments)
        }
    }

    /// A turn into a thread with none open.
    private func send() {
        submit { body, settings, attachments in
            try await client.send(sessionId, text: body, model: settings, attachments: attachments)
            // The person started this turn: it goes on the lock screen.
            if let session = client.currentSession(sessionId), session.parentId == nil { app.activities.sent(client, session, registry: app.registry) }
        }
    }

    /// For the next turn: the host's queue, the desktop's ⌘-click.
    private func queue() {
        submit { body, settings, attachments in
            if case .queued = try await client.queue(sessionId, text: body, model: settings, attachments: attachments) {
                queuedNote = true
            }
        }
    }

    /// The text, the pick and the photos go out together; a refusal gives
    /// all three back: the sent words ahead of what was typed meanwhile
    /// (`ComposerDraft.restore`), the sent photos ahead of those picked since.
    private func submit(_ deliver: @escaping (String, TurnModel?, [Attachment]) async throws -> Void) {
        let typed = draft.trimmed
        guard !typed.isEmpty || hasChips || !uploads.isEmpty, !busy, photosSettled else { return }
        // A copy to another master carries words alone: with photos in the box nothing goes, and the line says why.
        let also = chrome.isMaster ? alsoTo : []
        if !also.isEmpty, !uploads.isEmpty {
            failure = AlsoSend.noFiles
            return
        }
        busy = true
        // The chips go out as their lines above his words (`ChipWords.message`, the desktop's `withContextChips`).
        let chips = hasJob ? chipBox.take() : []
        let body = ChipWords.message(chips, text: typed)
        // A keyboard action never animates: the field empties at once.
        Motion.withoutAnimation { draft.clear() }
        // The click is no edit: the lines about the last message leave here.
        failure = nil
        queuedNote = false
        sentCount += 1
        // Only a pick rides on the turn: the catalog settling the chips onto a model the host has is not one.
        // The session is read as it is at the click, never from a body's copy.
        let settings = choice.picked ? client.currentSession(sessionId).flatMap { TurnModel.override(for: $0, provider: choice.key.provider, model: choice.key.model, reasoning: choice.reasoning) } : nil
        let photos = uploads
        let attachments = photos.compactMap(\.committed)
        uploads = []
        // The picks are for this message alone.
        alsoTo = []
        let registry = app.registry
        Task {
            // The box takes the next message as soon as his own went: the copies below are not waited for.
            defer { busy = false }
            do {
                try await deliver(body, settings, attachments)
                // The pick went with the turn; the chips follow the thread's model again once its push lands.
                choice.release()
                // His own send went: the same words to each picked master, each through its own host, in a task
                // of their own. A far host that is slow to answer holds its copy and nothing here.
                if !also.isEmpty { Task { await AlsoSendRun.run(also, text: body, registry: registry) } }
            } catch {
                if !typed.isEmpty { draft.restore(typed) }
                chipBox.restore(chips)
                uploads = photos + uploads
                if alsoTo.isEmpty { alsoTo = also }
                failure = ActionError.wrap(error).message
            }
        }
    }

    private func pause() {
        guard !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                try await client.pause(sessionId)
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }
}

/// The thread's button with what it reads: the one view outside the field that reads whether the box has words
/// (`ComposerDraft.hasContent`, assigned only when it flips). The first key turns Send on here and the bar around
/// it stays as it was; every other fact comes from the bar already joined (`ComposerSend`).
private struct ComposerSendButton: View {
    let draft: ComposerDraft
    let send: ComposerSend
    @Binding var holding: Bool
    let reduced: Bool
    let onTap: () -> Void
    let onQueue: () -> Void

    var body: some View {
        let words = draft.hasContent
        ComposerButton(intent: send.intent(words: words, holding: holding), enabled: send.enabled(words: words, holding: holding), offersQueue: send.offersQueue(words: words), holding: $holding, reduced: reduced, onTap: onTap, onQueue: onQueue)
    }
}

/// What the bar does when the box's content flips, in a view that draws nothing: the long press's hold ends once a
/// tap would no longer steer, and the thread is marked as holding an unsent draft or not. It reads the draft so
/// the bar's body does not.
private struct ContentWatch: View {
    let draft: ComposerDraft
    let send: ComposerSend
    @Binding var holding: Bool
    let unsent: (Bool) -> Void

    var body: some View {
        let words = draft.hasContent
        Color.clear
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .onChange(of: send.offersQueue(words: words)) { _, offers in if !offers { holding = false } }
            .onChange(of: send.unsent(words: words), initial: true) { _, unsent in self.unsent(unsent) }
    }
}

/// The box's one button, the desktop's `SendButton`: a 28 pt solid `primary`
/// circle with the glyph in `primaryInk` (inside the box's glass it is solid,
/// never glass on glass), the glyph what a tap does, trading on the icon swap
/// in the same frame so nothing moves around it. Off, it is the `muted` step
/// with a muted glyph. Mid-turn with
/// text a press held past the system's long press turns the steer into a
/// queue: the queue glyph shows until release, and release queues; a
/// finger that slides away lets go of both. Its touch reaches 44 pt.
struct ComposerButton: View {
    let intent: ComposerIntent
    let enabled: Bool
    let offersQueue: Bool
    @Binding var holding: Bool
    let reduced: Bool
    /// The send is out (a draft's create): a spinner holds the glyph's place, the button off.
    var busy = false
    let onTap: () -> Void
    let onQueue: () -> Void
    @State private var pressed = false
    @State private var inside = true
    @State private var hold: Task<Void, Never>?
    /// 28 pt at the default text size, grown with the field's type up to the touch's 44.
    @ScaledMetric(relativeTo: .subheadline) private var scaledSide = ComposerMetrics.control
    private var side: CGFloat { ComposerMetrics.side(scaledSide) }
    private var outset: CGFloat { ComposerMetrics.hitOutset(side) }

    /// The glyph for an intent: the desktop's arrow, corner, list-plus and pause.
    static func icon(_ intent: ComposerIntent) -> Icon {
        switch intent {
        case .send: .arrowUp
        case .steer: .arrowTurnDownRight
        case .queue: .textBadgePlus
        case .pause: .pauseFill
        }
    }

    private var fill: Color { enabled ? Tint.primary : Surface.muted }

    private var glyphColor: Color { enabled ? Tint.primaryInk : Ink.muted }

    var body: some View {
        ZStack {
            if busy {
                ProgressView()
                    .controlSize(.small)
                    .transition(Motion.iconSwap(reduced: reduced))
            } else {
                Glyph(Self.icon(intent))
                    .dynamicTypeSize(...ComposerMetrics.glyphCap)
                    .foregroundStyle(glyphColor)
                    .id(intent)
                    .transition(Motion.iconSwap(reduced: reduced))
            }
        }
        .frame(width: side, height: side)
        .background(fill, in: Circle())
        .animation(reduced ? Motion.iconFade : Motion.iconSwap, value: intent)
        .animation(reduced ? Motion.iconFade : Motion.iconSwap, value: busy)
        .animation(Motion.crossFade, value: enabled)
        .scaleEffect(pressed && !reduced ? Motion.pressScale : 1)
        .opacity(pressed && reduced ? Motion.pressDim : 1)
        .animation(Motion.press, value: pressed)
        .padding(outset)
        .contentShape(Rectangle())
        .gesture(press)
        .padding(-outset)
        .accessibilityElement()
        .accessibilityLabel(busy ? "Sending" : intent.label)
        .accessibilityAddTraits(.isButton)
        // Off (no text, an upload pending), VoiceOver says dimmed.
        .disabled(!enabled)
        .accessibilityAction { if enabled { onTap() } }
        .accessibilityActions {
            if offersQueue { Button(ComposerIntent.queue.label, action: onQueue) }
        }
    }

    /// One touch from down to up, in the 44 pt square it draws in.
    private var press: some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { value in
                let touch = side + 2 * outset
                let square = CGRect(origin: .zero, size: CGSize(width: touch, height: touch))
                inside = square.insetBy(dx: -outset, dy: -outset).contains(value.location)
                if !pressed {
                    pressed = true
                    startHold()
                }
                if !inside {
                    hold?.cancel()
                    holding = false
                }
                pressed = inside
            }
            .onEnded { _ in
                hold?.cancel()
                let queues = holding
                pressed = false
                holding = false
                guard inside else { inside = true; return }
                if queues { onQueue() } else if enabled { onTap() }
            }
    }

    private func startHold() {
        hold?.cancel()
        guard offersQueue, enabled else { return }
        hold = Task { @MainActor in
            try? await Task.sleep(for: .seconds(ComposerRules.queueHold))
            guard !Task.isCancelled, pressed, inside, offersQueue else { return }
            holding = true
        }
    }
}

/// The box itself, the one drawing a thread's composer and a project's
/// draft share: one glass shape at the field radius, `+` at the left (a bare
/// 28 pt glyph inside the box's glass, never glass on glass, its touch
/// reaching 44 pt, off once the turn holds four photos; at a larger text size
/// it and the button grow with the type up to 44 pt and their glyphs stop at
/// accessibility 1, so neither spills over the field), the field in the
/// prose type, and the caller's button at the right; the controls stay on
/// the bottom line as the field grows. `blocked` is the reason the key or
/// the link cannot act: it takes the placeholder's place, the field is
/// off, and `+` and the button leave. A tap on the padding gives the field
/// the keys in that touch (`FieldFocus`); the tap target lies behind the row,
/// so a touch in the words, on `+` or on the button is theirs alone.
/// The box holds the draft and never reads its text. Its field is the text
/// view (`ComposerTextField`) for a thread, a project's draft and a chat's
/// reply alike, where a key runs no body; its focus is a plain flag of the
/// caller's, which the field follows and writes.
struct ComposerBox<Trailing: View>: View {
    let placeholder: String
    let draft: ComposerDraft
    @Binding var focused: Bool
    let blocked: String?
    let canAttach: Bool
    let attachEnabled: Bool
    /// A master's: `+` is a menu that ends in Also send to, and the picks show as one line over the field.
    let also: AlsoPicks?
    let onAttach: () -> Void
    /// A thread's: `+` is a menu that also offers a sound from Files.
    let onAttachSound: (() -> Void)?
    /// A thread's: a picture pasted into the field, taken as a photo.
    let onPastePictures: (([NSItemProvider]) -> Void)?
    let button: Trailing
    /// `+` at the text size in use: 28 pt at the default, never past the touch's 44.
    @ScaledMetric(relativeTo: .subheadline) private var scaledSide = ComposerMetrics.control
    private var side: CGFloat { ComposerMetrics.side(scaledSide) }
    /// The field's text view, reached at once from a tap on the padding.
    @State private var field = FieldFocus()

    /// True makes the field take the keys, false lets them go, and the field writes it when it takes or loses
    /// them by itself.
    init(placeholder: String, draft: ComposerDraft, focused: Binding<Bool>, blocked: String? = nil, canAttach: Bool = true, attachEnabled: Bool = true, also: AlsoPicks? = nil, onAttach: @escaping () -> Void, onAttachSound: (() -> Void)? = nil, onPastePictures: (([NSItemProvider]) -> Void)? = nil, @ViewBuilder button: () -> Trailing) {
        self.placeholder = placeholder
        self.draft = draft
        _focused = focused
        self.blocked = blocked
        self.canAttach = canAttach
        self.attachEnabled = attachEnabled
        self.also = also
        self.onAttach = onAttach
        self.onAttachSound = onAttachSound
        self.onPastePictures = onPastePictures
        self.button = button()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if blocked == nil, let also, !also.picked.isEmpty {
                AlsoLine(also: also)
                    // On the field's text edge: past `+` and the gap after it.
                    .padding(.leading, canAttach ? side + ComposerMetrics.gap : ComposerMetrics.gap)
                    .transition(.opacity)
            }
            row
        }
        .padding(.horizontal, ComposerMetrics.inset)
        .padding(.vertical, ComposerMetrics.edge)
        .frame(maxWidth: .infinity, alignment: .leading)
        // Behind the row, never over it: the text view's own touches (the caret, a selection, its scroll) and the
        // controls' come first, and the padding and gaps they leave fall through to here.
        .background {
            if blocked == nil {
                Color.clear
                    .contentShape(RoundedRectangle.corner(ComposerMetrics.radius))
                    .onTapGesture(perform: take)
                    .accessibilityHidden(true)
            }
        }
        .modifier(ComposerSurface(off: blocked != nil))
        .animation(Motion.crossFade, value: also?.picked.isEmpty ?? true)
    }

    /// A tap on the padding: the text view takes the keys in this touch, and the flag follows.
    private func take() {
        field.take()
        if !focused { focused = true }
    }

    private var plus: some View {
        Glyph(.plus)
            .dynamicTypeSize(...ComposerMetrics.glyphCap)
            .foregroundStyle(attachEnabled || also != nil ? Ink.muted : Ink.faint)
            .frame(width: side, height: side)
            .padding(ComposerMetrics.hitOutset(side))
            .contentShape(Rectangle())
            .padding(-ComposerMetrics.hitOutset(side))
    }

    private var row: some View {
        HStack(alignment: .bottom, spacing: ComposerMetrics.gap) {
            if canAttach, also != nil || onAttachSound != nil {
                Menu {
                    Button("Add photos", icon: .photo, action: onAttach)
                        .disabled(!attachEnabled)
                    if let onAttachSound {
                        Button("Add audio", icon: .waveform, action: onAttachSound)
                            .disabled(!attachEnabled)
                    }
                    if let also {
                        AlsoSendMenu(also: also)
                    }
                } label: {
                    plus
                }
                .buttonStyle(.pressable)
                // Full, a thread's menu has nothing to offer; a master's still has Also send to.
                .disabled(!attachEnabled && also == nil)
                .accessibilityLabel("Add")
                .transition(.opacity)
            } else if canAttach {
                Button(action: onAttach) {
                    plus
                }
                .buttonStyle(.pressable)
                .disabled(!attachEnabled)
                .accessibilityLabel("Add photos")
                .transition(.opacity)
            }
            Group {
                if let blocked {
                    // The reason whole, wrapping at any text size: a field's prompt is cut to one line.
                    Text(blocked)
                        .transcriptType(TranscriptType.prose)
                        .foregroundStyle(Ink.muted)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    ComposerTextField(draft: draft, prompt: placeholder, label: "Message", focused: $focused, field: field, onPictures: onPastePictures)
                }
            }
            .padding(.vertical, ComposerMetrics.fieldPad)
            .padding(.leading, canAttach ? 0 : ComposerMetrics.gap)
            .frame(minHeight: side)
            if blocked == nil {
                button
                    .transition(.opacity)
            }
        }
    }
}

/// The keys put away from anywhere: whichever field holds them lets them go, and the flag it follows hears it
/// from the field (`ComposerTextView`). A call with no field holding them does nothing.
@MainActor
enum KeyboardAway {
    static func now() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
}

extension View {
    /// A surface with nothing of its own to press, as iMessage's: a tap on it puts the keys away, and where it does
    /// not scroll (`drags`) so does 16 pt of drag down (`KeyboardDrag`). A control or a link inside keeps its own
    /// tap. Off while `on` is false, so a surface with the keys down costs nothing and takes no touch.
    func keysAway(_ on: Bool = true, drags: Bool = false) -> some View {
        modifier(KeysAway(on: on, drags: drags))
    }
}

private struct KeysAway: ViewModifier {
    let on: Bool
    let drags: Bool

    func body(content: Content) -> some View {
        content
            .contentShape(Rectangle())
            .gesture(TapGesture().onEnded { KeyboardAway.now() }, including: on ? .all : .subviews)
            .simultaneousGesture(
                DragGesture(minimumDistance: CGFloat(KeyboardDrag.distance)).onChanged { drag in
                    if KeyboardDrag.dismisses(translation: Double(drag.translation.height), keyboardUp: true, dismissed: false) { KeyboardAway.now() }
                },
                including: on && drags ? .all : .subviews
            )
    }
}

/// The box's surface: the floating glass while it takes words; flat `card`
/// with a hairline while it cannot (a read-only key, a locked or unreachable
/// host), the same shape and size, so a box that only gives a reason reads
/// quieter than one that takes a message and has no sheen to draw the eye.
private struct ComposerSurface: ViewModifier {
    let off: Bool

    func body(content: Content) -> some View {
        let shape = RoundedRectangle.corner(ComposerMetrics.radius)
        if off {
            content
                .background(Surface.card, in: shape)
                .hairlineBorder(shape, color: Edge.border)
        } else {
            content.tcGlass(in: shape)
        }
    }
}
