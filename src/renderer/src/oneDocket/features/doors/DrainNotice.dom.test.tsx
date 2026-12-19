// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { HostFacts } from "@shared/hostFacts";
import { drainPart } from "@shared/updateDrain";
import { registry } from "../../../lib/connection/registry";
import { hostFactsStore, resetHostFactsForTest } from "../../../lib/hostFacts";
import { shell } from "../../../stores/shell";
import { DrainNotices, drainLines } from "./DrainNotice";

afterEach(() => {
  cleanup();
  resetHostFactsForTest();
  vi.restoreAllMocks();
});

const draining = (threads: number, minutes: number): HostFacts =>
  ({ drain: drainPart({ phase: "draining", threads, jobs: 0, holds: [], minutes }, 1) }) as HostFacts;

it("says each draining computer's line, named for any but the window's own, and nothing for a computer at rest", () => {
  const facts: Record<string, HostFacts> = {
    local: draining(1, 1),
    box: draining(3, 2),
    mini: { drain: drainPart(null, 1) } as HostFacts,
    mac: {},
  };
  expect(drainLines(facts, id => (id === "box" ? "the box" : null))).toEqual([
    { linkId: "local", short: "Updating in 1 min", line: "Updating after 1 thread reaches a stopping point, within a minute", waiting: true },
    { linkId: "box", short: "Updating the box in 2 min", line: "Updating the box after 3 threads reach a stopping point, within 2 minutes", waiting: true },
  ]);
  // A part another host sent in a shape this window does not read is no line.
  expect(drainLines({ box: { drain: { at: 1, phase: "draining", threads: "three" } } as unknown as HostFacts }, () => "the box")).toEqual([
    { linkId: "box", short: "Updating the box now", line: "Updating the box now", waiting: true },
  ]);
});

it("draws the row while the window's computer drains, opens the Computers place on a press, and leaves when it is back", () => {
  const open = vi.spyOn(shell, "openComputers").mockImplementation(() => undefined);
  render(<DrainNotices />);
  expect(screen.queryByText(/Updating/)).toBeNull();
  act(() => hostFactsStore.setState({ facts: { local: draining(2, 4) } }));
  const row = screen.getByRole("button", { name: "Updating after 2 threads reach a stopping point, within 4 minutes" });
  expect(row.textContent).toContain("Updating in 4 min");
  fireEvent.click(row);
  expect(open).toHaveBeenCalledWith("overview");
  act(() => hostFactsStore.setState({ facts: { local: { drain: drainPart(null, 2) } as HostFacts } }));
  expect(screen.queryByText(/Updating/)).toBeNull();
});

it("Restart now asks the draining computer to go at once, and is gone once it has said go", async () => {
  const request = vi.fn(async () => ({ ok: true }));
  vi.spyOn(registry, "link").mockReturnValue({ request } as never);
  render(<DrainNotices />);
  act(() => hostFactsStore.setState({ facts: { local: draining(2, 4) } }));
  fireEvent.click(screen.getByRole("button", { name: "Restart now" }));
  expect(request).toHaveBeenCalledWith("host.drainNow", {});
  act(() => hostFactsStore.setState({ facts: { local: { drain: drainPart({ phase: "ready", threads: 0, jobs: 0, holds: [], minutes: 1 }, 2) } as HostFacts } }));
  expect(screen.queryByRole("button", { name: "Restart now" })).toBeNull();
  expect(screen.getByText("Updating now")).toBeTruthy();
});
