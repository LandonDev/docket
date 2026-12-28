import Foundation
import TempCodeContract

/// Settings → "Models agents may run on": every model of the catalog under its agent app, and whether the rules let an
/// agent run it (the desktop's Models sheet, src/shared/rulesValues.ts `modelApproved`).
public enum AgentModels {
    public struct Row: Sendable, Hashable, Identifiable {
        public let provider: ProviderId
        public let model: String
        public let name: String
        public let on: Bool
        /// A lead thread alone may start it: on, and said under the name.
        public let leadOnly: Bool
        public var id: String { AgentModels.key(provider, model) }
    }

    public struct Group: Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
        public let rows: [Row]
    }

    static func key(_ provider: ProviderId, _ model: String) -> String { "\(provider.rawValue):\(model)" }

    /// `providers` as the model menu orders them; a model the rules do not name is off.
    public static func groups(_ rules: OrchestrationRules, providers: [ProviderInfo]) -> [Group] {
        providers.filter { !$0.models.isEmpty }.map { provider in
            Group(id: provider.id.rawValue, name: provider.label, rows: provider.models.map { model in
                let approved = rules.models[key(provider.id, model.id)]?.approved
                let lead = approved == .string("orchestrators")
                return Row(provider: provider.id, model: model.id, name: model.label, on: approved == .bool(true) || lead, leadOnly: lead)
            })
        }
    }

    /// "12 of 34": a model for lead threads alone is not one an agent may run, so it is not counted.
    public static func summary(_ groups: [Group]) -> String {
        let rows = groups.flatMap(\.rows)
        return "\(rows.count { $0.on && !$0.leadOnly }) of \(rows.count)"
    }

    /// The rules with one model on or off, its effort limits kept.
    public static func setting(_ rules: OrchestrationRules, provider: ProviderId, model: String, on: Bool) -> OrchestrationRules {
        var models = rules.models
        let had = models[key(provider, model)]
        models[key(provider, model)] = ModelPolicy(approved: .bool(on), minReasoning: had?.minReasoning, maxReasoning: had?.maxReasoning)
        return OrchestrationRules(conduct: rules.conduct, models: models, routing: rules.routing, seen: rules.seen)
    }
}

/// Settings → New threads: what a thread starts on where nothing was picked (docs/agents/new-thread-access.md).
public enum NewThreadDefaults {
    /// The model the set means: its own, or its agent app's default where it names none ("").
    public static func model(_ defaults: ThreadDefaults, catalog: Catalog?) -> String {
        defaults.model.isEmpty ? catalog?[defaults.provider.rawValue]?.defaultModel ?? "" : defaults.model
    }

    /// The row's value: the model by its name in the catalog; nil while nothing says which.
    public static func summary(_ defaults: ThreadDefaults, catalog: Catalog?) -> String? {
        let id = model(defaults, catalog: catalog)
        guard !id.isEmpty else { return nil }
        return catalog?[defaults.provider.rawValue]?.models.first { $0.id == id }?.label ?? ModelName.short(id)
    }

    /// The defaults with a new model, effort or access, everything else as it stands.
    public static func setting(_ defaults: ThreadDefaults, provider: ProviderId? = nil, model: String? = nil, reasoning: Reasoning? = nil, permission: PermissionPolicy? = nil) -> ThreadDefaults {
        ThreadDefaults(
            provider: provider ?? defaults.provider, model: model ?? defaults.model, reasoning: reasoning ?? defaults.reasoning,
            permission: permission ?? defaults.permission, startOn: defaults.startOn, reportTo: defaults.reportTo
        )
    }
}
