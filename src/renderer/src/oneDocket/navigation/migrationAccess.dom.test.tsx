// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IDLE_STATUS, registry } from "../../lib/connection";
import { HELLO } from "../../lib/connection/testing";
import { newSession } from "../../lib/session";
import { sessionStore } from "../../lib/tcserver/store";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import { openWorkView, setWorkOn, workSwitch, workViewNow } from "../../lib/workSwitch";
import { threadWorkspace, workspaceIdentity } from "../identity";
import { searchPorts } from "../ports/search";
import type { FramePorts } from "../ports";
import { openRoute, type Actions } from "./resolve";
import { tabFor, useWorkspaces } from "./workspaces";
import type { Route } from "./routes";

const repo = { name: "Site", id: "repo", path: "/site", linkId: "wl_site", git: true, createdAt: 1 };
const job = { name: "Lab", id: "job", path: "/lab", git: false, kind: "work", sector: "lab", createdAt: 2 };
const hosts = [
  { environmentId: "box", workspaces: [job, repo], projects: [] },
  { environmentId: "local", workspaces: [{ ...job, id: "other", path: "/other" }, { ...repo, id: "local", path: "/local" }], projects: [] },
];
const online = { ...IDLE_STATUS, transport: "open" as const, lastHello: HELLO };
const actions = {
  onSelectProject: vi.fn((_path: string, after?: () => void) => after?.()),
  onSelectProjectCard: vi.fn(), onNewChat: vi.fn(), thread: vi.fn(async () => {}),
  chats: vi.fn(), workChats: vi.fn(), newThread: vi.fn(), back: vi.fn(), activateTab: vi.fn(),
} satisfies Actions;
const reachable = new Set(["box", "local"]);
const snapshot = () => workspaceIdentity({
  primary: "local", box: "box", ownOrder: [], workOn: workSwitch.hosts(), reachable,
  workspaces: workspaceStore.getSnapshot().workspaces, links: [],
});
function open(route: Exclude<Route, { kind: "overview" }>) {
  return openRoute(route, actions, "mac", snapshot);
}

beforeEach(() => {
  reachable.add("box");
  reachable.add("local");
  vi.spyOn(registry, "holds").mockImplementation(id => reachable.has(id));
  vi.spyOn(registry, "statusOf").mockImplementation(id => ({
    ...online, lastHello: { ...HELLO, environmentId: id === "local" ? "mac" : id },
  }));
  workspaceStore.hydrate(hosts);
  setWorkOn("box", true);
  setWorkOn("local", true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  sessionStore.reset();
  workspaceStore.reset();
  workSwitch.reset();
  localStorage.clear();
});

it("passes the rail leader path once, including a route from before the linker stamped the copy", () => {
  expect(open({ version: 2, kind: "workspace", workspaceKey: "code:box:repo" })).toBeNull();
  expect(actions.onSelectProject).toHaveBeenCalledExactlyOnceWith("/local");
  expect(actions.thread).not.toHaveBeenCalled();
  expect(actions.onNewChat).not.toHaveBeenCalled();
});

it("leaves a job’s thread and page to workReturn and only supplies a callback for explicit pages", () => {
  const workspaceKey = "job:lab";
  expect(open({ version: 2, kind: "workspace", workspaceKey })).toBeNull();
  expect(actions.onSelectProject).toHaveBeenCalledExactlyOnceWith("/lab");
  expect(workViewNow()).toBeNull();
  reachable.delete("box");
  const direct = { version: 2, kind: "page", workspaceKey, page: { view: "tasks", task: "pick" } } as const;
  expect(open(direct)).toBeNull();
  expect(workViewNow()).toEqual({ workspaceId: "other", view: "tasks", task: "pick" });
  reachable.clear();
  expect(open(direct)?.reason).toMatch(/job is out of reach/);
  expect(actions.onSelectProject).toHaveBeenCalledTimes(2);
});

it("does not use a stale page or the wrong project on a direct chat visit", () => {
  const workspaceKey = "job:lab";
  openWorkView(null);
  open({ version: 2, kind: "chats", workspaceKey });
  expect(actions.onNewChat).toHaveBeenCalledWith(null);
  expect(workViewNow()).toBeNull();
  expect(open({ version: 2, kind: "workspace", workspaceKey, projectId: "missing" })).toBeTruthy();
  open({ version: 2, kind: "chats", workspaceKey: "chats" });
  open({ version: 2, kind: "chats", workspaceKey: "workChats" });
  expect(actions.chats).toHaveBeenCalledOnce();
  expect(actions.workChats).toHaveBeenCalledOnce();
});

it("keeps a draft on its own computer and refuses a moved or missing result", () => {
  const draft = newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id });
  sessionStore.mutate([draft]);
  const thread = { host: "box", sessionId: draft.id };
  const route = { version: 2, kind: "thread", thread, anchor: 42, workspaceKey: "code:wl_site" } as const;
  expect(open({ ...route, thread: { ...thread, host: "mac" } })).toBeTruthy();
  expect(open({ ...route, target: { host: "box", workspaceId: "job" } })).toBeTruthy();
  reachable.delete("box");
  expect(open(route)).toBeTruthy();
  reachable.add("box");
  expect(open(route)).toBeNull();
  expect(actions.thread).toHaveBeenCalledExactlyOnceWith(draft.id, 42);
});

