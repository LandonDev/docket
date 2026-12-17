// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Readiness } from "@server/shared/readiness";
import type { RunRow, SetupRun } from "@server/shared/setupRun";
import type { Link } from "../../../lib/connection";
import { fakeDevicesLink } from "../../../lib/devicesClient.testkit";
import type { Host } from "../parts/hostRpc";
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

/** The computer being set up, as the giver's page reaches it: `may` is its key's rule there. */
function hostOf({ may = () => true, answer = async () => READINESS }: { may?: (method: string) => boolean; answer?: (method: string, params?: unknown) => Promise<unknown> } = {}) {
  const calls: { method: string; params: unknown }[] = [];
  const request = <T,>(method: string, params?: unknown): Promise<T> => {
    calls.push({ method, params });
    return answer(method, params) as Promise<T>;
  };
  const link = { environmentId: "env_pc", connected: true, onOpen: () => () => {}, onPush: () => () => {}, request } as unknown as Link;
  const host: Host = { environmentId: "env_pc", link, connected: true, name: { name: "Mac mini", own: false }, may, request };
  return { host, calls };
}

const install = (tool: string) => ({ method: "host.tools.install" as const, params: { tool }, label: "Install" });
const READINESS: Readiness = {
  platform: "darwin",
  at: 0,
  rows: [
    { check: "bun", title: "bun", state: "needs", line: "Not installed", fix: install("bun") },
    { check: "gh", title: "gh", state: "needs", line: "Not installed", fix: install("gh") },
    { check: "git", title: "git", state: "needs", line: "Not installed. Run xcode-select --install" },
    { check: "ghAuth", title: "GitHub sign-in", state: "needs", line: "Not signed in", fix: { method: "host.gh.login", params: {}, label: "Sign in" } },
    { check: "accessibility", title: "Accessibility", state: "needs", line: "Open System Settings › Privacy & Security" },
  ],
};
const TOOLS: RunRow = { step: "tools", state: "needs", line: "Missing: bun, gh, git", fixes: ["bun", "gh"] };
const GH: RunRow = { step: "ghAuth", state: "needs", line: "Not signed in", fixes: ["ghAuth"] };
const pressing = (...rows: RunRow[]) => run({ rows: [{ step: "link", state: "done" }, ...rows, { step: "grants", state: "needs", line: "Open System Settings › Privacy & Security" }, { step: "ready", state: "waiting" }] });

const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};

const row = (step: string) => document.querySelector<HTMLElement>(`[data-setup-step='${step}']`)!;

afterEach(cleanup);

describe("Setup on the giver's page", () => {
  it("draws the computer's rows in the checklist's words, a failure's reason under its title", () => {
    render(<SetupView host={hostOf().host} run={run()} reread={async () => {}} />);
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
      const { rerender } = render(<SetupView host={hostOf().host} run={run()} reread={reread} />);
      fireEvent.click(within(document.querySelector<HTMLElement>("[data-setup-leave]")!).getByRole("button", { name: "Leave" }));
      await waitFor(() => expect(link.calls).toEqual([{ method: "devices.setup.run", params: { op: "leave", envId: "env_pc", left: true } }]));
      await waitFor(() => expect(reread).toHaveBeenCalled());

      rerender(<SetupView host={hostOf().host} run={run({ leftAt: 5 })} reread={reread} />);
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

  it("gives a row the computer marked its one press: Install runs each missing tool in turn, says why one failed, and reads again", async () => {
    const { host, calls } = hostOf({
      answer: async (method, params) =>
        method === "host.readiness" ? READINESS : (params as { tool: string }).tool === "bun" ? { tool: "bun", state: "installed", line: "1.3.1" } : { tool: "gh", state: "failed", line: "brew is not on this computer" },
    });
    const reread = vi.fn(async () => {});
    render(<SetupView host={host} run={pressing(TOOLS)} reread={reread} />);
    await flush();
    // A row that needs hands there has its line and no press.
    expect(row("grants").querySelector("button")).toBeNull();
    fireEvent.click(within(row("tools")).getByRole("button", { name: "Install" }));
    await flush();
    expect(calls.map((c) => [c.method, c.params])).toEqual([
      ["host.readiness", {}],
      ["host.tools.install", { tool: "bun" }],
      ["host.tools.install", { tool: "gh" }],
      ["host.readiness", {}],
    ]);
    expect(reread).toHaveBeenCalled();
    expect(row("tools").textContent).toContain("gh: brew is not on this computer");
  });

  it("offers no press a key may not send, and reads nothing for a record from before the presses", async () => {
    const refused = hostOf({ may: (method) => method !== "host.tools.install" });
    render(<SetupView host={refused.host} run={pressing(TOOLS)} reread={async () => {}} />);
    await flush();
    expect(row("tools").querySelector("button")).toBeNull();
    expect(row("tools").textContent).toContain("Missing: bun, gh, git");
    cleanup();
    const old = hostOf();
    render(<SetupView host={old.host} run={pressing({ step: "tools", state: "needs", line: "Missing: gh" })} reread={async () => {}} />);
    await flush();
    expect(old.calls).toEqual([]);
    expect(row("tools").querySelector("button")).toBeNull();
  });

  it("holds the press's room while the fixes are read, and Sign in opens GitHub's card", async () => {
    const slow = hostOf({ answer: () => new Promise(() => {}) });
    render(<SetupView host={slow.host} run={pressing(GH)} reread={async () => {}} />);
    await flush();
    expect(row("ghAuth").querySelector("[data-skeleton-control]")).toBeTruthy();
    cleanup();
    const { host, calls } = hostOf({ answer: async (method) => (method === "host.readiness" ? READINESS : { state: "waiting", code: "ABCD-1234", url: "https://github.com/login/device" }) });
    render(<SetupView host={host} run={pressing(GH)} reread={async () => {}} />);
    await flush();
    fireEvent.click(within(row("ghAuth")).getByRole("button", { name: "Sign in" }));
    await flush();
    expect(document.querySelector("[data-gh-sign-in]")).toBeTruthy();
    expect(calls.some((c) => c.method === "host.gh.login")).toBe(true);
  });

  it("is absent once every row is done", () => {
    const { container } = render(<SetupView host={hostOf().host} run={run({ rows: [{ step: "link", state: "done" }, { step: "ready", state: "done" }] })} reread={async () => {}} />);
    expect(container.textContent).toBe("");
  });
});
