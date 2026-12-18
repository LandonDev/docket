import SwiftUI
import TempCodeClient
import TempCodeContract

/// The host's own row, by the notice's kind: a card for a review or a gate,
/// one quiet line for the rest. The plain kinds keep the host's words.
struct NoticeRow: View {
    let line: SystemLine
    let client: EnvironmentClient
    let sessionId: String

    var body: some View {
        if let notice = line.notice {
            switch notice.noticeKind {
            case .review:
                if let review = notice.review {
                    ReviewCard(review: review, resolved: line.reviewResolved, client: client, sessionId: sessionId)
                } else {
                    NoticeLine(icon: .checklist, lead: notice.message, wrap: true)
                }
            case .gate:
                if let gate = notice.gate {
                    GateCard(gate: gate)
                } else {
                    NoticeLine(icon: .checkmarkSeal, lead: notice.message, wrap: true)
                }
            case .batch:
                BatchLine(message: notice.message)
            case .accountGone:
                AccountGoneLine(message: notice.message)
            case .planBuild:
                PlanBuildLine(message: notice.message)
            case .away:
                // Decided, answered, allowed or skipped while the person was away: the message says which.
                AwayLine(notice: notice)
            case .limit:
                // The host resumed the thread after a usage limit or a dropped turn (on Opus 5.5 when Fable ran out), or stopped resuming it.
                NoticeLine(icon: .hourglass, lead: notice.message, wrap: true)
            case .links:
                Text(verbatim: notice.message)
                    .font(.callout)
                    .fixedSize(horizontal: false, vertical: true)
            case .landing, .harness, .unknown:
                // A landing that ended with nothing merged has no row of its own yet, nor what the harness did on its own
                // (Codex moved the turn to another model, a background command ended): its message, on the plain line.
                NoticeLine(icon: .infoCircle, lead: notice.message, wrap: true)
            }
        } else {
            NoticeLine(icon: .infoCircle, lead: line.text, wrap: true)
        }
    }
}

// MARK: - review

/// The merge review's outcome: lead and detail on one line, the blocking
/// findings as rows, the minor ones folded, the reviewer thread one chip
/// away, and Merge anyway while the hold stands. A plain row, not a raised
/// surface: only an approval or a question is raised.
struct ReviewCard: View {
    let review: ReviewNotice
    let resolved: Bool
    let client: EnvironmentClient
    let sessionId: String
    @State private var minorOpen = false
    @State private var confirming = false
    @State private var busy = false
    @State private var failure: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var held: Bool { ReviewText.isHeld(review, resolved: resolved) }

    var body: some View {
        let held = held
        let block = client.approveBlock
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                TranscriptGlyph(symbol)
                    .foregroundStyle(tint)
                    .frame(width: 16)
                VStack(alignment: .leading, spacing: 2) {
                    Text(ReviewText.lead(review, label: ModelName.short(review.model)))
                        .transcriptType(TranscriptType.prose, weight: .medium)
                        .foregroundStyle(held ? Ink.foreground : Ink.muted)
                    let detail = ReviewText.detail(review, resolved: resolved)
                    if !detail.isEmpty {
                        Text(detail)
                            .transcriptType(TranscriptType.line)
                            .foregroundStyle(Ink.muted)
                            .lineLimit(2)
                    }
                }
                Spacer(minLength: 8)
                if let reviewerId = review.reviewerId, client.session(reviewerId) != nil {
                    ReviewerChip(reviewerId: reviewerId)
                }
            }
            ForEach(Array(review.blocking.enumerated()), id: \.offset) { _, finding in
                ReviewFindingRow(finding: finding, strong: held)
            }
            if !review.minor.isEmpty {
                FoldLine(open: $minorOpen, label: ReviewText.minorLine(review.minor.count))
                if minorOpen {
                    ForEach(Array(review.minor.enumerated()), id: \.offset) { _, finding in
                        ReviewFindingRow(finding: finding, strong: false)
                    }
                    .transition(.asymmetric(insertion: .opacity.animation(Motion.expandContent), removal: .opacity.animation(Motion.collapse)))
                }
            }
            if held {
                if let block, block.isKeyLimit {
                    // The key may not merge: the composer says who can, once; Merge anyway's place stays empty, as on the desktop.
                    EmptyView()
                } else if let block, !block.isTransient {
                    Text(block.text(now: Date().timeIntervalSince1970 * 1000))
                        .transcriptType(TranscriptType.line)
                        .foregroundStyle(Ink.muted)
                } else {
                    Button { confirming = true } label: {
                        Text(busy ? "Merging…" : "Merge anyway")
                    }
                    .tcButton(.secondary, fill: true)
                    .disabled(busy || block != nil)
                    .confirmationDialog(ReviewText.confirmTitle(review), isPresented: $confirming, titleVisibility: .visible) {
                        Button("Merge anyway") { merge() }
                    }
                    if let failure {
                        Text(failure)
                            .transcriptType(TranscriptType.line)
                            .foregroundStyle(Tint.destructiveText)
                    } else if let block {
                        Text(block.text(now: Date().timeIntervalSince1970 * 1000))
                            .transcriptType(TranscriptType.line)
                            .foregroundStyle(Ink.muted)
                    }
                }
            }
        }
        .padding(.horizontal, 8)
        .animation(reduceMotion ? nil : Motion.collapse, value: held)
        .animation(Motion.crossFade, value: failure)
        .accessibilityElement(children: .contain)
    }

    private var symbol: Icon {
        if held { return .exclamationmarkTriangle }
        switch review.outcome {
        case .pass, .skipped, .mergedAnyway, .held: return .checkmark
        case .timeout, .failed, .unknown: return .circleDashed
        }
    }

    private var tint: Color {
        if held { return Tint.destructive }
        switch review.outcome {
        case .pass, .skipped, .mergedAnyway, .held: return Tint.success
        case .timeout, .failed, .unknown: return Ink.muted
        }
    }

    private func merge() {
        guard !busy else { return }
        busy = true
        failure = nil
        // A green call stays busy until the host's merged-anyway row resolves the hold.
        Task {
            do {
                try await client.mergeAnyway(sessionId, runId: review.runId)
            } catch {
                busy = false
                failure = ActionError.wrap(error).message
            }
        }
    }
}

