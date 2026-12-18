// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../components/choice-select", async () => await import("../../components/choice-select-body"));
import { initMotion } from "../../lib/motion";
import { zoomIn, zoomReset } from "../../lib/zoom";
import { AppearancePage, TEXT_SIZES } from "./Appearance";

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = "";
});
afterEach(cleanup);

async function choose(trigger: string, option: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("combobox", { name: trigger }));
  });
  const item = await screen.findByRole("option", { name: option });
  await act(async () => {
    fireEvent.pointerDown(item, { pointerType: "mouse" });
    fireEvent.click(item);
  });
}

describe("Appearance", () => {
  it("is Size and motion alone: text size, the editor's and motion; light or dark is each workspace's", () => {
    render(<AppearancePage />);
    expect([...document.querySelectorAll("[data-slot=page-row]")].map((row) => row.getAttribute("data-setting"))).toEqual([
      "appearance.textSize",
      "appearance.editorSize",
      "appearance.motion",
    ]);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Size and motion"]);
    expect(screen.getByRole("combobox", { name: "Text size" }).textContent).toContain("100%");
    expect(screen.getByRole("combobox", { name: "Motion" }).textContent).toContain("Follow this Mac");
    expect(screen.getByRole("combobox", { name: "Editor text size" }).textContent).toContain("13px");
    expect(screen.queryByRole("combobox", { name: "Theme" })).toBeNull();
  });

  it("writes the app's zoom to the key the View menu writes, 50 to 200% in tens", async () => {
    render(<AppearancePage />);
    await choose("Text size", "120%");
    expect(localStorage.getItem("docket.zoom")).toBe("1.2");
    expect(TEXT_SIZES.map((size) => size.label)).toEqual(["50%", "60%", "70%", "80%", "90%", "100%", "110%", "120%", "130%", "140%", "150%", "160%", "170%", "180%", "190%", "200%"]);
  });

  it("follows the View menu's Zoom In and Actual Size while the page is open", async () => {
    render(<AppearancePage />);
    await act(async () => {
      await zoomIn().catch(() => {});
      window.dispatchEvent(new Event("resize"));
    });
    expect(screen.getByRole("combobox", { name: "Text size" }).textContent).toContain("110%");
    await act(async () => {
      await zoomReset().catch(() => {});
      window.dispatchEvent(new Event("resize"));
    });
    expect(screen.getByRole("combobox", { name: "Text size" }).textContent).toContain("100%");
  });

  it("sets motion for this window, and back to following the computer", async () => {
    const stop = initMotion();
    render(<AppearancePage />);
    await choose("Motion", "Reduced");
    expect(localStorage.getItem("docket.motion")).toBe("reduced");
    expect(document.documentElement.dataset.motion).toBe("reduced");
    await choose("Motion", "Full");
    expect(document.documentElement.dataset.motion).toBe("full");
    await choose("Motion", "Follow this Mac");
    expect(localStorage.getItem("docket.motion")).toBeNull();
    stop();
  });

  it("shows a motion choice made in another window", async () => {
    render(<AppearancePage />);
    localStorage.setItem("docket.motion", "full");
    await act(async () => void window.dispatchEvent(new StorageEvent("storage", { key: "docket.motion" })));
    expect(screen.getByRole("combobox", { name: "Motion" }).textContent).toContain("Full");
  });

  it("saves the editor's type size", async () => {
    render(<AppearancePage />);
    await choose("Editor text size", "14px");
    expect(localStorage.getItem("docket.editorFontSize")).toBe("14");
    expect(document.documentElement.style.getPropertyValue("--font-size-code")).toBe("14px");
  });
});
