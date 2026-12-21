// @vitest-environment jsdom
/**
 * The page's reads and writes: which computer is asked, what is asked of it, and that a write's answer replaces its
 * own part alone, two writes in a row each keeping the other's.
 */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaybookPage } from "@shared/playbook/page";
import type { WorkspaceMeta } from "../../../lib/tcserver/types";
import type { CodeGroup, WorkspaceIdentity, WorkspaceTab } from "../../identity";

const h = vi.hoisted(() => ({
  envs: [] as { id: string; via?: string }[],
  open: new Set<string>(),
  may: true,
  asked: [] as { env: string; method: string; params: Record<string, unknown> }[],
  answer: (_env: string, _method: string, _params: Record<string, unknown>): unknown => ({ page: null }),
  // A computer's link is one object for as long as it stands, as the registry's is.
  links: new Map<string, unknown>(),
}));
vi.mock("../../../lib/connection", () => ({
  LOCAL_ENVIRONMENT_ID: "local",
  registry: { environments: () => h.envs, primaryEnvironmentId: "local" },
  useEnvironments: () => h.envs,
  useEnvironmentStatuses: () => new Map(h.envs.map((env) => [env.id, { transport: h.open.has(env.id) ? "open" : "closed", lastHello: null }])),
}));
vi.mock("../../../lib/linkMayCore", () => ({ capsMay: () => h.may }));
vi.mock("../../../surfaces/settings/parts/hostRpc", () => ({
  hostLink: (env: string) => {
    if (!h.links.has(env)) h.links.set(env, { environmentId: env, connected: true, onOpen: () => () => {} });
    return h.links.get(env);
  },
  hostRequest: async (env: string, method: string, params: Record<string, unknown>) => {
    h.asked.push({ env, method, params });
    return h.answer(env, method, params);
  },
}));

import { EVERYWHERE } from "./ways";
import { useWays } from "./useWays";

const copy = (environmentId: string, id: string): WorkspaceMeta => ({ environmentId, id, kind: "code", name: id, path: `/${id}` }) as WorkspaceMeta;
const repo: CodeGroup = { kind: "code", key: "code:wl_1", label: "Trail guide", copies: [copy("local", "w-mac"), copy("env_box", "w-box")], leader: copy("local", "w-mac"), path: "/w" };
const tab: WorkspaceTab = { key: repo.key, label: repo.label, job: null, code: [repo] };
const identity = (boxHost: string | null) => ({ boxHost, wireHost: (env: string) => env, tabs: [tab] }) as unknown as WorkspaceIdentity;
const suggestion = (id: string, text: string) => ({ id, source: "standing", text, reach: "batch", evidence: { text: "In 3 masters here", count: 3, days: 60, masterIds: [], latestAt: 1 } });
const page = (...texts: string[]): PlaybookPage => ({ lines: texts.map((text, i) => ({ id: `${text}-${i}`, text, reach: "batch", addedAt: 1 })) });

beforeEach(() => {
  h.envs = [{ id: "local" }, { id: "env_box" }, { id: "env_mini", via: "env_box" }];
  h.open = new Set(["local", "env_box", "env_mini"]);
  h.may = true;
  h.asked = [];
  h.answer = (_env, method, params) =>
    method === "playbook.facts"
      ? { facts: [{ id: "reviews", text: "A fact.", cases: 9, days: 60 }] }
      : method === "playbook.suggestions.list"
        ? { suggestions: [suggestion("1", "One."), suggestion("2", "Two.")] }
        : { page: "page" in params ? params.page : null };
});
afterEach(cleanup);

