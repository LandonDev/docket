import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

private func model(_ id: String, _ label: String, _ reasoning: [Reasoning] = [.low, .medium, .high], `default`: Reasoning? = .medium, tiers: [String]? = nil) -> ModelInfo {
    ModelInfo(id: id, label: label, reasoning: reasoning, defaultReasoning: `default`, speedTiers: tiers)
}

/// An older phone's view of a newer host: no GPT-6.3 Astra row.
private let providers = [
    ProviderInfo(id: .claude, label: "Claude", models: [model("claude-fable-5-1", "Fable 5.1", [.low, .medium, .high, .xhigh, .max])], defaultModel: "claude-fable-5-1"),
    ProviderInfo(id: .codex, label: "Codex", models: [model("gpt-6.2-sol", "GPT-6.2 Sol", [.low, .medium, .high, .xhigh], default: .high, tiers: ["priority", "ultrafast"])], defaultModel: "gpt-6.2-sol")
]

private func thread(provider: ProviderId, model: String, reasoning: Reasoning) -> SessionMeta {
    SessionMeta(id: "t1", parentId: nil, projectId: "p1", workspaceId: "w1", threadType: .implementation, planPath: nil, provider: provider, model: model, reasoning: reasoning, agentType: .implementer, title: "6.3", cwd: "/tmp/repo", status: .idle, pinned: false, archived: false, permission: .edits, fast: false, ultrafast: false, context1m: false, busySince: nil, pausedAt: nil, frozenActiveElapsed: nil, nativeId: nil, createdAt: 1, updatedAt: 2)
}

