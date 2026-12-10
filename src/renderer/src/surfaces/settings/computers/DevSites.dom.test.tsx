// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { ForwardHost } from "@server/shared/contract-ports";

/** Lane N4: another of his own computers' dev sites on its page, with its own switch (DevSites.tsx). */

const MINI = "env_mini00000000000000000";
let hosts: ForwardHost[] = [];
const setForwarding = vi.fn(async (_id: string, _on: boolean) => {});
vi.mock("../../../lib/portForwards", () => ({
  useHostForwards: (id: string) => hosts.find((h) => h.environmentId === id) ?? null,
  setForwarding: (id: string, on: boolean) => setForwarding(id, on),
}));
vi.mock("../../../lib/devPorts", () => ({ openUrl: vi.fn() }));

const { DevSites } = await import("./DevSites");

afterEach(() => {
  cleanup();
  hosts = [];
  setForwarding.mockClear();
});

const mini = (over: Partial<ForwardHost> = {}): ForwardHost => ({
  environmentId: MINI,
  name: "Mac mini",
  enabled: true,
  connected: true,
  forwards: [
    { id: `${MINI}~p1`, port: 5173, macPort: 5174, label: "http://localhost:5173", title: "Mini thread", error: null, connections: 0 },
    { id: `${MINI}~p2`, port: 3000, macPort: null, label: "http://localhost:3000", title: "API", error: "no free port from 3000 to 3100", connections: 0 },
  ],
  ...over,
});

describe("a computer's dev sites on its page", () => {
  it("draws nothing for a computer none of whose ports reach this Mac", () => {
    const { container } = render(<DevSites environmentId={MINI} id="pc.devSitesOpen" />);
    expect(container.textContent).toBe("");
  });

  it("lists each dev site with where it opens here, the moved number and a failure in words", () => {
    hosts = [mini()];
    render(<DevSites environmentId={MINI} id="pc.devSitesOpen" />);
    expect(screen.getByRole("switch", { name: "Its dev sites open here" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("localhost:5174, 5173 is taken here")).toBeTruthy();
    expect(screen.getByText("no free port from 3000 to 3100")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Open" })).toHaveLength(1);
  });

  it("turns the computer's switch off by its own id and hides its sites while off", async () => {
    hosts = [mini()];
    const { rerender } = render(<DevSites environmentId={MINI} id="pc.devSitesOpen" />);
    await act(async () => screen.getByRole("switch", { name: "Its dev sites open here" }).click());
    expect(setForwarding).toHaveBeenCalledWith(MINI, false);
    hosts = [mini({ enabled: false, forwards: [] })];
    rerender(<DevSites environmentId={MINI} id="pc.devSitesOpen" />);
    expect(screen.queryByText("Mini thread")).toBeNull();
  });
});