describe("useWays", () => {
  it("asks the box when this window is linked to it: everywhere, the workspace's row there, and what was learned there", async () => {
    const { result } = renderHook(() => useWays(identity("env_box"), tab));
    await waitFor(() => expect(result.current.pages.value).toBeDefined());
    expect(result.current.levels.map((l) => [l.id, l.environmentId, l.workspaceId])).toEqual([
      [EVERYWHERE, "env_box", null],
      ["code:wl_1", "env_box", "w-box"],
    ]);
    expect(h.asked.filter((a) => a.method === "playbook.get").map((a) => [a.env, a.params.workspaceId])).toEqual([
      ["env_box", null],
      ["env_box", "w-box"],
    ]);
    await waitFor(() => expect(result.current.learned?.value).toBeDefined());
    expect(h.asked.filter((a) => a.method.startsWith("playbook.") && a.method !== "playbook.get")).toEqual([
      { env: "env_box", method: "playbook.facts", params: { workspaceKey: "code:wl_1" } },
      { env: "env_box", method: "playbook.suggestions.list", params: { workspaceId: "w-box" } },
    ]);
    expect(result.current.learned!.value).toEqual({
      facts: [{ id: "reviews", text: "A fact.", cases: 9, days: 60 }],
      offered: [
        { id: "1", text: "One.", why: "In 3 masters here", reach: "batch", workspaceId: "w-box" },
        { id: "2", text: "Two.", why: "In 3 masters here", reach: "batch", workspaceId: "w-box" },
      ],
    });
  });

  it("asks this window's own computer with no box in reach, and learns nothing outside a workspace", async () => {
    h.open = new Set(["local"]);
    const { result } = renderHook(() => useWays(identity("env_box"), null));
    await waitFor(() => expect(result.current.pages.value).toBeDefined());
    expect(result.current.levels.map((l) => [l.id, l.environmentId])).toEqual([[EVERYWHERE, "local"]]);
    expect(result.current.learned).toBeNull();
    expect(h.asked.some((a) => a.method === "playbook.facts" || a.method.startsWith("playbook.suggestions"))).toBe(false);
  });

  it("keeps both answers of two writes made in a row, each replacing its own part alone", async () => {
    const { result } = renderHook(() => useWays(identity("env_box"), tab));
    await waitFor(() => expect(result.current.pages.value).toBeDefined());
    const [all, here] = result.current.levels;
    await act(async () => {
      // One press: the same closure makes both writes, as a line moved between parts does.
      const { write } = result.current;
      await write(here, page("Moved."));
      await write(all, page("Stays."));
    });
    expect(result.current.pages.value).toEqual({ [EVERYWHERE]: page("Stays."), "code:wl_1": page("Moved.") });
    expect(result.current.now()).toEqual(result.current.pages.value);
    expect(h.asked.filter((a) => a.method === "playbook.set").map((a) => [a.env, a.params.workspaceId])).toEqual([
      ["env_box", "w-box"],
      ["env_box", null],
    ]);
  });

  it("adds a line through the computer, which names it", async () => {
    h.answer = (_env, method, params) => (method === "playbook.addLine" ? { page: page(String(params.text)) } : method === "playbook.facts" ? { facts: [] } : method === "playbook.suggestions.list" ? { suggestions: [] } : { page: null });
    const { result } = renderHook(() => useWays(identity("env_box"), tab));
    await waitFor(() => expect(result.current.pages.value).toBeDefined());
    await act(async () => result.current.add(result.current.levels[1], "A new way.", "master"));
    expect(h.asked.at(-1)).toEqual({ env: "env_box", method: "playbook.addLine", params: { workspaceId: "w-box", text: "A new way.", reach: "master" } });
    expect(result.current.pages.value?.["code:wl_1"]).toEqual(page("A new way."));
  });

  it("sends his press on an offered line by its id to the part it was offered for; added or dismissed, it leaves the list, two in a row both", async () => {
    const { result } = renderHook(() => useWays(identity("env_box"), tab));
    await waitFor(() => expect(result.current.learned?.value?.offered).toHaveLength(2));
    const [one, two] = result.current.learned!.value!.offered;
    h.answer = () => ({ page: page("One."), suggestions: [] });
    await act(async () => {
      const { decide } = result.current;
      await decide(one, "add");
      await decide(two, "dismiss");
    });
    expect(h.asked.filter((a) => a.method.startsWith("playbook.suggestions.") && !a.method.endsWith("list"))).toEqual([
      { env: "env_box", method: "playbook.suggestions.accept", params: { workspaceId: "w-box", id: "1" } },
      { env: "env_box", method: "playbook.suggestions.dismiss", params: { workspaceId: "w-box", id: "2" } },
    ]);
    expect(result.current.learned!.value!.offered).toEqual([]);
    expect(result.current.pages.value?.["code:wl_1"]).toEqual(page("One."));
    expect(result.current.pages.value?.[EVERYWHERE]).toBeNull();
  });

  it("asks for no offer for a part the home computer does not hold, and refuses a press on one, so nothing reaches another computer's part or everywhere", async () => {
    // The box is out of reach: this window's own server is the home, and the workspace's row there is w-mac alone.
    h.open = new Set(["local"]);
    const { result } = renderHook(() => useWays(identity("env_box"), tab));
    await waitFor(() => expect(result.current.learned?.value).toBeDefined());
    expect(h.asked.filter((a) => a.method === "playbook.suggestions.list").map((a) => [a.env, a.params.workspaceId])).toEqual([["local", "w-mac"]]);
    const [one] = result.current.learned!.value!.offered;
    await expect(result.current.decide({ ...one, workspaceId: "w-box" }, "add")).rejects.toThrow("This line cannot be added from here.");
    await expect(result.current.decide({ ...one, workspaceId: "" }, "add")).rejects.toThrow("This line cannot be added from here.");
    expect(h.asked.some((a) => a.method === "playbook.suggestions.accept")).toBe(false);
    expect(result.current.learned!.value!.offered).toHaveLength(2);
  });

  it("reads the facts and asks for no offer in a window that may not press", async () => {
    h.may = false;
    const { result } = renderHook(() => useWays(identity("env_box"), tab));
    await waitFor(() => expect(result.current.learned?.value).toBeDefined());
    expect(result.current.learned!.value!.offered).toEqual([]);
    expect(result.current.learned!.value!.facts).toHaveLength(1);
    expect(h.asked.some((a) => a.method.startsWith("playbook.suggestions"))).toBe(false);
  });

  it("says whether this window's key may write", async () => {
    h.may = false;
    const { result } = renderHook(() => useWays(identity(null), null));
    expect(result.current.mayWrite).toBe(false);
  });
});
