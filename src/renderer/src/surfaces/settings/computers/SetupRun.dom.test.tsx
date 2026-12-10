// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { SetupRun } from "@server/shared/setupRun";
import { fakeDevicesLink } from "../../../lib/devicesClient.testkit";
import { SetupView } from "./SetupRun";

/** Setup on the giver's page of a computer being set up: the same rows the computer shows, Leave and Pick up. */

const run = (over: Partial<SetupRun> = {}): SetupRun => ({
  envId: "env_pc",
  name: "Mac mini",
  giver: "MacBook Pro",
  startedAt: 1,
  at: 2,
  rows: [
    { step: "link", state: "done" },
    { step: "allow", state: "done" },
    { step: "kind", state: "done", line: "Yours alone" },
    { step: "sync:skills", state: "failed", reason: "The box refused" },
    { step: "grants", state: "needs", line: "Open System Settings › Privacy & Security" },
    { step: "ready", state: "waiting" },
  ],
  leftAt: null,
  ...over,
});

const row = (step: string) => document.querySelector<HTMLElement>(`[data-setup-step='${step}']`)!;

afterEach(cleanup);

describe("Setup on the giver's page", () => {
  it("draws the computer's rows in the checklist's words, a failure's reason under its title", () => {
    render(<SetupView envId="env_pc" run={run()} reread={async () => {}} />);
    expect(screen.getByText("Setup")).toBeTruthy();
    expect(row("allow").textContent).toContain("Allow on MacBook Pro");
    expect(row("kind").textContent).toContain("Yours alone");
    expect(row("sync:skills").textContent).toContain("Skills");
    expect(row("sync:skills").textContent).toContain("The box refused.");
    expect(row("grants").dataset.state).toBe("needs");
    expect(row("ready").textContent).toContain("Ready for work");
  });

  it("leaves through the box, and a left setup says how far it got with Pick up", async () => {
    const link = fakeDevicesLink(() => ({ ok: true }));
    const reread = vi.fn(async () => {});
    try {
      const { rerender } = render(<SetupView envId="env_pc" run={run()} reread={reread} />);
      fireEvent.click(within(document.querySelector<HTMLElement>("[data-setup-leave]")!).getByRole("button", { name: "Leave" }));
      await waitFor(() => expect(link.calls).toEqual([{ method: "devices.setup.run", params: { op: "leave", envId: "env_pc", left: true } }]));
      await waitFor(() => expect(reread).toHaveBeenCalled());

      rerender(<SetupView envId="env_pc" run={run({ leftAt: 5 })} reread={reread} />);
      expect(row("kind")).toBeNull();
      const left = document.querySelector<HTMLElement>("[data-setup-left]")!;
      expect(left.textContent).toContain("Setup left");
      expect(left.textContent).toContain("3 of 6 done");
      fireEvent.click(within(left).getByRole("button", { name: "Pick up" }));
      await waitFor(() => expect(link.calls.at(-1)).toEqual({ method: "devices.setup.run", params: { op: "leave", envId: "env_pc", left: false } }));
    } finally {
      link.restore();
    }
  });

  it("is absent once every row is done", () => {
    const { container } = render(<SetupView envId="env_pc" run={run({ rows: [{ step: "link", state: "done" }, { step: "ready", state: "done" }] })} reread={async () => {}} />);
    expect(container.textContent).toBe("");
  });
});
