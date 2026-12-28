import SwiftUI
import TempCodeClient
import TempCodeContract

/// The row under the composer's box, the desktop's (docs/LAYOUT.md
/// "Composer"): 24 pt, 4 pt under the box and on its edges, always there,
/// in every pose. At the left the model and its effort, a menu of the
/// catalog's models by provider with a check on the current one and then
/// Effort with the model's ladder; a pick rides the next send as
/// `TurnModel`. On a thread whose model lists a speed tier, then Speed
/// (`session.tune`), shown at once and put back on a refusal. At the right the context meter (a 14 pt ring and the
/// percent, amber from 85 %, a spinner while compacting, nothing until the
/// host reports a level and a window) and the permission mode
/// (`session.permission`, approve; a lesser key reads it). Quiet controls
/// in the detail type and secondary, each touch reaching 44 pt. A narrow row
/// gives way in the desktop's order and never wraps (`ComposerRow.fit`).
/// Of the thread's session it holds what it draws (`ComposerChrome`); the
/// mode's pick reads the session as it is when it runs.
struct ComposerRowView: View {
    let client: EnvironmentClient
    /// The thread; nil on a project's draft.
    var sessionId: String?
    var chrome: ComposerChrome?
    var dock: DockState?
    @Bindable var choice: CatalogChoice
    /// A project's draft: its mode before any thread exists, set here and
    /// sent with the create; nil on a thread, whose mode is `session.permission`.
    var draftMode: Binding<PermissionPolicy>?
    /// A draft's catalog waiting on its host's link ("Waiting for box"): the
    /// line takes the model's place until the catalog lands. A catalog whose
    /// asks failed over an open link says "Couldn't load models" with Retry
    /// there instead, on a draft and a thread alike (`CatalogChoice.failed`).
    var waiting: String?
    /// The row's own width, measured; unmeasured, everything fits.
    @State private var width: CGFloat?
    /// The mode this device asked for, shown until the host's push carries it (or refuses it).
    @State private var asked: PermissionPolicy?
    /// The speed this device asked for, the same way.
    @State private var askedSpeed: ComposerModel.Speed?

    private var fit: ComposerRow.Fit { ComposerRow.fit(width: Double(width ?? .greatestFiniteMagnitude)) }

    /// The harness squeezes the window: the meter's ring turns to a spinner.
    private var compacting: Bool {
        guard let dock else { return false }
        return dock.compacting && ComposerRules.busy(status: chrome?.status, sending: dock.sending)
    }

    private var modelAccess: ComposerRow.Access {
        choice.catalog == nil ? .readOnly : ComposerRow.modelAccess(operate: client.environment.allows(.operate))
    }

    private var modeAccess: ComposerRow.Access {
        ComposerRow.modeAccess(hasThread: chrome?.exists == true || draftMode != nil, approve: client.environment.allows(.approve))
    }

    var body: some View {
        // The widths give way at the default text size; a larger one keeps
        // giving way in the same order, and only the last lets the name truncate.
        let _ = PerfCounters.bump(.composerRowBody)
        let steps = ComposerRow.steps(from: fit)
        ViewThatFits(in: .horizontal) {
            ForEach(Array(steps.enumerated()), id: \.offset) { _, step in
                content(step, truncates: false)
            }
            content(steps[steps.count - 1], truncates: true)
        }
        .padding(.horizontal, ComposerMetrics.inset)
        .frame(minHeight: ComposerMetrics.row)
        .frame(maxWidth: .infinity)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .onChange(of: chrome?.permission) { asked = nil }
        .onChange(of: chrome?.speed) { askedSpeed = nil }
        .animation(Motion.crossFade, value: waiting)
        .animation(Motion.crossFade, value: choice.slot)
    }

    private func content(_ fit: ComposerRow.Fit, truncates: Bool) -> some View {
        HStack(spacing: TranscriptMetrics.glyphGap) {
            model(fit, truncates: truncates)
            Spacer(minLength: 0)
            if let meter = ComposerRow.meter(chrome?.context, compacting: compacting) {
                context(meter, fit: fit)
                    .fixedSize()
                    .layoutPriority(1)
            }
            if modeAccess != .hidden, let current = draftMode?.wrappedValue ?? chrome?.permission.map({ asked ?? $0 }) {
                mode(current, fit: fit)
                    .fixedSize()
                    .layoutPriority(1)
            }
            SwitcherButton() // Shell/Switcher.swift: nothing beside a list
        }
    }

    // MARK: the model

