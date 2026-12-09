// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@renderer/lib/sounds", async (original) => ({ ...(await original<typeof import("@renderer/lib/sounds")>()), playCue: () => {} }));

import { SettingsPagePreview } from "./SettingsPages.preview";

afterEach(() => {
  cleanup();
  delete (window as { api?: unknown }).api;
});

describe("the box's page as /ui draws it", () => {
  it("draws the web page even after an earlier fixture left a desktop bridge on the window", async () => {
    // The shot draws every fixture in one document: a Windows VM fixture before it sets window.api.
    (window as { api?: unknown }).api = { platform: "darwin" };
    render(<SettingsPagePreview page="computer-box-web" host="answers" />);
    for (let i = 0; i < 6; i++) await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
    expect((window as { api?: unknown }).api).toBeUndefined();
    // A browser has no "this Mac": no On this Mac section and no version with Update….
    expect(screen.queryByRole("heading", { name: "On this Mac" })).toBeNull();
    expect(screen.queryByText(/releases? behind/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Update…" })).toBeNull();
  });

  it("answers the job page's links, so its picture shows the page and never a method's name", async () => {
    render(<SettingsPagePreview page="job" host="answers" />);
    for (let i = 0; i < 6; i++) await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
    expect(document.body.textContent).not.toMatch(/work\.links\.list/);
  });
});
