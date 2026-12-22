import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HarnessId } from "./session";
import {
  coerceModelPickerTab,
  defaultModelId,
  defaultSessionChoice,
  effortWord,
  hasLiveCatalog,
  isPickerProviderVisible,
  loadDefaultModels,
  loadHiddenPickerProviders,
  loadLastModelChoice,
  loadLastModelSettings,
  mergeModelSettings,
  modelPickerTabs,
  harnessOffered,
  modelsFor,
  nativeModelId,
  offeredHarnesses,
  preferredModelId,
  preferredModelSettings,
  resetHarnessModelOverlays,
  resolveModel,
  saveDefaultModel,
  saveLastModelChoice,
  saveLastModelSettings,
  savePickerProviderVisible,
  setHarnessModels,
  showProviderInModelPicker,
  stepModelPickerTab,
  type AgentModel,
} from "./models";
import { CATALOG } from "../../../shared/catalog";
import { agentModelsFor } from "./tcserver/catalog";

const opus: AgentModel = {
  id: "claude:opus-5",
  harness: "claude",
  name: "Opus 5",
  settings: [
    {
      id: "effort",
      label: "Reasoning",
      kind: "select",
      value: "high",
      options: [
        { value: "high", label: "High" },
        { value: "xhigh", label: "Extra High" },
        { value: "max", label: "Max" },
      ],
    },
    {
      id: "fast",
      label: "Fast",
      kind: "toggle",
      value: "false",
      options: [
        { value: "true", label: "On" },
        { value: "false", label: "Off" },
      ],
    },
  ],
};

const haiku: AgentModel = {
  id: "claude:haiku-4.5",
  harness: "claude",
  name: "Haiku 4.5",
  settings: [
    {
      id: "thinking",
      label: "Thinking",
      kind: "toggle",
      value: "false",
      options: [
        { value: "true", label: "On" },
        { value: "false", label: "Off" },
      ],
    },
  ],
};

function mockLocalStorage() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    clear: () => {
      data.clear();
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
  });
}

describe("effortWord", () => {
  it("reads the composer's words, and capitalises a rung the map lacks", () => {
    expect(effortWord("minimal")).toBe("Minimal");
    expect(effortWord("high")).toBe("High");
    expect(effortWord("xhigh")).toBe("Extra high");
    expect(effortWord("max")).toBe("Max");
    expect(effortWord("ultra")).toBe("Ultra");
  });
});

describe("model settings memory", () => {
  beforeEach(() => {
    mockLocalStorage();
  });

  afterEach(() => {
    mockLocalStorage();
  });

  it("keeps valid current values when merging onto a model", () => {
    expect(
      mergeModelSettings(opus, { effort: "xhigh", fast: "true" }),
    ).toEqual({ effort: "xhigh", fast: "true" });
  });

  it("drops values the new model does not support", () => {
    expect(
      mergeModelSettings(haiku, { effort: "xhigh", fast: "true" }),
    ).toEqual({ thinking: "false" });
  });

  it("maps extra-high onto Claude's xhigh", () => {
    expect(mergeModelSettings(opus, { effort: "extra-high" })).toEqual({
      effort: "xhigh",
      fast: "false",
    });
  });

  it("remembers extra-high and fast across models that support them", () => {
    saveLastModelSettings({ effort: "xhigh", fast: "true" });
    expect(preferredModelSettings(opus)).toEqual({
      effort: "xhigh",
      fast: "true",
    });
    expect(preferredModelSettings(haiku)).toEqual({ thinking: "false" });
  });

  it("never carries a costlier choice into a new pick: a Claude 1M memory leaves GPT-6.3 Astra on its normal window", () => {
    const astra = agentModelsFor(CATALOG.codex).find((model) => model.id.endsWith("gpt-6.3-astra"))!;
    const fable = modelsFor("claude").find((model) => model.id === "claude:fable-5.2")!;
    saveLastModelSettings({ context: "1m" });
    expect(preferredModelSettings(astra).context).toBe("200k");
    expect(preferredModelSettings(astra, { context: "1m" }).context).toBe("200k");
    expect(preferredModelSettings(fable).context).toBe("1m");
  });

  it("merges newly saved settings into previously stored ones", () => {
    saveLastModelSettings({ effort: "xhigh", fast: "true" });
    saveLastModelSettings({ thinking: "true" });
    expect(loadLastModelSettings()).toEqual({
      effort: "xhigh",
      fast: "true",
      thinking: "true",
    });
  });

  it("applies stored preferences over a session's current values", () => {
    saveLastModelSettings({ effort: "xhigh", fast: "true" });
    expect(preferredModelSettings(opus, { effort: "high", fast: "false" })).toEqual({
      effort: "xhigh",
      fast: "true",
    });
  });

  it("fill mode keeps stored preferences when the session still has defaults", () => {
    saveLastModelSettings({ effort: "xhigh", fast: "true" });
    saveLastModelSettings({ effort: "high", fast: "false" }, "fill");
    expect(loadLastModelSettings()).toEqual({
      effort: "xhigh",
      fast: "true",
    });
  });

  it("fill mode records session values that have not been stored yet", () => {
    saveLastModelSettings({ effort: "xhigh" }, "fill");
    expect(loadLastModelSettings()).toEqual({ effort: "xhigh" });
  });

  it("uses the current session when nothing has been stored yet", () => {
    expect(
      preferredModelSettings(opus, { effort: "xhigh", fast: "true" }),
    ).toEqual({ effort: "xhigh", fast: "true" });
  });
});

