// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { GhLogin } from "@server/shared/tools";
import type { Link } from "../../../lib/connection";
import type { Host } from "../parts/hostRpc";
import { GitHubSignIn, GH_POLL_MS } from "./GitHubSignIn";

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
