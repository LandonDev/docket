import SwiftUI
import TempCodeClient
import TempCodeContract

// The actions at the bottom of the live cards. The cards' rendering lives
// in TranscriptRows.swift; what the person does with them lives here: the
// full-width buttons, the optimistic decision the client shows before the
// host answers, the one quiet line a refusal leaves behind, the light tap
// on a decision. A key that cannot act sees the reason in the buttons'
// place; a link that is only down for a moment sees the buttons dimmed
// with the reason under them.

/// Allow and Deny under an approval, Run now and Skip under a computer step
/// held for the Mac (`CardDecision`, by the request's `choices`). Allow is
/// the prominent one, the solid `primary` chip; Deny is the secondary chip. A decision shows at once (the client records it
/// before the wire) and the card settles in 200 ms ease-out when the
/// buttons leave; a refusal rolls the decision back and says so in one
/// quiet line that the next decision clears.
struct ApprovalActions: View {
    let approval: ApprovalItem
    let client: EnvironmentClient
    let sessionId: String
    @State private var busy: Bool? = nil
    @State private var decidedCount = 0

    /// The line a refused decision left (kept on the thread, so the buttons coming back keep it too).
    private var failure: String? { client.thread(sessionId)?.overlays.refusals[approval.request.requestId] }

    var body: some View {
        let block = client.approveBlock
        let allow = CardDecision.allow(approval.request.choices)
        let deny = CardDecision.deny(approval.request.choices)
        VStack(alignment: .leading, spacing: 8) {
            if let block, !block.isTransient {
                blockLine(block)
            } else {
                WideButton(allow.title, prominent: true, busy: busy == true, corner: Radius.row) { decide(true) }
                    .disabled(busy != nil || block != nil)
                    .opacity(block == nil ? 1 : 0.5)
                    .accessibilityHint(allow.hint)
                WideButton(deny.title, busy: busy == false, corner: Radius.row) { decide(false) }
                    .disabled(busy != nil || block != nil)
                    .opacity(block == nil ? 1 : 0.5)
                    .accessibilityHint(deny.hint)
                if let block {
                    blockLine(block)
                }
            }
            if let failure {
                QuietLine(icon: .exclamationmarkCircle, text: failure, tint: Tint.destructiveText)
                    .transition(.opacity)
            }
        }
        .animation(Motion.crossFade, value: failure)
        .animation(Motion.crossFade, value: block == nil)
        .sensoryFeedback(.impact(weight: .light), trigger: decidedCount)
    }

    // On the card's text edge, with the words above it, in the muted ink.
    private func blockLine(_ block: ActionBlock) -> some View {
        Text(block.answerText(now: Date().timeIntervalSince1970 * 1000, host: client.environment.name))
            .textStep(.meta)
    }

    /// The decision shows on the tap and goes once (`EnvironmentClient.approve`); a refusal's line is the client's.
    private func decide(_ allow: Bool) {
        guard busy == nil else { return }
        busy = allow
        decidedCount += 1
        Task {
            defer { busy = nil }
            try? await client.approve(sessionId, requestId: approval.request.requestId, allow: allow, choices: approval.request.choices)
        }
    }
}

/// Answer under a question: one prominent button that sends every
/// question's choice (or typed text) at once, off until each has one. A set
/// of several questions that each mark an option has Take all recommended
/// under it, the quiet verb: one press sends the set, each question he has
/// not answered taking its marked option and each he has keeping his own.
/// The answers show as chosen the moment they go; a refusal rolls them back
/// with one quiet line.
struct QuestionActions: View {
    let question: QuestionItem
    let client: EnvironmentClient
    let sessionId: String
    /// Every question's answer as the card has it so far: chosen labels, or the typed text.
    let answers: [[String]]
    /// Every question has a choice or typed text.
    let complete: Bool
    /// What Take all recommended takes for each question; nil where the card offers none.
    var recommended: [[String]]?
    @State private var busy = false
    @State private var failure: String?
    @State private var sentCount = 0

    var body: some View {
        let block = client.operateBlock
        VStack(alignment: .leading, spacing: 8) {
            if let block, !block.isTransient {
                blockLine(block)
            } else {
                WideButton("Answer", prominent: true, busy: busy, corner: Radius.row) { submit(answers) }
                    .disabled(busy || block != nil || !complete)
                    .opacity((complete || busy) && block == nil ? 1 : 0.5)
                    .animation(Motion.crossFade, value: complete)
                if let recommended {
                    Button("Take all recommended") { submit(Questions.taking(recommended, over: answers)) }
                        .tcButton(.ghost, size: .small, fill: true)
                        .disabled(busy || block != nil)
                        .accessibilityIdentifier("question-take-recommended")
                }
                if let block {
                    blockLine(block)
                }
            }
            if let failure {
                QuietLine(icon: .exclamationmarkCircle, text: failure, tint: Tint.destructiveText)
                    .transition(.opacity)
            }
        }
        .animation(Motion.crossFade, value: failure)
        .animation(Motion.crossFade, value: block == nil)
        .sensoryFeedback(.impact(weight: .light), trigger: sentCount)
    }

    // On the card's text edge, with the words above it, in the muted ink.
    private func blockLine(_ block: ActionBlock) -> some View {
        Text(block.answerText(now: Date().timeIntervalSince1970 * 1000, host: client.environment.name))
            .textStep(.meta)
    }

    private func submit(_ set: [[String]]) {
        guard !busy else { return }
        busy = true
        failure = nil
        sentCount += 1
        Task {
            defer { busy = false }
            do {
                try await client.answer(sessionId, requestId: question.request.requestId, answers: set)
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }
}
