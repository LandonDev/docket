import { describe, expect, it } from "vitest";
import type { ServerRun, ServerTerminal } from "@shared/contract-servers";
import type { Environment } from "./connection/types";
import { homeOf } from "./servers";
import { rankServers, serverMention } from "./serverNames";
import { RUNS, serverCalled, shownView, terminalLabel, threadKey, viewsOf } from "./serverBeside";
import { shownServer } from "./threadServers";

const run = (id: string, sessionId: string, startedAt: number, over: Partial<ServerRun> = {}): ServerRun => ({ id, serverId: "s1", command: id, folder: null, sessionId, state: "done", waitId: null, exit: 0, signal: null, error: null, bytes: 0, by: { who: "agent", sessionId }, startedAt, endedAt: null, ...over });
const term = (id: string, sessionId: string | null, openedAt: number, over: Partial<ServerTerminal> = {}): ServerTerminal => ({ id, serverId: "s1", title: "bash", sessionId, cols: 80, rows: 24, driver: null, viewers: 0, state: "open", ended: null, tmux: false, openedBy: { who: "agent", sessionId: sessionId ?? "" }, openedAt, ...over });
const threads = new Map<string, string | null>([["root", null], ["env_mac:batch", "Fix the gate"]]);

describe("what stands in a server beside a thread", () => {
  const state = { runs: [run("r2", "root", 5), run("r1", "env_mac:batch", 3), run("r3", "other", 4), run("r4", "root", 9, { state: "waiting" }), run("r5", "root", 6, { serverId: "s2" })], terminals: [term("t1", "root", 4), term("t2", null, 1)] };
  it("is its own threads' alone, in order, and not what waits for him", () => {
    const views = viewsOf(state, "s1", threads);
    expect(views.runs.map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(views.terminals.map((t) => t.id)).toEqual(["t1"]);
  });
  it("shows what began last until he picks", () => {
    const views = viewsOf(state, "s1", threads);
    expect(shownView(views, null)).toBe(RUNS);
    expect(shownView({ ...views, terminals: [term("t1", "root", 8)] }, null)).toBe("t1");
    expect(shownView(views, "t1")).toBe("t1");
    expect(shownView(views, "gone")).toBe(RUNS);
    expect(shownView({ runs: [], terminals: [] }, RUNS)).toBeNull();
  });
  it("names a shell by the agent it belongs to", () => {
    const keys = { titles: threads, made: new Map([["t1", "Read the logs"]]) };
    expect(terminalLabel(term("t1", "root", 1), keys)).toBe("Read the logs");
    expect(terminalLabel(term("t9", "env_mac:batch", 1), keys)).toBe("Fix the gate");
    expect(terminalLabel(term("t9", "root", 1), keys)).toBe("bash");
  });
});

it("names a thread as home does", () => {
  expect(threadKey("a", "env_box", "env_box")).toBe("a");
  expect(threadKey("a", "env_mac", "env_box")).toBe("env_mac:a");
  expect(threadKey("a", undefined, "env_box")).toBeNull();
});

it("keeps the tab he is on, else the newest", () => {
  const seat = { server: "a", closed: [], over: false, split: 54 };
  expect(shownServer(["a", "b"], seat)).toBe("a");
  expect(shownServer(["b", "c"], seat)).toBe("c");
  expect(shownServer([], seat)).toBeNull();
});

it("finds home: a computer saved with its owner's key, not one he gave", () => {
  const env = (id: string) => ({ id }) as Environment;
  const caps = (of: Record<string, string[]>) => (id: string) => of[id] ?? [];
  expect(homeOf([env("local")], caps({}), "local")).toBe("local");
  expect(homeOf([env("local"), env("env_given"), env("env_box")], caps({ env_given: ["admin", "device"], env_box: ["admin"] }), "local")).toBe("env_box");
});

it("ranks the names he means: the start of a name before the middle of one", () => {
  const names = ["old-web", "web-1", "db"].map((name) => ({ id: name, name, login: `deploy@${name}.example` }));
  expect(rankServers(names, "we").map((s) => s.name)).toEqual(["web-1", "old-web"]);
  expect(rankServers(names, "deploy@db").map((s) => s.name)).toEqual(["db"]);
  expect(serverMention("web-1")).toBe("@web-1");
  expect(serverMention("Store front")).toBe("Store front");
});

it("knows a server by its id, its name or its group", () => {
  const state = { servers: [{ id: "s1", name: "web-1", groupId: "g" }, { id: "s2", name: "web-2", groupId: "g" }], groups: [{ id: "g", name: "Shop" }] } as never;
  expect(serverCalled(state, "s2", [])?.name).toBe("web-2");
  expect(serverCalled(state, "Web-1", [])?.id).toBe("s1");
  expect(serverCalled(state, "shop", ["s2"])?.id).toBe("s2");
  expect(serverCalled(state, "gone", [])).toBeNull();
});