    @ViewBuilder
    private func model(_ fit: ComposerRow.Fit, truncates: Bool) -> some View {
        if let waiting {
            Text(waiting)
                .transcriptType(TranscriptType.detail)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.tail)
                .fixedSize(horizontal: !truncates, vertical: false)
                .transition(.opacity)
        } else {
            switch choice.slot {
            case .failed(let retrying):
                failedLine(truncates: truncates, retrying: retrying)
                    .transition(.opacity)
            case .spinner:
                ProgressView()
                    .controlSize(.mini)
                    .accessibilityLabel("Loading models")
                    .rowHit()
                    .transition(.opacity)
            case .picked:
                pickedModel(fit, truncates: truncates)
            }
        }
    }

    /// The catalog's asks failed over an open link, the retry after 2 s too
    /// (`CatalogLoad.failed`): the words in the row's detail type, then Retry,
    /// the one action, in medium `foreground`; its touch reaches 44 pt. While its ask
    /// is out the line holds and a spinner takes Retry's place.
    private func failedLine(truncates: Bool, retrying: Bool) -> some View {
        HStack(spacing: TranscriptMetrics.wordGap) {
            Text(CatalogLoad.failedLine)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.tail)
                .fixedSize(horizontal: !truncates, vertical: false)
            ZStack {
                Button("Retry") { Task { await choice.retry(client) } }
                    .fontWeight(.medium)
                    .foregroundStyle(Ink.foreground)
                    .fixedSize()
                    .rowHit()
                    .padding(.horizontal, ComposerMetrics.rowHitOutset)
                    .contentShape(Rectangle())
                    .padding(.horizontal, -ComposerMetrics.rowHitOutset)
                    .buttonStyle(.pressableStatic)
                    .opacity(retrying ? 0 : 1)
                    .disabled(retrying)
                if retrying {
                    ProgressView()
                        .controlSize(.mini)
                        .accessibilityLabel("Retrying")
                }
            }
            .animation(Motion.crossFade, value: retrying)
        }
        .transcriptType(TranscriptType.detail)
    }

    private func pickedModel(_ fit: ComposerRow.Fit, truncates: Bool) -> some View {
        let label = HStack(spacing: TranscriptMetrics.wordGap) {
            ProviderGlyph(provider: choice.key.provider)
            if fit.modelName {
                // The desktop's row: the model's name in medium, its effort regular.
                Text(choice.modelLabel)
                    .fontWeight(.medium)
                    .lineLimit(1)
                    .truncationMode(.tail)
                    .fixedSize(horizontal: !truncates, vertical: false)
            }
            if fit.effort, choice.levels.count > 1, let level = choice.reasoning {
                Text(level.label)
                    .lineLimit(1)
                    .fixedSize()
            }
        }
        .transcriptType(TranscriptType.detail)
        .foregroundStyle(.secondary)
        .rowHit()
        let words = [choice.modelLabel, choice.levels.count > 1 ? choice.reasoning?.label : nil].compactMap { $0 }.joined(separator: ", ")
        return Group {
            if modelAccess == .editable {
                ModelMenu(choice: choice, effort: true, speed: speedPick) { label }
                    .quietMenu()
                    .accessibilityLabel("Model: \(words)")
            } else {
                label
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Model: \(words)")
            }
        }
    }

    // MARK: the speed

    /// A thread's speed in the model menu; a draft has none.
    private var speedPick: (current: ComposerModel.Speed, pick: (ComposerModel.Speed) -> Void)? {
        guard sessionId != nil, let held = chrome?.speed else { return nil }
        return (askedSpeed ?? held, tune)
    }

    /// The pick shows at once; a refusal puts the host's speed back.
    private func tune(_ speed: ComposerModel.Speed) {
        guard let sessionId, let session = client.currentSession(sessionId),
              speed != (askedSpeed ?? ComposerModel.speed(fast: session.fast, ultrafast: session.ultrafast)) else { return }
        let values = ComposerModel.tune(speed, choices: choice.speeds)
        askedSpeed = speed
        Task {
            do {
                try await client.tune(sessionId, fast: values.fast, ultrafast: values.ultrafast)
            } catch {
                askedSpeed = nil
            }
        }
    }

    // MARK: the context

    /// The meter, and on a thread at rest a tap on it: how full the window is in tokens, and Compact.
    @ViewBuilder
    private func context(_ meter: ComposerRow.Meter, fit: ComposerRow.Fit) -> some View {
        let view = MeterView(meter: meter, showsPercent: fit.percent)
        if let sessionId, client.environment.allows(.operate) {
            Menu {
                Section(meter.label) {
                    Button("Compact") { compact(sessionId) }
                        .disabled(meter.compacting || !ComposerRow.canCompact(chrome?.status) || client.operateBlock != nil)
                }
            } label: {
                view.rowHit()
            }
            .quietMenu()
            .accessibilityIdentifier("composer-context")
        } else {
            view
        }
    }

    private func compact(_ sessionId: String) {
        Task {
            do {
                try await client.compact(sessionId)
            } catch {
                FleetToastCenter.shared.post(message: ActionError.wrap(error).message)
            }
        }
    }

    // MARK: the permission mode

    private func mode(_ current: PermissionPolicy, fit: ComposerRow.Fit) -> some View {
        let label = HStack(spacing: TranscriptMetrics.wordGap) {
            Glyph(current.rowIcon, size: .small)
            if fit.modeLabel {
                Text(current.label)
                    .transcriptType(TranscriptType.detail)
                    .lineLimit(1)
            }
        }
        .foregroundStyle(.secondary)
        .rowHit()
        return Group {
            if modeAccess == .editable {
                Menu {
                    ForEach(PermissionPolicy.choices, id: \.rawValue) { policy in
                        Button {
                            choose(policy)
                        } label: {
                            Label {
                                Text(policy.label)
                                Text(PermissionWords.hint(policy))
                            } icon: {
                                Image(icon: policy == current ? .checkmark : policy.rowIcon)
                            }
                        }
                    }
                } label: {
                    label
                }
                .menuOrder(.fixed)
                .quietMenu()
            } else {
                label
                    .accessibilityElement(children: .ignore)
            }
        }
        .accessibilityLabel("Permission mode: \(current.label)")
    }

    /// The pick shows at once; a refusal puts the host's mode back.
    private func choose(_ policy: PermissionPolicy) {
        if let draftMode {
            draftMode.wrappedValue = policy
            return
        }
        guard let sessionId, let held = client.currentSession(sessionId)?.permission, policy != (asked ?? held) else { return }
        asked = policy
        Task {
            do {
                try await client.setPermission(sessionId, policy)
            } catch {
                asked = nil
            }
        }
    }
}