/// One finding: the place in mono, the claim, and the failure scenario
/// under the thumb. The row is a button only when there is a scenario to show.
struct ReviewFindingRow: View {
    let finding: TempCodeContract.ReviewFinding
    let strong: Bool
    @State private var open = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.displayScale) private var scale
    @Environment(\.dynamicTypeSize) private var typeSize

    private var hasScenario: Bool { !finding.failure_scenario.isEmpty }

    @ViewBuilder private var location: some View {
        Text(ReviewText.location(finding))
            .transcriptType(TranscriptType.rowCode)
            .foregroundStyle(Ink.muted)
            .padding(.horizontal, 4)
            .padding(.vertical, 1)
            .background(Surface.muted, in: RoundedRectangle.inlineCorner)
        if finding.verdict == .plausible {
            Text("plausible")
                .transcriptType(TranscriptType.detail)
                .foregroundStyle(Ink.muted)
        }
    }

    private var summary: some View {
        Text(finding.summary)
            .transcriptType(TranscriptType.prose)
            .foregroundStyle(strong ? Ink.foreground : Ink.muted)
    }

    @ViewBuilder private var chevron: some View {
        if hasScenario {
            TranscriptGlyph(.chevronRight, side: TranscriptStyle.mark)
                .foregroundStyle(Ink.muted)
                .rotationEffect(.degrees(open ? 90 : 0))
        }
    }

    var body: some View {
        Button {
            withAnimation(reduceMotion ? Motion.crossFade : (open ? Motion.collapse : Motion.expand)) { open.toggle() }
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                if ReviewText.findingLayout(accessibilityText: typeSize.isAccessibilitySize) == .stacked {
                    // The file and line, then the summary under it at full width.
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        location
                        Spacer(minLength: 0)
                        chevron
                    }
                    summary
                } else {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        location
                        summary
                        Spacer(minLength: 0)
                        chevron
                    }
                }
                if open {
                    Text(finding.failure_scenario)
                        .transcriptType(TranscriptType.line)
                        .foregroundStyle(Ink.muted)
                        .textSelection(.enabled)
                        .transition(.asymmetric(insertion: .opacity.animation(Motion.expandContent), removal: .opacity.animation(Motion.collapse)))
                }
            }
            .padding(.leading, 10)
            .overlay(alignment: .leading) { Rectangle().fill(Edge.border).frame(width: 1 / scale) }
            .frame(minHeight: TranscriptMetrics.line)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressableControl)
        .disabled(!hasScenario)
        .accessibilityLabel("\(ReviewText.location(finding)), \(finding.summary)")
        .accessibilityValue(hasScenario ? (open ? "Expanded" : "Collapsed") : "")
    }
}

/// "Review thread", one tap from the card; only drawn when this client has the reviewer's row.
struct ReviewerChip: View {
    let reviewerId: String

    var body: some View {
        NavigationLink(value: ThreadScreenRoute(sessionId: reviewerId)) {
            Text("Review thread")
                .transcriptType(TranscriptType.line)
                .foregroundStyle(Ink.muted)
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(Surface.muted, in: Capsule())
        }
        .buttonStyle(.pressableControl)
        .accessibilityLabel("Open the review thread")
    }
}

/// A folded line under a card: chevron and label; the caller shows the body.
private struct FoldLine: View {
    @Binding var open: Bool
    let label: String
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button {
            withAnimation(reduceMotion ? Motion.crossFade : (open ? Motion.collapse : Motion.expand)) { open.toggle() }
        } label: {
            HStack(spacing: 6) {
                TranscriptGlyph(.chevronRight, side: TranscriptStyle.mark)
                    .foregroundStyle(Ink.muted)
                    .rotationEffect(.degrees(open ? 90 : 0))
                Text(label)
                    .transcriptType(TranscriptType.line)
                    .foregroundStyle(Ink.muted)
            }
            .frame(minHeight: TranscriptMetrics.line)
            .contentShape(Rectangle())
        }
        .buttonStyle(.pressableControl)
        .accessibilityValue(open ? "Expanded" : "Collapsed")
    }
}

