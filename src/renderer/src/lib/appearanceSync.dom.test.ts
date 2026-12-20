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
    saveDefaultModel("claude", "claude:opus");
    const first = loadStamps().defaultModels;
    expect(first).toBeGreaterThan(1);
    saveDefaultModel("claude", "claude:opus");
    expect(loadStamps().defaultModels).toBe(first);
    saveFavoriteModels(["a"]);
    expect(Object.keys(loadStamps()).sort()).toEqual(["defaultModels", "favorites"]);
  });
});

describe("localAppearance", () => {
  it("names what this window chose, a value from before stamps as the oldest, and no theme", () => {
    // The old Code and Work themes are the phone's alone now: the desktop's is each workspace's.
    localStorage.setItem("docket.colorScheme", "light");
    localStorage.setItem("docket.colorScheme.work", "light");
    localStorage.setItem("docket.favoriteModels", "[]");
    const mine = localAppearance();
    expect(mine).toEqual({ favorites: { value: [], at: 1 } });
  });
});

describe("takeAppearance", () => {
  it("writes the newer fields, keeps a newer choice here, takes no theme, and tells the window as another window would", () => {
    saveFavoriteModels(["mine"]);
    const heard: (string | null)[] = [];
    const onStorage = (event: StorageEvent) => heard.push(event.key);
    window.addEventListener("storage", onStorage);
    const moved = takeAppearance({
      code: { value: "light", at: 9 },
      work: { value: "system", at: 9 },
      favorites: { value: ["theirs"], at: 1 },
      defaultModels: { value: { codex: "gpt-5.5" }, at: 6 },
    });
    window.removeEventListener("storage", onStorage);
    expect(moved).toEqual(["defaultModels"]);
    expect(localStorage.getItem("docket.colorScheme")).toBeNull();
    expect(localStorage.getItem("docket.colorScheme.work")).toBeNull();
    expect(JSON.parse(localStorage.getItem("docket.favoriteModels")!)).toEqual(["mine"]);
    expect(JSON.parse(localStorage.getItem("docket.defaultModels")!)).toEqual({ codex: "gpt-5.5" });
    expect(heard).toEqual(["docket.defaultModels"]);
    expect(loadStamps().defaultModels).toBe(6);
  });
});

describe("startAppearanceSync", () => {
  it("takes the host's newer fields at open, gives its own, sends a choice and follows a push", async () => {
    localStorage.setItem("docket.favoriteModels", JSON.stringify(["old"]));
    link.host = { favorites: { value: ["m"], at: 9 }, code: { value: "light", at: 9 } };
    link.connected = true;
    startAppearanceSync();
    await settle();
    expect(link.calls.map((c) => c.method)).toEqual(["appearance.get", "appearance.set"]);
    expect(JSON.parse(localStorage.getItem("docket.favoriteModels")!)).toEqual(["m"]);
    expect(localStorage.getItem("docket.colorScheme")).toBeNull();

    saveDefaultModel("codex", "gpt-5.5");
    await settle();
    expect(link.host.defaultModels?.value).toEqual({ codex: "gpt-5.5" });

    for (const push of link.pushes) push({ push: "appearance", appearance: { favorites: { value: ["p"], at: Date.now() + 1000 } } });
    expect(JSON.parse(localStorage.getItem("docket.favoriteModels")!)).toEqual(["p"]);
  });
});

describe("the master page's Work log", () => {
  it("sends his choice stamped, and takes a newer one from the record into every page that reads it", async () => {
    const { setWorkLogShown, workLogShown, resetWorkLog, WORK_LOG_KEY } = await import("./threads/workLog");
    resetWorkLog();
    setWorkLogShown(false);
    expect(localAppearance().workLog).toEqual({ value: false, at: loadStamps().workLog });
    expect(takeAppearance({ workLog: { value: true, at: Date.now() + 1000 } })).toEqual(["workLog"]);
    expect(localStorage.getItem(WORK_LOG_KEY)).toBe("true");
    expect(workLogShown()).toBe(true);
  });
});