describe("provider defaults", () => {
  beforeEach(() => {
    mockLocalStorage();
  });

  afterEach(() => {
    mockLocalStorage();
  });

  it("remembers a model per provider without changing the default provider", () => {
    saveLastModelChoice("cursor", "cursor:grok-4.6");
    saveDefaultModel("claude", "claude:opus-5");
    saveDefaultModel("opencode", "opencode:glm-5");
    expect(loadLastModelChoice()).toEqual({
      harness: "cursor",
      model: "cursor:grok-4.6",
    });
    expect(loadDefaultModels()).toEqual({
      cursor: "cursor:grok-4.6",
      claude: "claude:opus-5",
      opencode: "opencode:glm-5",
    });
    expect(preferredModelId("claude")).toBe("claude:opus-5");
    expect(preferredModelId("cursor")).toBe("cursor:grok-4.6");
  });

  it("falls back to lastModel for the default provider when no map exists", () => {
    localStorage.setItem(
      "docket.lastModel",
      JSON.stringify({ harness: "cursor", model: "cursor:grok-4.6" }),
    );
    expect(preferredModelId("cursor")).toBe("cursor:grok-4.6");
    expect(preferredModelId("claude")).toBe(defaultModelId("claude"));
  });

  it("uses the saved default provider and its model for new sessions", () => {
    saveLastModelChoice("claude", "claude:opus-5");
    expect(defaultSessionChoice()).toEqual({
      harness: "claude",
      model: "claude:opus-5",
    });
  });

  it("keeps catalog defaults when nothing is saved", () => {
    expect(defaultSessionChoice()).toEqual({
      harness: "claude",
      model: defaultModelId("claude"),
    });
  });
});