// MARK: - gate

/// The gate run's outcome: failed in destructive with its last lines folded
/// in mono, passed as a quiet line with a green check. No actions: the fix
/// is the thread's next turn.
struct GateCard: View {
    let gate: GateNotice
    @State private var open = false
    @Environment(\.displayScale) private var scale

    var body: some View {
        let lines = GateText.lineCount(gate.log)
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                TranscriptGlyph(gate.ok ? .checkmark : .exclamationmarkCircle)
                    .foregroundStyle(gate.ok ? Tint.success : Tint.destructive)
                    .frame(width: 16)
                VStack(alignment: .leading, spacing: 2) {
                    Text(GateText.lead(gate))
                        .transcriptType(TranscriptType.prose, weight: .medium)
                        .foregroundStyle(gate.ok ? Ink.muted : Ink.foreground)
                    HStack(alignment: .firstTextBaseline, spacing: 4) {
                        TranscriptGlyph(.arrowTriangleBranch, side: TranscriptStyle.mark, label: "Branch")
                        Text(gate.branch)
                            .foregroundStyle(Ink.muted)
                        if let tail = GateText.tail(gate) {
                            Text(tail)
                                .foregroundStyle(gate.ok ? Ink.muted : Tint.destructiveText)
                                .padding(.leading, 4)
                        }
                    }
                    .transcriptType(TranscriptType.line)
                    .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            if !gate.ok, lines > 0 {
                FoldLine(open: $open, label: GateText.foldLabel(lines: lines))
                if open {
                    ScrollView(.horizontal, showsIndicators: false) {
                        Text(gate.log.trimmingCharacters(in: .whitespacesAndNewlines))
                            .transcriptType(TranscriptType.rowCode)
                            .foregroundStyle(Ink.muted)
                            .lineSpacing(2)
                            .textSelection(.enabled)
                            .fixedSize(horizontal: true, vertical: false)
                    }
                    .padding(.leading, 10)
                    .overlay(alignment: .leading) { Rectangle().fill(Edge.border).frame(width: 1 / scale) }
                    .transition(.asymmetric(insertion: .opacity.animation(Motion.expandContent), removal: .opacity.animation(Motion.collapse)))
                }
            }
        }
        .padding(.horizontal, 8)
        .accessibilityElement(children: .contain)
    }
}

// MARK: - the plain kinds

/// A batch's line on the master or a child: a merge it made (a step of the
/// run), or its end ("Batch done", a row of its own).
struct BatchLine: View {
    let message: String
    var inTable = false

    var body: some View {
        if let merged = message.firstMatch(of: /^Merged by the batch: (.*)$/.dotMatchesNewlines()) {
            NoticeLine(icon: .arrowTriangleMerge, lead: "Merged by the batch", details: [String(merged.1)], inTable: inTable)
        } else if let done = message.firstMatch(of: /^Batch done: (.*)$/.dotMatchesNewlines()) {
            NoticeLine(lead: "Batch done", details: [String(done.1)], inTable: inTable) { StepStateMark(state: .done) }
        } else {
            NoticeLine(icon: .arrowTriangleMerge, lead: message, wrap: true, inTable: inTable)
        }
    }
}

/// An account that left this host; the message already ends with the time.
struct AccountGoneLine: View {
    let message: String

    var body: some View {
        NoticeLine(icon: .person2, lead: message, wrap: true)
    }
}

/// A plan's automatic build that could not start, with the host's reason.
struct PlanBuildLine: View {
    let message: String

    var body: some View {
        if let why = message.firstMatch(of: /^The build did not start: (.*)$/.dotMatchesNewlines()) {
            NoticeLine(lead: "The build did not start", details: [String(why.1)], wrap: true) { StepStateMark(state: .failed) }
        } else {
            NoticeLine(lead: message, wrap: true) { StepStateMark(state: .failed) }
        }
    }
}

/// The plan's own record of its build, a step of its run: Started the
/// build, the build's title (a tap opens it), and where it stands, still.
struct PlanHandoffRow: View {
    let line: SystemLine
    let client: EnvironmentClient
    var inTable = false

    var body: some View {
        let build = line.agentId.flatMap(client.session)
        let title = build.map { $0.title.isEmpty ? line.text : $0.title } ?? line.text
        let row = NoticeLine(lead: "Started the build", details: [title], inTable: inTable, trailing: build.map { StepStateMark.of($0.status) }) {
            NoticeSymbol(name: (build?.agentType ?? .implementer).symbol)
        }
        if let build {
            NavigationLink(value: ThreadScreenRoute(sessionId: build.id)) { row }
                .buttonStyle(.pressableControl)
        } else {
            row
        }
    }
}
