import Testing
import TempCodeContract
@testable import TempCodeClient

// The desktop's src/shared/questions.test.ts, and the card's Take all recommended (question-card.tsx).

private func asked(_ labels: String..., multi: Bool? = nil) -> Questions.Asked {
    Questions.Asked(question: "Which?", multiSelect: multi, options: labels.map { .init(label: $0) })
}

@Suite struct QuestionsTests {
    @Test("the recommended option is the one whose label ends \"(Recommended)\", in any case") func marked() {
        #expect(Questions.isRecommended("Fast (Recommended)"))
        #expect(Questions.isRecommended("Fast (recommended) "))
        #expect(!Questions.isRecommended("Recommended for most"))
        #expect(!Questions.isRecommended("(Recommended) Fast"))
    }

    @Test("it is taken wherever it stands, and the first option where none is marked") func taken() {
        #expect(Questions.recommended(asked("Slow", "Fast (Recommended)")) == ["Fast (Recommended)"])
        #expect(Questions.recommended(asked("Slow", "Fast")) == ["Slow"])
    }

    @Test("it is one option of a single pick even when two are marked, and every marked one of several") func several() {
        #expect(Questions.recommended(asked("A (Recommended)", "B", "C (Recommended)")) == ["A (Recommended)"])
        #expect(Questions.recommended(asked("A (Recommended)", "B", "C (Recommended)", multi: true)) == ["A (Recommended)", "C (Recommended)"])
        #expect(Questions.recommended(asked("A", "B", multi: true)) == ["A"])
    }

    @Test("it is nothing for a question with no options") func none() {
        #expect(Questions.recommended(asked()).isEmpty)
    }

    @Test("a set offers Take all recommended only where every question marks an option") func all() {
        #expect(Questions.allRecommended([asked("A (Recommended)", "B"), asked("C (Recommended)")]))
        #expect(!Questions.allRecommended([asked("A", "B"), asked("C (Recommended)")]))
        #expect(!Questions.allRecommended([asked("A (Recommended)"), asked()]))
        #expect(!Questions.allRecommended([]))
    }

    @Test("a row names an option without its mark") func plain() {
        #expect(Questions.plainLabel("Fast (Recommended)") == "Fast")
        #expect(Questions.plainLabel("Fast (recommended) ") == "Fast")
        #expect(Questions.plainLabel("(Recommended)") == "(Recommended)")
        #expect(Questions.plainLabel("Fast") == "Fast")
    }

    @Test("Take all recommended is for a set of several, and never takes an option nobody recommended") func takeAll() {
        #expect(Questions.recommendedAnswers([asked("A (Recommended)", "B"), asked("C", "D (Recommended)")]) == [["A (Recommended)"], ["D (Recommended)"]])
        // A lone question has its own Answer.
        #expect(Questions.recommendedAnswers([asked("A (Recommended)", "B")]) == nil)
        #expect(Questions.recommendedAnswers([asked("A (Recommended)"), asked("C", "D")]) == nil)
    }

    @Test("his own answers stay; every question he has not answered takes its recommended option") func keepsHis() {
        let recommended = [["A (Recommended)"], ["D (Recommended)"], ["E (Recommended)"]]
        #expect(Questions.taking(recommended, over: [[""], [""], [""]]) == recommended)
        #expect(Questions.taking(recommended, over: [["B"], [""], ["my own words"]]) == [["B"], ["D (Recommended)"], ["my own words"]])
        #expect(Questions.taking(recommended, over: [["  "]]) == recommended)
    }
}
