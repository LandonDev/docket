import SwiftUI
import TempCodeClient
import TempCodeContract

// The pieces the composer, the cards and the sheets share: the catalog
// choice and the model and reasoning menus. Nothing here names a color or a
// duration of its own; every value comes from Tokens and Motion.

/// A provider and model as one choice in the catalog picker.
struct ModelKey: Hashable {
    var provider: ProviderId
    var model: String
}

/// The host's catalog as the composer and the sheets pick from it:
/// providers in the desktop's order with the models the host can run (the
/// host already hides what the installed CLI cannot), and the reasoning
/// levels of the chosen model. Loads once per host (`CatalogLoad`: moved
/// to another host, it drops the old catalog and loads that host's; an
/// empty answer, as from a host whose link was down, is asked again when the
/// link comes up; one that erred over an open link once more after 2 s, then
/// `failed`) and keeps the choice valid.
@Observable
final class CatalogChoice {
    var key: ModelKey
    var reasoning: Reasoning?
    private(set) var catalog: Catalog?
    private(set) var loading = false
    /// The catalog's asks failed over an open link, the retry too (`CatalogLoad.failed`).
    private(set) var failed = false
    /// The person's Retry is out: the failed line holds, a spinner in Retry's place.
    private(set) var retrying = false
    /// The person picked a model or a level: the choice stops following the thread until `follow`.
    private(set) var picked = false
    /// The choice holds a thread's own model (`follow`), which stays though the catalog lacks it (`ComposerModel.settle`).
    private(set) var followsThread: Bool
    @ObservationIgnored private var source = CatalogLoad()

    /// `catalog` is one the host already gave (`EnvironmentClient.catalog`): a caller that knows its thread's model
    /// and has it draws the model's name, its effort and its menu on the first frame, with no spinner first. The
    /// load still runs and lands on the same answer. `follows` says the model is a thread's own, not a draft's.
    init(provider: ProviderId, model: String, reasoning: Reasoning?, catalog: Catalog? = nil, follows: Bool = false) {
        key = ModelKey(provider: provider, model: model)
        self.reasoning = reasoning
        self.catalog = catalog
        followsThread = follows
        settle()
    }

    static let providerOrder: [ProviderId] = [.claude, .codex, .cursor, .grok, .opencode, .pi, .omp, .fx, .muse, .antigravity]

    /// Providers that have models, in the desktop's order.
    var providers: [ProviderInfo] {
        guard let catalog else { return [] }
        return Self.providerOrder.compactMap { catalog[$0.rawValue] }.filter { !$0.models.isEmpty }
            + catalog.values.filter { !Self.providerOrder.contains($0.id) && !$0.models.isEmpty }.sorted { $0.label < $1.label }
    }

    var model: ModelInfo? {
        catalog?[key.provider.rawValue]?.models.first { $0.id == key.model }
    }

    var levels: [Reasoning] { model?.reasoning ?? [] }

    /// The chosen model's speed tiers after Standard; empty when its row lists none (`ComposerModel.speedChoices`).
    var speeds: [ComposerModel.Speed] { ComposerModel.speedChoices(provider: key.provider, tiers: model?.speedTiers) }

    /// The model's name as the chip and the row show it: the catalog's label, else the id read short.
    var modelLabel: String { model?.label ?? ModelName.short(key.model) }

    /// What a view keys its load task on (`.task(id:)`): the host and
    /// whether its link is open, so a host that comes up loads again.
    static func trigger(_ client: EnvironmentClient) -> CatalogLoad.Trigger {
        CatalogLoad.Trigger(host: client.environment.id, transport: client.status.transport)
    }

    func load(_ client: EnvironmentClient) async {
        let trigger = Self.trigger(client)
        guard source.begin(trigger) else { return }
        catalog = nil
        loading = true
        failed = false
        let loaded = await client.loadCatalog()
        guard source.lands(trigger) else { return }
        source.finish(trigger, loaded: loaded != nil)
        catalog = loaded
        loading = false
        settle()
        // The host erred over an open link: once more after a short wait, then the row says so.
        if source.retries {
            try? await Task.sleep(for: .milliseconds(CatalogLoad.retryMs))
            guard !Task.isCancelled, source.lands(trigger) else { return }
            await load(client)
            return
        }
        failed = source.failed
    }

    /// The row's Retry after "Couldn't load models".
    func retry(_ client: EnvironmentClient) async {
        retrying = true
        defer { retrying = false }
        source.retry()
        await load(client)
    }

