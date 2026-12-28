import SwiftUI
import TempCodeClient
import TempCodeContract

/// The held line under a Work thread's call (phone-nav.html, "A held send"):
/// the Outbox glyph in the row's glyph column, "Held" and the act in his
/// words, muted. Held is not Needs you: never amber, never a card, and the
/// turn went on. A tap opens it in place to the act as it will go, in a
/// hairline frame with no fill, with Send, Edit and Discard. Send waits its
/// five seconds here, the line reading "Sending… Undo". A failed send reads
/// "Not sent" (or "May have gone") and its "Send Again…" opens the item, where
/// the reason stands. Once decided the line says so and opens nothing.
struct HeldInline: View {
    let n: Int
    let act: String
    /// The computer the thread runs on; the act may wait on another (`place`).
    let client: EnvironmentClient
    /// The thread that wrote the act.
    let writer: String?
    /// Inside a group's table the table is already the frame: the line takes the table's inset and the
    /// opened act draws no frame of its own (never a card in a card).
    var inTable = false
    /// Drawn in the sheet of a thread's waiting sends (`HeldSheet`): the act stands open from the start, and Edit, which
    /// opens the item's own page, puts the sheet away first (`leaving`). A row of the transcript has neither.
    var opened = false
    var leaving: (() -> Void)? = nil
    /// The key this row told `HeldInView` it shows.
    @State private var inView: String?
    @Environment(ShellNavigator.self) private var navigator
    @Environment(AppModel.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.displayScale) private var displayScale
    @State private var open = false
    @State private var confirmDiscard: OutboxItem?
    /// Why his last press here did not start or did not go, under the act until his next press.
    @State private var line: String?
    /// The opened act's fields and body, made off the main actor once per revision of the item: a push to any other
    /// item, or a countdown's tick, redraws this line without parsing a mail's html again.
    @State private var made: Made?
    /// A Send on its way from here: a second tap before its answer starts nothing.
    @State private var sending = false

    struct Made {
        let item: OutboxItem
        let view: OutboxModel.PayloadView
    }

    /// The waiting item this line names and the computer that holds it, the thread's own first; no item once it is
    /// decided. `read`: every computer that could hold it has said what waits. Read once per body.
    private var place: (holder: EnvironmentClient, item: OutboxItem?, read: Bool) {
        let hosts = [client] + app.registry.ordered.filter { $0 !== client }
        if let found = OutboxModel.holder(n, writer: writer, in: hosts.map(\.work.items)) { return (hosts[found.at], found.item, true) }
        let unread = hosts.contains { $0.work.isOn && !$0.work.listed && ($0 === client || $0.status.transport == .open) }
        return (client, nil, !unread)
    }

