// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HostKind } from "@shared/computerKind";

const h = vi.hoisted(() => ({
  request: vi.fn(),
  may: true,
  kind: null as HostKind | null,
  mark: { color: "hsl(12 80% 58%)", colorIndex: 2, customColor: null as string | null, symbol: null as string | null },
}));

vi.mock("../../../lib/connection", () => ({
  registry: { primary: () => ({ environmentId: "local", request: h.request }) },
  useEnvironments: () => [{ id: "env_mini", name: "Mac mini" }],
}));
vi.mock("../../../lib/linkMay", () => ({ useLinkMay: () => h.may }));
vi.mock("../../../lib/settings/computerKind", () => ({ useHostKind: () => h.kind }));
vi.mock("../../../lib/hostPlatform", () => ({ hostKind: () => "mac", useHostPlatform: () => "darwin" }));
vi.mock("../../../lib/hostMarks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/hostMarks")>()),
  useHostMark: () => h.mark,
  useOwnEnvironmentId: (id: string) => (id === "local" ? "env_giver" : id),
}));

import { defaultColorIndex } from "../../../lib/hostMarks";
import { MarkRow, markOf } from "./MarkRow";

afterEach(() => {
  cleanup();
  h.request.mockReset();
  h.may = true;
  h.kind = null;
});

describe("MarkRow", () => {
  it("opens the Customize dialog and saves his pick beside the order and release Mac it read", async () => {
    const settings = { order: ["env_box", "env_mini"], releaseMac: "env_mini", marks: { env_box: { symbol: "robot" } } };
    h.request.mockImplementation(async (method: string) => (method === "hosts.get" ? { settings, overridden: true, computers: [] } : null));
    render(<MarkRow environmentId="env_mini" rows="pc" />);
    fireEvent.click(screen.getByRole("button", { name: "Change the colour and symbol" }));
    fireEvent.click(screen.getByRole("button", { name: "Mascot ghost" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.request).toHaveBeenCalledWith("hosts.set", expect.anything()));
    const sent = h.request.mock.calls.find(([m]) => m === "hosts.set")![1].settings;
    expect(sent.order).toEqual(settings.order);
    expect(sent.releaseMac).toBe("env_mini");
    expect(sent.marks.env_box).toEqual({ symbol: "robot" });
    expect(sent.marks.env_mini.symbol).toBe("ghost");
  });

  it("shows a given computer the mark and no way to change it", () => {
    h.kind = "given";
    render(<MarkRow environmentId="env_mini" rows="pc" />);
    expect(document.querySelector("[data-host-mark='env_mini'] svg")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Change the colour and symbol" })).toBeNull();
  });

  it("shows a key that may not change the set the mark alone", () => {
    h.may = false;
    render(<MarkRow environmentId="env_mini" rows="pc" />);
    expect(screen.queryByRole("button", { name: "Change the colour and symbol" })).toBeNull();
  });
});

describe("markOf", () => {
  it("keeps only what differs from the default, the grey swatch as a pick", () => {
    const id = "env_mini";
    expect(markOf(id, { colorIndex: defaultColorIndex(id), customColor: null, mascot: "" })).toBeNull();
    expect(markOf(id, { colorIndex: null, customColor: null, mascot: "" })).toEqual({ color: 0 });
    expect(markOf(id, { colorIndex: null, customColor: "#12ab9f", mascot: "cat" })).toEqual({ color: "#12ab9f", symbol: "cat" });
  });
});
