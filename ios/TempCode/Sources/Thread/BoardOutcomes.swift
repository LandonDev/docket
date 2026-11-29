import SwiftUI
import TempCodeClient
import TempCodeContract

/// A host's landing lines in a pass: gate runs and review verdicts, in the
/// order they landed, after Changes and before the Report. Quiet rows: the
/// text says what each is, so there is no header. Thread 19's notice cards
/// replace the two rows here; the swap point is the `switch` below.
struct OutcomeRows: View {
    let items: [ThreadEntry]
    let client: EnvironmentClient

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(items) { entry in
                if case .system(let line) = entry.item, let notice = line.notice {
                    if let gate = notice.gate {
                        GateRow(gate: gate)
                    } else if let review = notice.review {
                        ReviewRow(review: review, ts: entry.ts, client: client)
                    }
                }
            }
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.top, 6)
        .padding(.bottom, 8)
    }
}

/// One gate run: "Typecheck passed on <branch>" behind a muted check, or
/// the failure behind the ring with a bang, its words in the destructive
/// ink with its error count or failed step (the desktop's status table). A failed run opens its last 20 lines on a tap, the shape of
/// a tool chip's body; a passed one never expands.
struct GateRow: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let gate: GateNotice
    @State private var open: Bool

    init(gate: GateNotice) {
        self.gate = gate
        // The proof's `TC_TEST_OPEN=gate` shoots the failed row with its tail out.
        _open = State(initialValue: !gate.ok && TestHooks.open == "gate")
    }

    var body: some View {
        if gate.ok {
            line
        } else {
            VStack(alignment: .leading, spacing: 0) {
                Button {
                    withAnimation(open ? Motion.collapse : (reduceMotion ? Motion.crossFade : Motion.expand)) { open.toggle() }
                } label: {
                    line
                }
                .buttonStyle(.pressableControl)
                .accessibilityHint(open ? "Hides the gate's last lines" : "Shows the gate's last lines")
                if open {
                    Text(GateLine.tail(gate.log, lines: 20))
                        .font(.system(.caption2, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(8)
                        .background(Surface.muted, in: RoundedRectangle.rowCorner)
                        .padding(.top, 4)
                        .transition(.asymmetric(insertion: .opacity.animation(Motion.expandContent), removal: .opacity.animation(Motion.collapse)))
                }
            }
        }
    }

    private var line: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Glyph(gate.ok ? .checkmark : .exclamationmarkCircle, size: .small)
                .foregroundStyle(gate.ok ? Ink.muted : Tint.destructive)
                .frame(width: 16)
            Text(GateLine.text(gate))
                .textStep(.meta, tint: gate.ok ? nil : Tint.destructiveText)
                .multilineTextAlignment(.leading)
            Spacer(minLength: 8)
            AgoText(gate.at)
        }
        .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// One review verdict: the glyph by outcome, the desktop ReviewCard's lead
/// and summary, when it landed. A held review sits in the desktop's
/// question-card frame (`card`, a hairline, its mark amber) with its findings as plain rows under it and a pill to the reviewer
/// thread; the phone never offers Merge anyway (`review.override` needs the
/// approve capability and is off the phone's wire), so the summary says
/// "merge held" and the desktop holds the override.
struct ReviewRow: View {
    let review: ReviewNotice
    /// When the notice landed (the row's time; the payload carries none).
    let ts: Int
    let client: EnvironmentClient

    private var held: Bool { ReviewLine.isHeld(review) }
    private var reviewer: SessionMeta? { review.reviewerId.flatMap { client.session($0) } }
    /// The pill earns its place when there is something to read in the reviewer's thread.
    private var hasFindings: Bool { !review.blocking.isEmpty || !review.minor.isEmpty }

    var body: some View {
        if held {
            content
                .padding(12)
                .background(Surface.card, in: RoundedRectangle.fieldCorner)
                .hairlineBorder(RoundedRectangle.fieldCorner, color: Edge.border)
        } else {
            content
                .frame(minHeight: 32)
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Glyph(icon, size: .small)
                    .foregroundStyle(tint)
                    .frame(width: 16)
                VStack(alignment: .leading, spacing: 2) {
                    Text(ReviewLine.lead(review))
                        .textStep(.title, weight: held ? .medium : .regular)
                    let summary = ReviewLine.summary(review)
                    if !summary.isEmpty {
                        Text(summary)
                            .textStep(.meta, tint: review.outcome == .failed ? Tint.destructiveText : nil)
                    }
                }
                Spacer(minLength: 8)
                AgoText(ts)
            }
            .accessibilityElement(children: .combine)
            if held {
                findings
            }
            if held || hasFindings, let reviewer {
                ReviewerPill(reviewer: reviewer)
                    .padding(.leading, 24)
            }
        }
    }

    /// Every blocking finding, then the minor ones dimmer while the list stays
    /// short; a long one folds the minor findings into one line.
    @ViewBuilder private var findings: some View {
        let blocking = review.blocking.map { ReviewFinding(file: $0.file, line: $0.line, summary: $0.summary, scenario: $0.failure_scenario) }
        let minor = review.minor.map { ReviewFinding(file: $0.file, line: $0.line, summary: $0.summary, scenario: $0.failure_scenario) }
        // Findings are plain rows inside the field: Radius.inside(Radius.field, padding: 12) is 0.
        // Two findings can share a file and line, so the position is the row's identity.
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(blocking.enumerated()), id: \.offset) { FindingRow(finding: $0.element, strong: true) }
            if blocking.count + minor.count < 6 {
                ForEach(Array(minor.enumerated()), id: \.offset) { FindingRow(finding: $0.element, strong: false) }
            } else if !minor.isEmpty {
                Text("and \(minor.count) minor")
                    .textStep(.meta)
            }
        }
        .padding(.leading, 24)
    }

    /// The status table's marks: settled a check, held the needs-you ring
    /// (amber while it holds the merge), a failed review the ring with a bang
    /// in `destructive` with its reason in `destructiveText`, one that never
    /// answered the dashed ring. Only a held merge and a failure are loud.
    private var icon: Icon {
        switch review.outcome {
        case .pass, .skipped, .mergedAnyway: .checkmark
        case .held: .tcStatusNeedsYou
        case .failed: .exclamationmarkCircle
        case .timeout, .unknown: .circleDashed
        }
    }

    private var tint: Color {
        if review.outcome == .failed { return Tint.destructive }
        return review.outcome == .held && !review.merged ? Tint.warning : Ink.muted
    }
}

