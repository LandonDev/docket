import SwiftUI
import TempCodeClient
import TempCodeContract

/// One clash (docs/IOS-DESIGN.md "Work on the phone", ### A clash): a sheet on a phone, the detail on the open Duo
/// (`ClashOpen`). Its title says what is wrong ("Two things at once", "15 minutes short"), then each event with its
/// time, place and job and the ways out it allows, then the drive between them. This Is Fine quiets it until either
/// event changes (operate: it tells no one). Decline and Propose New Time go to other people: his press alone,
/// through the owner's check and the press record (`PressGates`, `PressLedger`), sent at once as the desktop sends.
struct ClashScreen: View {
    @Environment(AppModel.self) private var model
    let environmentId: String
    let clashId: String

    var body: some View {
        if let client = model.registry.client(environmentId) {
            ClashPage(client: client, clashId: clashId)
                .id("\(environmentId)|\(clashId)")
        } else {
            EmptyState("Clash Not Here", icon: .calendarBadgeExclamationmark, detail: "Its computer is not paired with \(ThisDevice.thisDevice).")
                .navigationBarTitleDisplayMode(.inline)
        }
    }
}

private struct ClashPage: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let client: EnvironmentClient
    let clashId: String
    @State private var clash: ClashPhoneRow?
    @State private var read = false
    @State private var readError: String?
    @State private var drive: ClashMiles?
    @State private var step: Step?
    @State private var capsule: Capsule?
    @State private var waiving = false

    private var now: Double { Date().timeIntervalSince1970 * 1000 }

    struct Step: Identifiable, Hashable {
        let way: ClashRules.Way
        let side: ClashSide
        var id: String { "\(way.rawValue)|\(side.eventId)" }
    }

    struct Capsule: Equatable {
        let line: String
        /// The clash This Is Fine was pressed for: Undo takes it back even after the host's push has reloaded the page
        /// without it (a waived pair leaves the range).
        var waived: ClashPhoneRow?
        let id = UUID()
    }

    var body: some View {
        content
            .tcGround()
            // Inside the screen's sheets, which never read at its measure.
            .pageMeasure(.page)
            .navigationTitle(clash.map(ClashRules.title) ?? "Clash")
            .tcTitle(clash.map(ClashRules.title) ?? "Clash")
            .sheet(item: $step) { step in
                if let clash {
                    ClashAnswerSheet(client: client, clash: clash, step: step) { words in
                        show(Capsule(line: words))
                    }
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                Group {
                    if let capsule {
                        UndoCapsule(line: capsule.line, identifier: "clash-undo", undo: capsule.waived.map { row in { Task { await unwaive(row) } } })
                    }
                }
                .transition(reduceMotion ? .opacity : .opacity.combined(with: .offset(y: Motion.travel * 3)))
            }
            .animation(Motion.base, value: capsule?.id)
            .task(id: capsule?.id) {
                guard capsule != nil else { return }
                try? await Task.sleep(for: .seconds(FleetToastCenter.lingerSeconds))
                if !Task.isCancelled { capsule = nil }
            }
            .readsHost(client, rev: client.work.clashesRev, holds: clash != nil) { await load() }
            .refreshable { await load() }
            .accessibilityIdentifier("clash")
    }

    @ViewBuilder private var content: some View {
        if let clash {
            List {
                // A refresh that failed over a clash on screen: what shows is the last read, said once, with Try Again.
                if readError != nil {
                    Section { FailedRead(words: "This clash did not refresh", retry: { await load() }, identifier: "clash-failed", tint: Tint.destructiveText) }
                }
                side(clash.a, clash: clash)
                side(clash.b, clash: clash)
                if let line = driveLine(clash) {
                    Section { Text(line).textStep(.title).tcRow() } header: { SectionHeader("Drive") }
                }
                if client.work.may(.clashesWaive) {
                    Section {
                        // The row's full width is the press, as the list's own action was.
                        Button("This Is Fine") { Task { await waive() } }
                            .tcButton(.secondary, fill: true)
                            .disabled(waiving)
                            .padding(.top, Layout.rowGap * 2)
                            .tcRow()
                            .accessibilityIdentifier("clash-fine")
                    }
                }
            }
            .tcList()
        } else if let failure = readError {
            // The first read failed: nothing is known of the clash, so it is never said to be gone.
            EmptyState("Can’t Read This Clash", icon: .calendarBadgeExclamationmark, detail: failure) {
                // The bones in the failure's place while it reads, then the clash or the new reason.
                Button("Try Again") {
                    self.readError = nil
                    read = false
                    Task { await load() }
                }
                .tcButton(.secondary, size: .small)
            }
        } else if read {
            EmptyState("No Longer a Clash", icon: .checkmarkCircle)
        } else {
            PageBones(label: "Loading the clash", rows: 3)
        }
    }

    /// One event: its title, when, where and its job; then the ways out it allows, while it is ahead.
    private func side(_ side: ClashSide, clash: ClashPhoneRow) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 2) {
                Text(side.title).textStep(.title, weight: .medium)
                Text(ClashRules.timeLine(side, calendar: .current)).textStep(.meta)
                if let place = side.location ?? side.place, !place.isEmpty { Text(place).textStep(.meta).lineLimit(2) }
            }
            .padding(.vertical, Layout.rowVertical)
            .tcRow(.ruled)
            .accessibilityElement(children: .combine)
            if side.endsAt > now, client.work.may(.clashesAnswer) {
                ForEach(ClashRules.ways(side), id: \.self) { way in
                    Button(way.label) { step = Step(way: way, side: side) }
                        .font(TextStep.title.font)
                        .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
                        .contentShape(Rectangle())
                        .buttonStyle(.pressable)
                        .tcRow(.ruled)
                        .accessibilityIdentifier("clash-\(way.rawValue)")
                }
            }
        } header: {
            DotHeading(title: jobName(side), sector: side.sector)
        }
    }

    private func driveLine(_ clash: ClashPhoneRow) -> String? {
        ClashRules.driveLine(minutes: clash.minutes, miles: clash.miles, measured: clash.measured)
            ?? drive.flatMap { ClashRules.driveLine(minutes: $0.minutes, miles: $0.miles, measured: $0.measured) }
    }

    private func jobName(_ side: ClashSide) -> String {
        client.workspaces.first { $0.id == side.workspaceId }?.name ?? TodayWords.sectorName(side.sector)
    }

    // MARK: - reads and presses

    private func load() async {
        let range = ClashRules.window(around: nil, now: now, calendar: .current)
        do {
            let list = try await client.work.clashes(from: range.from, to: range.to)
            clash = ClashRules.find(clashId, in: list.clashes, now: now)
            readError = nil
        } catch {
            readError = ActionError.wrap(error).message
        }
        read = true
        await readDrive()
    }

    /// An overlap carries no drive of its own: ask the host for the miles between the two places.
    private func readDrive() async {
        guard let clash, clash.minutes == nil, drive == nil, client.work.may(.clashesMiles),
              let workspaceId = clash.b.workspaceId ?? clash.a.workspaceId,
              clash.a.place != nil || clash.a.location != nil, clash.b.place != nil || clash.b.location != nil else { return }
        drive = try? await client.work.miles(workspaceId: workspaceId, from: clash.a.eventId, to: clash.b.eventId)
    }

    private func waive() async {
        guard let clash else { return }
        waiving = true
        defer { waiving = false }
        do {
            try await client.work.waive(clash, on: true)
            show(Capsule(line: "Marked fine", waived: clash))
        } catch {
            show(Capsule(line: ActionError.wrap(error).message))
        }
    }

    private func unwaive(_ row: ClashPhoneRow) async {
        capsule = nil
        do {
            try await client.work.waive(row, on: false)
            // The pair is back in the range: read it so the page shows the clash again.
            await load()
        } catch {
            show(Capsule(line: "Couldn’t undo"))
        }
    }

    private func show(_ next: Capsule) {
        capsule = next
    }
}

