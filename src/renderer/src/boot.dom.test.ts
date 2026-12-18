// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WORN_SCHEME_KEY } from "./lib/appearance";

/**
 * boot.js sets the theme's class before the splash paints: the theme the
 * window last wore, from its own address (windowFrame.ts `withScheme`), else
 * the last any window wore (lib/appearance.ts `saveWornScheme`), else dark,
 * so the page paints the workspace's theme before the bundle knows it.
 */
const source = readFileSync(join(__dirname, "../public/boot.js"), "utf8");
const root = document.documentElement;
const boot = (): void => void new Function(source)();

function system(scheme: "dark" | "light" | null): void {
  if (scheme === null) return void Reflect.deleteProperty(window, "matchMedia");
  Object.defineProperty(window, "matchMedia", { value: (query: string) => ({ matches: query.includes("light") && scheme === "light" }), configurable: true });
}

beforeEach(() => {
  localStorage.clear();
  root.className = "";
  system("dark");
});
afterEach(() => {
  window.history.replaceState(null, "", "/");
  system(null);
});

const SCHEMES = [null, "", "dark", "light", "system", "sepia"] as const;

describe("boot.js", () => {
  it("leaves storage empty on a fresh install", () => {
    boot();
    expect(localStorage.length).toBe(0);
  });

  it("copies both kinds of old keys before reading the theme and keeps the old values", () => {
    const entries = {
      "monocode.placeKind": "work",
      "monocode.colorScheme": "dark",
      "monocode.colorScheme.work": "light",
      "monocode.rightPanel": '{"width":420}',
      "monocode.environment.current.work-slot": "box",
      "monocode:tab-group:labels": '{"g":"Review"}',
      "unrelated.key": "keep",
    };
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);

    window.history.replaceState(null, "", "/ui/");
    boot();

    expect(Object.entries(entries).map(([key]) => localStorage.getItem(key))).toEqual(Object.values(entries));
    expect(localStorage.getItem("docket.rightPanel")).toBe('{"width":420}');
    expect(localStorage.getItem("docket.environment.current.work-slot")).toBe("box");
    expect(localStorage.getItem("docket:tab-group:labels")).toBe('{"g":"Review"}');
    expect(localStorage.getItem("docket.unrelated.key")).toBeNull();
    expect(localStorage.getItem("docket.preferencesMigrated")).toBe("1");
    // The old Code and Work choices are dropped: a window that wore nothing yet is dark.
    expect(root.classList.contains("theme-light")).toBe(false);
  });

  it("keeps a current value even when it is empty", () => {
    localStorage.setItem("monocode.colorScheme", "light");
    localStorage.setItem("docket.colorScheme", "dark");
    localStorage.setItem("monocode.rightPanel", '{"width":420}');
    localStorage.setItem("docket.rightPanel", "");

    boot();

    expect(localStorage.getItem("docket.colorScheme")).toBe("dark");
    expect(localStorage.getItem("docket.rightPanel")).toBe("");
    expect(root.classList.contains("theme-light")).toBe(false);
  });

  it("leaves a reset preference and a consumed notice gone on the next boot", () => {
    localStorage.setItem("monocode.motion", "reduced");
    localStorage.setItem("monocode.installedUpdate", "1.0.392");
    boot();
    expect(localStorage.getItem("docket.motion")).toBe("reduced");
    expect(localStorage.getItem("docket.installedUpdate")).toBe("1.0.392");

    localStorage.removeItem("docket.motion");
    localStorage.removeItem("docket.installedUpdate");
    boot();

    expect(localStorage.getItem("docket.motion")).toBeNull();
    expect(localStorage.getItem("docket.installedUpdate")).toBeNull();
    expect(localStorage.getItem("monocode.motion")).toBe("reduced");
    expect(localStorage.getItem("monocode.installedUpdate")).toBe("1.0.392");
  });

  it("is dark for a window that never chose, whatever the system says", () => {
    system("light");
    boot();
    expect(root.classList.contains("theme-light")).toBe(false);
  });

  it("wears the theme in the window's own address, else the last any window wore, else dark", () => {
    let cases = 0;
    for (const query of SCHEMES)
      for (const saved of SCHEMES)
        for (const os of ["dark", "light"] as const) {
          localStorage.clear();
          root.className = "";
          window.history.replaceState(null, "", query === null ? "/" : `/?scheme=${query}`);
          if (saved !== null) localStorage.setItem(WORN_SCHEME_KEY, saved);
          system(os);
          boot();
          const wanted = (query || saved) === "light";
          expect(root.classList.contains("theme-light"), JSON.stringify({ query, saved, os })).toBe(wanted);
          cases++;
        }
    expect(cases).toBe(6 * 6 * 2);
  });

  it("takes the window's own address over the theme another window wore", () => {
    localStorage.setItem(WORN_SCHEME_KEY, "dark");
    window.history.replaceState(null, "", "/?scheme=light");
    boot();
    expect(root.classList.contains("theme-light")).toBe(true);
  });

  it("drops the old Code and Work choices", () => {
    localStorage.setItem("docket.colorScheme", "light");
    localStorage.setItem("docket.colorScheme.work", "light");
    window.history.replaceState(null, "", "/?place=work");
    boot();
    expect(root.classList.contains("theme-light")).toBe(false);
  });

  it("reads none of the retired appearance keys and sets none of their classes or variables", () => {
    expect(source).not.toMatch(/themeHue|themeSaturation|sidebarOpacity|bodyGlass|glass-body|--theme-|--sidebar-opacity/);
    for (const key of ["themeHue", "themeSaturation", "sidebarOpacity", "bodyGlass"]) localStorage.setItem(`docket.${key}`, "1");
    boot();
    expect(root.getAttribute("style")).toBeNull();
    expect([...root.classList].filter((name) => name !== "is-mac")).toEqual([]);
  });

  it("leaves the page as it is when storage cannot be read", () => {
    const real = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error("denied");
    };
    try {
      expect(boot).not.toThrow();
      expect(root.classList.contains("theme-light")).toBe(false);
    } finally {
      Storage.prototype.getItem = real;
    }
  });
});