    /// What the row's model slot draws (`CatalogLoad.slot`).
    var slot: CatalogLoad.Slot {
        CatalogLoad.slot(hasCatalog: catalog != nil, modelKnown: !key.model.isEmpty, failed: failed, retrying: retrying)
    }

    /// The choice stays on a model the host has, or on the thread's own; the reasoning on a level the model offers.
    func settle() {
        guard catalog != nil else { return }
        let settled = ComposerModel.settle(provider: key.provider, model: key.model, reasoning: reasoning, providers: providers, followsThread: followsThread)
        key = ModelKey(provider: settled.provider, model: settled.model)
        reasoning = settled.reasoning
    }

    func choose(_ key: ModelKey) {
        self.key = key
        reasoning = nil
        picked = true
        followsThread = false
        settle()
    }

    /// The host's settings for new threads, on a draft with no pick: shown, never sent as one.
    func show(provider: ProviderId, model: String, reasoning: Reasoning?) {
        key = ModelKey(provider: provider, model: model)
        self.reasoning = reasoning
        picked = false
        settle()
    }

    func pick(_ level: Reasoning) {
        reasoning = level
        picked = true
    }

    /// The pick went out with a turn: the chips follow the thread again from
    /// its next push, without moving until it lands.
    func release() {
        picked = false
    }

    /// Back onto a thread's own model, when the chips should follow it again.
    func follow(_ session: SessionMeta) {
        follow(provider: session.provider, model: session.model, reasoning: session.reasoning)
    }

    func follow(provider: ProviderId, model: String, reasoning: Reasoning) {
        key = ModelKey(provider: provider, model: model)
        self.reasoning = reasoning
        picked = false
        followsThread = true
        settle()
    }
}

/// The model menu: one section per provider, the models as items, a check
/// on the current one; with `effort`, then an Effort section with the
/// chosen model's ladder (the row under the composer); with `speed`, then a
/// Speed section when the model's row lists a tier. The label is the
/// caller's (a chip, a row's value).
struct ModelMenu<Content: View>: View {
    @Bindable var choice: CatalogChoice
    var effort = false
    /// A thread's speed and its pick (`session.tune`); nil where there is no thread.
    var speed: (current: ComposerModel.Speed, pick: (ComposerModel.Speed) -> Void)?
    /// Called after a model is chosen (the failure card's Continue on another model).
    var onPick: ((ModelKey) -> Void)?
    @ViewBuilder let label: Content

    var body: some View {
        Menu {
            ForEach(choice.providers, id: \.id) { provider in
                Section(provider.label) {
                    ForEach(provider.models, id: \.id) { model in
                        let key = ModelKey(provider: provider.id, model: model.id)
                        Button {
                            choice.choose(key)
                            onPick?(key)
                        } label: {
                            if key == choice.key {
                                Label(model.label, icon: .checkmark)
                            } else {
                                Text(model.label)
                            }
                        }
                    }
                }
            }
            if effort, choice.levels.count > 1 {
                Section("Effort") {
                    ForEach(choice.levels, id: \.rawValue) { level in
                        Button {
                            choice.pick(level)
                        } label: {
                            if level == choice.reasoning {
                                Label(level.label, icon: .checkmark)
                            } else {
                                Text(level.label)
                            }
                        }
                    }
                }
            }
            if let speed, !choice.speeds.isEmpty {
                Section("Speed") {
                    ForEach(choice.speeds, id: \.self) { tier in
                        Button {
                            speed.pick(tier)
                        } label: {
                            if tier == speed.current {
                                Label(tier.label, icon: .checkmark)
                            } else {
                                Text(tier.label)
                            }
                        }
                    }
                }
            }
        } label: {
            label
        }
        .menuOrder(.fixed)
    }
}

/// The reasoning menu: the chosen model's levels, a check on the current one.
struct ReasoningMenu<Content: View>: View {
    @Bindable var choice: CatalogChoice
    @ViewBuilder let label: Content

    var body: some View {
        Menu {
            ForEach(choice.levels, id: \.rawValue) { level in
                Button {
                    choice.pick(level)
                } label: {
                    if level == choice.reasoning {
                        Label(level.label, icon: .checkmark)
                    } else {
                        Text(level.label)
                    }
                }
            }
        } label: {
            label
        }
        .menuOrder(.fixed)
    }
}

extension Reasoning {
    nonisolated var label: String {
        switch self {
        case .minimal: "Minimal"
        case .low: "Low"
        case .medium: "Medium"
        case .high: "High"
        case .xhigh: "Extra high"
        case .max: "Max"
        case .ultra: "Ultra"
        case .persistent: "Persistent"
        case .unknown(let value): ComposerModel.effortWord(value)
        }
    }
}
