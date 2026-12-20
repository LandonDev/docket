// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { registry, type Link } from "../../../lib/connection";
import { IDLE_STATUS, type EnvironmentStatus } from "../../../lib/connection/types";
import { ThreadsRows } from "./ThreadsRows";
import type { Host } from "../parts/hostRpc";

/**
 * Open at login and keep running (src/main/keeper.ts): the last row of a computer's threads, drawn on a Mac whose
 * Docket offers it, asked of and written to that computer alone; a key that may only read sees On or Off.
 */

const admission = { cap: 8, pinned: null, default: 8, running: 0, queued: 0, memory: { budgetMB: 1, reserveMB: 1, perProcessMB: 1, freeMB: 1, floorMB: 1 } };
let answers: Record<string, unknown> = {};
let platform = "darwin";
const requests: { method: string; params: unknown }[] = [];
const statuses: Record<string, EnvironmentStatus> = {};

const link = {
  environmentId: "env_mini",
  connected: true,
  onOpen: () => () => {},
  onPush: () => () => {},
  request: (method: string, params: unknown) => {
    requests.push({ method, params });
    const answer = answers[method];
    return answer === undefined ? Promise.reject(new Error(`unknown method: ${method}`)) : Promise.resolve(answer);
  },
} as unknown as Link;

const host = (manage: boolean): Host => ({
  environmentId: "env_mini",
  link,
  connected: true,
  name: { name: "Mac mini" } as Host["name"],
  may: () => manage,
  request: <T,>(method: string, params?: unknown) => link.request<T>(method, params),
});

beforeEach(() => {
  answers = {
    "admission.get": admission,
    "remote.status": { stuckMinutes: 10 },
    "attachment.settings": { maxBytes: 200 * 1024 * 1024 },
    "limits.settings": { resume: true, fableFallback: true },
    "keeper.get": { offered: true, on: false },
    "keeper.set": { offered: true, on: true },
  };
  platform = "darwin";
  Object.assign(registry, {
    environment: () => undefined,
    // The same object while the platform holds, as the registry gives: useSyncExternalStore loops on a new one per read.
    statusOf: (): EnvironmentStatus => (statuses[platform] ??= { ...IDLE_STATUS, transport: "open", lastHello: { build: { platform } } as unknown as EnvironmentStatus["lastHello"] }),
  });
});

afterEach(() => {
  cleanup();
  requests.length = 0;
});

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};
const row = (): Element | null => document.querySelector("[data-setting='pc.keep']");

describe("open at login and keep running", () => {
  it("turns on that computer's keeper", async () => {
    render(<ThreadsRows host={host(true)} rows="pc" />);
    await flush();
    const toggle = screen.getByRole("switch", { name: "Open at login and keep running" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    await flush();
    expect(requests.filter((r) => r.method === "keeper.set")).toEqual([{ method: "keeper.set", params: { on: true } }]);
    expect(screen.getByRole("switch", { name: "Open at login and keep running" }).getAttribute("aria-checked")).toBe("true");
  });

  it("says On or Off to a key that may only read", async () => {
    answers["keeper.get"] = { offered: true, on: true };
    render(<ThreadsRows host={host(false)} rows="pc" saysWhoCan={false} />);
    await flush();
    expect(screen.queryByRole("switch", { name: "Open at login and keep running" })).toBeNull();
    expect(row()?.textContent).toContain("On");
  });

  it("is not drawn where the Docket there offers none, nor on a Docket from before it", async () => {
    answers["keeper.get"] = { offered: false, on: false };
    render(<ThreadsRows host={host(true)} rows="pc" />);
    await flush();
    expect(row()).toBeNull();
    cleanup();
    delete answers["keeper.get"];
    render(<ThreadsRows host={host(true)} rows="pc" />);
    await flush();
    expect(row()).toBeNull();
  });

  it("is drawn for a PC as for a Mac", async () => {
    platform = "win32";
    render(<ThreadsRows host={host(true)} rows="pc" />);
    await flush();
    expect(screen.getByRole("switch", { name: "Open at login and keep running" })).toBeTruthy();
  });

  it("is never asked of the box", async () => {
    platform = "linux";
    render(<ThreadsRows host={host(true)} rows="pc" />);
    await flush();
    expect(row()).toBeNull();
    expect(requests.some((r) => r.method.startsWith("keeper."))).toBe(false);
  });
});