/// The context meter: a 14 pt ring (a quarter-strength track and the filled
/// arc) and the percent in tabular digits, secondary below 85 % and amber
/// from it, never red; a spinner in the ring's place while the harness
/// compacts. A narrow row keeps the ring alone.
private struct MeterView: View {
    let meter: ComposerRow.Meter
    let showsPercent: Bool

    private var ink: Color { meter.tone == .warning ? Tint.warning : Ink.muted }

    var body: some View {
        HStack(spacing: TranscriptMetrics.wordGap) {
            ZStack {
                if meter.compacting {
                    ProgressView()
                        .controlSize(.mini)
                } else {
                    Circle()
                        .stroke(ink.opacity(ComposerMetrics.ringTrack), lineWidth: ComposerMetrics.ringStroke)
                    Circle()
                        .trim(from: 0, to: meter.ratio)
                        .stroke(ink, style: StrokeStyle(lineWidth: ComposerMetrics.ringStroke, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                }
            }
            .frame(width: ComposerMetrics.ring, height: ComposerMetrics.ring)
            if showsPercent {
                Text("\(meter.percent)%")
                    .transcriptType(TranscriptType.detail)
                    .numeric(meter.percent)
                    .foregroundStyle(ink)
            }
        }
        .frame(minHeight: ComposerMetrics.row)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Context \(meter.percent)% full")
        .accessibilityValue(meter.label)
    }
}

extension View {
    /// A menu drawn as its label alone: no system padding (the row's widths
    /// are the label's), no accent tint (the row is quiet).
    func quietMenu() -> some View {
        menuStyle(.button)
            .buttonStyle(.plain)
            .tint(Ink.muted)
    }

    /// A row control's touch reaches 44 pt tall while it lays out at the row's 24.
    func rowHit() -> some View {
        frame(minHeight: ComposerMetrics.row)
            .padding(.vertical, ComposerMetrics.rowHitOutset)
            .contentShape(Rectangle())
            .padding(.vertical, -ComposerMetrics.rowHitOutset)
    }
}

private extension PermissionPolicy {
    /// The mode's glyph in the row and its menu, the desktop's AccessPicker icons.
    var rowIcon: Icon {
        switch self {
        case .safe, .unknown: .lock
        case .edits: .pencil
        case .auto: .lockOpen
        }
    }
}