describe("model picker tabs", () => {
  const available = (id: HarnessId) =>
    id === "claude" || id === "fx" || id === "cursor";

  it("starts with favorites then installed providers", () => {
    expect(modelPickerTabs(available)).toEqual([
      "favorites",
      "claude",
      "cursor",
      "fx",
    ]);
  });

  it("wraps left and right across favorites and providers", () => {
    expect(stepModelPickerTab("favorites", 1, available)).toBe("claude");
    expect(stepModelPickerTab("claude", 1, available)).toBe("cursor");
    expect(stepModelPickerTab("fx", 1, available)).toBe("favorites");
    expect(stepModelPickerTab("favorites", -1, available)).toBe("fx");
  });

  it("treats an unavailable current tab as the start of the list", () => {
    expect(stepModelPickerTab("pi", 1, available)).toBe("claude");
  });

  it("falls back to favorites when the current tab is hidden", () => {
    expect(coerceModelPickerTab("pi", available)).toBe("favorites");
    expect(coerceModelPickerTab("cursor", available)).toBe("cursor");
    expect(coerceModelPickerTab("favorites", available)).toBe("favorites");
  });

  // O F4.1, M F4.1 (council 2): a picker opens on something to pick.
  it("opens on the current model's provider while Favorites has no star", () => {
    expect(coerceModelPickerTab("favorites", available, { noFavorites: true, current: "cursor" })).toBe("cursor");
    // The current model's provider hidden: the first shown provider.
    expect(coerceModelPickerTab("favorites", available, { noFavorites: true, current: "pi" })).toBe("claude");
    expect(coerceModelPickerTab("pi", available, { noFavorites: true })).toBe("claude");
    // With a star, or a provider tab stored, nothing moves.
    expect(coerceModelPickerTab("favorites", available, { noFavorites: false, current: "cursor" })).toBe("favorites");
    expect(coerceModelPickerTab("fx", available, { noFavorites: true, current: "cursor" })).toBe("fx");
    // No provider shown at all: Favorites, the one tab there is.
    expect(coerceModelPickerTab("favorites", () => false, { noFavorites: true, current: "claude" })).toBe("favorites");
  });
});

describe("picker provider visibility", () => {
  beforeEach(mockLocalStorage);
  afterEach(mockLocalStorage);

  it("shows every provider until the user hides one", () => {
    expect(loadHiddenPickerProviders()).toEqual([]);
    expect(isPickerProviderVisible("pi")).toBe(true);
    savePickerProviderVisible("pi", false);
    savePickerProviderVisible("omp", false);
    expect(isPickerProviderVisible("pi")).toBe(false);
    expect(isPickerProviderVisible("omp")).toBe(false);
    expect(isPickerProviderVisible("claude")).toBe(true);
    expect(loadHiddenPickerProviders()).toEqual(["pi", "omp"]);
    savePickerProviderVisible("pi", true);
    expect(isPickerProviderVisible("pi")).toBe(true);
    expect(loadHiddenPickerProviders()).toEqual(["omp"]);
  });

  it("omits hidden providers even before an install probe", () => {
    savePickerProviderVisible("fx", false);
    expect(showProviderInModelPicker("fx", true, false)).toBe(false);
    expect(showProviderInModelPicker("claude", true, false)).toBe(true);
  });

  it("omits uninstalled providers after the probe, keeps them before", () => {
    expect(showProviderInModelPicker("pi", false, false)).toBe(true);
    expect(showProviderInModelPicker("pi", false, true)).toBe(false);
    expect(showProviderInModelPicker("pi", true, true)).toBe(true);
  });
});

describe("live catalog overlays", () => {
  afterEach(() => {
    resetHarnessModelOverlays();
  });

  it("is empty until a CLI catalog replaces the fallback list", () => {
    expect(hasLiveCatalog("pi")).toBe(false);
    setHarnessModels("pi", [
      {
        id: "pi:opus",
        harness: "pi",
        name: "Opus",
        nativeId: "anthropic/opus",
      },
    ]);
    expect(hasLiveCatalog("pi")).toBe(true);
    expect(hasLiveCatalog("omp")).toBe(false);
  });
});

describe("Antigravity until its host offers it", () => {
  afterEach(() => {
    resetHarnessModelOverlays();
  });

  it("is in no picker, settings row or provider list until the host lists its models", () => {
    expect(modelsFor("antigravity")).toEqual([]);
    expect(harnessOffered("antigravity")).toBe(false);
    expect(offeredHarnesses()).not.toContain("antigravity");
    expect(offeredHarnesses()).toContain("claude");
    setHarnessModels("antigravity", [
      { id: "antigravity:gemini-test", harness: "antigravity", name: "Gemini Test", nativeId: "gemini-test" },
    ]);
    expect(harnessOffered("antigravity")).toBe(true);
    expect(offeredHarnesses()).toContain("antigravity");
  });
});

