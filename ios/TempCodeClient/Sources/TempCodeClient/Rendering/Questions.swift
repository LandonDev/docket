import Foundation
import TempCodeContract

/// A question card's rules that the host, the window and the phone share
/// (docs/agents/away-from-computer.md "Questions"; the desktop's
/// src/shared/questions.ts): which option a model recommends, a label as a
/// row names it, and what the card's Take all recommended takes.
public enum Questions {
    public typealias Asked = QuestionRequestEvent.Question

    private static let mark = "(recommended)"

    /// How a model marks the option it recommends: "(Recommended)" at the
    /// end of the label, in any case, which the harnesses' own question
    /// tools tell it to write.
    public static func isRecommended(_ label: String) -> Bool {
        label.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().hasSuffix(mark)
    }

    /// A label as a row names it: without the mark.
    public static func plainLabel(_ label: String) -> String {
        guard isRecommended(label) else { return label }
        let trimmed = label.trimmingCharacters(in: .whitespacesAndNewlines)
        let plain = String(trimmed.dropLast(mark.count)).trimmingCharacters(in: .whitespacesAndNewlines)
        return plain.isEmpty ? label : plain
    }

    /// The labels taken for a question nobody picks for: the marked option,
    /// every marked one where several may be picked, the first where none is
    /// marked. Empty for a question with no options, which only words can
    /// answer.
    public static func recommended(_ question: Asked) -> [String] {
        let marked = question.options.map(\.label).filter(isRecommended)
        if !marked.isEmpty { return question.multiSelect == true ? marked : Array(marked.prefix(1)) }
        return question.options.first.map { [$0.label] } ?? []
    }

    /// Whether every question of a set marks an option: the card offers Take
    /// all recommended only then, so it never takes an option nobody
    /// recommended.
    public static func allRecommended(_ questions: [Asked]) -> Bool {
        !questions.isEmpty && questions.allSatisfy { $0.options.contains { isRecommended($0.label) } }
    }

    /// What Take all recommended takes for each question; nil for a lone
    /// question, or a set in which some question marks none.
    public static func recommendedAnswers(_ questions: [Asked]) -> [[String]]? {
        questions.count > 1 && allRecommended(questions) ? questions.map(recommended) : nil
    }

    /// The set Take all recommended sends: his own answers stay (a choice,
    /// or words he typed), every other question takes its recommended option.
    public static func taking(_ recommended: [[String]], over own: [[String]]) -> [[String]] {
        recommended.indices.map { index in
            let his = index < own.count ? own[index] : []
            let answered = his.contains { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            return answered ? his : recommended[index]
        }
    }

    /// The resolved row's `via` for a card his message answered: the card
    /// reads "Answered in your message" once, and the message's own row
    /// holds the words.
    public static let viaMessage = "message"
}
