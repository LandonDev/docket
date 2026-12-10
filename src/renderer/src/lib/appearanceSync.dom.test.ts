// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Appearance } from "@shared/appearanceSync";

type Push = { push: string; appearance?: Appearance };
const link = vi.hoisted(() => ({
  connected: false,
  opens: [] as (() => void)[],
  pushes: [] as ((push: Push) => void)[],
  calls: [] as { method: string; params: { appearance?: Appearance } }[],
  host: {} as Appearance,
}));

vi.mock("./connection/registry", () => ({
  registry: {
    primary: () => ({
      get connected() {
        return link.connected;
      },
      onOpen: (fn: () => void) => void link.opens.push(fn),
      onPush: (fn: (push: Push) => void) => void link.pushes.push(fn),
      request: async (method: string, params: { appearance?: Appearance }) => {
        link.calls.push({ method, params });
        // The host as the server merges: each newer field.
        if (method === "appearance.set") {
          for (const [field, value] of Object.entries(params.appearance ?? {}))
            if (value && value.at > ((link.host as Record<string, { at: number }>)[field]?.at ?? 0)) (link.host as Record<string, unknown>)[field] = value;
        }
        return { appearance: link.host };
      },
    }),
  },
}));

const { saveThemePreference } = await import("./appearance");
const { saveDefaultModel, saveFavoriteModels } = await import("./models");
const { loadStamps } = await import("./appearanceStamps");
const { localAppearance, startAppearanceSync, takeAppearance } = await import("./appearanceSync");

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  localStorage.clear();
  link.calls.length = 0;
  link.host = {};
});

describe("stamps", () => {
  it("stamps a choice that changes something, and only that", () => {
    saveThemePreference("work", "light");
    const first = loadStamps().work;
    expect(first).toBeGreaterThan(1);
    saveThemePreference("work", "light");
    expect(loadStamps().work).toBe(first);
    saveDefaultModel("claude", "claude:opus");
    saveDefaultModel("claude", "claude:opus");
    saveFavoriteModels(["a"]);
    expect(Object.keys(loadStamps()).sort()).toEqual(["defaultModels", "favorites", "work"]);
  });
});

describe("localAppearance", () => {
  it("names what this window chose, a value from before stamps as the oldest", () => {
    localStorage.setItem("docket.colorScheme", "light");
    saveFavoriteModels([]);
    const mine = localAppearance();
    expect(mine.code).toEqual({ value: "light", at: 1 });
    // Work follows Code until it is chosen: it is not sent as a choice of its own.
    expect(mine.work).toBeUndefined();
    expect(mine.favorites?.value).toEqual([]);
    expect(mine.defaultModels).toBeUndefined();
  });
});

describe("takeAppearance", () => {
  it("writes the newer fields, keeps a newer choice here, and tells the window as another window would", () => {
    saveThemePreference("code", "dark");
    const heard: (string | null)[] = [];
    const onStorage = (event: StorageEvent) => heard.push(event.key);
    window.addEventListener("storage", onStorage);
    const moved = takeAppearance({
      code: { value: "light", at: 1 },
      work: { value: "system", at: 5 },
      defaultModels: { value: { codex: "gpt-5.5" }, at: 6 },
    });
    window.removeEventListener("storage", onStorage);
    expect(moved).toEqual(["work", "defaultModels"]);
    expect(localStorage.getItem("docket.colorScheme")).toBe("dark");
    expect(localStorage.getItem("docket.colorScheme.work")).toBe("system");
    expect(JSON.parse(localStorage.getItem("docket.defaultModels")!)).toEqual({ codex: "gpt-5.5" });
    expect(heard).toEqual(["docket.colorScheme.work", "docket.defaultModels"]);
    expect(loadStamps().work).toBe(5);
  });
});

describe("startAppearanceSync", () => {
  it("takes the host's newer fields at open, gives its own, sends a choice and follows a push", async () => {
    localStorage.setItem("docket.colorScheme", "light");
    link.host = { favorites: { value: ["m"], at: 9 } };
    link.connected = true;
    startAppearanceSync();
    await settle();
    expect(link.calls.map((c) => c.method)).toEqual(["appearance.get", "appearance.set"]);
    expect(JSON.parse(localStorage.getItem("docket.favoriteModels")!)).toEqual(["m"]);
    expect(link.host.code).toEqual({ value: "light", at: 1 });

    saveThemePreference("work", "dark");
    await settle();
    expect(link.host.work?.value).toBe("dark");

    for (const push of link.pushes) push({ push: "appearance", appearance: { code: { value: "system", at: Date.now() + 1000 } } });
    expect(localStorage.getItem("docket.colorScheme")).toBe("system");
  });
});