it.each(["unjoin", "second job"])("opens the same thread after a link change (%s)", change => {
  const draft = newSession("box", "codex", repo.path, undefined, undefined, { workspaceId: repo.id });
  sessionStore.mutate([draft]);
  const other = { ...job, id: "second", path: "/second", sector: "second" };
  const links = change === "unjoin" ? [] : [job, other].map((w, madeAt) => ({
    id: "link" + madeAt, madeAt, workHost: "box", workWorkspaceId: w.id, workSector: w.sector,
    workName: w.name, codeHost: "box", codeWorkspaceId: repo.id, codeName: repo.name, codeLinkId: repo.linkId,
  }));
  const identity = workspaceIdentity({
    primary: "box", box: "box", ownOrder: [], workOn: workSwitch.hosts(), reachable,
    workspaces: [repo, job, other].map(row => ({ ...row, environmentId: "box" })), links,
  });
  const target = { host: "box", workspaceId: repo.id };
  const thread = { host: "box", sessionId: draft.id };
  const workspaceKey = change === "unjoin" ? "job:lab" : "code:wl_site";
  expect(openRoute({ version: 2, kind: "thread", thread, target, workspaceKey }, actions, "mac", () => identity)).toBeNull();
  expect(actions.thread).toHaveBeenCalledExactlyOnceWith(draft.id, undefined);
  expect(tabFor(identity, target, { host: "box", workspaceId: other.id })?.key)
    .toBe(change === "unjoin" ? "code:wl_site" : "job:second");
});

it("keeps a mirrored workspace visible without a link and refuses it without asking for a computer", () => {
  reachable.clear();
  const lookup = vi.spyOn(registry, "linkOf").mockImplementation(() => { throw Error("missing link"); });
  expect(snapshot().tabs).toHaveLength(2);
  expect(open({ version: 2, kind: "workspace", workspaceKey: "code:wl_site" })?.reason).toMatch(/out of reach/);
  expect(actions.onSelectProject).not.toHaveBeenCalled();
  expect(lookup).not.toHaveBeenCalled();
});

it("uses the job’s replacement push even when the first list arrives late", async () => {
  const status = { ...online, lastHello: { ...HELLO, environmentId: "box", build: { headless: true } } };
  vi.spyOn(registry, "statuses").mockReturnValue(new Map([["box", status]]) as never);
  let resolve!: (answer: unknown) => void;
  const list = new Promise(done => { resolve = done; });
  let push!: (value: unknown) => void;
  const link = {
    environmentId: "box", connected: true, request: vi.fn(() => list),
    onOpen: () => () => {}, onClose: () => () => {}, onPush(fn: typeof push) { push = fn; return () => {}; },
  };
  vi.spyOn(registry, "link").mockImplementation(id => id === "box" ? link as never : undefined);
  const { result } = renderHook(useWorkspaces);
  const member = { host: "box", workspaceId: "repo" };
  const joined = { workHost: "box", workWorkspaceId: "job", codeHost: "box", codeWorkspaceId: "repo", madeAt: 1 };
  act(() => push({ push: "work.links", links: [joined] }));
  await act(async () => resolve({ links: [] }));
  await waitFor(() => expect(result.current.identity.tabs).toHaveLength(1));
  expect(tabFor(result.current.identity, member)?.key).toBe("job:lab");
  act(() => push({ push: "work.links", links: [] }));
  expect(result.current.identity.tabs).toHaveLength(2);
});

