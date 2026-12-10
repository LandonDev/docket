// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Readiness } from "@server/shared/readiness";
import type { GhLogin, ToolResult } from "@server/shared/tools";
import type { Link } from "../../../lib/connection";
import type { Host } from "../parts/hostRpc";
import { GitHubSignIn, GH_POLL_MS } from "./GitHubSignIn";
import { Ready } from "./Ready";

/**
 * Tools and the GitHub sign-in from afar (lane M3): the card shows the code gh printed on that computer, with the time
 * it has left, and closes itself once gh is signed in; Cancel stops gh there; a failure takes the code's place with
 * Retry. In Ready for work, Sign in opens the card and Install runs the tool's installer there, saying why one could
 * not be installed.
 */

const WAITING: GhLogin = { state: "waiting", code: "4F2A-9C1B", url: "https://github.com/login/device", until: Date.now() + 15 * 60_000 };

function hostOf(answer: (method: string, params?: unknown) => Promise<unknown>) {
  const calls: { method: string; params: unknown }[] = [];
  const request = <T,>(method: string, params?: unknown): Promise<T> => {
    calls.push({ method, params });
    return answer(method, params) as Promise<T>;
  };
  const link = { environmentId: "env_pc", connected: true, onOpen: () => () => {}, onPush: () => () => {}, request } as unknown as Link;
  const host: Host = { environmentId: "env_pc", link, connected: true, name: { name: "Gaming PC", own: false }, may: () => true, request };
  return { host, calls };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the GitHub sign-in card", () => {
  it("shows the code gh printed there, and closes itself once he typed it", async () => {
    let state: GhLogin = WAITING;
    const { host, calls } = hostOf(async () => state);
    const closed: boolean[] = [];
    render(<GitHubSignIn host={host} onClose={(signedIn) => closed.push(signedIn)} />);
    await flush();
    expect(screen.getByText("Sign in to GitHub")).toBeTruthy();
    expect(screen.getByText("Type this code in any browser to sign in on Gaming PC.")).toBeTruthy();
    expect(document.querySelector("[data-gh-code]")?.textContent).toBe("4F2A-9C1B");
    expect(screen.getByText("Open GitHub")).toBeTruthy();
    expect(screen.getByLabelText("Copy code")).toBeTruthy();
    expect(calls[0]).toEqual({ method: "host.gh.login", params: { op: "start" } });
    state = { state: "done", account: "LandonDev" };
    await act(async () => void (await new Promise((r) => setTimeout(r, GH_POLL_MS + 100))));
    await flush();
    expect(calls.some((c) => (c.params as { op?: string }).op === "read")).toBe(true);
    await act(async () => void (await new Promise((r) => setTimeout(r, 400))));
    expect(closed).toEqual([true]);
  });

  it("Cancel stops gh there", async () => {
    const { host, calls } = hostOf(async () => WAITING);
    const closed: boolean[] = [];
    render(<GitHubSignIn host={host} onClose={(signedIn) => closed.push(signedIn)} />);
    await flush();
    fireEvent.click(screen.getByText("Cancel"));
    await flush();
    expect(calls.map((c) => (c.params as { op?: string }).op)).toContain("cancel");
  });

  it("a failure takes the code's place, and Retry asks again", async () => {
    let first = true;
    const { host, calls } = hostOf(async () => {
      if (first) {
        first = false;
        throw new Error("Install gh on that computer first.");
      }
      return WAITING;
    });
    render(<GitHubSignIn host={host} onClose={() => {}} />);
    await flush();
    expect(document.querySelector("[data-code-failed]")?.textContent).toBe("Install gh on that computer first.");
    fireEvent.click(screen.getByText("Retry"));
    await flush();
    expect(document.querySelector("[data-gh-code]")?.textContent).toBe("4F2A-9C1B");
    expect(calls.filter((c) => (c.params as { op?: string }).op === "start")).toHaveLength(2);
  });
});

describe("Ready for work's presses (M3)", () => {
  const READINESS: Readiness = {
    platform: "win32",
    at: 0,
    rows: [
      { check: "gh", title: "gh", state: "needs", line: "Not installed", fix: { method: "host.tools.install", params: { tool: "gh" }, label: "Install" } },
      { check: "ghAuth", title: "GitHub sign-in", state: "needs", line: "Not signed in", fix: { method: "host.gh.login", params: {}, label: "Sign in" } },
    ],
  };

  it("Sign in opens the card on this window", async () => {
    const { host } = hostOf(async (method) => (method === "host.readiness" ? READINESS : WAITING));
    render(<Ready host={host} rows="pc" />);
    await flush();
    fireEvent.click(document.querySelector("[data-ready=ghAuth] button") as HTMLElement);
    await flush();
    expect(document.querySelector("[data-gh-code]")?.textContent).toBe("4F2A-9C1B");
  });

  it("Install runs the installer there, and one it could not run says why under the row", async () => {
    const result: ToolResult = { tool: "gh", state: "failed", line: "No package found matching input criteria." };
    const { host, calls } = hostOf(async (method) => (method === "host.readiness" ? READINESS : result));
    render(<Ready host={host} rows="pc" />);
    await flush();
    fireEvent.click(document.querySelector("[data-ready=gh] button") as HTMLElement);
    await flush();
    expect(calls.find((c) => c.method === "host.tools.install")?.params).toEqual({ tool: "gh" });
    expect((document.querySelector("[data-ready=gh]") as HTMLElement).textContent).toContain("No package found matching input criteria.");
  });
});
