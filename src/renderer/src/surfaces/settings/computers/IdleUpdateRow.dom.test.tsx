// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { registry, type Link } from "../../../lib/connection";
import { IDLE_STATUS, type EnvironmentStatus } from "../../../lib/connection/types";
import { IdleUpdateRow } from "./IdleUpdateRow";
import type { Host } from "../parts/hostRpc";

/**
 * Update when idle (plan one's D2): a computer's own switch, drawn where its Docket can update itself, asked of and
 * written to that computer alone; a key that may only read sees On or Off.
 */

let answers: Record<string, unknown> = {};
const requests: { method: string; params: unknown }[] = [];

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
  answers = { "updates.idle.get": { offered: true, on: false }, "updates.idle.set": { offered: true, on: true } };
  Object.assign(registry, {
    environment: () => undefined,
    statusOf: (): EnvironmentStatus => ({ ...IDLE_STATUS, transport: "open" }),
  });
});

afterEach(() => {
  cleanup();
  requests.length = 0;
});

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};
const row = (): Element | null => document.querySelector("[data-setting='pc.updateIdle']");

describe("update when idle", () => {
  it("turns it on for that computer", async () => {
    render(<IdleUpdateRow host={host(true)} id="pc.updateIdle" />);
    await flush();
    const toggle = screen.getByRole("switch", { name: "Update when idle" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(row()?.textContent).toContain("Once nothing has run for two minutes");
    fireEvent.click(toggle);
    await flush();
    expect(requests.filter((r) => r.method === "updates.idle.set")).toEqual([{ method: "updates.idle.set", params: { on: true } }]);
    expect(screen.getByRole("switch", { name: "Update when idle" }).getAttribute("aria-checked")).toBe("true");
  });

  it("says On or Off to a key that may only read", async () => {
    answers["updates.idle.get"] = { offered: true, on: true };
    render(<IdleUpdateRow host={host(false)} id="pc.updateIdle" />);
    await flush();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(row()?.textContent).toContain("On");
  });

  it("is not drawn where Docket cannot update itself, nor on a Docket from before it", async () => {
    answers["updates.idle.get"] = { offered: false, on: false };
    render(<IdleUpdateRow host={host(true)} id="pc.updateIdle" />);
    await flush();
    expect(row()).toBeNull();
    cleanup();
    delete answers["updates.idle.get"];
    render(<IdleUpdateRow host={host(true)} id="pc.updateIdle" />);
    await flush();
    expect(row()).toBeNull();
  });
});