it("folds a far repo by stamp into both jobs and follows the thread’s own job", async () => {
  const { workspaceRows } = await import("../frame/rows");
  const other = { ...job, id: "second", name: "Workshop", path: "/second", sector: "workshop" };
  const links = [job, other].map((w, madeAt) => ({
    id: "link" + madeAt, madeAt, workHost: "box", workWorkspaceId: w.id, workSector: w.sector,
    workName: w.name, codeHost: "far", codeWorkspaceId: "different-id", codeName: repo.name, codeLinkId: repo.linkId,
  }));
  const identity = workspaceIdentity({
    primary: "local", box: "box", ownOrder: [], workOn: workSwitch.hosts(), reachable,
    workspaces: [repo, job, other].map(row => ({ ...row, environmentId: "box" })), links,
  });
  const member = { host: "box", workspaceId: repo.id };
  const origin = { host: "box", workspaceId: other.id };
  const unknown = { host: "offline", workspaceId: "gone" };
  for (const [linkFrom, expected] of [[origin, "job:workshop"], [unknown, "job:lab"], [null, "job:lab"]] as const) {
    const tab = tabFor(identity, member, linkFrom);
    expect(tab?.key).toBe(expected);
    expect(tab?.key).toBe(threadWorkspace(identity, { workspace: member, scope: "code", linkFrom }));
  }
  expect(tabFor(identity, unknown, origin)).toBeUndefined();
  const rows = workspaceRows(identity, new Set([job.path, other.path, repo.path]), reachable, new Map([["job:lab", 4]]), {});
  expect(rows.map(r => [r.key, r.count])).toEqual([["job:lab", 4], ["job:workshop", 0]]);
  expect(identity.tabs.map(t => t.code.map(c => c.key))).toEqual([["code:wl_site"], ["code:wl_site"]]);
});

it("rechecks the job after a theme delay before asking the rail to enter", async () => {
  const scheme = await import("../../lib/placeScheme");
  let enter!: () => void;
  vi.spyOn(scheme, "changePlace").mockImplementation((_kind, run) => { enter = run; });
  const fail = vi.fn();
  openRoute({ version: 2, kind: "page", workspaceKey: "job:lab", page: { view: "tasks" } },
    actions, null, snapshot, fail);
  reachable.clear();
  enter();
  expect(fail).toHaveBeenCalledWith(expect.objectContaining({ reason: "This job is out of reach." }));
  expect(actions.onSelectProject).not.toHaveBeenCalled();
});

it("converts native search results to the workspace key before navigation", () => {
  const navigate = vi.fn();
  const search = searchPorts({ identity: snapshot(), navigate } as unknown as FramePorts);
  search.navigate({ version: 1, kind: "workspace", target: { host: "box", workspaceId: "repo", projectId: "card" } });
  search.navigate({ version: 1, kind: "page", target: { host: "box", workspaceId: "job" }, page: { view: "tasks" } });
  expect(navigate.mock.calls).toEqual([
    [{ version: 2, kind: "workspace", workspaceKey: "code:wl_site", projectId: "card" }],
    [{ version: 2, kind: "page", workspaceKey: "job:lab", page: { view: "tasks" } }],
  ]);
});

it("opens the joined repo through the rail and refuses the route after unlink", () => {
  const route = { version: 2, kind: "workspace", workspaceKey: "job:lab", repoKey: "code:wl_site" } as const;
  const joined = workspaceIdentity({
    primary: "local", box: "box", ownOrder: [], workOn: workSwitch.hosts(), reachable,
    workspaces: workspaceStore.getSnapshot().workspaces,
    links: [{ id: "joined", madeAt: 1, workHost: "box", workWorkspaceId: job.id, workSector: job.sector,
      workName: job.name, codeHost: "box", codeWorkspaceId: repo.id, codeName: repo.name, codeLinkId: repo.linkId }],
  });
  expect(openRoute(route, actions, "mac", () => joined)).toBeNull();
  expect(actions.onSelectProject).toHaveBeenCalledExactlyOnceWith("/local");
  expect(open(route)?.reason).toContain("no longer available");
  expect(actions.onSelectProject).toHaveBeenCalledTimes(1);
});