describe.each(["5.2", "5.1"])("Claude Fable %s", (version) => {
  const slug = `claude:fable-${version}`;
  const native = `claude-fable-${version.replace(".", "-")}`;
  afterEach(() => {
    resetHarnessModelOverlays();
  });

  it("keeps the built-in Claude order and resolves from its native id", () => {
    expect(hasLiveCatalog("claude")).toBe(false);
    expect(modelsFor("claude").slice(0, 2).map((m) => m.id)).toEqual(["claude:fable-5.2", "claude:fable-5.1"]);
    expect(defaultModelId("claude")).toBe("claude:fable-5.1");
    const model = resolveModel("claude", native);
    expect(model.id).toBe(slug);
    expect(model.name).toBe(`Fable ${version}`);
    expect(model.contextWindow).toBe(1_000_000);
    expect(model.settings?.find((s) => s.id === "effort")?.value).toBe(version === "5.2" ? "high" : "medium");
    expect(model.settings?.find((s) => s.id === "effort")?.options.map((o) => o.value)).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
    expect(model.settings?.find((s) => s.id === "context")?.options.map((o) => o.value)).toEqual([
      "200k",
      "1m",
    ]);
  });

  it("is the same entry once the live catalog overlays Claude", () => {
    setHarnessModels("claude", agentModelsFor(CATALOG.claude), CATALOG.claude.defaultModel);
    expect(hasLiveCatalog("claude")).toBe(true);
    const live = modelsFor("claude").find((m) => m.nativeId === native);
    expect(live?.nativeId).toBe(native);
    expect(live?.name).toBe(`Fable ${version}`);
    expect(defaultModelId("claude")).toBe("claude:claude-fable-5-1");
    expect(live?.settings?.find((s) => s.id === "effort")?.value).toBe(version === "5.2" ? "high" : "medium");
    expect(resolveModel("claude", native)).toBe(live);
    expect(resolveModel("claude", slug)).toBe(live);
    expect(live?.settings?.find((s) => s.id === "context")).toBeTruthy();
  });

  it("a built-in picker id still names its native model after the overlay", () => {
    // A thread hydrated before the catalog landed carries `claude:fable-5.1`;
    // the send path must not strip that to `fable-5.1`.
    expect(nativeModelId(slug)).toBe(native);
    setHarnessModels("claude", agentModelsFor(CATALOG.claude), CATALOG.claude.defaultModel);
    expect(nativeModelId(slug)).toBe(native);
    expect(nativeModelId("claude:opus-5.5")).toBe("claude-opus-5-5");
    // The boot guard compares these two; equal means the thread moves onto the live id.
    const resolved = resolveModel("claude", slug);
    expect(resolved.id).toBe(`claude:${native}`);
    expect(nativeModelId(resolved)).toBe(nativeModelId(slug));
    // An id the catalog does not list still falls back to the prefix strip.
    expect(nativeModelId("claude:claude-opus-4-1")).toBe("claude-opus-4-1");
  });
});

describe.each(["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.2-astra"])("%s in the picker", (native) => {
  afterEach(() => resetHarnessModelOverlays());

  it("uses the catalog label and sends the exact native id with the chosen effort", () => {
    setHarnessModels("codex", agentModelsFor(CATALOG.codex), CATALOG.codex.defaultModel);
    const model = resolveModel("codex", native);
    expect(model.id).toBe(`codex:${native}`);
    expect(model.name).toBe(({ "gpt-6.3-astra": "GPT-6.3 Astra", "gpt-6.2-sol": "GPT-6.2 Sol", "gpt-6.2-astra": "GPT-6.2 Astra" } as Record<string, string>)[native]);
    expect(nativeModelId(model)).toBe(native);
    const efforts = ["low", "medium", "high", "xhigh", "max", "ultra", ...(native === "gpt-6.3-astra" ? ["persistent"] : [])];
    expect(model.settings?.find((s) => s.id === "effort")).toMatchObject({
      value: "medium",
      options: efforts.map((value) => ({ value, label: effortWord(value) })),
    });
    expect(mergeModelSettings(model, { effort: "ultra" })).toEqual({ effort: "ultra", ...(native === "gpt-6.3-astra" ? { context: "200k" } : {}) });
    expect(model.settings?.some((s) => s.id === "fast" || s.id === "ultrafast")).toBe(false);
    expect(defaultModelId("codex")).toBe("codex:gpt-5.6-sol");
    expect(modelsFor("codex").slice(0, 3).map((m) => m.nativeId)).toEqual(["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.2-astra"]);
  });
});