    var body: some View {
        let presses = OutboxPresses.shared
        let place = place
        let (holder, item) = (place.holder, place.item)
        let entry = item.map { OutboxModel.Entry(environmentId: holder.environment.id, item: $0) }
        // Counting (with Undo), waiting its turn behind another, or on its way: all are "Sending".
        let pending = entry.map(presses.hides) ?? false
        let counting = entry.map { presses.pending?.id == $0.id } ?? false
        // A press of this item the background or a lost link put back: said here, as the Outbox's list says it.
        let notice = entry.flatMap(presses.notice(for:))
        // A press whose answer is out or lost: the line says so and offers nothing until it is read back.
        let checking = item.map { holder.work.presses.busy(host: holder.environment.id, ref: OutboxModel.key($0.ref)) } ?? false
        VStack(alignment: .leading, spacing: 6) {
            // Undo sits beside the line's own button, never inside it, so VoiceOver reaches both.
            HStack(spacing: Layout.rowGap) {
                // Sending, Checking and Was held open nothing: plain text, no button. Held opens the act in place.
                if item == nil || pending || checking {
                    lineLabel(item, read: place.read, pending: pending, checking: checking)
                        .accessibilityElement(children: .combine)
                } else {
                    Button {
                        withAnimation(reduceMotion ? nil : Motion.expand) { open.toggle() }
                    } label: {
                        lineLabel(item, read: place.read, pending: pending, checking: checking)
                    }
                    .buttonStyle(.pressable)
                    // The line stays 28 pt; the hit area reaches 44 above and below it.
                    .contentShape(Rectangle().inset(by: -8))
                    .accessibilityHint(open ? "Closes the held act" : "Shows the held act")
                }
                if counting {
                    // Plain words, the desktop's ghost: medium in the foreground ink, never the accent.
                    Button("Undo") { presses.undo() }
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(Ink.foreground)
                        // The line stays 28 pt; the hit area reaches 44 around the word.
                        .frame(minHeight: 28)
                        .contentShape(Rectangle().inset(by: -8))
                        .buttonStyle(.pressable)
                }
            }
            if let notice, !pending {
                Text(notice)
                    .textStep(.meta)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if open, let item, let entry, !pending, !checking {
                frame(item, entry: entry, holder: holder)
                    .transition(.opacity)
            }
        }
        .padding(.horizontal, inTable ? TranscriptMetrics.tableInset : 0)
        .onChange(of: pending) { if pending { open = false } }
        .task(id: open ? item : nil) {
            guard open, let item, made?.item != item else { return }
            let view = await Task.detached(priority: .userInitiated) { OutboxModel.actView(item) }.value
            if !Task.isCancelled { made = Made(item: item, view: view) }
        }
        .onAppear {
            if opened { open = true }
            shows(item)
        }
        // The item can land after its row does.
        .onChange(of: item?.ref) { shows(item) }
        .onDisappear { shows(nil) }
        #if DEBUG
        .onChange(of: item?.ref, initial: true) { if TestHooks.open == "held", item != nil { open = true } }
        #endif
        .outboxDiscardPrompt($confirmDiscard) { item, reason in
            Task {
                line = await OutboxPresses.shared.discard(OutboxModel.Entry(environmentId: holder.environment.id, item: item), reason: reason)
            }
        }
        .accessibilityIdentifier("held-inline")
    }

    /// The line itself: the Outbox glyph, where the act stands, and the act in his words.
    private func lineLabel(_ item: OutboxItem?, read: Bool, pending: Bool, checking: Bool) -> some View {
        HStack(spacing: Layout.rowGap) {
            // A send that did not go shows the desktop's failure mark; else the Outbox's own glyph, muted.
            Group {
                if item?.state == .failed {
                    Glyph(.exclamationmarkCircle, size: .small).foregroundStyle(Tint.destructive)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(OutboxModel.inlineLead(item, pending: pending, checking: checking))
                } else {
                    Glyph(WorkGlyph.outboxIcon, size: .small).foregroundStyle(.secondary)
                }
            }
            .frame(width: Layout.markWidth)
            // A failed send's mark says "Not sent" (and VoiceOver hears it), so the act stands alone beside it; else the
            // lead word ("Held", "Sending", "May have gone") before the act (`OutboxModel.inlineLead`).
            (Text(markSays(item) ? "" : OutboxModel.inlineLead(item, pending: pending, checking: checking, read: read) + " ").foregroundStyle(.secondary) + Text(act).foregroundStyle(.primary))
                .font(.footnote)
                .lineLimit(open ? nil : 1)
            Spacer(minLength: 0)
        }
        .frame(minHeight: 28)
        .contentShape(Rectangle())
    }

    /// The failure mark stands for the lead word: a send that did not go, and not one that may have gone.
    private func markSays(_ item: OutboxItem?) -> Bool { item?.state == .failed && item?.outcomeUnknown != true }

    /// Tells the line over the composer which act this row has on screen; the sheet's rows tell nothing.
    private func shows(_ item: OutboxItem?) {
        let key = leaving == nil ? item.map { OutboxModel.key($0.ref) } : nil
        guard key != inView else { return }
        if let inView { HeldInView.shared.leave(inView) }
        if let key { HeldInView.shared.enter(key) }
        inView = key
    }

    /// The item's own page, over the Outbox, as a notice opens it.
    private func page(_ entry: OutboxModel.Entry) {
        leaving?()
        Task { await navigator.openHeld(.outboxItem(environmentId: entry.environmentId, ref: OutboxModel.key(entry.item.ref))) }
    }

    /// The act as it will go, in a hairline frame (radius 12, no fill), and its three buttons.
    private func frame(_ item: OutboxItem, entry: OutboxModel.Entry, holder: EnvironmentClient) -> some View {
        // The kept view when it is of this very item; else, for the draw before the task lands, made here.
        let view = made.flatMap { $0.item == item ? $0.view : nil } ?? OutboxModel.actView(item)
        return VStack(alignment: .leading, spacing: 8) {
            ForEach(view.fields) { field in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(field.label).textStep(.meta).frame(width: 56, alignment: .leading)
                    Text(field.value).font(.footnote).fixedSize(horizontal: false, vertical: true)
                }
                // A held change's next change starts a group: 8pt more over the stack's own 8.
                .padding(.top, field.gap ? 8 : 0)
            }
            if let body = view.body {
                // The whole body, as it will go: Send is pressed on what was read, never on a cut.
                Text(body.text)
                    .font(.footnote)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if holder.work.may(.outboxSend) {
                HStack(spacing: 8) {
                    // The desktop's verb bar: Discard plain words at the start, Edit a secondary chip, the verb the one
                    // solid primary. Solid, not glass: the opened act is content in the transcript.
                    Button("Discard", role: .destructive) { confirmDiscard = item }
                        .tcButton(.ghost, size: .small)
                    Spacer(minLength: 0)
                    if OutboxModel.editable(item.kind) {
                        // Edit is the detail's own sheet: the item over the Outbox, as a notice opens it.
                        PillButton("Edit") { page(entry) }
                    }
                    let verb = OutboxModel.pressWord(item, fallback: item.verb)
                    if item.state == .stale {
                        // Out of date: nothing to send; its own page asks the thread again.
                        PillButton("Open…") { page(entry) }
                    } else if OutboxModel.inlineOpens(item) {
                        // A failed send's reason and "Check Sent first", a LifeOS reply's quote and a computer act's
                        // picture show only in the detail: "Send Again…" or the verb opens it, never sends from here.
                        // The kit's pill in the primary: one line at its own width, so the verb never wraps beside Edit.
                        PillButton("\(verb)…", tint: Tint.primary) { page(entry) }
                    } else {
                        PillButton(verb, tint: Tint.primary) {
                            guard !sending else { return }
                            sending = true
                            Task {
                                line = await OutboxPresses.shared.send(entry, quiet: true)
                                sending = false
                            }
                        }
                    }
                }
                .padding(.top, 2)
                if let line {
                    Text(line)
                        .textStep(.meta, tint: Tint.destructiveText)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .padding(inTable ? 0 : 12)
        .padding(.bottom, inTable ? 8 : 0)
        .overlay {
            if !inTable { RoundedRectangle.fieldCorner.stroke(Edge.border, lineWidth: Hairline.thickness(scale: displayScale)) }
        }
    }
}
