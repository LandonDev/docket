import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultModelId, modelsFor, resetHarnessModelOverlays, resolveModel } from "../models";
import {
  agentModelsFor,
  availabilityFromDoctor,
  probeDoctor,
  CATALOG_TTL_MS,
  forgetCatalog,
  refreshCatalog,
  resetCatalogProbes,
} from "./catalog";
import { registry } from "../connection";
import type { Link } from "./store";
import type { ProviderInfo } from "./types";
import { CATALOG as SHARED_CATALOG } from "@server/shared/catalog";

const claude: ProviderInfo = {
  id: "claude",
  label: "Claude",
  defaultModel: "claude-sonnet-5-5",
  models: [
    { id: "claude-opus-5", label: "Opus 5", reasoning: ["low", "medium", "high", "xhigh", "max"], defaultReasoning: "medium", context: 1_000_000 },
    { id: "claude-sonnet-5-5", label: "Sonnet 5.5", reasoning: ["low", "medium", "high"], defaultReasoning: "medium", context: 1_000_000 },
  ],
};
const cursor: ProviderInfo = {
  id: "cursor",
  label: "Cursor",
  defaultModel: "composer-2.5",
  models: [{ id: "composer-2.5", label: "Composer 2.5", reasoning: [] }],
};

function fakeLink(responses: Record<string, unknown>): Link & { calls: string[] } {
  const calls: string[] = [];
  const link: Link & { calls: string[] } = {
    environmentId: "local",
    profile: "local" as const,
    onClose: () => () => {},
    calls,
    connected: true,
    request<T>(method: string): Promise<T> {
      calls.push(method);
      return Promise.resolve(responses[method] as T);
    },
    onPush: () => () => {},
    onOpen: () => () => {},
  };
  vi.spyOn(registry, "linkOf").mockReturnValue(link as unknown as ReturnType<typeof registry.linkOf>);
  return link;
}

beforeEach(() => {
  resetCatalogProbes();
  resetHarnessModelOverlays();
});
afterEach(() => {
  resetHarnessModelOverlays();
  vi.restoreAllMocks();
});