/// His answer to one event: a decline with an optional note, or a proposed time (filled with the first time the
/// drive allows). Send asks the owner's check, then goes once through the press record; a reply that never came
/// says so and keeps Send off.
private struct ClashAnswerSheet: View {
    /// The field being typed in: its edge takes the accent (`tcField(focused:)`).
    @FocusState private var focus: String?
    @Environment(\.dismiss) private var dismiss
    let client: EnvironmentClient
    let clash: ClashPhoneRow
    let step: ClashPage.Step
    let sent: (String) -> Void
    @State private var note = ""
    @State private var start = Date()
    @State private var end = Date()
    @State private var sending = false
    @State private var line: String?
    @State private var lost = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(step.side.title).textStep(.title, weight: .medium)
                        Text(ClashRules.timeLine(step.side, calendar: .current)).textStep(.meta)
                    }
                    .padding(.vertical, Layout.rowVertical)
                    .tcRow()
                } footer: {
                    // On the column's ground, never the system's footer band (`tcFooter`).
                    Group {
                        Text(step.way.words).textStep(.meta)
                    }
                    .tcFooter()
                }
                if step.way == .propose {
                    Section {
                        DatePicker("Starts", selection: $start).tcRow(.ruled)
                        DatePicker("Ends", selection: $end, in: start...).tcRow(.ruled)
                    } header: {
                        SectionHeader("New time")
                    }
                }
                Section {
                    TextField(step.way == .decline ? "Note to the organizer" : "Note", text: $note, axis: .vertical)
                        .lineLimit(2...6)
                        .focused($focus, equals: "note")
                        .workFieldRow(focused: focus == "note")
                } footer: {
                    // On the column's ground, never the system's footer band (`tcFooter`).
                    Group {
                        if let line { Text(line).textStep(.meta, tint: Tint.destructiveText) }
                    }
                    .tcFooter()
                }
            }
            .tcList()
            .navigationTitle(step.way.label)
            .tcTitle(step.way.label)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if sending {
                        ProgressView()
                    } else {
                        Button(step.way == .decline ? "Decline" : "Send") { Task { await send() } }
                            .disabled(lost)
                            .accessibilityIdentifier("clash-send")
                    }
                }
            }
            .onAppear {
                let offer = ClashRules.freeAfter(clash, eventId: step.side.eventId, now: Date().timeIntervalSince1970 * 1000, calendar: .current)
                start = Date(timeIntervalSince1970: offer.start / 1000)
                end = Date(timeIntervalSince1970: offer.end / 1000)
            }
        }
        .tcSheet(.form)
        .interactiveDismissDisabled(sending)
    }

    private func send() async {
        let from = start.timeIntervalSince1970 * 1000, to = end.timeIntervalSince1970 * 1000
        if step.way == .propose, let problem = ClashRules.timeProblem(start: from, end: to, now: Date().timeIntervalSince1970 * 1000) {
            line = problem
            return
        }
        let reason = step.way == .decline ? "Decline \(step.side.title)" : "Propose a new time for \(step.side.title)"
        // The key the owner's check passes for, carried to where the request leaves and the socket releases it.
        let key = PressGates.key(client.environment, revoked: client.work.keyRevoked)
        if let refused = await PressGates.shared.pass(client, .clashesAnswer, ref: ClashPress.ref(clash.id), rev: ClashPress.rev(clash), reason: reason) {
            line = refused
            return
        }
        sending = true
        defer { sending = false }
        do {
            _ = try await client.work.answer(clash, eventId: step.side.eventId, way: step.way, comment: note,
                                             start: step.way == .propose ? from : nil, end: step.way == .propose ? to : nil, key: key)
            sent(step.way.done(step.side.title))
            dismiss()
        } catch is PressLedger.Unknown {
            lost = true
            line = "The host did not confirm the send. Check the calendar before trying again."
        } catch {
            line = ActionError.wrap(error).message
        }
    }
}

