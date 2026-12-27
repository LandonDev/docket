import Foundation
import TempCodeContract

/// What the row's model menu rests on and offers (the app's `CatalogChoice` and `ModelMenu`), pure so the package
/// tests it without a host.
public enum ComposerModel {
    public struct Settled: Equatable, Sendable {
        public let provider: ProviderId
        public let model: String
        public let reasoning: Reasoning?

        public init(provider: ProviderId, model: String, reasoning: Reasoning?) {
            self.provider = provider
            self.model = model
            self.reasoning = reasoning
        }
    }

    /// Where the choice rests once the catalog is in. A model the catalog lists stays, its reasoning on a level the
    /// model offers (else the model's default). A thread's own model stays though the catalog lacks it (a newer
    /// host's model on an older phone, a row the host hides), its reasoning with it, so no pick moves the thread
    /// onto another harness. A draft's unlisted model moves onto the first provider's default.
    public static func settle(provider: ProviderId, model: String, reasoning: Reasoning?, providers: [ProviderInfo], followsThread: Bool) -> Settled {
        var provider = provider
        var model = model
        var listed = find(provider, model, in: providers)
        if listed == nil {
            if followsThread, !model.isEmpty { return Settled(provider: provider, model: model, reasoning: reasoning) }
            // No model named is the provider's own default, where the computer has that provider.
            guard let first = providers.first(where: { model.isEmpty && $0.id == provider && !$0.models.isEmpty }) ?? providers.first, !first.models.isEmpty else { return Settled(provider: provider, model: model, reasoning: reasoning) }
            provider = first.id
            model = first.defaultModel.isEmpty ? first.models[0].id : first.defaultModel
            listed = find(provider, model, in: providers)
        }
        let levels = listed?.reasoning ?? []
        let kept = reasoning.flatMap { levels.contains($0) ? $0 : nil }
        return Settled(provider: provider, model: model, reasoning: kept ?? listed?.defaultReasoning ?? levels.first)
    }

    /// An effort this build has no word for (a newer host's rung, `persistent`): the word itself, capitalised, its
    /// separators as spaces, never a raw key.
    public static func effortWord(_ raw: String) -> String {
        let words = raw.replacingOccurrences(of: "_", with: " ").replacingOccurrences(of: "-", with: " ")
        return words.prefix(1).uppercased() + words.dropFirst()
    }

    /// The model menu's Speed section (the desktop's lib/speed.ts): Standard, then each tier the serving CLI lists.
    public enum Speed: String, Sendable, Hashable {
        case standard, fast, ultrafast

        public var label: String {
            switch self {
            case .standard: "Standard"
            case .fast: "Fast"
            case .ultrafast: "Ultrafast"
            }
        }
    }

    /// Standard plus each tier the model's row lists (`speedTiers`) under the harness's names: Codex's `priority` is
    /// Fast and `ultrafast` its own, Claude's `fast` is Fast, no other harness has one. Empty when there is no tier.
    public static func speedChoices(provider: ProviderId, tiers: [String]?) -> [Speed] {
        let tiers = tiers ?? []
        let offered: [Speed] = switch provider {
        case .claude: tiers.contains("fast") ? [.fast] : []
        case .codex: (tiers.contains("priority") ? [.fast] : []) + (tiers.contains("ultrafast") ? [.ultrafast] : [])
        default: []
        }
        return offered.isEmpty ? [] : [.standard] + offered
    }

    /// The tier a thread's toggles ask for; Ultrafast wins a stale pair.
    public static func speed(fast: Bool, ultrafast: Bool) -> Speed {
        ultrafast ? .ultrafast : fast ? .fast : .standard
    }

    /// What `session.tune` carries for a pick: one tier on and the others off, only the tiers the choices offer.
    public struct Tune: Equatable, Sendable {
        public let fast: Bool?
        public let ultrafast: Bool?
    }

    public static func tune(_ speed: Speed, choices: [Speed]) -> Tune {
        Tune(fast: choices.contains(.fast) ? speed == .fast : nil, ultrafast: choices.contains(.ultrafast) ? speed == .ultrafast : nil)
    }

    private static func find(_ provider: ProviderId, _ model: String, in providers: [ProviderInfo]) -> ModelInfo? {
        providers.first { $0.id == provider }?.models.first { $0.id == model }
    }
}
