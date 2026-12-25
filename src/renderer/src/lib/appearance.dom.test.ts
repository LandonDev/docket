// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EDITOR_FONT_CHANGE_EVENT,
  initAppearance,
  loadEditorFontSize,
  loadPlaceKind,
  saveEditorFontSize,
  savePlaceKind,
} from "./appearance";

const root = document.documentElement;

beforeEach(() => {
  localStorage.clear();
  root.className = "";
  root.removeAttribute("style");
});
afterEach(() => vi.restoreAllMocks());

describe("editor font size", () => {
  it("saves, loads and clamps to the list", () => {
    expect(saveEditorFontSize(14)).toBe(14);
    expect(loadEditorFontSize()).toBe(14);
    expect(saveEditorFontSize(40)).toBe(14);
    expect(saveEditorFontSize(3)).toBe(12);
    localStorage.setItem("docket.editorFontSize", "15");
    expect(loadEditorFontSize()).toBe(13);
  });

  it("sets the code size variable and tells the editors", () => {
    const heard = vi.fn();
    window.addEventListener(EDITOR_FONT_CHANGE_EVENT, heard);
    saveEditorFontSize(12);
    window.removeEventListener(EDITOR_FONT_CHANGE_EVENT, heard);
    expect(root.style.getPropertyValue("--font-size-code")).toBe("12px");
    expect((heard.mock.calls[0][0] as CustomEvent).detail).toBe(12);
  });

});

describe("initAppearance", () => {
  it("clears the retired keys and applies the font size", () => {
    for (const key of [
      "themeHue",
      "themeSaturation",
      "sidebarOpacity",
      "bodyGlass",
      "glass",
      "sidebarLayout",
      "sidebarOpen",
      "sidebarTabOrder",
      "transcriptLayout",
      "transcriptZen",
      "claudeHooks",
    ]) {
      localStorage.setItem(`docket.${key}`, "1");
    }
    localStorage.setItem("docket.colorScheme", "light");
    localStorage.setItem("docket.colorScheme.work", "light");
    localStorage.setItem("docket.editorFontSize", "14");
    initAppearance();
    // The Code and Work themes go too: light or dark is each workspace's now.
    expect(Object.keys(localStorage).sort()).toEqual(["docket.editorFontSize"]);
    // The theme is the place's, set by lib/placeScheme.ts: this sets no class of its own.
    expect(root.classList.contains("theme-light")).toBe(false);
    expect(root.style.getPropertyValue("--font-size-code")).toBe("14px");
    expect(root.classList.contains("glass")).toBe(false);
  });

});

describe("the kind of place a window opens on", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("is the last one saved, else code", () => {
    expect(loadPlaceKind()).toBe("code");
    savePlaceKind("work");
    expect(localStorage.getItem("docket.placeKind")).toBe("work");
    expect(loadPlaceKind()).toBe("work");
    savePlaceKind("code");
    expect(loadPlaceKind()).toBe("code");
  });
});
