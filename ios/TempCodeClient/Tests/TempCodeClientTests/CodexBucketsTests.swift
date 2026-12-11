import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

// The desktop's src/shared/codexBuckets.test.ts, case for case (the catalog's own labels aside: the phone has none).

@Suite struct CodexBucketsTests {
    @Test("folds a name, an id and a model id to one key, as aliax-core does") func key() {
        #expect(["GPT-6.3-Astra", "gpt_6_3_astra", "gpt-6.3-astra", "GPT-6.3 Astra"].map(CodexBuckets.key) == Array(repeating: "gpt-6-3-astra", count: 4))
        #expect(CodexBuckets.scopedLabels("gpt-6.3-astra") == ["gpt-6-3-astra:5h", "gpt-6-3-astra:week", "gpt-6-3-astra:gate"])
    }

    @Test("takes a label apart, and leaves every other label alone") func bucket() {
        let taken = CodexBuckets.bucket("gpt-6-3-astra:week")
        #expect(taken?.key == "gpt-6-3-astra" && taken?.span == "week")
        for label in ["week", "5h", "Weekly", "Fable", "Credits", "other models", ":week", "gpt-6-3-astra:"] { #expect(CodexBuckets.bucket(label) == nil) }
    }

    @Test("names the model as OpenAI writes its names") func modelName() {
        #expect(CodexBuckets.modelName("gpt-6-2-astra") == "GPT-6.2 Astra")
        #expect(CodexBuckets.modelName("gpt-6-3-astra") == "GPT-6.3 Astra")
        #expect(CodexBuckets.modelName("gpt-9-4-nova") == "GPT-9.4 Nova")
        #expect(CodexBuckets.modelName("premium") == "premium")
    }

    @Test("a limit on the bucket reads as the model, with or without its span; other providers' names stand") func limitName() {
        #expect(CodexBuckets.limitModelName("gpt-6-3-astra:week") == "GPT-6.3 Astra")
        #expect(CodexBuckets.limitModelName("gpt-6-3-astra") == "GPT-6.3 Astra")
        #expect(CodexBuckets.limitModelName("Fable") == "Fable")
        #expect(CodexBuckets.limitModelName("Gemini Pro") == "Gemini Pro")
        let window = LimitWindow.limitModel(LimitModel(model: "gpt-6-3-astra:5h"))
        #expect(LimitResume.limitName(window) == "GPT-6.3 Astra")
        #expect(LimitResume.limitOutWords(LimitResume.limitName(window)) == "GPT-6.3 Astra is out")
    }
}