@Suite struct ComposerModelSettleTests {
    @Test func `Claude 5.6 choices keep the host labels, efforts and turn IDs`() throws {
        let data = Data(#"""
        {"claude":{"id":"claude","label":"Claude","defaultModel":"claude-opus-5-6","models":[
            {"id":"claude-opus-5-6","label":"Opus 5.6","reasoning":["low","medium","high","xhigh","max"],"defaultReasoning":"medium","context":1000000},
            {"id":"claude-sonnet-5-6","label":"Sonnet 5.6","reasoning":["low","medium","high","xhigh","max"],"defaultReasoning":"medium","context":1000000}
        ]}}
        """#.utf8)
        let catalog = try JSONDecoder().decode(Catalog.self, from: data)
        let choices = PlanBuild.providers(catalog)
        let draft = ComposerModel.settle(provider: .claude, model: "", reasoning: nil, providers: choices, followsThread: false)
        #expect(draft == .init(provider: .claude, model: "claude-opus-5-6", reasoning: .medium))
        let previous = thread(provider: .claude, model: "claude-opus-5-5", reasoning: .high)
        for id in ["claude-opus-5-6", "claude-sonnet-5-6"] {
            let info = try #require(catalog["claude"]?.models.first { $0.id == id })
            #expect(info.context == 1_000_000)
            #expect(ModelName.short(id) == info.label)
            #expect(PlanBuild.modelLabel(id, catalog: catalog) == info.label)
            #expect(PlanBuild.ladder(model: id, catalog: catalog) == [.low, .medium, .high, .xhigh, .max])
            let pick = ComposerModel.settle(provider: .claude, model: id, reasoning: .xhigh, providers: choices, followsThread: false)
            let turn = TurnModel.override(for: previous, provider: pick.provider, model: pick.model, reasoning: pick.reasoning)
            #expect(turn == TurnModel(provider: .claude, model: id, reasoning: .xhigh))
        }
    }

    @Test func `a followed thread keeps a model the catalog lacks`() {
        let settled = ComposerModel.settle(provider: .codex, model: "gpt-6.3-astra", reasoning: .high, providers: providers, followsThread: true)
        #expect(settled == .init(provider: .codex, model: "gpt-6.3-astra", reasoning: .high))
        #expect(ModelName.short(settled.model) == "GPT-6.3 Astra")
    }

    @Test func `an effort pick on that thread sends no provider or model`() {
        let session = thread(provider: .codex, model: "gpt-6.3-astra", reasoning: .high)
        let settled = ComposerModel.settle(provider: session.provider, model: session.model, reasoning: session.reasoning, providers: providers, followsThread: true)
        #expect(TurnModel.override(for: session, provider: settled.provider, model: settled.model, reasoning: settled.reasoning) == nil)
        let override = TurnModel.override(for: session, provider: settled.provider, model: settled.model, reasoning: .low)
        #expect(override == TurnModel(reasoning: .low))
    }

    @Test func `a draft on a model the catalog lacks settles on the first provider's default`() {
        let settled = ComposerModel.settle(provider: .codex, model: "gpt-6.3-astra", reasoning: .high, providers: providers, followsThread: false)
        #expect(settled == .init(provider: .claude, model: "claude-fable-5-1", reasoning: .high))
    }

    @Test func `no model named is the provider's own default`() {
        let settled = ComposerModel.settle(provider: .codex, model: "", reasoning: nil, providers: providers, followsThread: true)
        #expect(settled == .init(provider: .codex, model: "gpt-6.2-sol", reasoning: .high))
    }

    @Test func `a listed model keeps an offered level and drops another for its default`() {
        #expect(ComposerModel.settle(provider: .codex, model: "gpt-6.2-sol", reasoning: .xhigh, providers: providers, followsThread: true).reasoning == .xhigh)
        #expect(ComposerModel.settle(provider: .codex, model: "gpt-6.2-sol", reasoning: .max, providers: providers, followsThread: false).reasoning == .high)
        #expect(ComposerModel.settle(provider: .codex, model: "gpt-6.2-sol", reasoning: nil, providers: providers, followsThread: false).reasoning == .high)
    }

    @Test func `an empty catalog moves nothing`() {
        let settled = ComposerModel.settle(provider: .codex, model: "gpt-6.3-astra", reasoning: .high, providers: [], followsThread: false)
        #expect(settled == .init(provider: .codex, model: "gpt-6.3-astra", reasoning: .high))
    }
}

@Suite struct EffortWordTests {
    @Test(arguments: [("persistent", "Persistent"), ("very_long", "Very long"), ("extra-high", "Extra high"), ("", "")])
    func `an effort this build has no word for reads as a capitalised word`(raw: String, expected: String) {
        #expect(ComposerModel.effortWord(raw) == expected)
    }

    @Test func `a newer host's rung decodes as unknown and keeps its word`() throws {
        let level = try JSONDecoder().decode(Reasoning.self, from: Data(#""persistent""#.utf8))
        #expect(level == .unknown("persistent"))
        #expect(ComposerModel.effortWord(level.rawValue) == "Persistent")
    }
}

@Suite struct SpeedChoicesTests {
    @Test func `a Codex row's tiers read as Fast and Ultrafast after Standard`() {
        #expect(ComposerModel.speedChoices(provider: .codex, tiers: ["priority", "ultrafast"]) == [.standard, .fast, .ultrafast])
        #expect(ComposerModel.speedChoices(provider: .codex, tiers: ["priority"]) == [.standard, .fast])
    }

    @Test func `Claude's fast tier is Fast`() {
        #expect(ComposerModel.speedChoices(provider: .claude, tiers: ["fast"]) == [.standard, .fast])
    }

    @Test func `a row with no tier offers no section`() {
        #expect(ComposerModel.speedChoices(provider: .codex, tiers: nil).isEmpty)
        #expect(ComposerModel.speedChoices(provider: .codex, tiers: []).isEmpty)
        #expect(ComposerModel.speedChoices(provider: .codex, tiers: ["fast"]).isEmpty)
        #expect(ComposerModel.speedChoices(provider: .cursor, tiers: ["priority"]).isEmpty)
    }

    @Test func `the catalog's 6.2 Sol row offers Fast`() {
        let sol = providers[1].models[0]
        #expect(ComposerModel.speedChoices(provider: .codex, tiers: sol.speedTiers).contains(.fast))
    }

    @Test func `Ultrafast wins a stale pair`() {
        #expect(ComposerModel.speed(fast: true, ultrafast: true) == .ultrafast)
        #expect(ComposerModel.speed(fast: true, ultrafast: false) == .fast)
        #expect(ComposerModel.speed(fast: false, ultrafast: false) == .standard)
    }

    @Test func `a pick turns one tier on and the others off, only those offered`() {
        let both: [ComposerModel.Speed] = [.standard, .fast, .ultrafast]
        #expect(ComposerModel.tune(.fast, choices: both) == .init(fast: true, ultrafast: false))
        #expect(ComposerModel.tune(.ultrafast, choices: both) == .init(fast: false, ultrafast: true))
        #expect(ComposerModel.tune(.standard, choices: both) == .init(fast: false, ultrafast: false))
        #expect(ComposerModel.tune(.standard, choices: [.standard, .fast]) == .init(fast: false, ultrafast: nil))
    }
}
