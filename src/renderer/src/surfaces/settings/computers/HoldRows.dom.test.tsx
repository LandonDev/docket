// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MoveOff } from "../../../lib/moveOff";

const h = vi.hoisted(() => ({ request: vi.fn(), may: true, run: undefined as MoveOff | undefined, moveOff: vi.fn(async () => {}), threads: 3 }));
vi.mock("../../../lib/connection/registry", async (original) => ({
  ...(await original<typeof import("../../../lib/connection/registry")>()),
  registry: { primary: () => ({ environmentId: "local", request: h.request }), subscribe: () => () => {}, environmentsSnapshot: () => [] },
}));
vi.mock("../../../lib/connection", async () => await import("../../../lib/connection/registry"));
vi.mock("../../../lib/linkMay", () => ({ useLinkMay: () => h.may }));
vi.mock("../../../lib/hostMarks", () => ({ useOwnEnvironmentId: (id: string) => id }));
vi.mock("../../../lib/moveOff", () => ({ moveOff: h.moveOff, threadsOn: () => Array(h.threads), useMoveOff: () => h.run }));
vi.mock("../../../lib/tcserver/metaSelect", () => ({ useSessionMetasWhere: () => Array(h.threads) }));
vi.mock("../../../chrome/ConfirmDialog", () => ({ confirmAction: async () => true }));

import { hostFactsStore } from "../../../lib/hostFacts";
import type { Host } from "../parts/hostRpc";
import { HoldRows } from "./HoldRows";

const host = { environmentId: "w1" } as Host;
const said = (held?: string[]) => hostFactsStore.setState({ held: held ? { box: held, local: [] } : {}, orders: { box: [], local: [] } });

beforeEach(() => {
  h.request.mockImplementation(async (method: string) => (method === "hosts.get" ? { settings: { order: ["box"], releaseMac: null, marks: {}, held: ["w9"] } } : null));
});
afterEach(() => {
  cleanup();
  h.request.mockReset();
  h.moveOff.mockClear();
  h.may = true;
  h.run = undefined;
});

describe("HoldRows", () => {
  it("holds a computer back beside the others already held, and offers no move until it is", async () => {
    said([]);
    render(<HoldRows host={host} rows="pc" />);
    expect(screen.queryByRole("button", { name: "Move…" })).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Start new threads here" }));
    await waitFor(() => expect(h.request).toHaveBeenCalledWith("hosts.set", { settings: { order: ["box"], releaseMac: null, marks: {}, held: ["w9", "w1"] } }));
  });

  it("moves its threads off once he confirms, and names each that stayed with why", async () => {
    said(["w1"]);
    h.run = { moving: false, total: 3, moved: 2, stayed: [{ id: "t", title: "Fix the parser", why: "the thread is working" }] };
    render(<HoldRows host={host} rows="pc" />);
    expect(screen.getByText("2 moved, 1 stayed")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Fix the parser/ }).textContent).toContain("the thread is working");
    fireEvent.click(screen.getByRole("button", { name: "Move…" }));
    await waitFor(() => expect(h.moveOff).toHaveBeenCalledWith("w1"));
  });

  it("is absent where the box is older, and words alone for a key that may not change it", () => {
    said();
    const { container, rerender } = render(<HoldRows host={host} rows="pc" />);
    expect(container.textContent).toBe("");
    said(["w1"]);
    h.may = false;
    rerender(<HoldRows host={{ ...host }} rows="pc" />);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(container.textContent).toContain("Off");
  });
});
