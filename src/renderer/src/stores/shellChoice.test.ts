import { describe, expect, it, vi } from "vitest";
import { choose, stillChosen } from "../lib/workSwitch";
import { shell } from "./shell";

/** Opening a page above the Work workspaces is his latest choice: a door still waiting on a host no longer takes the window. */
describe("a Work place opened", () => {
  it("advances the choice, so an older door's wait no longer counts", () => {
    const mine = choose();
    expect(stillChosen(mine, null, "")).toBe(true);
    shell.openWorkPlace("today");
    expect(stillChosen(mine, null, "")).toBe(false);
    shell.openWorkPlace(null);
  });
});

describe("the frame’s pending navigation", () => {
  it.each([
    shell.openSearchView, shell.openSettings, shell.openInbox, shell.openOutbox, shell.openMasters,
    shell.openNotes, shell.openComputers, shell.openFilePicker, shell.openSymbolPicker, shell.openFilesSearch,
  ])("retires the prior choice on %s", open => {
    vi.stubGlobal("localStorage", { getItem: () => "true", setItem: vi.fn() });
    try {
      const mine = choose();
      open();
      expect(stillChosen(mine, null, "")).toBe(false);
      const current = choose();
      shell.closeOverlays();
      expect(stillChosen(current, null, "")).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("leaves the native choice alone with the frame off", () => {
    vi.stubGlobal("localStorage", { getItem: () => null });
    try {
      const mine = choose();
      shell.openSearchView();
      expect(stillChosen(mine, null, "")).toBe(true);
      shell.closeOverlays();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