describe("Meta's models", () => {
  afterEach(() => {
    resetHarnessModelOverlays();
  });

  const effortsOf = (m: AgentModel) => m.settings?.find((s) => s.id === "effort")?.options.map((o) => o.value);

  it("the built-in list carries Wonder and Spark under claude and codex, marked meta, with no context select", () => {
    for (const harness of ["claude", "codex"] as const) {
      const meta = modelsFor(harness).filter((m) => m.vendor === "meta");
      expect(meta.map((m) => m.nativeId)).toEqual(["muse-wonder-1.0", "muse-spark-1.3"]);
      for (const m of meta) {
        expect(m.contextWindow).toBe(1_048_576);
        expect(m.settings?.some((s) => s.id === "context")).toBe(false);
      }
    }
    expect(effortsOf(modelsFor("codex")[0])).toEqual(["minimal", "low", "medium", "high", "xhigh", "max"]);
    expect(effortsOf(modelsFor("claude").find((m) => m.nativeId === "muse-wonder-1.0")!)).toEqual(["low", "medium", "high", "xhigh", "max"]);
  });

  it("matches the shared catalog's rows, so the fallback and the live list agree", () => {
    for (const harness of ["claude", "codex"] as const) {
      const shared = CATALOG[harness].models.filter((m) => m.vendor === "meta");
      const builtIn = modelsFor(harness).filter((m) => m.vendor === "meta");
      expect(builtIn.map((m) => [m.nativeId, m.name, effortsOf(m), defaultEffort(m)])).toEqual(
        shared.map((m) => [m.id, m.label, m.reasoning, m.defaultReasoning]),
      );
    }
  });

  it("the live overlay keeps the vendor and the ids, offers no context select, and labels Minimal", () => {
    for (const harness of ["claude", "codex"] as const) {
      const live = agentModelsFor(CATALOG[harness]).filter((m) => m.vendor === "meta");
      expect(live.map((m) => m.id)).toEqual([`${harness}:muse-wonder-1.0`, `${harness}:muse-spark-1.3`]);
      expect(live.every((m) => !m.settings?.some((s) => s.id === "context"))).toBe(true);
    }
    const codexWonder = agentModelsFor(CATALOG.codex).find((m) => m.nativeId === "muse-wonder-1.0")!;
    expect(codexWonder.settings![0].options[0]).toEqual({ value: "minimal", label: "Minimal" });
    expect(codexWonder.settings![0].value).toBe("high");
  });

  it("a Meta row is never the fallback: codex before its catalog lands does not fall into Wonder", () => {
    expect(resolveModel("codex").vendor).toBeUndefined();
    expect(resolveModel("codex", "codex:muse-wonder-1.0").nativeId).toBe("muse-wonder-1.0");
    expect(resolveModel("claude", "claude:muse-spark-1.3").nativeId).toBe("muse-spark-1.3");
  });
});

function defaultEffort(m: AgentModel): string | undefined {
  return m.settings?.find((s) => s.id === "effort")?.value;
}

describe("the built-in Claude list", () => {
  afterEach(() => {
    resetHarnessModelOverlays();
  });

  it("names each model as the live catalog does, with no maker before it", () => {
    const builtIn = modelsFor("claude").filter((m) => !m.vendor);
    expect(builtIn.length).toBeGreaterThan(0);
    expect(builtIn.filter((m) => /^Claude\s/.test(m.name)).map((m) => m.name)).toEqual([]);
  });
});