describe("agentModelsFor", () => {
  it("maps models to picker ids with an Effort select and the context select", () => {
    const models = agentModelsFor(claude);
    expect(models.map((m) => m.id)).toEqual(["claude:claude-opus-5", "claude:claude-sonnet-5-5"]);
    const opus = models[0];
    expect(opus.nativeId).toBe("claude-opus-5");
    expect(opus.contextWindow).toBe(1_000_000);
    expect(opus.settings?.map((s) => s.id)).toEqual(["effort", "context"]);
    expect(opus.settings?.[0]).toMatchObject({ value: "medium", kind: "select", label: "Effort" });
    expect(opus.settings?.[0].options.map((o) => o.label)).toEqual(["Low", "Medium", "High", "Extra high", "Max"]);
    expect(models[1].settings?.map((s) => s.id)).toEqual(["effort", "context"]);
  });

  it("a model without reasoning has no effort setting", () => {
    expect(agentModelsFor(cursor)[0].settings).toBeUndefined();
  });

  it("claude gets Fast only when the CLI lists the fast tier for the model", () => {
    const tiered: ProviderInfo = {
      ...claude,
      models: [{ ...claude.models[0], speedTiers: ["fast"] }, claude.models[1]],
    };
    const [opus, sonnet] = agentModelsFor(tiered);
    expect(opus.settings?.map((s) => s.id)).toEqual(["effort", "context", "fast"]);
    expect(opus.settings?.[2]).toMatchObject({ kind: "toggle", value: "false", label: "Fast" });
    expect(sonnet.settings?.some((s) => s.id === "fast")).toBe(false);
  });

  it("codex speed settings follow the tiers the CLI lists; no tiers, no speed", () => {
    const codex: ProviderInfo = {
      id: "codex",
      label: "Codex",
      defaultModel: "gpt-5.6-sol",
      models: [
        { id: "gpt-6-astra", label: "Astra", reasoning: [], speedTiers: ["priority", "ultrafast"] },
        { id: "gpt-5.6-sol", label: "Sol", reasoning: [], speedTiers: ["priority"] },
        { id: "gpt-6-sol", label: "Sol 6", reasoning: [] },
        { id: "odd", label: "Odd", reasoning: [], speedTiers: ["turbo"] },
      ],
    };
    const [astra, sol, sol6, odd] = agentModelsFor(codex);
    expect(astra.settings?.map((s) => [s.id, s.label])).toEqual([["fast", "Fast"], ["ultrafast", "Ultrafast"]]);
    expect(sol.settings?.map((s) => [s.id, s.label])).toEqual([["fast", "Fast"]]);
    expect(sol6.settings).toBeUndefined();
    expect(odd.settings).toBeUndefined();
  });

  it("a codex row with a large window gets the Context select in its own sizes, the cost under the large one", () => {
    const codex: ProviderInfo = {
      id: "codex",
      label: "Codex",
      defaultModel: "gpt-6.3-astra",
      models: [
        { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", reasoning: [], context: 272_000, largeContext: 872_000 },
        { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", reasoning: [], context: 500_000 },
      ],
    };
    const [astra, sol] = agentModelsFor(codex);
    expect(astra.settings).toEqual([
      {
        id: "context",
        label: "Context",
        kind: "select",
        value: "200k",
        options: [
          { value: "200k", label: "272k" },
          { value: "1m", label: "872k", note: "Requests past 272k bill double" },
        ],
      },
    ]);
    expect(astra.largeContextWindow).toBe(872_000);
    expect(sol.settings).toBeUndefined();
  });

  it("the Effort select ends in Persistent only on a row that lists it", () => {
    const codex = SHARED_CATALOG.codex as ProviderInfo;
    const efforts = (id: string) =>
      agentModelsFor(codex)
        .find((m) => m.nativeId === id)!
        .settings!.find((s) => s.id === "effort")!
        .options.map((o) => [o.value, o.label]);
    const astra = efforts("gpt-6.3-astra");
    expect(astra[astra.length - 1]).toEqual(["persistent", "Persistent"]);
    expect(astra.map(([, label]) => label)).toEqual(["Low", "Medium", "High", "Extra high", "Max", "Ultra", "Persistent"]);
    for (const id of codex.models.map((m) => m.id).filter((m) => m !== "gpt-6.3-astra")) expect(efforts(id).map(([value]) => value)).not.toContain("persistent");
    // Persistent is a pick, never where the select lands.
    const effort = agentModelsFor(codex).find((m) => m.nativeId === "gpt-6.3-astra")!.settings!.find((s) => s.id === "effort")!;
    expect(effort.value).toBe("medium");
  });

  it("no setting carries a description", () => {
    const codex: ProviderInfo = {
      id: "codex",
      label: "Codex",
      defaultModel: "a",
      models: [{ id: "a", label: "A", reasoning: ["low"], speedTiers: ["priority", "ultrafast"] }],
    };
    const all = [...agentModelsFor(codex), ...agentModelsFor({ ...claude, models: [{ ...claude.models[0], speedTiers: ["fast"] }] })];
    for (const m of all) for (const s of m.settings ?? []) expect("description" in s).toBe(false);
  });
});

describe("refreshCatalog", () => {
  it("overlays every provider and resolves native ids", async () => {
    const link = fakeLink({ "catalog.get": { claude, cursor } });
    await Promise.all([refreshCatalog("local"), refreshCatalog("local")]);
    expect(link.calls).toEqual(["catalog.get"]);
    expect(modelsFor("claude").map((m) => m.id)).toEqual(["claude:claude-opus-5", "claude:claude-sonnet-5-5"]);
    expect(resolveModel("claude", "claude-opus-5").id).toBe("claude:claude-opus-5");
    expect(modelsFor("cursor")[0].id).toBe("cursor:composer-2.5");
  });
});

describe("refreshCatalog's 60 s", () => {
  afterEach(() => vi.useRealTimers());

  it("reuses a host's catalog.get answer inside 60 s, asks again after it, and a new socket forces it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
    const link = fakeLink({ "catalog.get": { claude } });
    await refreshCatalog("local");
    vi.setSystemTime(1_000_000 + CATALOG_TTL_MS - 1);
    // A picker's open, a tab change and a first key.
    await refreshCatalog("local");
    await refreshCatalog("local");
    await refreshCatalog("local");
    expect(link.calls).toEqual(["catalog.get"]);
    vi.setSystemTime(1_000_000 + CATALOG_TTL_MS);
    await refreshCatalog("local");
    expect(link.calls).toHaveLength(2);
    await refreshCatalog("local", { force: true });
    expect(link.calls).toHaveLength(3);
    // A host gone from the registry keeps no stamp.
    forgetCatalog("local");
    await refreshCatalog("local");
    expect(link.calls).toHaveLength(4);
  });

  it("stamps no failed read: the next ask goes out", async () => {
    const link = fakeLink({});
    link.request = <T,>(method: string): Promise<T> => {
      link.calls.push(method);
      return Promise.reject(new Error("refused"));
    };
    await expect(refreshCatalog("local")).rejects.toThrow("refused");
    await expect(refreshCatalog("local")).rejects.toThrow("refused");
    expect(link.calls).toHaveLength(2);
  });
});

describe("probeDoctor", () => {
  it("caches for the TTL and force bypasses it", async () => {
    const link = fakeLink({ "doctor.get": { claude: { found: true }, codex: { found: false }, cursor: { found: true, error: "x" } } });
    const first = await probeDoctor("local");
    await probeDoctor("local");
    expect(link.calls).toHaveLength(1);
    await probeDoctor("local", { force: true });
    expect(link.calls).toHaveLength(2);
    expect(availabilityFromDoctor(first)).toMatchObject({ claude: true, codex: false, cursor: true, fx: false, grok: false });
    // forgetCatalog clears doctor cache too (used on build change / host removal).
    forgetCatalog("local");
    await probeDoctor("local");
    expect(link.calls).toHaveLength(3);
  });

  it("caches no failure: a refused read is asked again, and the availability probe stays unprobed", async () => {
    const link = fakeLink({});
    let refuse = true;
    link.request = <T,>(method: string): Promise<T> => {
      link.calls.push(method);
      return refuse ? Promise.reject(new Error("refused")) : Promise.resolve({ claude: { found: true } } as T);
    };
    const { hasProbedHarnessAvailability, readHarnessAvailability, probeHarnessAvailability } = await import("../harness/availability");
    await expect(readHarnessAvailability({ environmentId: "local" })).rejects.toThrow("refused");
    await probeHarnessAvailability({ environmentId: "local" });
    expect(hasProbedHarnessAvailability("local")).toBe(false);
    expect(link.calls).toHaveLength(2);
    refuse = false;
    await readHarnessAvailability({ environmentId: "local" });
    expect(hasProbedHarnessAvailability("local")).toBe(true);
  });
});

describe("provider defaults", () => {
  it("the catalog's defaultModel becomes the picker default, not the first entry", async () => {
    const codex: ProviderInfo = {
      id: "codex",
      label: "Codex",
      defaultModel: "gpt-5.6-sol",
      models: [
        { id: "gpt-6-astra", label: "Astra", reasoning: ["low", "high"] },
        { id: "gpt-5.6-sol", label: "Sol", reasoning: ["low", "high"] },
      ],
    };
    fakeLink({ "catalog.get": { codex, claude } });
    await refreshCatalog("local");
    expect(defaultModelId("codex")).toBe("codex:gpt-5.6-sol");
    expect(defaultModelId("claude")).toBe("claude:claude-sonnet-5-5");
  });
});