/// Where a clash opens: the detail on the open Duo, a sheet on a phone (`ClashCenter`, drawn by `clashSheet()` on
/// the screens that open one).
@MainActor
enum ClashOpen {
    static func open(environmentId: String, clashId: String, pose: ShellPose, navigator: ShellNavigator) {
        if pose.isSplit {
            navigator.open(.clash(environmentId: environmentId, clashId: clashId))
        } else {
            ClashCenter.shared.target = ClashTarget(environmentId: environmentId, clashId: clashId)
        }
    }
}

struct ClashTarget: Identifiable, Hashable {
    let environmentId: String
    let clashId: String
    var id: String { "\(environmentId)|\(clashId)" }
}

@MainActor @Observable
final class ClashCenter {
    static let shared = ClashCenter()
    var target: ClashTarget?
}

private struct ClashSheetHost: ViewModifier {
    @Bindable var center = ClashCenter.shared

    func body(content: Content) -> some View {
        content.sheet(item: $center.target) { target in
            NavigationStack {
                ClashScreen(environmentId: target.environmentId, clashId: target.clashId)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Done") { center.target = nil } }
                    }
            }
            .presentationDetents([.medium, .large])
        }
    }
}

extension View {
    /// Draws the clash sheet a press on this screen asks for (a phone; the open Duo opens the detail).
    func clashSheet() -> some View {
        modifier(ClashSheetHost())
    }
}