/// A finding's three lines: where (mono, trimmed in the middle), what, and
/// how it fails. A blocking finding's what is `foreground`; a minor one
/// reads muted throughout.
struct FindingRow: View {
    let finding: ReviewFinding
    let strong: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(finding.location)
                .font(.system(.caption2, design: .monospaced))
                .foregroundStyle(Ink.muted)
                .lineLimit(1)
                .truncationMode(.middle)
            Text(finding.summary)
                .textStep(.meta, tint: strong ? Ink.foreground : nil)
                .lineLimit(2)
            Text(finding.scenario)
                .textStep(.stamp)
                .lineLimit(2)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// One finding of either kind, as the rows read it.
struct ReviewFinding: Hashable {
    let file: String
    let line: Int?
    let summary: String
    let scenario: String

    var location: String { line.map { "\(file):\($0)" } ?? file }
}

/// The reviewer thread as a push, so the person can read the findings in
/// their context: a small secondary chip (a route needs a `NavigationLink`,
/// which the kit's button style draws as it draws a button).
private struct ReviewerPill: View {
    let reviewer: SessionMeta

    var body: some View {
        NavigationLink(value: ThreadScreenRoute(sessionId: reviewer.id)) {
            HStack(spacing: 6) {
                Glyph(.checklist, size: .small)
                Text("Reviewer")
            }
        }
        .tcButton(.secondary, size: .small)
        .padding(.vertical, 4)
        .accessibilityLabel("Reviewer")
        .accessibilityHint("Opens the reviewer thread")
    }
}
