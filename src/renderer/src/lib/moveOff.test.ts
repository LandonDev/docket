// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HostFacts } from "@shared/hostFacts";

const h = vi.hoisted(() => ({
  metas: [] as { id: string; title: string; environmentId: string; projectId: string | null; parentId: string | null; archived: boolean; status: string }[],
  projects: [] as { id: string; environmentId: string; linkId: string | null }[],
  moves: [] as [string, string][],
  refuse: {} as Record<string, string>,
}));
const build = (over: object) => ({ transport: "open", lastHello: { caps: ["admin"], build: { platform: "linux", ...over } } });
const statuses: Record<string, unknown> = {
  local: { transport: "open", lastHello: { caps: ["admin"], build: { platform: "darwin" } } },
  box: build({ headless: true }),
  w1: build({ worker: true }),
  w2: build({ worker: true }),
};
const environments = [{ id: "local", name: "Mac" }, { id: "box", name: "Box" }, { id: "w1", name: "One", via: "box" }];
vi.mock("./connection/registry", () => ({
  LOCAL_ENVIRONMENT_ID: "local",
  registry: { statusOf: (id: string) => statuses[id] ?? { transport: "offline", lastHello: null }, environment: (id: string) => environments.find((e) => e.id === id), environmentsSnapshot: () => environments, subscribe: () => () => {} },
}));
vi.mock("./connection", async () => await import("./connection/registry"));
vi.mock("./hostState", () => ({ hostStateNow: () => null }));
vi.mock("./tcserver/store", () => ({ sessionStore: { metas: () => h.metas, metaOf: (id: string) => h.metas.find((m) => m.id === id) } }));
vi.mock("./tcserver/workspaces", () => ({ workspaceStore: { getSnapshot: () => ({ projects: h.projects, workspaces: [] }) } }));
vi.mock("./threadMove", async (original) => ({
  ...(await original<typeof import("./threadMove")>()),
  moveThread: async (id: string, to: string) => {
    if (h.refuse[id]) throw new Error(h.refuse[id]);
    h.moves.push([id, to]);
    h.metas = h.metas.map((m) => (m.id === id ? { ...m, environmentId: to } : m));
  },
}));

import { hostFactsStore } from "./hostFacts";
import { moveOff, placeFor, resetMoveOff, useMoveOff } from "./moveOff";
import { renderHook } from "@testing-library/react";
import { diskWords } from "./holdBack";
import { MOVE_FEATURE } from "@shared/moveFeature";

const GB = 1024 ** 3;
const facts = (running: number, over: Partial<HostFacts> = {}): HostFacts => ({
  load: { at: 1, cores: 32, cpu: 1, memUsed: 10 * GB, memTotal: 192 * GB, tight: [] },
  threads: { at: 1, running, waiting: 0, cap: 32, free: 20 },
  ...over,
});
const row = (environmentId: string, name: string, f: HostFacts) => ({ environmentId, name, own: false, link: "up" as const, kind: "own" as const, platform: "linux", features: [MOVE_FEATURE], facts: f });
const thread = (id: string, over: object = {}) => ({ id, title: id, environmentId: "w1", projectId: "p-w1", parentId: null, archived: false, status: "idle", ...over });

beforeEach(() => {
  resetMoveOff();
  h.metas = [];
  h.moves = [];
  h.refuse = {};
  h.projects = ["local", "box", "w1", "w2"].map((environmentId) => ({ id: `p-${environmentId}`, environmentId, linkId: "link" }));
  hostFactsStore.setState({
    ids: { local: "local-id", box: "box" }, facts: { box: facts(20), local: facts(0) }, orders: {}, held: { box: ["w1"] }, balance: {}, marks: {}, lastLinks: {},
    rows: { box: { w1: row("w1", "One", facts(1)), w2: row("w2", "Two", facts(2)) } } as never,
  });
});

describe("threads moved off a computer", () => {
  it("sends a thread to the Linux computer with the most room, never to a Mac", () => {
    h.metas = [thread("a")];
    expect(placeFor("a")).toEqual({ to: "w2", name: "Two" });
  });

  it("spreads many over those with room, and says why one stays", async () => {
    h.metas = [...Array.from({ length: 30 }, (_, i) => thread(`t${i}`)), thread("busy", { status: "running" }), thread("lone", { projectId: null }), thread("refused"), thread("child", { parentId: "t1" }), thread("old", { archived: true })];
    h.refuse = { refused: "it works in two folders\nmore" };
    await moveOff("w1");
    const run = renderHook(() => useMoveOff("w1")).result.current!;
    expect(run).toMatchObject({ moving: false, total: 33, moved: 30 });
    expect(run.stayed).toEqual([
      { id: "busy", title: "busy", why: "the thread is working; stop it or wait for it to finish" },
      { id: "lone", title: "lone", why: "its project is on this computer alone" },
      { id: "refused", title: "refused", why: "it works in two folders" },
    ]);
    expect(new Set(h.moves.map(([, to]) => to))).toEqual(new Set(["w2", "box"]));
  });

  it("leaves a thread where nothing else holds its project", () => {
    h.metas = [thread("a")];
    h.projects = h.projects.filter((p) => p.environmentId === "w1");
    expect(placeFor("a")).toEqual({ why: "no other computer with room holds its project" });
  });
});

it("says a computer's free disk", () => {
  hostFactsStore.setState({ facts: { box: facts(1, { pressure: { at: 1, what: [], diskFree: 812e9, diskTotal: 2e12 } } as never) } });
  expect(diskWords("box")).toBe("812 GB free");
  expect(diskWords("w2")).toBeNull();
});
